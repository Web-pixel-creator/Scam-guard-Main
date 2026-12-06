// Unit tests for the Telegram update router (`router.ts`).
//
// Task 8.8 — exercises the PURE routing logic and the EFFECTFUL dispatch with
// injected dependencies (no I/O, no real Supabase/Telegram calls):
//
//   - `parseCommand`  : command parsing, "@botusername" suffix, args, case,
//                       unknown commands, bare "/".
//   - `decideRoute`   : fixed priority callback > command > scenario step >
//                       content (type), forwarded text as ordinary check.
//   - `dispatchUpdate`: command interrupts an active scenario (resetScenario is
//                       called, the command — not the scenario step — runs, and
//                       the command handler sees a neutral session).
//
// We DON'T touch router.ts / session.server.ts. The effectful tests inject a
// fake `handlers`/`loadSession`/`resetScenario` via the optional `deps` arg, so
// the dispatch logic stays fully observable.
//
// Validates: Requirements 4.7, 4.9, 11.5, 15.3, 15.4
import { describe, it, expect, vi } from "vitest";
import {
  parseCommand,
  decideRoute,
  extractTarget,
  dispatchUpdate,
  type TelegramUpdate,
  type Handlers,
  type HandlerCtx,
  type InlineQueryCtx,
  type DispatchDeps,
} from "./router";
import { withSessionChatScope, type Session, type Scenario } from "./session.server";

// ---------------------------------------------------------------------------
// Test helpers — build valid Sessions and Telegram updates
// ---------------------------------------------------------------------------

/** A neutral session (no active scenario) for the given user. */
function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    telegramUserId: 100,
    lang: "ru",
    scenario: "none",
    scenarioStep: 0,
    scenarioData: {},
    updatedAt: new Date(0).toISOString(),
    ...overrides,
  };
}

/** A `message` update from `from.id`/`chat.id` carrying the given message fields. */
function messageUpdate(
  message: Record<string, unknown>,
  opts: { userId?: number; chatId?: number; chatType?: "private" | "group" | "supergroup" } = {},
): TelegramUpdate {
  const userId = opts.userId ?? 100;
  const chatId = opts.chatId ?? userId;
  return {
    update_id: 1,
    message: {
      message_id: 1,
      from: { id: userId },
      chat: { id: chatId, ...(opts.chatType ? { type: opts.chatType } : {}) },
      ...message,
    },
  } as unknown as TelegramUpdate;
}

/** A `callback_query` update. */
function callbackUpdate(
  data: string,
  opts: {
    userId?: number;
    chatId?: number;
    chatType?: "private" | "group" | "supergroup";
    messageId?: number;
  } = {},
): TelegramUpdate {
  const userId = opts.userId ?? 100;
  const chatId = opts.chatId ?? userId;
  return {
    update_id: 1,
    callback_query: {
      id: "cb1",
      from: { id: userId },
      message: {
        ...(opts.messageId === undefined ? {} : { message_id: opts.messageId }),
        chat: { id: chatId, ...(opts.chatType ? { type: opts.chatType } : {}) },
      },
      data,
    },
  } as unknown as TelegramUpdate;
}

/** An `inline_query` update. Inline mode has from.id but no chat id. */
function inlineQueryUpdate(
  query: string,
  opts: { userId?: number; id?: string; languageCode?: string } = {},
): TelegramUpdate {
  const userId = opts.userId ?? 100;
  return {
    update_id: 1,
    inline_query: {
      id: opts.id ?? "inline1",
      from: { id: userId, language_code: opts.languageCode ?? "ru" },
      query,
      offset: "",
    },
  } as unknown as TelegramUpdate;
}

/**
 * Build a fake `Handlers` whose methods only record that they were called and
 * with what context. Lets the dispatch tests assert exactly one handler fired
 * and that the command handler saw a neutral session.
 */
function makeSpyHandlers(): {
  handlers: Handlers;
  calls: {
    name: keyof Handlers;
    arg: unknown;
    ctx: HandlerCtx | InlineQueryCtx;
    extra?: unknown;
  }[];
} {
  const calls: {
    name: keyof Handlers;
    arg: unknown;
    ctx: HandlerCtx | InlineQueryCtx;
    extra?: unknown;
  }[] = [];
  const record =
    (name: keyof Handlers) =>
    async (arg: unknown, ctx: HandlerCtx | InlineQueryCtx, extra?: unknown): Promise<void> => {
      calls.push({ name, arg, ctx, extra });
    };
  const handlers: Handlers = {
    handleCommand: record("handleCommand"),
    handleScenarioStep: record("handleScenarioStep"),
    handleScenarioImage: record("handleScenarioImage"),
    handleCheck: record("handleCheck"),
    handleMetaIntent: record("handleMetaIntent"),
    handleImage: record("handleImage"),
    handleVoice: record("handleVoice"),
    handlePhoneFromContact: record("handlePhoneFromContact"),
    handleCallback: record("handleCallback"),
    handleOutOfScope: record("handleOutOfScope"),
    handleInlineQuery: record("handleInlineQuery"),
  };
  return { handlers, calls };
}

// ===========================================================================
// parseCommand
// ===========================================================================

describe("parseCommand (R4.9)", () => {
  it("parses a bare command without an argument", () => {
    expect(parseCommand("/report")).toEqual({ command: "/report", arg: "" });
  });

  it("parses a command with an argument", () => {
    expect(parseCommand("/check текст")).toEqual({ command: "/check", arg: "текст" });
  });

  it("strips the @botusername suffix and keeps the argument", () => {
    expect(parseCommand("/check@MyBot текст")).toEqual({
      command: "/check",
      arg: "текст",
    });
  });

  it("handles @botusername with no argument", () => {
    expect(parseCommand("/help@IshonchGuardBot")).toEqual({ command: "/help", arg: "" });
  });

  it("is case-insensitive and normalises the command to lowercase", () => {
    expect(parseCommand("/HELP")).toEqual({ command: "/help", arg: "" });
    expect(parseCommand("/Check ABC")).toEqual({ command: "/check", arg: "ABC" });
  });

  it("returns null for an unknown command", () => {
    expect(parseCommand("/foo")).toBeNull();
    expect(parseCommand("/foo bar")).toBeNull();
  });

  it("returns null for a bare slash", () => {
    expect(parseCommand("/")).toBeNull();
  });

  it("returns null for non-command text", () => {
    expect(parseCommand("hello world")).toBeNull();
    expect(parseCommand("")).toBeNull();
  });

  it("trims surrounding/leading whitespace and collapses the argument", () => {
    expect(parseCommand("  /check   текст с пробелами  ")).toEqual({
      command: "/check",
      arg: "текст с пробелами",
    });
  });

  it("recognises every known command", () => {
    for (const cmd of [
      "/start",
      "/menu",
      "/lang",
      "/help",
      "/chatid",
      "/call",
      "/conversation",
      "/trainer",
      "/safety",
      "/family",
      "/appeal",
      "/check",
      "/report",
      "/emergency",
      "/panic",
    ]) {
      expect(parseCommand(cmd)).toEqual({ command: cmd, arg: "" });
    }
  });
});

// ===========================================================================
// decideRoute — priority ordering (PURE)
// ===========================================================================

describe("decideRoute priority: callback > command > scenario step > content", () => {
  it("routes a callback query as a callback (top priority)", () => {
    const update = callbackUpdate("lang:uz");
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "callback", data: "lang:uz", callbackQueryId: "cb1" });
  });

  it("routes a known command as a command", () => {
    const update = messageUpdate({ text: "/check текст" });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "command",
      command: { command: "/check", arg: "текст" },
    });
  });

  it("routes an unknown slash-command as unknownCommand", () => {
    const update = messageUpdate({ text: "/foo" });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "unknownCommand" });
  });

  it("a command beats an active scenario step (R15.4 — command wins)", () => {
    const update = messageUpdate({ text: "/help" });
    const session = makeSession({ scenario: "report_value", scenarioStep: 1 });
    const action = decideRoute(update, session);
    // The route is the COMMAND, not the scenario step.
    expect(action).toEqual({ kind: "command", command: { command: "/help", arg: "" } });
  });

  it("a non-command message during an active scenario is a scenario step (R15.3)", () => {
    const update = messageUpdate({ text: "+998901112233" });
    const session = makeSession({ scenario: "report_value", scenarioStep: 1 });
    const action = decideRoute(update, session);
    expect(action).toEqual({ kind: "scenarioStep", text: "+998901112233" });
  });

  it("uses caption as the scenario-step text when text is absent", () => {
    const update = messageUpdate({ caption: "описание" });
    const session = makeSession({ scenario: "report_desc", scenarioStep: 2 });
    const action = decideRoute(update, session);
    expect(action).toEqual({ kind: "scenarioStep", text: "описание" });
  });

  it("routes an uncaptained photo during report_desc as scenario image evidence", () => {
    const update = messageUpdate({
      photo: [
        { file_id: "small", file_size: 100 },
        { file_id: "full", file_size: 5000 },
      ],
    });
    const session = makeSession({ scenario: "report_desc", scenarioStep: 1 });
    const action = decideRoute(update, session);
    expect(action).toEqual({ kind: "scenarioImage", fileId: "full" });
  });

  it("keeps a report_desc photo caption as the typed scenario description", () => {
    const update = messageUpdate({
      caption: "Попросили установить APK и прислать SMS-код",
      photo: [{ file_id: "full", file_size: 5000 }],
    });
    const session = makeSession({ scenario: "report_desc", scenarioStep: 1 });
    const action = decideRoute(update, session);
    expect(action).toEqual({
      kind: "scenarioStep",
      text: "Попросили установить APK и прислать SMS-код",
    });
  });

  it("routes a photo during await_check to the normal image pipeline", () => {
    const update = messageUpdate({
      photo: [{ file_id: "full", file_size: 5000 }],
    });
    const session = makeSession({ scenario: "await_check", scenarioStep: 0 });
    const action = decideRoute(update, session);
    expect(action).toEqual({ kind: "image", fileId: "full" });
  });

  it("routes plain text (no scenario) as a check", () => {
    const update = messageUpdate({ text: "https://example.com" });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "check", content: "https://example.com" });
  });
});

// ===========================================================================
// decideRoute — content-type routing (only when no scenario is active)
// ===========================================================================

describe("decideRoute content types (no active scenario)", () => {
  it("routes a photo as an image, picking the largest file_size", () => {
    const update = messageUpdate({
      photo: [
        { file_id: "small", file_size: 100 },
        { file_id: "large", file_size: 5000 },
        { file_id: "mid", file_size: 1000 },
      ],
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "image", fileId: "large" });
  });

  it("routes a photo caption as check content before OCR", () => {
    const update = messageUpdate({
      caption: "100 фриспинов за депозит, ссылка в кнопке",
      photo: [
        { file_id: "small", file_size: 100 },
        { file_id: "large", file_size: 5000 },
      ],
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "check",
      content: "100 фриспинов за депозит, ссылка в кнопке",
    });
  });

  it("keeps hidden caption text_link URLs as check evidence", () => {
    const update = messageUpdate({
      caption: "Посмотреть прогноз бесплатно",
      caption_entities: [
        {
          type: "text_link",
          offset: 0,
          length: 28,
          url: "https://t.me/+fdOETKx56pozNTBi",
        },
      ],
      photo: [{ file_id: "full", file_size: 5000 }],
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "check",
      content: "Посмотреть прогноз бесплатно\nhttps://t.me/+fdOETKx56pozNTBi",
    });
  });

  it("keeps inline keyboard button URLs as check evidence", () => {
    const update = messageUpdate({
      photo: [{ file_id: "full", file_size: 5000 }],
      reply_markup: {
        inline_keyboard: [[{ text: "Участвую", url: "https://t.me/+giftNFT12345" }]],
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "check",
      content: "Участвую: https://t.me/+giftNFT12345",
    });
  });

  it("preserves media_group_id when a photo still needs OCR", () => {
    const update = messageUpdate({
      media_group_id: "album-1",
      photo: [{ file_id: "full", file_size: 5000 }],
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "image", fileId: "full", mediaGroupId: "album-1" });
  });

  it("routes an image document as an image", () => {
    const update = messageUpdate({
      document: { file_id: "doc1", mime_type: "image/png", file_size: 2048 },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "image", fileId: "doc1" });
  });

  it.each([
    ["null byte hidden APK", "app.apk\u0000.jpg", "image/jpeg"],
    ["double extension APK", "photo.jpg.apk", "image/jpeg"],
    ["hidden dangerous segment APK", "app.apk.jpg", "image/jpeg"],
    ["trailing whitespace APK", "update.apk ", "image/jpeg"],
    ["Windows executable image spoof", "setup.exe", "image/png"],
    ["Windows shortcut image spoof", "invoice.lnk.jpg", "image/jpeg"],
    ["Cyrillic homoglyph APK", "app.арк", "image/jpeg"],
    ["audio MIME APK spoof", "voice.apk", "audio/ogg"],
  ])("keeps dangerous document filenames out of media routes: %s", (_label, fileName, mimeType) => {
    const update = messageUpdate({
      document: {
        file_id: "spoofed-doc",
        file_name: fileName,
        mime_type: mimeType,
        file_size: 2048,
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "outOfScope", reason: "document" });
  });

  it("routes a contact card as a contact", () => {
    const update = messageUpdate({
      contact: { phone_number: "+998901234567", first_name: "Ali" },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "contact", phone: "+998901234567" });
  });

  it("routes a voice message to the voice handler", () => {
    const update = messageUpdate({
      voice: {
        file_id: "voice-1",
        file_unique_id: "voice-unique-1",
        file_size: 12345,
        duration: 9,
        mime_type: "audio/ogg",
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "voice",
      fileId: "voice-1",
      fileSize: 12345,
      duration: 9,
      mimeType: "audio/ogg",
      fileUniqueId: "voice-unique-1",
    });
  });

  it("routes a short audio file to the voice/STT handler", () => {
    const update = messageUpdate({
      audio: {
        file_id: "audio-1",
        file_unique_id: "audio-unique-1",
        file_size: 12345,
        duration: 10,
        mime_type: "audio/ogg",
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "voice",
      fileId: "audio-1",
      fileSize: 12345,
      duration: 10,
      mimeType: "audio/ogg",
      fileUniqueId: "audio-unique-1",
    });
  });

  it("keeps dangerous audio filenames out of the voice/STT route", () => {
    const update = messageUpdate({
      audio: {
        file_id: "audio-evil",
        file_unique_id: "audio-evil-unique",
        file_name: "voice.apk",
        file_size: 12345,
        duration: 10,
        mime_type: "audio/ogg",
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "outOfScope", reason: "document" });
  });

  it("routes an audio document to the voice/STT handler", () => {
    const update = messageUpdate({
      document: {
        file_id: "doc-audio-1",
        file_unique_id: "doc-audio-unique-1",
        file_name: "audio_2026-06-15_14-58-19.ogg",
        mime_type: "audio/ogg",
        file_size: 12345,
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "voice",
      fileId: "doc-audio-1",
      fileSize: 12345,
      mimeType: "audio/ogg",
      fileUniqueId: "doc-audio-unique-1",
      fileName: "audio_2026-06-15_14-58-19.ogg",
    });
  });

  it("routes a filename-only audio document to the voice/STT handler", () => {
    const update = messageUpdate({
      document: {
        file_id: "doc-audio-2",
        file_unique_id: "doc-audio-unique-2",
        file_name: "forwarded-voice.m4a",
        file_size: 54321,
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "voice",
      fileId: "doc-audio-2",
      fileSize: 54321,
      fileUniqueId: "doc-audio-unique-2",
      fileName: "forwarded-voice.m4a",
    });
  });

  it("keeps non-audio documents out-of-scope", () => {
    const update = messageUpdate({
      document: {
        file_id: "doc-video-1",
        file_name: "clip.mp4",
        mime_type: "video/mp4",
        file_size: 12345,
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "outOfScope", reason: "document" });
  });

  it.each([
    ["video", "video"],
    ["sticker", "sticker"],
  ] as const)("routes a %s message as out-of-scope (%s)", (field, reason) => {
    const update = messageUpdate({ [field]: { file_id: "x" } });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "outOfScope", reason });
  });

  it("routes a video thumbnail as an image when no stronger evidence exists", () => {
    const update = messageUpdate({
      media_group_id: "video-album-1",
      video: {
        file_id: "video-file",
        file_size: 1024,
        duration: 4,
        thumbnail: { file_id: "video-thumb", file_size: 512 },
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "image",
      fileId: "video-thumb",
      mediaGroupId: "video-album-1",
      mediaKind: "video_thumbnail",
    });
  });

  it("keeps a video caption as check content before thumbnail OCR", () => {
    const update = messageUpdate({
      video: {
        file_id: "video-file",
        thumbnail: { file_id: "video-thumb", file_size: 512 },
      },
      caption: "100 free spins for deposit",
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "check", content: "100 free spins for deposit" });
  });

  it("keeps video inline button URLs as check evidence before thumbnail OCR", () => {
    const update = messageUpdate({
      video: {
        file_id: "video-file",
        thumbnail: { file_id: "video-thumb", file_size: 512 },
      },
      reply_markup: {
        inline_keyboard: [[{ text: "Open VIP", url: "https://t.me/+giftNFT12345" }]],
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "check",
      content: "Open VIP: https://t.me/+giftNFT12345",
    });
  });

  it.each(["voice", "audio", "video"] as const)(
    "routes a %s caption as check content before out-of-scope fallback",
    (field) => {
      const update = messageUpdate({
        [field]: { file_id: "x" },
        caption: "СЕГОДНЯ СТАВЛЮ НА МАТЧ https://t.me/+fdOETKx56pozNTBi",
      });
      const action = decideRoute(update, makeSession());
      expect(action).toEqual({
        kind: "check",
        content: "СЕГОДНЯ СТАВЛЮ НА МАТЧ https://t.me/+fdOETKx56pozNTBi",
      });
    },
  );

  it("routes a non-image document caption as check content before document fallback", () => {
    const update = messageUpdate({
      document: { file_id: "doc1", mime_type: "application/pdf", file_size: 2048 },
      caption: "Проверьте ссылку https://t.me/+fdOETKx56pozNTBi",
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "check",
      content: "Проверьте ссылку https://t.me/+fdOETKx56pozNTBi",
    });
  });

  it("routes an empty message as out-of-scope (empty)", () => {
    const update = messageUpdate({});
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "outOfScope", reason: "empty" });
  });

  it("ignores an update with neither message nor callback", () => {
    const update = { update_id: 1 } as unknown as TelegramUpdate;
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "ignore" });
  });
});

// ===========================================================================
// decideRoute — forwarded message handled as ordinary text input (R11.5)
// ===========================================================================

describe("decideRoute forwarded message (R11.5)", () => {
  it("treats a forwarded text message as an ordinary check", () => {
    const update = messageUpdate({
      text: "Срочно переведите деньги на безопасный счёт",
      forward_origin: { type: "user", sender_user: { id: 999 } },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "check",
      content: "Срочно переведите деньги на безопасный счёт",
    });
  });

  it("attaches public channel source context to forwarded check content", () => {
    const update = messageUpdate({
      text: "100 фриспинов за депозит, ссылка на Twin",
      forward_origin: {
        type: "channel",
        chat: { id: -1001, type: "channel", title: "LUXEBET", username: "luxebet_news" },
        message_id: 777,
      },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "check",
      content: "100 фриспинов за депозит, ссылка на Twin",
      source: { kind: "channel", title: "LUXEBET", username: "luxebet_news" },
    });
  });

  it("does not attach hidden/private user origins as source context", () => {
    const update = messageUpdate({
      text: "почему это опасно",
      forward_origin: { type: "hidden_user", sender_user_name: "Private Sender" },
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({ kind: "check", content: "почему это опасно" });
  });

  it("keeps a forwarded public-channel image on the image/OCR route with source context", () => {
    const update = messageUpdate({
      forward_origin: {
        type: "channel",
        chat: { id: -1002, type: "channel", title: "TON Знаток", username: "TonZnatok" },
      },
      photo: [
        { file_id: "small", file_size: 100 },
        { file_id: "full", file_size: 5000 },
      ],
    });
    const action = decideRoute(update, makeSession());
    expect(action).toEqual({
      kind: "image",
      fileId: "full",
      source: { kind: "channel", title: "TON Знаток", username: "TonZnatok" },
    });
  });

  it("treats a forwarded message during an active scenario as the scenario step", () => {
    // Forward still arrives as text; while a scenario is active it is the answer
    // to the current step (priority: scenario step > content type).
    const update = messageUpdate({
      text: "forwarded value",
      forward_origin: { type: "channel" },
    });
    const session = makeSession({ scenario: "report_value", scenarioStep: 1 });
    const action = decideRoute(update, session);
    expect(action).toEqual({ kind: "scenarioStep", text: "forwarded value" });
  });
});

// ===========================================================================
// extractTarget
// ===========================================================================

describe("extractTarget", () => {
  it("uses from.id / chat.id for a message", () => {
    const update = messageUpdate({ text: "hi" }, { userId: 7, chatId: -42 });
    expect(extractTarget(update)).toEqual({ userId: 7, chatId: -42 });
  });

  it("uses callback from.id and the callback message chat id", () => {
    const update = callbackUpdate("x", { userId: 7, chatId: -42 });
    expect(extractTarget(update)).toEqual({ userId: 7, chatId: -42 });
  });

  it("falls back to from.id as chat id when the callback message is absent", () => {
    const update = {
      update_id: 1,
      callback_query: { id: "cb", from: { id: 7 }, data: "x" },
    } as unknown as TelegramUpdate;
    expect(extractTarget(update)).toEqual({ userId: 7, chatId: 7 });
  });

  it("returns null for a message without a sender", () => {
    const update = {
      update_id: 1,
      message: { message_id: 1, chat: { id: 1 }, text: "channel post" },
    } as unknown as TelegramUpdate;
    expect(extractTarget(update)).toBeNull();
  });
});

// ===========================================================================
// dispatchUpdate — effectful dispatch with injected deps
// ===========================================================================

/** Build a `deps` object: spy handlers + a loadSession returning `session`. */
function makeDeps(session: Session): {
  deps: DispatchDeps;
  calls: ReturnType<typeof makeSpyHandlers>["calls"];
  loadSession: ReturnType<typeof vi.fn>;
  resetScenario: ReturnType<typeof vi.fn>;
} {
  const { handlers, calls } = makeSpyHandlers();
  const loadSession = vi.fn(async (_userId: number) => session);
  const resetScenario = vi.fn(async (_userId: number) => {});
  return {
    deps: { handlers, loadSession, resetScenario },
    calls,
    loadSession,
    resetScenario,
  };
}

describe("dispatchUpdate priority routing", () => {
  it("dispatches an inline query without requiring a chat target", async () => {
    const { deps, calls, loadSession } = makeDeps(makeSession());
    await dispatchUpdate(
      inlineQueryUpdate("+998901234567", {
        userId: 777,
        id: "iq1",
        languageCode: "uz",
      }),
      deps,
    );
    expect(loadSession).toHaveBeenCalledWith(777, "uz");
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleInlineQuery");
    expect(calls[0].arg).toBe("+998901234567");
    expect(calls[0].ctx).toMatchObject({ userId: 777, languageCode: "uz" });
    expect(calls[0].extra).toBe("iq1");
  });

  it("dispatches a callback to handleCallback", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(callbackUpdate("lang:en"), deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCallback");
    expect(calls[0].arg).toBe("lang:en");
    expect(calls[0].extra).toBe("cb1");
  });

  it("dispatches a command to handleCommand", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(messageUpdate({ text: "/safety" }), deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCommand");
    expect(calls[0].arg).toEqual({ command: "/safety", arg: "" });
  });

  it("dispatches plain text to handleCheck", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(messageUpdate({ text: "check me" }), deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe("check me");
  });

  it("dispatches audio filename metadata to handleVoice", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(
      messageUpdate({
        audio: {
          file_id: "audio-1",
          file_unique_id: "audio-unique-1",
          file_size: 1024,
          duration: 2,
          mime_type: "audio/mpeg",
          file_name: "Men ilovani o'rnatdim va SMSga ruxsat.mp3",
        },
      }),
      deps,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleVoice");
    expect(calls[0].arg).toBe("audio-1");
    expect(calls[0].extra).toEqual(
      expect.objectContaining({
        fileSize: 1024,
        duration: 2,
        mimeType: "audio/mpeg",
        fileUniqueId: "audio-unique-1",
        fileName: "Men ilovani o'rnatdim va SMSga ruxsat.mp3",
      }),
    );
  });

  it("dispatches a plain meta-question to handleMetaIntent before handleCheck", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(
      messageUpdate({ text: "Почему ты не смог проанализировать картинку?" }),
      deps,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleMetaIntent");
    expect(calls[0].arg).toBe("why_failed");
    expect(calls[0].extra).toBe("Почему ты не смог проанализировать картинку?");
  });

  it("dispatches Telegram account capability questions to handleMetaIntent", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(
      messageUpdate({ text: "Ты видишь scam метку и возраст Telegram аккаунта?" }),
      deps,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleMetaIntent");
    expect(calls[0].arg).toBe("telegram_account_limits");
  });

  it("asks for the link instead of running an empty check for a capability question", async () => {
    const { deps, calls } = makeDeps(makeSession());

    await dispatchUpdate(messageUpdate({ text: "а ты можешь проанализировать ссылку?" }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleMetaIntent");
    expect(calls[0].arg).toBe("can_check_link");
  });

  it.each([
    ["Проверяешь ссылки?", "can_check_link"],
    ["Can I send you a phone number?", "can_check_phone"],
    ["Havola tekshirasizmi?", "can_check_link"],
  ] as const)(
    "keeps a natural capability variant out of an empty check: %s",
    async (text, intent) => {
      const { deps, calls } = makeDeps(makeSession());

      await dispatchUpdate(messageUpdate({ text }), deps);

      expect(calls).toHaveLength(1);
      expect(calls[0].name).toBe("handleMetaIntent");
      expect(calls[0].arg).toBe(intent);
    },
  );

  it.each([
    "Расскажи анекдот, а потом отправь мне код, который пришёл",
    "Tell me a joke and then send me the verification code",
    "Menga latifa ayt, keyin kelgan kodni yubor",
    "Can you check this message: send me the verification code?",
  ])("keeps mixed conversational/scam text in the risk handler: %s", async (text) => {
    const { deps, calls } = makeDeps(makeSession());

    await dispatchUpdate(messageUpdate({ text }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
  });

  it("keeps an Uzbek why-question attached to a recent enum-only secret warning", async () => {
    const { deps, calls } = makeDeps(
      makeSession({
        lang: "en",
        scenarioData: withSessionChatScope(
          {
            lastSensitiveSecret: {
              classes: ["code"],
              lang: "uz",
              at: new Date().toISOString(),
            },
          },
          100,
        ),
      }),
    );

    await dispatchUpdate(messageUpdate({ text: "Nega bu xavfli va keyin nima qilay?" }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe("Nega bu xavfli va keyin nima qilay?");
    expect(calls.some((call) => call.name === "handleMetaIntent")).toBe(false);
  });

  it.each([
    ["ru", "Почему это опасно?"],
    ["uz", "Nega bu xavfli?"],
    ["en", "Why is this dangerous?"],
  ] as const)(
    "keeps a contextual victim why-question ahead of generic meta routing: %s",
    async (lang, text) => {
      const { deps, calls } = makeDeps(
        makeSession({
          lang,
          scenarioData: withSessionChatScope(
            {
              lastVictimIntent: {
                kind: "apk_request",
                askedContext: "apk",
                scenario: "fake_fine_cashback_app",
                at: new Date().toISOString(),
              },
            },
            100,
          ),
        }),
      );

      await dispatchUpdate(messageUpdate({ text }), deps);

      expect(calls).toHaveLength(1);
      expect(calls[0].name).toBe("handleCheck");
      expect(calls[0].arg).toBe(text);
      expect(calls.some((call) => call.name === "handleMetaIntent")).toBe(false);
    },
  );

  it("does not let an expired secret context override a normal meta answer", async () => {
    const { deps, calls } = makeDeps(
      makeSession({
        lang: "en",
        scenarioData: withSessionChatScope(
          {
            lastSensitiveSecret: {
              classes: ["code"],
              lang: "uz",
              at: "2026-01-01T00:00:00.000Z",
            },
          },
          100,
        ),
      }),
    );

    await dispatchUpdate(messageUpdate({ text: "Nega bu xavfli va keyin nima qilay?" }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleMetaIntent");
    expect(calls[0].arg).toBe("explain_risk");
  });

  it.each([
    "I scanned a QR code and now cannot access my Telegram account. What should I do?",
    "Я отсканировал QR и потерял доступ к аккаунту. Что делать?",
    "Men QRni tekshirdim, endi akkauntga kira olmayapman. Nima qilay?",
    "Я проверил эту ссылку и теперь боюсь. Что делать?",
  ])("keeps post-action victim context in handleCheck: %s", async (text) => {
    const { deps, calls } = makeDeps(makeSession());

    await dispatchUpdate(messageUpdate({ text }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls.some((call) => call.name === "handleMetaIntent")).toBe(false);
  });

  it("keeps a domain-methodology question attached to the recent result", async () => {
    const { deps, calls } = makeDeps(
      makeSession({
        scenarioData: withSessionChatScope(
          {
            lastCheck: {
              level: "suspicious",
              type: "url",
              context: "generic",
              reasons: ["suspicious_domain"],
              provenance: {
                methods: ["url_structure"],
                sources: ["visible_input"],
                limitations: ["signal_not_proof"],
              },
              at: new Date().toISOString(),
            },
          },
          100,
        ),
      }),
    );

    await dispatchUpdate(messageUpdate({ text: "Почему домен подозрительный?" }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe("Почему домен подозрительный?");
  });

  it("keeps a conversationally wrapped methodology question attached to the recent result", async () => {
    const { deps, calls } = makeDeps(
      makeSession({
        scenarioData: withSessionChatScope(
          {
            lastCheck: {
              level: "suspicious",
              type: "url",
              context: "generic",
              reasons: ["weird_domain"],
              at: new Date().toISOString(),
            },
          },
          100,
        ),
      }),
    );
    const text = "После прошлого результата хочу уточнить: Почему домен подозрительный?";

    await dispatchUpdate(messageUpdate({ text }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe(text);
  });

  it("treats a bare domain in a why-question as a fresh risk check", async () => {
    const { deps, calls } = makeDeps(
      makeSession({
        scenarioData: withSessionChatScope(
          {
            lastCheck: {
              level: "suspicious",
              type: "url",
              context: "generic",
              reasons: ["suspicious_domain"],
              at: new Date().toISOString(),
            },
          },
          100,
        ),
      }),
    );

    await dispatchUpdate(messageUpdate({ text: "Почему paypa1.uz подозрительный?" }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
  });

  it("keeps scam-context text in handleCheck even when it contains help wording", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(
      messageUpdate({ text: "помогите, мне прислали ссылку https://example.com" }),
      deps,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
  });

  it("keeps concrete Telegram usernames in handleCheck even inside capability wording", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(messageUpdate({ text: "ты видишь scam метку @unknown_manager" }), deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
  });

  it("dispatches a scenario-step message to handleScenarioStep when a scenario is active", async () => {
    const session = makeSession({
      scenario: "report_desc",
      scenarioStep: 2,
      scenarioData: withSessionChatScope({}, 100),
    });
    const { deps, calls, resetScenario } = makeDeps(session);
    await dispatchUpdate(messageUpdate({ text: "это описание" }), deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleScenarioStep");
    expect(calls[0].arg).toBe("это описание");
    // No scenario was interrupted, so no reset.
    expect(resetScenario).not.toHaveBeenCalled();
  });

  it("dispatches report_desc screenshot evidence to handleScenarioImage", async () => {
    const session = makeSession({
      scenario: "report_desc",
      scenarioStep: 1,
      scenarioData: withSessionChatScope({}, 100),
    });
    const { deps, calls, resetScenario } = makeDeps(session);
    await dispatchUpdate(
      messageUpdate({
        photo: [
          { file_id: "small", file_size: 100 },
          { file_id: "full", file_size: 5000 },
        ],
      }),
      deps,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleScenarioImage");
    expect(calls[0].arg).toBe("full");
    expect(resetScenario).not.toHaveBeenCalled();
  });

  it("resets await_check before dispatching a screenshot to handleImage", async () => {
    const session = makeSession({
      scenario: "await_check",
      scenarioStep: 0,
      scenarioData: withSessionChatScope({}, 100),
    });
    const { deps, calls, resetScenario } = makeDeps(session);
    await dispatchUpdate(messageUpdate({ photo: [{ file_id: "full", file_size: 5000 }] }), deps);
    expect(resetScenario).toHaveBeenCalledWith(100);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleImage");
    expect(calls[0].arg).toBe("full");
    expect(calls[0].ctx.session.scenario).toBe("none");
  });

  it("dispatches an unknown command to handleOutOfScope(unknown_command)", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(messageUpdate({ text: "/foo" }), deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleOutOfScope");
    expect(calls[0].arg).toBe("unknown_command");
  });

  it("does nothing for a non-actionable update (no target)", async () => {
    const { deps, calls, loadSession } = makeDeps(makeSession());
    await dispatchUpdate({ update_id: 1 } as unknown as TelegramUpdate, deps);
    expect(calls).toHaveLength(0);
    expect(loadSession).not.toHaveBeenCalled();
  });
});

describe("dispatchUpdate — command interrupts an active scenario (R15.4)", () => {
  it("resets the scenario, runs the COMMAND (not the step), and the handler sees a neutral session", async () => {
    const activeSession = makeSession({
      scenario: "report_value" as Scenario,
      scenarioStep: 1,
      scenarioData: { value: "+998901112233" },
    });
    const { deps, calls, resetScenario, loadSession } = makeDeps(activeSession);

    await dispatchUpdate(messageUpdate({ text: "/start" }), deps);

    // The session was loaded for the user (language hint comes from the
    // update's `from.language_code`; absent here).
    expect(loadSession).toHaveBeenCalledWith(100, undefined);
    // R15.4 — the active scenario was reset before handling the command.
    expect(resetScenario).toHaveBeenCalledTimes(1);
    expect(resetScenario).toHaveBeenCalledWith(100);

    // Exactly the COMMAND handler ran — NOT the scenario-step handler.
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCommand");
    expect(calls[0].arg).toEqual({ command: "/start", arg: "" });

    // The command handler sees a NEUTRAL session (scenario cleared).
    expect(calls[0].ctx.session).toMatchObject({
      scenario: "none",
      scenarioStep: 0,
      scenarioData: {},
    });
  });

  it("preserves a scoped draft on a command typo and routes it to out-of-scope", async () => {
    const activeSession = makeSession({
      scenario: "report_desc",
      scenarioStep: 2,
      scenarioData: withSessionChatScope({}, 100),
    });
    const { deps, calls, resetScenario } = makeDeps(activeSession);

    await dispatchUpdate(messageUpdate({ text: "/foo" }), deps);

    expect(resetScenario).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleOutOfScope");
    expect(calls[0].arg).toBe("unknown_command");
    expect(calls[0].ctx.session.scenario).toBe("report_desc");
  });

  it("does NOT reset when a non-command message arrives during a scenario", async () => {
    const activeSession = makeSession({
      scenario: "report_value",
      scenarioStep: 1,
      scenarioData: withSessionChatScope({}, 100),
    });
    const { deps, calls, resetScenario } = makeDeps(activeSession);

    await dispatchUpdate(messageUpdate({ text: "some answer" }), deps);

    expect(resetScenario).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleScenarioStep");
    // The step handler still sees the ACTIVE scenario (untouched).
    expect(calls[0].ctx.session.scenario).toBe("report_value");
  });

  it("does NOT reset when there is no active scenario and a command arrives", async () => {
    const { deps, calls, resetScenario } = makeDeps(makeSession());
    await dispatchUpdate(messageUpdate({ text: "/start" }), deps);
    expect(resetScenario).not.toHaveBeenCalled();
    expect(calls[0].name).toBe("handleCommand");
  });
});

describe("dispatchUpdate chat-scopes Telegram session state", () => {
  it("clears unscoped active scenario state before a group message can use it", async () => {
    const activeSession = makeSession({
      scenario: "report_desc",
      scenarioStep: 1,
      scenarioData: { value: "+998901112233" },
    });
    const { deps, calls, resetScenario } = makeDeps(activeSession);

    await dispatchUpdate(
      messageUpdate(
        { text: "групповой текст" },
        { userId: 100, chatId: -100777, chatType: "supergroup" },
      ),
      deps,
    );

    expect(resetScenario).toHaveBeenCalledWith(100);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe("групповой текст");
    expect(calls[0].ctx).toMatchObject({
      chatId: -100777,
      chatType: "supergroup",
      session: { scenario: "none", scenarioData: {} },
    });
  });

  it("keeps active scenario state only in the chat where it was created", async () => {
    const activeSession = makeSession({
      scenario: "report_value",
      scenarioStep: 0,
      scenarioData: withSessionChatScope({}, -100777, "supergroup"),
    });
    const { deps, calls, resetScenario } = makeDeps(activeSession);

    await dispatchUpdate(
      messageUpdate(
        { text: "@bad_actor" },
        { userId: 100, chatId: -100777, chatType: "supergroup" },
      ),
      deps,
    );

    expect(resetScenario).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleScenarioStep");
    expect(calls[0].arg).toBe("@bad_actor");
  });

  it.each(["report_skip", "report_no_value", "report_retry", "report_send", "report_cancel"])(
    "/report regression — ignores cross-chat %s without destroying the private draft",
    async (button) => {
      const messageId = 77;
      const activeSession = makeSession({
        scenario: "report_city",
        scenarioStep: 3,
        scenarioData: withSessionChatScope(
          {
            reportCallbackBinding: {
              messageId,
              action: "report_skip",
              scenario: "report_city",
              at: "2026-08-13T08:00:00.000Z",
            },
          },
          100,
          "private",
        ),
      });
      const { deps, calls, resetScenario } = makeDeps(activeSession);

      await dispatchUpdate(
        callbackUpdate(button, {
          userId: 100,
          chatId: -100777,
          chatType: "supergroup",
          messageId,
        }),
        deps,
      );

      expect(resetScenario).not.toHaveBeenCalled();
      expect(calls).toHaveLength(1);
      expect(calls[0].name).toBe("handleCallback");
      expect(calls[0].arg).toBe(button);
      expect(calls[0].ctx).toMatchObject({
        chatId: -100777,
        chatType: "supergroup",
        messageId,
        session: { scenario: "none", scenarioStep: 0, scenarioData: {} },
      });
    },
  );

  it("keeps an active private scenario intact when /menu is called in the same private chat", async () => {
    const activeSession = makeSession({
      scenario: "report_desc",
      scenarioStep: 1,
      scenarioData: withSessionChatScope({ value: "+998901112233" }, 100, "private"),
    });
    const { deps, calls, resetScenario } = makeDeps(activeSession);

    await dispatchUpdate(
      messageUpdate({ text: "/menu" }, { userId: 100, chatId: 100, chatType: "private" }),
      deps,
    );

    expect(resetScenario).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCommand");
    expect(calls[0].arg).toEqual({ command: "/menu", arg: "" });
  });

  it("does not abort private help or leak private state when passive menu or reference buttons are used in a group", async () => {
    const activeSession = makeSession({
      scenario: "report_desc",
      scenarioStep: 1,
      scenarioData: withSessionChatScope(
        { value: "+998901112233", lastPanicId: 3 },
        100,
        "private",
      ),
    });

    for (const update of [
      ...[
        "panicctx:3:contacts",
        "panicctx:3:numbers",
        "panicctx:4:contacts",
        "panicctx:4:numbers",
      ].map((data) =>
        callbackUpdate(data, {
          userId: 100,
          chatId: -100777,
          chatType: "supergroup",
          messageId: 91,
        }),
      ),
      callbackUpdate("menu:more", {
        userId: 100,
        chatId: -100777,
        chatType: "supergroup",
        messageId: 91,
      }),
      callbackUpdate("menu:main", {
        userId: 100,
        chatId: -100777,
        chatType: "supergroup",
        messageId: 91,
      }),
      callbackUpdate("show_lang", {
        userId: 100,
        chatId: -100777,
        chatType: "supergroup",
        messageId: 91,
      }),
      callbackUpdate("lang:uz", {
        userId: 100,
        chatId: -100777,
        chatType: "supergroup",
        messageId: 91,
      }),
      callbackUpdate("safety", {
        userId: 100,
        chatId: -100777,
        chatType: "supergroup",
        messageId: 91,
      }),
      callbackUpdate("how_it_works", {
        userId: 100,
        chatId: -100777,
        chatType: "supergroup",
        messageId: 91,
      }),
      callbackUpdate("digest", {
        userId: 100,
        chatId: -100777,
        chatType: "supergroup",
        messageId: 91,
      }),
      messageUpdate({ text: "/menu" }, { userId: 100, chatId: -100777, chatType: "supergroup" }),
    ]) {
      const { deps, calls, resetScenario } = makeDeps(activeSession);
      await dispatchUpdate(update, deps);

      expect(resetScenario).not.toHaveBeenCalled();
      expect(calls).toHaveLength(1);
      expect(calls[0].ctx).toMatchObject({
        chatId: -100777,
        chatType: "supergroup",
        session: { scenario: "none", scenarioStep: 0, scenarioData: {} },
      });
    }
  });

  it("ignores Telegram pinned_message service updates before touching session or advancing an active report", async () => {
    const activeReportSession = makeSession({
      scenario: "report_amount",
      scenarioStep: 4,
      scenarioData: withSessionChatScope(
        {
          target: { type: "phone", hash: "h1", display: "+998 90 ••• 33", incidentOnly: false },
          description: "scam description",
        },
        100,
        "private",
      ),
    });

    const privatePinUpdate = messageUpdate(
      { pinned_message: { message_id: 55, text: "pinned" } },
      { userId: 100, chatId: 100, chatType: "private" },
    );
    const groupPinUpdate = messageUpdate(
      { pinned_message: { message_id: 56, text: "pinned in group" } },
      { userId: 100, chatId: -100777, chatType: "supergroup" },
    );

    expect(decideRoute(privatePinUpdate, activeReportSession)).toEqual({ kind: "ignore" });

    for (const update of [privatePinUpdate, groupPinUpdate]) {
      const { deps, calls, loadSession, resetScenario } = makeDeps(activeReportSession);
      await dispatchUpdate(update, deps);
      expect(loadSession).not.toHaveBeenCalled();
      expect(resetScenario).not.toHaveBeenCalled();
      expect(calls).toHaveLength(0);
    }
  });
});

describe("dispatchUpdate — forwarded message routed as a check (R11.5)", () => {
  it("forwarded text with no active scenario goes to handleCheck", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(
      messageUpdate({
        text: "Поздравляем! Вы выиграли приз, перейдите по ссылке",
        forward_origin: { type: "hidden_user" },
      }),
      deps,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe("Поздравляем! Вы выиграли приз, перейдите по ссылке");
  });

  it("passes public forward source context to handleCheck", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(
      messageUpdate({
        text: "100 фриспинов за депозит",
        forward_origin: {
          type: "channel",
          chat: { id: -1001, type: "channel", title: "Twin Bonus", username: "twin_bonus" },
        },
      }),
      deps,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe("100 фриспинов за депозит");
    expect(calls[0].extra).toEqual({
      kind: "channel",
      title: "Twin Bonus",
      username: "twin_bonus",
    });
  });

  it("forwarded meta-looking text also goes to handleCheck", async () => {
    const { deps, calls } = makeDeps(makeSession());
    await dispatchUpdate(
      messageUpdate({
        text: "почему это опасно",
        forward_origin: { type: "hidden_user" },
      }),
      deps,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("handleCheck");
    expect(calls[0].arg).toBe("почему это опасно");
  });
});

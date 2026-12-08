// Tests for panic menu submenu/edit flow (task 7.7).
//
// Verifies the panic callback handler in misc.ts for:
//   - `panic:more` sends a visible page 2 keyboard
//   - `panic:more2` sends a visible page 3 keyboard
//   - `panic:back` sends a visible page 1 keyboard
//   - `panic:back2` sends a visible page 2 keyboard
//   - `panic:N` sends a new message (not edit)
//
// Validates: Requirements 4.2, 4.3, 4.5
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuardianAngelSnapshot } from "@/lib/telegram/guardian-angel";
import type { HandlerCtx } from "@/lib/telegram/router";
import type { Session } from "@/lib/telegram/session.server";
import type { InlineKeyboard } from "@/lib/telegram/api.server";

// ---------------------------------------------------------------------------
// Hoisted capture buffers for mocks
// ---------------------------------------------------------------------------

const h = vi.hoisted(() => ({
  sendCalls: [] as { chatId: number; text: string; keyboard?: unknown }[],
  editCalls: [] as { chatId: number; messageId: number; text: string; keyboard?: unknown }[],
  answerCalls: [] as string[],
  saveCalls: [] as { userId: number; patch: unknown }[],
  audioCalls: [] as unknown[],
  mediaConsentCalls: [] as Array<{ context: HandlerCtx; callback: unknown }>,
  // Mutable editMessageText result — swap per test.
  editResult: { current: { ok: true } as { ok: boolean } },
  // Opt-in: exercise the same per-message binding used when Telegram returns message_id.
  sentMessageId: undefined as number | undefined,
}));

// Mock the Telegram API module
vi.mock("@/lib/telegram/api.server", () => ({
  sendMessage: (opts: { chatId: number; text: string; keyboard?: unknown }) => {
    h.sendCalls.push({ chatId: opts.chatId, text: opts.text, keyboard: opts.keyboard });
    return Promise.resolve({ ok: true, messageId: h.sentMessageId });
  },
  sendAudioFile: (opts: unknown) => {
    h.audioCalls.push(opts);
    return Promise.resolve({ ok: true });
  },
  editMessageText: (opts: {
    chatId: number;
    messageId: number;
    text: string;
    keyboard?: unknown;
  }) => {
    h.editCalls.push({
      chatId: opts.chatId,
      messageId: opts.messageId,
      text: opts.text,
      keyboard: opts.keyboard,
    });
    return Promise.resolve(h.editResult.current);
  },
  answerCallbackQuery: (id: string) => {
    h.answerCalls.push(id);
    return Promise.resolve();
  },
  escapeMarkdownV2: (s: string) => s,
}));

// Mock the session store (not used by panic flow, but misc.ts imports it)
vi.mock("@/lib/telegram/session.server", () => ({
  setLanguage: () => Promise.resolve({ ok: true }),
  saveSession: (userId: number, patch: unknown) => {
    h.saveCalls.push({ userId, patch });
    return Promise.resolve({ ok: true });
  },
  resetScenario: () => Promise.resolve(),
  withSessionChatScope: (
    data: Record<string, unknown> | undefined,
    chatId: number,
    chatType = "private",
  ) => ({ ...(data ?? {}), chatScope: { chatId, chatType } }),
}));

vi.mock("@/lib/telegram/media-provider-consent.server", () => ({
  assertMediaProviderTransferAllowed: () => Promise.resolve(),
  handleMediaProviderConsentCallback: (context: HandlerCtx, callback: unknown) => {
    h.mediaConsentCalls.push({ context, callback });
    return Promise.resolve("granted");
  },
  isMediaProviderConsentStorageError: () => false,
  sendMediaProviderConsentFailure: () => Promise.resolve(),
}));

import { handleCallback } from "./misc";
import { bt } from "@/lib/telegram/bot-i18n";
import {
  buildEmergencyFollowUpText,
  buildPanicKeyboardPage1,
  buildPanicKeyboardPage2,
  buildPanicKeyboardPage3,
  buildPanicMenuText,
  type PanicScenarioId,
} from "@/lib/telegram/emergency";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const USER_ID = 100;
const CHAT_ID = 200;
const MESSAGE_ID = 42;

function makeCtx(overrides: Partial<HandlerCtx> = {}): HandlerCtx {
  return {
    chatId: CHAT_ID,
    userId: USER_ID,
    session: {
      telegramUserId: USER_ID,
      lang: "ru",
      scenario: "none",
      scenarioStep: 0,
      scenarioData: {},
      updatedAt: new Date(0).toISOString(),
    } as Session,
    messageId: MESSAGE_ID,
    ...overrides,
  };
}

function callbackData(keyboard: unknown): string[] {
  if (!Array.isArray(keyboard)) return [];
  return (keyboard as { callback_data?: string }[][])
    .flat()
    .map((b) => b.callback_data)
    .filter((d): d is string => typeof d === "string");
}

beforeEach(() => {
  h.sentMessageId = undefined;
  h.sendCalls.length = 0;
  h.editCalls.length = 0;
  h.answerCalls.length = 0;
  h.saveCalls.length = 0;
  h.audioCalls.length = 0;
  h.mediaConsentCalls.length = 0;
  h.editResult.current = { ok: true };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("trusted recipient of the ready phrase on the blackmail menus", () => {
  const labels = {
    ru: {
      names: ["Шантаж фото/видео", "Угрожают публикацией", "Мне меньше 18 лет"],
      script: "Готовая фраза",
      trusted: /доверя|близкому/iu,
      ask: /помоги|побудь|помощ/iu,
      noReply: /(?:можно не отвечать|отвечать не нужно|не нужно отвечать)/iu,
      noMedia: /не (?:пере|от)?сылайте|не отправля(?:йте|й) фото/iu,
      adult: /взросло/iu,
    },
    uz: {
      names: ["Foto/video shantaji", "Chop etish tahdidi", "18 yoshdan kichikman"],
      script: "Tayyor jumla",
      trusted: /ishon|yaqiningiz/iu,
      ask: /yordam|yonimda/iu,
      noReply: /javob (?:berish(?:ingiz)? shart emas|bermasang ham bo.ladi)/iu,
      noMedia: /(?:surat|foto|video).*yuborma(?:ng)?\b/iu,
      adult: /katta/iu,
    },
    en: {
      names: ["Photo/video blackmail", "Threatens to publish", "I'm under 18"],
      script: "Ready phrase",
      trusted: /trust/iu,
      ask: /help|stay with me/iu,
      noReply: /(?:do not (?:need|have) to reply|don’t have to reply)/iu,
      noMedia: /(?:do not|don’t) (?:forward|send)(?: any)? photos/iu,
      adult: /adult/iu,
    },
  };
  const visibleButton = (label: string) => {
    const keyboard = (h.sendCalls.at(-1)?.keyboard ?? h.editCalls.at(-1)?.keyboard) as {
      text: string;
      callback_data: string;
    }[][];
    const button = keyboard.flat().find((item) => item.text === label);
    expect(button, label).toBeDefined();
    return button!.callback_data;
  };
  describe.each(["ru", "uz", "en"] as const)("%s", (lang) => {
    it.each([7, 9, 10] as const)(
      "takes actual menu and script buttons for SOS %i without messaging anyone else",
      async (id) => {
        const ctx = makeCtx();
        ctx.session.lang = lang;
        const copy = labels[lang];
        await handleCallback("panic:more", ctx);
        await handleCallback(visibleButton(copy.names[[7, 9, 10].indexOf(id)]!), ctx);
        await handleCallback(visibleButton(copy.script), ctx);
        const screen = h.sendCalls.at(-1)!.text;
        const quote = screen.match(/^>\*([«“].+)\*$/mu);
        expect(quote).not.toBeNull();
        const toWhom = screen.slice(0, quote!.index);
        expect(toWhom).toMatch(copy.trusted);
        if (id === 10) expect(toWhom).toMatch(copy.adult);
        expect(quote![1]).toMatch(copy.ask);
        expect(screen).toMatch(copy.noReply);
        if (id !== 9) expect(screen).toMatch(copy.noMedia);
        // The historical contextual voice callback consumes this same plain-text script.
        const spoken = buildEmergencyFollowUpText("script", id, lang);
        expect(spoken).toContain(quote![1]);
        expect(spoken).toMatch(copy.noReply);
        expect(h.sendCalls.every((call) => call.chatId === ctx.chatId)).toBe(true);
      },
    );
  });
});

describe("voice_correct callback", () => {
  it("asks for a corrected transcript and routes the next message through text check", async () => {
    await handleCallback("voice_correct", makeCtx());

    expect(h.saveCalls).toEqual([
      {
        userId: USER_ID,
        patch: expect.objectContaining({
          scenario: "await_check",
          scenarioStep: 0,
        }),
      },
    ]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toContain("исправленный текст");
  });
});

describe("media provider consent callbacks", () => {
  it.each(["image", "voice"] as const)(
    "routes an exact %s approval to the durable consent boundary",
    async (kind) => {
      const context = makeCtx();
      await handleCallback(`media_consent:${kind}`, context, `consent-${kind}`);

      expect(h.answerCalls).toContain(`consent-${kind}`);
      expect(h.mediaConsentCalls).toEqual([{ context, callback: { action: "allow", kind } }]);
      expect(h.saveCalls).toHaveLength(0);
    },
  );
});

// ===========================================================================
// panic:more → edits in-place to page 2 (falls back to sendMessage)
// ===========================================================================

describe("panic:more — edits in-place to page 2", () => {
  it("edits the panic menu message in-place with page 2 keyboard when messageId is present", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:more", ctx);

    expect(h.editCalls).toHaveLength(1);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.editCalls[0].chatId).toBe(CHAT_ID);
    expect(h.editCalls[0].messageId).toBe(MESSAGE_ID);
    expect(h.editCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.editCalls[0].keyboard).toEqual(buildPanicKeyboardPage2("ru"));
  });

  it("sends a new message when messageId is absent", async () => {
    const ctx = makeCtx({ messageId: undefined });
    await handleCallback("panic:more", ctx);

    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.sendCalls[0].keyboard).toEqual(buildPanicKeyboardPage2("ru"));
  });
});

// ===========================================================================
// panic:more2 → edits in-place to page 3
// ===========================================================================

describe("panic:more2 — edits in-place to page 3", () => {
  it("edits the panic menu message in-place with page 3 keyboard when messageId is present", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:more2", ctx);

    expect(h.editCalls).toHaveLength(1);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.editCalls[0].chatId).toBe(CHAT_ID);
    expect(h.editCalls[0].messageId).toBe(MESSAGE_ID);
    expect(h.editCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.editCalls[0].keyboard).toEqual(buildPanicKeyboardPage3("ru"));
  });

  it("sends a new message when messageId is absent", async () => {
    const ctx = makeCtx({ messageId: undefined });
    await handleCallback("panic:more2", ctx);

    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.sendCalls[0].keyboard).toEqual(buildPanicKeyboardPage3("ru"));
  });
});

// ===========================================================================
// panic:back → edits in-place to page 1
// ===========================================================================

describe("panic:back — edits in-place to page 1", () => {
  it("edits the panic menu message in-place with page 1 keyboard when messageId is present", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:back", ctx);

    expect(h.editCalls).toHaveLength(1);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.editCalls[0].chatId).toBe(CHAT_ID);
    expect(h.editCalls[0].messageId).toBe(MESSAGE_ID);
    expect(h.editCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.editCalls[0].keyboard).toEqual(buildPanicKeyboardPage1("ru"));
  });

  it("sends a new message when messageId is absent", async () => {
    const ctx = makeCtx({ messageId: undefined });
    await handleCallback("panic:back", ctx);

    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.sendCalls[0].keyboard).toEqual(buildPanicKeyboardPage1("ru"));
  });
});

// ===========================================================================
// panic:back2 → edits in-place to page 2
// ===========================================================================

describe("panic:back2 — edits in-place to page 2", () => {
  it("edits the panic menu message in-place with page 2 keyboard when messageId is present", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:back2", ctx);

    expect(h.editCalls).toHaveLength(1);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.editCalls[0].chatId).toBe(CHAT_ID);
    expect(h.editCalls[0].messageId).toBe(MESSAGE_ID);
    expect(h.editCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.editCalls[0].keyboard).toEqual(buildPanicKeyboardPage2("ru"));
  });

  it("sends a new message when messageId is absent", async () => {
    const ctx = makeCtx({ messageId: undefined });
    await handleCallback("panic:back2", ctx);

    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.sendCalls[0].keyboard).toEqual(buildPanicKeyboardPage2("ru"));
  });
});

// ===========================================================================
// Pagination falls back to sendMessage if edit fails.
// ===========================================================================

describe("panic pagination — fallback when editMessageText fails", () => {
  it("falls back to sendMessage when editMessageText fails", async () => {
    h.editResult.current = { ok: false };
    const ctx = makeCtx();
    await handleCallback("panic:more", ctx);

    expect(h.editCalls).toHaveLength(1);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toBe(
      `*Срочная помощь*\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.`,
    );
    expect(h.sendCalls[0].keyboard).toEqual(buildPanicKeyboardPage2("ru"));
  });
});

// ===========================================================================
// panic:N — sends a new message (not edit)
// ===========================================================================

describe("panic:N — scenario text sent as a new message", () => {
  it("sends a new message for panic:1 (not edit)", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:1", ctx);

    // Should NOT attempt to edit
    expect(h.editCalls).toHaveLength(0);
    // Should send a new message
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    // Text should contain the bank-code scenario title, the first action and no competing directory
    expect(h.sendCalls[0].text).toContain("Передал код банка");
    expect(h.sendCalls[0].text).toContain("Сейчас позвоните в свой банк");
    expect(h.sendCalls[0].text).not.toContain("102");
    expect(h.sendCalls[0].text).not.toContain("`");
  });

  it("sends a new message for panic:5 (not edit)", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:5", ctx);

    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toContain("Telegram");
  });

  it("sends a new message for panic:10 (not edit)", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:10", ctx);

    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
  });

  it("sends a new message for panic:15 (not edit)", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:15", ctx);

    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    expect(h.sendCalls[0].text).toContain("Госвыплата");
  });

  it("adds contextual follow-up buttons to scenario text messages", async () => {
    const ctx = makeCtx();
    await handleCallback("panic:3", ctx);

    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual(
      expect.arrayContaining([
        "panicctx:3:more",
        "panicctx:3:contacts",
        "panicctx:3:script",
        "family:notify",
      ]),
    );
  });

  it("keeps live-call government context for follow-up callback text", async () => {
    const base = makeCtx();
    const ctx = makeCtx({
      session: {
        ...base.session,
        scenarioData: {
          lastPanicId: 6,
          lastPanicAt: new Date(0).toISOString(),
          lastLiveCallContext: "government",
        },
      },
    });

    await handleCallback("panicctx:6:contacts", ctx);

    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Официальный канал госоргана");
    expect(h.sendCalls[0].text).not.toContain("Проверьте мой счёт");
    expect(h.saveCalls).toHaveLength(1);
    expect(h.saveCalls[0].patch).toEqual(
      expect.objectContaining({
        scenarioData: expect.objectContaining({
          lastPanicId: 6,
          lastLiveCallContext: "government",
        }),
      }),
    );
  });

  it.each([
    ["ru", "Показать номера банков и служб", "оборота карты"],
    ["uz", "Bank va xizmat raqamlari", "kartaning orqa"],
    ["en", "Bank and service numbers", "back of your card"],
  ] as const)(
    "lets the user read one safe action, then open and leave the phone directory (%s)",
    async (lang, label, source) => {
      const ctx = makeCtx({ session: { ...makeCtx().session, lang } });
      await handleCallback("panicctx:6:contacts", ctx);
      const first = h.sendCalls.at(-1)!;
      expect(first.text.split("\n").filter((line) => line.startsWith(">"))).toHaveLength(1);
      expect(first.text.replaceAll("\\", "")).toContain(source);
      expect(first.text).toContain("102");
      expect(first.text).not.toMatch(/UZCARD|UZCERT|1344/i);
      const row = (first.keyboard as InlineKeyboard).find((row) =>
        row.some((b) => b.text === label),
      );
      expect(row).toHaveLength(1);
      const writesBeforeDirectory = h.saveCalls.length;
      await handleCallback(row![0].callback_data!, ctx);
      expect(h.saveCalls.length).toBe(writesBeforeDirectory);
      const directory = h.sendCalls.at(-1)!;
      expect(directory.text).toMatch(/1344/);
      expect(directory.text).toContain("UZCARD");
      expect(directory.text).toContain("102");
      expect(directory.text.split("\n\n").length).toBeGreaterThanOrEqual(3);
      const back = (directory.keyboard as InlineKeyboard)
        .flat()
        .find((b) => b.text.startsWith("←"));
      expect(back?.callback_data).toBe("panicctx:6:contacts");
      await handleCallback(back!.callback_data!, ctx);
      expect(h.sendCalls.at(-1)?.text).toBe(first.text);
    },
  );

  it("keeps a newer APK emergency intact when reading and leaving an older call directory", async () => {
    const ctx = makeCtx({
      session: {
        ...makeCtx().session,
        scenarioData: { lastPanicId: 2, lastPanicAt: new Date().toISOString() },
      },
    });
    await handleCallback("panicctx:6:numbers", ctx);
    const back = (h.sendCalls.at(-1)!.keyboard as InlineKeyboard).flat()[0];
    await handleCallback(back.callback_data!, ctx);
    expect(h.sendCalls).toHaveLength(2);
    expect(h.saveCalls).toHaveLength(0);
    expect(h.sendCalls.at(-1)!.text).not.toContain("Откройте приложение банка");
  });

  it("handles every panic scenario button with a concrete response and stored context", async () => {
    const panicIds: PanicScenarioId[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

    for (const panicId of panicIds) {
      h.sendCalls.length = 0;
      h.editCalls.length = 0;
      h.saveCalls.length = 0;

      await handleCallback(`panic:${panicId}`, makeCtx());

      expect(h.editCalls, `panic:${panicId}`).toHaveLength(0);
      expect(h.sendCalls, `panic:${panicId}`).toHaveLength(1);
      expect(h.sendCalls[0].chatId, `panic:${panicId}`).toBe(CHAT_ID);
      expect(h.sendCalls[0].text.length, `panic:${panicId}`).toBeGreaterThan(40);
      expect(h.saveCalls, `panic:${panicId}`).toHaveLength(1);
      expect(h.saveCalls[0].patch, `panic:${panicId}`).toEqual(
        expect.objectContaining({
          scenario: "none",
          scenarioStep: 0,
          scenarioData: expect.objectContaining({
            lastPanicId: panicId,
            chatScope: expect.objectContaining({ chatId: CHAT_ID }),
          }),
        }),
      );
    }
  });
});

// ===========================================================================
// livecall:tell_family — distinct guidance, not a duplicate hangup response
// ===========================================================================

describe("livecall:tell_family — routes to Family Shield notify", () => {
  it("sends a dedicated family response (manual fallback when storage is unavailable)", async () => {
    const ctx = makeCtx();
    await handleCallback("livecall:tell_family", ctx);

    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(CHAT_ID);
    // In tests Supabase is not available, so the real notify attempt degrades
    // to the manual "call a relative yourself" advice instead of failing silently.
    expect(h.sendCalls[0].text).toContain("позвоните близкому сами");
    expect(h.sendCalls[0].text).not.toMatch(/банк/iu);
    expect(h.sendCalls[0].text).not.toBe(bt("live_call_hangup", "ru"));
  });
});

describe("Guardian Angel callbacks", () => {
  const guardianActions = [
    "guardian:next",
    "guardian:done",
    "guardian:safe_call",
    "guardian:full_plan",
  ] as const;

  function makeGuardianCtx(): HandlerCtx {
    const at = new Date().toISOString();
    const guardian: GuardianAngelSnapshot = {
      level: "high_risk",
      type: "url",
      reasons: ["asks_for_sms_code", "impersonates_bank"],
      at,
    };
    return makeCtx({
      session: {
        telegramUserId: USER_ID,
        lang: "ru",
        scenario: "none",
        scenarioStep: 0,
        scenarioData: {
          guardian,
          replyCheckContexts: [
            {
              messageId: MESSAGE_ID,
              snapshot: {
                level: "high_risk",
                type: "url",
                context: "generic",
                reasons: [...guardian.reasons],
                at,
              },
              guardian,
            },
          ],
        },
        updatedAt: new Date(0).toISOString(),
      } as Session,
    });
  }

  it("answers the next-step callback from stored safe high-risk context", async () => {
    const ctx = makeGuardianCtx();

    await handleCallback("guardian:next", ctx);

    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Следующий безопасный шаг");
    expect(callbackData(h.sendCalls[0].keyboard)).toContain("guardian:done");
  });

  const bankCases = [
    [
      "ru",
      "Дозвонился",
      "Не дозвонился",
      /удалось связаться с банком/iu,
      /оператору/iu,
      /другой официальный канал/iu,
      /другого (?:доверенного |безопасного )?телефона/iu,
      /не открывайте банковское приложение/iu,
    ],
    [
      "uz",
      "Bog‘landim",
      "Bog‘lana olmadim",
      /bank bilan bog‘lana oldingizmi/iu,
      /operatorga/iu,
      /boshqa rasmiy/iu,
      /boshqa ishonchli telefon/iu,
      /bank ilovasini ochmang/iu,
    ],
    [
      "en",
      "I reached the bank",
      "I couldn’t reach them",
      /did you reach your bank/iu,
      /tell the bank/iu,
      /another official/iu,
      /another trusted phone/iu,
      /do not open (?:the|your) banking app/iu,
    ],
  ] as const;

  it.each(bankCases)(
    "scopes the bank check-in and both paths to the original message (%s)",
    async (lang, yes, no, question, reached, missed) => {
      const ctx = makeGuardianCtx();
      ctx.session.lang = lang;
      h.sentMessageId = MESSAGE_ID + 1;
      await handleCallback("guardian:done", ctx);
      const saved = h.saveCalls.at(-1)?.patch as { scenarioData: Session["scenarioData"] };
      expect(saved.scenarioData.replyCheckContexts?.at(-1)?.messageId).toBe(MESSAGE_ID + 1);
      const answerCtx = {
        ...ctx,
        messageId: MESSAGE_ID + 1,
        session: { ...ctx.session, scenarioData: saved.scenarioData },
      };
      h.sentMessageId = undefined;
      expect(h.sendCalls[0].text).toMatch(question);
      const buttons = (
        h.sendCalls[0].keyboard as Array<Array<{ text: string; callback_data: string }>>
      ).flat();
      const affirmative = buttons.find((b) => b.text === yes),
        negative = buttons.find((b) => b.text === no);
      expect(affirmative).toBeDefined();
      expect(negative).toBeDefined();
      expect(buttons).toHaveLength(2);
      for (const [button, expectation] of [
        [affirmative!, reached],
        [negative!, missed],
      ] as const) {
        await handleCallback(button.callback_data, answerCtx);
        const reply = h.sendCalls.at(-1)!;
        expect(reply.text).toMatch(expectation);
        expect(reply.text).not.toMatch(question);
        expect(callbackData(reply.keyboard)).not.toContain("guardian:done");
        await handleCallback(button.callback_data, { ...ctx, messageId: MESSAGE_ID + 900 });
        const stale = h.sendCalls.at(-1)!;
        expect(stale.text).not.toMatch(expectation);
        expect(stale.keyboard).toBeUndefined();
      }
    },
  );

  it.each(bankCases)(
    "keeps the other-device instruction on the APK number card (%s)",
    async (lang, _yes, _no, _question, _reached, _missed, trusted, neverOpen) => {
      const ctx = makeGuardianCtx();
      ctx.session.lang = lang;
      const original = ctx.session.scenarioData.replyCheckContexts![0].guardian!;
      original.type = "apk";
      original.reasons = ["apk_download_link"];
      await handleCallback("guardian:safe_call", ctx);
      expect(h.sendCalls[0].text).toMatch(trusted);
      expect(h.sendCalls[0].text).toMatch(neverOpen);
    },
  );

  it.each(guardianActions)(
    "answers %s from stored safe high-risk context",
    async (guardianAction) => {
      await handleCallback(guardianAction, makeGuardianCtx());

      expect(h.sendCalls).toHaveLength(1);
      if (guardianAction === "guardian:done") {
        expect(h.sendCalls[0].text).toContain("Удалось связаться с банком?");
        expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
          "guardian:bank_reached",
          "guardian:bank_not_reached",
        ]);
        return;
      }
      expect(h.sendCalls[0].text.length).toBeGreaterThan(40);
      expect(callbackData(h.sendCalls[0].keyboard)).toEqual(
        expect.arrayContaining([
          "guardian:next",
          "guardian:done",
          "guardian:safe_call",
          "guardian:full_plan",
          "check_another",
        ]),
      );
    },
  );

  it("does not answer a bank-only callback with unrelated or expired message context", async () => {
    const ctx = makeGuardianCtx();
    const stored = ctx.session.scenarioData.replyCheckContexts![0];
    stored.guardian = { ...stored.guardian!, type: "apk", reasons: ["apk_download_link"] };
    await handleCallback("guardian:bank_reached", ctx);
    expect(h.sendCalls.at(-1)?.text).toContain("не вижу");
    expect(h.sendCalls.at(-1)?.keyboard).toBeUndefined();
    expect(h.saveCalls).toHaveLength(0);
    const stale = makeGuardianCtx();
    stale.session.scenarioData.replyCheckContexts![0].snapshot.at = "2001-01-01T00:00:00Z";
    await handleCallback("guardian:bank_not_reached", stale);
    expect(h.sendCalls.at(-1)?.keyboard).toBeUndefined();
  });

  it("uses Guardian A from the clicked message even when current session Guardian is B", async () => {
    const ctx = makeGuardianCtx();
    ctx.session.scenarioData.guardian = {
      level: "high_risk",
      type: "payment",
      reasons: ["investment_fast_profit_pitch"],
      at: new Date().toISOString(),
    };

    await handleCallback("guardian:safe_call", ctx);

    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("банк");
    expect(h.sendCalls[0].text).not.toContain("крипт");
  });

  it("never falls back to the current Guardian when the clicked message has no binding", async () => {
    const ctx = makeGuardianCtx();
    ctx.session.scenarioData.replyCheckContexts = [];

    await handleCallback("guardian:next", ctx);

    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("не вижу активной опасной проверки");
    expect(h.sendCalls[0].keyboard).toBeUndefined();
  });

  it("acknowledges a stale Guardian voice callback without invoking audio generation", async () => {
    const ctx = makeGuardianCtx();
    ctx.session.scenarioData.replyCheckContexts = [];

    await handleCallback("voiceout:guardian", ctx, "guardian-voice-stale");

    expect(h.answerCalls).toEqual(["guardian-voice-stale"]);
    expect(h.audioCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("нет безопасного контекста");
  });

  it("does not pretend to remember a high-risk context when none is stored", async () => {
    await handleCallback("guardian:next", makeCtx());

    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("не вижу активной опасной проверки");
    expect(h.sendCalls[0].keyboard).toBeUndefined();
  });

  it.each(guardianActions)(
    "does not answer %s with stale details when no Guardian context is stored",
    async (guardianAction) => {
      await handleCallback(guardianAction, makeCtx());

      expect(h.sendCalls).toHaveLength(1);
      expect(h.sendCalls[0].text.length).toBeGreaterThan(40);
      expect(h.sendCalls[0].keyboard).toBeUndefined();
    },
  );
});

describe("handleCallback — safety rules navigation", () => {
  it.each([
    ["ru", "Новая проверка", "← Назад"],
    ["uz", "Yangi tekshiruv", "← Orqaga"],
    ["en", "New check", "← Back"],
  ] as const)(
    "attaches localized New Check and Back buttons to the safety rules card (%s)",
    async (lang, expectedCheck, expectedBack) => {
      const ctx = makeCtx();
      ctx.session.lang = lang;
      await handleCallback("safety", ctx, `cb-safety-${lang}`);

      expect(h.answerCalls).toEqual([`cb-safety-${lang}`]);
      expect(h.sendCalls).toHaveLength(1);
      const kb = h.sendCalls[0].keyboard as InlineKeyboard | undefined;
      expect(kb).toBeDefined();
      const buttons = kb!.flat();
      expect(buttons.map((btn) => btn.callback_data)).toEqual(["check_another", "menu:more"]);
      expect(buttons.map((btn) => btn.text)).toEqual([expectedCheck, expectedBack]);
    },
  );
});

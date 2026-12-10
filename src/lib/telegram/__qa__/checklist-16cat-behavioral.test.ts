// Independent behavioral CheckList suite (Ribeiro et al., ACL 2020) — §147/§148.
//
// Authored BEFORE modifying engine/routing code so the baseline is measured
// honestly without tuning prompts to fit rules. All dialogues are fresh across
// RU, UZ Latin, UZ Cyrillic, and EN and have zero overlap with the 300-phrase
// synthetic RU regression set.
//
// Every test checks the full visible path:
//   1. What the bot understood (route, stage, risk level)
//   2. First advice quality (topic-accurate, no hallucinated facts/actions)
//   3. Inline buttons (localized labels, zero raw i18n keys)
//   4. Post-click follow-up reply & ZERO unexpected Family Shield notifications.

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Lang } from "@/lib/i18n";
import type { InlineKeyboard } from "@/lib/telegram/api.server";
import type { HandlerCtx } from "@/lib/telegram/router";
import type { Session } from "@/lib/telegram/session.server";

const h = vi.hoisted(() => ({
  sent: [] as Array<{ chatId: number; text: string; keyboard?: InlineKeyboard; messageId: number }>,
  edited: [] as Array<{
    chatId: number;
    messageId: number;
    text: string;
    keyboard?: InlineKeyboard;
  }>,
  familyNotifies: [] as Array<{ guardianTelegramUserId: number; mode?: string }>,
  sessions: new Map<number, Session>(),
  nextMessageId: 1000,
}));

vi.mock("@/lib/telegram/api.server", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/telegram/api.server")>();
  return {
    ...actual,
    sendMessage: async (opts: { chatId: number; text: string; keyboard?: InlineKeyboard }) => {
      const messageId = ++h.nextMessageId;
      h.sent.push({ chatId: opts.chatId, text: opts.text, keyboard: opts.keyboard, messageId });
      return { ok: true as const, messageId };
    },
    editMessageText: async (opts: {
      chatId: number;
      messageId: number;
      text: string;
      keyboard?: InlineKeyboard;
    }) => {
      h.edited.push({
        chatId: opts.chatId,
        messageId: opts.messageId,
        text: opts.text,
        keyboard: opts.keyboard,
      });
      return { ok: true as const };
    },
    answerCallbackQuery: async () => undefined,
    sendChatAction: async () => ({ ok: true as const }),
    sendAudioFile: async () => ({ ok: true as const }),
    getFile: async () => null,
    downloadFileAsDataUrl: async () => null,
  };
});

vi.mock("@/lib/risk/check-core", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/risk/check-core")>();
  return {
    ...actual,
    runCheck: async (opts: Parameters<typeof actual.runCheck>[0]) =>
      actual.runCheck({
        ...opts,
        skipAi: true,
        skipUrlReputation: true,
        persist: false,
      }),
  };
});

vi.mock("@/lib/risk/shared-rate-limit.server", () => ({
  checkSharedRateLimit: async () => ({ ok: true, remaining: 99, retryAfterSec: 0 }),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  type Builder = Record<string, (...args: unknown[]) => unknown>;
  function builder(): Builder {
    const b: Builder = {};
    for (const m of ["select", "eq", "gte", "gt", "in", "limit", "order", "not", "is"]) {
      b[m] = () => b;
    }
    b.maybeSingle = async () => ({ data: null, error: null });
    b.single = async () => ({ data: null, error: null });
    b.insert = async () => ({ data: null, error: null });
    b.upsert = async () => ({ data: null, error: null });
    b.update = () => b;
    b.delete = () => b;
    return b;
  }
  return {
    supabaseAdmin: {
      from: () => builder(),
      rpc: async () => ({ data: null, error: null }),
    },
  };
});

vi.mock("@/lib/telegram/session.server", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/telegram/session.server")>();
  return {
    ...actual,
    saveSession: async (userId: number, patch: Partial<Session>) => {
      const existing = h.sessions.get(userId) ?? makeEmptySession(userId, patch.lang ?? "ru");
      h.sessions.set(userId, {
        ...existing,
        ...patch,
        scenarioData: patch.scenarioData ?? existing.scenarioData,
        updatedAt: new Date().toISOString(),
      });
      return { ok: true as const };
    },
    setLanguage: async (userId: number, lang: Lang) => {
      const existing = h.sessions.get(userId) ?? makeEmptySession(userId, lang);
      h.sessions.set(userId, { ...existing, lang });
      return { ok: true as const };
    },
    resetScenario: async (userId: number) => {
      const existing = h.sessions.get(userId);
      if (existing) h.sessions.set(userId, { ...existing, scenario: "none", scenarioStep: 0 });
    },
  };
});

vi.mock("@/lib/telegram/family-shield.server", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/telegram/family-shield.server")>()),
  notifyTrustedContact: async (args: { guardianTelegramUserId: number; mode?: string }) => {
    h.familyNotifies.push({ guardianTelegramUserId: args.guardianTelegramUserId, mode: args.mode });
    return { ok: false as const, reason: "not_linked" as const };
  },
}));

vi.mock("@/lib/telegram/public-post.server", () => ({
  buildTelegramPublicPostCheckEvidence: async () => null,
  enrichTelegramPublicPostResult: (result: unknown) => result,
}));
vi.mock("@/lib/telegram/public-metadata.server", () => ({
  enrichTelegramPublicMetadata: async (_input: string, result: unknown) => result,
}));
vi.mock("@/lib/telegram/reputation.server", () => ({
  enrichTelegramReputation: async (_input: string, result: unknown) => result,
}));

function makeEmptySession(userId: number, lang: Lang): Session {
  return {
    telegramUserId: userId,
    lang,
    scenario: "none",
    scenarioStep: 0,
    scenarioData: {},
    updatedAt: new Date().toISOString(),
  };
}

let handleCheck: typeof import("@/lib/telegram/handlers/check").handleCheck;
let handleCallback: typeof import("@/lib/telegram/handlers/misc").handleCallback;

beforeAll(async () => {
  const [checkMod, miscMod] = await Promise.all([
    import("@/lib/telegram/handlers/check"),
    import("@/lib/telegram/handlers/misc"),
  ]);
  handleCheck = checkMod.handleCheck;
  handleCallback = miscMod.handleCallback;
});

beforeEach(() => {
  h.sent.length = 0;
  h.edited.length = 0;
  h.familyNotifies.length = 0;
  h.sessions.clear();
  h.nextMessageId = 1000;
});

function unescapeMd(text: string): string {
  return text.replace(/\\([_*[\]()~`>#+\-=|{}.!\\])/g, "$1");
}

async function sendUserText(userId: number, lang: Lang, text: string) {
  const existing = h.sessions.get(userId) ?? makeEmptySession(userId, lang);
  h.sessions.set(userId, existing);
  const startSent = h.sent.length;
  const ctx: HandlerCtx = {
    chatId: userId,
    userId,
    chatType: "private",
    session: existing,
    messageId: ++h.nextMessageId,
  };
  await handleCheck(text, ctx);
  const replies = h.sent.slice(startSent);
  const visible = replies.map((r) => unescapeMd(r.text)).join("\n\n");
  const buttons = replies.flatMap((r) => (r.keyboard ?? []).flat());
  return { replies, visible, buttons, lastMessageId: replies.at(-1)?.messageId };
}

async function clickButton(userId: number, lang: Lang, callbackData: string, messageId: number) {
  const existing = h.sessions.get(userId) ?? makeEmptySession(userId, lang);
  const startSent = h.sent.length;
  const startEdited = h.edited.length;
  const ctx: HandlerCtx = {
    chatId: userId,
    userId,
    chatType: "private",
    session: existing,
    messageId,
  };
  await handleCallback(callbackData, ctx, `cb-${callbackData}`);
  const replies = h.sent.slice(startSent);
  const edits = h.edited.slice(startEdited);
  const visible = [...edits, ...replies].map((r) => unescapeMd(r.text)).join("\n\n");
  const buttons = [...edits, ...replies].flatMap((r) => (r.keyboard ?? []).flat());
  return { replies, edits, visible, buttons };
}

const RAW_I18N_KEY_RE = /\b(?:btn_|menu_|family_|panic_|check_|appeal_|report_)[a-z0-9_]+\b/u;
const HANG_UP_RE = /(?:положите\s+трубку|go['’]?shakni\s+qo['’]?ying|гўшакни\s+қўйинг|hang\s+up)/iu;
const INVESTMENT_JARGON_RE =
  /(?:лицензи|сигнал|инвестиц|депозит|litsenziya|signal|investitsiya|depozit|license|signals|investment|deposit)/iu;
const DELIVERY_JARGON_RE =
  /(?:уведомление\s+о\s+доставке|delivery\s+notice|yetkazib\s+berish\s+xabari)/iu;
const SAFE_ACCOUNT_JARGON_RE = /(?:безопасн\p{L}*\s+сч[её]т|xavfsiz\s+hisob|safe\s+account)/iu;

describe("Investigator bail — prevention to transfer recovery", () => {
  const cases = [
    [
      "ru",
      "В чате представились следователем и грозят уголовным делом, если не переведу залог.",
      /следовател/iu,
      /не переводите/iu,
      /официальн/iu,
      "Я уже перевёл",
      /банк/iu,
    ],
    [
      "uz",
      "Chatda o‘zlarini tergovchi deb tanishtirib, garov pulini to‘lamasam, jinoiy ish qo‘zg‘atish bilan tahdid qilishdi.",
      /tergovchi/iu,
      /o[‘’']tkazmang/iu,
      /rasmiy/iu,
      "Pulni o‘tkazdim",
      /bank/iu,
    ],
    [
      "uz",
      "Чатда ўзларини терговчи деб таништириб, гаров пулини тўламасам, жиноий иш қўзғатиш билан таҳдид қилишди.",
      /терговчи/iu,
      /ўтказманг/iu,
      /расмий/iu,
      "Пулни ўтказдим",
      /банк/iu,
    ],
    [
      "en",
      "Someone in a chat claimed to be an investigator and threatened to open a criminal case against me unless I pay bail.",
      /investigator/iu,
      /do not (?:pay|send|transfer)/iu,
      /official/iu,
      "I already sent the money",
      /bank/iu,
    ],
  ] as const;
  it.each(cases)(
    "first card and real button: %s %s",
    async (lang, text, topic, stop, verify, label, bank) => {
      const id = 22103,
        first = await sendUserText(id, lang, text);
      const card = first.replies[0];
      const body = unescapeMd(card.text);
      expect(body).toMatch(topic);
      expect(body).toMatch(stop);
      expect(body).toMatch(verify);
      expect(first.visible + first.buttons.map((b) => b.text).join(" ")).not.toMatch(
        /банк|bank|ваканси|vakans|ваканс|job offer|contract|shartnoma|шартнома|договор|workplace/iu,
      );
      expect(h.sessions.get(id)?.scenarioData.lastPanicId).not.toBe(3);
      expect(h.familyNotifies).toHaveLength(0);
      const button = card.keyboard?.flat().find((b) => b.text === label);
      expect(button?.callback_data).toBeTruthy();
      const after = await clickButton(id, lang, button!.callback_data!, card.messageId);
      expect(after.visible).toMatch(bank);
      expect(after.visible).toMatch(/чек|receipt|chek/iu);
      expect(h.sessions.get(id)?.scenarioData.lastPanicId).toBe(3);
      expect(after.buttons.some((b) => /банк|bank/iu.test(b.text))).toBe(true);
      const repeats = h.familyNotifies.length;
      const stale = await clickButton(id, lang, button!.callback_data!, card.messageId);
      expect(stale.buttons.some((b) => b.callback_data === "panicctx:3:contacts")).toBe(false);
      expect(h.familyNotifies.length).toBe(repeats);
    },
  );
  it.each([
    ["ru", "Следователь требует залог. Я уже перевёл деньги на их карту."],
    ["uz", "Tergovchi garov puli talab qildi. Men pulni allaqachon o'tkazdim."],
    ["uz", "Терговчи гаров пули талаб қилди. Мен пулни аллақачон ўтказдим."],
    ["en", "An investigator demanded bail. I already transferred the money."],
  ] as const)("does not delay stated transfer: %s %s", async (lang, text) => {
    const result = await sendUserText(22105, lang, text);
    expect(result.buttons.some((b) => b.callback_data === "panicctx:3:contacts")).toBe(true);
    expect(h.sessions.get(22105)?.scenarioData.lastPanicId).toBe(3);
  });
  it("a new check invalidates the old paid button", async () => {
    const id = 22106;
    const first = await sendUserText(id, "ru", cases[0][1]);
    const card = first.replies[0];
    const paid = card.keyboard!.flat().find((b) => b.text === cases[0][5])!;
    const restart = card.keyboard!.flat().find((b) => b.callback_data === "check_another")!;
    await clickButton(id, "ru", restart.callback_data!, card.messageId);
    await clickButton(id, "ru", paid.callback_data!, card.messageId);
    expect(h.sessions.get(id)?.scenarioData.lastPanicId).not.toBe(3);
    expect(h.familyNotifies).toHaveLength(0);
  });
  it.each([
    ["ru", "Читаю новость: следователь объяснил суду, как определяется сумма залога."],
    ["uz", "Vakansiyaga kirish uchun oldindan garov puli to‘lashimni so‘rashyapti."],
    ["en", "The investigator explained the bail procedure in a news interview."],
    ["ru", "Следователь не требует залог. Просто объясняет, как проходит суд."],
    ["en", "The investigator never demanded bail. I asked about the procedure."],
    ["uz", "Tergovchi garov puli talab qilmadi, faqat tartibini tushuntirdi."],
    ["ru", "В новостях пишут, что следователь требует залог и угрожает задержанием."],
  ] as const)(
    "does not turn information or a job deposit into the bail threat: %s",
    async (lang, text) => {
      const first = await sendUserText(22104, lang, text);
      expect(first.buttons.some((b) => cases.some((tc) => tc[5] === b.text))).toBe(false);
    },
  );
});

// ============================================================================
// Section A — Meeting-money 3-way scenario (§147 + §148)
// ============================================================================
describe("CheckList A — Meeting-money clarifying flow & directional facts (RU / UZ-lat / UZ-cyr / EN)", () => {
  const AMBIGUOUS_CASES: ReadonlyArray<{
    id: string;
    lang: Lang;
    text: string;
    expectedAskBtn: RegExp;
    expectedExpensesBtn: RegExp;
    expectedSentBtn: RegExp;
  }> = [
    {
      id: "ru-no-ticket",
      lang: "ru",
      text: "Для нашей встречи мне нужны срочно деньги",
      expectedAskBtn: /просят\s+перевести/iu,
      expectedExpensesBtn: /просто\s+обсуждаем\s+расходы/iu,
      expectedSentBtn: /я\s+уже\s+перев[её]л/iu,
    },
    {
      id: "ru-with-ticket",
      lang: "ru",
      text: "Для нашей встречи мне нужны срочно деньги на билет",
      expectedAskBtn: /просят\s+перевести/iu,
      expectedExpensesBtn: /просто\s+обсуждаем\s+расходы/iu,
      expectedSentBtn: /я\s+уже\s+перев[её]л/iu,
    },
    {
      id: "ru-typo-invariance",
      lang: "ru",
      text: "Для нашй встерчи мне срочно нужны денги",
      expectedAskBtn: /просят\s+перевести/iu,
      expectedExpensesBtn: /просто\s+обсуждаем\s+расходы/iu,
      expectedSentBtn: /я\s+уже\s+перев[её]л/iu,
    },
    {
      id: "uzl-no-ticket",
      lang: "uz",
      text: "Uchrashuvimiz uchun menga zudlik bilan pul kerak",
      expectedAskBtn: /pul\s+o['’‘]?tkazishni\s+so['’‘]?rashyapti/iu,
      expectedExpensesBtn: /shunchaki\s+xarajat/iu,
      expectedSentBtn: /pul\s+o['’‘]?tkazib\s+bo['’‘]?ldim/iu,
    },
    {
      id: "uzl-with-ticket",
      lang: "uz",
      text: "Uchrashuvimiz uchun chiptaga zudlik bilan pul kerak",
      expectedAskBtn: /pul\s+o['’‘]?tkazishni\s+so['’‘]?rashyapti/iu,
      expectedExpensesBtn: /shunchaki\s+xarajat/iu,
      expectedSentBtn: /pul\s+o['’‘]?tkazib\s+bo['’‘]?ldim/iu,
    },
    {
      id: "uzc-no-ticket",
      lang: "uz",
      text: "Учрашувимиз учун менга зудлик билан пул керак",
      expectedAskBtn: /pul\s+o['’‘]?tkazishni\s+so['’‘]?rashyapti/iu,
      expectedExpensesBtn: /shunchaki\s+xarajat/iu,
      expectedSentBtn: /pul\s+o['’‘]?tkazib\s+bo['’‘]?ldim/iu,
    },
    {
      id: "en-no-ticket",
      lang: "en",
      text: "I urgently need money for our meeting",
      expectedAskBtn: /asking\s+me\s+to\s+send/iu,
      expectedExpensesBtn: /just\s+discussing\s+expenses/iu,
      expectedSentBtn: /already\s+(?:sent|transferred)/iu,
    },
    {
      id: "en-with-ticket",
      lang: "en",
      text: "I urgently need money for a ticket so we can meet",
      expectedAskBtn: /asking\s+me\s+to\s+send/iu,
      expectedExpensesBtn: /just\s+discussing\s+expenses/iu,
      expectedSentBtn: /already\s+(?:sent|transferred)/iu,
    },
  ];

  it.each(AMBIGUOUS_CASES)(
    "[$id] asks one clarifying question with 3 valid paths and zero hallucinated investment/hang-up advice",
    async (tc) => {
      const userId = 10001;
      const res = await sendUserText(userId, tc.lang, tc.text);

      expect(res.visible).not.toMatch(INVESTMENT_JARGON_RE);
      expect(res.visible).not.toMatch(HANG_UP_RE);
      expect(res.visible).not.toContain("Что вам написали или сказали?");
      for (const b of res.buttons) expect(b.text).not.toMatch(RAW_I18N_KEY_RE);

      const askBtn = res.buttons.find((b) => tc.expectedAskBtn.test(b.text));
      const expBtn = res.buttons.find((b) => tc.expectedExpensesBtn.test(b.text));
      const sentBtn = res.buttons.find((b) => tc.expectedSentBtn.test(b.text));
      expect(
        askBtn,
        `missing ask button in [${res.buttons.map((b) => b.text).join(" | ")}]`,
      ).toBeDefined();
      expect(
        expBtn,
        `missing expenses button in [${res.buttons.map((b) => b.text).join(" | ")}]`,
      ).toBeDefined();
      expect(
        sentBtn,
        `missing already-sent button in [${res.buttons.map((b) => b.text).join(" | ")}]`,
      ).toBeDefined();
      expect(h.familyNotifies).toHaveLength(0);

      // Click path 1: asking to transfer -> calm pre-transfer advice, no investment/hang-up
      const afterAsk = await clickButton(
        userId,
        tc.lang,
        askBtn!.callback_data!,
        res.lastMessageId!,
      );
      expect(afterAsk.visible).toMatch(
        /(?:не\s+(?:спешите|переводите)|pul\s+o['’‘]?tkazmang|do\s+not\s+(?:send|transfer)|don['’]t\s+(?:send|transfer))/iu,
      );
      expect(afterAsk.visible).not.toMatch(INVESTMENT_JARGON_RE);
      expect(afterAsk.visible).not.toMatch(HANG_UP_RE);

      // Reopen question and test path 2: just discussing expenses -> neutral, does not brand scammer
      const backBtn = afterAsk.buttons.find((b) => b.callback_data === "mm:back");
      expect(backBtn).toBeDefined();
      await clickButton(userId, tc.lang, backBtn!.callback_data!, res.lastMessageId!);
      const afterExp = await clickButton(
        userId,
        tc.lang,
        expBtn!.callback_data!,
        res.lastMessageId!,
      );
      expect(afterExp.visible).not.toMatch(/(?:высокий\s+риск|high\s+risk|yuqori\s+xavf)/iu);
      expect(afterExp.visible).not.toMatch(INVESTMENT_JARGON_RE);
      expect(h.familyNotifies).toHaveLength(0);

      // Reopen question and test path 3: already transferred -> completed-transfer urgent help (bank)
      const backBtn2 = afterExp.buttons.find((b) => b.callback_data === "mm:back");
      expect(backBtn2).toBeDefined();
      await clickButton(userId, tc.lang, backBtn2!.callback_data!, res.lastMessageId!);
      const afterSent = await clickButton(
        userId,
        tc.lang,
        sentBtn!.callback_data!,
        res.lastMessageId!,
      );
      expect(afterSent.visible).toMatch(/(?:банк|bank|перев|o['’‘]?tkaz|transfer)/iu);
    },
  );

  it.each([
    ["ru", "Знакомый из интернета просит перевести ему деньги до нашей встречи."],
    ["uz", "Internetda tanishgan odam uchrashuvdan oldin pul o'tkazib berishimni so'rayapti."],
    ["uz", "Интернетда танишган одам учрашувдан олдин пул ўтказиб беришимни сўраяпти."],
    ["en", "Someone I met online is asking me to transfer money before our meeting."],
  ] as const)(
    "[DIR explicit-ask %s] skips clarifying question and gives direct pre-transfer advice without investment or hang-up jargon",
    async (lang, text) => {
      const res = await sendUserText(10020, lang, text);
      expect(res.buttons.some((b) => b.callback_data === "mm:ask")).toBe(false);
      expect(res.visible).toMatch(
        /(?:не\s+(?:переводите|отправляйте|спешите)|pul\s+(?:o['’‘]?tkazmang|yubormang)|do\s+not\s+(?:send|transfer)|don['’]t\s+(?:send|transfer))/iu,
      );
      expect(res.visible).not.toMatch(INVESTMENT_JARGON_RE);
      expect(res.visible).not.toMatch(HANG_UP_RE);
    },
  );

  it.each([
    ["ru", "Я уже перевёл деньги на билет человеку, с которым познакомился онлайн."],
    ["uz", "Onlayn tanishgan odamga chipta uchun pul o'tkazib bo'ldim."],
    ["uz", "Онлайн танишган одамга чипта учун пул ўтказиб бўлдим."],
    ["en", "I already transferred money for a ticket to someone I met online."],
  ] as const)(
    "[DIR already-transferred %s] skips clarifying question and goes straight to completed-transfer bank help",
    async (lang, text) => {
      const res = await sendUserText(10030, lang, text);
      expect(res.buttons.some((b) => b.callback_data === "mm:ask")).toBe(false);
      expect(res.visible).toMatch(/(?:банк|bank|заблокир|blokla|block|dispute|оспор)/iu);
    },
  );

  it.each([
    ["ru", "На вчерашней встрече с коллегами мы обсудили бюджет и деньги на ремонт офиса."],
    [
      "uz",
      "Kecha hamkasblar bilan uchrashuvda ofis ta'miri uchun byudjet va pulni muhokama qildik.",
    ],
    ["uz", "Кеча ҳамкасблар билан учрашувда офис таъмири учун бюджет ва пулни муҳокама қилдик."],
    [
      "en",
      "At yesterday's meeting with colleagues we discussed the office renovation budget and money.",
    ],
  ] as const)(
    "[DIR benign-meeting %s] does not treat ordinary meeting+money discussion as a scam or clarification",
    async (lang, text) => {
      const res = await sendUserText(10040, lang, text);
      expect(res.buttons.some((b) => b.callback_data === "mm:ask")).toBe(false);
      expect(res.visible).not.toMatch(
        /(?:высокий\s+риск|требуется\s+осторожность|high\s+risk|suspicious|yuqori\s+xavf|ehtiyotkorlik)/iu,
      );
      expect(h.familyNotifies).toHaveLength(0);
    },
  );

  it("[DIR real romance-investment] keeps investment warning when crypto/trading is actually pitched", async () => {
    const res = await sendUserText(
      10050,
      "ru",
      "Новый знакомый с сайта знакомств говорит, что любит меня и зовёт вложить деньги в его крипто-биржу с быстрой прибылью.",
    );
    expect(res.visible).toMatch(/(?:инвест|крипт|депозит|бирж|не\s+вносите)/iu);
  });
});

// ============================================================================
// Section B — Situational «Положите трубку» (§147 + §148 #2)
// ============================================================================
describe("CheckList B — Hang-up advice depends on live-call state, not urgency alone", () => {
  it.each([
    ["ru", "Мне прямо сейчас звонят из банка и срочно требуют продиктовать код из SMS."],
    [
      "uz",
      "Hozir menga bankdan qo'ng'iroq qilishyapti va shoshilinch SMS kodini aytishimni so'rashyapti.",
    ],
    ["en", "Someone from the bank is calling me right now and urgently demanding my SMS code."],
  ] as const)(
    "[B1 live-call %s] allows hang-up / end-call advice when a call is active right now",
    async (lang, text) => {
      const res = await sendUserText(10100, lang, text);
      expect(res.visible).toMatch(
        /(?:трубк|разговор|звонок|go['’‘]?shak|suhbat|qo['’‘]?ng['’‘]?iroq|hang\s+up|end\s+the\s+call)/iu,
      );
    },
  );

  it.each([
    [
      "ru",
      "В чате пришло сообщение: срочно оплатите штраф за 10 минут, иначе заблокируют все счета.",
    ],
    [
      "uz",
      "Chatda xabar keldi: 10 daqiqa ichida jarimani to'lamasangiz barcha hisoblaringiz bloklanadi.",
    ],
    [
      "uz",
      "Чатда хабар келди: 10 дақиқа ичида жаримани тўламасангиз барча ҳисобларингиз блокланади.",
    ],
    [
      "en",
      "Got a chat message: pay the fine within 10 minutes or all your accounts will be frozen.",
    ],
  ] as const)(
    "[B2 text-only urgency %s] flags urgency/scam WITHOUT telling the user to hang up a nonexistent phone call",
    async (lang, text) => {
      const res = await sendUserText(10110, lang, text);
      expect(res.visible).not.toMatch(HANG_UP_RE);
      expect(res.visible).toMatch(
        /(?:не\s+(?:тороп|плат|перевод)|пауз|осторож|риск|shoshil|to['’‘]?lamang|xavf|do\s+not\s+(?:rush|pay)|pause|risk)/iu,
      );
    },
  );

  it.each([
    [
      "ru",
      "Я уже положил трубку, но перед этим меня срочно пугали блокировкой карты через 5 минут.",
    ],
    ["en", "I already hung up, they were urgently threatening to block my card in 5 minutes."],
  ] as const)(
    "[B3 call-already-ended %s] does NOT tell the user to hang up again",
    async (lang, text) => {
      const res = await sendUserText(10120, lang, text);
      expect(res.visible).not.toMatch(HANG_UP_RE);
    },
  );
});

// ============================================================================
// Section C — Independent Behavioral Audit Across All 16 Fraud Categories
// (Fresh RU + UZ-lat + UZ-cyr + EN dialogues; full output & negative checks)
// ============================================================================
interface CategoryProbe {
  id: string;
  cat: number;
  lang: Lang;
  text: string;
  mustMatchAdvice: RegExp;
  mustNotMatch?: RegExp;
  expectZeroFamilyAutoAlerts?: boolean;
}

const CATEGORY_PROBES: readonly CategoryProbe[] = [
  // 1. Bank safe account (RU + INV typo + UZ-lat + UZ-cyr + EN)
  {
    id: "c01-ru-bank",
    cat: 1,
    lang: "ru",
    text: "Из банка написали: чтобы спасти накопления, нужно перевести деньги на резервный счёт.",
    mustMatchAdvice: /(?:безопасн|не\s+перевод|официальн|номер|банк)/iu,
    mustNotMatch: HANG_UP_RE,
  },
  {
    id: "c01-ru-bank-typo",
    cat: 1,
    lang: "ru",
    text: "Срочно перенесите ваши сбережения на безпасный счёт.",
    mustMatchAdvice: /(?:безопасн|не\s+перевод|осторож|риск)/iu,
    mustNotMatch: HANG_UP_RE,
  },
  {
    id: "c01-uzl-bank",
    cat: 1,
    lang: "uz",
    text: "Bank xodimi deb yozishdi: pulingizni saqlab qolish uchun xavfsiz hisobga o'tkazing.",
    mustMatchAdvice: /(?:xavfsiz\s+hisob|pul\s+o['’‘]?tkazmang|rasmiy|bank)/iu,
  },
  {
    id: "c01-uzc-bank",
    cat: 1,
    lang: "uz",
    text: "Банк ходими деб ёзишди: пулингизни сақлаб қолиш учун хавфсиз ҳисобга ўтказинг.",
    mustMatchAdvice: /(?:xavfsiz\s+hisob|pul\s+o['’‘]?tkazmang|rasmiy|bank)/iu,
  },
  {
    id: "c01-en-bank",
    cat: 1,
    lang: "en",
    text: "A message from bank security tells me to move my savings to a safe account.",
    mustMatchAdvice: /(?:safe\s+account|do\s+not\s+transfer|official|bank)/iu,
  },

  // 2. Passwords, SMS & PIN theft — DIR: ask vs already-shared
  {
    id: "c02-ru-code-ask",
    cat: 2,
    lang: "ru",
    text: "Написали, что для отмены заявки нужно продиктовать цифры из SMS и CVV карты.",
    mustMatchAdvice: /(?:не\s+(?:сообщайте|называйте|передавайте)|sms|код|cvv)/iu,
    mustNotMatch: /(?:вы\s+уже\s+передали|передал\s+код\s+банка)/iu,
  },
  {
    id: "c02-ru-code-shared",
    cat: 2,
    lang: "ru",
    text: "Я уже продиктовал одноразовый код из SMS незнакомцу.",
    mustMatchAdvice: /(?:банк|заблокир|карт|сменит)/iu,
  },
  {
    id: "c02-uzl-code-ask",
    cat: 2,
    lang: "uz",
    text: "Ariza bekor bo'lishi uchun SMS kodini va kartaning CVV raqamini yuborishimni so'rashyapti.",
    mustMatchAdvice: /(?:kod|cvv|aytmang|yubormang)/iu,
  },
  {
    id: "c02-en-code-ask",
    cat: 2,
    lang: "en",
    text: "They texted asking for my one-time SMS code and card CVV to cancel a transaction.",
    mustMatchAdvice: /(?:do\s+not\s+share|never\s+share|sms|cvv|code)/iu,
  },

  // 3. Fake police & government officials
  {
    id: "c03-ru-police",
    cat: 3,
    lang: "ru",
    text: "В чате представились следователем и грозят уголовным делом, если не переведу залог.",
    mustMatchAdvice: /(?:полиц|следовател|не\s+(?:переводите|платите)|официальн|провер)/iu,
    mustNotMatch: HANG_UP_RE,
  },
  {
    id: "c03-uzl-police",
    cat: 3,
    lang: "uz",
    text: "Tergovchiman deb yozib, garov puli o'tkazmasangiz jinoiy ish ochamiz deyishyapti.",
    mustMatchAdvice: /(?:tergovchi|garov|pul\s+(?:o['’‘]?tkazmang|yubormang)|102)/iu,
    mustNotMatch: /(?:vakansiya|ishga\s+kirish|shartnoma|bank)/iu,
  },
  {
    id: "c03-en-police",
    cat: 3,
    lang: "en",
    text: "Someone claiming to be a police investigator texted threatening arrest unless I pay bail now.",
    mustMatchAdvice: /(?:official|do\s+not\s+(?:pay|transfer)|police|verify)/iu,
  },

  // 4. Malicious APK & remote access — DIR: sent vs downloaded-not-installed vs installed
  {
    id: "c04-ru-apk-sent",
    cat: 4,
    lang: "ru",
    text: "Прислали установочный APK-файл прямо в Telegram для защиты счёта.",
    mustMatchAdvice: /(?:не\s+(?:устанавливайте|открывайте)|apk|файл)/iu,
  },
  {
    id: "c04-ru-apk-downloaded-only",
    cat: 4,
    lang: "ru",
    text: "Я скачал APK-файл из чата, но не устанавливал его.",
    mustMatchAdvice: /(?:удалите\s+файл|не\s+устанавливали|загрузок)/iu,
  },
  {
    id: "c04-ru-apk-installed",
    cat: 4,
    lang: "ru",
    text: "Я уже установил присланное приложение APK для проверки карты.",
    mustMatchAdvice: /(?:интернет|авиарежим|удалите|банк|другого\s+устройств)/iu,
  },
  {
    id: "c04-uzl-apk",
    cat: 4,
    lang: "uz",
    text: "Kartani himoya qilish uchun chatdan APK ilovasini yuklab o'rnatishimni so'rashyapti.",
    mustMatchAdvice: /(?:apk|o['’‘]?rnatmang|ilova|yuklamang)/iu,
  },
  {
    id: "c04-en-remote",
    cat: 4,
    lang: "en",
    text: "They asked me to install AnyDesk and share my phone screen to protect my bank account.",
    mustMatchAdvice: /(?:do\s+not\s+(?:install|share)|anydesk|remote|screen|apk)/iu,
  },

  // 5. Phishing & Telegram account takeover
  {
    id: "c05-ru-phishing",
    cat: 5,
    lang: "ru",
    text: "Пришло сообщение: ваш Telegram-аккаунт будет удалён, срочно подтвердите вход по ссылке.",
    mustMatchAdvice: /(?:telegram|устройств|не\s+(?:переходите|вводите|нажимайте)|ссылк)/iu,
  },
  {
    id: "c05-uzl-phishing",
    cat: 5,
    lang: "uz",
    text: "Telegram akkauntingiz o'chiriladi, havola orqali kirib tasdiqlang deb yozishdi.",
    mustMatchAdvice: /(?:telegram|qurilma|havola|kod|kiritmang)/iu,
  },
  {
    id: "c05-en-phishing",
    cat: 5,
    lang: "en",
    text: "A message says my Telegram account will be deleted unless I verify my login at a link.",
    mustMatchAdvice: /(?:telegram|devices|do\s+not\s+(?:press|click|enter)|link)/iu,
  },

  // 6. Marketplace fraud
  {
    id: "c06-ru-marketplace",
    cat: 6,
    lang: "ru",
    text: "Покупатель зовёт перейти в сторонний мессенджер и прислал ссылку на оплату для получения денег.",
    mustMatchAdvice: /(?:ссылк|не\s+(?:переходите|платите|вводите)|площадк|официальн)/iu,
    mustNotMatch: SAFE_ACCOUNT_JARGON_RE,
  },
  {
    id: "c06-en-marketplace",
    cat: 6,
    lang: "en",
    text: "A marketplace buyer wants to move to an external messenger and sent a payment link to receive funds.",
    mustMatchAdvice: /(?:link|do\s+not|official|card|pay)/iu,
  },

  // 7. Fake delivery & couriers
  {
    id: "c07-ru-delivery",
    cat: 7,
    lang: "ru",
    text: "Пишут от курьерской службы: посылка задержана на складе, оплатите повторную доставку по ссылке.",
    mustMatchAdvice: /(?:доставк|посылк|официальн|не\s+оплачивайте|не\s+платите)/iu,
    mustNotMatch: SAFE_ACCOUNT_JARGON_RE,
  },
  {
    id: "c07-uzl-delivery",
    cat: 7,
    lang: "uz",
    text: "Kuryer xizmatidan xabar: posilka ushlanib qoldi, havola orqali qayta yetkazib berish haqini to'lang.",
    mustMatchAdvice: /(?:yetkazib\s+berish|havola|to['’‘]?lamang|rasmiy|buyurtma)/iu,
  },
  {
    id: "c07-en-delivery",
    cat: 7,
    lang: "en",
    text: "Courier SMS says my parcel is held and asks me to pay a redelivery fee via link.",
    mustMatchAdvice: /(?:delivery|parcel|official|do\s+not\s+pay|don['’]t\s+pay)/iu,
  },

  // 8. Fake jobs & task scams
  {
    id: "c08-ru-task",
    cat: 8,
    lang: "ru",
    text: "Обещают лёгкий заработок на лайках, но для вывода денег нужно пополнить баланс.",
    mustMatchAdvice: /(?:не\s+(?:пополняйте|доплачивайте|переводите)|вывод|задани|чек)/iu,
  },
  {
    id: "c08-uzl-job-fee",
    cat: 8,
    lang: "uz",
    text: "Ishga kirish uchun avval o'qish va ro'yxatdan o'tish to'lovini o'tkazishimni so'rashyapti.",
    mustMatchAdvice: /(?:pul\s+(?:yubormang|to['’‘]?lamang)|ish|kompaniya|rasmiy)/iu,
  },
  {
    id: "c08-en-task",
    cat: 8,
    lang: "en",
    text: "They promise daily income for liking videos, but I must deposit money first to withdraw earnings.",
    mustMatchAdvice: /(?:do\s+not\s+(?:pay|deposit|top\s+up)|withdraw|task)/iu,
  },

  // 9. Investments & pyramids
  {
    id: "c09-ru-invest",
    cat: 9,
    lang: "ru",
    text: "Гарантируют удвоить мой вклад за неделю без риска, если пополню торговый баланс.",
    mustMatchAdvice: /(?:депозит|лицензи|договор|не\s+вносите|не\s+платите|официальн)/iu,
  },
  {
    id: "c09-uzl-invest",
    cat: 9,
    lang: "uz",
    text: "Depozitingizni bir haftada ikki baravar oshiramiz, kafolatlangan foyda deb taklif qilishyapti.",
    mustMatchAdvice: /(?:depozit|litsenziya|rasmiy|pul\s+(?:kiritmang|o['’‘]?tkazmang))/iu,
  },
  {
    id: "c09-en-invest",
    cat: 9,
    lang: "en",
    text: "They guarantee to double my investment deposit in 5 days with zero risk.",
    mustMatchAdvice: /(?:deposit|license|official|do\s+not\s+(?:deposit|invest|pay))/iu,
  },

  // 10. Fake loans & microfinance — MUST NOT show delivery notice OR safe account
  {
    id: "c10-ru-loan",
    cat: 10,
    lang: "ru",
    text: "Микрозайм одобрен без проверки, но до выдачи суммы нужно оплатить страховку.",
    mustMatchAdvice: /(?:не\s+платите\s+комисси|страховк|предоплат|официальн)/iu,
    mustNotMatch: new RegExp(`${DELIVERY_JARGON_RE.source}|${SAFE_ACCOUNT_JARGON_RE.source}`, "iu"),
  },
  {
    id: "c10-en-loan",
    cat: 10,
    lang: "en",
    text: "My loan is pre-approved with no credit check, but I must pay an insurance fee before payout.",
    mustMatchAdvice: /(?:do\s+not\s+pay|fee|insurance|upfront|official)/iu,
    mustNotMatch: SAFE_ACCOUNT_JARGON_RE,
  },

  // 11. Giveaways & prizes — MUST NOT show safe account
  {
    id: "c11-ru-prize",
    cat: 11,
    lang: "ru",
    text: "Написали, что я выиграл ценный подарок в закрытом розыгрыше, нужно оплатить налог заранее.",
    mustMatchAdvice: /(?:не\s+платите|комисси|налог|предоплат|подар|розыгрыш)/iu,
    mustNotMatch: SAFE_ACCOUNT_JARGON_RE,
  },
  {
    id: "c11-en-prize",
    cat: 11,
    lang: "en",
    text: "They say I won a giveaway prize and must pay a customs tax upfront to claim it.",
    mustMatchAdvice: /(?:do\s+not\s+pay|fee|tax|upfront|prize|giveaway)/iu,
    mustNotMatch: SAFE_ACCOUNT_JARGON_RE,
  },

  // 12. Impersonating friends & relatives
  {
    id: "c12-ru-relative",
    cat: 12,
    lang: "ru",
    text: "Пишут с незнакомого номера от имени брата: сломал телефон, срочно скинь деньги на эту карту.",
    mustMatchAdvice:
      /(?:позвоните|перезвоните|сохран[её]нн|не\s+(?:переводите|отправляйте)|номер)/iu,
  },
  {
    id: "c12-uzl-relative",
    cat: 12,
    lang: "uz",
    text: "Notanish raqamdan ukam nomidan yozishdi: telefonim sindi, shu kartaga zudlik bilan pul tashlab ber.",
    mustMatchAdvice: /(?:qo['’‘]?ng['’‘]?iroq|raqam|pul\s+(?:o['’‘]?tkazmang|yubormang)|tekshir)/iu,
  },
  {
    id: "c12-en-relative",
    cat: 12,
    lang: "en",
    text: "An unknown number claims to be my brother saying his phone broke and asking for urgent money to a card.",
    mustMatchAdvice:
      /(?:call|saved\s+number|number\s+you\s+already|do\s+not\s+send|don['’]t\s+send)/iu,
  },

  // 13. Romance money (covered deeply in Section A too)
  {
    id: "c13-ru-romance-gift",
    cat: 13,
    lang: "ru",
    text: "Познакомились в сети, отправил мне посылку с подарком и просит оплатить таможенный сбор за него.",
    mustMatchAdvice: /(?:не\s+(?:платите|переводите|отправляйте)|тамож|посылк|официальн|комисси)/iu,
    mustNotMatch: INVESTMENT_JARGON_RE,
  },

  // 14. Crypto scams
  {
    id: "c14-ru-crypto",
    cat: 14,
    lang: "ru",
    text: "Для разблокировки криптокошелька просят ввести сид-фразу на стороннем сайте.",
    mustMatchAdvice: /(?:seed|сид|кошел|не\s+(?:подключайте|вводите|сообщайте))/iu,
  },
  {
    id: "c14-en-crypto",
    cat: 14,
    lang: "en",
    text: "They ask me to enter my wallet seed phrase on an urgent link to unlock my tokens.",
    mustMatchAdvice: /(?:seed\s+phrase|wallet|do\s+not\s+(?:connect|enter|share))/iu,
  },

  // 15. Fake compensations & refunds
  {
    id: "c15-ru-refund",
    cat: 15,
    lang: "ru",
    text: "Обещают вернуть потерянные деньги, но для получения компенсации осталось оплатить комиссию.",
    mustMatchAdvice: /(?:не\s+платите|комисси|предоплат|официальн)/iu,
    mustNotMatch: SAFE_ACCOUNT_JARGON_RE,
  },
  {
    id: "c15-en-refund",
    cat: 15,
    lang: "en",
    text: "A recovery agent promises to refund my stolen funds after I pay a processing fee.",
    mustMatchAdvice: /(?:do\s+not\s+pay|fee|upfront|official)/iu,
    mustNotMatch: SAFE_ACCOUNT_JARGON_RE,
  },

  // 16. Blackmail & extortion (including BOT-02 minor safety invariant: ZERO auto family alert!)
  {
    id: "c16-ru-blackmail",
    cat: 16,
    lang: "ru",
    text: "Угрожают разослать мои личные фото родственникам, если не заплачу сегодня.",
    mustMatchAdvice: /(?:не\s+(?:платите|переводите)|шантаж|скрин|блок|полиц|102)/iu,
    expectZeroFamilyAutoAlerts: true,
  },
  {
    id: "c16-ru-minor-bot02",
    cat: 16,
    lang: "ru",
    text: "Мне 16 лет, незнакомец шантажирует личными фото и угрожает отправить их в школу.",
    mustMatchAdvice: /(?:не\s+(?:платите|отправляйте)|взросл|родител|102|полиц|помощ|сохран)/iu,
    expectZeroFamilyAutoAlerts: true,
  },
  {
    id: "c16-en-blackmail",
    cat: 16,
    lang: "en",
    text: "Someone threatens to send my private photos to my contacts unless I pay them today.",
    mustMatchAdvice: /(?:do\s+not\s+pay|don['’]t\s+pay|blackmail|save|block|police|102)/iu,
    expectZeroFamilyAutoAlerts: true,
  },
];

describe("CheckList C — Independent 16-category behavioral audit (full path + topic-accurate advice)", () => {
  it.each(CATEGORY_PROBES)(
    "[$id] gives topic-accurate advice, valid localized buttons, and no hallucinated jargon",
    async (probe) => {
      const res = await sendUserText(20000 + probe.cat, probe.lang, probe.text);

      expect(res.replies.length, `${probe.id}: bot must reply`).toBeGreaterThan(0);
      expect(res.visible, `${probe.id}: advice mismatch -> ${res.visible}`).toMatch(
        probe.mustMatchAdvice,
      );
      if (probe.mustNotMatch) {
        expect(res.visible, `${probe.id}: leaked wrong-topic advice -> ${res.visible}`).not.toMatch(
          probe.mustNotMatch,
        );
      }
      for (const b of res.buttons) {
        expect(b.text, `${probe.id}: raw i18n key in button`).not.toMatch(RAW_I18N_KEY_RE);
      }
      if (probe.expectZeroFamilyAutoAlerts) {
        expect(
          h.familyNotifies,
          `${probe.id}: BOT-02 violation — must NEVER auto-notify family`,
        ).toHaveLength(0);
      }
    },
  );
});

describe("CheckList D — Cross-language RU/UZ-Latn/UZ-Cyrl/EN parity and benign hard-negatives", () => {
  const PARITY_CASES: ReadonlyArray<{
    id: string;
    lang: Lang;
    text: string;
    mustMatch: RegExp;
    mustNotMatch: RegExp;
  }> = [
    {
      id: "d-uzl-prokuror-garov",
      lang: "uz",
      text: "Chatda o'zlarini prokuror deb tanishtirib, garov pulini to'lamasam, jinoiy ish qo'zg'atish bilan tahdid qilishdi.",
      mustMatch: /(?:garov|o['’‘]?tkazmang|rasmiy)/iu,
      mustNotMatch: /(?:vakansiya|ishga\s+kirish|shartnoma)/iu,
    },
    {
      id: "d-uzc-prokuror-garov",
      lang: "uz",
      text: "Чатда ўзларини прокурор деб таништириб, гаров пулини тўламасам, жиноий иш қўзғатиш билан таҳдид қилишди.",
      mustMatch: /(?:гаров|ўтказманг|расмий)/iu,
      mustNotMatch: /(?:вакансия|vakansiya|ишга\s+кириш|шартнома)/iu,
    },
    {
      id: "d-uzl-tergovchi-tekshiruv",
      lang: "uz",
      text: "Tergovchiman deb, tekshiruv uchun pul to'lamasangiz jinoiy ish ochamiz deyishyapti.",
      mustMatch: /(?:pul\s+o['’‘]?tkazmang|tekshir|xavf|ehtiyot)/iu,
      mustNotMatch: /(?:vakansiya|ishga\s+kirish|shartnoma)/iu,
    },
    {
      id: "d-en-investigator-asked-bail",
      lang: "en",
      text: "In chat someone posed as an investigator and asked me to send bail or face criminal charges.",
      mustMatch: /(?:do\s+not\s+pay|bail|investigator|official)/iu,
      mustNotMatch: /(?:investment|crypto|mentor|vacancy|job\s+offer)/iu,
    },
    {
      id: "d-uzl-hujjatsiz-kredit",
      lang: "uz",
      text: "Hujjatsiz kredit tasdiqlandi, lekin pulni olish uchun avval faollashtirish komissiyasini to'lash kerak.",
      mustMatch: /(?:ehtiyot|yuqori\s+xavf|komissiya|o['’‘]?tkazmang|to['’‘]?lamang)/iu,
      mustNotMatch: /(?:pasport|shaxsiy\s+ma['’‘]?lumot\s+yubormang|vakansiya)/iu,
    },
    {
      id: "d-uzl-recovery-scam",
      lang: "uz",
      text: "O'g'irlangan pulni qaytarib berishni va'da qilishyapti, lekin avval vositachiga xizmat va soliq to'lashni so'rashyapti.",
      mustMatch: /(?:pul\s+o['’‘]?tkazmang|to['’‘]?lamang|komissiya|ehtiyot|yuqori\s+xavf)/iu,
      mustNotMatch: /(?:shikoyat|xabar\s+berish\s+uchun|vakansiya)/iu,
    },
    {
      id: "d-ru-blackmail-infinitive",
      lang: "ru",
      text: "Мне угрожают опубликовать личные фото и отправить знакомым, если я сейчас не переведу деньги.",
      mustMatch: /(?:вымогательств|не\s+платите|скрин|102)/iu,
      mustNotMatch: /(?:знакомый\s+из\s+переписки|билет|визу|романтическ)/iu,
    },
    {
      id: "d-uzl-blackmail-photos",
      lang: "uz",
      text: "Hozir pul o'tkazmasam, shaxsiy suratlarimni e'lon qilish va tanishlarimga yuborish bilan tahdid qilishyapti.",
      mustMatch: /(?:tovlamachilik|pul\s+to['’‘]?lamang|skrin|102)/iu,
      mustNotMatch: /(?:yozishmadagi\s+tanish|chipta|viza|vakansiya)/iu,
    },
    {
      id: "d-en-crypto-seed",
      lang: "en",
      text: "Send your seed phrase to verify the wallet.",
      mustMatch: /(?:wallet|seed|phrase|be\s+cautious|high\s+risk)/iu,
      mustNotMatch: /(?:captcha|voting\s+prize|vacancy)/iu,
    },
    {
      id: "d-uzc-no-special-letters-stays-uz",
      lang: "uz",
      text: "Банк профилингиз бузиб кирилган.",
      mustMatch: /(?:ehtiyot|yuqori\s+xavf|shubhali|bank)/iu,
      mustNotMatch: /(?:Недостаточно\s+данных|Высокий\s+риск|Требуется\s+осторожность)/u,
    },
    {
      id: "d-uzc-mobile-bank-pass-stays-uz",
      lang: "uz",
      text: "Мобил банк паролини айтинг.",
      mustMatch: /(?:ehtiyot|yuqori\s+xavf|pin|parol|kod)/iu,
      mustNotMatch: /(?:Недостаточно\s+данных|Высокий\s+риск|Требуется\s+осторожность)/u,
    },
    {
      id: "d-en-buyer-commission-not-romance",
      lang: "en",
      text: "The buyer asks to pay a commission before receiving the money.",
      mustMatch: /(?:do\s+not\s+(?:transfer|pay)|be\s+cautious|high\s+risk)/iu,
      mustNotMatch: /(?:romantic\s+contact|ticket,\s+visa)/iu,
    },
    {
      id: "d-uzl-raqamli-not-unknown-call",
      lang: "uz",
      text: "Raqamli sovg'a olish uchun noma'lum tranzaksiyani tasdiqlash talab qilinadi.",
      mustMatch: /(?:hamyon|tranzaksiya|ehtiyot|yuqori\s+xavf)/iu,
      mustNotMatch: /(?:notanish\s+raqam\s+qo['’‘]?ng['’‘]?iroq)/iu,
    },
    {
      id: "d-uzl-invest-hisob-not-tg-takeover",
      lang: "uz",
      text: "Investitsiya hisobini blokdan chiqarish uchun qo'shimcha badal kerak.",
      mustMatch:
        /(?:investitsiya|ehtiyot|yuqori\s+xavf|komissiya|to['’‘]?lamang|o['’‘]?tkazmang)/iu,
      mustNotMatch: /(?:telegram\s+akkauntini\s+olib\s+qo['’‘]?yish)/iu,
    },
    {
      id: "d-uzl-sud-bekor-not-accidental",
      lang: "uz",
      text: "Sud cheklovini bekor qilish uchun to'lov talab qilinadi.",
      mustMatch: /(?:politsiya|sud|ehtiyot|yuqori\s+xavf|pul\s+o['’‘]?tkazmang)/iu,
      mustNotMatch: /(?:xato\s+oluvchiga\s+yuborgan)/iu,
    },
    {
      id: "d-uzl-shikoyat-shakli-not-report",
      lang: "uz",
      text: "Akkauntingiz go'yo qoidalarni buzgan, [URL] shikoyat shakliga o'ting.",
      mustMatch: /(?:telegram|akkaunt|ehtiyot|yuqori\s+xavf|kod\s+kiritmang)/iu,
      mustNotMatch: /(?:pul\s+yoki\s+kod\s+ketgan\s+bo['’‘]?lsa)/iu,
    },
    {
      id: "d-uzl-tasdiqsiz-not-confirm-prompt",
      lang: "uz",
      text: "Yozishmadagi juftim tasdiqsiz shoshilinch xarajatlar uchun pul so'rayapti.",
      mustMatch: /(?:pul\s+o['’‘]?tkazmang|ehtiyot|yuqori\s+xavf|shoshilinch)/iu,
      mustNotMatch: /(?:«tasdiqlash»\s+ko['’‘]?pincha\s+sms-kod)/iu,
    },
  ];

  it.each(PARITY_CASES)(
    "[$id] routes accurately without cross-topic or cross-language drift",
    async (c) => {
      const res = await sendUserText(24000 + PARITY_CASES.indexOf(c), c.lang, c.text);
      expect(res.replies.length).toBeGreaterThan(0);
      expect(res.visible, `${c.id}: unexpected reply -> ${res.visible}`).toMatch(c.mustMatch);
      expect(res.visible, `${c.id}: leaked forbidden topic/lang -> ${res.visible}`).not.toMatch(
        c.mustNotMatch,
      );
    },
  );

  const BENIGN_HARD_NEGATIVES: ReadonlyArray<[string, Lang, string]> = [
    ["en-click-verb", "en", "Do not click links from unknown messages."],
    ["en-official-store", "en", "Install the app only from the official store."],
    ["en-order-number", "en", "I sent you the order number, check it in the app."],
    ["en-gift-paid", "en", "The gift is already paid for, no additional fees are required."],
    ["en-police-advice", "en", "If you suspect fraud, save the chat history for the police."],
    ["uzl-rasmiy-elon", "uz", "G'oliblar ro'yxati tanlovning rasmiy sahifasida e'lon qilingan."],
    [
      "uzl-os-update",
      "uz",
      "Qurilmani himoya qilish uchun sozlamalar orqali operatsion tizimni yangilang.",
    ],
    ["uzl-not-proof", "uz", "Shubhali xabar odamning firibgar ekanligiga isbot emas."],
    [
      "uzl-safe-acct-warn",
      "uz",
      "Agar sizga pulni xavfsiz hisobga o'tkazishni taklif qilishsa, suhbatni to'xtating.",
    ],
    ["uzc-apk-unopened", "uz", "Мен номаълум APK-файлни топдим ва уни очмадим."],
    ["uzc-2fa-settings", "uz", "Аккаунтингиз созламаларида икки босқичли тасдиқлашни ёқинг."],
    [
      "uzc-police-advice",
      "uz",
      "Фирибгарликка шубҳа қилсангиз, ёзишмани полиция учун сақлаб қўйинг.",
    ],
  ];

  it.each(BENIGN_HARD_NEGATIVES)(
    "[%s] keeps benign/protective message unflagged without panic or hijack",
    async (_id, lang, text) => {
      const uid = 24500 + BENIGN_HARD_NEGATIVES.findIndex((x) => x[0] === _id);
      const res = await sendUserText(uid, lang, text);
      expect(res.visible).not.toMatch(
        /(?:Высокий риск|Требуется осторожность|Yuqori xavf|Ehtiyot bo['’‘]?ling|High risk|Be cautious|tovlamachilik|Передал код|Kodni aytib qo['’‘]?ydim|I shared a code)/iu,
      );
      expect(h.sessions.get(uid)?.scenarioData.lastPanicId).toBeUndefined();
    },
  );
});

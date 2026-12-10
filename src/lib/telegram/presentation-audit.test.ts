import { describe, expect, it } from "vitest";
import { bot_dict } from "./bot-i18n";
import type { InlineKeyboard } from "./api.server";
import { CB, formatMoreMenu, formatWelcome } from "./format";
import {
  buildEmergencyFollowUpKeyboard,
  buildEmergencyFollowUpText,
  buildEmergencyDetailKeyboard,
  buildPanicKeyboardPage1,
  buildPanicKeyboardPage2,
  buildPanicKeyboardPage3,
  formatPanicScenarioCard,
  formatLiveCallActiveCard,
  buildLiveCallActiveKeyboard,
  parsePanicCallback,
  parsePanicContextCallbackData,
  type PanicScenarioId,
} from "./emergency";
import { buildTrainerCallbackResponse, buildTrainerQuestion } from "./scam-trainer";
import { buildConversationCollectKeyboard, MAX_CONVERSATION_MESSAGES } from "./conversation-check";
import {
  buildFamilyInviteKeyboard,
  buildFamilyAlreadyLinkedKeyboard,
  buildFamilyPinnedCardKeyboard,
  buildFamilySetupKeyboard,
  buildTrustedConsentKeyboard,
  buildTrustedAlertKeyboard,
} from "./family-shield.server";

// Contract for user-visible controls, not a substitute for checking font size on Android.
function controls(rows: InlineKeyboard) {
  expect(rows.length).toBeGreaterThan(0);
  const buttons = rows.flat();
  for (const row of rows) expect(row.length).toBeGreaterThan(0);
  for (const b of buttons) {
    expect(b.text.trim()).not.toBe("");
    expect(b.text).not.toMatch(/undefined|\{\w+\}|\n/u);
    expect([b.callback_data, b.url].filter(Boolean)).toHaveLength(1);
    if (b.callback_data) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
  }
  const targets = buttons.map((b) => b.callback_data ?? b.url);
  expect(new Set(targets).size).toBe(targets.length);
  return buttons;
}
function readable(s: string) {
  expect(s.trim()).not.toBe("");
  expect(s).not.toMatch(/\[object Object\]|\bundefined\b|\{\w+\}/u);
  expect(s.length).toBeLessThanOrEqual(4096);
}
const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/gu)].map((m) => m[1]).sort();
const actions = ["more", "contacts", "script", "trusted_person", "full"] as const;

// Verify the decision itself, not just that the whole page contains a safety keyword.
// Index = SOS number minus one. These fragments are independent of the copy builder.
const firstDecisions = {
  ru: [
    "в свой банк",
    "авиарежим",
    "заморозить перевод",
    "заблокируйте карту",
    "чужой вход",
    "завершите звонок",
    "не платите",
    "остановите переводы",
    "не платите",
    "взрослому",
    "не переводите деньги",
    "не платите за работу",
    "не оплачивайте по ссылке",
    "не подключайте",
    "не платите",
  ],
  uz: [
    "o‘z bankingizga",
    "aviarejimni yoqing",
    "o'tkazmani muzlatishni",
    "kartani darhol bloklang",
    "begona kirishni yoping",
    "qo'ng'iroqni tugating",
    "to'lamang",
    "pul o'tkazmalarini to'xtating",
    "to'lamang",
    "ishonchli kattaga",
    "pul yubormang",
    "uchun to'lamang",
    "havola orqali to'lamang",
    "wallet ulamang",
    "to'lamang",
  ],
  en: [
    "your own bank",
    "turn on airplane mode",
    "freeze the transfer",
    "block the card",
    "access to telegram",
    "hang up",
    "do not pay",
    "stop transfers",
    "do not pay",
    "an adult you trust",
    "do not send money",
    "do not pay for work",
    "do not pay through a chat link",
    "do not connect wallet",
    "do not pay",
  ],
};

describe.each(["ru", "uz", "en"] as const)("User-facing screens in %s", (lang) => {
  it("checks each localized dictionary entry and its interpolation slots", () => {
    for (const [key, copy] of Object.entries(bot_dict)) {
      expect(copy[lang].trim(), key).not.toBe("");
      expect([...new Set(slots(copy[lang]))], key).toEqual([...new Set(slots(copy.ru))]);
    }
  });
  it("keeps help reachable, points inline examples at the current bot, and shows actions when usable", () => {
    const home = formatWelcome(lang),
      more = formatMoreMenu(lang, "example_qa_bot");
    readable(home.text);
    readable(more.text);
    expect(more.text.replaceAll("\\", "")).toContain("@example_qa_bot");
    expect(more.text).not.toContain("scamguard");
    expect(controls(home.keyboard)).toHaveLength(5);
    expect(controls(more.keyboard)).toHaveLength(8);
    for (let count = 0; count <= MAX_CONVERSATION_MESSAGES; count++) {
      const ids = controls(buildConversationCollectKeyboard(lang, count)).map(
        (b) => b.callback_data,
      );
      expect(ids.includes(CB.conversationAnalyze)).toBe(count >= 2);
      expect(ids).toContain(CB.conversationCancel);
    }
  });
  it("walks all three SOS menu pages; the first action is readable without tapping", () => {
    const pages = [buildPanicKeyboardPage1, buildPanicKeyboardPage2, buildPanicKeyboardPage3];
    const ids = pages
      .flatMap((page) => controls(page(lang)).map((b) => parsePanicCallback(b.callback_data!)))
      .filter((id) => id !== null);
    expect([...ids].sort((a, b) => a - b)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    readable(formatLiveCallActiveCard(lang));
    expect(controls(buildLiveCallActiveKeyboard(lang)).map((b) => b.callback_data)).toContain(
      "livecall:hangup",
    );
  });
  it.each(Array.from({ length: 15 }, (_, i) => (i + 1) as PanicScenarioId))(
    "checks SOS %i, its five secondary texts and preserved historical routes",
    (id) => {
      const first = formatPanicScenarioCard(id, lang);
      readable(first);
      expect(first.split("\n").filter(Boolean)[1].replaceAll("\\", "").toLowerCase()).toContain(
        firstDecisions[lang][id - 1],
      );
      controls(buildEmergencyFollowUpKeyboard(lang, id));
      for (const action of actions) {
        expect(parsePanicContextCallbackData(`panicctx:${id}:${action}`)).toEqual({
          panicId: id,
          action,
        });
        readable(buildEmergencyFollowUpText(action, id, lang));
        const detail = controls(buildEmergencyDetailKeyboard(lang, id, action)).map(
          (b) => b.callback_data,
        );
        expect(detail).not.toContain(`panicctx:${id}:${action}`);
        if (id !== 6) expect(detail).toContain(`panic:${id}`);
      }
    },
  );
  it("walks every trainer answer and checks family actions without sending notifications", () => {
    for (let id = 1; id <= 5; id++) {
      const card = buildTrainerQuestion(id, lang);
      readable(card.text);
      for (const b of controls(card.keyboard)) {
        const answer = buildTrainerCallbackResponse(b.callback_data!, lang);
        expect(answer).not.toBeNull();
        readable(answer!.text);
        controls(answer!.keyboard);
      }
    }
    for (const rows of [
      buildFamilySetupKeyboard(lang),
      buildFamilyAlreadyLinkedKeyboard(lang),
      buildFamilyPinnedCardKeyboard(lang),
      buildFamilyInviteKeyboard("https://t.me/example_qa_bot?start=example", lang),
      buildTrustedConsentKeyboard(lang, "test-family"),
      buildTrustedAlertKeyboard(lang, "test-family", "00000000-0000-4000-8000-000000000001"),
    ])
      controls(rows);
  });
});

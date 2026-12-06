import { describe, expect, it } from "vitest";
import {
  classifyTextPanicIntent,
  classifyVoicePanicIntent,
  isNegatedVoiceDoneIntent,
} from "./text-panic-intent";
import { nonIncidentStage } from "./file-call-stage";
import { readBankingFacts } from "./banking-facts";

// Acceptance phrases are fixtures, not generated from the parser's word lists.
// Cross every confirmed axis with every *other* negative, in both orders.
const samples = {
  ru: [
    ["Код из SMS от банка уже назвал", "Код не назвал"],
    ["Я установила APK", "Я не ставила APK"],
    ["Деньги уже перевёл", "Деньги не переводил"],
    ["Данные карты ввёл", "Данные карты не вводил"],
    ["Мне сейчас звонят", "Я положил трубку"],
  ],
  uz: [
    ["SMS kodni aytdim", "SMS kodni aytmadim"],
    ["APKni o‘rnatdim", "APKni o‘rnatmadim"],
    ["Pulni yubordim", "Pulni yubormadim"],
    ["Karta raqamini kiritdim", "Karta raqamini kiritmadim"],
    ["Hozir menga qo‘ng‘iroq qilishyapti", "Go‘shakni qo‘ydim"],
  ],
  uzCyrl: [
    ["СМС кодни айтдим", "СМС кодни айтмадим"],
    ["АПКни ўрнатдим", "АПКни ўрнатмадим"],
    ["Пулни юбордим", "Пулни юбормадим"],
    ["Карта рақамини киритдим", "Карта рақамини киритмадим"],
    ["Ҳозир менга қўнғироқ қилишяпти", "Гўшакни қўйдим"],
  ],
  en: [
    ["I shared the bank code", "I did not share the bank code"],
    ["I installed the APK", "I didn't install the APK"],
    ["I sent money", "I did not send money"],
    ["I entered my card number", "I never entered my card number"],
    ["They are calling me now", "I hung up"],
  ],
} as const;
const axes = [1, 2, 3, 4, 6] as const;
for (const locale of ["ru", "uz", "uzCyrl", "en"] as const) {
  const corpus = samples[locale],
    conjunction = { ru: "но", uz: "lekin", uzCyrl: "лекин", en: "but" }[locale];
  for (const [p, [positive]] of corpus.entries())
    for (const [n, [, negative]] of corpus.entries()) {
      if (p === n) continue;
      for (const [a, b] of [
        [positive, negative],
        [negative, positive],
      ]) {
        const text = a + ", " + conjunction + " " + b;
        it(locale + ": " + text, () => {
          expect(readBankingFacts(text)).toEqual({ done: [axes[p]], denied: [axes[n]] });
          expect(classifyTextPanicIntent(text)).toBe(axes[p]);
          expect(classifyVoicePanicIntent(text)).toBe(axes[p]);
        });
      }
    }
}

describe("paired text and voice dialogue checks", () => {
  it.each([
    ["АПК не ставил, но данные карты ввёл", 4],
    ["Мне сейчас звонят, но я уже установил APK", 2],
    ["Я установила APK, но деньги не переводила", 2],
    ["Деньги перевёл, но я положил трубку", 3],
    ["APKni o‘rnatmadim, lekin SMS kodni aytdim", 1],
    ["АПКни ўрнатдим, лекин пулни юбормадим", 2],
    ["I didn’t install the APK but I entered my card details", 4],
    ["I sent money but I installed the APK", 2],
  ] as const)("shared evidence across app, call and financial actions: %s", (s, id) => {
    expect(classifyVoicePanicIntent(s)).toBe(id);
    expect(classifyTextPanicIntent(s)).toBe(id);
  });
  it.each([
    ["Нет, деньги не переводила, но данные карты уже ввела", 4],
    ["Данные карты не вводил, а код из SMS назвал", 1],
    ["Данные карты ввёл, но код не называл", 4],
    ["Men karta raqamini kiritmadim, lekin pulni yubordim", 3],
    ["Пулни юбордим, лекин СМС кодни айтмадим", 3],
    ["I never gave my card number, but I already shared the bank code", 1],
    ["I entered my card details but I did not send any money", 4],
  ] as const)("same action in both input modes: %s", (s, id) => {
    expect(isNegatedVoiceDoneIntent(s)).toBe(false);
    expect(classifyTextPanicIntent(s)).toBe(id);
    expect(classifyVoicePanicIntent(s)).toBe(id);
  });
  it("does not infer installation from opening the installer", () => {
    expect(nonIncidentStage("Я открыла АПК.")).toBe("opened");
    expect(nonIncidentStage("Я открыла АПК и ввела данные карты")).toBeNull();
  });
});

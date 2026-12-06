import { it, expect } from "vitest";
import { classifyTextPanicIntent } from "./text-panic-intent";
import { reconcileActions, readBankingFacts } from "./banking-facts";

it.each([
  ["Деньги не переводил, но код из SMS от банка уже назвал", 1],
  ["Код из SMS от банка уже назвал.", 1],
  ["Код не назвал, но я уже перевёл деньги", 3],
  ["Я уже перевёл деньги, но код не называл", 3],
  ["Pulni yubormadim, lekin SMS kodni yubordim.", 1],
  ["Пулни юбормадим, лекин СМС кодни юбордим.", 1],
  ["I didn't transfer money, but I shared the SMS code.", 1],
  ["Код не называл, но данные карты ввёл", 4],
] as const)("aftercare: %s", (text, expected) =>
  expect(classifyTextPanicIntent(text)).toBe(expected),
);
it.each([
  "Он сказал: «Я перевёл деньги»",
  "Что если я назвал код?",
  "I almost sent the money",
  "Если я перевёл деньги, но код не назвал?",
  "Я перевёл деньги за обед",
  "Я назвал код от домофона",
])("does not add a financial incident: %s", (text) => expect(readBankingFacts(text)).toBeNull());
it("keeps both actions, not just the primary card", () =>
  expect(readBankingFacts("Я перевёл деньги и назвал код из SMS")?.done).toEqual([3, 1]));

it.each([
  ["Деньги не переводил, но код из SMS от банка уже назвал", 3],
  ["Pulni yubormadim, lekin SMS kodni aytdim", 3],
  ["Пулни юбормадим, лекин СМС кодни айтдим", 3],
  ["I didn't transfer money but I shared the SMS code", 3],
  ["Данные карты не вводил, но код из SMS назвал", 4],
  ["Karta raqamini kiritmadim, lekin SMS kodni aytdim", 4],
  ["I never entered my card number, but I shared the SMS code", 4],
  ["Приложение не устанавливал, но код из SMS назвал", 2],
  ["Ilovani o‘rnatmadim, lekin SMS kodni aytdim", 2],
  ["Иловани ўрнатмадим, лекин СМС кодни айтдим", 2],
  ["I didn't install the app but I shared the SMS code", 2],
] as const)("a correction replaces only the remembered fact it names: %s", (text, denied) => {
  const facts = readBankingFacts(text);
  expect(facts).toEqual({ done: [1], denied: [denied] });
  expect(reconcileActions([6, denied], facts!)).toEqual([6, 1]);
});
it("receiving a file doesn't retract a previously confirmed installation", () => {
  const facts = readBankingFacts("Мне прислали APK, но я перевёл деньги");
  expect(facts).toEqual({ done: [3], denied: [] });
  expect(reconcileActions([2], facts!)).toEqual([2, 3]);
});

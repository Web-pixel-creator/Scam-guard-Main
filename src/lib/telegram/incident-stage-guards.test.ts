import { expect, it } from "vitest";
import { readBankingFacts } from "./banking-facts";
import { buyerPaymentQrAdvice } from "./buyer-payment-qr";
import { nonIncidentStage } from "./file-call-stage";

it.each([
  "Меня просят ввести данные карты на их сайте",
  "Ularning saytida karta ma’lumotlarini kiritishimni so‘rashdi",
  "They asked me to enter my card details on their website",
  "Мне написали: «Я ввёл данные карты на их сайте»",
])("a request or a quoted disclosure is not a personal card incident: %s", (text) => {
  expect(readBankingFacts(text)?.done ?? []).not.toContain(4);
});

it("recognizes both a card and an installer statement in Uzbek Cyrillic", () => {
  expect(readBankingFacts("Уларнинг сайтида карта маълумотларини киритдим")?.done).toEqual([4]);
  expect(nonIncidentStage("Файлни очдим, ўрнатиш ойнаси чиқди")).toBe("opened");
});

it.each([
  "Покупатель прислал QR-код, чтобы получить деньги. Я отсканировал его и ввёл данные карты",
  "A buyer asked me to scan the QR to get paid. I entered my card details.",
  "Xaridor pul olishim uchun QR-kodni skanerlashni so‘radi, karta raqamimni kiritdim",
  "Can I scan the QR code for the restaurant menu?",
  "Покупатель прислал QR-код чека",
  "The buyer sent a receipt QR code",
])("buyer prevention does not take over completed actions or unrelated QR codes: %s", (text) => {
  expect(buyerPaymentQrAdvice(text, "ru")).toBeUndefined();
});

it.each([
  ["ru", "Покупатель скинул QR-код"],
  ["ru", "Покупатель скинул QR-код, чтобы получить оплату"],
  ["uz", "Xaridor QR-kod yubordi"],
  ["uz", "Харидор QR-код юборди"],
  ["en", "The buyer sent me a QR code"],
  ["en", "The buyer sent a QR code to collect my payment"],
] as const)("BOT-03: buyer QR prevention catches colloquial phrasings (%s)", (lang, text) => {
  expect(buyerPaymentQrAdvice(text, lang)).toBeDefined();
});

it.each([
  "Я открыл файл, телефон предложил установить приложение",
  "Faylni ochdim, telefon ilovani o‘rnatishni taklif qildi",
  "Файлни очдим, телефон иловани ўрнатишни таклиф қилди",
  "I opened the file and my phone asked to install an app",
])("BOT-05: install prompt is an opened stage, never confirmed install: %s", (text) => {
  expect(nonIncidentStage(text)).toBe("opened");
});

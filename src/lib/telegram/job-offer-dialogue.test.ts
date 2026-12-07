import { describe, expect, it } from "vitest";
import { classifyJobOfferPrompt, jobAnswerFromText, jobOfferCard } from "./job-offer-dialogue";

describe("BOT-07: a vague job offer is not a completed transfer", () => {
  it.each([
    "Мне обещают 1000$ за один день работу, но не называют что за работа",
    "Предложили подработку, а что именно делать, не говорят.",
    "Menga ish taklif qilishdi. Bir kunda 1000 dollar topasan deyishyapti, vazifani aytishmayapti.",
    "Менга иш таклиф қилишди, бир кунда 1000 доллар ваъда қилишяпти.",
    "They offered me a job for $1000 a day but won't say what the work is.",
    "They offered me a job but won't tell me what I'd be doing.",
  ])("asks whether the recruiter wants a payment: %s", (text) => {
    expect(classifyJobOfferPrompt(text)).toBe("offer");
  });

  it.each([
    "Я получил зарплату за прошлый месяц.",
    "Мне предлагают работу бухгалтером, обязанности и договор прислали.",
    "У нас один рабочий день до конца месяца.",
    "My work laptop costs $1000.",
    "They offered me a job as a mechanic. I start on Monday.",
    "Men bugun bir kunlik ish haqimni oldim.",
    "Мен бугун иш ҳақимни олдим.",
    "За доставку обещают скидку, но просят оплатить страховку.",
    "Мошенник написал: «Мне обещают 1000$ за один день работу». Что ответить?",
    "На этой работе мне предложили платить за обучение, я уже перевёл деньги.",
  ])("does not relabel known payments, quotes or ordinary employment: %s", (text) => {
    expect(classifyJobOfferPrompt(text)).toBeUndefined();
  });

  it.each(["ru", "uz", "en"] as const)("offers distinct choices in %s", (lang) => {
    const card = jobOfferCard(lang, "offer");
    expect(card.text).toContain("?");
    expect(new Set(card.keyboard.flat().map((button) => button.text)).size).toBeGreaterThanOrEqual(
      3,
    );
    expect(card.keyboard.flat().map((button) => button.callback_data)).toEqual([
      "job:only",
      "job:fee",
      "job:paid",
    ]);
    for (const answer of ["only", "fee"] as const) {
      const resolved = jobOfferCard(lang, answer);
      expect(resolved.text).not.toEqual(card.text);
      expect(resolved.keyboard.flat().map((b) => b.callback_data)).toEqual([
        "job:back",
        "check_another",
      ]);
      expect(resolved.keyboard.flat().map((b) => b.callback_data)).not.toContain("job:only");
    }
  });

  it.each([
    ["Нет, только предложили", "only"],
    ["Просят заплатить", "fee"],
    ["Я уже заплатил", "paid"],
    ["Я пока не платил", undefined],
    ["Ha", undefined],
    ["Faqat ish taklif qilishdi", "only"],
    ["Oldindan pul so‘rashyapti", "fee"],
    ["Аллақачон пулни юбордим", "paid"],
    ["I only got an offer", "only"],
    ["They want me to pay", "fee"],
    ["I already paid", "paid"],
    ["Yes", undefined],
    ['They wrote: "I already paid"', undefined],
    ["Они уже заплатили мне за работу", undefined],
  ])("parses explicit answers only: %s", (text, action) => {
    expect(jobAnswerFromText(text!)).toBe(action);
  });
});

import type { Lang } from "../i18n";
import { transliterateUzCyrillicToLatin } from "../risk/uz-cyrillic-translit";
import type { InlineKeyboard } from "./api.server";
import { newCheckRow } from "./new-check-button";
import { bankContactButtonLabel } from "./emergency";

const copy = {
  ru: [
    "Раньше вы писали, что назвали код. В этом случае вы назвали код из SMS?",
    "Код не называл",
    "Код тоже назвал",
    "Код назвал в другом случае",
    "Понял. Что произошло? Напишите без кодов и паролей.",
  ],
  uz: [
    "Avval kodni aytganingizni yozgandingiz. Bu safar SMS kodini aytdingizmi?",
    "Kodni aytmadim",
    "Kodni ham aytdim",
    "Kodni boshqa safar aytganman",
    "Tushunarli. Nima bo‘ldi? Kod va parollarni yozmang.",
  ],
  en: [
    "Earlier you said you shared a code. Did you share the code in this case?",
    "I didn’t share the code",
    "I shared the code too",
    "I shared it in a different case",
    "Understood. What happened? Leave out any codes or passwords.",
  ],
} as const;
export type CodeAnswer = "no" | "yes" | "separate";
const answers = ["no", "yes", "separate"] as const;
export const codePrompt = (lang: Lang) => copy[lang][0];
export const askForIncident = (lang: Lang) => copy[lang][4];
export const CODE_BANK_HELP = "codefact:bank";
export function codeQuestionKeyboard(lang: Lang): InlineKeyboard {
  return [
    ...answers.map((v, i) => [{ text: copy[lang][i + 1], callback_data: "codefact:" + v }]),
    [{ text: bankContactButtonLabel(lang), callback_data: CODE_BANK_HELP, style: "success" }],
    newCheckRow(lang),
  ];
}
export function codeAnswerFromCallback(data: string): CodeAnswer | undefined {
  return answers.find((v) => data === "codefact:" + v);
}
const normalize = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[‘’ʻʼ]/gu, "'")
    .replace(/[.!]+$/u, "")
    .trim();
export function codeAnswerFromText(text: string): CodeAnswer | undefined {
  const n = normalize(text),
    uz = transliterateUzCyrillicToLatin(n);
  for (const lang of ["ru", "uz", "en"] as const) {
    const match = answers.find((_, i) => normalize(copy[lang][i + 1]) === (lang === "uz" ? uz : n));
    if (match) return match;
  }
  // Previously delivered prompts remain answerable by typing their old labels.
  if (n === "это другой случай" || uz === "bu boshqa holat" || n === "this is a different case")
    return "separate";
  if (
    /^(?:нет|(?:нет[, ]+)?не (?:называл[аи]?|назвал[аи]?))$/u.test(n) ||
    /^(?:no|(?:no[, ]+)?i (?:didn't|did not))$/u.test(n) ||
    /^(?:yo'q|(?:yo'q[, ]+)?aytmadim)$/u.test(uz)
  )
    return "no";
  if (
    /^(?:да|(?:да[, ]+)?назвал[аи]?)$/u.test(n) ||
    /^(?:yes|(?:yes[, ]+)?i did)$/u.test(n) ||
    /^(?:ha|(?:ha[, ]+)?aytdim)$/u.test(uz)
  )
    return "yes";
  return undefined;
}

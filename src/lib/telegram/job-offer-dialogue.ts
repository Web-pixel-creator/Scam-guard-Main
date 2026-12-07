import type { Lang } from "../i18n";
import { transliterateUzCyrillicToLatin } from "../risk/uz-cyrillic-translit";
import type { InlineKeyboard } from "./api.server";
import { newCheckRow } from "./new-check-button";

export type JobAnswer = "only" | "fee" | "paid";

const normal = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’ʻʼ]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();

// A fee already mentioned, a credential, a file or a URL belongs to its specific
// handler. Do not interrupt an actual incident with a question about a vacancy.
const specificPayload =
  /https?:\/\/|(?:\bsms|смс|\bapk|апк|шантаж|blackmail|shantaj|парол|password|parol)|(?<!\p{L})(?:депозит|залог|взнос|предоплат|depozit|badal|garov|deposit|fee)|(?:просят|попросили|требуют) (?:меня )?(?:заплат|оплат|перевес)|уже (?:заплат|перев[её]л|отправил)|\bi (?:have |already |just )*(?:paid|sent money|transferred)\b|\b(?:pay (?:upfront|in advance|for training)|ask(?:ed|ing)? me to pay|to'ladim|yubordim|o'tkazdim|pul so'ra)/u;

const features = [
  {
    work: /(?<!\p{L})(?:подработ|ваканси|работ[ауые])|трудоустрой/u,
    offer: /предлага|предложи|обеща|приглаша/u,
    vague:
      /не (?:говор|сказ|называ|объясн|рассказ)|без (?:описания|подробностей)|непонятно.{0,25}(?:делать|работ)/u,
    daily: /(?:за |в )(?:один )?день|за смену/u,
  },
  {
    work: /\b(?:ish(?:ga|ni|ning)?|vakansiy\w*)\b/u,
    offer: /taklif|va'da|deyish/u,
    vague: /aytishma|aytmadi|tushuntirishma|tushuntirmadi|noma'lum/u,
    daily: /\b(?:bir kun(?:da|lik|ga)?|kuniga|har kuni)\b/u,
  },
  {
    work: /\b(?:job|work|vacancy|gig)\b/u,
    offer: /\b(?:offer(?:ed|ing)?|promis(?:e|ed|ing))\b/u,
    vague:
      /(?:won't|wouldn't|didn't|don't|will not|would not|did not|do not) (?:say|tell|explain|describe)|no (?:details|description)|unclear what/u,
    daily: /\b(?:a day|per day|one day|daily)\b/u,
  },
];
const advertisedPay =
  /(?:\d[\d ,.]*\s*(?:[$€£₽]|доллар|рубл|сум(?:ов)?(?!\p{L})|dollar|so'm|usd)|[$€£₽]\s*\d)/u;

/** Narrow gap left by the existing job-entry-fee intent: an ambiguous *offer*,
 * not an ordinary salary, a request for payment, or a completed action. */
export function classifyJobOfferPrompt(text: string): "offer" | undefined {
  if (text.length > 600) return;
  const s = normal(text).replace(/«[^»]*(?:»|$)|“[^”]*(?:”|$)|"[^"]*(?:"|$)/gu, " ");
  const latin = transliterateUzCyrillicToLatin(s);
  if (specificPayload.test(s) || specificPayload.test(latin)) return;
  if (
    features.some(({ work, offer, vague, daily }, i) => {
      const sample = i === 1 ? latin : s;
      return (
        work.test(sample) &&
        offer.test(sample) &&
        (vague.test(sample) || (daily.test(sample) && advertisedPay.test(sample)))
      );
    })
  )
    return "offer";
}

const labels: Record<Lang, [string, string, string]> = {
  ru: ["Нет, только предложили", "Просят заплатить", "Я уже заплатил"],
  uz: ["Faqat ish taklif qilishdi", "Pul so‘rashyapti", "Pulni yubordim"],
  en: ["Just a job offer", "They want me to pay", "I already paid"],
};

// Called only for a bound, current clarification in the same chat. An ambiguous
// “yes”, quoted message or third-person payment is never an admission.
const answerForms: Record<JobAnswer, RegExp> = {
  only: /^(?:(?:нет[,]? )?только предложили(?: работу)?|faqat (?:ish )?taklif qilishdi|just a job offer|i only got an offer)$/u,
  fee: /^(?:просят (?:заплатить|оплатить|внести деньги)|(?:oldindan )?pul so'rashyapti|they (?:want me to pay|asked me to pay|are asking me to pay))$/u,
  paid: /^(?:(?:я )?уже (?:заплатил[а]?|перев[её]л(?:а)? деньги)|(?:allaqachon )?(?:pul(?:ni)? yubordim|to'ladim)|i (?:have )?already (?:paid|sent (?:the )?money))$/u,
};
export function jobAnswerFromText(text: string): JobAnswer | undefined {
  if (text.length > 100) return;
  const normalized = normal(text)
    .replace(/[.!]+$/gu, "")
    .trim();
  const latin = transliterateUzCyrillicToLatin(normalized);
  return (Object.keys(answerForms) as JobAnswer[]).find(
    (key) => answerForms[key].test(normalized) || answerForms[key].test(latin),
  );
}

const messages = {
  ru: {
    offer:
      "Сначала узнайте, в чём работа и кто вам заплатит. Не отправляйте деньги, чтобы получить место.\n\nВас уже попросили что-нибудь оплатить?",
    only: "Попросите назвать компанию и объяснить, что именно придётся делать и как вам заплатят. Проверьте вакансию на сайте самой компании. За возможность начать работу платить не нужно.",
    fee: "Не отправляйте деньги за доступ к работе, обучение или оформление. Найдите сайт компании сами и уточните, есть ли у них такая вакансия.",
  },
  uz: {
    offer:
      "Avval qanday ish qilish kerakligini va haqini kim to‘lashini bilib oling. Ishga kirish uchun pul yubormang.\n\nSizdan pul so‘rashdimi?",
    only: "Kompaniya nomini, qanday ish qilishingizni va haqini qanday to‘lashlarini so‘rang. E’lonni kompaniyaning o‘z saytidan tekshiring. Ishni boshlash uchun pul to‘lamang.",
    fee: "Ishga kirish, o‘qish yoki hujjatlarni rasmiylashtirish uchun pul yubormang. Kompaniyaning saytini o‘zingiz toping va ularda shunday ish bormi, deb so‘rang.",
  },
  en: {
    offer:
      "First, find out what the work involves and who will pay you. Don’t send money to get the job.\n\nHave they asked you to pay anything?",
    only: "Ask for the company name, what you would do and how you would be paid. Look up the opening on the company’s own website. Don’t pay for the chance to start work.",
    fee: "Don’t send money for training, paperwork or access to the job. Look up the company’s website yourself and ask whether they have that opening.",
  },
};
const backLabel: Record<Lang, string> = {
  ru: "← Изменить ответ",
  uz: "← Javobni o‘zgartirish",
  en: "← Change answer",
};
export function jobOfferCard(
  lang: Lang,
  stage: "offer" | "only" | "fee",
): { text: string; keyboard: InlineKeyboard } {
  const [only, fee, paid] = labels[lang];
  return {
    text: messages[lang][stage],
    keyboard:
      stage === "offer"
        ? [
            [{ text: only, callback_data: "job:only" }],
            [{ text: fee, callback_data: "job:fee" }],
            [{ text: paid, callback_data: "job:paid" }],
          ]
        : [[{ text: backLabel[lang], callback_data: "job:back" }], newCheckRow(lang)],
  };
}

import type { Lang } from "../i18n";
import { transliterateUzCyrillicToLatin } from "../risk/uz-cyrillic-translit";
import type { InlineKeyboard } from "./api.server";
import { newCheckRow } from "./new-check-button";

export type MeetingMoneyAnswer = "ask" | "expenses" | "sent";

const normal = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’ʻʼ]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();

// Specific payloads, explicit third-party transfer requests, completed
// transfers, and ordinary workplace/budget discussions must NOT trigger the
// ambiguous meeting-money clarifying question (§147 / §148).
const SPECIFIC_OR_NON_AMBIGUOUS_RE =
  /https?:\/\/|(?:\bsms\b|(?<![\p{L}\p{N}_])смс(?![\p{L}\p{N}_])|\bapk\b|(?<![\p{L}\p{N}_])апк(?![\p{L}\p{N}_])|шантаж|blackmail|shantaj|парол|password|parol|инвест|крипт|бирж|депозит|invest|crypto|deposit|kripto|depozit)|(?:коллег|офис|бюджет|ремонт|совещан|проект|поставщик|договор|сч[её]т\s+на\s+оплат|hamkasb|ofis|byudjet|ta'mir|colleagues?|office|budget|renovation|project|invoice|supplier)|(?:просят|просит|попросил[аи]?|требу(?:ет|ют)|велел[аи]?)\s+(?:меня\s+|мне\s+|ему\s+|ей\s+)?(?:перевес|скинут|отправ|оплат|заплат)|so'ra(?:yapti|di|shdi|moqda)|o'tkazib\s+berishimni|\bask(?:s|ed|ing)?\s+me\s+to\s+(?:send|wire|transfer|pay)\b|(?:я\s+)?(?:уже\s+)?(?:перев[её]л[аи]?|отправил[аи]?|скинул[аи]?|заплатил[аи]?|оплатил[аи]?)|(?:o'tkazib\s+(?:bo'ldim|qo'ydim)|o'tkazdim|yubordim|to'ladim)|\bi\s+(?:have\s+)?already\s+(?:transferred|sent|wired|paid)\b/iu;

const RU_MEETING_RE =
  /(?:наш(?:е?й|у|а)\s+вст(?:е)?р(?:е)?ч\p{L}*|личн\p{L}*\s+вст(?:е)?р(?:е)?ч\p{L}*|вст(?:е)?р(?:е)?ч\p{L}*.{0,35}(?:билет|дорог|приезд|виз)|(?:чтобы|что\s+бы)\s+(?:мы\s+)?(?:встретил|увидел)|свидани\p{L}*)/iu;
const RU_MONEY_NEED_RE =
  /(?:нужн\p{L}*\s+(?:срочно\s+)?ден(?:ь)?г|срочно\s+нужн\p{L}*\s+ден(?:ь)?г|ден(?:ь)?г\p{L}*.{0,25}(?:на\s+(?:билет|дорог|вст(?:е)?р(?:е)?ч|виз)|нужн\p{L}*)|денежн\p{L}*\s+взнос)/iu;

const UZ_MEETING_RE =
  /(?:uchrashuv(?:imiz)?|ko'rishish(?:imiz)?|shaxsiy\s+uchrashuv|chipta(?:ga)?)/iu;
const UZ_MONEY_NEED_RE = /(?:pul\s+kerak|zudlik\s+bilan\s+pul|chiptaga.{0,25}pul|pul\s+zarur)/iu;

const EN_MEETING_RE =
  /(?:our\s+meeting|to\s+meet(?:\s+you)?|before\s+we\s+meet|our\s+date|ticket\s+to\s+meet|ticket\s+so\s+we\s+can\s+meet)/iu;
const EN_MONEY_NEED_RE =
  /(?:need\s+(?:urgent\s+)?money|urgently\s+need\s+money|money\s+for\s+(?:our\s+meeting|a\s+ticket|the\s+trip))/iu;

/**
 * Ambiguous pre-meeting money mention where it is not yet clear whether the
 * other person is asking the user to transfer money or just mentioning their
 * own expenses (§147 / §148).
 */
export function classifyMeetingMoneyPrompt(text: string): "ambiguous" | undefined {
  if (text.length > 600) return;
  const s = normal(text).replace(/«[^»]*(?:»|$)|“[^”]*(?:”|$)|"[^"]*(?:"|$)/gu, " ");
  const latin = transliterateUzCyrillicToLatin(s);
  if (SPECIFIC_OR_NON_AMBIGUOUS_RE.test(s) || SPECIFIC_OR_NON_AMBIGUOUS_RE.test(latin)) {
    return;
  }
  const matchesRu = RU_MEETING_RE.test(s) && RU_MONEY_NEED_RE.test(s);
  const matchesUz = UZ_MEETING_RE.test(latin) && UZ_MONEY_NEED_RE.test(latin);
  const matchesEn = EN_MEETING_RE.test(s) && EN_MONEY_NEED_RE.test(s);
  if (matchesRu || matchesUz || matchesEn) return "ambiguous";
  return undefined;
}

const labels: Record<Lang, [string, string, string]> = {
  ru: ["Просят перевести", "Просто обсуждаем расходы", "Я уже перевёл"],
  uz: [
    "Pul o‘tkazishni so‘rashyapti",
    "Shunchaki xarajatlarni muhokama qilyapmiz",
    "Pul o‘tkazib bo‘ldim",
  ],
  en: ["Asking me to send money", "Just discussing expenses", "I already transferred"],
};

const answerForms: Record<MeetingMoneyAnswer, RegExp> = {
  ask: /^(?:просят\s+перевести(?:\s+деньги)?|pul\s+o'tkazishni\s+so'rashyapti|asking\s+me\s+to\s+(?:send|transfer)\s+money)$/u,
  expenses:
    /^(?:просто\s+обсуждаем\s+расходы|рассказывает\s+о\s+своих\s+расходах|shunchaki\s+xarajatlarni\s+muhokama\s+qilyapmiz|just\s+discussing\s+expenses)$/u,
  sent: /^(?:(?:я\s+)?уже\s+(?:перев[её]л[аи]?|отправил[аи]?|заплатил[аи]?)(?:\s+деньги)?|(?:allaqachon\s+)?(?:pul\s+o'tkazib\s+bo'ldim|pul\s+o'tkazdim|pulni\s+yubordim)|i\s+(?:have\s+)?already\s+(?:transferred|sent\s+(?:the\s+)?money))$/u,
};

export function meetingMoneyAnswerFromText(text: string): MeetingMoneyAnswer | undefined {
  if (text.length > 120) return;
  const normalized = normal(text)
    .replace(/[.!]+$/gu, "")
    .trim();
  const latin = transliterateUzCyrillicToLatin(normalized);
  return (Object.keys(answerForms) as MeetingMoneyAnswer[]).find(
    (key) => answerForms[key].test(normalized) || answerForms[key].test(latin),
  );
}

const messages = {
  ru: {
    ambiguous:
      "Вас просят перевести деньги до встречи или человек просто рассказывает о своих расходах?",
    ask: "Не спешите переводить деньги до личной встречи, даже если человек кажется знакомым и торопит.\n\nПоставьте паузу, проверьте личность по видеозвонку или по номеру, который уже был у вас раньше, и при сомнении обсудите просьбу с близким. Сохраните переписку.",
    expenses:
      "Если перевод у вас не просят и вы просто обсуждаете расходы или планы, повода объявлять знакомого мошенником нет.\n\nОриентируйтесь на ваши реальные договорённости. Если позже появятся срочные просьбы о переводе, коде или ссылке — пришлите их сюда для проверки.",
  },
  uz: {
    ambiguous:
      "Sizdan uchrashuvdan oldin pul o‘tkazishni so‘rashyaptimi yoki odam shunchaki o‘z xarajatlarini aytyaptimi?",
    ask: "Shaxsan ko‘rishmasdan oldin pul o‘tkazmang, hatto odam tanish tuyulsa va shoshirsa ham.\n\nPauza qiling, shaxsini videoqo‘ng‘iroq yoki avvaldan bor raqami orqali tekshiring va shubha bo‘lsa yaqin inson bilan maslahatlashing. Yozishmani saqlab qo‘ying.",
    expenses:
      "Sizdan pul o‘tkazishni so‘ramayotgan bo‘lishsa va shunchaki reja yoki xarajatlarni muhokama qilayotgan bo‘lsangiz, tanishingizni firibgar deyishga asos yo‘q.\n\nO‘z kelishuvlaringizga tayaning. Agar keyinchalik shoshilinch pul o‘tkazish, kod yoki havola so‘ralsa, tekshirish uchun shu yerga yuboring.",
  },
  en: {
    ambiguous:
      "Are they asking you to send money before meeting, or just talking about their own expenses?",
    ask: "Do not transfer money before meeting in person, even if the person feels familiar and urges you to hurry.\n\nPause first, verify their identity on a video call or a number you already had, and double-check with someone you trust. Keep the chat history.",
    expenses:
      "If nobody is asking you to send money and you are simply discussing expenses or plans, there is no reason to treat your contact as a scammer.\n\nRely on your real arrangements. If urgent requests for a transfer, code, or link appear later, send them here to check.",
  },
};

const backLabel: Record<Lang, string> = {
  ru: "← Изменить ответ",
  uz: "← Javobni o‘zgartirish",
  en: "← Change answer",
};

export function meetingMoneyCard(
  lang: Lang,
  stage: "ambiguous" | "ask" | "expenses",
): { text: string; keyboard: InlineKeyboard } {
  const [ask, expenses, sent] = labels[lang];
  return {
    text: messages[lang][stage],
    keyboard:
      stage === "ambiguous"
        ? [
            [{ text: ask, callback_data: "mm:ask" }],
            [{ text: expenses, callback_data: "mm:expenses" }],
            [{ text: sent, callback_data: "mm:sent" }],
          ]
        : [[{ text: backLabel[lang], callback_data: "mm:back" }], newCheckRow(lang)],
  };
}

import type { Lang } from "../i18n";

// A job deposit and an investigator demanding bail share two Uzbek words.
// Require the actor, the bail, and a coercive / personal payment demand.
export function isInvestigatorBailDemand(text: string): boolean {
  const actor = /следовател|tergovchi|\binvestigator\b|\bdetective\b/iu;
  const bail = /залог|(?<!\p{L})garov(?:ni|ga|ning)?(?!\p{L})|\bbail\b/iu;
  const pressure =
    /грозят|угрожа|запуг|требу(?:ет|ют)|если\s+не\s+(?:заплачу|переведу)|tahdid|qo['’]?rqit|(?:to['’]?la|o['’]?tkaz)masam|(?:to['’]?la|o['’]?tkaz)masangiz|(?:so['’]?ra|talab\s+qil)(?:yap|sh|di|moqda)|\bthreaten(?:ed|s|ing)?\b|\b(?:demand(?:ed|s|ing)?|unless i pay|told me to pay)\b/iu;
  if (!actor.test(text) || !bail.test(text)) return false;
  // A third-person news example is not a live demand addressed to this reader.
  // Remove only the reported sentence/negated verb; a later real demand survives.
  const evidence = text
    .split(/[.!?;\n]+/u)
    .filter(
      (s) =>
        !/^\s*(?:в новостях|в статье|читаю (?:новость|статью)|in (?:the news|an article)|a news report|xabarda yozilishicha|yangiliklarda)/iu.test(
          s,
        ),
    )
    .join(" ")
    .replace(
      /(?:не\s+(?:требу\p{L}*|угрожа\p{L}*|гроз\p{L}*)|\b(?:never|not|didn['’]?t|doesn['’]?t)\s+(?:demand|threaten)\w*)/giu,
      " ",
    );
  return actor.test(evidence) && bail.test(evidence) && pressure.test(evidence);
}

export const BAIL_PAID = "bail:paid";
export const BAIL_COPY = {
  ru: {
    text: "Не переводите залог. Человек представляется следователем и требует деньги под угрозой — это высокий риск обмана.\n\nСохраните переписку. Если хотите проверить обращение, сами найдите номер ведомства на его официальном сайте. Не используйте номер из сообщения.",
    paid: "Я уже перевёл",
  },
  uz: {
    text: "Garov pulini o‘tkazmang. Kimdir o‘zini tergovchi deb tanishtirib, sizni qo‘rqitib pul so‘rayapti. Bu firibgarlik belgisi.\n\nYozishmani saqlang. Xabarni tekshirish uchun idoraning rasmiy saytidan telefon raqamini o‘zingiz toping. Xabardagi raqamga qo‘ng‘iroq qilmang.",
    paid: "Pulni o‘tkazdim",
  },
  cyrl: {
    text: "Гаров пулини ўтказманг. Кимдир ўзини терговчи деб таништириб, сизни қўрқитиб пул сўраяпти. Бу фирибгарлик белгиси.\n\nЁзишмани сақланг. Хабарни текшириш учун идоранинг расмий сайтидан телефон рақамини ўзингиз топинг. Хабардаги рақамга қўнғироқ қилманг.",
    paid: "Пулни ўтказдим",
  },
  en: {
    text: "Do not pay the bail they are asking for. Someone is claiming to be an investigator and using a threat to demand money. That is a strong sign of a scam.\n\nKeep the messages. To check the claim, look up the agency’s phone number on its official website yourself. Don’t use the number in the message.",
    paid: "I already sent the money",
  },
} as const;

export function bailCopy(lang: Lang, cyrl?: boolean) {
  return BAIL_COPY[lang === "uz" && cyrl ? "cyrl" : lang];
}

// Display-only conversion of the existing, trusted Uzbek SOS copy; never apply
// to input, identifiers, URLs or callback data. No second emergency route.
const uzLetters: Record<string, string> = {
  a: "а",
  b: "б",
  d: "д",
  e: "е",
  f: "ф",
  g: "г",
  h: "ҳ",
  i: "и",
  j: "ж",
  k: "к",
  l: "л",
  m: "м",
  n: "н",
  o: "о",
  p: "п",
  q: "қ",
  r: "р",
  s: "с",
  t: "т",
  u: "у",
  v: "в",
  x: "х",
  y: "й",
  z: "з",
  "o'": "ў",
  "g'": "ғ",
  sh: "ш",
  ch: "ч",
  yo: "ё",
  yu: "ю",
  ya: "я",
  ye: "е",
  "'": "ъ",
};
export function uzSosCopyInCyrillic(text: string): string {
  return text.replace(/[a-z]+(?:[‘’'][a-z]+)*/giu, (word) => {
    if (/^[A-Z]{2,}$/.test(word)) return word;
    return word
      .replace(/[‘’]/gu, "'")
      .replace(/o'|g'|ch|sh|yo|yu|ya|ye|[a-z']/giu, (c, offset: number) => {
        const v = c.toLowerCase(),
          out = v === "e" && offset === 0 ? "э" : (uzLetters[v] ?? c);
        return c !== v ? out.toUpperCase() : out;
      });
  });
}

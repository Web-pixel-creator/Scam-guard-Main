import { transliterateUzCyrillicToLatin } from "@/lib/risk/uz-cyrillic-translit";

type Request = "trusted_person" | "contacts" | "script" | "more";

// A saved SOS is not evidence that new text is about that SOS. Each pattern
// describes a *whole* request, not a word inside somebody else's story.
// Keep exact button labels and the two-hour/context guards in emergency.ts.
const requests: ReadonlyArray<readonly [Request, readonly RegExp[]]> = [
  [
    "trusted_person",
    [
      /^(?:(?:можно |можна )?(?:позвать|позови|позовите|позвонить|набрать) (?:близкого(?: человека)?|родных|маму|маме|папу|папе|сыну|дочери)|(?:можно |можна )?связаться с (?:близким(?: человеком)?|родными)|что (?:мне )?сказать близкому)$/u,
      /^(?:я (?:сейчас )?(?:один|одна|нервничаю|волнуюсь|боюсь)|мне (?:очень )?страшно|я пожилой человек и мне страшно)$/u,
      /^(?:i(?: am|'m) (?:all |really |so )?(?:alone(?: (?:right )?now)?|scared|afraid|nervous|panicking)|(?:can|should|could) i (?:call|contact|tell) (?:my (?:family|mum|mom|dad|parents)|someone i trust))$/u,
      /^(?:(?:men )?(?:hozir )?(?:yolg'izman|qo'rqyapman|qo'rqayapman|xavotirdaman)|yaqin(?:imga| odamga) qo'ng'iroq qilsam bo'ladimi|yaqin(?:im| odamim) bilan (?:bog'lansam|maslahatlashsam) bo'ladimi)$/u,
    ],
  ],
  [
    "contacts",
    [
      /^(?:(?:куда|кому) (?:мне )?(?:звонить|позвонить|обратиться)(?: (?:в банк|в полицию))?|можно (?:позвонить )?в полицию|(?:дай(?:те)?(?: мне)?|покажи(?:те)?(?: мне)?|где (?:мне )?(?:взять|найти)) (?:официальный )?(?:номер|телефон|горячую линию)(?: банка| полиции| поддержки)?|как (?:позвонить в банк|связаться с банком))$/u,
      /^(?:(?:who|where) (?:do|can|should) i (?:call|contact)|how (?:do|can|should) i (?:call|contact) (?:the |my )?bank|(?:give me|where (?:do|can) i find) the (?:official )?bank(?:'s)? (?:number|phone number))$/u,
      /^(?:(?:kimga|qay?erga) (?:qo'ng'iroq qil(?:ay|ishim kerak|sam bo'ladi)|murojaat qilay)|bank(?:ning)? (?:rasmiy )?raqamini (?:bering|qay?erdan (?:olsam bo'ladi|topsam bo'ladi|topaman)))$/u,
    ],
  ],
  [
    "script",
    [
      /^(?:(?:что|как) (?:мне )?(?:(?:им|ему|ей|банку) )?(?:сказать|ответить|говорить|объяснить)(?: (?:им|ему|ей|банку|в банке|по телефону))?|(?:дай(?:те)?|подскажи(?:те)?) (?:готовую фразу|фразу для банка|текст ответа))$/u,
      /^(?:what (?:to say|(?:do|can|should) i (?:say|tell))(?: (?:to )?(?:them|him|her|(?:my|the) bank))?|how (?:do|should) i reply)$/u,
      /^(?:(?:men )?(?:(?:bankka|ularga|unga) )?nima (?:deyay|deyishim kerak|deyman|aytay|aytaman|aytishim kerak)(?: bankka)?|qanday javob beray)$/u,
    ],
  ],
  [
    "more",
    [
      /^(?:что (?:мне )?(?:делать(?: (?:сейчас|дальше))?|дальше|еще(?: (?:делать|посоветуешь|посоветуете))?)|как (?:мне )?быть|(?:какой )?следующий шаг|помоги(?:те)? дальше)$/u,
      /^(?:what (?:next|else|now|(?:should|do|can) i do(?: (?:next|now))?)|(?:any )?next steps?|more advice)$/u,
      /^(?:(?:endi|yana|keyin|hozir) nima(?: qil(?:ay|ishim kerak|aman|sam bo'ladi))?|nima qil(?:ay|ishim kerak))$/u,
    ],
  ],
];

function normalizeRequest(text: string): string {
  return text
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[‘’ʻʼ`]/gu, "'")
    .replace(/ё/gu, "е")
    .replace(/[!?.,…]+$/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function stripPoliteness(text: string): string {
  return text
    .replace(
      /^(?:а |тогда |пожалуйста[, ]+|подскажите[, ]+|then |please[, ]+|unda |iltimos[, ]+)/u,
      "",
    )
    .replace(/(?:,? (?:пожалуйста|please|iltimos))$/u, "")
    .trim();
}

function requestAction(text: string): Request | undefined {
  return requests.find(([, patterns]) => patterns.some((re) => re.test(text)))?.[0];
}

export function explicitSosRequest(text: string): Request | null {
  const variants = new Set([
    normalizeRequest(text),
    normalizeRequest(transliterateUzCyrillicToLatin(text)),
  ]);
  for (const variant of variants) {
    const request = stripPoliteness(variant);
    const match = requestAction(request);
    if (match) return match;
    // "Я сейчас один, мне страшно" / "I'm alone and scared" are one request.
    // Do not use the last clause alone: "Мне пришёл счёт, что делать дальше?"
    // must still be assessed as a new message.
    const parts = request.split(/(?:\s*[,;.!?]+\s*| (?:и|and|va) )/u);
    if (
      parts.length === 2 &&
      requestAction(parts[0]!) === "trusted_person" &&
      (requestAction(parts[1]!) === "trusted_person" ||
        /^(?:scared|afraid|nervous)$/u.test(parts[1]!))
    )
      return "trusted_person";
  }
  return null;
}

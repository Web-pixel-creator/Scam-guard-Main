import {
  uzbekLatinMatchingVariant,
  transliterateUzCyrillicToLatin,
} from "@/lib/risk/uz-cyrillic-translit";
import { nonIncidentStage } from "./file-call-stage";

export type BankAction = 1 | 3 | 4; // code, transfer, card details
export type IncidentAction = BankAction | 2 | 6; // installed APK / live call
type BankingFacts = { done: IncidentAction[]; denied: IncidentAction[] };
/** Only explicit denials replace remembered actions. Don't drop other independent exposures. */
export function reconcileActions(
  previous: IncidentAction[],
  facts: BankingFacts,
): IncidentAction[] {
  return [...new Set([...previous.filter((id) => !facts.denied.includes(id)), ...facts.done])];
}
type Form = [BankAction, string, string];
// Match the WHOLE statement. A subject, quotation, question, recipient or
// qualifier not covered here stays with the existing context-aware handlers.
const ru: Form[] = [
  [
    1,
    "(?:(?:банковский |смс[- ]|sms[- ])?код(?: из (?:смс|sms))?(?: от банка)?|(?:четыре|4|шесть|6) цифр[аы]? из (?:смс|sms)(?: от банка)?)",
    "(?:назвал|называл|продиктовал|сообщил|передал|сказал|отправил)[аи]?",
  ],
  [
    3,
    "(?:деньги|денег|перевод)",
    "(?:перев[её]л|переводил|перекинул|отправил|отправлял|скинул|сделал)[аи]?",
  ],
  [
    4,
    "(?:(?:данные|номер) (?:своей )?карты(?: и (?:срок действия|cvv|cvc))?|карту)",
    "(?:вв[её]л|вводил|вбил|сообщил|передал)[аи]?",
  ],
];
const uz: Form[] = [
  [
    1,
    "(?:(?:sms|smsdan|bank|bankdan kelgan) )?(?:sms )?kod(?:ni|ini)?",
    "(?:aytdim|aytib qo'ydim|yubordim|berdim|aytmadim|yubormadim|bermadim)",
  ],
  [
    3,
    "pul(?:ni)?(?: ham)?",
    "(?:o'tkazdim|o'tkazib qo'ydim|yubordim|yuborib qo'ydim|tashlab qo'ydim|o'tkazmadim|yubormadim)",
  ],
  [
    4,
    "karta (?:raqami(?:m)?|ma'lumotlari(?:m)?)(?:ni)?(?: va (?:cvv|cvc)(?: kodini)?)?",
    "(?:kiritdim|kiritib (?:yubordim|qo'ydim)|berdim|kiritmadim|bermadim)",
  ],
];
const en: Form[] = [
  [
    1,
    "(?:the |a |my )?(?:sms |bank |verification )?(?:sms )?code",
    "(?:shared?|sent|send|gave|give|read(?: (?:them|him|her))?)",
  ],
  [3, "(?:the |any )?money", "(?:transferred|transfer|sent|send|paid|pay|wired|wire)"],
  [
    4,
    "(?:my |the )?card (?:number|details)(?: and (?:expiry(?: date)?|cvv|cvc))?",
    "(?:entered|enter|typed|type|shared?|gave|give)",
  ],
];
const entries = [
  ...ru.map(
    ([id, obj, verb]) =>
      [
        id,
        new RegExp(
          "^(?:(?:я|мы) )?(?:(?:уже )?(?:не )?" +
            verb +
            "(?: им| ему| ей)? " +
            obj +
            "|" +
            obj +
            " (?:я )?(?:уже )?(?:им |ему |ей )?(?:никому не |не )?" +
            verb +
            ")" +
            (id === 4
              ? "(?: на (?:их |этом |том )?сайте(?:,? который (?:они |покупатель )?прислал[иа]?)?| в (?:их |этой )?форме| по ссылке)?"
              : "") +
            "$",
          "u",
        ),
      ] as const,
  ),
  ...uz.map(([id, obj, verb]) => {
    const site = "(?:(?:ularning |shu |o'sha )?sayt(?:da|ida)|shaklda|havolada)";
    return [
      id,
      new RegExp(
        "^(?:men )?" +
          (id === 4 ? "(?:" + site + " )?" : "") +
          obj +
          " (?:allaqachon |ularga |unga )?" +
          verb +
          (id === 4 ? "(?: " + site + ")?" : "") +
          "$",
        "u",
      ),
    ] as const;
  }),
  ...en.map(
    ([id, obj, verb]) =>
      [
        id,
        new RegExp(
          "^(?:i |we )?(?:already |just |did not |didn't |never )?" +
            verb +
            " " +
            obj +
            (id === 1
              ? "(?: over the phone)?"
              : id === 3
                ? "(?: to (?:the |their )?(?:account|card)(?: they gave me)?)?"
                : "(?: on (?:their|the|that|this) (?:site|website|page|link)(?: (?:they|the buyer) sent)?)?") +
            "$",
          "u",
        ),
      ] as const,
  ),
];
const bareEnglish = en.map(([, obj, verb]) => new RegExp("^" + verb + " " + obj + "$", "u"));
const appForms = [
  /^(?:я )?(?:уже )?(?:не )?(?:установил[аи]?|ставил[аи]?|поставил[аи]?) (?:файл |их |это )?(?:apk|апк|приложение)(?: по ссылке)?$/u,
  /^(?:(?:их |это )?(?:apk|апк|приложение)) (?:я )?(?:уже )?(?:не )?(?:установил[аи]?|ставил[аи]?|поставил[аи]?)$/u,
  /^(?:men )?(?:ularning |bu |o'sha )?(?:apk(?:ni| faylini)?|ilovani) o'rnat(?:dim|ib qo'ydim|madim)$/u,
  /^i (?:installed|did not install|didn't install|never installed) (?:an? |the |their |that |this )?(?:apk(?: file)?|app)$/u,
  /^(?:я )?(?:(?:приложение|apk|апк) (?:я )?не (?:ставил[аи]?|устанавливал[аи]?|установил[аи]?)|не (?:ставил[аи]?|устанавливал[аи]?|установил[аи]?) (?:их |это )?(?:приложение|apk|апк))$/u,
];
/** For a recognized download/open stage, distinguish an explicit "didn't install" from just receiving a file. */
export function deniesInstallationInStage(text: string): boolean {
  const n = text.toLowerCase().replace(/[‘’ʻʼ]/gu, "'");
  return (
    /не (?:устанавлив|установил|ставил)|(?:did not|didn't) install|(?:have not|haven't) installed/u.test(
      n,
    ) || /o'rnatmadim/u.test(transliterateUzCyrillicToLatin(n))
  );
}
export function firstIncident(facts: { done: IncidentAction[] }) {
  // A call to the bank after a suspected installation must use another device.
  return ([2, 3, 1, 4, 6] as const).find((id) => facts.done.includes(id)) ?? null;
}
export function isIncidentAction(id: unknown): id is IncidentAction {
  return id === 1 || id === 2 || id === 3 || id === 4 || id === 6;
}
export function readBankingFacts(input: string) {
  if (input.length > 420 || /[“”«»":]/u.test(input)) return null;
  const original = input
    .toLowerCase()
    .trim()
    .replace(
      /(?:[.!;,]\s*|\s+)(?:что (?:мне )?делать(?: теперь)?|помогите|what (?:should|do) i do(?: now)?|(?:please )?help(?: me)?|(?:endi )?nima qilay|yordam bering|(?:энди )?нима қилай|ёрдам беринг)\s*\?*$/u,
      "",
    )
    .replace(/[.!]+$/u, "")
    .replace(/[‘’ʻʼ]/gu, "'")
    .replace(/[-‐‑](?=код|kod|code)/gu, " ");
  const text = (uzbekLatinMatchingVariant(original) ?? original).replace(/\s+/gu, " ");
  if (text.includes("?")) return null; // Never interpret a question about an action as a disclosure.
  const clauses = text.split(
    /\s*[,;.!]?\s+(?:но|однако|а|и|but|and|lekin|ammo|va|лекин|аммо|ва)\s+(?!cvv|cvc|срок|expiry)|[,;.!]+\s*(?!котор)/u,
  );
  if (
    clauses.length > 1 &&
    /^(?:нет|no|yo'q)$/u.test(clauses[0]) &&
    /(?:^| )(?:не|never|didn't|did not) |madim$/u.test(clauses[1])
  )
    clauses.shift();
  const done: IncidentAction[] = [],
    denied: IncidentAction[] = [];
  for (const part of clauses) {
    const clause =
      clauses.length > 1
        ? part.replace(/^(?:(я |i |men |мен )?(?:только|only|faqat|фақат) )/u, "$1")
        : part;
    // Only combine explicit actions inside a strictly recognised multi-clause
    // statement. An unrelated subject or quote invalidates the whole match.
    const uz = transliterateUzCyrillicToLatin(clause);
    const apk = appForms.some((re) => re.test(clause) || re.test(uz));
    if (clauses.length > 1 || apk) {
      const stage = nonIncidentStage(clause);
      const call =
        /^(?:мне сейчас звонят(?: из банка)?|they are calling me now|hozir menga qo'ng'iroq qilishyapti)$/u.test(
          clause,
        ) || /^hozir menga qo'ng'iroq qilishyapti$/u.test(uz);
      if (apk || call || stage === "ended" || stage === "download") {
        if (stage === "download" && !deniesInstallationInStage(clause)) continue;
        const id = apk || stage === "download" ? 2 : 6;
        const bucket =
          stage === "ended" ||
          stage === "download" ||
          /(?:^| )(?:не|didn't|did not|never) |madim$/u.test(clause) ||
          /madim$/u.test(uz)
            ? denied
            : done;
        if (!bucket.includes(id)) bucket.push(id);
        continue;
      }
    }
    const entry = entries.find(([, re]) => re.test(clause) || (uz !== clause && re.test(uz)));
    if (!entry) return null;
    // Imperfective negatives are ordinary; the positive "раньше переводил"
    // and bare English infinitives are not proof of a completed action.
    const negative =
      /(?:^| )(?:не|never|didn't|did not) |madim$/u.test(clause) || /madim$/u.test(uz);
    if (
      !negative &&
      /(?:^| )(?:share|give|transfer|pay|enter|type|wire|send|называл[аи]?|вводил[аи]?|переводил[аи]?|отправлял[аи]?)(?: |$)/u.test(
        clause,
      )
    )
      return null;
    if (!negative && bareEnglish.some((re) => re.test(clause)) && !/^(?:i|we) /u.test(clauses[0]))
      return null;
    const bucket = negative ? denied : done;
    if (!bucket.includes(entry[0])) bucket.push(entry[0]);
  }
  return { done, denied };
}

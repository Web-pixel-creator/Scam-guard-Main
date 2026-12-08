import type { Lang } from "@/lib/i18n";
import { transliterateUzCyrillicToLatin } from "@/lib/risk/uz-cyrillic-translit";
import { bt } from "./bot-i18n";
import type { InlineKeyboard } from "./api.server";

/** These short answers do not establish installation, payment or disclosure.
 * Never consume a quote, a question or an additional unparsed clause. */
export function nonIncidentStage(text: string) {
  if (text.length > 160) return null;
  const s = text
    .trim()
    .toLowerCase()
    .replace(/(?<!\p{L})апк(?!\p{L})/gu, "apk")
    .replace(/[‘’ʻʼ]/gu, "'")
    .replace(/[.!]+$/u, "")
    .replace(/\s+/gu, " ");
  const uz = transliterateUzCyrillicToLatin(s);
  // A file alone might be a photo or PDF. Only handle generic files here if
  // the person explicitly mentions installation or the installer window.
  if (
    /^(?:я )?(?:уже |только )?скачал[аи]?(?: (?:apk[- ]файл|файл apk|файл|приложение|apk|его))?(?: из чата)?[, ]+(?:но )?(?:ещ[её] )?не (?:установил[аи]?|устанавливал[аи]?|ставил[аи]?)(?: его| приложение)?$/u.test(
      s,
    ) ||
    /^(?:я )?открыл[аи]? (?:установщик|окно установки)[, ]+(?:но |и )?(?:сразу )?закрыл[аи]? (?:окно|его)$/u.test(
      s,
    ) ||
    /^i downloaded (?:the |a )?file(?: from (?:the |a )?chat)?[, ]+(?:but |and )?(?:i )?(?:haven't|have not|didn't|did not) install(?:ed)? (?:it|the app)(?: yet)?$/u.test(
      s,
    ) ||
    /^i opened the installer[, ]+(?:but |and )?(?:i )?closed (?:it|the window)$/u.test(s) ||
    /^(?:men )?(?:chatdan )?faylni (?:chatdan )?yuklab oldim[, ]+(?:lekin )?(?:hali )?o'rnatmadim$/u.test(
      uz,
    ) ||
    /^(?:men )?(?:o'rnatish oynasini|o'rnatgichni) ochdim[, ]+(?:lekin |va )?(?:oynani )?yopdim$/u.test(
      uz,
    )
  )
    return "download" as const;
  if (
    /^(?:я )?открыл[аи]? (?:файл(?: apk)?|apk(?: файл)?)(?:,? который (?:мне )?прислали)?[, ]+(?:и )?(?:(?:появилось|открылось) окно установки|телефон предложил установить (?:приложение|файл|его))$/u.test(
      s,
    ) ||
    /^i (?:just )?opened (?:the |an? )?(?:apk )?file(?: they sent)?[, ]+(?:and )?(?:(?:the |an? )?(?:installer|install(?:ation)? (?:window|prompt)) (?:popped up|opened|appeared)|(?:my )?phone (?:asked|offered|prompted) to install (?:an? |the )?app)$/u.test(
      s,
    ) ||
    /^(?:men )?(?:yuborilgan )?(?:apk )?fayl(?:i)?ni ochdim[, ]+(?:va )?(?:o'rnatish oynasi (?:chiqdi|ochildi)|telefon (?:ilovani )?o'rnatishni (?:taklif qildi|so'radi))$/u.test(
      uz,
    )
  )
    return "opened" as const;
  if (
    /^(?:я )?открыл[аи]? (?:файл )?apk[, ]+(?:но )?не (?:установил[аи]?|устанавливал[аи]?|ставил[аи]?)(?: приложение| его)?$/u.test(
      s,
    ) ||
    /^i opened (?:the |an? )?apk(?: file)?[, ]+(?:but )?(?:i )?(?:did not|didn't) install (?:it|the app)$/u.test(
      s,
    ) ||
    /^(?:men )?apk(?: faylini|ni)? ochdim[, ]+(?:lekin )?(?:ilovani )?o'rnatmadim$/u.test(uz)
  )
    return "download" as const;
  if (
    /^(?:я )?(?:только )?открыл[аи]? (?:файл |установщик )?apk$/u.test(s) ||
    /^(?:men )?apk(?: faylini|ni)? ochdim$/u.test(uz) ||
    /^i (?:just )?opened (?:the |an? )?apk(?: file)?$/u.test(s)
  )
    return "opened" as const;
  if (
    /^(?:(?:мне )?(?:прислали|скинули)|(?:я )?(?:только )?скачал[аи]?) (?:файл )?apk(?:,? (?:но )?не (?:открывал[аи]?|устанавливал[аи]?|ставил[аи]?))?$/u.test(
      s,
    ) ||
    /^(?:men )?apk(?: faylini|ni)? yuklab oldim(?:,? (?:lekin )?o'rnatmadim)?$/u.test(uz) ||
    /^(?:i (?:only |just )?downloaded|they sent me) (?:the |an? )?apk(?: file)?(?:,? but (?:i )?(?:did not|didn't) install it)?$/u.test(
      s,
    )
  )
    return "download" as const;
  if (
    /^(?:я )?положил[аи]? трубку(?:,? (?:и )?ничего не (?:назвал[аи]?|сказал[аи]?|сообщил[аи]?))?$/u.test(
      s,
    ) ||
    /^(?:men )?(?:go'shakni qo'ydim|qo'ng'iroqni tugatdim)(?:,? hech narsa aytmadim)?$/u.test(uz) ||
    /^i hung up(?: (?:and |without )?(?:said nothing|didn't share anything|sharing anything))?$/u.test(
      s,
    )
  )
    return "ended" as const;
  return null;
}
export function stageCard(stage: NonNullable<ReturnType<typeof nonIncidentStage>>, lang: Lang) {
  const copy = {
    ru: {
      opened: "Приложение установилось?",
      download:
        "Если приложение не устанавливали, удалите файл из загрузок. Открывать его для проверки не нужно.",
      ended:
        "Хорошо, звонок завершён. Если хотите проверить, звонили ли из банка, наберите номер с оборота карты. Если уже назвали код или отправили деньги, откройте срочную помощь.",
      installed: "Да, установил",
      closed: "Нет, не установил",
    },
    uz: {
      opened: "Ilova o‘rnatildimi?",
      download:
        "Ilovani o‘rnatmagan bo‘lsangiz, faylni yuklamalardan o‘chiring. Tekshirish uchun uni ochish shart emas.",
      ended:
        "Qo‘ng‘iroq tugadi. Bankdan qo‘ng‘iroq qilishganini tekshirish uchun kartangiz orqasidagi raqamni tering. Kod aytgan yoki pul o‘tkazgan bo‘lsangiz, shoshilinch yordamni oching.",
      installed: "Ha, o‘rnatdim",
      closed: "Yo‘q, o‘rnatmadim",
    },
    en: {
      opened: "Did the app install?",
      download:
        "If you didn’t install the app, delete the file from Downloads. You don’t need to open it to check.",
      ended:
        "The call has ended. To check whether it was your bank, call the number on your card. If you shared a code or sent money, open urgent help.",
      installed: "Yes, I installed it",
      closed: "No, I didn’t install it",
    },
  }[lang];
  const keyboard: InlineKeyboard =
    stage === "opened"
      ? [
          [{ text: copy.closed, callback_data: "file:closed" }],
          [{ text: copy.installed, callback_data: "file:installed", style: "danger" }],
        ]
      : [[{ text: bt("btn_emergency", lang), callback_data: "emergency", style: "danger" }]];
  return { text: copy[stage], keyboard };
}

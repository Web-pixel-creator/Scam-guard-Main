import type { Lang } from "@/lib/i18n";
import { transliterateUzCyrillicToLatin } from "@/lib/risk/uz-cyrillic-translit";
import type { RunCheckResult } from "@/lib/risk/check-core";

export type NeutralLinkKind = "neutral_url" | "youtube_url";
type LinkPresentation = RunCheckResult & { videoAddress?: true | "short" };

/** Inspect the original address before its path is masked. A channel or redirect is not a video. */
export function withVideoAddress(result: RunCheckResult, address: string): LinkPresentation {
  if (result.type !== "url" || result.level !== "unknown") return result;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//iu.test(address) ? address : "https://" + address);
  } catch {
    return result;
  }
  if (
    url.username ||
    url.password ||
    url.port ||
    !/^(?:(?:(?:www|m)\.)?youtube\.com|youtu\.be)$/iu.test(url.hostname)
  )
    return result;
  if (url.hostname === "youtu.be")
    return /^\/[\w-]+\/?$/u.test(url.pathname) ? { ...result, videoAddress: "short" } : result;
  const videoPath =
    url.pathname === "/watch"
      ? /^[\w-]+$/u.test(url.searchParams.get("v") ?? "")
      : /^\/(?:shorts|live)\/[\w-]+\/?$/u.test(url.pathname);
  return videoPath ? { ...result, videoAddress: true } : result;
}

/** Only the category survives in a reply snapshot, never the address or video ID. */
export function neutralLinkKind(result: LinkPresentation): NeutralLinkKind | null {
  if (
    result.type !== "url" ||
    result.level !== "unknown" ||
    result.verifiedContact ||
    result.knownReports ||
    result.reasons.length ||
    result.brandEvidence.length ||
    result.explanation
  )
    return null;
  return (result.videoAddress === true &&
    /^(?:(?:www|m)\.)?youtube\.com\/…$/iu.test(result.display)) ||
    (result.videoAddress === "short" && /^youtu\.be\/…$/iu.test(result.display))
    ? "youtube_url"
    : "neutral_url";
}

const copy = {
  ru: {
    video:
      "Это адрес YouTube (youtube.com или youtu.be). Само видео я не проверял. Вам просто прислали его посмотреть или попросили что-то сделать?",
    link: "Я проверил адрес ссылки, но не открывал страницу. Что вам написали вместе со ссылкой?",
    whyVideo:
      "По адресу не видно, кто прислал ссылку и что в самом видео. Я не проверял ни отправителя, ни ролик.",
    whyLink:
      "По адресу не видно, кто прислал ссылку и что на странице. Я не открывал её, поэтому не могу сказать, что там безопасно.",
    simple:
      "Если вас попросят ввести код или пароль либо что-то оплатить, не делайте этого. Открывать ссылку ради проверки не нужно.",
    doneVideo: "В том, что вы описали, я не вижу признаков обмана. Само видео я не проверял.",
    doneLink:
      "В том, что вы описали, я не вижу признаков обмана. Что на самой странице, я не проверял.",
  },
  uz: {
    video:
      "Bu YouTube manzili (youtube.com yoki youtu.be). Videoning o‘zini tekshirmadim. Sizga uni shunchaki ko‘rish uchun yuborishdimi yoki biror narsa qilishni so‘rashdimi?",
    link: "Havola manzilini tekshirdim, lekin sahifani ochmadim. Havola bilan birga sizga nima yozishdi?",
    whyVideo:
      "Manzilga qarab havolani kim yuborganini ham, videoda nima borligini ham bilib bo‘lmaydi. YouTube manzili buning uchun yetarli emas.",
    whyLink:
      "Manzilga qarab havolani kim yuborganini yoki sahifada nima borligini bilib bo‘lmaydi. Sahifani ochmadim, shuning uchun uni xavfsiz deb ayta olmayman.",
    simple:
      "Agar sizdan kod yoki parol kiritishni, pul to‘lashni so‘rashsa, buni qilmang. Tekshirish uchun havolani ochishingiz shart emas.",
    doneVideo: "Aytganlaringizda aldov belgisi ko‘rinmayapti. Videoning o‘zini tekshirmadim.",
    doneLink: "Aytganlaringizda aldov belgisi ko‘rinmayapti. Sahifaning o‘zini tekshirmadim.",
  },
  en: {
    video:
      "This is a YouTube address (youtube.com or youtu.be). I haven’t checked the video itself. Did they just send it for you to watch, or did they ask you to do something?",
    link: "I checked the address, but I didn’t open the page. What did they say when they sent you the link?",
    whyVideo:
      "The address doesn’t tell me who sent the link or what’s in the video. Seeing a YouTube address doesn’t tell me either of those things.",
    whyLink:
      "The address doesn’t tell me who sent the link or what’s on the page. I didn’t open it, so I can’t say that it’s safe.",
    simple:
      "If anyone asks for a code, a password or a payment, don’t give them one. You don’t need to open the link to have it checked.",
    doneVideo: "Nothing you’ve described sounds like a scam. I haven’t checked the video itself.",
    doneLink: "Nothing you’ve described sounds like a scam. I haven’t checked the page itself.",
  },
} satisfies Record<Lang, Record<string, string>>;

export function neutralLinkReply(
  kind: NeutralLinkKind,
  lang: Lang,
  part: "card" | "why" | "simple" | "done",
): string {
  const c = copy[lang];
  if (part === "card") return kind === "youtube_url" ? c.video : c.link;
  if (part === "why") return kind === "youtube_url" ? c.whyVideo : c.whyLink;
  if (part === "done") return kind === "youtube_url" ? c.doneVideo : c.doneLink;
  return c.simple;
}

// Match the entire clarification. A new request, link, or disclosure must go
// through the ordinary risk/incident handlers even when it starts with "just a video".
const JUST_SHARED = [
  /^(?:(?:он |она |внук |внучка )?(?:просто )?(?:прислал[аи]?|отправил[аи]?) (?:видео|ролик|посмотреть|ссылку)(?: посмотреть)?|просто (?:видео|ролик|посмотреть|ссылка))(?: (?:он |она )?ничего (?:больше )?не просил[аи]?)?$|^ничего (?:больше )?не просил[аи]?$/u,
  /^(?:(?:shunchaki|faqat|oddiy) (?:video|havola|ko'rish uchun)(?: (?:ko'rish uchun )?(?:yubordi|yuborishdi|yuborilgan))?)(?: hech (?:narsa|nima) so'ramadi)?$|^hech (?:narsa|nima) so'ramadi$/u,
  /^(?:(?:(?:he|she|they) )?(?:just |only )?sent (?:me )?(?:it|a video|the video|a link) (?:for me )?to (?:watch|look at)|just (?:a video|a link|to watch))(?: (?:he|she|they) (?:didn't|did not) ask (?:me )?for anything(?: else)?)?$|^(?:he|she|they) (?:didn't|did not) ask (?:me )?for anything(?: else)?$/u,
];

export function isJustShared(text: string): boolean {
  if (text.length > 140) return false;
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[’‘ʻʼ`]/gu, "'")
    .replace(/[.,!]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return (
    /^(?:да просто посмотреть|нет ничего не просил[аи]?|посмотреть|ничего|just to watch|nothing else|faqat ko'rish uchun)$/u.test(
      normalized,
    ) ||
    JUST_SHARED.some((pattern) => pattern.test(normalized)) ||
    JUST_SHARED[1].test(transliterateUzCyrillicToLatin(normalized))
  );
}

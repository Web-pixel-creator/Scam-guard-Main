import { uzbekLatinMatchingVariant } from "@/lib/risk/uz-cyrillic-translit";

// The speaker must identify themselves as under 18, and report either
// blackmail against themselves or a coercive threat to distribute their material.
// Never carry an age, a quotation or a photo into the session.
const personalAge = [
  /^мне\s+(?:ещ[её]\s+)?(?:нет 18|меньше 18|1[0-7]|[1-9])(?:\s+(?:лет|год(?:а)?))?(?![\p{L}\d]|\s*(?:минут|час|дн|недел|месяц))/u,
  /^я несовершеннолетн\p{L}*/u,
  /^(?:men )?(?:(?:1[0-7]|[1-9]) yoshdaman|18 yosh(?:ga to'lmaganman|dan kichikman))\b/u,
  /^i(?: am|'m) (?:only )?(?:under 18|1[0-7]|[1-9]|thirteen|fourteen|fifteen|sixteen|seventeen)(?![\p{L}\d]|\s*(?:minutes?|hours?|days?|weeks?|months?))/u,
];
const mediaWords = [
  /мо(?:и|им[и]?|й|ю|[её]|их|я)\s+(?:(?:личн|интимн)\p{L}*\s+)?(?:фот|снимк|видео|переписк)/u,
  /(?:rasm|surat|foto|video|yozishma|xabar)(?:lar)?im/u,
  /\b(?:my\s+(?:(?:private|personal|intimate)\s+)?(?:photos?|pictures?|images?|videos?|messages?|chats?)|(?:photos?|pictures?|videos?) of me)\b/u,
];
const distributionWords = [
  /разошл|разосла|вылож|опублику|сли(?:ть|в)|соль[еёю]|распростран|показа|отправи/u,
  /tarqat|yubor|jo'nat|ulash|chiqar|joyla|ko'rsat/u,
  /\b(?:shar(?:e|ing)|post(?:ing)?|send(?:ing)?|publish(?:ing)?|leak(?:ing)?|upload(?:ing)?|spread(?:ing)?)\b/u,
];
const threatWords = [
  /угрожа|угроз|грози|шантаж|если.{0,38}не\s+(?:заплачу|скину деньги|переведу деньги|отправлю деньги)|иначе/u,
  /qo'rqit|tahdid|shantaj|(?:pul\s+)?(?:bermasam|to'lamasam|yubormasam)|aks holda/u,
  /threaten|blackmail|unless\s+i\b|if\s+i\s+(?:don't|do not|won't|refuse)\b|or else/u,
];
// Remove a negated threat verb, not the negation of a demand ("if I don't pay").
const deniedThreat =
  /(?:не\s+(?:угрожа|грозит|шантажир)\p{L}*|(?:\bno(?:body| one)\s+(?:(?:is|has)\s+)?|\b(?:not|never)\s+)(?:threaten|blackmail)\w*|qo'rqitma\w*|tahdid qilma\w*)/giu;

const explicitPersonalBlackmail =
  /(?:меня шантажиру(?:ет|ют)|шантажиру(?:ет|ют) меня|meni shantaj qil(?:yap|a[y]?ap|ishyap|moqda)|\bblackmailing me\b|\bi(?: am|'m) being blackmailed\b)/u;
const addressedQuote =
  /(?:мне (?:написали|пишут|сказали)|menga (?:yozishdi|yozdi|aytishdi)|(?:they|he|she) (?:texted|messaged|told) me)\s*[:,]?\s*[«“"]([^«»“”"]{1,400})[»”"]/gu;
const yourMedia =
  /(?:тво(?:и|ю|[её]) (?:фот|переписк|видео)|(?:rasm|surat|yozishma|video)(?:lar)?ing|\byour (?:private )?(?:photos?|pictures?|videos?|messages?))/u;
function isCoerciveDistribution(s: string) {
  const pressure = s.replace(deniedThreat, " ");
  return (
    distributionWords.some((re) => re.test(s)) &&
    (threatWords.some((re) => re.test(pressure)) ||
      /(?:плати|заплати|переведи деньги).{0,24}а то|\bpay\b.{0,18}\bor\b|pul ber.{0,20}bo'lmasa/u.test(
        pressure,
      ))
  );
}

export function isMinorMediaThreat(text: string): boolean {
  if (text.length > 2000) return false;
  const plain = text
    .trim()
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[‘’ʻʼ]/gu, "'")
    .replace(/[^\S\n]+/gu, " ");
  const s = uzbekLatinMatchingVariant(plain) ?? plain;
  const ownSpeech = s.replace(/«[^»]*(?:»|$)|“[^”]*(?:”|$)|"[^"]*(?:"|$)/gu, " ");
  const isMinor = ownSpeech
    .split(/[.,!?;\n]+/u)
    .some((part) => personalAge.some((age) => age.test(part.trim())));
  if (!isMinor) return false;
  if (explicitPersonalBlackmail.test(ownSpeech.replace(deniedThreat, " "))) return true;
  if (mediaWords.some((re) => re.test(ownSpeech)) && isCoerciveDistribution(s)) return true;
  return Array.from(s.matchAll(addressedQuote), (match) => match[1]!).some(
    (quote) => yourMedia.test(quote) && isCoerciveDistribution(quote),
  );
}

import type { Lang } from "../i18n";
import { transliterateUzCyrillicToLatin } from "../risk/uz-cyrillic-translit";

// Buyer-sent QR codes (even short "покупатель скинул QR-код") warrant immediate
// prevention guidance, while cafe menus, receipts and completed disclosures do not.
export function buyerPaymentQrAdvice(text: string, lang: Lang): string | undefined {
  if (text.length > 800 || !/(?:qr|куар|кьюар|қр)/iu.test(text)) return;
  const n = transliterateUzCyrillicToLatin(text.toLowerCase().replace(/[‘’ʻʼ]/gu, "'"));
  const s = text.toLowerCase() + " " + n;
  if (
    !/(?:qr|куар|кьюар)/iu.test(s) ||
    !/(?:покупател|\bbuyer\b|xaridor)/iu.test(s) ||
    !/(?:сканир|\bscan\b|skaner|покупатель\s+(?:мне\s+)?(?:прислал|присылает|отправил|скинул|сбросил)|\bbuyer\s+(?:has\s+)?sent\b|xaridor[^.!?]{0,90}\b(?:yubordi|tashladi)\b)/iu.test(
      s,
    ) ||
    /(?:(?<!\p{L})(?:чек\p{L}*|квитанц\p{L}*|меню|кафе|ресторан\p{L}*|пункт\p{L}*\s+выдач\p{L}*|chek\p{L}*|kvitans\p{L}*|menyu|kafe|restoran\p{L}*)(?!\p{L})|\b(?:receipt|menu|cafe|restaurant|pickup)\b)/iu.test(
      s,
    ) ||
    /(?:(?:^|[^\p{L}])(?:отсканировал[аи]?|вв[её]л(?:а|и)?|перев[её]л(?:а|и)?|назвал[аи]?)(?!\p{L})|\b(?:i|we)\s+(?:(?:have|already|just)\s+)*(?:scanned|entered|typed|shared|paid|transferred)\b|skanerladim|kiritdim|yubordim|aytdim)/iu.test(
      s,
    )
  )
    return;
  return {
    ru: "Не сканируйте QR-код покупателя, чтобы получить деньги. Откройте приложение банка сами и посмотрите, пришёл ли перевод. Если продаёте через площадку, проверьте оплату в самом заказе.",
    uz: "Pul olish uchun xaridor yuborgan QR-kodni skanerlamang. Bank ilovasini o‘zingiz ochib, pul tushganini tekshiring. Savdo platformasida sotsangiz, to‘lovni buyurtmaning o‘zida tekshiring.",
    en: "Don’t scan a buyer’s QR code to get paid. Open your banking app yourself and check whether the money arrived. If you’re selling on a marketplace, check the payment in the order itself.",
  }[lang];
}

// Emergency checklist builder — dynamically pulls official numbers from
// the verified-contacts module instead of hardcoding them in i18n strings.
//
// Product decision (D-011): show verified official contacts as a callback
// directory. The user should hang up and call back themselves.
//
// Scenarios covered:
//   1. Sent SMS-code / OTP
//   2. Installed an APK
//   3. Transferred money
//   4. Entered card details
//   5. Lost access to Telegram
//   6. Currently on a suspicious call
//
// Each scenario: immediate action → do NOT do → call official contact →
// save evidence → report.

import type { Lang } from "@/lib/i18n";
import { escapeMarkdownV2, type InlineKeyboard } from "@/lib/telegram/api.server";
import { VERIFIED_CONTACTS, type VerifiedContact } from "@/lib/risk/verified-contacts";
import { apkBankCallGuide } from "@/lib/telegram/apk-bank-call";
import { bt } from "@/lib/telegram/bot-i18n";
import { helperRequest } from "./emergency-spoken-copy";
import { explicitSosRequest } from "./explicit-sos-request";
import { newCheckRow, NEW_CHECK_CALLBACK } from "./new-check-button";

// ── Contact helpers ─────────────────────────────────────────────────────────

/** Get key contacts for emergency display (banks, police, payment systems). */
function getEmergencyContacts(): {
  police: VerifiedContact;
  banks: VerifiedContact[];
  payments: VerifiedContact[];
  telecom: VerifiedContact[];
  cyber: VerifiedContact | undefined;
} {
  const police = VERIFIED_CONTACTS.find((c) => c.normalized === "102")!;
  const banks = VERIFIED_CONTACTS.filter(
    (c) => c.orgType === "bank" && c.contactType === "short_code",
  );
  const payments = VERIFIED_CONTACTS.filter(
    (c) => c.orgType === "payment_system" && c.contactType === "short_code",
  );
  const telecom = VERIFIED_CONTACTS.filter(
    (c) => c.orgType === "telecom" && c.contactType === "short_code",
  );
  const cyber = VERIFIED_CONTACTS.find((c) => c.orgType === "cybersecurity");
  return { police, banks, payments, telecom, cyber };
}

/** Format a contact for display: "Org — number" */
function fmtContact(c: VerifiedContact, lang: Lang): string {
  return `${c.org[lang]} — ${c.display}`;
}

/** Format a list of contacts as bullet points */
function contactList(contacts: VerifiedContact[], lang: Lang): string {
  return contacts.map((c) => `  • ${fmtContact(c, lang)}`).join("\n");
}

// ── Text builders per language ──────────────────────────────────────────────

const TITLES: Record<Lang, string> = {
  ru: "🚨 ЭКСТРЕННЫЕ ШАГИ",
  uz: "🚨 SHOSHILINCH QADAMLAR",
  en: "🚨 EMERGENCY STEPS",
};

const DISCLAIMER: Record<Lang, string> = {
  ru: "⚠️ Ishonch Guard помогает сориентироваться, но не заменяет банк или правоохранительные органы.",
  uz: "⚠️ Ishonch Guard yo'l-yo'riq beradi, lekin bank yoki huquq-tartibot organlarini almashtirmaydi.",
  en: "⚠️ Ishonch Guard helps you orient, but does not replace banks or law enforcement.",
};

interface Scenario {
  title: Record<Lang, string>;
  steps: Record<Lang, string[]>;
}

function buildScenarios(contacts: ReturnType<typeof getEmergencyContacts>): Scenario[] {
  const bankList = (lang: Lang) => contactList(contacts.banks, lang);
  const paymentList = (lang: Lang) => contactList(contacts.payments, lang);
  const telecomList = (lang: Lang) => contactList(contacts.telecom, lang);
  const policeLine = (lang: Lang) => fmtContact(contacts.police, lang);
  const cyberLine = (lang: Lang) => (contacts.cyber ? fmtContact(contacts.cyber, lang) : "");

  return [
    // ─── Scenario 1: SMS-code / OTP ───────────────────────────────────────
    {
      title: {
        ru: "1️⃣ Я отправил SMS-код / OTP",
        uz: "1️⃣ Men SMS-kod / OTP yubordim",
        en: "1️⃣ I sent an SMS code / OTP",
      },
      steps: {
        ru: [
          "⚡ ПОЗВОНИТЕ В БАНК И ЗАБЛОКИРУЙТЕ КАРТУ",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Заблокируйте карту и онлайн-банк.",
          "  2. Вместе с банком проверьте операции и доступ к онлайн-банку.",
          "  3. Не переходите по ссылкам из новых сообщений.",
          `  4. Сохраните скриншоты и подайте заявление: ${policeLine("ru")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Контакты:",
          "",
          bankList("ru"),
          paymentList("ru"),
        ],
        uz: [
          "⚡ BANKKA QO'NG'IROQ QILIB, KARTANI BLOKLANG",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Karta va onlayn-bankni bloklang.",
          "  2. Bank bilan birga operatsiyalarni va onlayn-bankka kirishni tekshiring.",
          "  3. Yangi xabarlardagi havolalarga o'tmang.",
          `  4. Skrinshotlarni saqlang va ariza bering: ${policeLine("uz")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Kontaktlar:",
          "",
          bankList("uz"),
          paymentList("uz"),
        ],
        en: [
          "⚡ CALL YOUR BANK AND BLOCK THE CARD",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Block your card and online banking.",
          "  2. Review transactions and access to online banking with your bank.",
          "  3. Do not click links in new messages.",
          `  4. Save screenshots and file a report: ${policeLine("en")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Contacts:",
          "",
          bankList("en"),
          paymentList("en"),
        ],
      },
    },
    // ─── Scenario 2: Installed APK ────────────────────────────────────────
    {
      title: {
        ru: "2️⃣ Я установил APK / приложение",
        uz: "2️⃣ Men APK / ilova o'rnatdim",
        en: "2️⃣ I installed an APK / app",
      },
      steps: {
        ru: [
          "⚡ ВКЛЮЧИТЕ АВИАРЕЖИМ ПРЯМО СЕЙЧАС",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Удалите подозрительное приложение.",
          "  2. Заблокируйте карты через банк.",
          "  3. Смените все пароли с другого устройства.",
          `  4. Подайте заявление: ${policeLine("ru")}`,
          cyberLine("ru") ? `  5. Сообщите: ${cyberLine("ru")}` : "",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Контакты:",
          "",
          bankList("ru"),
        ].filter(Boolean),
        uz: [
          "⚡ HOZIROQ AVIAREZHIMNI YOQING",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Shubhali ilovani o'chiring.",
          "  2. Kartalarni bank orqali bloklang.",
          "  3. Barcha parollarni boshqa qurilmadan o'zgartiring.",
          `  4. Ariza bering: ${policeLine("uz")}`,
          cyberLine("uz") ? `  5. Xabar bering: ${cyberLine("uz")}` : "",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Kontaktlar:",
          "",
          bankList("uz"),
        ].filter(Boolean),
        en: [
          "⚡ TURN ON AIRPLANE MODE RIGHT NOW",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Delete the suspicious app.",
          "  2. Block your cards through your bank.",
          "  3. Change all passwords from another device.",
          `  4. File a report: ${policeLine("en")}`,
          cyberLine("en") ? `  5. Report: ${cyberLine("en")}` : "",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Contacts:",
          "",
          bankList("en"),
        ].filter(Boolean),
      },
    },
    // ─── Scenario 3: Transferred money ────────────────────────────────────
    {
      title: {
        ru: "3️⃣ Я перевёл деньги",
        uz: "3️⃣ Men pul o'tkazdim",
        en: "3️⃣ I transferred money",
      },
      steps: {
        ru: [
          "⚡ ЗВОНИТЕ В БАНК — ПРОСИТЕ ЗАМОРОЗИТЬ ПЕРЕВОД",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Позвоните в банк немедленно.",
          `  2. Подайте заявление: ${policeLine("ru")}`,
          "  3. Сохраните чек, переписку, номер получателя.",
          "  4. «Переведите повторно для отмены» — это вторая схема.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Контакты:",
          "",
          bankList("ru"),
          paymentList("ru"),
        ],
        uz: [
          "⚡ BANKKA QO'NG'IROQ QILING — O'TKAZMANI MUZLATISHNI SO'RANG",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Bankka darhol qo'ng'iroq qiling.",
          `  2. Ariza bering: ${policeLine("uz")}`,
          "  3. Chekni, yozishmani, qabul qiluvchi raqamini saqlang.",
          "  4. «Bekor qilish uchun qayta o'tkazing» — bu ikkinchi firibgarlik.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Kontaktlar:",
          "",
          bankList("uz"),
          paymentList("uz"),
        ],
        en: [
          "⚡ CALL YOUR BANK — ASK TO FREEZE THE TRANSFER",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Call your bank immediately.",
          `  2. File a police report: ${policeLine("en")}`,
          "  3. Save the receipt, chat history, recipient's number.",
          '  4. "Transfer again to cancel" — that\'s a second scam.',
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Contacts:",
          "",
          bankList("en"),
          paymentList("en"),
        ],
      },
    },
    // ─── Scenario 4: Entered card details ─────────────────────────────────
    {
      title: {
        ru: "4️⃣ Я ввёл данные карты",
        uz: "4️⃣ Men karta ma'lumotlarini kiritdim",
        en: "4️⃣ I entered card details",
      },
      steps: {
        ru: [
          "⚡ ЗАБЛОКИРУЙТЕ КАРТУ НЕМЕДЛЕННО",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Позвоните в банк и заблокируйте карту.",
          "  2. Смените PIN и пароль онлайн-банка.",
          "  3. Проверьте операции — оспорьте неизвестные.",
          `  4. Подайте заявление: ${policeLine("ru")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Контакты:",
          "",
          bankList("ru"),
          paymentList("ru"),
        ],
        uz: [
          "⚡ KARTANI DARHOL BLOKLANG",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Bankka qo'ng'iroq qilib, kartani bloklang.",
          "  2. PIN va onlayn-bank parolini o'zgartiring.",
          "  3. Operatsiyalarni tekshiring — noma'lumlarini bahslang.",
          `  4. Ariza bering: ${policeLine("uz")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Kontaktlar:",
          "",
          bankList("uz"),
          paymentList("uz"),
        ],
        en: [
          "⚡ BLOCK YOUR CARD IMMEDIATELY",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Call your bank and block the card.",
          "  2. Change your PIN and online banking password.",
          "  3. Check transactions — dispute unknown ones.",
          `  4. File a report: ${policeLine("en")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Contacts:",
          "",
          bankList("en"),
          paymentList("en"),
        ],
      },
    },
    // ─── Scenario 5: Lost Telegram access ─────────────────────────────────
    {
      title: {
        ru: "5️⃣ Я потерял доступ к Telegram",
        uz: "5️⃣ Men Telegram'ga kirishni yo'qotdim",
        en: "5️⃣ I lost access to Telegram",
      },
      steps: {
        ru: [
          "⚡ ВЕРНИТЕ ВХОД И ЗАКРОЙТЕ ЧУЖИЕ СЕАНСЫ",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. На своём телефоне: Telegram → Настройки → Устройства → завершите все чужие сеансы.",
          "  2. Включите облачный пароль (двухэтапную проверку).",
          "  3. Если войти не получается — заблокируйте SIM через оператора и восстановите номер.",
          "  4. Предупредите близких другим способом: от вашего имени могут просить деньги или код.",
          `  5. Подайте заявление: ${policeLine("ru")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Контакты:",
          "",
          telecomList("ru"),
        ],
        uz: [
          "⚡ KIRISHNI TIKLANG VA BEGONA SEANSLARNI YOPING",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. O'z telefoningizda: Telegram → Sozlamalar → Qurilmalar → barcha begona seanslarni tugating.",
          "  2. Bulutli parolni (ikki bosqichli tekshiruv) yoqing.",
          "  3. Kira olmasangiz — SIM-kartani operator orqali bloklang va raqamni tiklang.",
          "  4. Yaqinlaringizni boshqa yo'l bilan ogohlantiring: nomingizdan pul yoki kod so'rashlari mumkin.",
          `  5. Ariza bering: ${policeLine("uz")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Kontaktlar:",
          "",
          telecomList("uz"),
        ],
        en: [
          "⚡ GET BACK IN AND END UNKNOWN SESSIONS",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. On your own phone: Telegram → Settings → Devices → end all unknown sessions.",
          "  2. Turn on the cloud password (two-step verification).",
          "  3. If you can't get in — block the SIM through your operator and restore the number.",
          "  4. Warn your contacts another way: someone may ask them for money or codes in your name.",
          `  5. File a report: ${policeLine("en")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Contacts:",
          "",
          telecomList("en"),
        ],
      },
    },
    // ─── Scenario 6: Suspicious call ──────────────────────────────────────
    {
      title: {
        ru: "6️⃣ Подозрительный звонок",
        uz: "6️⃣ Shubhali qo'ng'iroq",
        en: "6️⃣ Suspicious call",
      },
      steps: {
        ru: [
          "⚡ ЗАВЕРШИТЕ ЗВОНОК. СКАЖИТЕ: «Я САМ ПЕРЕЗВОНЮ.»",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Не называйте SMS-код, PIN, CVV, пароль.",
          "  2. «Не кладите трубку» = мошенничество.",
          "  3. Перезвоните сами по официальному номеру.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Контакты:",
          "",
          bankList("ru"),
          telecomList("ru"),
        ],
        uz: [
          "⚡ QO'NG'IROQNI TUGATING. «O'ZIM QO'NG'IROQ QILAMAN» DENG.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. SMS-kod, PIN, CVV, parolni aytmang.",
          "  2. «Go'shakni qo'ymang» = firibgarlik.",
          "  3. Rasmiy raqamga o'zingiz qo'ng'iroq qiling.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Kontaktlar:",
          "",
          bankList("uz"),
          telecomList("uz"),
        ],
        en: [
          '⚡ HANG UP. SAY: "I\'LL CALL BACK MYSELF."',
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Never give SMS code, PIN, CVV, or password.",
          '  2. "Stay on the line" = scam.',
          "  3. Call the organization yourself at the official number.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📞 Contacts:",
          "",
          bankList("en"),
          telecomList("en"),
        ],
      },
    },
    // ─── Scenario 7: Sextortion (photo/video blackmail) ───────────────────
    {
      title: {
        ru: "7️⃣ Меня шантажируют фото/видео",
        uz: "7️⃣ Meni foto/video bilan shantaj",
        en: "7️⃣ Photo/video blackmail",
      },
      steps: {
        ru: [
          "⚡ НЕ ПЛАТИТЕ И НЕ ОТПРАВЛЯЙТЕ НОВЫЕ ФОТО/ВИДЕО",
          "",
          "❤️ Вы НЕ виноваты. Шантажист специально давит стыдом и страхом.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Сначала сохраните скриншоты чата, профиля, угроз и реквизитов.",
          "  2. После скриншотов заблокируйте шантажиста и пожалуйтесь на профиль.",
          "  3. Не спорьте и не оправдывайтесь: один короткий ответ — и стоп.",
          `  4. Если угрожают дальше — обратитесь: ${policeLine("ru")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Если вам меньше 18 лет — покажите переписку взрослому, которому доверяете. Это не стыдно.",
        ],
        uz: [
          "⚡ TO'LAMANG VA YANGI FOTO/VIDEO YUBORMANG",
          "",
          "❤️ Siz AYBDOR EMASSIZ. Shantajchi ataylab uyat va qo'rquvga bosadi.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Avval chat, profil, tahdid va rekvizit skrinshotlarini saqlang.",
          "  2. Skrinshotlardan keyin shantajchini bloklang va profilga shikoyat qiling.",
          "  3. Tortishmang va o'zingizni oqlamang: bitta qisqa javob — keyin to'xtang.",
          `  4. Tahdid davom etsa — murojaat qiling: ${policeLine("uz")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "18 yoshdan kichik bo'lsangiz — yozishmani ishonchli kattaga ko'rsating. Bu uyat emas.",
        ],
        en: [
          "⚡ DO NOT PAY OR SEND NEW PHOTOS/VIDEOS",
          "",
          "❤️ You are NOT to blame. The blackmailer is using shame and fear on purpose.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. First save screenshots of the chat, profile, threats, and payment details.",
          "  2. After screenshots, block the blackmailer and report the profile.",
          "  3. Do not argue or justify yourself: one short reply, then stop.",
          `  4. If threats continue, contact: ${policeLine("en")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "If you are under 18, show the chat to an adult you trust. This is not shameful.",
        ],
      },
    },
    // ─── Scenario 8: Romance scam ────────────────────────────────────────
    {
      title: {
        ru: "8️⃣ Просят деньги в отношениях",
        uz: "8️⃣ Munosabatda pul so'rash",
        en: "8️⃣ Money in relationships",
      },
      steps: {
        ru: [
          "⚡ ПРЕКРАТИТЕ ПЕРЕВОДЫ ПРЯМО СЕЙЧАС",
          "",
          "❤️ Вы НЕ виноваты — это манипуляция.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Прекратите все переводы.",
          "  2. Проверьте фото через Google Images.",
          "  3. Признаки: быстрая «любовь», просит деньги/крипто, избегает видео.",
          `  4. Жалоба: ${policeLine("ru")} или /report`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Если вам меньше 18 лет — обратитесь к взрослому, которому доверяете.",
        ],
        uz: [
          "⚡ O'TKAZMALARNI HOZIROQ TO'XTATING",
          "",
          "❤️ Siz AYBDOR EMASSIZ — bu manipulyatsiya.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Barcha o'tkazmalarni to'xtating.",
          "  2. Fotoni Google orqali tekshiring.",
          "  3. Belgilari: tez «sevgi», pul/kripto so'raydi, videodan qochadi.",
          `  4. Shikoyat: ${policeLine("uz")} yoki /report`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Agar 18 yoshdan kichik bo'lsangiz — ishonchli kattaga ayting.",
        ],
        en: [
          "⚡ STOP ALL TRANSFERS NOW",
          "",
          "❤️ You are NOT to blame — it's manipulation.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Stop all money transfers.",
          "  2. Reverse-search their photo via Google Images.",
          '  3. Signs: quick "love", asks for money/crypto, avoids video calls.',
          `  4. Report: ${policeLine("en")} or /report`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "If you are under 18 — tell an adult you trust.",
        ],
      },
    },
    // ─── Scenario 9: Threats to publish ───────────────────────────────────
    {
      title: {
        ru: "9️⃣ Угрожают публикацией",
        uz: "9️⃣ Nashr bilan tahdid",
        en: "9️⃣ Threats to publish",
      },
      steps: {
        ru: [
          "⚡ НЕ ПЛАТИТЕ ЗА «УДАЛЕНИЕ» И НЕ ВЕДИТЕ ПЕРЕГОВОРЫ",
          "",
          "❤️ Угроза публикации — давление. Оплата не даёт гарантии удаления.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Сохраните ссылку на пост/профиль, скриншоты и время угроз.",
          "  2. Если уже опубликовано — жалоба в поддержку платформы с ссылкой.",
          "  3. Не открывайте «ссылки для удаления» от угрожающего.",
          `  4. Если есть вымогательство или угрозы — обратитесь: ${policeLine("ru")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Попросите близкого помочь сохранить доказательства и подать жалобу. Не оставайтесь с этим один(одна).",
        ],
        uz: [
          "⚡ «O'CHIRISH» UCHUN TO'LAMANG VA MUZOKARA QILMANG",
          "",
          "❤️ E'lon qilish tahdidi — bosim. To'lov o'chirilishini kafolatlamaydi.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Post/profil havolasi, skrinshotlar va tahdid vaqtlarini saqlang.",
          "  2. Allaqachon e'lon qilingan bo'lsa — havola bilan platformaga shikoyat qiling.",
          "  3. Tahdid qiluvchi yuborgan «o'chirish havolalari»ni ochmang.",
          `  4. Tovlamachilik yoki tahdid bo'lsa — murojaat qiling: ${policeLine("uz")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Yaqiningizdan dalillarni saqlash va shikoyat yuborishda yordam so'rang. Bu bilan yolg'iz qolmang.",
        ],
        en: [
          "⚡ DO NOT PAY FOR “DELETION” OR NEGOTIATE",
          "",
          "❤️ A publication threat is pressure. Paying does not guarantee deletion.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Save the post/profile link, screenshots, and threat times.",
          "  2. If it is already published, report it to platform support with the link.",
          "  3. Do not open “deletion links” sent by the person threatening you.",
          `  4. If there is extortion or threats, contact: ${policeLine("en")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Ask someone trusted to help save evidence and report it. Do not stay alone with this.",
        ],
      },
    },
    // ─── Scenario 10: Under 18 ───────────────────────────────────────────
    {
      title: { ru: "🔟 Мне меньше 18 лет", uz: "🔟 Menga 18 yoshdan kam", en: "🔟 I'm under 18" },
      steps: {
        ru: [
          "⚡ ПОКАЖИ ПЕРЕПИСКУ ВЗРОСЛОМУ, КОТОРОМУ ДОВЕРЯЕШЬ",
          "",
          "❤️ Ты НЕ виноват(а).",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Подойди к взрослому рядом: родителю, родственнику, учителю.",
          "  2. Не удаляй чат до скриншотов — взрослый поможет сохранить доказательства.",
          "  3. Не отправляй фото/видео, документы, коды и деньги.",
          `  4. Позвони: ${policeLine("ru")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Если первый взрослый не помогает — скажи другому. Тебе помогут.",
        ],
        uz: [
          "⚡ YOZISHMANI ISHONCHLI KATTAGA KO'RSAT",
          "",
          "❤️ Sen AYBDOR EMASSING.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Yoningdagi kattaga bor: ota-ona, qarindosh yoki o'qituvchi.",
          "  2. Skrinshotgacha chatni o'chirma — katta odam dalillarni saqlashga yordam beradi.",
          "  3. Foto/video, hujjat, kod va pul yuborma.",
          `  4. Qo'ng'iroq qil: ${policeLine("uz")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "Birinchi katta yordam bermasa — boshqasiga ayt. Senga yordam berishadi.",
        ],
        en: [
          "⚡ SHOW THE CHAT TO AN ADULT YOU TRUST",
          "",
          "❤️ You are NOT to blame.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Go to an adult nearby: parent, relative, or teacher.",
          "  2. Do not delete the chat before screenshots — an adult can help save evidence.",
          "  3. Do not send photos/videos, documents, codes, or money.",
          `  4. Call: ${policeLine("en")}`,
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "If the first adult does not help, tell another one. People will help you.",
        ],
      },
    },
    // ─── Scenario 11: AI voice clone ─────────────────────────────────────
    {
      title: {
        ru: "1️⃣1️⃣ AI-голос: якобы близкий просит деньги",
        uz: "1️⃣1️⃣ AI-ovoz: yaqin odam pul so'rayapti",
        en: "1️⃣1️⃣ AI voice: close person asks for money",
      },
      steps: {
        ru: [
          "⚡ НЕ ПЕРЕВОДИТЕ ДЕНЬГИ ПО ГОЛОСОВОМУ СООБЩЕНИЮ ИЛИ ЗВОНКУ",
          "",
          "❤️ Даже знакомый голос можно подделать. Сначала проверьте человека другим способом.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Завершите звонок или голосовой чат.",
          "  2. Перезвоните близкому сами по сохранённому номеру.",
          "  3. Задайте вопрос, ответ на который знаете только вы двое.",
          "  4. Не переводите деньги и не называйте коды, пока не подтвердите личность.",
          "  5. Если уже перевели деньги — звоните в банк и сохраните доказательства.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Если есть угрозы или деньги уже ушли — обратитесь: ${policeLine("ru")}`,
        ],
        uz: [
          "⚡ OVOZLI XABAR YOKI QO'NG'IROQ BO'YICHA PUL O'TKAZMANG",
          "",
          "❤️ Tanish ovoz ham soxtalashtirilishi mumkin. Avval odamni boshqa yo'l bilan tekshiring.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Qo'ng'iroq yoki ovozli chatni tugating.",
          "  2. Yaqiningizga saqlangan raqam orqali o'zingiz qayta qo'ng'iroq qiling.",
          "  3. Faqat ikkovingiz biladigan savol bering.",
          "  4. Shaxsini tasdiqlamaguncha pul yubormang va kod aytmang.",
          "  5. Pul yuborgan bo'lsangiz — bankka qo'ng'iroq qiling va dalillarni saqlang.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Tahdid bo'lsa yoki pul ketgan bo'lsa — murojaat qiling: ${policeLine("uz")}`,
        ],
        en: [
          "⚡ DO NOT SEND MONEY BASED ON A VOICE MESSAGE OR CALL",
          "",
          "❤️ A familiar voice can be faked. Verify the person through another channel first.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. End the call or voice chat.",
          "  2. Call the person yourself using a saved number.",
          "  3. Ask a private question only the two of you know.",
          "  4. Do not send money or share codes until identity is confirmed.",
          "  5. If money was already sent, call the bank and save evidence.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `If there are threats or money was sent, contact: ${policeLine("en")}`,
        ],
      },
    },
    // ─── Scenario 12: Fake job / easy money ──────────────────────────────
    {
      title: {
        ru: "1️⃣2️⃣ Работа / лёгкий доход",
        uz: "1️⃣2️⃣ Ish / oson daromad",
        en: "1️⃣2️⃣ Job / easy money",
      },
      steps: {
        ru: [
          "⚡ НЕ ПЛАТИТЕ ЗА ТРУДОУСТРОЙСТВО, ДОСТУП ИЛИ «АКТИВАЦИЮ»",
          "",
          "❤️ Настоящий работодатель не просит оплатить оформление, депозит, страховку или «комиссию за вывод».",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Не отправляйте паспорт, карту, PIN, SMS-коды или фото документов.",
          "  2. Не устанавливайте APK и не проходите KYC по ссылке из чата.",
          "  3. Попросите юридическое название компании, сайт и договор.",
          "  4. Проверьте вакансию через официальный сайт компании, а не через Telegram.",
          "  5. Если уже платили — звоните в банк и сохраните чек/переписку.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Если есть давление, угрозы или деньги ушли — обратитесь: ${policeLine("ru")}`,
        ],
        uz: [
          "⚡ ISHGA KIRISH, KIRISH HUQUQI YOKI «FAOLLASHTIRISH» UCHUN TO'LAMANG",
          "",
          "❤️ Haqiqiy ish beruvchi rasmiylashtirish, depozit, sug'urta yoki «yechib olish komissiyasi» uchun pul so'ramaydi.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Pasport, karta, PIN, SMS-kod yoki hujjat rasmini yubormang.",
          "  2. APK o'rnatmang va chatdagi havola orqali KYC o'tmang.",
          "  3. Kompaniyaning yuridik nomi, sayti va shartnomasini so'rang.",
          "  4. Vakansiyani Telegram orqali emas, kompaniyaning rasmiy saytida tekshiring.",
          "  5. Pul to'lagan bo'lsangiz — bankka qo'ng'iroq qiling va chek/yozishmani saqlang.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Bosim, tahdid yoki pul ketgan bo'lsa — murojaat qiling: ${policeLine("uz")}`,
        ],
        en: [
          "⚡ DO NOT PAY FOR A JOB, ACCESS, OR “ACTIVATION”",
          "",
          "❤️ A real employer does not ask you to pay for hiring, deposits, insurance, or a “withdrawal fee”.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Do not send passports, cards, PINs, SMS codes, or document photos.",
          "  2. Do not install APKs or pass KYC through a chat link.",
          "  3. Ask for the legal company name, website, and contract.",
          "  4. Verify the vacancy on the company's official website, not in Telegram.",
          "  5. If you already paid, call your bank and save the receipt/chat.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `If there is pressure, threats, or money was sent, contact: ${policeLine("en")}`,
        ],
      },
    },
    // ─── Scenario 13: Fake delivery / top-up ─────────────────────────────
    {
      title: {
        ru: "1️⃣3️⃣ Доставка / пополнение / «маленькая комиссия»",
        uz: "1️⃣3️⃣ Yetkazish / to'lov / «kichik komissiya»",
        en: "1️⃣3️⃣ Delivery / top-up / small fee",
      },
      steps: {
        ru: [
          "⚡ НЕ ОПЛАЧИВАЙТЕ ПО ССЫЛКЕ ИЗ ЧАТА И НЕ ВВОДИТЕ КОД",
          "",
          "❤️ Схема часто начинается с маленькой суммы: доставка, таможня, пополнение, возврат или подтверждение карты.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Откройте доставку/магазин только через официальное приложение или сайт.",
          "  2. Не вводите SMS-код, PIN, CVV и полный номер карты.",
          "  3. Не устанавливайте APK «для получения посылки» или «подтверждения».",
          "  4. Если ввели карту/код — заблокируйте карту и онлайн-банк.",
          "  5. Сохраните ссылку, чек, чат и номер отправителя.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Если ввели карту/код или деньги ушли — обратитесь: ${policeLine("ru")}`,
        ],
        uz: [
          "⚡ CHATDAGI HAVOLA ORQALI TO'LAMANG VA KOD KIRITMANG",
          "",
          "❤️ Sxema ko'pincha kichik summa bilan boshlanadi: yetkazish, bojxona, to'lov, qaytarish yoki kartani tasdiqlash.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Yetkazish/do'konni faqat rasmiy ilova yoki sayt orqali oching.",
          "  2. SMS-kod, PIN, CVV va to'liq karta raqamini kiritmang.",
          "  3. «Posilkani olish» yoki «tasdiqlash» uchun APK o'rnatmang.",
          "  4. Karta/kod kiritgan bo'lsangiz — karta va onlayn-bankni bloklang.",
          "  5. Havola, chek, chat va yuboruvchi raqamini saqlang.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Karta/kod kiritgan yoki pul ketgan bo'lsa — murojaat qiling: ${policeLine("uz")}`,
        ],
        en: [
          "⚡ DO NOT PAY THROUGH A CHAT LINK OR ENTER A CODE",
          "",
          "❤️ This scam often starts with a small fee: delivery, customs, top-up, refund, or card confirmation.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Open delivery/shop only through the official app or website.",
          "  2. Do not enter SMS codes, PINs, CVVs, or a full card number.",
          "  3. Do not install APKs “to receive a parcel” or “confirm”.",
          "  4. If you entered a card/code, block the card and online banking.",
          "  5. Save the link, receipt, chat, and sender number.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `If you entered a card/code or money was sent, contact: ${policeLine("en")}`,
        ],
      },
    },
    // ─── Scenario 14: Crypto / TON / Wallet ──────────────────────────────
    {
      title: {
        ru: "1️⃣4️⃣ Крипто / TON / Wallet",
        uz: "1️⃣4️⃣ Kripto / TON / Wallet",
        en: "1️⃣4️⃣ Crypto / TON / Wallet",
      },
      steps: {
        ru: [
          "⚡ НЕ ПОДКЛЮЧАЙТЕ WALLET И НЕ ВВОДИТЕ SEED-ФРАЗУ",
          "",
          "❤️ Подарки, Stars, NFT, airdrop и «комиссия за вывод» часто ведут к краже кошелька или депозита.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Не вводите seed-фразу, приватный ключ, код Telegram или SMS-код.",
          "  2. Не подключайте кошелёк к ссылке из чата/канала.",
          "  3. Не платите комиссию за «разблокировку», «вывод» или «проверку».",
          "  4. Если seed-фраза уже введена — перенесите активы в новый кошелёк с чистого устройства.",
          "  5. Сохраните ссылку, адрес кошелька, чек/хэш операции и переписку.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Если были угрозы или деньги ушли — обратитесь: ${policeLine("ru")}`,
        ],
        uz: [
          "⚡ WALLET ULAMANG VA SEED-FRAZANI KIRITMANG",
          "",
          "❤️ Sovg'alar, Stars, NFT, airdrop va «yechib olish komissiyasi» ko'pincha hamyon yoki depozit o'g'irlashga olib boradi.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Seed-fraza, maxfiy kalit, Telegram-kod yoki SMS-kodni kiritmang.",
          "  2. Hamyonni chat/kanaldagi havolaga ulamang.",
          "  3. «Ochish», «yechish» yoki «tekshirish» komissiyasini to'lamang.",
          "  4. Seed-fraza kiritilgan bo'lsa — aktivlarni toza qurilmadan yangi hamyonga o'tkazing.",
          "  5. Havola, hamyon manzili, chek/operatsiya xeshi va yozishmani saqlang.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Tahdid bo'lsa yoki pul ketgan bo'lsa — murojaat qiling: ${policeLine("uz")}`,
        ],
        en: [
          "⚡ DO NOT CONNECT WALLET OR ENTER A SEED PHRASE",
          "",
          "❤️ Gifts, Stars, NFTs, airdrops, and “withdrawal fees” often lead to wallet or deposit theft.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Do not enter a seed phrase, private key, Telegram code, or SMS code.",
          "  2. Do not connect a wallet to a chat/channel link.",
          "  3. Do not pay a fee for “unlocking”, “withdrawal”, or “verification”.",
          "  4. If a seed phrase was entered, move assets to a new wallet from a clean device.",
          "  5. Save the link, wallet address, receipt/transaction hash, and chat.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `If there are threats or money was sent, contact: ${policeLine("en")}`,
        ],
      },
    },
    // ─── Scenario 15: Government grant / benefit ─────────────────────────
    {
      title: {
        ru: "1️⃣5️⃣ Госвыплата / грант / компенсация",
        uz: "1️⃣5️⃣ Davlat to'lovi / grant / kompensatsiya",
        en: "1️⃣5️⃣ Government grant / benefit",
      },
      steps: {
        ru: [
          "⚡ НЕ ПЛАТИТЕ «КОМИССИЮ ЗА ВЫПЛАТУ» И НЕ ВВОДИТЕ КОД",
          "",
          "❤️ Настоящие госуслуги не требуют SMS-код, CVV, PIN или предоплату через Telegram-ссылку.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Что сделать сейчас:",
          "",
          "  1. Откройте услугу только через официальный сайт/приложение, набрав адрес сами.",
          "  2. Не вводите SMS-код, Telegram-код, CVV, PIN или данные карты.",
          "  3. Не отправляйте фото паспорта/ID в чат без проверки источника.",
          "  4. Если ввели карту или код — заблокируйте карту/онлайн-банк.",
          "  5. Сохраните ссылку, чат и имя канала/аккаунта.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Если деньги ушли или есть угрозы — обратитесь: ${policeLine("ru")}`,
        ],
        uz: [
          "⚡ «TO'LOV KOMISSIYASI»NI TO'LAMANG VA KOD KIRITMANG",
          "",
          "❤️ Haqiqiy davlat xizmatlari Telegram havolasi orqali SMS-kod, CVV, PIN yoki oldindan to'lov so'ramaydi.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 Hozir nima qilish kerak:",
          "",
          "  1. Xizmatni faqat rasmiy sayt/ilova orqali, manzilni o'zingiz terib oching.",
          "  2. SMS-kod, Telegram-kod, CVV, PIN yoki karta ma'lumotini kiritmang.",
          "  3. Manbani tekshirmasdan pasport/ID rasmini chatga yubormang.",
          "  4. Karta yoki kod kiritgan bo'lsangiz — karta/onlayn-bankni bloklang.",
          "  5. Havola, chat va kanal/akkaunt nomini saqlang.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `Pul ketgan yoki tahdid bo'lsa — murojaat qiling: ${policeLine("uz")}`,
        ],
        en: [
          "⚡ DO NOT PAY A “BENEFIT FEE” OR ENTER A CODE",
          "",
          "❤️ Real government services do not ask for SMS codes, CVVs, PINs, or prepayment through a Telegram link.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          "📋 What to do now:",
          "",
          "  1. Open the service only through the official site/app by typing the address yourself.",
          "  2. Do not enter SMS codes, Telegram codes, CVVs, PINs, or card data.",
          "  3. Do not send passport/ID photos in chat before verifying the source.",
          "  4. If you entered a card or code, block the card/online banking.",
          "  5. Save the link, chat, and channel/account name.",
          "",
          "━━━━━━━━━━━━━━━━━━━━━━",
          `If money was sent or there are threats, contact: ${policeLine("en")}`,
        ],
      },
    },
  ];
}

/**
 * Build the full emergency checklist text for a given language.
 * Pulls official numbers dynamically from the verified-contacts module.
 */
export function buildEmergencyText(lang: Lang): string {
  const contacts = getEmergencyContacts();
  const scenarios = buildScenarios(contacts);

  const parts: string[] = [TITLES[lang], ""];

  for (const scenario of scenarios) {
    parts.push(scenario.title[lang]);
    for (const step of scenario.steps[lang]) {
      parts.push(step);
    }
    parts.push("");
  }

  parts.push(DISCLAIMER[lang]);

  return parts.join("\n");
}

// ═══════════════════════════════════════════════════════════════════════════
// PANIC MODE — individual scenario access for interactive Telegram flow
// ═══════════════════════════════════════════════════════════════════════════

/** Scenario IDs (1-indexed, matching the numbered list above). */
export type PanicScenarioId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;

export const PANIC_SCENARIO_IDS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
] as const satisfies readonly PanicScenarioId[];

type PanicMenuPage = 1 | 2 | 3;

type PanicFollowUpProfile =
  | "financial"
  | "malware"
  | "telegram_recovery"
  | "live_call"
  | "blackmail"
  | "romance"
  | "minor"
  | "voice_clone"
  | "fake_job"
  | "delivery"
  | "crypto"
  | "government_grant";

type FollowUpContactButtonKind =
  | "safe_callback"
  | "help_directory"
  | "pause_review"
  | "voice_verify"
  | "telegram_recovery"
  | "official_channel"
  | "wallet_safety"
  | "source_check";

type PanicScenarioProfileConfig = {
  profile: PanicFollowUpProfile;
  menuPage: PanicMenuPage;
  contactButtonKind: FollowUpContactButtonKind;
  familyFirst?: boolean;
};

const PANIC_SCENARIO_PROFILES = {
  1: { profile: "financial", menuPage: 1, contactButtonKind: "safe_callback" },
  2: { profile: "malware", menuPage: 1, contactButtonKind: "safe_callback" },
  3: { profile: "financial", menuPage: 1, contactButtonKind: "safe_callback" },
  4: { profile: "financial", menuPage: 1, contactButtonKind: "safe_callback" },
  5: { profile: "telegram_recovery", menuPage: 1, contactButtonKind: "telegram_recovery" },
  6: { profile: "live_call", menuPage: 1, contactButtonKind: "safe_callback" },
  7: { profile: "blackmail", menuPage: 2, contactButtonKind: "help_directory", familyFirst: true },
  8: { profile: "romance", menuPage: 2, contactButtonKind: "pause_review", familyFirst: true },
  9: { profile: "blackmail", menuPage: 2, contactButtonKind: "help_directory", familyFirst: true },
  10: { profile: "minor", menuPage: 2, contactButtonKind: "help_directory", familyFirst: true },
  11: { profile: "voice_clone", menuPage: 2, contactButtonKind: "voice_verify", familyFirst: true },
  12: { profile: "fake_job", menuPage: 3, contactButtonKind: "source_check" },
  13: { profile: "delivery", menuPage: 3, contactButtonKind: "official_channel" },
  14: { profile: "crypto", menuPage: 3, contactButtonKind: "wallet_safety" },
  15: { profile: "government_grant", menuPage: 3, contactButtonKind: "official_channel" },
} as const satisfies Record<PanicScenarioId, PanicScenarioProfileConfig>;

function panicScenarioProfileConfig(panicId: PanicScenarioId): PanicScenarioProfileConfig {
  return PANIC_SCENARIO_PROFILES[panicId];
}

function isPanicScenarioId(value: number): value is PanicScenarioId {
  return Object.hasOwn(PANIC_SCENARIO_PROFILES, value);
}

/** Short titles for the scenario selection menu (inline buttons). */
export const PANIC_MENU_TITLES: Record<PanicScenarioId, Record<Lang, string>> = {
  1: {
    ru: "Передал код банка",
    uz: "Bank kodini aytdim",
    en: "Shared bank code",
  },
  2: { ru: "Установил APK", uz: "APK o'rnatdim", en: "Installed APK" },
  3: { ru: "Перевёл деньги", uz: "Pul o'tkazdim", en: "Transferred money" },
  4: { ru: "Ввёл данные карты", uz: "Karta ma'lumotlari", en: "Entered card data" },
  5: { ru: "Потерял Telegram", uz: "Telegram'ni yo'qotdim", en: "Lost Telegram" },
  6: { ru: "Звонят сейчас", uz: "Hozir qo'ng'iroq", en: "On a call now" },
  7: {
    ru: "Шантаж фото/видео",
    uz: "Foto/video shantaji",
    en: "Photo/video blackmail",
  },
  8: {
    ru: "Деньги в отношениях",
    uz: "Munosabatda pul",
    en: "Money in relationships",
  },
  9: {
    ru: "Угрожают публикацией",
    uz: "Chop etish tahdidi",
    en: "Threatens to publish",
  },
  10: { ru: "Мне меньше 18 лет", uz: "18 yoshdan kichikman", en: "I'm under 18" },
  11: {
    ru: "Голос близкого / AI",
    uz: "Yaqin ovozi / AI",
    en: "Loved one's voice / AI",
  },
  12: {
    ru: "Работа / лёгкий доход",
    uz: "Ish / oson daromad",
    en: "Job / easy money",
  },
  13: {
    ru: "Доставка / оплата",
    uz: "Yetkazish / to'lov",
    en: "Delivery / top-up",
  },
  14: {
    ru: "Крипто / TON / Wallet",
    uz: "Kripto / TON / Wallet",
    en: "Crypto / TON / Wallet",
  },
  15: {
    ru: "Госвыплата / грант",
    uz: "Davlat to'lovi / grant",
    en: "Government grant",
  },
};

/** callback_data prefix for panic scenario buttons. Full: "panic:1" through "panic:15". */
export const PANIC_CB_PREFIX = "panic:";

export type LiveCallContext = "generic" | "bank" | "government" | "operator" | "relative";

export interface PanicScenarioTextOptions {
  liveCallContext?: LiveCallContext;
  hideTransferMenuHint?: boolean;
}

export type EmergencyFollowUpTextOptions = PanicScenarioTextOptions;

const LIVE_CALL_CONTEXTS: readonly LiveCallContext[] = [
  "generic",
  "bank",
  "government",
  "operator",
  "relative",
];

export function asLiveCallContext(value: unknown): LiveCallContext | null {
  return typeof value === "string" && LIVE_CALL_CONTEXTS.includes(value as LiveCallContext)
    ? (value as LiveCallContext)
    : null;
}

/** Build the panic menu prompt text. */
export function buildPanicMenuText(lang: Lang): string {
  const prompts: Record<Lang, string> = {
    ru: "Срочная помощь\n\nЧто произошло? Выберите ситуацию — сразу покажу первый шаг.",
    uz: "Shoshilinch yordam\n\nNima bo‘ldi? Vaziyatni tanlang — darhol birinchi qadamni ko‘rsataman.",
    en: "Urgent help\n\nWhat happened? Choose a situation — I’ll show the first step right away.",
  };
  return prompts[lang];
}

const SCENARIO_HUMAN_CUES: Partial<Record<PanicScenarioId, Record<Lang, string>>> = {
  1: {
    ru: "Главное сейчас — закрыть доступ к деньгам, а детали разберём после звонка в банк.",
    uz: "Hozir eng muhimi — pulga kirishni yopish, tafsilotlarni bankka qo'ng'iroqdan keyin ko'ramiz.",
    en: "First close access to the money; details can wait until after the bank call.",
  },
  2: {
    ru: "Выключите также Wi-Fi. Не открывайте банковское приложение на этом телефоне.",
    uz: "Wi-Fi’ni ham o‘chiring. Bu telefonda bank ilovasini ochmang.",
    en: "Switch off Wi-Fi too. Don’t open your banking app on this phone.",
  },
  4: {
    ru: "Сначала закрываем карту: даже если списаний нет, данные уже могли попасть к посторонним.",
    uz: "Avval kartani yopamiz: yechib olish bo'lmasa ham, ma'lumotlar begonalarga o'tgan bo'lishi mumkin.",
    en: "First block the card: even if nothing was charged, the details may already be exposed.",
  },
  5: {
    ru: "Не спорьте с тем, кто пишет от вашего имени: сначала возвращаем доступ и предупреждаем близких.",
    uz: "Sizning nomingizdan yozayotgan odam bilan tortishmang: avval kirishni tiklab, yaqinlarni ogohlantiramiz.",
    en: "Do not argue with whoever is using your account; first recover access and warn people.",
  },
  6: {
    ru: "Не доказывайте ничего по телефону: настоящая организация спокойно дождётся вашей проверки через официальный канал.",
    uz: "Telefonda hech narsani isbotlamang: haqiqiy tashkilot rasmiy kanal orqali tekshirishingizni kutadi.",
    en: "You do not need to prove anything on the call; a real organization will wait while you verify through an official channel.",
  },
};

const LIVE_CALL_HUMAN_CUES: Record<LiveCallContext, Record<Lang, string>> = {
  generic: {
    ru: SCENARIO_HUMAN_CUES[6]!.ru,
    uz: SCENARIO_HUMAN_CUES[6]!.uz,
    en: SCENARIO_HUMAN_CUES[6]!.en,
  },
  bank: {
    ru: "Не доказывайте ничего по телефону: настоящий банк спокойно дождётся, пока вы проверите всё через официальный канал.",
    uz: "Telefonda hech narsani isbotlamang: haqiqiy bank hammasini rasmiy kanal orqali tekshirishingizni kutadi.",
    en: "You do not need to prove anything on the call; a real bank will wait while you verify through an official channel.",
  },
  government: {
    ru: "Не доказывайте ничего по телефону: налоговая, госорган или полиция спокойно дождутся проверки через официальный сайт, приложение или номер.",
    uz: "Telefonda hech narsani isbotlamang: soliq, davlat idorasi yoki politsiya rasmiy sayt, ilova yoki raqam orqali tekshirishingizni kutadi.",
    en: "You do not need to prove anything on the call; tax, government, or police offices will wait while you verify through an official site, app, or number.",
  },
  operator: {
    ru: "Не доказывайте ничего по телефону: настоящий оператор связи спокойно дождётся вашего обратного звонка по официальному номеру.",
    uz: "Telefonda hech narsani isbotlamang: haqiqiy aloqa operatori rasmiy raqam orqali qayta qo'ng'iroq qilishingizni kutadi.",
    en: "You do not need to prove anything on the call; a real mobile operator will wait for your callback through an official number.",
  },
  relative: {
    ru: "Если это действительно близкий человек, он поймёт проверку: завершите разговор и перезвоните по уже сохранённому номеру или спросите семейное кодовое слово.",
    uz: "Agar bu rostdan ham yaqin inson bo'lsa, tekshirishingizni tushunadi: suhbatni tugating va saqlangan raqamga qayta qo'ng'iroq qiling yoki oilaviy kod so'zni so'rang.",
    en: "If this is really someone close, they will understand verification: end the call and call back using the saved number or ask the family code word.",
  },
};

function buildLiveCallCompactCard(lang: Lang, context: LiveCallContext): string[] {
  const action: Record<Lang, string> = {
    ru: context === "relative" ? "⚡ ЗАВЕРШИТЕ ЗВОНОК И ПРОВЕРЬТЕ ЛИЧНОСТЬ" : "⚡ ЗАВЕРШИТЕ ЗВОНОК",
    uz:
      context === "relative"
        ? "⚡ QO'NG'IROQNI TUGATING VA SHAXSNI TEKSHIRING"
        : "⚡ QO'NG'IROQNI TUGATING",
    en: context === "relative" ? "⚡ END THE CALL AND VERIFY IDENTITY" : "⚡ HANG UP",
  };
  const phrase: Record<Lang, string> = {
    ru:
      context === "relative"
        ? "«Я перезвоню тебе по сохранённому номеру»."
        : "«Я перезвоню по официальному номеру».",
    uz:
      context === "relative"
        ? "«Saqlangan raqamingizga o'zim qayta qo'ng'iroq qilaman»."
        : "«Rasmiy raqamga o'zim qayta qo'ng'iroq qilaman».",
    en:
      context === "relative"
        ? "“I will call you back using the saved number.”"
        : "“I will call back myself using the official number.”",
  };
  const after: Record<Lang, string> = {
    ru:
      context === "relative"
        ? "Потом позвоните близкому по номеру из контактов. Спросите кодовое слово или личный вопрос. Деньги, коды и карту не отправляйте, пока личность не подтверждена."
        : "Потом нажмите «Я положил трубку». Не называйте SMS-код, PIN, CVV, пароль, паспортные данные или данные карты.",
    uz:
      context === "relative"
        ? "Keyin yaqin insoningizga kontaktlardagi raqam orqali qo'ng'iroq qiling. Kod so'z yoki shaxsiy savol so'rang. Shaxs tasdiqlanmaguncha pul, kod yoki karta yubormang."
        : "Keyin «Go'shakni qo'ydim» tugmasini bosing. SMS-kod, PIN, CVV, parol, pasport ma'lumoti yoki karta ma'lumotini aytmang.",
    en:
      context === "relative"
        ? "Then call them using the number saved in contacts. Ask the code word or a private question. Do not send money, codes, or card data until identity is confirmed."
        : "Then tap “I hung up.” Do not share SMS codes, PINs, CVVs, passwords, passport data, or card data.",
  };

  return [
    action[lang],
    "",
    LIVE_CALL_HUMAN_CUES[context][lang],
    "",
    lang === "ru"
      ? "Скажите одну фразу:"
      : lang === "uz"
        ? "Bitta jumla ayting:"
        : "Say one sentence:",
    phrase[lang],
    "",
    after[lang],
  ];
}

const BANK_CODE_COPY = {
  ru: {
    title: "Передал код банка",
    call: "Сейчас позвоните в свой банк.",
    source:
      "Номер — на обороте карты или в приложении банка. Если разговор ещё идёт, положите трубку.",
    say: "Скажите: «Я сообщил код из SMS постороннему. Помогите заблокировать карту и проверить операции».",
    after: "После звонка",
    check: "Если найдёте незнакомое списание, сообщите о нём банку.",
    keep: "Сохраните переписку и время звонка. Больше ничего не отправляйте.",
    button: "Как связаться с банком",
    other: "Другие контакты",
  },
  uz: {
    title: "Bank kodini aytdim",
    call: "Hozir o‘z bankingizga qo‘ng‘iroq qiling.",
    source:
      "Raqam kartaning orqa tomonida yoki bank ilovasida. Suhbat hali tugamagan bo‘lsa, go‘shakni qo‘ying.",
    say: "Shunday deng: «SMS orqali kelgan kodni begona odamga aytdim. Kartamni bloklash va operatsiyalarni tekshirishga yordam bering».",
    after: "Qo‘ng‘iroqdan keyin",
    check: "Siz qilmagan to‘lovni ko‘rsangiz, bankka xabar bering.",
    keep: "Yozishmani va qo‘ng‘iroq vaqtini saqlang. Boshqa hech narsa yubormang.",
    button: "Bank bilan bog‘lanish",
    other: "Boshqa kontaktlar",
  },
  en: {
    title: "Shared bank code",
    call: "Call your own bank now.",
    source:
      "Use the number on the back of your card or in your banking app. If the caller is still on the line, hang up first.",
    say: "Say: “I gave someone my SMS code. Please help me block my card and check my transactions.”",
    after: "After the call",
    check: "Tell your bank if you find a transaction you didn’t make.",
    keep: "Save the chat and the time of the call. Don’t send anything else.",
    button: "How to contact my bank",
    other: "Other contacts",
  },
} as const;

export function bankContactButtonLabel(lang: Lang): string {
  return BANK_CODE_COPY[lang].button;
}

function bankCodeLines(lang: Lang): string[] {
  const c = BANK_CODE_COPY[lang];
  return [c.call, c.source, c.say, "", c.after, "1. " + c.check, "2. " + c.keep];
}

export function bankCodeSpokenStep(lang: Lang): string {
  const { call, source, say } = BANK_CODE_COPY[lang];
  return [call, source, say].join(" ");
}

const COMPACT_PANIC_CARDS: Record<PanicScenarioId, Record<Lang, string[]>> = {
  1: { ru: bankCodeLines("ru"), uz: bankCodeLines("uz"), en: bankCodeLines("en") },
  2: {
    ru: [
      "⚡ ВКЛЮЧИТЕ АВИАРЕЖИМ ПРЯМО СЕЙЧАС",
      "",
      SCENARIO_HUMAN_CUES[2]!.ru,
      "",
      "Сделайте сейчас:",
      "1. Удалите подозрительное приложение.",
      "2. Заблокируйте карты через банк.",
      "3. Смените пароли с другого устройства.",
      "",
      "Если приложение просило доступ к SMS/уведомлениям — считайте риск высоким.",
    ],
    uz: [
      "⚡ HOZIROQ AVIAREJIMNI YOQING",
      "",
      SCENARIO_HUMAN_CUES[2]!.uz,
      "",
      "Hozir qiling:",
      "1. Shubhali ilovani o'chiring.",
      "2. Kartalarni bank orqali bloklang.",
      "3. Parollarni boshqa qurilmadan almashtiring.",
      "",
      "Ilova SMS/bildirishnoma ruxsatini so'ragan bo'lsa — xavf yuqori.",
    ],
    en: [
      "⚡ TURN ON AIRPLANE MODE RIGHT NOW",
      "",
      SCENARIO_HUMAN_CUES[2]!.en,
      "",
      "Do this now:",
      "1. Delete the suspicious app.",
      "2. Block cards through your bank.",
      "3. Change passwords from another device.",
      "",
      "If the app requested SMS/notification access, treat this as high risk.",
    ],
  },
  3: {
    ru: [
      "⚡ ПОЗВОНИТЕ В БАНК — ПОПРОСИТЕ ЗАМОРОЗИТЬ ПЕРЕВОД",
      "",
      "Сделайте сейчас:",
      "1. Позвоните в банк по официальному номеру.",
      "2. Сохраните чек, чат, номер получателя и время операции.",
      "3. Не делайте «возвратный перевод» — это частая вторая схема.",
    ],
    uz: [
      "⚡ BANKKA QO'NG'IROQ QILING — O'TKAZMANI MUZLATISHNI SO'RANG",
      "",
      "Hozir qiling:",
      "1. Bankka rasmiy raqam orqali qo'ng'iroq qiling.",
      "2. Chek, chat, qabul qiluvchi raqami va vaqtni saqlang.",
      "3. «Qaytarish uchun yana o'tkazing» demang — bu ikkinchi sxema.",
    ],
    en: [
      "⚡ CALL YOUR BANK — ASK TO FREEZE THE TRANSFER",
      "",
      "Do this now:",
      "1. Call the bank using an official number.",
      "2. Save the receipt, chat, recipient number, and time.",
      "3. Do not make a “return transfer” — that is a common second scam.",
    ],
  },
  4: {
    ru: [
      "⚡ ЗАБЛОКИРУЙТЕ КАРТУ НЕМЕДЛЕННО",
      "",
      SCENARIO_HUMAN_CUES[4]!.ru,
      "",
      "Сделайте сейчас:",
      "1. Заблокируйте карту в приложении или по официальному номеру банка.",
      "2. Проверьте операции и оспорьте неизвестные.",
      "3. Если вводили пароль банка — смените его с другого устройства.",
      "",
      "Нужны номера банков — нажмите «Где взять номер».",
    ],
    uz: [
      "⚡ KARTANI DARHOL BLOKLANG",
      "",
      SCENARIO_HUMAN_CUES[4]!.uz,
      "",
      "Hozir qiling:",
      "1. Kartani ilova orqali yoki bankning rasmiy raqami orqali bloklang.",
      "2. Operatsiyalarni tekshiring va noma'lumlarini bahslashing.",
      "3. Bank parolini kiritgan bo'lsangiz, boshqa qurilmadan almashtiring.",
      "",
      "Bank raqamlari kerak bo'lsa, «Raqamni topish» tugmasini bosing.",
    ],
    en: [
      "⚡ BLOCK THE CARD IMMEDIATELY",
      "",
      SCENARIO_HUMAN_CUES[4]!.en,
      "",
      "Do this now:",
      "1. Block the card in the app or via the bank’s official number.",
      "2. Check transactions and dispute unknown ones.",
      "3. If you entered a banking password, change it from another device.",
      "",
      "For bank numbers, tap “Find the number”.",
    ],
  },
  5: {
    ru: [
      "⚡ ЗАКРОЙТЕ ЧУЖОЙ ВХОД В TELEGRAM",
      "",
      SCENARIO_HUMAN_CUES[5]!.ru,
      "",
      "Сделайте сейчас:",
      "1. С другого устройства завершите неизвестные сеансы Telegram.",
      "2. Включите двухэтапный пароль.",
      "3. Предупредите близких: от вашего имени могут просить деньги или код.",
      "",
      "Если нужна готовая фраза — нажмите кнопку ниже.",
    ],
    uz: [
      "⚡ TELEGRAMGA BEGONA KIRISHNI YOPING",
      "",
      SCENARIO_HUMAN_CUES[5]!.uz,
      "",
      "Hozir qiling:",
      "1. Boshqa qurilmadan noma'lum Telegram seanslarini tugating.",
      "2. Ikki bosqichli parolni yoqing.",
      "3. Yaqinlarni ogohlantiring: sizning nomingizdan pul yoki kod so'rashlari mumkin.",
      "",
      "Tayyor matn kerak bo'lsa, pastdagi tugmani bosing.",
    ],
    en: [
      "⚡ CLOSE THE STRANGER’S ACCESS TO TELEGRAM",
      "",
      SCENARIO_HUMAN_CUES[5]!.en,
      "",
      "Do this now:",
      "1. From another device, terminate unknown Telegram sessions.",
      "2. Enable a two-step password.",
      "3. Warn close contacts: someone may ask for money or codes from your account.",
      "",
      "For a ready phrase, use the button below.",
    ],
  },
  6: {
    ru: [
      "⚡ ЗАВЕРШИТЕ ЗВОНОК",
      "",
      SCENARIO_HUMAN_CUES[6]!.ru,
      "",
      "Скажите одну фразу:",
      "«Я перезвоню по официальному номеру».",
      "",
      "Потом нажмите «Я положил трубку». Не называйте SMS-код, PIN, CVV, пароль или данные карты.",
    ],
    uz: [
      "⚡ QO'NG'IROQNI TUGATING",
      "",
      SCENARIO_HUMAN_CUES[6]!.uz,
      "",
      "Bitta jumla ayting:",
      "«Rasmiy raqamga o'zim qayta qo'ng'iroq qilaman».",
      "",
      "Keyin «Go'shakni qo'ydim» tugmasini bosing. SMS-kod, PIN, CVV, parol yoki karta ma'lumotini aytmang.",
    ],
    en: [
      "⚡ HANG UP",
      "",
      SCENARIO_HUMAN_CUES[6]!.en,
      "",
      "Say one sentence:",
      "“I will call back myself using the official number.”",
      "",
      "Then tap “I hung up”. Do not share SMS codes, PINs, CVVs, passwords, or card data.",
    ],
  },
  7: {
    ru: [
      "⚡ НЕ ПЛАТИТЕ И НЕ ОТПРАВЛЯЙТЕ НОВЫЕ ФОТО/ВИДЕО",
      "",
      "Шантажист давит стыдом и страхом. После оплаты обычно требуют ещё.",
      "",
      "Сделайте сейчас:",
      "1. Сохраните скриншоты чата, профиля, угроз и реквизитов.",
      "2. После скриншотов заблокируйте человека и пожалуйтесь на профиль.",
      "3. Позовите доверенного взрослого/близкого или обратитесь за помощью.",
    ],
    uz: [
      "⚡ TO'LAMANG VA YANGI FOTO/VIDEO YUBORMANG",
      "",
      "Shantajchi uyat va qo'rquvga bosadi. To'lovdan keyin odatda yana talab qilishadi.",
      "",
      "Hozir qiling:",
      "1. Chat, profil, tahdid va rekvizit skrinshotlarini saqlang.",
      "2. Skrinshotlardan keyin odamni bloklang va profilga shikoyat qiling.",
      "3. Ishonchli katta/yaqiningizni chaqiring yoki yordam so'rang.",
    ],
    en: [
      "⚡ DO NOT PAY OR SEND NEW PHOTOS/VIDEOS",
      "",
      "The blackmailer uses shame and fear. After payment, they usually demand more.",
      "",
      "Do this now:",
      "1. Save screenshots of the chat, profile, threats, and payment details.",
      "2. After screenshots, block the person and report the profile.",
      "3. Call a trusted adult/person or get help.",
    ],
  },
  8: {
    ru: [
      "⚡ ОСТАНОВИТЕ ПЕРЕВОДЫ",
      "",
      "Если отношения строятся на срочных платежах и давлении, сначала нужна пауза.",
      "",
      "Сделайте сейчас:",
      "1. Не берите кредит и не отправляйте деньги.",
      "2. Попросите близкого посмотреть переписку со стороны.",
      "3. Проверьте фото/историю через обратный поиск.",
    ],
    uz: [
      "⚡ PUL O'TKAZMALARINI TO'XTATING",
      "",
      "Munosabat shoshilinch to'lov va bosimga qurilgan bo'lsa, avval pauza kerak.",
      "",
      "Hozir qiling:",
      "1. Kredit olmang va pul yubormang.",
      "2. Yaqiningizdan yozishmani tashqaridan ko'rib berishni so'rang.",
      "3. Foto/tarixni teskari qidiruv orqali tekshiring.",
    ],
    en: [
      "⚡ STOP TRANSFERS",
      "",
      "If the relationship depends on urgent payments and pressure, pause first.",
      "",
      "Do this now:",
      "1. Do not take a loan or send money.",
      "2. Ask someone trusted to review the chat from the outside.",
      "3. Reverse-search photos and the story.",
    ],
  },
  9: {
    ru: [
      "⚡ НЕ ПЛАТИТЕ ЗА «УДАЛЕНИЕ» И НЕ ВЕДИТЕ ПЕРЕГОВОРЫ",
      "",
      "Оплата не гарантирует удаления и часто приводит к новым угрозам.",
      "",
      "Сделайте сейчас:",
      "1. Сохраните ссылку на пост/профиль, скриншоты и время угроз.",
      "2. Если уже опубликовано — пишите в поддержку платформы с ссылкой.",
      "3. Не открывайте «ссылки для удаления» от угрожающего.",
    ],
    uz: [
      "⚡ «O'CHIRISH» UCHUN TO'LAMANG VA MUZOKARA QILMANG",
      "",
      "To'lov o'chirilishini kafolatlamaydi va ko'pincha yangi tahdidlarga olib keladi.",
      "",
      "Hozir qiling:",
      "1. Post/profil havolasi, skrinshotlar va tahdid vaqtlarini saqlang.",
      "2. Allaqachon e'lon qilingan bo'lsa — havola bilan platformaga yozing.",
      "3. Tahdid qiluvchi yuborgan «o'chirish havolalari»ni ochmang.",
    ],
    en: [
      "⚡ DO NOT PAY FOR “DELETION” OR NEGOTIATE",
      "",
      "Paying does not guarantee deletion and often leads to new threats.",
      "",
      "Do this now:",
      "1. Save the post/profile link, screenshots, and threat times.",
      "2. If it is already published, contact platform support with the link.",
      "3. Do not open “deletion links” from the person threatening you.",
    ],
  },
  10: {
    ru: [
      "⚡ ПОКАЖИ ПЕРЕПИСКУ ВЗРОСЛОМУ, КОТОРОМУ ДОВЕРЯЕШЬ",
      "",
      "Ты не виноват(а), и тебе не нужно разбираться одному.",
      "",
      "Сделайте сейчас:",
      "1. Подойди к взрослому рядом: родителю, родственнику или учителю.",
      "2. Не удаляй чат до скриншотов — взрослый поможет сохранить доказательства.",
      "3. Если угрожают разослать твои фото или переписку — не плати. Не отправляй новые фото, видео, документы или коды.",
      "",
      "Если первый взрослый не помогает — скажи другому.",
    ],
    uz: [
      "⚡ YOZISHMANI ISHONCHLI KATTAGA KO'RSAT",
      "",
      "Sen aybdor emassan va buni yolg'iz hal qilishing shart emas.",
      "",
      "Hozir qiling:",
      "1. Yoningdagi kattaga bor: ota-ona, qarindosh yoki o'qituvchi.",
      "2. Skrinshotgacha chatni o'chirma — katta odam dalillarni saqlashga yordam beradi.",
      "3. Rasm yoki yozishmalaringni tarqatish bilan qo‘rqitishsa, pul berma. Yangi rasm, video, hujjat yoki kod yuborma.",
      "",
      "Birinchi katta yordam bermasa — boshqasiga ayt.",
    ],
    en: [
      "⚡ SHOW THE CHAT TO AN ADULT YOU TRUST",
      "",
      "You are not to blame, and you do not have to handle this alone.",
      "",
      "Do this now:",
      "1. Go to an adult nearby: parent, relative, or teacher.",
      "2. Do not delete the chat before screenshots; an adult can help save evidence.",
      "3. If someone threatens to share your photos or messages, don’t pay. Don’t send more photos, videos, documents or codes.",
      "",
      "If the first adult does not help, tell another one.",
    ],
  },
  11: {
    ru: [
      "⚡ НЕ ПЕРЕВОДИТЕ ДЕНЬГИ ПО ГОЛОСУ",
      "",
      "Сейчас важно проверить не голос, а человека: голос могли подделать или переслать.",
      "",
      "Сделайте сейчас:",
      "1. Завершите звонок или голосовой чат.",
      "2. Перезвоните близкому сами по сохранённому номеру.",
      "3. Задайте кодовое слово или личный вопрос.",
      "",
      "Пока личность не подтверждена — не переводите деньги и не называйте коды.",
    ],
    uz: [
      "⚡ OVOZ BO'YICHA PUL YUBORMANG",
      "",
      "Hozir ovozni emas, odamni tekshirish kerak: ovoz soxtalashtirilgan yoki yuborilgan bo'lishi mumkin.",
      "",
      "Hozir qiling:",
      "1. Qo'ng'iroq yoki ovozli chatni tugating.",
      "2. Yaqiningizga saqlangan raqam orqali o'zingiz qo'ng'iroq qiling.",
      "3. Maxfiy so'z yoki shaxsiy savol bering.",
      "",
      "Shaxs tasdiqlanmaguncha pul yubormang va kod aytmang.",
    ],
    en: [
      "⚡ DO NOT SEND MONEY BASED ON VOICE",
      "",
      "The goal is not to trust the voice, but to verify the person: voice can be cloned or forwarded.",
      "",
      "Do this now:",
      "1. End the call or voice chat.",
      "2. Call the person yourself using a saved number.",
      "3. Ask a family code word or private question.",
      "",
      "Until identity is confirmed, do not send money or share codes.",
    ],
  },
  12: {
    ru: [
      "⚡ НЕ ПЛАТИТЕ ЗА РАБОТУ ИЛИ «ВЫВОД»",
      "",
      "Лёгкий доход часто используют как крючок: сначала обещают прибыль, потом просят депозит, комиссию или документы.",
      "",
      "Сделайте сейчас:",
      "1. Не отправляйте паспорт, карту, коды или фото документов.",
      "2. Не устанавливайте APK и не проходите KYC по ссылке из чата.",
      "3. Попросите юридическое название компании и договор.",
      "",
      "Пока нет договора и официального сайта — не платите.",
    ],
    uz: [
      "⚡ ISH YOKI «YECHISH» UCHUN TO'LAMANG",
      "",
      "Oson daromad ko'pincha tuzoq: avval foyda va'da qilinadi, keyin depozit, komissiya yoki hujjat so'raladi.",
      "",
      "Hozir qiling:",
      "1. Pasport, karta, kod yoki hujjat rasmini yubormang.",
      "2. APK o'rnatmang va chatdagi havola orqali KYC o'tmang.",
      "3. Kompaniyaning yuridik nomi va shartnomasini so'rang.",
      "",
      "Shartnoma va rasmiy sayt bo'lmaguncha to'lamang.",
    ],
    en: [
      "⚡ DO NOT PAY FOR WORK OR “WITHDRAWAL”",
      "",
      "Easy income is often the hook: first profit is promised, then a deposit, fee, or documents are requested.",
      "",
      "Do this now:",
      "1. Do not send passports, cards, codes, or document photos.",
      "2. Do not install APKs or pass KYC through a chat link.",
      "3. Ask for the legal company name and contract.",
      "",
      "Until there is a contract and official website, do not pay.",
    ],
  },
  13: {
    ru: [
      "⚡ НЕ ОПЛАЧИВАЙТЕ ПО ССЫЛКЕ ИЗ ЧАТА",
      "",
      "Доставка, пополнение, возврат или «маленькая комиссия» часто ведут к краже карты.",
      "",
      "Сделайте сейчас:",
      "1. Откройте сервис только через официальное приложение или сайт.",
      "2. Не вводите SMS-код, PIN, CVV или полный номер карты.",
      "3. Если уже ввели данные — заблокируйте карту.",
      "",
      "Ссылку/скрин следующего экрана можно прислать на проверку.",
    ],
    uz: [
      "⚡ CHATDAGI HAVOLA ORQALI TO'LAMANG",
      "",
      "Yetkazish, to'lov, qaytarish yoki «kichik komissiya» ko'pincha kartani o'g'irlashga olib boradi.",
      "",
      "Hozir qiling:",
      "1. Servisni faqat rasmiy ilova yoki sayt orqali oching.",
      "2. SMS-kod, PIN, CVV yoki to'liq karta raqamini kiritmang.",
      "3. Ma'lumot kiritgan bo'lsangiz — kartani bloklang.",
      "",
      "Havola/keyingi ekran skrinini tekshiruvga yuborishingiz mumkin.",
    ],
    en: [
      "⚡ DO NOT PAY THROUGH A CHAT LINK",
      "",
      "Delivery, top-up, refund, or a “small fee” often leads to card theft.",
      "",
      "Do this now:",
      "1. Open the service only through the official app or website.",
      "2. Do not enter SMS codes, PINs, CVVs, or a full card number.",
      "3. If you already entered details, block the card.",
      "",
      "You can send the link/next screen screenshot for checking.",
    ],
  },
  14: {
    ru: [
      "⚡ НЕ ПОДКЛЮЧАЙТЕ WALLET И НЕ ВВОДИТЕ SEED-ФРАЗУ",
      "",
      "NFT, Stars, TON-бонусы и airdrop часто ведут к wallet connect, seed-фразе или «комиссии за вывод».",
      "",
      "Сделайте сейчас:",
      "1. Не вводите seed-фразу, приватный ключ или Telegram-код.",
      "2. Не подключайте кошелёк к ссылке из чата.",
      "3. Если seed уже ввели — перенесите активы в новый кошелёк с чистого устройства.",
      "",
      "Сохраните ссылку и адрес кошелька, если деньги уже ушли.",
    ],
    uz: [
      "⚡ WALLET ULAMANG VA SEED-FRAZA KIRITMANG",
      "",
      "NFT, Stars, TON bonuslari va airdrop ko'pincha wallet connect, seed-fraza yoki «yechish komissiyasi»ga olib boradi.",
      "",
      "Hozir qiling:",
      "1. Seed-fraza, maxfiy kalit yoki Telegram-kodni kiritmang.",
      "2. Hamyonni chatdagi havolaga ulamang.",
      "3. Seed kiritilgan bo'lsa — aktivlarni toza qurilmadan yangi hamyonga o'tkazing.",
      "",
      "Pul ketgan bo'lsa, havola va hamyon manzilini saqlang.",
    ],
    en: [
      "⚡ DO NOT CONNECT WALLET OR ENTER A SEED PHRASE",
      "",
      "NFTs, Stars, TON bonuses, and airdrops often lead to wallet connect, seed phrases, or a “withdrawal fee”.",
      "",
      "Do this now:",
      "1. Do not enter a seed phrase, private key, or Telegram code.",
      "2. Do not connect a wallet to a chat link.",
      "3. If a seed was entered, move assets to a new wallet from a clean device.",
      "",
      "Save the link and wallet address if money was already sent.",
    ],
  },
  15: {
    ru: [
      "⚡ НЕ ПЛАТИТЕ «КОМИССИЮ ЗА ВЫПЛАТУ»",
      "",
      "Госвыплаты и гранты часто подделывают: обещают компенсацию, а потом просят карту, код или предоплату.",
      "",
      "Сделайте сейчас:",
      "1. Открывайте услугу только через официальный сайт или приложение.",
      "2. Не вводите SMS-код, CVV, PIN или Telegram-код.",
      "3. Не отправляйте паспорт/ID в чат без проверки источника.",
      "",
      "Если ввели карту или код — заблокируйте карту/онлайн-банк.",
    ],
    uz: [
      "⚡ «TO'LOV KOMISSIYASI»NI TO'LAMANG",
      "",
      "Davlat to'lovlari va grantlar ko'pincha soxtalashtiriladi: kompensatsiya va'da qilinadi, keyin karta, kod yoki oldindan to'lov so'raladi.",
      "",
      "Hozir qiling:",
      "1. Xizmatni faqat rasmiy sayt yoki ilova orqali oching.",
      "2. SMS-kod, CVV, PIN yoki Telegram-kodni kiritmang.",
      "3. Manbani tekshirmasdan pasport/IDni chatga yubormang.",
      "",
      "Karta yoki kod kiritgan bo'lsangiz — karta/onlayn-bankni bloklang.",
    ],
    en: [
      "⚡ DO NOT PAY A “BENEFIT FEE”",
      "",
      "Government benefits and grants are often faked: compensation is promised, then card data, a code, or prepayment is requested.",
      "",
      "Do this now:",
      "1. Open the service only through the official site or app.",
      "2. Do not enter SMS codes, CVVs, PINs, or Telegram codes.",
      "3. Do not send passport/ID photos in chat before verifying the source.",
      "",
      "If you entered a card or code, block the card/online banking.",
    ],
  },
};

/**
 * Build the detailed text for a single panic scenario (by ID).
 * Returns the scenario title + full steps + disclaimer, pulling numbers from
 * the verified-contacts module. Used when the user explicitly asks for all steps.
 */
export function buildDetailedPanicScenarioText(id: PanicScenarioId, lang: Lang): string {
  const contacts = getEmergencyContacts();
  const scenarios = buildScenarios(contacts);
  const scenario = scenarios[id - 1]; // 1-indexed → 0-indexed

  const parts: string[] = [scenario.title[lang], ""];
  for (const step of withScenarioHumanCue(scenario.steps[lang], id, lang)) {
    parts.push(step);
  }
  parts.push("");
  parts.push(DISCLAIMER[lang]);

  return parts.join("\n");
}

/**
 * Build the compact first card for a panic scenario.
 *
 * The full checklist stays available through `panicctx:full`; the first screen is
 * intentionally short for stressed users.
 */
export function buildPanicScenarioText(
  id: PanicScenarioId,
  lang: Lang,
  options: PanicScenarioTextOptions = {},
): string {
  if (id === 6) {
    const context = options.liveCallContext ?? "generic";
    return [PANIC_MENU_TITLES[id][lang], "", ...buildLiveCallCompactCard(lang, context)].join("\n");
  }
  const compact = COMPACT_PANIC_CARDS[id]?.[lang];
  if (!compact) return buildDetailedPanicScenarioText(id, lang);
  const transferHint =
    id === 3 && !options.hideTransferMenuHint
      ? [
          "",
          {
            ru: "Полный план и контакты — в кнопках ниже.",
            uz: "To'liq reja va kontaktlar — pastdagi tugmalarda.",
            en: "Full plan and contacts are in the buttons below.",
          }[lang],
        ]
      : [];
  return [PANIC_MENU_TITLES[id][lang], "", ...compact, ...transferHint].join("\n");
}

function mdBold(text: string): string {
  return `*${escapeMarkdownV2(text)}*`;
}

function mdQuoteBold(text: string): string {
  return `>*${escapeMarkdownV2(text)}*`;
}

function getBankCodeQuickContactLines(lang: Lang): string[] {
  const uzcardShort = VERIFIED_CONTACTS.find(
    (c) => c.orgType === "payment_system" && c.normalized === "1257",
  );
  const uzcardPhone = VERIFIED_CONTACTS.find(
    (c) => c.orgType === "payment_system" && c.normalized === "+998712002828",
  );
  const humoPhone = VERIFIED_CONTACTS.find(
    (c) => c.orgType === "payment_system" && c.normalized === "+998788888585",
  );
  const police = VERIFIED_CONTACTS.find((c) => c.normalized === "102");

  const lines: string[] = [];
  // Use normalized E.164 (`+998712002828`) for full phone numbers so Telegram
  // Android auto-links them as tappable dialer links in standard sendMessage.
  const uzcardNumbers = [uzcardShort?.display, uzcardPhone?.normalized].filter(Boolean).join(", ");
  if (uzcardNumbers) {
    const uzcardName = uzcardShort?.org[lang] ?? uzcardPhone?.org[lang] ?? "UZCARD";
    lines.push(`${uzcardName} — ${uzcardNumbers}`);
  }
  if (humoPhone) {
    lines.push(`${humoPhone.org[lang]} — ${humoPhone.normalized}`);
  }
  if (police) {
    lines.push(`${police.org[lang]} — ${police.display}`);
  }
  return lines;
}

/**
 * Formatted MarkdownV2 card for the active live-call screen ("Мне сейчас звонят").
 * Uses standard Telegram sendMessage formatting (bold + native blockquote + blank
 * lines for breathing room) so it renders reliably on older Android clients too.
 */
export function formatLiveCallActiveCard(lang: Lang): string {
  const copy: Record<
    Lang,
    { title: string; intro: string; phrase: string; action: string; warning: string }
  > = {
    ru: {
      title: "Мне сейчас звонят",
      intro: "Скажите:",
      phrase: "Я перезвоню по официальному номеру.",
      action: "Положите трубку.",
      warning: "Не называйте коды, PIN, CVV и не переводите деньги.",
    },
    uz: {
      title: "Hozir qo'ng'iroq qilishyapti",
      intro: "Shunday deng:",
      phrase: "Rasmiy raqamga o'zim qo'ng'iroq qilaman.",
      action: "Go'shakni qo'ying.",
      warning: "Kod, PIN, CVV aytmang va pul o'tkazmang.",
    },
    en: {
      title: "Someone is calling me now",
      intro: "Say:",
      phrase: "I'll call back using the official number.",
      action: "Hang up.",
      warning: "Don't share codes, PIN, CVV, or transfer money.",
    },
  };
  const c = copy[lang];
  return [
    mdBold(c.title),
    "",
    escapeMarkdownV2(c.intro),
    "",
    mdQuoteBold(c.phrase),
    "",
    `${mdBold(c.action)} ${escapeMarkdownV2(c.warning)}`,
  ].join("\n");
}

function formatBankCodeEmergencyCard(lang: Lang): string {
  const c = BANK_CODE_COPY[lang];
  return [
    mdBold(c.title),
    "",
    `>${mdBold(c.call)}`,
    `>${escapeMarkdownV2(c.source)}`,
    `>${escapeMarkdownV2(c.say)}`,
    "",
    mdBold(c.after),
    escapeMarkdownV2("1. " + c.check),
    escapeMarkdownV2("2. " + c.keep),
  ].join("\n");
}

function stripLeadingDecorEmoji(line: string): string {
  return line
    .replace(/^(?:[\p{Emoji_Presentation}\p{Extended_Pictographic}]\uFE0F?\s*)+/u, "")
    .trim();
}

const PRESERVED_UPPER_TOKENS: ReadonlyArray<[RegExp, string]> = [
  [/\btelegram\b/giu, "Telegram"],
  [/\btelegramga\b/giu, "Telegramga"],
  [/\bapk\b/giu, "APK"],
  [/\bsms\b/giu, "SMS"],
  [/\botp\b/giu, "OTP"],
  [/\bpin\b/giu, "PIN"],
  [/\bcvv\b/giu, "CVV"],
  [/\bton\b/giu, "TON"],
  [/\bwallet\b/giu, "Wallet"],
  [/\bseed\b/giu, "seed"],
  [/\bqr\b/giu, "QR"],
  [/\bai\b/giu, "AI"],
  [/\buzcert\b/giu, "UZCERT"],
  [/\buzcard\b/giu, "UZCARD"],
  [/\bhumo\b/giu, "HUMO"],
];

function calmActionHeadline(rawLine: string): string {
  const cleaned = stripLeadingDecorEmoji(rawLine);
  const letters = cleaned.replace(/[^\p{L}]/gu, "");
  if (!letters) return cleaned;
  // Convert shouting ALL CAPS lines to calm sentence case while preserving acronyms.
  const isAllCaps = letters === letters.toUpperCase() && letters !== letters.toLowerCase();
  if (!isAllCaps) return cleaned;

  let sentence = cleaned.toLowerCase();
  // Capitalize the first alphabetic character (keeping leading quotes like «).
  sentence = sentence.replace(/\p{L}/u, (ch) => ch.toUpperCase());
  for (const [pattern, replacement] of PRESERVED_UPPER_TOKENS) {
    sentence = sentence.replace(pattern, replacement);
  }
  return /[.!?»”]$/.test(sentence) ? sentence : `${sentence}.`;
}

function linkifyUzPhoneNumbers(line: string): string {
  // Normalize "+998 71 203-00-23" → "+998712030023" so Telegram Android makes it clickable.
  return line.replace(/\+998(?:[\s-]?\d){9}/g, (match) => match.replace(/[\s-]+/g, ""));
}

/**
 * Format a panic scenario card as ready-to-send MarkdownV2 text.
 * Every scenario uses the same calm 1-box crisis hierarchy: bold title, a single
 * focused top blockquote with the #1 immediate step + brief reassurance, then
 * normal-size numbered steps below (zero ALL CAPS shouting, zero ASCII dividers).
 */
export function formatPanicScenarioCard(
  id: PanicScenarioId,
  lang: Lang,
  options: PanicScenarioTextOptions = {},
): string {
  if (id === 1) {
    return formatBankCodeEmergencyCard(lang);
  }
  const paragraphs = buildPanicScenarioText(id, lang, options)
    .split("\n\n")
    .map((block) => block.trim())
    .filter(Boolean);
  if (paragraphs.length < 2) {
    return escapeMarkdownV2(buildPanicScenarioText(id, lang, options));
  }

  const title = stripLeadingDecorEmoji(paragraphs[0]!);
  const firstAction = calmActionHeadline(paragraphs[1]!);
  const rest = paragraphs.slice(2);

  // Pull the immediate 1-paragraph reassurance cue into the same single top box.
  let cue: string | null = null;
  let bodyParagraphs = rest;
  if (rest.length > 0 && !rest[0]!.includes("\n") && !rest[0]!.endsWith(":")) {
    cue = rest[0]!;
    bodyParagraphs = rest.slice(1);
  }

  const quoteLines = [`>${mdBold(firstAction)}`];
  if (cue) quoteLines.push(`>${escapeMarkdownV2(cue)}`);

  const formattedBody = bodyParagraphs.map((block) => {
    const lines = block.split("\n");
    if (lines.length > 1 && lines[0]!.trim().endsWith(":")) {
      const heading = lines[0]!.trim().replace(/:$/, "");
      return [mdBold(heading), ...lines.slice(1).map((l) => escapeMarkdownV2(l))].join("\n");
    }
    return lines.map((l) => escapeMarkdownV2(l)).join("\n");
  });

  return [mdBold(title), quoteLines.join("\n"), ...formattedBody].join("\n\n");
}

/**
 * Format secondary emergency detail screens (`contacts`, `script`, `more`, `full`)
 * in the same calm MarkdownV2 hierarchy with clickable E.164 phone numbers and
 * a single focused blockquote for verbatim scripts or primary next steps.
 */
export function formatEmergencyFollowUpCard(
  action: EmergencyFollowUpAction,
  panicId: PanicScenarioId,
  lang: Lang,
  options: EmergencyFollowUpTextOptions = {},
): string {
  const raw = buildEmergencyFollowUpText(action, panicId, lang, options);
  const rawParagraphs = raw
    .split("\n\n")
    .map((p) =>
      p
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !/^[━─┈]{3,}$/u.test(line))
        .join("\n"),
    )
    .filter(Boolean);

  if (rawParagraphs.length === 0) return escapeMarkdownV2(raw);

  const title = stripLeadingDecorEmoji(rawParagraphs[0]!);
  const body = rawParagraphs.slice(1);
  const parts: string[] = [mdBold(title)];

  let usedQuote = false;
  for (let i = 0; i < body.length; i++) {
    const block = body[i]!;
    const lines = block.split("\n").map((l) => linkifyUzPhoneNumbers(l));

    // Highlight the single primary quote/phrase on `script`, `contacts` (panic:1), or first step on `more` (post-hangup).
    if (!usedQuote && action === "script" && /^[«“]/u.test(lines[0]!.trim())) {
      usedQuote = true;
      parts.push(lines.map((l) => `>${mdBold(l.trim())}`).join("\n"));
      continue;
    }

    if (!usedQuote && action === "contacts" && [1, 2, 3, 4, 6].includes(panicId) && i === 0) {
      usedQuote = true;
      parts.push(
        lines
          .map((l, idx) =>
            isBankIncident(panicId) && idx === 0 ? `>${mdBold(l)}` : `>${escapeMarkdownV2(l)}`,
          )
          .join("\n"),
      );
      continue;
    }

    if (!usedQuote && action === "more" && i === 0) {
      usedQuote = true;
      parts.push(
        lines.map((l, idx) => (idx === 0 ? `>${mdBold(l)}` : `>${escapeMarkdownV2(l)}`)).join("\n"),
      );
      continue;
    }

    if (action === "full" && i === 0) {
      parts.push(`>${mdBold(calmActionHeadline(lines[0]!))}`);
      continue;
    }

    const firstLine = lines[0]!.trim();
    const cleanedFirst = stripLeadingDecorEmoji(firstLine);
    const isShortHeading =
      lines.length > 1 &&
      cleanedFirst.length <= 54 &&
      (cleanedFirst.endsWith(":") ||
        cleanedFirst === BANK_CODE_COPY[lang].other ||
        /^(?:Все срочные шаги|Barcha shoshilinch qadamlar|All urgent steps)$/u.test(cleanedFirst));

    if (isShortHeading) {
      parts.push(
        [
          mdBold(cleanedFirst.replace(/:$/, "")),
          ...lines.slice(1).map((l) => escapeMarkdownV2(l)),
        ].join("\n"),
      );
      continue;
    }

    if (
      lines.length === 1 &&
      cleanedFirst.length <= 48 &&
      (cleanedFirst.endsWith(":") ||
        /^(?:Все срочные шаги|Barcha shoshilinch qadamlar|All urgent steps)$/u.test(cleanedFirst))
    ) {
      parts.push(mdBold(cleanedFirst.replace(/:$/, "")));
      continue;
    }

    parts.push(lines.map((l) => escapeMarkdownV2(l)).join("\n"));
  }

  return parts.join("\n\n");
}

function withScenarioHumanCue(steps: string[], id: PanicScenarioId, lang: Lang): string[] {
  const cue = SCENARIO_HUMAN_CUES[id]?.[lang];
  if (!cue || steps.length === 0) return steps;

  const [firstAction, ...rest] = steps;
  return [firstAction, "", cue, ...rest];
}

/** Parse a panic callback_data ("panic:1" → 1, "panic:more"/"panic:back" → null for ID, handle separately). */
export function parsePanicCallback(data: string): PanicScenarioId | null {
  if (!data.startsWith(PANIC_CB_PREFIX)) return null;
  const suffix = data.slice(PANIC_CB_PREFIX.length);
  if (suffix === "more" || suffix === "more2" || suffix === "back" || suffix === "back2")
    return null;
  const n = Number(suffix);
  if (Number.isInteger(n) && isPanicScenarioId(n)) return n;
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// PANIC KEYBOARD PAGINATION — split scenarios into short pages.
// ═══════════════════════════════════════════════════════════════════════════

const PANIC_PAGE_FORWARD_LABELS: Record<1 | 2, Record<Lang, string>> = {
  1: {
    ru: "Другие ситуации →",
    uz: "Boshqa vaziyatlar →",
    en: "Other situations →",
  },
  2: {
    ru: "Ещё ситуации →",
    uz: "Yana vaziyatlar →",
    en: "More situations →",
  },
};

const PANIC_PAGE_BACK_LABELS: Record<2 | 3, Record<Lang, string>> = {
  2: {
    ru: "← Назад",
    uz: "← Orqaga",
    en: "← Back",
  },
  3: {
    ru: "← Назад",
    uz: "← Orqaga",
    en: "← Back",
  },
};

function panicScenarioIdsForPage(page: PanicMenuPage): PanicScenarioId[] {
  return PANIC_SCENARIO_IDS.filter((id) => panicScenarioProfileConfig(id).menuPage === page);
}

function panicScenarioButton(id: PanicScenarioId, lang: Lang): InlineKeyboard[number][number] {
  return {
    text: PANIC_MENU_TITLES[id][lang],
    callback_data: `${PANIC_CB_PREFIX}${id}`,
  };
}

function panicScenarioRows(page: PanicMenuPage, lang: Lang): InlineKeyboard {
  const ids = panicScenarioIdsForPage(page);
  const rows: InlineKeyboard = [];
  for (let i = 0; i < ids.length; i += 2) {
    rows.push(ids.slice(i, i + 2).map((id) => panicScenarioButton(id, lang)));
  }
  return rows;
}

/**
 * Build panic keyboard page 1: scenarios 1–6 (2 per row) + "Другие ситуации" button.
 * This is the default page shown on `/panic`.
 */
export function buildPanicKeyboardPage1(lang: Lang): InlineKeyboard {
  const rows = panicScenarioRows(1, lang);
  rows.push([
    { text: PANIC_PAGE_FORWARD_LABELS[1][lang], callback_data: `${PANIC_CB_PREFIX}more` },
  ]);
  return rows;
}

/**
 * Build panic keyboard page 2: scenarios 7–11 (2 per row) + next/back buttons.
 * Shown when user taps "Другие ситуации".
 */
export function buildPanicKeyboardPage2(lang: Lang): InlineKeyboard {
  const rows = panicScenarioRows(2, lang);
  rows.push([
    { text: PANIC_PAGE_FORWARD_LABELS[2][lang], callback_data: `${PANIC_CB_PREFIX}more2` },
  ]);
  rows.push([{ text: PANIC_PAGE_BACK_LABELS[2][lang], callback_data: `${PANIC_CB_PREFIX}back` }]);
  return rows;
}

/**
 * Build panic keyboard page 3: scenarios 12–15 + "← Назад" button.
 * This page keeps newer promo/payment scam cases out of the first emergency screen.
 */
export function buildPanicKeyboardPage3(lang: Lang): InlineKeyboard {
  const rows = panicScenarioRows(3, lang);
  rows.push([{ text: PANIC_PAGE_BACK_LABELS[3][lang], callback_data: `${PANIC_CB_PREFIX}back2` }]);
  return rows;
}

/** callback_data prefix for live-call copilot buttons. */
export const LIVE_CALL_CB_PREFIX = "livecall:";

/** Live call copilot button actions. */
export type LiveCallAction = "hangup" | "what_to_say" | "call_bank" | "sent_code" | "tell_family";

/** Parse a live-call callback. */
export function parseLiveCallCallback(data: string): LiveCallAction | null {
  if (!data.startsWith(LIVE_CALL_CB_PREFIX)) return null;
  const action = data.slice(LIVE_CALL_CB_PREFIX.length);
  const valid: LiveCallAction[] = [
    "hangup",
    "what_to_say",
    "call_bank",
    "sent_code",
    "tell_family",
  ];
  return valid.includes(action as LiveCallAction) ? (action as LiveCallAction) : null;
}

export function buildLiveCallActiveKeyboard(lang: Lang): InlineKeyboard {
  return [
    [
      {
        text: bt("btn_live_hangup", lang),
        callback_data: `${LIVE_CALL_CB_PREFIX}hangup`,
        style: "success",
      },
    ],
    [
      {
        text: bt("btn_live_sent_code", lang),
        callback_data: `${LIVE_CALL_CB_PREFIX}sent_code`,
        style: "danger",
      },
      {
        text: bt("btn_live_tell_family", lang),
        callback_data: `${LIVE_CALL_CB_PREFIX}tell_family`,
        style: "primary",
      },
    ],
    newCheckRow(lang),
  ];
}

export function buildLiveCallPhraseKeyboard(lang: Lang): InlineKeyboard {
  return [
    [
      {
        text: bt("btn_live_hangup", lang),
        callback_data: `${LIVE_CALL_CB_PREFIX}hangup`,
        style: "success",
      },
    ],
    [
      {
        text: bt("btn_live_tell_family", lang),
        callback_data: `${LIVE_CALL_CB_PREFIX}tell_family`,
        style: "primary",
      },
    ],
    newCheckRow(lang),
  ];
}

// ═══════════════════════════════════════════════════════════════════════════
// EMERGENCY COPILOT V2 — contextual follow-up after panic scenarios
// ═══════════════════════════════════════════════════════════════════════════

export const PANIC_CONTEXT_CB_PREFIX = "panicctx:";

export type EmergencyFollowUpAction =
  | "more"
  | "contacts"
  | "script"
  | "trusted_person"
  | "full"
  | "numbers";

export interface EmergencyContextData {
  lastPanicId?: unknown;
  lastPanicAt?: unknown;
}

export interface EmergencyFollowUpMatch {
  action: EmergencyFollowUpAction;
  panicId: PanicScenarioId;
}

export interface PanicContextCallbackMatch {
  action: EmergencyFollowUpAction;
  panicId: PanicScenarioId | null;
}

const PANIC_CONTEXT_TTL_MS = 2 * 60 * 60 * 1000;

const FOLLOWUP_URL_RE =
  /(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:uz|com|net|org|ru|io|app|site|info|me|online|xyz|top|shop|click|bank)\b)/i;
const FOLLOWUP_PHONE_RE = /(?:\+?\d[\d\s().-]{6,}\d)/;
const FOLLOWUP_TELEGRAM_RE = /(?:t\.me\/|telegram\.me\/|@[a-zA-Z0-9_]{3,})/i;
const FOLLOWUP_APK_LINK_RE = /(?:https?:\/\/\S+\.apk\b|\b\S+\.apk\b)/i;
const FOLLOWUP_SECRET_RE =
  /(?:(?<![\p{L}\p{N}_])(?:otp|sms|смс|код|pin|пин|cvv|cvc|пароль|password)(?![\p{L}\p{N}_])[^\d\n]{0,20}\d{3,8}\b|\b\d{3,8}\b[^\n]{0,20}(?<![\p{L}\p{N}_])(?:otp|sms|смс|код|pin|пин|cvv|cvc)(?![\p{L}\p{N}_]))/iu;
const FOLLOWUP_LONG_TEXT_LIMIT = 220;

const FOLLOWUP_BUTTONS: Record<EmergencyFollowUpAction | "voice", Record<Lang, string>> = {
  numbers: {
    ru: "Показать номера банков и служб",
    uz: "Bank va xizmat raqamlari",
    en: "Bank and service numbers",
  },
  more: { ru: "Что дальше", uz: "Keyingi qadam", en: "Next step" },
  contacts: { ru: "Где взять номер", uz: "Raqamni topish", en: "Find the number" },
  script: { ru: "Готовая фраза", uz: "Tayyor jumla", en: "Ready phrase" },
  trusted_person: {
    ru: "Позвать близкого",
    uz: "Yaqinni chaqirish",
    en: "Alert family",
  },
  voice: {
    ru: "Слушать совет",
    uz: "Maslahatni tinglash",
    en: "Listen to advice",
  },
  full: {
    ru: "Все срочные шаги",
    uz: "Barcha shoshilinch qadamlar",
    en: "All urgent steps",
  },
};

function normalizeFollowUpText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[’‘`]/g, "'")
    .replace(/ё/g, "е")
    .replace(/Ё/g, "Е")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("ru");
}

function hasRiskPayloadForFollowUp(text: string): boolean {
  const normalized = normalizeFollowUpText(text);
  return (
    normalized.length > FOLLOWUP_LONG_TEXT_LIMIT ||
    FOLLOWUP_URL_RE.test(normalized) ||
    FOLLOWUP_PHONE_RE.test(normalized) ||
    FOLLOWUP_TELEGRAM_RE.test(normalized) ||
    FOLLOWUP_APK_LINK_RE.test(normalized) ||
    FOLLOWUP_SECRET_RE.test(normalized)
  );
}

export function asPanicScenarioId(value: unknown): PanicScenarioId | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && isPanicScenarioId(n) ? n : null;
}

function isRecentPanicContext(context: EmergencyContextData, now: Date): boolean {
  const id = asPanicScenarioId(context.lastPanicId);
  if (id === null || typeof context.lastPanicAt !== "string") return false;
  const timestamp = Date.parse(context.lastPanicAt);
  if (!Number.isFinite(timestamp)) return false;
  const age = now.getTime() - timestamp;
  return age >= 0 && age <= PANIC_CONTEXT_TTL_MS;
}

export function hasRecentEmergencyContext(
  context: EmergencyContextData,
  now: Date = new Date(),
): boolean {
  return isRecentPanicContext(context, now);
}

export function withPanicContextData<T extends object>(
  existing: T | undefined,
  panicId: PanicScenarioId,
  now: Date = new Date(),
): T & { lastPanicId: PanicScenarioId; lastPanicAt: string } {
  return {
    ...(existing ?? ({} as T)),
    lastPanicId: panicId,
    lastPanicAt: now.toISOString(),
  };
}

const VALID_PANIC_CONTEXT_ACTIONS: EmergencyFollowUpAction[] = [
  "more",
  "contacts",
  "script",
  "trusted_person",
  "full",
];

function panicContextCallback(action: EmergencyFollowUpAction, panicId?: PanicScenarioId): string {
  return panicId == null
    ? `${PANIC_CONTEXT_CB_PREFIX}${action}`
    : `${PANIC_CONTEXT_CB_PREFIX}${panicId}:${action}`;
}

function panicVoiceOutCallback(
  panicId?: PanicScenarioId,
  action?: EmergencyFollowUpAction,
): string {
  if (panicId == null) return "voiceout:panic";
  return action == null ? `voiceout:panic:${panicId}` : `voiceout:panic:${panicId}:${action}`;
}

export function parsePanicContextCallbackData(data: string): PanicContextCallbackMatch | null {
  // The directory is only available on cards which offer it.
  for (const id of [3, 4, 6] as const) {
    if (data === panicContextCallback("numbers", id)) return { action: "numbers", panicId: id };
  }
  if (!data.startsWith(PANIC_CONTEXT_CB_PREFIX)) return null;
  const payload = data.slice(PANIC_CONTEXT_CB_PREFIX.length);
  const parts = payload.split(":");

  if (parts.length === 1) {
    const action = parts[0] as EmergencyFollowUpAction;
    return VALID_PANIC_CONTEXT_ACTIONS.includes(action) ? { action, panicId: null } : null;
  }

  if (parts.length === 2) {
    const panicId = asPanicScenarioId(parts[0]);
    const action = parts[1] as EmergencyFollowUpAction;
    return panicId !== null && VALID_PANIC_CONTEXT_ACTIONS.includes(action)
      ? { action, panicId }
      : null;
  }

  return null;
}

export function parsePanicContextCallback(data: string): EmergencyFollowUpAction | null {
  return parsePanicContextCallbackData(data)?.action ?? null;
}

export function classifyEmergencyFollowUp(
  text: string,
  context: EmergencyContextData,
  now: Date = new Date(),
): EmergencyFollowUpMatch | null {
  if (!isRecentPanicContext(context, now)) return null;
  if (hasRiskPayloadForFollowUp(text)) return null;

  const panicId = asPanicScenarioId(context.lastPanicId);
  if (panicId === null) return null;
  const normalized = normalizeFollowUpText(text);
  if (!normalized) return null;

  // Typing the button label should open the same screen as pressing it.
  if (
    (panicId === 1 || panicId === 3) &&
    Object.values(BANK_CODE_COPY).some((c) => normalizeFollowUpText(c.button) === normalized)
  ) {
    return { action: "contacts", panicId };
  }
  if (
    isBankIncident(panicId) &&
    Object.values(BANK_CODE_COPY).some((c) => normalizeFollowUpText(c.other) === normalized)
  ) {
    return { action: "numbers", panicId };
  }
  if (
    (isBankIncident(panicId) || panicId === 14) &&
    Object.values(FOLLOWUP_CONTACT_LABELS[contactButtonKind(panicId)]).some(
      (label) => normalizeFollowUpText(label) === normalized,
    )
  ) {
    return { action: "contacts", panicId };
  }
  if (
    panicId === 6 &&
    Object.values(FOLLOWUP_BUTTONS.numbers).some(
      (label) => normalizeFollowUpText(label) === normalized,
    )
  ) {
    return { action: "numbers", panicId };
  }
  if (
    panicId === 6 &&
    Object.values(FOLLOWUP_BUTTONS.full).some(
      (label) => normalizeFollowUpText(label) === normalized,
    )
  ) {
    return { action: "full", panicId };
  }

  for (const action of ["more", "contacts", "script", "trusted_person"] as const) {
    if (
      Object.values(FOLLOWUP_BUTTONS[action]).some(
        (label) => normalizeFollowUpText(label) === normalized,
      )
    )
      return { action, panicId };
  }
  const action = explicitSosRequest(text);
  return action ? { action, panicId } : null;
}

function followUpProfile(panicId: PanicScenarioId): PanicFollowUpProfile {
  return panicScenarioProfileConfig(panicId).profile;
}

const FOLLOWUP_CONTACT_LABELS: Record<FollowUpContactButtonKind, Record<Lang, string>> = {
  safe_callback: FOLLOWUP_BUTTONS.contacts,
  help_directory: {
    ru: "Куда обратиться",
    uz: "Qayerga murojaat",
    en: "Where to get help",
  },
  pause_review: {
    ru: "Проверить с близким",
    uz: "Yaqin bilan tekshirish",
    en: "Check with family",
  },
  voice_verify: {
    ru: "Проверить голос",
    uz: "Ovozni tekshirish",
    en: "Verify voice",
  },
  telegram_recovery: {
    ru: "Вернуть аккаунт",
    uz: "Akkauntni qaytarish",
    en: "Recover account",
  },
  official_channel: {
    ru: "Официальный канал",
    uz: "Rasmiy kanal",
    en: "Official channel",
  },
  wallet_safety: {
    ru: "Защитить кошелёк",
    uz: "Hamyonni himoyalash",
    en: "Protect wallet",
  },
  source_check: {
    ru: "Проверить источник",
    uz: "Manbani tekshirish",
    en: "Verify source",
  },
};

function contactButtonKind(panicId?: PanicScenarioId): FollowUpContactButtonKind {
  if (panicId == null) return "safe_callback";
  return panicScenarioProfileConfig(panicId).contactButtonKind;
}

function contactsButtonText(lang: Lang, panicId?: PanicScenarioId): string {
  return FOLLOWUP_CONTACT_LABELS[contactButtonKind(panicId)][lang];
}

function shouldPrioritizeTrustedHelp(panicId?: PanicScenarioId): panicId is PanicScenarioId {
  if (panicId == null) return false;
  return panicScenarioProfileConfig(panicId).familyFirst === true;
}

type EmergencyFollowUpKeyboardOptions = {
  includeVoice?: boolean;
  voiceAction?: EmergencyFollowUpAction;
  relatedRows?: InlineKeyboard;
};

export function buildLiveCallPostHangupKeyboard(
  lang: Lang,
  options: EmergencyFollowUpKeyboardOptions = {},
): InlineKeyboard {
  // The call is already over — keep focus on verifying via official contacts,
  // calling family, or opening full urgent steps (historical `script` callback stays routable).
  const keyboard: InlineKeyboard = [
    [
      {
        text: contactsButtonText(lang, 6),
        callback_data: panicContextCallback("contacts", 6),
        style: "success",
      },
    ],
    [
      {
        text: FOLLOWUP_BUTTONS.trusted_person[lang],
        callback_data: "family:notify",
        style: "primary",
      },
      { text: FOLLOWUP_BUTTONS.full[lang], callback_data: panicContextCallback("full", 6) },
    ],
  ];
  if (options.includeVoice !== false) {
    keyboard.push([
      {
        text: FOLLOWUP_BUTTONS.voice[lang],
        callback_data: panicVoiceOutCallback(6, options.voiceAction),
      },
    ]);
  }
  return [...keyboard, newCheckRow(lang)];
}

export function buildEmergencyFollowUpKeyboard(
  lang: Lang,
  panicId?: PanicScenarioId,
  options: EmergencyFollowUpKeyboardOptions = {},
): InlineKeyboard {
  if (panicId === 6) return buildLiveCallPostHangupKeyboard(lang, options);
  const related = options.relatedRows ?? [];
  if (panicId === 1 || panicId === 3) {
    // A transfer always leads with the bank and a trusted person, even if
    // another action has also been confirmed in the same incident.
    const keyboard: InlineKeyboard = [
      ...(panicId === 1 ? related : []),
      [
        {
          text: bankContactButtonLabel(lang),
          callback_data: panicContextCallback("contacts", panicId),
          style: "success",
        },
      ],
      [
        {
          text: FOLLOWUP_BUTTONS.trusted_person[lang],
          callback_data: "family:notify",
          style: "primary",
        },
      ],
    ];
    const full = [
      { text: FOLLOWUP_BUTTONS.full[lang], callback_data: panicContextCallback("full", panicId) },
    ];
    if (panicId === 3) {
      keyboard.push(...related, [
        { text: FOLLOWUP_BUTTONS.more[lang], callback_data: panicContextCallback("more", panicId) },
        {
          text: FOLLOWUP_BUTTONS.script[lang],
          callback_data: panicContextCallback("script", panicId),
        },
      ]);
    } else {
      // The code card already contains its script and immediate steps.
      keyboard.push(full);
    }
    if (options.includeVoice !== false)
      keyboard.push([
        {
          text: FOLLOWUP_BUTTONS.voice[lang],
          callback_data: panicVoiceOutCallback(panicId, options.voiceAction),
        },
      ]);
    if (panicId === 3) keyboard.push(full);
    return [...keyboard, newCheckRow(lang)];
  }

  const firstRow: InlineKeyboard[number] = shouldPrioritizeTrustedHelp(panicId)
    ? [
        {
          text: FOLLOWUP_BUTTONS.trusted_person[lang],
          callback_data: "family:notify",
          style: "primary",
        },
        {
          text: contactsButtonText(lang, panicId),
          callback_data: panicContextCallback("contacts", panicId),
          style: "success",
        },
      ]
    : [
        { text: FOLLOWUP_BUTTONS.more[lang], callback_data: panicContextCallback("more", panicId) },
        {
          text: contactsButtonText(lang, panicId),
          callback_data: panicContextCallback("contacts", panicId),
          style: "success",
        },
      ];

  const secondRow: InlineKeyboard[number] = shouldPrioritizeTrustedHelp(panicId)
    ? [
        { text: FOLLOWUP_BUTTONS.more[lang], callback_data: panicContextCallback("more", panicId) },
        {
          text: FOLLOWUP_BUTTONS.script[lang],
          callback_data: panicContextCallback("script", panicId),
        },
      ]
    : [
        {
          text: FOLLOWUP_BUTTONS.script[lang],
          callback_data: panicContextCallback("script", panicId),
        },
        {
          text: FOLLOWUP_BUTTONS.trusted_person[lang],
          callback_data: "family:notify",
          style: "primary",
        },
      ];

  const keyboard: InlineKeyboard = [...related, firstRow, secondRow];
  if (options.includeVoice !== false) {
    keyboard.push([
      {
        text: FOLLOWUP_BUTTONS.voice[lang],
        callback_data: panicVoiceOutCallback(panicId, options.voiceAction),
      },
    ]);
  }
  keyboard.push([
    { text: FOLLOWUP_BUTTONS.full[lang], callback_data: panicContextCallback("full", panicId) },
  ]);
  return [...keyboard, newCheckRow(lang)];
}

export function buildEmergencyDetailKeyboard(
  lang: Lang,
  id: PanicScenarioId,
  action: EmergencyFollowUpAction,
  options: EmergencyFollowUpTextOptions = {},
): InlineKeyboard {
  if (isBankIncident(id)) {
    const bank = BANK_CODE_COPY[lang];
    if (action === "numbers")
      return [
        [
          {
            text:
              "← " + (id === 3 ? bankContactButtonLabel(lang) : FOLLOWUP_BUTTONS.contacts[lang]),
            callback_data: panicContextCallback("contacts", id),
          },
        ],
        newCheckRow(lang),
      ];
    if (action === "contacts")
      return [
        [{ text: bank.other, callback_data: panicContextCallback("numbers", id) }],
        [{ text: FOLLOWUP_BUTTONS.trusted_person[lang], callback_data: "family:notify" }],
        [
          {
            text: { ru: "← К первому совету", uz: "← Birinchi maslahatga", en: "← First step" }[
              lang
            ],
            callback_data: `panic:${id}`,
          },
        ],
        newCheckRow(lang),
      ];
  }
  if (action === "numbers" && id === 6) {
    return [
      [
        {
          text: {
            ru: "← К совету о звонке",
            uz: "← Qo‘ng‘iroq maslahatiga",
            en: "← Back to call advice",
          }[lang],
          callback_data: panicContextCallback("contacts", 6),
        },
      ],
      newCheckRow(lang),
    ];
  }
  const self = panicContextCallback(action, id);
  // Previously delivered post-call "full" buttons use this same route.
  const rows: InlineKeyboard =
    id === 6 && action === "full"
      ? [
          [panicScenarioButton(1, lang)],
          [panicScenarioButton(4, lang)],
          [panicScenarioButton(3, lang)],
          [
            {
              text: { ru: "Другая ситуация", uz: "Boshqa holat", en: "Something else" }[lang],
              callback_data: "emergency",
            },
          ],
        ]
      : buildEmergencyFollowUpKeyboard(lang, id, { includeVoice: false })
          .map((row) =>
            row.filter((b) => b.callback_data !== self && b.callback_data !== NEW_CHECK_CALLBACK),
          )
          .filter((row) => row.length > 0);
  // Returning from post-call details must not put the person back on an active call.
  if (id === 6 && action === "contacts" && options.liveCallContext !== "relative") {
    rows.unshift([
      { text: FOLLOWUP_BUTTONS.numbers[lang], callback_data: panicContextCallback("numbers", 6) },
    ]);
  }
  if (id !== 6 || action !== "more") {
    rows.push([
      {
        text: { ru: "← К первому совету", uz: "← Birinchi maslahatga", en: "← First step" }[lang],
        callback_data: id === 6 ? panicContextCallback("more", 6) : `panic:${id}`,
      },
    ]);
  }
  return [...rows, newCheckRow(lang)];
}

function verifiedCallbackDirectory(lang: Lang): string {
  const contacts = getEmergencyContacts();
  const banks = contacts.banks.slice(0, 6);
  const payments = contacts.payments.slice(0, 3);
  const lines: Record<Lang, string[]> = {
    ru: [
      "📞 Официальный обратный звонок",
      "",
      "1. Сначала смотрите номер на карте, в банковском приложении или на официальном сайте.",
      "2. Не звоните по номеру, который продиктовал собеседник или прислал в SMS.",
      "3. Если вы волнуетесь, попросите близкого набрать номер вместе с вами.",
      "",
      "Проверенные короткие номера:",
      contactList(banks, lang),
      contactList(payments, lang),
    ],
    uz: [
      "📞 Rasmiy qayta qo'ng'iroq",
      "",
      "1. Avval raqamni karta orqasidan, bank ilovasidan yoki rasmiy saytdan oling.",
      "2. Suhbatdosh aytgan yoki SMSda kelgan raqamga qo'ng'iroq qilmang.",
      "3. Hayajonlansangiz, ishonchli yaqiningiz bilan birga qo'ng'iroq qiling.",
      "",
      "Tekshirilgan qisqa raqamlar:",
      contactList(banks, lang),
      contactList(payments, lang),
    ],
    en: [
      "📞 Official callback",
      "",
      "1. First use the number on your card, in the bank app, or on the official site.",
      "2. Do not call the number the caller dictated or sent by SMS.",
      "3. If you feel stressed, ask someone trusted to dial with you.",
      "",
      "Verified short numbers:",
      contactList(banks, lang),
      contactList(payments, lang),
    ],
  };
  return lines[lang].filter(Boolean).join("\n");
}

function moreAdviceText(panicId: PanicScenarioId, lang: Lang): string {
  const byScenario: Record<PanicScenarioId, Record<Lang, string[]>> = {
    1: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Позвоните в банк по официальному номеру и скажите: «Я сообщил SMS-код, заблокируйте карту и онлайн-банк».",
        "2. " + BANK_CODE_COPY.ru.check,
        "3. Сохраните переписку и номера, но больше ничего не отправляйте.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Bankka rasmiy raqam orqali qo'ng'iroq qiling: «SMS-kod berdim, karta va onlayn-bankni bloklang».",
        "2. " + BANK_CODE_COPY.uz.check,
        "3. Yozishma va raqamlarni saqlang, boshqa hech narsa yubormang.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Call your bank on an official number: “I gave an SMS code; block my card and online banking.”",
        "2. " + BANK_CODE_COPY.en.check,
        "3. Save chats and numbers, but send nothing else.",
      ],
    },
    2: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Оставьте авиарежим включенным, пока не удалите приложение.",
        "2. С другого телефона позвоните в банк и попросите временно заблокировать карты.",
        "3. С чистого устройства смените пароли банка, Telegram и почты.",
        "4. Если приложение просило доступ к SMS/уведомлениям — считайте это высоким риском.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Ilovani o'chirmaguningizcha aviarejimni yoqilgan holda qoldiring.",
        "2. Boshqa telefondan bankka qo'ng'iroq qilib, kartalarni vaqtincha bloklashni so'rang.",
        "3. Toza qurilmadan bank, Telegram va email parollarini almashtiring.",
        "4. Ilova SMS/bildirishnoma ruxsatini so'ragan bo'lsa — bu yuqori xavf.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Keep airplane mode on until the app is removed.",
        "2. From another phone, call the bank and ask to temporarily block cards.",
        "3. From a clean device, change bank, Telegram, and email passwords.",
        "4. If the app asked for SMS/notification access, treat it as high risk.",
      ],
    },
    3: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Позвоните в банк и попросите заморозить/оспорить перевод.",
        "2. Не делайте «возвратный перевод» — это частая вторая схема.",
        "3. Сохраните чек, чат, номер получателя и время операции.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Bankka qo'ng'iroq qilib, o'tkazmani muzlatish/bahslashishni so'rang.",
        "2. «Qaytarish uchun yana o'tkazing» demang — bu ko'p uchraydigan ikkinchi sxema.",
        "3. Chek, chat, qabul qiluvchi raqami va vaqtni saqlang.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Call your bank and ask to freeze/dispute the transfer.",
        "2. Do not make a “return transfer” — that is a common second scam.",
        "3. Save the receipt, chat, recipient number, and transaction time.",
      ],
    },
    4: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Заблокируйте карту в приложении или по официальному номеру банка.",
        "2. Проверьте последние операции и попросите оспорить неизвестные.",
        "3. Если вводили пароль онлайн-банка — смените его с другого устройства.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Kartani ilova orqali yoki bankning rasmiy raqami orqali bloklang.",
        "2. Oxirgi operatsiyalarni tekshiring va noma'lumlarini bahslashishni so'rang.",
        "3. Onlayn-bank parolini kiritgan bo'lsangiz, uni boshqa qurilmadan almashtiring.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Block the card in the app or via the bank’s official number.",
        "2. Check recent transactions and ask to dispute unknown ones.",
        "3. If you entered an online banking password, change it from another device.",
      ],
    },
    5: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Зайдите в Telegram с другого устройства и завершите неизвестные сеансы.",
        "2. Включите двухэтапный пароль.",
        "3. Предупредите близких: от вашего имени могут просить деньги или код.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Telegramga boshqa qurilmadan kiring va noma'lum seanslarni tugating.",
        "2. Ikki bosqichli parolni yoqing.",
        "3. Yaqinlarni ogohlantiring: sizning nomingizdan pul yoki kod so'rashlari mumkin.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Log into Telegram from another device and terminate unknown sessions.",
        "2. Enable two-step password.",
        "3. Warn close contacts: someone may ask for money or codes from your account.",
      ],
    },
    6: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Положите трубку и не продолжайте разговор.",
        "2. Перезвоните сами по официальному номеру банка или организации.",
        "3. Если вы уже сказали код или данные карты — переходите к сценарию «SMS-код» или «данные карты».",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Go'shakni qo'ying va suhbatni davom ettirmang.",
        "2. Bank yoki tashkilotga rasmiy raqam orqali o'zingiz qo'ng'iroq qiling.",
        "3. Kod yoki karta ma'lumotini aytgan bo'lsangiz — «SMS-kod» yoki «karta ma'lumotlari» ssenariysiga o'ting.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Hang up and do not continue the call.",
        "2. Call the bank or organization yourself using an official number.",
        "3. If you already gave a code or card data, use the “SMS code” or “card data” scenario.",
      ],
    },
    7: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Не платите и не отправляйте новые фото/видео.",
        "2. Сохраните угрозы скриншотами.",
        "3. Заблокируйте человека и обратитесь к доверенному взрослому или в полицию.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. To'lamang va yangi foto/video yubormang.",
        "2. Tahdidlarni skrinshot qilib saqlang.",
        "3. Odamni bloklang va ishonchli kattaga yoki politsiyaga murojaat qiling.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Do not pay and do not send more photos/videos.",
        "2. Save threats as screenshots.",
        "3. Block the person and contact a trusted adult or the police.",
      ],
    },
    8: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Остановите переводы и не берите кредиты.",
        "2. Проверьте фото через обратный поиск.",
        "3. Попросите близкого посмотреть переписку со стороны.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. O'tkazmalarni to'xtating va kredit olmang.",
        "2. Suratni teskari qidiruv orqali tekshiring.",
        "3. Yaqiningizdan yozishmani tashqaridan ko'rib berishni so'rang.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Stop transfers and do not take loans.",
        "2. Reverse-search the photo.",
        "3. Ask someone trusted to review the chat from the outside.",
      ],
    },
    9: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Не платите: оплата часто приводит к новым требованиям.",
        "2. Сохраните доказательства и заблокируйте угрожающего.",
        "3. Если контент опубликован, пишите в поддержку платформы и полицию.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. To'lamang: to'lov ko'pincha yangi talablarni keltiradi.",
        "2. Dalillarni saqlang va tahdid qiluvchini bloklang.",
        "3. Kontent e'lon qilingan bo'lsa, platforma qo'llab-quvvatlashiga va politsiyaga yozing.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Do not pay: payment often leads to more demands.",
        "2. Save evidence and block the person threatening you.",
        "3. If content is published, contact platform support and police.",
      ],
    },
    10: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Покажите это сообщение взрослому, которому доверяете.",
        "2. Ничего не отправляйте и не платите.",
        "3. Если есть угрозы, сохраните скриншоты и звоните 102.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Bu xabarni ishonchli kattaga ko'rsating.",
        "2. Hech narsa yubormang va to'lamang.",
        "3. Tahdid bo'lsa, skrinshotlarni saqlang va 102 ga qo'ng'iroq qiling.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Show this message to an adult you trust.",
        "2. Do not send anything and do not pay.",
        "3. If there are threats, save screenshots and call 102.",
      ],
    },
    11: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Перезвоните близкому сами по сохранённому номеру или через другой мессенджер.",
        "2. Спросите кодовое слово или личный вопрос, который нельзя узнать из соцсетей.",
        "3. До подтверждения личности не переводите деньги, не берите кредит и не называйте коды.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Yaqiningizga saqlangan raqam orqali yoki boshqa messenjerda o'zingiz qo'ng'iroq qiling.",
        "2. Ijtimoiy tarmoqlardan bilib bo'lmaydigan maxfiy so'z yoki shaxsiy savol bering.",
        "3. Shaxs tasdiqlanmaguncha pul yubormang, kredit olmang va kod aytmang.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Call the person yourself using a saved number or another messenger.",
        "2. Ask a code word or private question that cannot be learned from social media.",
        "3. Until identity is confirmed, do not send money, take loans, or share codes.",
      ],
    },
    12: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Не платите депозит, налог, страховку или комиссию за вывод.",
        "2. Попросите юридическое название компании, сайт, договор и имя ответственного лица.",
        "3. Проверьте вакансию через официальный сайт компании или независимый источник.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Pauza qiling: depozit, soliq, sug'urta yoki yechib olish komissiyasini to'lamang.",
        "2. Kompaniyaning yuridik nomi, sayti, shartnomasi va mas'ul shaxs ismini so'rang.",
        "3. Vakansiyani kompaniyaning rasmiy sayti yoki mustaqil manba orqali tekshiring.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Pause: do not pay a deposit, tax, insurance, or withdrawal fee.",
        "2. Ask for the legal company name, website, contract, and responsible person's name.",
        "3. Verify the vacancy through the company's official site or an independent source.",
      ],
    },
    13: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Закройте ссылку и откройте сервис вручную через официальное приложение или сайт.",
        "2. Если вводили карту, CVV или SMS-код — заблокируйте карту и онлайн-банк.",
        "3. Сохраните ссылку, чек и чат; не устанавливайте APK для доставки/возврата.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Havolani yoping va servisni rasmiy ilova yoki sayt orqali qo'lda oching.",
        "2. Karta, CVV yoki SMS-kod kiritgan bo'lsangiz — karta va onlayn-bankni bloklang.",
        "3. Havola, chek va chatni saqlang; yetkazish/qaytarish uchun APK o'rnatmang.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Close the link and open the service manually through the official app or site.",
        "2. If you entered card data, CVV, or an SMS code, block the card and online banking.",
        "3. Save the link, receipt, and chat; do not install delivery/refund APKs.",
      ],
    },
    14: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Не подключайте кошелёк и не вводите seed-фразу/приватный ключ.",
        "2. Если seed уже ввели — с чистого устройства создайте новый кошелёк и перенесите активы.",
        "3. Сохраните ссылку, адрес кошелька, хэш операции и переписку.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. Hamyonni ulamang va seed-fraza/maxfiy kalitni kiritmang.",
        "2. Seed kiritilgan bo'lsa — toza qurilmadan yangi hamyon yarating va aktivlarni o'tkazing.",
        "3. Havola, hamyon manzili, operatsiya xeshi va yozishmani saqlang.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Do not connect the wallet or enter a seed phrase/private key.",
        "2. If a seed was entered, create a new wallet from a clean device and move assets.",
        "3. Save the link, wallet address, transaction hash, and chat.",
      ],
    },
    15: {
      ru: [
        "🧭 Следующий безопасный шаг",
        "",
        "1. Не платите комиссию и не вводите коды для «получения выплаты».",
        "2. Откройте госуслугу только через официальный сайт/приложение, набрав адрес сами.",
        "3. Если ввели карту или SMS-код — заблокируйте карту/онлайн-банк.",
      ],
      uz: [
        "🧭 Keyingi xavfsiz qadam",
        "",
        "1. «To'lovni olish» uchun komissiya to'lamang va kod kiritmang.",
        "2. Davlat xizmatini faqat rasmiy sayt/ilova orqali, manzilni o'zingiz terib oching.",
        "3. Karta yoki SMS-kod kiritgan bo'lsangiz — karta/onlayn-bankni bloklang.",
      ],
      en: [
        "🧭 Next safe step",
        "",
        "1. Do not pay a fee or enter codes to “receive a benefit”.",
        "2. Open the government service only through the official site/app by typing it yourself.",
        "3. If you entered a card or SMS code, block the card/online banking.",
      ],
    },
  };
  return byScenario[panicId][lang].join("\n");
}

// Each guide has exactly three paragraphs before the immediate-danger line:
// title, the action to take, then where to look or what to say. No phone list here.
const CALLBACK_GUIDE = {
  generic: {
    ru: [
      "Как безопасно перезвонить",
      "Не перезванивайте на номер, с которого вам звонили, и не набирайте номер из SMS.",
      "Если звонили от имени банка, возьмите номер с оборота карты. Если от другой организации — найдите номер на её официальном сайте.",
    ],
    uz: [
      "Xavfsiz qayta qo‘ng‘iroq qilish",
      "Sizga qo‘ng‘iroq qilgan yoki SMSda kelgan raqamga qo‘ng‘iroq qilmang.",
      "Bank nomidan qo‘ng‘iroq qilishgan bo‘lsa, raqamni kartaning orqa tomonidan oling. Boshqa tashkilot bo‘lsa, raqamni uning rasmiy saytidan toping.",
    ],
    en: [
      "How to call back safely",
      "Don’t call the number that called you or a number in a text message.",
      "If the caller claimed to be from your bank, use the number on the back of your card. For another organisation, look up the number on its official website.",
    ],
  },
  bank: {
    ru: [
      "Как связаться со своим банком",
      "Не звоните на входящий номер или номер из SMS. Наберите номер с оборота своей карты.",
      "Скажите: «Мне звонили от имени банка. Проверьте мой счёт и последние операции».",
    ],
    uz: [
      "Bankingizga qanday qo‘ng‘iroq qilish kerak",
      "Sizga qo‘ng‘iroq qilgan yoki SMSda kelgan raqamga emas, kartangiz orqasidagi raqamga qo‘ng‘iroq qiling.",
      "Shunday deng: «Menga bank nomidan qo‘ng‘iroq qilishdi. Hisobimni va oxirgi operatsiyalarni tekshirib bering».",
    ],
    en: [
      "How to reach your bank",
      "Call the number on the back of your card, not the caller’s number or a number in a text.",
      "Say: “Someone called claiming to be from your bank. Please check my account and recent transactions.”",
    ],
  },
  government: {
    ru: [
      "Официальный канал госоргана",
      "Найдите номер на официальном сайте госоргана. Не открывайте ссылку из сообщения.",
      "Спросите, действительно ли ведомство обращалось к вам. Не используйте номер, который продиктовал собеседник.",
    ],
    uz: [
      "Davlat idorasi bilan bog‘lanish",
      "Raqamni idoraning rasmiy saytidan toping. Xabardagi havolani ochmang.",
      "Idora haqiqatan ham sizga murojaat qilganmi, so‘rang. Suhbatdoshingiz aytgan raqamga qo‘ng‘iroq qilmang.",
    ],
    en: [
      "How to reach a government office",
      "Find its number on the office’s official website. Don’t open a link from the message.",
      "Ask if the office actually contacted you. Don’t use a number the caller gave you.",
    ],
  },
  operator: {
    ru: [
      "Как связаться с оператором",
      "Найдите номер на официальном сайте оператора. Не используйте номер из SMS.",
      "Спросите, есть ли заявка на замену SIM, перенос или блокировку вашего номера.",
    ],
    uz: [
      "Aloqa operatoriga qo‘ng‘iroq qilish",
      "Raqamni operatorning rasmiy saytidan toping. SMSda kelgan raqamdan foydalanmang.",
      "SIM-kartani almashtirish, raqamingizni ko‘chirish yoki bloklash uchun ariza bormi, so‘rang.",
    ],
    en: [
      "How to reach your mobile operator",
      "Use the number on your operator’s official website, not one in a text.",
      "Ask if there is a request to replace your SIM, transfer your number or block it.",
    ],
  },
  relative: {
    ru: [
      "Проверить близкого безопасно",
      "Позвоните близкому по сохранённому номеру из контактов, а не по номеру из сообщения.",
      "Спросите семейное кодовое слово или то, что знаете только вы двое. Не переводите деньги, пока не убедитесь, с кем говорите.",
    ],
    uz: [
      "Yaqiningiz bilan bog‘laning",
      "Xabardagi raqamga emas, yaqiningizning kontaktlaringizda saqlangan raqamiga qo‘ng‘iroq qiling.",
      "Oilaviy kod so‘zini yoki faqat ikkovingiz biladigan narsani so‘rang. Kim bilan gaplashayotganingizga ishonch hosil qilmaguncha pul yubormang.",
    ],
    en: [
      "Check with your relative",
      "Call the number already saved in your contacts for your relative, not the number in the message.",
      "Ask for your family code word or something only you two know. Don’t send money until you know who you’re speaking to.",
    ],
  },
} satisfies Record<LiveCallContext, Record<Lang, [string, string, string]>>;

function contactDirectory(lang: Lang, context?: LiveCallContext | null, bankOnly = false): string {
  const { banks, payments, telecom, police, cyber } = getEmergencyContacts();
  const names = {
    ru: [
      "Банки и службы",
      "Банки",
      "Платёжные системы",
      "Операторы связи",
      "Полиция и кибербезопасность",
    ],
    uz: [
      "Banklar va xizmatlar",
      "Banklar",
      "To‘lov tizimlari",
      "Aloqa operatorlari",
      "Politsiya va kiberxavfsizlik",
    ],
    en: [
      "Bank and service numbers",
      "Banks",
      "Payment systems",
      "Mobile operators",
      "Police and cybersecurity",
    ],
  }[lang];
  const section = (title: string, contacts: VerifiedContact[]) =>
    contacts.length ? title + ":\n" + contactList(contacts, lang) : "";
  return [
    bankOnly ? BANK_CODE_COPY[lang].other : names[0],
    !bankOnly && context === "operator" ? section(names[3], telecom) : "",
    section(names[1], banks),
    section(names[2], payments),
    bankOnly ? "" : section(names[4], cyber ? [police, cyber] : [police]),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// Keep the operator's script identical on the contact and ready-phrase cards.
function isBankIncident(id: PanicScenarioId): id is 3 | 4 {
  return id === 3 || id === 4;
}
const BANK_INCIDENT_PHRASE = {
  3: {
    ru: "«Я только что перевёл деньги под давлением. Можно ещё остановить перевод? Если деньги уже ушли, как подать заявление на возврат?»",
    uz: "«Men hozirgina bosim ostida pul o'tkazdim. O‘tkazmani hali to‘xtatsa bo‘ladimi? Pul ketgan bo‘lsa, uni qaytarish uchun qanday ariza beraman?»",
    en: "“I have just sent money under pressure. Can you stop the transfer? If it’s too late, how can I request my money back?”",
  },
  4: {
    ru: "«Я ввёл данные карты и боюсь, что ими могут воспользоваться. Заблокируйте карту и проверьте последние операции, пожалуйста».",
    uz: "«Men karta ma'lumotlarini kiritdim. Ulardan boshqalar foydalanishidan xavotirdaman. Iltimos, kartamni bloklab, oxirgi operatsiyalarni tekshiring».",
    en: "“I entered my card details and I’m worried someone may use them. Please block my card and check the recent transactions.”",
  },
};

export function bankNumberSource(lang: Lang): string {
  return {
    ru: "Номер — на обороте карты, в приложении банка или на его официальном сайте. Не берите номер из SMS или входящего звонка.",
    uz: "Raqam kartaning orqa tomonida, bank ilovasida yoki bankning rasmiy saytida bor. SMSdagi yoki sizga qo‘ng‘iroq qilgan raqamga qo‘ng‘iroq qilmang.",
    en: "Use the number on the back of your card, in your banking app, or on your bank’s official website. Don’t use the number from the call or text.",
  }[lang];
}

function guidedCallbackDirectory(
  panicId: PanicScenarioId,
  lang: Lang,
  options: EmergencyFollowUpTextOptions = {},
): string {
  if (isBankIncident(panicId)) {
    const c = BANK_CODE_COPY[lang];
    const label = {
      ru: "Скажите оператору:",
      uz: "Operatorga shunday deng:",
      en: "Tell the operator:",
    }[lang];
    return [
      panicId === 3 ? bankContactButtonLabel(lang) : FOLLOWUP_BUTTONS.contacts[lang],
      "",
      c.call,
      bankNumberSource(lang),
      label,
      BANK_INCIDENT_PHRASE[panicId][lang],
    ].join("\n");
  }
  const contacts = getEmergencyContacts();
  const banks = contacts.banks.slice(0, 6);
  const payments = contacts.payments.slice(0, 3);
  const protectionContacts = [contacts.police, contacts.cyber].filter(
    (contact): contact is VerifiedContact => contact != null,
  );
  const profile = followUpProfile(panicId);

  if (panicId === 2) {
    const { title, step, detail } = apkBankCallGuide(lang);
    const directoryTitle = { ru: "Номера банков:", uz: "Bank raqamlari:", en: "Bank numbers:" }[
      lang
    ];
    return [title, "", step, "", detail, "", directoryTitle, contactList(banks, lang)].join("\n");
  }

  if (panicId === 6) {
    const [title, firstStep, detail] = CALLBACK_GUIDE[options.liveCallContext ?? "generic"][lang];
    const danger = {
      ru: "Если вам прямо сейчас угрожает опасность, звоните в полицию",
      uz: "Hozir xavf ostida bo‘lsangiz, politsiyaga qo‘ng‘iroq qiling",
      en: "If you are in immediate danger, call the police",
    }[lang];
    return [title, firstStep, detail, `${danger} — ${contacts.police.display}.`].join("\n\n");
  }

  if (profile === "telegram_recovery") {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🔐 Восстановление Telegram",
        "",
        "1. Не отвечайте тому, кто пишет от вашего имени.",
        "2. Восстанавливайте доступ только через Telegram на своём устройстве.",
        "3. Предупредите близких: от вашего аккаунта могут просить деньги или коды.",
        "",
        "Если были переводы, угрозы или взлом других сервисов — сохраните скриншоты и обратитесь:",
        contactList(protectionContacts, lang),
      ],
      uz: [
        "🔐 Telegram'ni tiklash",
        "",
        "1. Sizning nomingizdan yozayotgan odamga javob bermang.",
        "2. Kirishni faqat o'z qurilmangizdagi Telegram orqali tiklang.",
        "3. Yaqinlaringizni ogohlantiring: akkauntingizdan pul yoki kod so'rashlari mumkin.",
        "",
        "Pul o'tkazilgan, tahdid bo'lgan yoki boshqa servislar buzilgan bo'lsa, skrinshotlarni saqlang va murojaat qiling:",
        contactList(protectionContacts, lang),
      ],
      en: [
        "🔐 Telegram recovery",
        "",
        "1. Do not reply to whoever is using your account.",
        "2. Recover access only through Telegram on your own device.",
        "3. Warn close contacts: your account may ask for money or codes.",
        "",
        "If money was sent, threats appeared, or other services were compromised, save screenshots and contact:",
        contactList(protectionContacts, lang),
      ],
    };
    return lines[lang].join("\n");
  }

  if (profile === "minor") {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🆘 Куда обратиться",
        "",
        "1. Самое важное — расскажи взрослому, которому доверяешь: родителям, родственнику или учителю. Ты не останешься с этим один(одна).",
        "2. Ничего не плати и не отправляй новые фото или видео. Можешь вообще не отвечать тому, кто угрожает.",
        "3. Не удаляй переписку — она поможет взрослым и полиции. Сделай скриншоты, если умеешь.",
        "",
        "Если страшно или взрослого рядом нет, позвонить можно сюда:",
        contactList(protectionContacts, lang),
        "",
        "❤️ Ты не сделал(а) ничего плохого. Виноват тот, кто угрожает, а не ты.",
      ],
      uz: [
        "🆘 Qayerga murojaat qilish",
        "",
        "1. Eng muhimi — ishonadigan kattaga ayt: ota-onangga, qarindoshingga yoki o'qituvchingga. Bu bilan yolg'iz qolmaysan.",
        "2. Hech narsa to'lama va yangi foto yoki video yuborma. Tahdid qilayotganga umuman javob bermasang ham bo'ladi.",
        "3. Yozishmani o'chirma — u kattalarga va politsiyaga yordam beradi. Imkoning bo'lsa, skrinshot ol.",
        "",
        "Qo'rqsang yoki yoningda katta bo'lmasa, bu yerga qo'ng'iroq qilsa bo'ladi:",
        contactList(protectionContacts, lang),
        "",
        "❤️ Sen yomon ish qilmading. Bunda tahdid qilayotgan odam aybdor, sen emas.",
      ],
      en: [
        "🆘 Where to get help",
        "",
        "1. The most important step: tell an adult you trust — a parent, relative, or teacher. You will not be alone with this.",
        "2. Do not pay and do not send new photos or videos. You do not have to reply to the person threatening you at all.",
        "3. Do not delete the chat — it helps adults and the police. Take screenshots if you can.",
        "",
        "If you are scared or no adult is nearby, you can call:",
        contactList(protectionContacts, lang),
        "",
        "❤️ You did nothing wrong. The person threatening you is at fault, not you.",
      ],
    };
    return lines[lang].join("\n");
  }

  if (panicId === 9) {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🆘 Куда обратиться",
        "",
        "1. Не платите: оплата чаще приводит к новым угрозам, а не к удалению.",
        "2. Сохраните доказательства — скриншоты, ссылку на профиль и время сообщений. Заблокируйте угрожающего.",
        "3. Если контент уже опубликован — отправьте жалобу в поддержку платформы и приложите ссылку.",
        "",
        "Обратиться можно сюда:",
        contactList(protectionContacts, lang),
        "",
        "❤️ Вы здесь жертва, а не виновник. Требовать удаления — ваше право.",
      ],
      uz: [
        "🆘 Qayerga murojaat qilish",
        "",
        "1. To'lamang: to'lov ko'pincha o'chirishga emas, yangi tahdidlarga olib keladi.",
        "2. Dalillarni saqlang — skrinshot, profil havolasi va xabar vaqtlari. Tahdid qilayotganni bloklang.",
        "3. Kontent allaqachon e'lon qilingan bo'lsa — platforma qo'llab-quvvatlashiga shikoyat yuboring va havolani ilova qiling.",
        "",
        "Bu yerlarga murojaat qilish mumkin:",
        contactList(protectionContacts, lang),
        "",
        "❤️ Bu yerda siz jabrlanuvchisiz, aybdor emas. O'chirishni talab qilish — sizning haqingiz.",
      ],
      en: [
        "🆘 Where to get help",
        "",
        "1. Do not pay: paying more often leads to new threats, not deletion.",
        "2. Save evidence — screenshots, the profile link, and message times. Block the person threatening you.",
        "3. If the content is already published, report it to the platform support and attach the link.",
        "",
        "You can contact:",
        contactList(protectionContacts, lang),
        "",
        "❤️ Here you are the victim, not the offender. Asking for removal is your right.",
      ],
    };
    return lines[lang].join("\n");
  }

  if (profile === "blackmail") {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🆘 Куда обратиться",
        "",
        "1. Позовите взрослого или человека, которому доверяете. Сейчас важно не оставаться одному.",
        "2. Не платите, не отправляйте новые фото/видео и не спорьте с угрожающим.",
        "3. Сохраните скриншоты, ссылку на профиль и время сообщений.",
        "",
        "Обратиться можно сюда:",
        contactList(protectionContacts, lang),
        "",
        "Если вам меньше 18 лет — сначала покажите переписку взрослому рядом. Это не стыдно и не ваша вина.",
      ],
      uz: [
        "🆘 Qayerga murojaat qilish",
        "",
        "1. Ishonchli katta odamni yoki yaqiningizni chaqiring. Hozir yolg'iz qolmaslik muhim.",
        "2. To'lamang, yangi foto/video yubormang va tahdid qilayotgan odam bilan tortishmang.",
        "3. Skrinshotlar, profil havolasi va xabar vaqtlarini saqlang.",
        "",
        "Bu yerlarga murojaat qilish mumkin:",
        contactList(protectionContacts, lang),
        "",
        "18 yoshdan kichik bo'lsangiz — avval yozishmani yoningizdagi kattaga ko'rsating. Bu uyat emas va siz aybdor emassiz.",
      ],
      en: [
        "🆘 Where to get help",
        "",
        "1. Call a trusted adult or trusted person. The important thing is not to stay alone.",
        "2. Do not pay, do not send more photos/videos, and do not argue with the person threatening you.",
        "3. Save screenshots, the profile link, and message times.",
        "",
        "You can contact:",
        contactList(protectionContacts, lang),
        "",
        "If you are under 18, show the chat to an adult near you first. This is not shameful and it is not your fault.",
      ],
    };
    return lines[lang].join("\n");
  }

  if (profile === "romance") {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🆘 Куда обратиться",
        "",
        "1. Попросите близкого посмотреть переписку со стороны. В романтических схемах специально изолируют человека.",
        "2. Если уже переводили деньги — позвоните в банк по официальному номеру и попросите проверить операции.",
        "3. Сохраните переписку, чеки, username и реквизиты получателя.",
        "",
        "Проверенные номера банков и платёжных систем:",
        contactList(banks, lang),
        contactList(payments, lang),
      ],
      uz: [
        "🆘 Qayerga murojaat qilish",
        "",
        "1. Yaqiningizdan yozishmani tashqaridan ko'rib berishni so'rang. Romantik sxemalarda odamni ataylab yolg'iz qoldirishadi.",
        "2. Pul o'tkazgan bo'lsangiz — bankka rasmiy raqam orqali qo'ng'iroq qilib, operatsiyalarni tekshirtiring.",
        "3. Yozishma, chek, username va oluvchi rekvizitlarini saqlang.",
        "",
        "Tekshirilgan bank va to'lov tizimi raqamlari:",
        contactList(banks, lang),
        contactList(payments, lang),
      ],
      en: [
        "🆘 Where to get help",
        "",
        "1. Ask someone trusted to review the chat from the outside. Romance scams deliberately isolate people.",
        "2. If you already sent money, call the bank using an official number and ask them to review operations.",
        "3. Save the chat, receipts, username, and recipient details.",
        "",
        "Verified bank and payment-system numbers:",
        contactList(banks, lang),
        contactList(payments, lang),
      ],
    };
    return lines[lang].join("\n");
  }

  if (profile === "voice_clone") {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🎙️ Как проверить голос безопасно",
        "",
        "1. Не используйте номер, ссылку или аккаунт, откуда пришла просьба.",
        "2. Перезвоните человеку по сохранённому номеру или напишите в другой канал.",
        "3. Спросите кодовое слово или личный вопрос: то, чего нет в соцсетях.",
        "4. Если деньги уже перевели — звоните в банк по официальному номеру и сохраните чек.",
        "",
        "Куда обратиться, если был перевод, угрозы или вымогательство:",
        contactList(protectionContacts, lang),
        contactList(banks, lang),
        contactList(payments, lang),
      ],
      uz: [
        "🎙️ Ovozni xavfsiz tekshirish",
        "",
        "1. Iltimos kelgan raqam, havola yoki akkauntdan foydalanmang.",
        "2. Odamga saqlangan raqam orqali qo'ng'iroq qiling yoki boshqa kanalga yozing.",
        "3. Maxfiy so'z yoki shaxsiy savol bering: ijtimoiy tarmoqlarda yo'q narsa.",
        "4. Pul yuborilgan bo'lsa — bankka rasmiy raqam orqali qo'ng'iroq qiling va chekni saqlang.",
        "",
        "Pul o'tkazilgan, tahdid yoki tovlamachilik bo'lgan bo'lsa, murojaat qiling:",
        contactList(protectionContacts, lang),
        contactList(banks, lang),
        contactList(payments, lang),
      ],
      en: [
        "🎙️ How to verify voice safely",
        "",
        "1. Do not use the number, link, or account that made the request.",
        "2. Call the person using a saved number or message them through another channel.",
        "3. Ask a code word or private question: something not visible on social media.",
        "4. If money was already sent, call your bank using an official number and save the receipt.",
        "",
        "Where to get help if money was sent, threats appeared, or there is extortion:",
        contactList(protectionContacts, lang),
        contactList(banks, lang),
        contactList(payments, lang),
      ],
    };
    return lines[lang].join("\n");
  }

  if (profile === "fake_job") {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🏢 Проверить источник",
        "",
        "1. Не платите за форму, обучение, активацию, проверку, KYC или вывод денег, пока источник не подтверждён.",
        "2. Проверьте юридическое название, сайт, регистрацию, адрес и договор через официальный сайт компании или независимый источник.",
        "3. Не отправляйте паспорт, карту, коды или фото документов по ссылке из чата.",
        "",
        "Если уже оплатили или отправили документы:",
        contactList(protectionContacts, lang),
        contactList(banks, lang),
        contactList(payments, lang),
      ],
      uz: [
        "🏢 Manbani tekshirish",
        "",
        "1. Manba tasdiqlanmaguncha forma, o'qish, aktivatsiya, tekshiruv, KYC yoki pul yechish uchun to'lamang.",
        "2. Kompaniyaning yuridik nomi, sayti, ro'yxati, manzili va shartnomasini rasmiy sayt yoki mustaqil manba orqali tekshiring.",
        "3. Chatdagi havola orqali pasport, karta, kod yoki hujjat fotosini yubormang.",
        "",
        "Pul to'lagan yoki hujjat yuborgan bo'lsangiz:",
        contactList(protectionContacts, lang),
        contactList(banks, lang),
        contactList(payments, lang),
      ],
      en: [
        "🏢 Verify source",
        "",
        "1. Do not pay for uniforms, training, activation, checks, KYC, or withdrawals until the source is verified.",
        "2. Verify the legal company name, website, registration, address, and contract through the official site or an independent source.",
        "3. Do not send passport, card, codes, or document photos through a chat link.",
        "",
        "If you already paid or sent documents:",
        contactList(protectionContacts, lang),
        contactList(banks, lang),
        contactList(payments, lang),
      ],
    };
    return lines[lang].join("\n");
  }

  if (profile === "delivery" || profile === "government_grant") {
    const lines: Record<Lang, string[]> = {
      ru: [
        profile === "delivery" ? "🚚 Доставка/пополнение: помощь" : "🏛️ Госвыплата/грант: помощь",
        "",
        "1. Если вводили карту, CVV или SMS-код — срочно заблокируйте карту и онлайн-банк.",
        "2. Откройте сервис только вручную через официальный сайт/приложение.",
        "3. Сохраните ссылку, чат, чек и имя канала/аккаунта.",
        "",
        "Проверенные номера:",
        contactList(banks, lang),
        contactList(payments, lang),
        "",
        "Если есть угрозы, вымогательство или поддельные документы:",
        contactList(protectionContacts, lang),
      ],
      uz: [
        profile === "delivery" ? "🚚 Yetkazish/to'lov: yordam" : "🏛️ Davlat to'lovi/grant: yordam",
        "",
        "1. Karta, CVV yoki SMS-kod kiritgan bo'lsangiz — karta va onlayn-bankni zudlik bilan bloklang.",
        "2. Servisni faqat rasmiy sayt/ilova orqali qo'lda oching.",
        "3. Havola, chat, chek va kanal/akkaunt nomini saqlang.",
        "",
        "Tekshirilgan raqamlar:",
        contactList(banks, lang),
        contactList(payments, lang),
        "",
        "Tahdid, tovlamachilik yoki soxta hujjatlar bo'lsa:",
        contactList(protectionContacts, lang),
      ],
      en: [
        profile === "delivery" ? "🚚 Delivery/top-up help" : "🏛️ Government grant help",
        "",
        "1. If you entered card data, CVV, or an SMS code, urgently block the card and online banking.",
        "2. Open the service only manually through the official site/app.",
        "3. Save the link, chat, receipt, and channel/account name.",
        "",
        "Verified numbers:",
        contactList(banks, lang),
        contactList(payments, lang),
        "",
        "If there are threats, extortion, or forged documents:",
        contactList(protectionContacts, lang),
      ],
    };
    return lines[lang].join("\n");
  }

  if (profile === "crypto") {
    const lines: Record<Lang, string[]> = {
      ru: [
        "🆘 Крипто/TON: что делать",
        "",
        "1. Если seed-фразу или приватный ключ уже ввели — создайте новый кошелёк с чистого устройства и перенесите активы.",
        "2. Не платите «комиссию за вывод», «разморозку» или «верификацию».",
        "3. Сохраните ссылку, адрес кошелька, хэш операции и переписку.",
        "",
        "Если была карта/перевод через банк — звоните в банк. Если есть угрозы — обращайтесь:",
        contactList(banks, lang),
        contactList(protectionContacts, lang),
      ],
      uz: [
        "🆘 Kripto/TON: nima qilish kerak",
        "",
        "1. Seed-fraza yoki maxfiy kalit kiritilgan bo'lsa — toza qurilmadan yangi hamyon yarating va aktivlarni o'tkazing.",
        "2. «Yechib olish», «muzdan tushirish» yoki «verifikatsiya» komissiyasini to'lamang.",
        "3. Havola, hamyon manzili, operatsiya xeshi va yozishmani saqlang.",
        "",
        "Karta/bank o'tkazmasi bo'lgan bo'lsa — bankka qo'ng'iroq qiling. Tahdid bo'lsa — murojaat qiling:",
        contactList(banks, lang),
        contactList(protectionContacts, lang),
      ],
      en: [
        "🆘 Crypto/TON: what to do",
        "",
        "1. If a seed phrase or private key was entered, create a new wallet from a clean device and move assets.",
        "2. Do not pay “withdrawal”, “unfreeze”, or “verification” fees.",
        "3. Save the link, wallet address, transaction hash, and chat.",
        "",
        "If a card/bank transfer was involved, call your bank. If there are threats, contact:",
        contactList(banks, lang),
        contactList(protectionContacts, lang),
      ],
    };
    return lines[lang].join("\n");
  }

  const lines: Record<Lang, string[]> = {
    ru: [
      "📞 Безопасный обратный звонок",
      "",
      "1. Не звоните на входящий номер и на номер из SMS.",
      "2. Откройте приложение банка, карту или номер на официальном сайте.",
      "3. Наберите номер сами. Если волнуетесь, попросите близкого быть рядом.",
      "",
      "Что сказать оператору:",
      "«Мне звонили и просили код, деньги или приложение. Проверьте мой счёт и заблокируйте рискованные операции».",
      "",
      "Проверенные номера:",
      contactList(banks, lang),
      contactList(payments, lang),
    ],
    uz: [
      "📞 Xavfsiz qayta qo'ng'iroq",
      "",
      "1. Kiruvchi raqamga yoki SMSdagi raqamga qo'ng'iroq qilmang.",
      "2. Bank ilovasi, karta yoki rasmiy saytni oching.",
      "3. Raqamni o'zingiz tering. Hayajonlansangiz, yaqiningiz yoningizda bo'lsin.",
      "",
      "Operatorga shunday deng:",
      "«Menga qo'ng'iroq qilib kod, pul yoki ilova so'rashdi. Hisobimni tekshirib, xavfli operatsiyalarni bloklang».",
      "",
      "Tekshirilgan raqamlar:",
      contactList(banks, lang),
      contactList(payments, lang),
    ],
    en: [
      "📞 Safe callback",
      "",
      "1. Do not call the incoming number or a number from SMS.",
      "2. Open the bank app, your card, or the official website.",
      "3. Dial the number yourself. If you are stressed, ask someone trusted to stay with you.",
      "",
      "What to say to the operator:",
      "“Someone called and asked for a code, money, or an app. Please check my account and block risky operations.”",
      "",
      "Verified numbers:",
      contactList(banks, lang),
      contactList(payments, lang),
    ],
  };
  return lines[lang].join("\n");
}

function guidedTrustedPersonText(
  panicId: PanicScenarioId,
  lang: Lang,
  options: EmergencyFollowUpTextOptions = {},
): string {
  const forHelper = helperRequest(panicId, lang, options.liveCallContext);
  const profile = followUpProfile(panicId);

  if (panicId === 6) {
    const context = options.liveCallContext ?? "generic";
    const lines: Record<LiveCallContext, Record<Lang, string[]>> = {
      generic: {
        ru: [
          "👪 Позовите человека, которому доверяете",
          "",
          "Это не слабость. В мошеннических звонках специально торопят, чтобы человек остался один и ошибся.",
          "",
          "Сделайте так:",
          "1. Позвоните близкому или отправьте готовый текст ниже.",
          "2. Найдите номер организации на её сайте. Не набирайте номер, который дал собеседник.",
          "3. Не пересылайте SMS-код, PIN, CVV, пароль, документы или фото карты.",
          "",
          `Готовый текст: ${forHelper}`,
        ],
        uz: [
          "👪 Ishonchli yaqiningizni chaqiring",
          "",
          "Bu zaiflik emas. Firibgarlar odam yolg'iz qolib xato qilishi uchun ataylab shoshiradi.",
          "",
          "Shunday qiling:",
          "1. Yaqiningizga qo'ng'iroq qiling yoki pastdagi tayyor matnni yuboring.",
          "2. Tashkilotning telefonini uning saytidan toping. Suhbatdosh bergan raqamga qo‘ng‘iroq qilmang.",
          "3. SMS-kod, PIN, CVV, parol, hujjat yoki karta rasmini yubormang.",
          "",
          `Tayyor matn: ${forHelper}`,
        ],
        en: [
          "👪 Call someone you trust",
          "",
          "This is not weakness. Scam calls deliberately rush people so they stay alone and make a mistake.",
          "",
          "Do this:",
          "1. Call a trusted person or send the ready text below.",
          "2. Look up the organisation’s number on its website. Don’t use a number the caller gave you.",
          "3. Do not send SMS codes, PINs, CVVs, passwords, documents, or card photos.",
          "",
          `Ready text: ${forHelper}`,
        ],
      },
      bank: {
        ru: [
          "👪 Позовите человека, которому доверяете",
          "",
          "Это не слабость. В мошеннических звонках специально торопят, чтобы человек остался один и ошибся.",
          "",
          "Сделайте так:",
          "1. Позвоните близкому или отправьте готовый текст ниже.",
          "2. Попросите: «Пожалуйста, побудь со мной 5 минут, пока я звоню в банк по официальному номеру».",
          "3. Не пересылайте SMS-код, PIN, CVV, пароль или фото карты.",
          "",
          `Готовый текст: ${forHelper}`,
        ],
        uz: [
          "👪 Ishonchli yaqiningizni chaqiring",
          "",
          "Bu zaiflik emas. Firibgarlar odam yolg'iz qolib xato qilishi uchun ataylab shoshiradi.",
          "",
          "Shunday qiling:",
          "1. Yaqiningizga qo'ng'iroq qiling yoki pastdagi tayyor matnni yuboring.",
          "2. So'rang: «Bankka rasmiy raqam orqali qo'ng'iroq qilgunimcha 5 daqiqa yonimda bo'ling».",
          "3. SMS-kod, PIN, CVV, parol yoki karta rasmini yubormang.",
          "",
          `Tayyor matn: ${forHelper}`,
        ],
        en: [
          "👪 Call someone you trust",
          "",
          "This is not weakness. Scam calls deliberately rush people so they stay alone and make a mistake.",
          "",
          "Do this:",
          "1. Call a trusted person or send the ready text below.",
          "2. Ask: “Stay with me for 5 minutes while I call the bank using an official number.”",
          "3. Do not send SMS codes, PINs, CVVs, passwords, or card photos.",
          "",
          `Ready text: ${forHelper}`,
        ],
      },
      government: {
        ru: [
          "👪 Позовите человека, которому доверяете",
          "",
          "Это не слабость. При звонках от имени госорганов мошенники часто давят страхом и срочностью.",
          "",
          "Сделайте так:",
          "1. Позвоните близкому или отправьте готовый текст ниже.",
          "2. Попросите: «Побудь со мной, пока я проверяю это через официальный сайт, приложение или номер госоргана».",
          "3. Не передавайте коды, паспортные данные, документы, карту или оплату.",
          "",
          `Готовый текст: ${forHelper}`,
        ],
        uz: [
          "👪 Ishonchli yaqiningizni chaqiring",
          "",
          "Bu zaiflik emas. Davlat idorasi nomidan qo'ng'iroqlarda firibgarlar ko'pincha qo'rquv va shoshilinchlikka bosadi.",
          "",
          "Shunday qiling:",
          "1. Yaqiningizga qo'ng'iroq qiling yoki pastdagi tayyor matnni yuboring.",
          "2. So'rang: «Buni davlat idorasining rasmiy sayti, ilovasi yoki raqami orqali tekshirgunimcha yonimda bo'ling».",
          "3. Kod, pasport ma'lumoti, hujjat, karta yoki to'lov bermang.",
          "",
          `Tayyor matn: ${forHelper}`,
        ],
        en: [
          "👪 Call someone you trust",
          "",
          "This is not weakness. Calls claiming to be from public offices often use fear and urgency.",
          "",
          "Do this:",
          "1. Call a trusted person or send the ready text below.",
          "2. Ask: “Stay with me while I verify this through the government office's official site, app, or number.”",
          "3. Do not share codes, passport data, documents, cards, or payments.",
          "",
          `Ready text: ${forHelper}`,
        ],
      },
      operator: {
        ru: [
          "👪 Позовите человека, которому доверяете",
          "",
          "Это не слабость. При SIM-swap и звонках от оператора мошенники торопят, чтобы перехватить номер или код.",
          "",
          "Сделайте так:",
          "1. Позвоните близкому или отправьте готовый текст ниже.",
          "2. Попросите: «Побудь со мной, пока я проверяю заявку у оператора связи по официальному номеру».",
          "3. Не подтверждайте SIM/eSIM, перенос номера, SMS-код или доступы.",
          "",
          `Готовый текст: ${forHelper}`,
        ],
        uz: [
          "👪 Ishonchli yaqiningizni chaqiring",
          "",
          "Bu zaiflik emas. SIM-swap va operator nomidan qo'ng'iroqlarda firibgarlar raqam yoki kodni egallash uchun shoshiradi.",
          "",
          "Shunday qiling:",
          "1. Yaqiningizga qo'ng'iroq qiling yoki pastdagi tayyor matnni yuboring.",
          "2. So'rang: «Operatorga rasmiy raqam orqali arizani tekshirgunimcha yonimda bo'ling».",
          "3. SIM/eSIM, raqam ko'chirish, SMS-kod yoki kirishni tasdiqlamang.",
          "",
          `Tayyor matn: ${forHelper}`,
        ],
        en: [
          "👪 Call someone you trust",
          "",
          "This is not weakness. In SIM-swap and operator-call scams, attackers rush people to capture a number or code.",
          "",
          "Do this:",
          "1. Call a trusted person or send the ready text below.",
          "2. Ask: “Stay with me while I verify the request with the mobile operator using an official number.”",
          "3. Do not confirm SIM/eSIM, number transfer, SMS codes, or access.",
          "",
          `Ready text: ${forHelper}`,
        ],
      },
      relative: {
        ru: [
          "👪 Позовите другого человека, которому доверяете",
          "",
          "Это не слабость. В схемах «близкий в беде» мошенники давят эмоциями, чтобы вы не успели перепроверить.",
          "",
          "Сделайте так:",
          "1. Позвоните другому родственнику или другу семьи.",
          "2. Попросите: «Побудь со мной, пока я перезвоню по сохранённому номеру и проверю кодовое слово».",
          "3. Не пересылайте SMS-код, карту, паспорт, чек или фото документов.",
          "",
          `Готовый текст: ${forHelper}`,
        ],
        uz: [
          "👪 Ishonchli boshqa odamni chaqiring",
          "",
          "Bu zaiflik emas. «Yaqin inson muammoda» sxemalarida firibgarlar tekshirishga ulgurmasligingiz uchun his-tuyg'uga bosadi.",
          "",
          "Shunday qiling:",
          "1. Boshqa qarindosh yoki oila do'stiga qo'ng'iroq qiling.",
          "2. So'rang: «Saqlangan raqamga qayta qo'ng'iroq qilib, kod so'zni tekshirgunimcha yonimda bo'ling».",
          "3. SMS-kod, karta, pasport, chek yoki hujjat rasmini yubormang.",
          "",
          `Tayyor matn: ${forHelper}`,
        ],
        en: [
          "👪 Call another person you trust",
          "",
          "This is not weakness. In “loved one in trouble” scams, attackers use emotion so you do not have time to verify.",
          "",
          "Do this:",
          "1. Call another relative or family friend.",
          "2. Ask: “Stay with me while I call back on the saved number and check the code word.”",
          "3. Do not forward SMS codes, card data, passport data, receipts, or document photos.",
          "",
          `Ready text: ${forHelper}`,
        ],
      },
    };
    return lines[context][lang].join("\n");
  }

  if (profile === "minor") {
    const minorLines: Record<Lang, string[]> = {
      ru: [
        "👪 Позови взрослого, которому доверяешь",
        "",
        "Ты не виноват(а), и тебя не должны ругать за то, что ты попросил(а) помощи.",
        "",
        "Сделай так:",
        "1. Покажи переписку взрослому рядом: родителю, родственнику, учителю или тренеру.",
        "2. Не удаляй чат до скриншотов и не отвечай угрожающему.",
        "3. Если первый взрослый не помогает — скажи другому. Это важно.",
        "",
        `Готовый текст: ${forHelper}`,
      ],
      uz: [
        "👪 Ishonchli kattani chaqir",
        "",
        "Sen aybdor emassan, yordam so'raganing uchun seni koyishlari kerak emas.",
        "",
        "Shunday qil:",
        "1. Yozishmani yoningdagi kattaga ko'rsat: ota-ona, qarindosh, o'qituvchi yoki murabbiy.",
        "2. Skrinshotgacha chatni o'chirma va tahdid qilayotgan odamga javob berma.",
        "3. Birinchi katta yordam bermasa — boshqasiga ayt. Bu muhim.",
        "",
        `Tayyor matn: ${forHelper}`,
      ],
      en: [
        "👪 Call an adult you trust",
        "",
        "You are not to blame, and you should not be punished for asking for help.",
        "",
        "Do this:",
        "1. Show the chat to an adult nearby: a parent, relative, teacher, or coach.",
        "2. Do not delete the chat before screenshots and do not reply to the person threatening you.",
        "3. If the first adult does not help, tell another one. This matters.",
        "",
        `Ready text: ${forHelper}`,
      ],
    };
    return minorLines[lang].join("\n");
  }

  if (panicId === 9) {
    const publicationLines: Record<Lang, string[]> = {
      ru: [
        "👪 Позовите человека, которому доверяете",
        "",
        "При угрозе публикации важно быстро сохранить ссылки и не платить за «удаление».",
        "",
        "Сделайте так:",
        "1. Попросите близкого помочь сохранить ссылку на пост/профиль, скриншоты и время угроз.",
        "2. Если уже опубликовано — вместе отправьте жалобу в поддержку платформы.",
        "3. Не открывайте ссылки от угрожающего и не ведите переговоры об оплате.",
        "",
        `Готовый текст: ${forHelper}`,
      ],
      uz: [
        "👪 Ishonchli yaqiningizni chaqiring",
        "",
        "E'lon qilish tahdidida havolalarni tez saqlash va «o'chirish» uchun to'lamaslik muhim.",
        "",
        "Shunday qiling:",
        "1. Yaqiningizdan post/profil havolasi, skrinshotlar va tahdid vaqtlarini saqlashga yordam so'rang.",
        "2. Allaqachon e'lon qilingan bo'lsa — platformaga birga shikoyat yuboring.",
        "3. Tahdid qiluvchi yuborgan havolalarni ochmang va to'lov bo'yicha muzokara qilmang.",
        "",
        `Tayyor matn: ${forHelper}`,
      ],
      en: [
        "👪 Call someone you trust",
        "",
        "With a publication threat, the priority is saving links quickly and not paying for “deletion”.",
        "",
        "Do this:",
        "1. Ask someone trusted to help save the post/profile link, screenshots, and threat times.",
        "2. If it is already published, report it to platform support together.",
        "3. Do not open links from the person threatening you and do not negotiate payment.",
        "",
        `Ready text: ${forHelper}`,
      ],
    };
    return publicationLines[lang].join("\n");
  }

  const lines: Record<Lang, string[]> =
    profile === "blackmail"
      ? {
          ru: [
            "👪 Позовите человека, которому доверяете",
            "",
            "Это не слабость. При угрозах и шантаже мошенники специально изолируют человека, чтобы он боялся просить помощи.",
            "",
            "Сделайте так:",
            "1. Позовите взрослого или близкого прямо сейчас.",
            "2. Попросите быть рядом, пока вы сохраняете скриншоты и блокируете контакт.",
            "3. Не платите и не отправляйте новые фото, видео, документы или коды.",
            "",
            `Готовый текст: ${forHelper}`,
          ],
          uz: [
            "👪 Ishonchli yaqiningizni chaqiring",
            "",
            "Bu zaiflik emas. Tahdid va shantajda firibgarlar odam yordam so'rashdan qo'rqishi uchun uni ataylab yolg'iz qoldiradi.",
            "",
            "Shunday qiling:",
            "1. Hozir ishonchli katta odamni yoki yaqiningizni chaqiring.",
            "2. Skrinshotlarni saqlash va kontaktni bloklash paytida yoningizda bo'lishini so'rang.",
            "3. To'lamang, yangi foto, video, hujjat yoki kod yubormang.",
            "",
            `Tayyor matn: ${forHelper}`,
          ],
          en: [
            "👪 Call someone you trust",
            "",
            "This is not weakness. In blackmail and threats, scammers deliberately isolate people so they are afraid to ask for help.",
            "",
            "Do this:",
            "1. Call a trusted adult or trusted person right now.",
            "2. Ask them to stay with you while you save screenshots and block the contact.",
            "3. Do not pay or send more photos, videos, documents, or codes.",
            "",
            `Ready text: ${forHelper}`,
          ],
        }
      : profile === "romance"
        ? {
            ru: [
              "👪 Позовите человека, которому доверяете",
              "",
              "Это не слабость. В романтических схемах часто торопят, давят жалостью и просят держать всё в секрете.",
              "",
              "Сделайте так:",
              "1. Попросите близкого посмотреть переписку со стороны.",
              "2. Не переводите деньги, не берите кредит и не покупайте подарочные карты или криптовалюту для этого человека.",
              "3. Не отправляйте документы, фото карты, коды или интимные материалы.",
              "",
              `Готовый текст: ${forHelper}`,
            ],
            uz: [
              "👪 Ishonchli yaqiningizni chaqiring",
              "",
              "Bu zaiflik emas. Romantik sxemalarda ko'pincha shoshirishadi, rahm-shafqatga bosishadi va hammasini sir saqlashni so'rashadi.",
              "",
              "Shunday qiling:",
              "1. Yaqiningizdan yozishmani tashqaridan ko'rib berishni so'rang.",
              "2. Pul o'tkazish, kredit, sovg'a kartalari va kriptoga pauza qiling.",
              "3. Hujjat, karta rasmi, kod yoki shaxsiy material yubormang.",
              "",
              `Tayyor matn: ${forHelper}`,
            ],
            en: [
              "👪 Call someone you trust",
              "",
              "This is not weakness. Romance scams often rush people, use pity, and ask them to keep everything secret.",
              "",
              "Do this:",
              "1. Ask someone trusted to review the chat from the outside.",
              "2. Pause transfers, loans, gift cards, and crypto.",
              "3. Do not send documents, card photos, codes, or intimate material.",
              "",
              `Ready text: ${forHelper}`,
            ],
          }
        : profile === "telegram_recovery"
          ? {
              ru: [
                "👪 Позовите человека, которому доверяете",
                "",
                "Это не слабость. Когда аккаунт захватили, важно быстро предупредить людей и не спорить с тем, кто пишет от вашего имени.",
                "",
                "Сделайте так:",
                "1. Попросите близкого помочь предупредить ваши контакты.",
                "2. Восстанавливайте доступ только через Telegram на своём устройстве.",
                "3. Не пересылайте Telegram-код, пароль, SMS-коды или фото документов.",
                "",
                `Готовый текст: ${forHelper}`,
              ],
              uz: [
                "👪 Ishonchli yaqiningizni chaqiring",
                "",
                "Bu zaiflik emas. Akkaunt egallanganda odamlarni tez ogohlantirish va sizning nomingizdan yozayotgan odam bilan tortishmaslik muhim.",
                "",
                "Shunday qiling:",
                "1. Yaqiningizdan kontaktlaringizni ogohlantirishga yordam berishini so'rang.",
                "2. Kirishni faqat o'z qurilmangizdagi Telegram orqali tiklang.",
                "3. Telegram-kod, parol, SMS-kod yoki hujjat rasmini yubormang.",
                "",
                `Tayyor matn: ${forHelper}`,
              ],
              en: [
                "👪 Call someone you trust",
                "",
                "This is not weakness. When an account is taken over, it is important to warn people quickly and not argue with whoever is using it.",
                "",
                "Do this:",
                "1. Ask someone trusted to help warn your contacts.",
                "2. Recover access only through Telegram on your own device.",
                "3. Do not send Telegram codes, passwords, SMS codes, or document photos.",
                "",
                `Ready text: ${forHelper}`,
              ],
            }
          : profile === "malware"
            ? {
                ru: [
                  "👪 Позовите человека, которому доверяете",
                  "",
                  "Если близкий рядом, попросите у него телефон, чтобы позвонить в банк.",
                  "",
                  "Сделайте так:",
                  "1. Включите авиарежим и выключите Wi-Fi. Не открывайте на этом телефоне банковское приложение.",
                  "2. Позвоните в банк с другого телефона. Номер есть на обороте карты.",
                  "3. Не пересылайте SMS-код, PIN, CVV, пароль или фото карты.",
                  "",
                  `Готовый текст: ${forHelper}`,
                ],
                uz: [
                  "👪 Ishonchli yaqiningizni chaqiring",
                  "",
                  "Yaqiningiz yoningizda bo‘lsa, bankka qo‘ng‘iroq qilish uchun telefonini so‘rang.",
                  "",
                  "Shunday qiling:",
                  "1. Parvoz rejimini yoqing va Wi-Fi’ni o‘chiring. Bu telefonda bank ilovasini ochmang.",
                  "2. Boshqa telefondan kartangizning orqasidagi bank raqamiga qo‘ng‘iroq qiling.",
                  "3. SMS-kod, PIN, CVV, parol yoki karta rasmini yubormang.",
                  "",
                  `Tayyor matn: ${forHelper}`,
                ],
                en: [
                  "👪 Call someone you trust",
                  "",
                  "If someone you trust is nearby, ask to use their phone to call your bank.",
                  "",
                  "Do this:",
                  "1. Turn on airplane mode and switch off Wi-Fi. Don’t open your banking app on this phone.",
                  "2. Use another phone to call your bank at the number on the back of your card.",
                  "3. Do not send SMS codes, PINs, CVVs, passwords, or card photos.",
                  "",
                  `Ready text: ${forHelper}`,
                ],
              }
            : profile === "voice_clone"
              ? {
                  ru: [
                    "👪 Позовите человека, которому доверяете",
                    "",
                    "Это не слабость. При подделке голоса специально давят на страх за близкого.",
                    "",
                    "Сделайте так:",
                    "1. Позвоните другому родственнику или другу семьи.",
                    "2. Попросите вместе перезвонить человеку по сохранённому номеру.",
                    "3. Не пересылайте SMS-код, PIN, CVV, пароль или фото карты.",
                    "",
                    `Готовый текст: ${forHelper}`,
                  ],
                  uz: [
                    "👪 Ishonchli yaqiningizni chaqiring",
                    "",
                    "Bu zaiflik emas. Ovoz soxtalashtirilganda yaqin odam uchun qo'rquvga bosim qilishadi.",
                    "",
                    "Shunday qiling:",
                    "1. Boshqa qarindosh yoki oilaviy do'stga qo'ng'iroq qiling.",
                    "2. Odamga saqlangan raqam orqali birga qayta qo'ng'iroq qilishni so'rang.",
                    "3. SMS-kod, PIN, CVV, parol yoki karta rasmini yubormang.",
                    "",
                    `Tayyor matn: ${forHelper}`,
                  ],
                  en: [
                    "👪 Call someone you trust",
                    "",
                    "This is not weakness. Voice-clone scams deliberately pressure people with fear for someone close.",
                    "",
                    "Do this:",
                    "1. Call another relative or family friend.",
                    "2. Ask them to help call the person back using a saved number.",
                    "3. Do not send SMS codes, PINs, CVVs, passwords, or card photos.",
                    "",
                    `Ready text: ${forHelper}`,
                  ],
                }
              : profile === "fake_job" ||
                  profile === "delivery" ||
                  profile === "crypto" ||
                  profile === "government_grant"
                ? {
                    ru: [
                      "👪 Позовите человека, которому доверяете",
                      "",
                      "Это не слабость. В схемах с работой, доставкой, крипто и выплатами специально торопят, чтобы человек не проверил источник.",
                      "",
                      "Сделайте так:",
                      "1. Попросите близкого посмотреть ссылку/переписку со стороны.",
                      "2. Не платите, не вводите коды и не отправляйте документы. Не подключайте кошелёк и не устанавливайте приложения по чужой просьбе.",
                      "3. Если уже ввели карту/код или перевели деньги — вместе позвоните в банк по официальному номеру.",
                      "",
                      `Готовый текст: ${forHelper}`,
                    ],
                    uz: [
                      "👪 Ishonchli yaqiningizni chaqiring",
                      "",
                      "Bu zaiflik emas. Ish, yetkazish, kripto va to'lov sxemalarida manbani tekshirmaslik uchun odamni ataylab shoshirishadi.",
                      "",
                      "Shunday qiling:",
                      "1. Yaqiningizdan havola/yozishmani tashqaridan ko'rib berishni so'rang.",
                      "2. To'lov, kodlar, hujjatlar, wallet connect va ilova o'rnatishga pauza qiling.",
                      "3. Karta/kod kiritgan yoki pul yuborgan bo'lsangiz — bankka rasmiy raqam orqali birga qo'ng'iroq qiling.",
                      "",
                      `Tayyor matn: ${forHelper}`,
                    ],
                    en: [
                      "👪 Call someone you trust",
                      "",
                      "This is not weakness. Job, delivery, crypto, and benefit scams deliberately rush people before they verify the source.",
                      "",
                      "Do this:",
                      "1. Ask someone trusted to review the link/chat from the outside.",
                      "2. Pause payments, codes, documents, wallet connect, and app installs.",
                      "3. If you entered card/code data or sent money, call the bank together using an official number.",
                      "",
                      `Ready text: ${forHelper}`,
                    ],
                  }
                : {
                    ru: [
                      "👪 Позовите человека, которому доверяете",
                      "",
                      "Это не слабость. В мошеннических звонках специально торопят, чтобы человек остался один и ошибся.",
                      "",
                      "Сделайте так:",
                      "1. Позвоните близкому или отправьте готовый текст ниже.",
                      "2. Попросите: «Пожалуйста, побудь со мной 5 минут, пока я звоню в банк по официальному номеру».",
                      "3. Не пересылайте SMS-код, PIN, CVV, пароль или фото карты.",
                      "",
                      `Готовый текст: ${forHelper}`,
                    ],
                    uz: [
                      "👪 Ishonchli yaqiningizni chaqiring",
                      "",
                      "Bu zaiflik emas. Firibgarlar odam yolg'iz qolib xato qilishi uchun ataylab shoshiradi.",
                      "",
                      "Shunday qiling:",
                      "1. Yaqiningizga qo'ng'iroq qiling yoki pastdagi tayyor matnni yuboring.",
                      "2. So'rang: «Bankka rasmiy raqam orqali qo'ng'iroq qilgunimcha 5 daqiqa yonimda bo'ling».",
                      "3. SMS-kod, PIN, CVV, parol yoki karta rasmini yubormang.",
                      "",
                      `Tayyor matn: ${forHelper}`,
                    ],
                    en: [
                      "👪 Call someone you trust",
                      "",
                      "This is not weakness. Scam calls deliberately rush people so they stay alone and make a mistake.",
                      "",
                      "Do this:",
                      "1. Call a trusted person or send the ready text below.",
                      "2. Ask: “Stay with me for 5 minutes while I call the bank using an official number.”",
                      "3. Do not send SMS codes, PINs, CVVs, passwords, or card photos.",
                      "",
                      `Ready text: ${forHelper}`,
                    ],
                  };
  return lines[lang].join("\n");
}

function financialGuidedScriptLines(
  panicId: PanicScenarioId,
  forHelper: string,
  lang: Lang,
): string[] | null {
  if (panicId === 1) {
    const lines: Record<Lang, string[]> = {
      ru: [
        "💬 Готовая фраза",
        "",
        "Код уже отправлен. Позвоните в свой банк.",
        "",
        "Если человек ещё на линии — не спорьте. Скажите и кладите трубку:",
        "",
        "«Стоп. Я больше ничего не подтверждаю.»",
        "",
        "Близкому человеку скажите:",
        forHelper,
      ],
      uz: [
        "💬 Tayyor jumla",
        "",
        "Kod allaqachon yuborilgan. Hozir maqsad — pulga kirishni yopish.",
        "",
        "Agar odam hali liniyada bo'lsa — tortishmang. Ayting va qo'ng'iroqni tugating:",
        "",
        "«To'xtang. Endi hech narsani tasdiqlamayman.»",
        "",
        "Yaqiningizga shunday deng:",
        forHelper,
      ],
      en: [
        "💬 Ready phrase",
        "",
        "The code has already been sent. The goal now is to close access to your money.",
        "",
        "If the person is still on the line, do not argue. Say this and hang up:",
        "",
        "“Stop. I will not confirm anything else.”",
        "",
        "Tell someone trusted:",
        forHelper,
      ],
    };
    return lines[lang];
  }

  if (panicId === 3) {
    const lines: Record<Lang, string[]> = {
      ru: [
        "💬 Готовая фраза",
        "",
        "Перевод уже сделан. Позвоните в банк и спросите, можно ли его остановить.",
        "",
        "Банку по телефону скажите:",
        "",
        BANK_INCIDENT_PHRASE[3].ru,
        "",
        "Близкому человеку скажите:",
        forHelper,
      ],
      uz: [
        "💬 Tayyor jumla",
        "",
        "Pulni yuborgan bo‘lsangiz, bankka qo‘ng‘iroq qiling. O‘tkazmani to‘xtatish mumkinmi, deb so‘rang.",
        "",
        "Bankka telefonda shunday deng:",
        "",
        BANK_INCIDENT_PHRASE[3].uz,
        "",
        "Yaqiningizga shunday deng:",
        forHelper,
      ],
      en: [
        "💬 Ready phrase",
        "",
        "Call your bank and ask if it can stop the transfer.",
        "",
        "Tell the bank by phone:",
        "",
        BANK_INCIDENT_PHRASE[3].en,
        "",
        "Tell someone trusted:",
        forHelper,
      ],
    };
    return lines[lang];
  }

  if (panicId === 4) {
    const lines: Record<Lang, string[]> = {
      ru: [
        "💬 Готовая фраза",
        "",
        "Данные карты уже могли попасть к посторонним. Сейчас главное — заблокировать карту.",
        "",
        "Банку скажите:",
        "",
        BANK_INCIDENT_PHRASE[4].ru,
        "",
        "Близкому человеку скажите:",
        forHelper,
      ],
      uz: [
        "💬 Tayyor jumla",
        "",
        "Karta ma'lumotlari begonalarga o'tgan bo'lishi mumkin. Hozir eng muhimi — kartani bloklash.",
        "",
        "Bankka shunday deng:",
        "",
        BANK_INCIDENT_PHRASE[4].uz,
        "",
        "Yaqiningizga shunday deng:",
        forHelper,
      ],
      en: [
        "💬 Ready phrase",
        "",
        "Your card details may already be exposed. The main step now is to block the card.",
        "",
        "Tell the bank:",
        "",
        BANK_INCIDENT_PHRASE[4].en,
        "",
        "Tell someone trusted:",
        forHelper,
      ],
    };
    return lines[lang];
  }

  return null;
}

function guidedScriptText(
  panicId: PanicScenarioId,
  lang: Lang,
  options: EmergencyFollowUpTextOptions = {},
): string {
  const forHelper = helperRequest(panicId, lang, options.liveCallContext);
  const profile = followUpProfile(panicId);
  const financialLines =
    profile === "financial" ? financialGuidedScriptLines(panicId, forHelper, lang) : null;
  if (financialLines) return financialLines.join("\n");

  if (panicId === 6) {
    const context = options.liveCallContext ?? "generic";
    const lines: Record<LiveCallContext, Record<Lang, string[]>> = {
      generic: {
        ru: [
          "💬 Готовая фраза",
          "",
          "Если человек на линии — не спорьте. Прочитайте одну фразу и завершите разговор:",
          "",
          "«Нет, ничего подтверждать не буду. До свидания».",
          "",
          "Если рядом близкий, скажите ему:",
          forHelper,
        ],
        uz: [
          "💬 Tayyor jumla",
          "",
          "Agar odam hali liniyada bo'lsa — tortishmang. Bitta jumlani o'qing va suhbatni tugating:",
          "",
          "«Yo‘q, hech narsani tasdiqlamayman. Xayr».",
          "",
          "Yaqiningiz yoningizda bo'lsa, shunday deng:",
          forHelper,
        ],
        en: [
          "💬 Ready phrase",
          "",
          "If the person is still on the line, do not argue. Read one sentence and end the call:",
          "",
          "“No, I’m not confirming anything. Goodbye.”",
          "",
          "If someone trusted is nearby, tell them:",
          forHelper,
        ],
      },
      bank: {
        ru: [
          "💬 Готовая фраза",
          "",
          "Если человек на линии — не спорьте. Прочитайте одну фразу и завершите разговор:",
          "",
          "«Спасибо, я сам позвоню в банк».",
          "",
          "Если рядом близкий, скажите ему:",
          forHelper,
        ],
        uz: [
          "💬 Tayyor jumla",
          "",
          "Agar odam hali liniyada bo'lsa — tortishmang. Bitta jumlani o'qing va suhbatni tugating:",
          "",
          "«Rahmat, bankka o‘zim qo‘ng‘iroq qilaman».",
          "",
          "Yaqiningiz yoningizda bo'lsa, shunday deng:",
          forHelper,
        ],
        en: [
          "💬 Ready phrase",
          "",
          "If the person is still on the line, do not argue. Read one sentence and end the call:",
          "",
          "“Thanks. I’ll call my bank myself.”",
          "",
          "If someone trusted is nearby, tell them:",
          forHelper,
        ],
      },
      government: {
        ru: [
          "💬 Готовая фраза",
          "",
          "Если человек на линии — не спорьте. Прочитайте одну фразу и завершите разговор:",
          "",
          "«Я позвоню в ваше ведомство и спрошу».",
          "",
          "Если рядом близкий, скажите ему:",
          forHelper,
        ],
        uz: [
          "💬 Tayyor jumla",
          "",
          "Agar odam hali liniyada bo'lsa — tortishmang. Bitta jumlani o'qing va suhbatni tugating:",
          "",
          "«Idorangizga o‘zim qo‘ng‘iroq qilib so‘rayman».",
          "",
          "Yaqiningiz yoningizda bo'lsa, shunday deng:",
          forHelper,
        ],
        en: [
          "💬 Ready phrase",
          "",
          "If the person is still on the line, do not argue. Read one sentence and end the call:",
          "",
          "“I’ll call your office myself and ask.”",
          "",
          "If someone trusted is nearby, tell them:",
          forHelper,
        ],
      },
      operator: {
        ru: [
          "💬 Готовая фраза",
          "",
          "Если человек на линии — не спорьте. Прочитайте одну фразу и завершите разговор:",
          "",
          "«Код я не скажу. Я позвоню своему оператору».",
          "",
          "Если рядом близкий, скажите ему:",
          forHelper,
        ],
        uz: [
          "💬 Tayyor jumla",
          "",
          "Agar odam hali liniyada bo'lsa — tortishmang. Bitta jumlani o'qing va suhbatni tugating:",
          "",
          "«Kodni aytmayman. Operatorimga o‘zim qo‘ng‘iroq qilaman».",
          "",
          "Yaqiningiz yoningizda bo'lsa, shunday deng:",
          forHelper,
        ],
        en: [
          "💬 Ready phrase",
          "",
          "If the person is still on the line, do not argue. Read one sentence and end the call:",
          "",
          "“I’m not giving you a code. I’ll call my phone company.”",
          "",
          "If someone trusted is nearby, tell them:",
          forHelper,
        ],
      },
      relative: {
        ru: [
          "💬 Готовая фраза",
          "",
          "Если человек на линии — не спорьте и не оправдывайтесь. Прочитайте одну фразу и завершите разговор:",
          "",
          "«Я сейчас тебе перезвоню».",
          "",
          "Положите трубку и позвоните близкому по сохранённому номеру. Если у вас есть семейное кодовое слово, попросите его назвать.",
          "",
          "Если рядом близкий, скажите ему:",
          forHelper,
        ],
        uz: [
          "💬 Tayyor jumla",
          "",
          "Agar odam hali liniyada bo'lsa — tortishmang va o'zingizni oqlamang. Bitta jumlani o'qing va suhbatni tugating:",
          "",
          "«Hozir sizga o‘zim qo‘ng‘iroq qilaman».",
          "",
          "Go‘shakni qo‘ying. Yaqiningizga kontaktlardagi raqamidan qo‘ng‘iroq qiling. Oilaviy maxfiy so‘zingiz bo‘lsa, uni aytishini so‘rang.",
          "",
          "Yaqiningiz yoningizda bo'lsa, shunday deng:",
          forHelper,
        ],
        en: [
          "💬 Ready phrase",
          "",
          "If the person is still on the line, do not argue or justify yourself. Read one sentence and end the call:",
          "",
          "“I’ll call you right back.”",
          "",
          "Hang up and call your relative on the number in your contacts. If you’ve agreed on a family code word, ask them to say it.",
          "",
          "If someone trusted is nearby, tell them:",
          forHelper,
        ],
      },
    };
    return lines[context][lang].join("\n");
  }

  if (profile === "minor") {
    const minorLines: Record<Lang, string[]> = {
      ru: [
        "💬 Готовая фраза",
        "",
        "В том, что тебе угрожают, нет твоей вины.",
        "",
        "Подойди к взрослому, которому доверяешь, и скажи простыми словами:",
        "",
        "«Помоги, пожалуйста. Мне в интернете угрожают. Можно я покажу тебе сообщения?»",
        "",
        "Тому, кто угрожает, можно не отвечать. Ничего не плати и не отправляй фото или видео.",
      ],
      uz: [
        "💬 Tayyor jumla",
        "",
        "Senga tahdid qilishayotganida sening aybing yo‘q.",
        "",
        "Ishonadigan kattaga borib, oddiy so'zlar bilan ayt:",
        "",
        "«Yordamingiz kerak. Internetda meni qo‘rqitishyapti. Sizga xabarlarni ko‘rsatsam maylimi?»",
        "",
        "Tahdid qilayotganga javob bermasang ham bo'ladi. Hech narsa to'lama va foto yoki video yuborma.",
      ],
      en: [
        "💬 Ready phrase",
        "",
        "It’s not your fault that someone is threatening you.",
        "",
        "Go to an adult you trust and say it in simple words:",
        "",
        "“Can you help me? Someone online is threatening me. Can I show you the messages?”",
        "",
        "You do not have to reply to the person threatening you. Do not pay and do not send any photos or videos.",
      ],
    };
    return minorLines[lang].join("\n");
  }

  if (panicId === 9) {
    const publicationLines: Record<Lang, string[]> = {
      ru: [
        "💬 Готовая фраза",
        "",
        "Скажите человеку, которому доверяете:",
        "",
        "«Мне угрожают публикацией. Помоги сохранить сообщения с угрозами и пожаловаться на аккаунт».",
        "",
        "Тому, кто угрожает, отвечать не нужно. Оплата не гарантирует удаления — не переводите деньги.",
      ],
      uz: [
        "💬 Tayyor jumla",
        "",
        "Ishonadigan odamingizga shunday deng:",
        "",
        "«Meni shaxsiy ma’lumotlarimni tarqatish bilan qo‘rqitishyapti. Tahdidli xabarlarni saqlashga va shu akkaunt ustidan shikoyat qilishga yordam bering».",
        "",
        "Tahdid qilayotgan odamga javob berishingiz shart emas. O‘chirish uchun pul bermang: pul bersangiz ham, ma’lumot o‘chirilishiga kafolat yo‘q.",
      ],
      en: [
        "💬 Ready phrase",
        "",
        "Tell someone you trust:",
        "",
        "“Someone is threatening to post something private about me. Please help me save the threatening messages and report the account.”",
        "",
        "You do not need to reply to the person threatening you. Don’t pay for deletion: paying does not guarantee anything will be removed.",
      ],
    };
    return publicationLines[lang].join("\n");
  }

  const lines: Record<Lang, string[]> =
    profile === "blackmail"
      ? {
          ru: [
            "💬 Готовая фраза",
            "",
            "Скажите человеку, которому доверяете:",
            "",
            "«Меня шантажируют фотографиями. Побудь со мной и помоги сохранить сообщения с угрозами».",
            "",
            "Тому, кто угрожает, отвечать не нужно. Не платите и не пересылайте фото или видео.",
          ],
          uz: [
            "💬 Tayyor jumla",
            "",
            "Ishonadigan odamingizga shunday deng:",
            "",
            "«Meni suratlarimni tarqatish bilan qo‘rqitishyapti. Yonimda bo‘ling, tahdidli xabarlarni saqlashga yordam bering».",
            "",
            "Tahdid qilayotgan odamga javob berishingiz shart emas. Pul bermang, surat yoki videoni hech kimga yubormang.",
          ],
          en: [
            "💬 Ready phrase",
            "",
            "Tell someone you trust:",
            "",
            "“Someone is threatening to share private photos of me. Please stay with me and help me save the threatening messages.”",
            "",
            "You do not need to reply to the person threatening you. Don’t pay. Do not forward photos or videos.",
          ],
        }
      : profile === "romance"
        ? {
            ru: [
              "💬 Готовая фраза",
              "",
              "Если вас просят прислать деньги, можно ответить коротко:",
              "",
              "«Нет, я не буду отправлять деньги или брать кредит».",
              "",
              "Близкому человеку скажите:",
              forHelper,
            ],
            uz: [
              "💬 Tayyor jumla",
              "",
              "Pul so‘rashsa, qisqa javob bersangiz bo‘ladi:",
              "",
              "«Yo‘q, pul yubormayman. Kredit ham olmayman».",
              "",
              "Yaqiningizga shunday deng:",
              forHelper,
            ],
            en: [
              "💬 Ready phrase",
              "",
              "If they ask you for money, a short answer is enough:",
              "",
              "“No. I’m not sending money or taking out a loan.”",
              "",
              "Tell someone trusted:",
              forHelper,
            ],
          }
        : profile === "telegram_recovery"
          ? {
              ru: [
                "💬 Готовая фраза",
                "",
                "Предупредите близких по телефону или в другом чате:",
                "",
                "«Мой Telegram могли взломать. Если от меня попросят денег, ничего не переводи и не отправляй коды. Лучше позвони мне».",
                "",
                "Код для входа и пароль от Telegram никому не сообщайте.",
              ],
              uz: [
                "💬 Tayyor jumla",
                "",
                "Yaqinlaringizga telefon orqali yoki boshqa chatda ayting:",
                "",
                "«Birov Telegramimga kirgan bo‘lishi mumkin. Nomimdan pul yoki kod so‘rashsa, yubormang. Menga qo‘ng‘iroq qiling».",
                "",
                "Telegramga kirish kodi va parolini hech kimga aytmang.",
              ],
              en: [
                "💬 Ready phrase",
                "",
                "Call the people you know or message them in another chat:",
                "",
                "“Someone may be using my Telegram. If you get a message from me asking for money or codes, don’t send anything. Call me instead.”",
                "",
                "Keep your Telegram login code and password to yourself.",
              ],
            }
          : profile === "malware"
            ? {
                ru: [
                  "💬 Готовая фраза",
                  "",
                  "Если вам всё ещё звонят, можно просто положить трубку. Если хотите ответить:",
                  "",
                  "«Нет, код я не скажу. До свидания».",
                  "",
                  "Положите трубку. Включите авиарежим и выключите Wi-Fi. Не открывайте здесь приложение банка. С другого телефона позвоните в банк по номеру на карте.",
                  "",
                  "Близкому человеку скажите:",
                  forHelper,
                ],
                uz: [
                  "💬 Tayyor jumla",
                  "",
                  "Suhbat davom etayotgan bo‘lsa, go‘shakni qo‘ysangiz bo‘ladi. Javob bermoqchi bo‘lsangiz:",
                  "",
                  "«Yo‘q, kodni aytmayman. Xayr».",
                  "",
                  "Go‘shakni qo‘ying. Parvoz rejimini yoqing va Wi-Fi’ni o‘chiring. Bu telefonda bank ilovasini ochmang. Boshqa telefondan kartangizdagi raqamga qo‘ng‘iroq qiling.",
                  "",
                  "Yaqiningizga shunday deng:",
                  forHelper,
                ],
                en: [
                  "💬 Ready phrase",
                  "",
                  "You can just hang up. If you want to say something first:",
                  "",
                  "“No, I’m not giving you the code. Goodbye.”",
                  "",
                  "Hang up. Turn on airplane mode and switch off Wi-Fi. Don’t open your banking app on this phone. Use a different phone to call the bank at the number on your card.",
                  "",
                  "Tell someone trusted:",
                  forHelper,
                ],
              }
            : profile === "voice_clone"
              ? {
                  ru: [
                    "💬 Готовая фраза",
                    "",
                    "Если на линии якобы близкий человек — не спорьте и не обвиняйте. Скажите:",
                    "",
                    "«Я сейчас тебе перезвоню».",
                    "",
                    "Положите трубку. Наберите номер близкого из своих контактов, а не из последнего звонка.",
                    "",
                    "Близкому человеку рядом скажите:",
                    forHelper,
                  ],
                  uz: [
                    "💬 Tayyor jumla",
                    "",
                    "Agar liniyada go'yo yaqin odam bo'lsa — tortishmang va ayblamang. Ayting:",
                    "",
                    "«Hozir o‘zim qo‘ng‘iroq qilaman».",
                    "",
                    "Go‘shakni qo‘ying. Oxirgi qo‘ng‘iroqdagi raqamni emas, yaqiningizning kontaktlarda saqlangan raqamini tering.",
                    "",
                    "Yonizdagi yaqiningizga shunday deng:",
                    forHelper,
                  ],
                  en: [
                    "💬 Ready phrase",
                    "",
                    "If the person on the line sounds like someone close, do not argue or accuse. Say:",
                    "",
                    "“I’ll call you right back.”",
                    "",
                    "Hang up and use the number you already have in your contacts, not the one in the recent call.",
                    "",
                    "Tell someone trusted nearby:",
                    forHelper,
                  ],
                }
              : profile === "fake_job" ||
                  profile === "delivery" ||
                  profile === "crypto" ||
                  profile === "government_grant"
                ? {
                    ru: [
                      "💬 Готовая фраза",
                      "",
                      "На просьбу срочно заплатить или открыть ссылку можно не отвечать. Если хотите ответить:",
                      "",
                      "«Нет, по этой ссылке я ничего делать не буду».",
                      "",
                      "Близкому человеку скажите:",
                      forHelper,
                    ],
                    uz: [
                      "💬 Tayyor jumla",
                      "",
                      "Darrov pul to‘lashni yoki havolani ochishni so‘rashsa, javob berish shart emas. Javob bermoqchi bo‘lsangiz:",
                      "",
                      "«Yo‘q, bu havolani ochmayman».",
                      "",
                      "Yaqiningizga shunday deng:",
                      forHelper,
                    ],
                    en: [
                      "💬 Ready phrase",
                      "",
                      "You don’t have to reply to a message pushing you to pay or open a link. If you want to answer:",
                      "",
                      "“No, I’m not using that link.”",
                      "",
                      "Tell someone trusted:",
                      forHelper,
                    ],
                  }
                : {
                    ru: [
                      "💬 Готовая фраза",
                      "",
                      "Если человек на линии — не спорьте. Прочитайте одну фразу и завершите разговор:",
                      "",
                      "«Нет, спасибо. Я сам позвоню в банк».",
                      "",
                      "Если рядом близкий, скажите ему:",
                      forHelper,
                    ],
                    uz: [
                      "💬 Tayyor jumla",
                      "",
                      "Agar odam hali liniyada bo'lsa — tortishmang. Bitta jumlani o'qing va suhbatni tugating:",
                      "",
                      "«Yo‘q, rahmat. Bankka o‘zim qo‘ng‘iroq qilaman».",
                      "",
                      "Yaqiningiz yoningizda bo'lsa, shunday deng:",
                      forHelper,
                    ],
                    en: [
                      "💬 Ready phrase",
                      "",
                      "If the person is still on the line, do not argue. Read one sentence and end the call:",
                      "",
                      "“No, thanks. I’ll call my bank myself.”",
                      "",
                      "If someone trusted is nearby, tell them:",
                      forHelper,
                    ],
                  };
  return lines[lang].join("\n");
}

function guidedMoreAdviceText(
  panicId: PanicScenarioId,
  lang: Lang,
  options: EmergencyFollowUpTextOptions = {},
): string {
  if (panicId === 6) {
    const context = options.liveCallContext ?? "generic";
    const lines: Record<LiveCallContext, Record<Lang, string[]>> = {
      generic: {
        ru: [
          "✅ Хорошо, звонок завершён",
          "",
          "Следующий безопасный шаг: проверьте запрос только через официальный сайт, приложение или сохранённый номер организации.",
          "",
          "Если код, карту или документы не называли — просто спросите, был ли реальный запрос.",
          "Если уже назвали код, ввели данные или перевели деньги — нажмите «Все срочные шаги».",
        ],
        uz: [
          "✅ Yaxshi, qo'ng'iroq tugadi",
          "",
          "Keyingi xavfsiz qadam: so'rovni faqat tashkilotning rasmiy sayti, ilovasi yoki saqlangan raqami orqali tekshiring.",
          "",
          "Kod, karta yoki hujjat aytmagan bo'lsangiz — haqiqiy so'rov bo'lganmi, shuni so'rang.",
          "Kod aytgan, ma'lumot kiritgan yoki pul yuborgan bo'lsangiz — «Barcha shoshilinch qadamlar»ni bosing.",
        ],
        en: [
          "✅ Good, the call is over",
          "",
          "Next safe step: verify the request only through the organization's official site, app, or saved number.",
          "",
          "If you did not share a code, card, or documents, just ask whether there was a real request.",
          "If you already shared a code, entered data, or sent money, tap “All urgent steps.”",
        ],
      },
      bank: {
        ru: [
          "✅ Хорошо, звонок завершён",
          "",
          "Следующий безопасный шаг: перезвоните в банк только по номеру из приложения, карты или официального сайта.",
          "",
          "Если код или карту не называли — просто спросите, был ли реальный запрос.",
          "Если уже назвали банковский код, передали данные карты или перевели деньги — нажмите «Все срочные шаги».",
        ],
        uz: [
          "✅ Yaxshi, qo'ng'iroq tugadi",
          "",
          "Keyingi xavfsiz qadam: bankka faqat ilova, karta yoki rasmiy saytdagi raqam orqali qo'ng'iroq qiling.",
          "",
          "Kod yoki karta aytmagan bo'lsangiz — haqiqiy so'rov bo'lganmi, shuni so'rang.",
          "Bank kodini aytgan, karta ma’lumotlarini bergan yoki pul o‘tkazgan bo‘lsangiz, «Barcha shoshilinch qadamlar»ni bosing.",
        ],
        en: [
          "✅ Good, the call is over",
          "",
          "Next safe step: call the bank only from the app, your card, or the official website.",
          "",
          "If you did not share a code or card data, ask whether there was a real request.",
          "If you shared a bank code or card details, or sent money, tap “All urgent steps”.",
        ],
      },
      government: {
        ru: [
          "✅ Хорошо, звонок завершён",
          "",
          "Следующий безопасный шаг: проверьте запрос только через официальный сайт, приложение или номер госоргана.",
          "",
          "Если данные, код, документы или оплату не передавали — просто проверьте, был ли реальный запрос.",
          "Если уже передали данные, код или деньги — нажмите «Все срочные шаги».",
        ],
        uz: [
          "✅ Yaxshi, qo'ng'iroq tugadi",
          "",
          "Keyingi xavfsiz qadam: so'rovni faqat davlat idorasining rasmiy sayti, ilovasi yoki raqami orqali tekshiring.",
          "",
          "Ma'lumot, kod, hujjat yoki to'lov bermagan bo'lsangiz — haqiqiy so'rov bo'lganmi, tekshiring.",
          "Ma'lumot, kod yoki pul bergan bo'lsangiz — «Barcha shoshilinch qadamlar»ni bosing.",
        ],
        en: [
          "✅ Good, the call is over",
          "",
          "Next safe step: verify the request only through the government office's official site, app, or number.",
          "",
          "If you did not share data, codes, documents, or payment, just check whether there was a real request.",
          "If you already shared data, a code, or money, tap “All urgent steps.”",
        ],
      },
      operator: {
        ru: [
          "✅ Хорошо, звонок завершён",
          "",
          "Следующий безопасный шаг: проверьте заявку только через приложение, официальный сайт или номер оператора связи.",
          "",
          "Если SIM, eSIM, номер, код или доступ не подтверждали — просто спросите, была ли реальная заявка.",
          "Если уже подтверждали или называли код — нажмите «Все срочные шаги».",
        ],
        uz: [
          "✅ Yaxshi, qo'ng'iroq tugadi",
          "",
          "Keyingi xavfsiz qadam: arizani faqat operator ilovasi, rasmiy sayti yoki raqami orqali tekshiring.",
          "",
          "SIM, eSIM, raqam, kod yoki kirishni tasdiqlamagan bo'lsangiz — haqiqiy ariza bormi, so'rang.",
          "Tasdiqlagan yoki kod aytgan bo'lsangiz — «Barcha shoshilinch qadamlar»ni bosing.",
        ],
        en: [
          "✅ Good, the call is over",
          "",
          "Next safe step: verify the request only through the mobile operator's app, official site, or number.",
          "",
          "If you did not confirm a SIM, eSIM, number, code, or access, just ask whether there was a real request.",
          "If you already confirmed it or shared a code, tap “All urgent steps.”",
        ],
      },
      relative: {
        ru: [
          "✅ Хорошо, звонок завершён",
          "",
          "Следующий безопасный шаг: перезвоните близкому по сохранённому номеру или свяжитесь с другим родственником.",
          "",
          "Если личность подтвердили другим каналом — решайте спокойно, без срочности.",
          "Если не подтвердили, торопят или запрещают перезванивать — деньги не переводим и зовём близкого на помощь.",
          "Если уже перевели деньги, назвали банковский код или данные карты — нажмите «Все срочные шаги».",
        ],
        uz: [
          "✅ Yaxshi, qo'ng'iroq tugadi",
          "",
          "Keyingi xavfsiz qadam: yaqin insoningizga saqlangan raqam orqali qayta qo'ng'iroq qiling yoki boshqa qarindosh bilan bog'laning.",
          "",
          "Shaxs boshqa kanal orqali tasdiqlansa — shoshilmasdan qaror qiling.",
          "Tasdiqlanmasa, shoshirishsa yoki qayta qo'ng'iroq qilishni taqiqlashsa — pul o'tkazmang va yaqiningizni yordamga chaqiring.",
          "Pul o‘tkazgan yoki bank kodi yoki karta ma’lumotlarini bergan bo‘lsangiz, «Barcha shoshilinch qadamlar»ni bosing.",
        ],
        en: [
          "✅ Good, the call is over",
          "",
          "Next safe step: call the loved one using the saved number or contact another relative.",
          "",
          "If identity is confirmed through another channel, decide calmly without urgency.",
          "If identity is not confirmed, they rush you, or they forbid calling back, do not transfer money and call someone trusted for help.",
          "If you already sent money or shared a bank code or card details, tap “All urgent steps”.",
        ],
      },
    };
    return lines[context][lang].join("\n");
  }

  const prefix: Record<Lang, string> = {
    ru: "Двигаемся спокойно: только один безопасный шаг за раз.",
    uz: "Vahimasiz davom etamiz: bir vaqtning o'zida faqat bitta xavfsiz qadam.",
    en: "Move calmly: one safe step at a time.",
  };
  return `${prefix[lang]}\n\n${moreAdviceText(panicId, lang)}`;
}

function postCallIncidentChoiceText(lang: Lang, context?: LiveCallContext | null): string {
  const copy = {
    ru: {
      question: "Что уже произошло?",
      prompt: "Выберите то, что вы передали или сделали. Сами коды и реквизиты присылать не надо.",
      relative:
        "Если ещё ничего не передавали, перезвоните близкому по сохранённому номеру из контактов и спросите семейное кодовое слово.",
    },
    uz: {
      question: "Nima sodir bo‘ldi?",
      prompt:
        "Nima qilganingizni yoki qanday ma’lumot berganingizni tanlang. Kod yoki karta raqamining o‘zini yubormang.",
      relative:
        "Hali hech narsa bermagan bo‘lsangiz, yaqiningizga kontaktlarda saqlangan raqam orqali qo‘ng‘iroq qiling va oilaviy kod so‘zini so‘rang.",
    },
    en: {
      question: "What has already happened?",
      prompt: "Choose what you shared or did. Don’t send the code itself or your card details.",
      relative:
        "If you haven’t shared anything, call your relative on the number saved in your contacts and ask for your family code word.",
    },
  }[lang];
  return [
    FOLLOWUP_BUTTONS.full[lang],
    copy.question,
    copy.prompt,
    ...(context === "relative" ? [copy.relative] : []),
  ].join("\n\n");
}

export function buildEmergencyFollowUpText(
  action: EmergencyFollowUpAction,
  panicId: PanicScenarioId,
  lang: Lang,
  options: EmergencyFollowUpTextOptions = {},
): string {
  switch (action) {
    case "numbers":
      return contactDirectory(lang, options.liveCallContext, isBankIncident(panicId));
    case "contacts":
      if (panicId === 1) {
        const c = BANK_CODE_COPY[lang];
        const other = getBankCodeQuickContactLines(lang);
        return [
          c.button,
          "",
          c.source,
          c.say,
          "",
          contactList(getEmergencyContacts().banks, lang),
          "",
          c.other,
          ...other,
        ].join("\n");
      }
      return guidedCallbackDirectory(panicId, lang, options);
    case "script":
      return guidedScriptText(panicId, lang, options);
    case "trusted_person":
      return guidedTrustedPersonText(panicId, lang, options);
    case "full":
      if (panicId === 6) return postCallIncidentChoiceText(lang, options.liveCallContext);
      return buildDetailedPanicScenarioText(panicId, lang);
    case "more":
      return guidedMoreAdviceText(panicId, lang, options);
  }
}

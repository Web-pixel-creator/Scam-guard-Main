import type { InputType } from "@/lib/risk/detect";
import type { ReasonCode } from "@/lib/risk/rules";
import { VERIFIED_CONTACTS } from "@/lib/risk/verified-contacts";
import type { Lang } from "@/lib/i18n";
import { apkBankCallGuide } from "@/lib/telegram/apk-bank-call";
import type { RunCheckResult } from "@/lib/risk/check-core";
import { escapeMarkdownV2, type InlineKeyboard } from "@/lib/telegram/api.server";
import type { ReportDraft } from "@/lib/telegram/session.server";

const RECENT_GUARDIAN_WINDOW_MS = 30 * 60 * 1000;

const NEW_ARTIFACT_RE =
  /(?:https?:\/\/|www\.|t\.me\/|telegram\.me\/|@[a-zA-Z0-9_]{3,}|\+?\d[\d\s().-]{6,}\d)/i;
const DONE_RE =
  /(?:сделал|сделала|готово|позвонил|позвонила|заблокировал|заблокировала|положил|положила|done|finished|called|blocked|qildim|tayyor|qo'ng'iroq qildim)/i;
const SAFE_CALL_RE =
  /(?:safe\s+callback|official\s+callback|bank\s+(?:number|contact|contacts|hotline)|official\s+number|where\s+(?:should\s+i\s+)?(?:to\s+)?call|call\s+the\s+bank|xavfsiz\s+qo'ng'iroq|rasmiy\s+raqam|bank(?:ka)?\s+(?:raqam|qo'ng'iroq)|qayerga\s+qo'ng'iroq|(?:\u043f\u043e\u0437\u0432\u043e\u043d\u0438\u0442\u044c|\u043f\u0435\u0440\u0435\u0437\u0432\u043e\u043d\u0438\u0442\u044c)\s+\u0431\u0435\u0437\u043e\u043f\u0430\u0441\u043d|(?:\u0431\u0435\u0437\u043e\u043f\u0430\u0441\u043d|\u043e\u0444\u0438\u0446\u0438\u0430\u043b)\w*\s+\u043e\u0431\u0440\u0430\u0442\u043d\w*\s+\u0437\u0432\u043e\u043d|(?:\u0434\u0430\u0439|\u0434\u0430\u0439\u0442\u0435|\u043f\u043e\u043a\u0430\u0436\u0438|\u043f\u043e\u0434\u0441\u043a\u0430\u0436\u0438|\u043d\u0443\u0436\u0435\u043d|\u043d\u0443\u0436\u043d\u044b|\u0433\u0434\u0435|\u043a\u0443\u0434\u0430|\u043a\u0430\u043a).{0,40}(?:\u043d\u043e\u043c\u0435\u0440|\u0442\u0435\u043b\u0435\u0444\u043e\u043d|\u043a\u043e\u043d\u0442\u0430\u043a\u0442|\u0431\u0430\u043d\u043a|\u0433\u043e\u0440\u044f\u0447|\u0437\u0432\u043e\u043d|\u043f\u0435\u0440\u0435\u0437\u0432\u043e\u043d)|(?:\u043d\u043e\u043c\u0435\u0440|\u0442\u0435\u043b\u0435\u0444\u043e\u043d|\u043a\u043e\u043d\u0442\u0430\u043a\u0442|\u0433\u043e\u0440\u044f\u0447\w*\s+\u043b\u0438\u043d\u0438\w*).{0,35}(?:\u0431\u0430\u043d\u043a|\u043e\u0444\u0438\u0446\u0438\u0430\u043b))/i;
const FULL_PLAN_RE =
  /(?:весь|полный|чек.?лист|план|инструкц|all steps|full plan|checklist|to'liq|reja)/i;
const NEXT_RE =
  /(?:что дальше|что делать|следующий шаг|что еще|посовет|как быть|what next|next step|what should|nima qilay|keyin nima)/i;

export const GUARDIAN_CB = {
  next: "guardian:next",
  done: "guardian:done",
  bankReached: "guardian:bank_reached",
  bankNotReached: "guardian:bank_not_reached",
  safeCall: "guardian:safe_call",
  fullPlan: "guardian:full_plan",
} as const;

export type GuardianAngelAction = (typeof GUARDIAN_CB)[keyof typeof GUARDIAN_CB];

export interface GuardianAngelSnapshot {
  level: "high_risk";
  type: InputType;
  reasons: ReasonCode[];
  at: string;
}

type GuardianContext =
  | "violence_safety"
  | "physical_safety"
  | "apk"
  | "bank"
  | "card"
  | "money_request"
  | "telegram"
  | "qr"
  | "crypto"
  | "generic";

const BANK_REASONS = new Set<ReasonCode>([
  "asks_for_otp",
  "asks_for_sms_code",
  "asks_for_pin",
  "impersonates_bank",
  "telegram_bank_contact",
  "asks_not_to_hang_up",
  "threatens_account_block",
  "oneid_government_phishing",
  "sim_swap_or_number_transfer",
]);

const CARD_REASONS = new Set<ReasonCode>([
  "asks_for_card_cvv",
  "requests_card_digits",
  "requests_personal_data",
]);

const APK_REASONS = new Set<ReasonCode>([
  "asks_to_install_apk",
  "apk_download_link",
  "malicious_file_bait",
]);

const PHYSICAL_SAFETY_REASONS = new Set<ReasonCode>(["authority_coerced_dangerous_act"]);

const VIOLENCE_SAFETY_REASONS = new Set<ReasonCode>(["threatens_physical_violence"]);

const MONEY_REQUEST_REASONS = new Set<ReasonCode>([
  "asks_for_money_transfer",
  "fake_penalty_points_erasure",
  "deepfake_voice_video_impersonation",
]);

const MONEY_REASONS = new Set<ReasonCode>([
  "asks_to_transfer_to_safe_account",
  "payment_before_service",
  "fake_delivery_payment",
  "fake_loan_offer",
  "dropper_recruitment",
  "money_mule_recruitment",
  "advance_fee_prize_inheritance",
]);

const TELEGRAM_REASONS = new Set<ReasonCode>([
  "telegram_account_takeover_phishing",
  "telegram_mini_app_phishing",
  "suspicious_invite_link",
  "fake_captcha_or_voting",
]);

const QR_REASONS = new Set<ReasonCode>(["asks_to_scan_qr"]);

const CRYPTO_REASONS = new Set<ReasonCode>([
  "crypto_casino_bonus_funnel",
  "gambling_prediction_promo",
  "giveaway_engagement_bait",
  "task_reward_engagement_bait",
  "task_withdrawal_payment",
  "wallet_action_urgency",
  "ton_referral_earning_scheme",
  "investment_fast_profit_pitch",
  "romance_investment_pivot",
]);

function hasReason(snapshot: GuardianAngelSnapshot, set: Set<ReasonCode>): boolean {
  return snapshot.reasons.some((reason) => set.has(reason));
}

function contextOf(snapshot: GuardianAngelSnapshot): GuardianContext {
  if (hasReason(snapshot, VIOLENCE_SAFETY_REASONS)) return "violence_safety";
  if (hasReason(snapshot, PHYSICAL_SAFETY_REASONS)) return "physical_safety";
  if (snapshot.type === "apk" || hasReason(snapshot, APK_REASONS)) return "apk";
  // Explicit card-detail / CVV phishing (e.g. fake payout SMS with a sum)
  // takes precedence over generic `type === "payment"` unless a transfer was requested.
  if (
    hasReason(snapshot, CARD_REASONS) &&
    !hasReason(snapshot, MONEY_REQUEST_REASONS) &&
    !hasReason(snapshot, MONEY_REASONS)
  ) {
    return "card";
  }
  // Risk signals describe a request, not proof that a transfer took place.
  if (
    snapshot.type === "payment" ||
    hasReason(snapshot, MONEY_REQUEST_REASONS) ||
    hasReason(snapshot, MONEY_REASONS)
  ) {
    return "money_request";
  }
  if (hasReason(snapshot, CARD_REASONS)) return "card";
  if (hasReason(snapshot, BANK_REASONS)) return "bank";
  if (snapshot.type === "telegram" || hasReason(snapshot, TELEGRAM_REASONS)) return "telegram";
  if (hasReason(snapshot, QR_REASONS)) return "qr";
  if (hasReason(snapshot, CRYPTO_REASONS)) return "crypto";
  return "generic";
}

function shouldShowSafeCallButton(snapshot?: GuardianAngelSnapshot): boolean {
  if (!snapshot) return true;
  const context = contextOf(snapshot);
  return (
    context === "apk" || context === "bank" || context === "card" || context === "money_request"
  );
}

function isRecent(snapshot: GuardianAngelSnapshot, now = new Date()): boolean {
  const at = Date.parse(snapshot.at);
  return Number.isFinite(at) && now.getTime() - at <= RECENT_GUARDIAN_WINDOW_MS;
}

function hasNewerPanicContext(
  data: ReportDraft | undefined,
  snapshot: GuardianAngelSnapshot,
): boolean {
  const panicAt = Date.parse(data?.lastPanicAt ?? "");
  const guardianAt = Date.parse(snapshot.at);
  return Number.isFinite(panicAt) && Number.isFinite(guardianAt) && panicAt > guardianAt;
}

function bankContacts(lang: Lang): string {
  return VERIFIED_CONTACTS.filter(
    (contact) =>
      (contact.orgType === "bank" || contact.orgType === "payment_system") &&
      contact.contactType === "short_code",
  )
    .slice(0, 6)
    .map((contact) => `• ${contact.org[lang]} — ${contact.display}`)
    .join("\n");
}

function primaryStep(snapshot: GuardianAngelSnapshot, lang: Lang): string {
  const context = contextOf(snapshot);
  if (lang === "uz") {
    const uz: Record<GuardianContext, string> = {
      violence_safety:
        "javob bermang yoki uchrashuvga rozi bo'lmang, xavfsiz joyga o'ting va 102 ga qo'ng'iroq qiling",
      physical_safety:
        "xavfli topshiriqni bajarmang, buyum yoki joydan uzoqlashib xavfsiz joyga o'ting va 102 ga qo'ng'iroq qiling",
      apk: "ilovani o‘rnatmang. O‘rnatib qo‘ydingizmi? Parvoz rejimini yoqing, Wi-Fi’ni o‘chiring va bankka boshqa telefondan qo‘ng‘iroq qiling",
      bank: "bankka faqat rasmiy raqam orqali qo'ng'iroq qiling va hisobni tekshirtiring",
      card: "karta ma’lumotlarini yoki SMS kodini sizga yuborilgan havolada kiritmang",
      money_request:
        "pul o'tkazmang; muloqotni tugating va oluvchi hamda to'lov sababini mustaqil tekshiring",
      telegram: "Telegramdagi noma'lum seanslarni yoping va ikki bosqichli parolni yoqing",
      qr: "QR orqali kirishni to'xtating va Telegram/SMS kodini kiritmang",
      crypto: "wallet ulashni, kod kiritishni yoki komissiya to'lashni to'xtating",
      generic: "muloqotni to'xtating, kod/karta/pul yubormang va dalillarni saqlang",
    };
    return uz[context];
  }
  if (lang === "en") {
    const en: Record<GuardianContext, string> = {
      violence_safety: "do not reply or agree to meet; move somewhere safe and call 102",
      physical_safety:
        "do not carry out the dangerous task; move away from the object or place to somewhere safe and call 102",
      apk: "don’t install the app. Already installed it? Turn on airplane mode, switch off Wi-Fi and call your bank from another phone",
      bank: "call the bank only using an official number and ask them to check the account",
      card: "don’t enter card details or SMS codes through the link you were sent",
      money_request:
        "do not transfer money; end the conversation and independently verify the recipient and payment reason",
      telegram: "terminate unknown Telegram sessions and enable two-step verification",
      qr: "stop the QR login flow and do not enter Telegram or SMS codes",
      crypto: "stop wallet connects, code entry, and any fee payment",
      generic: "stop the conversation, do not send codes/cards/money, and save evidence",
    };
    return en[context];
  }
  const ru: Record<GuardianContext, string> = {
    violence_safety:
      "не отвечайте и не соглашайтесь на встречу, перейдите в безопасное место и позвоните 102",
    physical_safety:
      "не выполняйте опасное задание, отойдите от предмета или места в безопасную сторону и позвоните 102",
    apk: "не устанавливайте приложение. Уже установили? Включите авиарежим, выключите Wi-Fi и позвоните в банк с другого телефона",
    bank: "позвоните в банк только по официальному номеру и попросите проверить счёт",
    card: "не вводите данные карты или код из SMS по чужой ссылке",
    money_request:
      "не переводите деньги; завершите разговор и независимо проверьте получателя и причину платежа",
    telegram: "завершите неизвестные сеансы Telegram и включите двухэтапный пароль",
    qr: "остановите QR-вход и не вводите Telegram/SMS-код",
    crypto: "остановите wallet connect, ввод кодов и оплату любых комиссий",
    generic: "остановите разговор, не отправляйте код/карту/деньги и сохраните доказательства",
  };
  return ru[context];
}

function nextSteps(snapshot: GuardianAngelSnapshot, lang: Lang): string[] {
  const context = contextOf(snapshot);
  const steps: Record<Lang, Record<GuardianContext, string[]>> = {
    ru: {
      violence_safety: [
        "Не отвечайте на угрозы, не платите и не соглашайтесь на встречу.",
        "Перейдите в безопасное место и позвоните 102; не предупреждайте отправителя о своих действиях.",
        "Расскажите близкому человеку и сохраните угрозы только если это можно сделать безопасно.",
      ],
      physical_safety: [
        "Не выполняйте требование и не трогайте, не переносите и не поджигайте предметы.",
        "Отойдите в безопасное место и позвоните 102; не предупреждайте собеседника о своих действиях.",
        "Если вы несовершеннолетний — сразу позовите родителя, учителя или другого взрослого, которому доверяете.",
      ],
      apk: [
        "Не устанавливайте приложение из сообщения.",
        "Если только скачали файл, удалите его из загрузок.",
        "Если уже установили приложение, включите авиарежим, выключите Wi-Fi и позвоните в свой банк с другого телефона.",
      ],
      bank: [
        "Завершите разговор и не отвечайте на новые вопросы.",
        "Перезвоните в банк по номеру из приложения, карты или официального сайта.",
        "Скажите: «Меня просили код/деньги/приложение. Проверьте мой счёт».",
      ],
      card: [
        "Не вводите данные карты или код из SMS по чужой ссылке.",
        "Закройте страницу. Откройте приложение банка сами, если хотите проверить сообщение.",
        "Если вы уже ввели данные карты, позвоните в свой банк по номеру на карте.",
      ],
      money_request: [
        "Не переводите деньги и не отвечайте на новые просьбы об оплате.",
        "Свяжитесь с человеком или организацией по сохранённому официальному контакту и проверьте получателя и причину платежа.",
        "Сохраните чат и платёжные реквизиты для проверки.",
      ],
      telegram: [
        "Зайдите в Telegram с другого устройства и завершите неизвестные сеансы.",
        "Включите двухэтапный пароль.",
        "Предупредите близких: от вашего имени могут просить деньги или код.",
      ],
      qr: [
        "Не сканируйте QR повторно и не подтверждайте вход.",
        "Если страница уже открыта — не вводите Telegram/SMS-код, карту или пароль.",
        "Закройте страницу и проверьте сервис только через официальное приложение или сайт.",
      ],
      crypto: [
        "Не подключайте wallet и не подписывайте транзакции.",
        "Не платите комиссию за «вывод», «подарок» или «активацию».",
        "Сохраните ссылку/скрин и проверьте сервис через официальный сайт.",
      ],
      generic: [
        "Остановите разговор и не отправляйте новые данные.",
        "Сохраните скриншоты, номер, ссылку и время сообщений.",
        "Если уже отправили код/карту/деньги — выберите подходящий сценарий в /panic.",
      ],
    },
    uz: {
      violence_safety: [
        "Tahdidga javob bermang, pul to'lamang va uchrashuvga rozi bo'lmang.",
        "Xavfsiz joyga o'tib, 102 ga qo'ng'iroq qiling; keyingi harakatingizni yuboruvchiga aytmang.",
        "Yaqin insonga darhol ayting va tahdidni faqat xavfsiz bo'lsa saqlang.",
      ],
      physical_safety: [
        "Talabni bajarmang; buyumga tegmang, uni ko'chirmang va hech narsani yoqmang.",
        "Xavfsiz joyga uzoqlashib, 102 ga qo'ng'iroq qiling; keyingi harakatingizni suhbatdoshga aytmang.",
        "Voyaga yetmagan bo'lsangiz, darhol ota-ona, o'qituvchi yoki ishonchli kattani chaqiring.",
      ],
      apk: [
        "Xabarda yuborilgan ilovani o‘rnatmang.",
        "Faylni faqat yuklab olgan bo‘lsangiz, uni yuklamalardan o‘chiring.",
        "Ilovani o‘rnatib qo‘ygan bo‘lsangiz, parvoz rejimini yoqing, Wi-Fi’ni o‘chiring va bankka boshqa telefondan qo‘ng‘iroq qiling.",
      ],
      bank: [
        "Suhbatni tugating va yangi savollarga javob bermang.",
        "Bankka faqat ilova, karta yoki rasmiy saytdagi raqam orqali qo'ng'iroq qiling.",
        "Ayting: «Mendan kod/pul/ilova so'rashdi. Hisobimni tekshiring».",
      ],
      card: [
        "Karta ma’lumotlarini yoki SMS kodini sizga yuborilgan havolada kiritmang.",
        "Sahifani yoping. Xabarni tekshirish uchun bank ilovasini o‘zingiz oching.",
        "Karta ma’lumotlarini kiritib qo‘ygan bo‘lsangiz, kartadagi raqam orqali bankingizga qo‘ng‘iroq qiling.",
      ],
      money_request: [
        "Pul o'tkazmang va yangi to'lov so'rovlariga javob bermang.",
        "Shaxs yoki tashkilot bilan saqlangan rasmiy aloqa orqali bog'lanib, oluvchi va to'lov sababini tekshiring.",
        "Tekshiruv uchun chat va to'lov rekvizitlarini saqlang.",
      ],
      telegram: [
        "Telegramga boshqa qurilmadan kiring va noma'lum seanslarni tugating.",
        "Ikki bosqichli parolni yoqing.",
        "Yaqinlaringizni ogohlantiring: sizning nomingizdan pul yoki kod so'rashlari mumkin.",
      ],
      qr: [
        "QRni qayta skanerlamang va loginni tasdiqlamang.",
        "Sahifa ochilgan bo'lsa ham Telegram/SMS kodi, karta yoki parol kiritmang.",
        "Sahifani yoping va servisni faqat rasmiy ilova yoki sayt orqali tekshiring.",
      ],
      crypto: [
        "Wallet ulamang va tranzaksiyani tasdiqlamang.",
        "«Yechish», «sovg'a» yoki «aktivatsiya» uchun komissiya to'lamang.",
        "Havola/skrinshotni saqlang va servisni rasmiy sayt orqali tekshiring.",
      ],
      generic: [
        "Muloqotni to'xtating va yangi ma'lumot yubormang.",
        "Skrinshot, raqam, havola va xabar vaqtini saqlang.",
        "Kod/karta/pul yuborgan bo'lsangiz, /panic ichidan mos holatni tanlang.",
      ],
    },
    en: {
      violence_safety: [
        "Do not reply to the threat, pay, or agree to meet.",
        "Move somewhere safe and call 102; do not tell the sender what you plan to do.",
        "Tell a trusted person and preserve the threat only if it is safe to do so.",
      ],
      physical_safety: [
        "Do not obey the demand; do not touch, carry, damage, or burn anything.",
        "Move somewhere safe and call 102; do not tell the sender what you plan to do.",
        "If you are a minor, tell a parent, teacher, or another trusted adult immediately.",
      ],
      apk: [
        "Don’t install the app from the message.",
        "If you only downloaded the file, delete it from your downloads.",
        "If you already installed the app, turn on airplane mode, switch off Wi-Fi and call your bank from another phone.",
      ],
      bank: [
        "End the conversation and stop answering new questions.",
        "Call the bank using the app, card, or official website only.",
        "Say: “They asked me for a code/money/app. Please check my account”.",
      ],
      card: [
        "Don’t enter card details or SMS codes through the link you were sent.",
        "Close the page. To check the message, open your banking app yourself.",
        "If you already entered your card details, call your bank using the number on your card.",
      ],
      money_request: [
        "Do not transfer money or respond to new payment requests.",
        "Contact the person or organization through a saved official channel and verify the recipient and payment reason.",
        "Save the chat and payment details for verification.",
      ],
      telegram: [
        "Open Telegram from another device and terminate unknown sessions.",
        "Enable two-step verification.",
        "Warn close contacts: someone may ask for money or codes from your account.",
      ],
      qr: [
        "Do not scan the QR again or approve the login.",
        "If the page is already open, do not enter Telegram/SMS codes, card data, or passwords.",
        "Close the page and verify the service only through the official app or website.",
      ],
      crypto: [
        "Do not connect a wallet or sign transactions.",
        "Do not pay a fee for “withdrawal”, “gift”, or “activation”.",
        "Save the link/screenshot and verify the service through its official site.",
      ],
      generic: [
        "Stop the conversation and do not send new data.",
        "Save screenshots, number, link, and message time.",
        "If you already sent a code/card/money, choose the matching /panic scenario.",
      ],
    },
  };

  return steps[lang][context];
}

export function buildGuardianAngelSnapshot(
  result: RunCheckResult,
  now = new Date(),
): GuardianAngelSnapshot | null {
  if (result.level !== "high_risk") return null;
  const urgentReasons: ReasonCode[] = result.reasons.filter(
    (reason) =>
      reason === "threatens_physical_violence" || reason === "authority_coerced_dangerous_act",
  );
  const remainingReasons = result.reasons.filter((reason) => !urgentReasons.includes(reason));
  return {
    level: "high_risk",
    type: result.type,
    reasons: [...new Set([...urgentReasons, ...remainingReasons])].slice(0, 5),
    at: now.toISOString(),
  };
}

export function parseGuardianAngelCallback(data: string): GuardianAngelAction | null {
  return Object.values(GUARDIAN_CB).includes(data as GuardianAngelAction)
    ? (data as GuardianAngelAction)
    : null;
}

export interface GuardianAngelKeyboardOptions {
  /** Screen just rendered. An answer should not offer to repeat the same first step. */
  afterAction?: GuardianAngelAction;
  /** Include the bottom "New check" button (default true for standalone cards). */
  includeNewCheck?: boolean;
}

export function buildGuardianAngelKeyboard(
  lang: Lang,
  snapshot?: GuardianAngelSnapshot,
  options?: GuardianAngelKeyboardOptions,
): InlineKeyboard {
  const after = options?.afterAction;
  if (snapshot && contextOf(snapshot) === "bank" && after) {
    const copy = BANK_CHECK_IN[lang];
    if (after === GUARDIAN_CB.done)
      return [
        [{ text: copy.yes, callback_data: GUARDIAN_CB.bankReached }],
        [{ text: copy.no, callback_data: GUARDIAN_CB.bankNotReached }],
      ];
    if (isBankOutcome(after))
      return [
        [
          {
            text: { ru: "Новая проверка", uz: "Yangi tekshiruv", en: "New check" }[lang],
            callback_data: "check_another",
          },
        ],
      ];
  }
  const text = {
    ru: {
      next: "Что дальше",
      done: "Сделал шаг",
      call: "Где взять номер",
      family: "Позвать близкого",
      plan: "Весь план",
      voice: "Коротко голосом",
      check: "Новая проверка",
    },
    uz: {
      next: "Keyingi qadam",
      done: "Qildim",
      call: "Raqamni topish",
      family: "Yaqinni chaqirish",
      plan: "To'liq reja",
      voice: "Qisqa ovoz",
      check: "Yangi tekshiruv",
    },
    en: {
      next: "Next step",
      done: "I did it",
      call: "Find the number",
      family: "Notify trusted",
      plan: "Full plan",
      voice: "Short voice",
      check: "New check",
    },
  }[lang];

  const keyboard: InlineKeyboard = [
    [
      { text: text.next, callback_data: GUARDIAN_CB.next },
      { text: text.done, callback_data: GUARDIAN_CB.done, style: "success" },
    ],
  ];

  const showSafeCall = shouldShowSafeCallButton(snapshot);
  if (showSafeCall) {
    keyboard.push([
      { text: text.call, callback_data: GUARDIAN_CB.safeCall, style: "success" },
      { text: text.family, callback_data: "family:notify", style: "primary" },
    ]);
  } else {
    keyboard.push([
      { text: text.family, callback_data: "family:notify", style: "primary" },
      { text: text.plan, callback_data: GUARDIAN_CB.fullPlan },
    ]);
  }

  if (showSafeCall) {
    keyboard.push([
      { text: text.voice, callback_data: "voiceout:guardian" },
      { text: text.plan, callback_data: GUARDIAN_CB.fullPlan },
    ]);
  } else {
    keyboard.push([{ text: text.voice, callback_data: "voiceout:guardian" }]);
  }
  if (options?.includeNewCheck !== false) {
    keyboard.push([{ text: text.check, callback_data: "check_another" }]);
  }
  return keyboard;
}

export function buildGuardianAngelIntro(snapshot: GuardianAngelSnapshot, lang: Lang): string {
  if (lang === "uz") {
    return `Hozir: ${primaryStep(snapshot, lang)}.\n\n` + "Qilsangiz — «Qildim» ni bosing.";
  }
  if (lang === "en") {
    return `Now: ${primaryStep(snapshot, lang)}.\n\n` + "When done, tap “I did it”.";
  }
  return `Сейчас: ${primaryStep(snapshot, lang)}.\n\n` + "Когда сделаете — нажмите «Сделал шаг».";
}

export function formatGuardianAngelIntroCard(snapshot: GuardianAngelSnapshot, lang: Lang): string {
  const step = primaryStep(snapshot, lang);
  if (lang === "uz") {
    return [
      `*${escapeMarkdownV2("Birinchi xavfsiz qadam")}*`,
      `>${escapeMarkdownV2(`Hozir: ${step}.`)}`,
      escapeMarkdownV2("Bajarganingizda «Qildim» tugmasini bosing."),
    ].join("\n\n");
  }
  if (lang === "en") {
    return [
      `*${escapeMarkdownV2("First safe step")}*`,
      `>${escapeMarkdownV2(`Now: ${step}.`)}`,
      escapeMarkdownV2("When done, tap “I did it”."),
    ].join("\n\n");
  }
  return [
    `*${escapeMarkdownV2("Первый безопасный шаг")}*`,
    `>${escapeMarkdownV2(`Сейчас: ${step}.`)}`,
    escapeMarkdownV2("Когда сделаете — нажмите «Сделал шаг»."),
  ].join("\n\n");
}

const BANK_CHECK_IN = {
  ru: {
    question: "Удалось связаться с банком?",
    yes: "Дозвонился",
    no: "Не дозвонился",
    reached: "Вы связались с банком",
    report: "Скажите оператору, что у вас попросили и что вы успели сообщить или сделать.",
    finish:
      "Попросите проверить операции и уточните, что нужно защитить. Не называйте SMS-код, PIN или CVV. Сохраните номер обращения, если банк его дал.",
    missed: "Если банк не ответил",
    retry: "Выберите другой официальный канал связи с вашим банком.",
    alternative:
      "Откройте поддержку в банковском приложении или найдите номер самостоятельно на официальном сайте банка. Не звоните по номеру собеседника. Если уже раскрыли данные карты, временно заблокируйте её через официальный канал банка.",
  },
  uz: {
    question: "Bank bilan bog‘lana oldingizmi?",
    yes: "Bog‘landim",
    no: "Bog‘lana olmadim",
    reached: "Bank bilan bog‘landingiz",
    report:
      "Operatorga sizdan nima so‘rashganini, nimani aytganingizni yoki nima qilganingizni tushuntiring.",
    finish:
      "Operatsiyalarni tekshirishlarini so‘rang va nimani himoya qilish kerakligini aniqlang. SMS-kod, PIN yoki CVVni aytmang. Murojaat raqami berilsa, saqlab qo‘ying.",
    missed: "Bank javob bermagan bo‘lsa",
    retry: "Bank bilan boshqa rasmiy kanal orqali bog‘laning.",
    alternative:
      "Bank ilovasidagi yordam bo‘limini oching yoki raqamni bankning rasmiy saytidan o‘zingiz toping. Suhbatdosh bergan raqamga qo‘ng‘iroq qilmang. Karta ma’lumotlarini aytib qo‘ygan bo‘lsangiz, bankning rasmiy kanali orqali kartani vaqtincha bloklang.",
  },
  en: {
    question: "Did you reach your bank?",
    yes: "I reached the bank",
    no: "I couldn’t reach them",
    reached: "You reached your bank",
    report: "Tell the bank what you were asked for and what you actually shared or did.",
    finish:
      "Ask them to check your transactions and explain what needs protecting. Don’t give anyone your SMS code, PIN or CVV. Keep the case reference if they give you one.",
    missed: "If the bank didn’t answer",
    retry: "Use another official way to reach your bank.",
    alternative:
      "Open support in your banking app or find the number yourself on the bank’s official website. Don’t call the number the caller gave you. If you disclosed your card details, freeze the card using an official bank channel.",
  },
} as const;

function isBankOutcome(action: GuardianAngelAction): boolean {
  return action === GUARDIAN_CB.bankReached || action === GUARDIAN_CB.bankNotReached;
}

export function isApplicableGuardianAction(
  action: GuardianAngelAction,
  snapshot: GuardianAngelSnapshot,
) {
  return !isBankOutcome(action) || contextOf(snapshot) === "bank";
}

function focusedFollowUp(
  action: GuardianAngelAction,
  snapshot: GuardianAngelSnapshot,
  lang: Lang,
): { title: string; step?: string; detail?: string } | undefined {
  const context = contextOf(snapshot);
  if (context === "apk" && action === GUARDIAN_CB.safeCall) return apkBankCallGuide(lang);
  if (context !== "bank") return;
  const c = BANK_CHECK_IN[lang];
  if (action === GUARDIAN_CB.done) return { title: c.question };
  if (action === GUARDIAN_CB.bankReached)
    return { title: c.reached, step: c.report, detail: c.finish };
  if (action === GUARDIAN_CB.bankNotReached)
    return { title: c.missed, step: c.retry, detail: c.alternative };
}

function buildSafeCallText(lang: Lang): string {
  const contacts = bankContacts(lang);
  if (lang === "uz") {
    return (
      "Bank bilan qanday bog‘lanish\n\n" +
      "1. SMSdagi yoki kiruvchi qo'ng'iroqdagi raqamga qo'ng'iroq qilmang.\n" +
      "2. Raqamni bank ilovasi, karta yoki rasmiy saytdan oling.\n" +
      "3. Raqamni o'zingiz tering. Xavotir bo'lsa, yaqin insoningiz yoningizda bo'lsin.\n\n" +
      "Operatorga ayting:\n" +
      "«Mendan kod, pul yoki ilova so'rashdi. Hisobimni tekshiring va xavfli operatsiyalarni bloklang».\n\n" +
      `Tekshirilgan qisqa raqamlar:\n${contacts}`
    );
  }
  if (lang === "en") {
    return (
      "How to contact your bank\n\n" +
      "1. Do not call the incoming number or any number from an SMS.\n" +
      "2. Open the bank app, your card, or the official website.\n" +
      "3. Dial the number yourself. If you feel stressed, ask someone trusted to stay nearby.\n\n" +
      "Tell the operator:\n" +
      "“Someone asked me for a code, money, or an app. Please check my account and block risky operations”.\n\n" +
      `Verified short numbers:\n${contacts}`
    );
  }
  return (
    "Как связаться с банком\n\n" +
    "1. Не звоните на входящий номер и на номер из SMS.\n" +
    "2. Откройте приложение банка, карту или официальный сайт.\n" +
    "3. Наберите номер сами. Если волнуетесь, попросите близкого быть рядом.\n\n" +
    "Что сказать оператору:\n" +
    "«Меня просили назвать код, перевести деньги или установить приложение. Проверьте мой счёт и заблокируйте рискованные операции».\n\n" +
    `Проверенные короткие номера:\n${contacts}`
  );
}

function buildNextText(snapshot: GuardianAngelSnapshot, lang: Lang): string {
  const steps = nextSteps(snapshot, lang);
  if (lang === "uz") {
    return `Vahimasiz davom etamiz: faqat bitta xavfsiz qadam.\n\nKeyingi qadam\n\n${steps
      .map((step, index) => `${index + 1}. ${step}`)
      .join("\n")}`;
  }
  if (lang === "en") {
    return `Move calmly: one safe step at a time.\n\nNext safe step\n\n${steps
      .map((step, index) => `${index + 1}. ${step}`)
      .join("\n")}`;
  }
  return `Двигаемся спокойно: только один безопасный шаг за раз.\n\nСледующий безопасный шаг\n\n${steps
    .map((step, index) => `${index + 1}. ${step}`)
    .join("\n")}`;
}

function buildDoneText(snapshot: GuardianAngelSnapshot, lang: Lang): string {
  const next = nextSteps(snapshot, lang).slice(1, 3);
  if (lang === "uz") {
    return `Yaxshi, birinchi qadam bajarildi.\n\nEndi:\n${next
      .map((step, index) => `${index + 1}. ${step}`)
      .join("\n")}\n\nAgar yolg'iz qiyin bo'lsa, yaqin insoningizni chaqiring.`;
  }
  if (lang === "en") {
    return `Good, the first step is done.\n\nNow:\n${next
      .map((step, index) => `${index + 1}. ${step}`)
      .join("\n")}\n\nIf this feels hard alone, call a trusted person.`;
  }
  return `Хорошо, первый шаг сделан.\n\nТеперь:\n${next
    .map((step, index) => `${index + 1}. ${step}`)
    .join("\n")}\n\nЕсли одному сложно — позовите близкого.`;
}

function buildFullPlanText(snapshot: GuardianAngelSnapshot, lang: Lang): string {
  const steps = nextSteps(snapshot, lang);
  const context = contextOf(snapshot);
  const physicalSafety = context === "violence_safety" || context === "physical_safety";
  if (lang === "uz") {
    if (physicalSafety) {
      return (
        "To'liq xavfsiz reja\n\n" + steps.map((step, index) => `${index + 1}. ${step}`).join("\n")
      );
    }
    return (
      "To'liq xavfsiz reja\n\n" +
      steps.map((step, index) => `${index + 1}. ${step}`).join("\n") +
      "\n4. Yangi kod, karta, parol, fayl yoki pul yubormang.\n" +
      "5. Agar pul yoki karta xavf ostida bo'lsa, bankka rasmiy raqam orqali qo'ng'iroq qiling."
    );
  }
  if (lang === "en") {
    if (physicalSafety) {
      return (
        "Full safety plan\n\n" + steps.map((step, index) => `${index + 1}. ${step}`).join("\n")
      );
    }
    return (
      "Full safety plan\n\n" +
      steps.map((step, index) => `${index + 1}. ${step}`).join("\n") +
      "\n4. Do not send new codes, card data, passwords, files, or money.\n" +
      "5. If money or card data may be at risk, call the bank through an official number."
    );
  }
  if (physicalSafety) {
    return (
      "Полный безопасный план\n\n" + steps.map((step, index) => `${index + 1}. ${step}`).join("\n")
    );
  }
  return (
    "Полный безопасный план\n\n" +
    steps.map((step, index) => `${index + 1}. ${step}`).join("\n") +
    "\n4. Не отправляйте новые коды, карту, пароли, файлы или деньги.\n" +
    "5. Если под угрозой деньги или карта — звоните в банк по официальному номеру."
  );
}

export function buildGuardianAngelText(
  action: GuardianAngelAction,
  snapshot: GuardianAngelSnapshot,
  lang: Lang,
): string {
  const card = focusedFollowUp(action, snapshot, lang);
  if (card) return [card.title, card.step, card.detail].filter(Boolean).join("\n\n");
  switch (action) {
    case GUARDIAN_CB.bankReached:
    case GUARDIAN_CB.bankNotReached:
      return buildGuardianAngelNoContextText(lang);
    case GUARDIAN_CB.next:
      return buildNextText(snapshot, lang);
    case GUARDIAN_CB.done:
      return buildDoneText(snapshot, lang);
    case GUARDIAN_CB.safeCall:
      return buildSafeCallText(lang);
    case GUARDIAN_CB.fullPlan:
      return buildFullPlanText(snapshot, lang);
  }
}

export function formatGuardianAngelTextCard(
  action: GuardianAngelAction,
  snapshot: GuardianAngelSnapshot,
  lang: Lang,
): string {
  const card = focusedFollowUp(action, snapshot, lang);
  if (card)
    return [
      `*${escapeMarkdownV2(card.title)}*`,
      card.step && `>${escapeMarkdownV2(card.step)}`,
      card.detail && escapeMarkdownV2(card.detail),
    ]
      .filter(Boolean)
      .join("\n\n");
  if (isBankOutcome(action)) return escapeMarkdownV2(buildGuardianAngelNoContextText(lang));
  if (action === GUARDIAN_CB.safeCall) {
    const contacts = bankContacts(lang);
    if (lang === "uz") {
      return [
        `*${escapeMarkdownV2("Bank bilan qanday bog‘lanish")}*`,
        `>*${escapeMarkdownV2("Operatorga ayting:")}*\n>${escapeMarkdownV2("«Mendan kod, pul yoki ilova so'rashdi. Hisobimni tekshiring va xavfli operatsiyalarni bloklang».")}`,
        [
          "1. SMSdagi yoki kiruvchi qo'ng'iroqdagi raqamga qo'ng'iroq qilmang.",
          "2. Raqamni bank ilovasi, karta yoki rasmiy saytdan oling.",
          "3. Raqamni o'zingiz tering. Xavotir bo'lsa, yaqin insoningiz yoningizda bo'lsin.",
        ]
          .map((l) => escapeMarkdownV2(l))
          .join("\n"),
        `*${escapeMarkdownV2("Tekshirilgan qisqa raqamlar")}*\n${escapeMarkdownV2(contacts)}`,
      ].join("\n\n");
    }
    if (lang === "en") {
      return [
        `*${escapeMarkdownV2("How to contact your bank")}*`,
        `>*${escapeMarkdownV2("Tell the operator:")}*\n>${escapeMarkdownV2("“Someone asked me for a code, money, or an app. Please check my account and block risky operations.”")}`,
        [
          "1. Do not call the incoming number or any number from an SMS.",
          "2. Open the bank app, your card, or the official website.",
          "3. Dial the number yourself. If you feel stressed, ask someone trusted to stay nearby.",
        ]
          .map((l) => escapeMarkdownV2(l))
          .join("\n"),
        `*${escapeMarkdownV2("Verified short numbers")}*\n${escapeMarkdownV2(contacts)}`,
      ].join("\n\n");
    }
    return [
      `*${escapeMarkdownV2("Как связаться с банком")}*`,
      `>*${escapeMarkdownV2("Скажите оператору:")}*\n>${escapeMarkdownV2("«Меня просили назвать код, перевести деньги или установить приложение. Проверьте мой счёт и заблокируйте рискованные операции».")}`,
      [
        "1. Не звоните на входящий номер и на номер из SMS.",
        "2. Откройте приложение банка, карту или официальный сайт.",
        "3. Наберите номер сами. Если волнуетесь, попросите близкого быть рядом.",
      ]
        .map((l) => escapeMarkdownV2(l))
        .join("\n"),
      `*${escapeMarkdownV2("Проверенные короткие номера")}*\n${escapeMarkdownV2(contacts)}`,
    ].join("\n\n");
  }

  if (action === GUARDIAN_CB.next) {
    const steps = nextSteps(snapshot, lang)
      .map((s, i) => escapeMarkdownV2(`${i + 1}. ${s}`))
      .join("\n");
    const title =
      lang === "uz"
        ? "Keyingi xavfsiz qadam"
        : lang === "en"
          ? "Next safe step"
          : "Следующий безопасный шаг";
    const calm =
      lang === "uz"
        ? "Vahimasiz davom etamiz: faqat bitta xavfsiz qadam."
        : lang === "en"
          ? "Move calmly: one safe step at a time."
          : "Двигаемся спокойно: только один безопасный шаг за раз.";
    return [`*${escapeMarkdownV2(title)}*`, `>${escapeMarkdownV2(calm)}`, steps].join("\n\n");
  }

  if (action === GUARDIAN_CB.done) {
    const next = nextSteps(snapshot, lang)
      .slice(1, 3)
      .map((s, i) => escapeMarkdownV2(`${i + 1}. ${s}`))
      .join("\n");
    if (lang === "uz") {
      return [
        `*${escapeMarkdownV2("Yaxshi, birinchi qadam bajarildi")}*`,
        `*${escapeMarkdownV2("Endi")}*\n${next}`,
        escapeMarkdownV2("Agar yolg'iz qiyin bo'lsa, yaqin insoningizni chaqiring."),
      ].join("\n\n");
    }
    if (lang === "en") {
      return [
        `*${escapeMarkdownV2("Good, the first step is done")}*`,
        `*${escapeMarkdownV2("Now")}*\n${next}`,
        escapeMarkdownV2("If this feels hard alone, call a trusted person."),
      ].join("\n\n");
    }
    return [
      `*${escapeMarkdownV2("Хорошо, первый шаг сделан")}*`,
      `*${escapeMarkdownV2("Теперь")}*\n${next}`,
      escapeMarkdownV2("Если одному сложно — позовите близкого."),
    ].join("\n\n");
  }

  const fullText = buildFullPlanText(snapshot, lang);
  const [heading, ...rest] = fullText.split("\n\n");
  return [`*${escapeMarkdownV2(heading)}*`, ...rest.map((p) => escapeMarkdownV2(p))].join("\n\n");
}

export function buildGuardianAngelNoContextText(lang: Lang): string {
  if (lang === "uz") {
    return "Hozir faol xavfli tekshiruvni ko'rmayapman. Link, raqam, skrinshot yoki xabarni yuboring — men aniq xavfsiz qadamni aytaman.";
  }
  if (lang === "en") {
    return "I do not see an active high-risk check right now. Send a link, number, screenshot, or message and I will guide the next safe step.";
  }
  return "Сейчас я не вижу активной опасной проверки. Пришлите ссылку, номер, скриншот или сообщение — я подскажу следующий безопасный шаг.";
}

export function classifyGuardianAngelFollowUp(
  text: string,
  scenarioData: ReportDraft | undefined,
  now = new Date(),
): GuardianAngelAction | null {
  const trimmed = text.trim();
  if (!trimmed || NEW_ARTIFACT_RE.test(trimmed)) return null;

  const snapshot = scenarioData?.guardian;
  if (!snapshot || !isRecent(snapshot, now) || hasNewerPanicContext(scenarioData, snapshot)) {
    return null;
  }

  const phrase = trimmed
    .toLowerCase()
    .replace(/[’‘ʻʼ]/gu, "'")
    .replace(/[.!?]+$/u, "")
    .trim();
  // Match complete answers only. In particular do not turn “I couldn’t reach them”
  // into success or treat an unrelated new message as a bank outcome.
  if (
    /^(?:(?:я )?не дозвонил(?:ся|ась)(?: (?:в банк|до банка))?|(?:bank bilan )?bog'lana olmadim|i (?:couldn't|could not) reach (?:them|the bank))$/u.test(
      phrase,
    )
  )
    return contextOf(snapshot) === "bank" ? GUARDIAN_CB.bankNotReached : null;
  if (
    /^(?:(?:я )?дозвонил(?:ся|ась)(?: (?:в банк|до банка))?|(?:bank bilan )?bog'landim|i reached the bank)$/u.test(
      phrase,
    )
  )
    return contextOf(snapshot) === "bank" ? GUARDIAN_CB.bankReached : null;
  if (/^(?:где взять номер|raqamni topish|find the number)$/u.test(phrase))
    return GUARDIAN_CB.safeCall;
  if (phrase === "i did it") return GUARDIAN_CB.done;
  if (DONE_RE.test(trimmed)) return GUARDIAN_CB.done;
  if (SAFE_CALL_RE.test(trimmed)) return GUARDIAN_CB.safeCall;
  if (FULL_PLAN_RE.test(trimmed)) return GUARDIAN_CB.fullPlan;
  if (NEXT_RE.test(trimmed)) return GUARDIAN_CB.next;
  return null;
}

function isQrFocusedResult(result: RunCheckResult): boolean {
  if (!result.reasons.includes("asks_to_scan_qr")) return false;

  const strongerImmediateReasons = new Set<ReasonCode>([
    "asks_for_otp",
    "asks_for_sms_code",
    "asks_for_card_cvv",
    "asks_for_pin",
    "asks_to_install_apk",
    "apk_download_link",
    "asks_for_money_transfer",
    "asks_to_transfer_to_safe_account",
    "payment_before_service",
    "fake_delivery_payment",
    "requests_card_digits",
    "brand_impersonation",
    "authority_coerced_dangerous_act",
    "threatens_physical_violence",
    "weird_domain",
    "hosted_app_platform",
  ]);
  if (result.reasons.some((reason) => strongerImmediateReasons.has(reason))) return false;

  const context = `${result.type}\n${result.display}\n${result.explanation ?? ""}`;
  if (!/QR (?:прочитан|decoded)|Decoded QR|Telegram login QR|token hidden/i.test(context)) {
    return false;
  }
  return /Telegram login QR|token hidden|2FA|authenticator|QR[^.\n]{0,80}(вход|подключ|login|device)|(?:вход|подключ)[^.\n]{0,80}QR/i.test(
    context,
  );
}

/** Whether a high-risk check result automatically sends the Guardian Angel card below it. */
export function shouldAutoSendGuardianIntro(result: RunCheckResult): boolean {
  return !isQrFocusedResult(result);
}

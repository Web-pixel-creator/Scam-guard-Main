/**
 * Context-Aware Advice Filter (Result Message UX v2)
 *
 * Maps detected reason codes to relevant, context-specific advice strings.
 * Returns max 3 items. Does NOT include generic advice unless reasons
 * specifically relate to the corresponding category.
 */

import type { Lang } from "@/lib/i18n";
import { bankSmsAdvice, type BankSmsKind } from "@/lib/risk/reported-bank-sms";
import { INCIDENT_ACTION, type IncidentReason } from "@/lib/risk/incident-first-action";
import type { RiskLevel, ReasonCode } from "@/lib/risk/rules";

// ── Advice category definitions ─────────────────────────────────────────────

interface AdviceEntry {
  ru: string;
  uz: string;
  en: string;
}

export type ProtectiveActionId =
  | IncidentReason
  | "protect_secrets"
  | "protect_card_details"
  | "avoid_link_or_apk"
  | "avoid_requested_transfer"
  | "avoid_advance_fee"
  | "avoid_transfer"
  | "avoid_dangerous_act"
  | "seek_physical_safety"
  | "end_pressure_call"
  | "verify_official_channel"
  | "secure_telegram_account"
  | "avoid_mini_app_phishing"
  | "verify_voice_video_identity"
  | "protect_identity_access"
  | "avoid_casino_deposit"
  | "avoid_betting_payment"
  | "avoid_giveaway_trap"
  | "avoid_reward_chain"
  | "avoid_withdrawal_payment"
  | "verify_investment"
  | "avoid_wallet_action"
  | "avoid_invite_credentials"
  | "verify_delivery_payment"
  | "avoid_qr"
  | "stop_reported_contact"
  | "protect_personal_data";

/**
 * Exhaustive protective-action policy for every deterministic ReasonCode.
 * `null` is intentional only for context/protective signals that cannot make a
 * result high-risk by themselves. A new ReasonCode is a compile-time error
 * until its user action is selected explicitly.
 */
export const REASON_PROTECTIVE_ACTION: Record<ReasonCode, ProtectiveActionId | null> = {
  reported_unauthorized_debit: "reported_unauthorized_debit",
  asks_for_otp: "protect_secrets",
  asks_for_sms_code: "protect_secrets",
  asks_for_card_cvv: "protect_card_details",
  asks_for_pin: "protect_secrets",
  asks_to_install_apk: "avoid_link_or_apk",
  asks_to_share_screen: "avoid_link_or_apk",
  asks_for_money_transfer: "avoid_requested_transfer",
  asks_to_transfer_to_safe_account: "avoid_transfer",
  impersonates_bank: "verify_official_channel",
  impersonates_operator: "verify_official_channel",
  uses_urgency: "end_pressure_call",
  threatens_legal_action: "end_pressure_call",
  asks_not_to_hang_up: "end_pressure_call",
  telegram_bank_contact: "verify_official_channel",
  fake_loan_offer: "avoid_advance_fee",
  suspicious_short_link: "avoid_link_or_apk",
  apk_download_link: "avoid_link_or_apk",
  unknown_sender: null,
  new_telegram_account: null,
  weird_domain: "avoid_link_or_apk",
  brand_name_typo: "verify_official_channel",
  payment_before_service: "avoid_advance_fee",
  too_good_to_be_true: "avoid_advance_fee",
  requests_personal_data: "protect_personal_data",
  non_uz_phone: null,
  valid_uz_phone: null,
  verified_official: null,
  known_reported: "stop_reported_contact",
  asks_to_scan_qr: "avoid_qr",
  relative_in_distress: "relative_in_distress",
  carrier_command_already_dialed: "carrier_command_already_dialed",
  operator_requests_dial_code: "operator_requests_dial_code",
  requests_card_digits: "protect_card_details",
  threatens_account_block: "end_pressure_call",
  fake_delivery_payment: "verify_delivery_payment",
  fake_boss_request: "verify_official_channel",
  malicious_file_bait: "avoid_link_or_apk",
  impersonates_official: "verify_official_channel",
  suspicious_invite_link: "avoid_invite_credentials",
  gambling_prediction_promo: "avoid_betting_payment",
  giveaway_engagement_bait: "avoid_giveaway_trap",
  crypto_casino_bonus_funnel: "avoid_casino_deposit",
  fake_captcha_or_voting: "avoid_giveaway_trap",
  task_reward_engagement_bait: "avoid_reward_chain",
  task_withdrawal_payment: "avoid_withdrawal_payment",
  unauthorized_credit_opened: "verify_official_channel",
  coercive_secrecy: "end_pressure_call",
  wallet_action_urgency: "avoid_wallet_action",
  ton_referral_earning_scheme: "avoid_reward_chain",
  investment_fast_profit_pitch: "verify_investment",
  romance_investment_pivot: "verify_investment",
  oneid_government_phishing: "verify_official_channel",
  sim_swap_or_number_transfer: "protect_secrets",
  money_mule_recruitment: "avoid_requested_transfer",
  advance_fee_prize_inheritance: "avoid_advance_fee",
  external_phishing_url: "avoid_link_or_apk",
  external_malware_url: "avoid_link_or_apk",
  hosted_app_platform: null,
  brand_impersonation: "verify_official_channel",
  telegram_account_takeover_phishing: "secure_telegram_account",
  telegram_mini_app_phishing: "avoid_mini_app_phishing",
  deepfake_voice_video_impersonation: "verify_voice_video_identity",
  dropper_recruitment: "protect_identity_access",
  authority_coerced_dangerous_act: "avoid_dangerous_act",
  fake_penalty_points_erasure: "avoid_requested_transfer",
  threatens_physical_violence: "seek_physical_safety",
};

interface AdviceCategory {
  id: ProtectiveActionId;
  advice: AdviceEntry;
}

const REASON_ADVICE_MAP: AdviceCategory[] = [
  { id: "reported_unauthorized_debit", advice: INCIDENT_ACTION.reported_unauthorized_debit },
  { id: "relative_in_distress", advice: INCIDENT_ACTION.relative_in_distress },
  { id: "carrier_command_already_dialed", advice: INCIDENT_ACTION.carrier_command_already_dialed },
  { id: "operator_requests_dial_code", advice: INCIDENT_ACTION.operator_requests_dial_code },
  // OTP/code reasons → don't share codes
  {
    id: "protect_secrets",
    advice: {
      ru: "Не сообщайте SMS-код или PIN",
      uz: "SMS-kod yoki PIN-ni aytmang",
      en: "Do not share your SMS code or PIN",
    },
  },
  // Card-data reasons → do not share CVV/CVC, card numbers, or other details.
  {
    id: "protect_card_details",
    advice: {
      ru: "Не сообщайте CVV/CVC, номер и другие данные карты",
      uz: "CVV/CVC, karta raqami yoki boshqa karta ma'lumotlarini aytmang",
      en: "Do not share CVV/CVC, card numbers, or other card details",
    },
  },
  // Link/APK reasons → don't click or install
  {
    id: "avoid_link_or_apk",
    advice: {
      ru: "Не переходите по ссылке и не устанавливайте APK",
      uz: "Havolaga o'tmang va APK o'rnatmang",
      en: "Do not click the link or install the APK",
    },
  },
  // Money transfer reasons → don't send money
  {
    id: "avoid_requested_transfer",
    advice: {
      ru: "Не переводите деньги по просьбе из сообщения. Сначала позвоните тому, кто просит деньги, по номеру, который у вас уже был. Уточните, кому и за что платить",
      uz: "Xabarga qarab pul o‘tkazmang. Avval pul so‘ragan odamga o‘zingizda avvaldan bor raqamdan qo‘ng‘iroq qiling. Pul kimga va nima uchun kerakligini so‘rang",
      en: "Don’t send money just because someone messaged you. Call the person on a number you already had and ask who the money is for and why",
    },
  },
  // Upfront fees, taxes, commissions, or deposits before receiving a prize, loan, or payout.
  {
    id: "avoid_advance_fee",
    advice: {
      ru: "Не платите комиссии, налоги, страховку или предоплату заранее — проверьте предложение через официальный сайт",
      uz: "Komissiya, soliq, sug‘urta yoki oldindan to‘lovni avvaldan to‘lamang — taklifni rasmiy sayt orqali tekshiring",
      en: "Do not pay fees, taxes, insurance, or deposits upfront — verify the offer through the official website",
    },
  },
  // Literal "safe account" and other transfer-scheme reasons.
  {
    id: "avoid_transfer",
    advice: {
      ru: "Не переводите деньги на «безопасный счёт»",
      uz: "«Xavfsiz hisob»ga pul o'tkazmang",
      en: "Do not transfer money to a 'safe account'",
    },
  },
  // Coercion to burn, damage, carry, or leave an object is a physical-safety
  // emergency, not merely a pressured phone call.
  {
    id: "avoid_dangerous_act",
    advice: {
      ru: "Не выполняйте опасное задание: отойдите в безопасное место и позвоните 102",
      uz: "Xavfli topshiriqni bajarmang: xavfsiz joyga uzoqlashing va 102 ga qo'ng'iroq qiling",
      en: "Do not carry out the dangerous task: move somewhere safe and call 102",
    },
  },
  // A direct threat to come to the victim or use violence needs emergency
  // guidance, not the generic pressure-call action.
  {
    id: "seek_physical_safety",
    advice: {
      ru: "Перейдите в безопасное место, не соглашайтесь на встречу и позвоните 102",
      uz: "Xavfsiz joyga o'ting, uchrashuvga rozi bo'lmang va 102 ga qo'ng'iroq qiling",
      en: "Move somewhere safe, do not agree to meet, and call 102",
    },
  },
  // Pressure/urgency reasons → hang up calmly
  {
    id: "end_pressure_call",
    advice: {
      ru: "Спокойно положите трубку — давление это признак обмана",
      uz: "Xotirjam go'shakni qo'ying — bosim aldov belgisi",
      en: "Calmly hang up — pressure is a sign of fraud",
    },
  },
  // Impersonation reasons → call back on official number
  {
    id: "verify_official_channel",
    advice: {
      ru: "Найдите номер на сайте самой организации и позвоните туда. Не набирайте номер из сообщения",
      uz: "Tashkilotning telefon raqamini uning o‘z saytidan topib, o‘sha raqamga qo‘ng‘iroq qiling. Xabardagi raqamga qo‘ng‘iroq qilmang",
      en: "Find the number on the organization’s own website and call that number, not the one in the message",
    },
  },
  // Telegram account takeover phishing -> check sessions, don't press "cancel"
  {
    id: "secure_telegram_account",
    advice: {
      ru: "Не нажимайте «Отмена» и не вводите код — проверьте Telegram → Устройства вручную",
      uz: "«Bekor qilish»ni bosmang va kod kiritmang — Telegram → Qurilmalarni qo'lda tekshiring",
      en: "Do not press “Cancel” or enter codes — check Telegram → Devices manually",
    },
  },
  // Telegram Mini App phishing -> never enter login credentials or connect wallets inside a Mini App
  {
    id: "avoid_mini_app_phishing",
    advice: {
      ru: "Не вводите номер, код входа Telegram, облачный пароль и не подключайте кошелёк внутри Mini App",
      uz: "Mini App ichida telefon raqami, Telegram kirish kodi, bulutli parol kiritmang va hamyon ulamang",
      en: "Never enter your phone, Telegram login code, cloud password, or connect a wallet inside a Mini App",
    },
  },
  // Deepfake voice/video-note impersonation -> call back on saved regular phone + family code word
  {
    id: "verify_voice_video_identity",
    advice: {
      ru: "Даже если голос знакомый, позвоните близкому по номеру из своих контактов. Если у вас есть семейное кодовое слово, попросите его назвать",
      uz: "Ovoz tanish bo‘lsa ham, yaqiningizga telefoningizda saqlangan raqamdan qo‘ng‘iroq qiling. Oldindan kelishilgan so‘zingiz bo‘lsa, uni aytishini so‘rang",
      en: "Even if you recognize the voice, call the person on the number in your contacts. If you agreed on a family code word, ask them to say it",
    },
  },
  // Dropper recruitment -> never hand over financial/identity access
  {
    id: "protect_identity_access",
    advice: {
      ru: "Не отдавайте никому карту или SIM-карту. Не давайте другим входить в ваш аккаунт или OneID",
      uz: "Kartangizni yoki SIM-kartangizni hech kimga bermang. Akkauntingizga yoki OneID hisobingizga boshqalarni kiritmang",
      en: "Don’t give anyone your bank card or SIM card. Don’t let anyone sign in to your account or OneID",
    },
  },
  // Casino/free-spins promos -> avoid deposit and payment funnels.
  {
    id: "avoid_casino_deposit",
    advice: {
      ru: "Не пополняйте баланс и не вводите карту/кошелёк по промо-ссылке с фриспинами или бонусом",
      uz: "Frispin yoki bonus havolasi orqali balans to‘ldirmang, karta/hamyon kiritmang",
      en: "Do not top up a balance or enter card/wallet details through a free-spins or bonus promo link",
    },
  },
  // Betting/prediction promos -> do not pay for closed-channel access or "guaranteed" wins
  {
    id: "avoid_betting_payment",
    advice: {
      ru: "Не платите за «прогноз», доступ в закрытый канал или гарантированный выигрыш",
      uz: "«Prognoz», yopiq kanal yoki kafolatlangan yutuq uchun pul to'lamang",
      en: "Do not pay for a “prediction”, closed-channel access, or a guaranteed win",
    },
  },
  // Giveaway / NFT engagement bait -> avoid captcha/vote/wallet traps
  {
    id: "avoid_giveaway_trap",
    advice: {
      ru: "Не проходите капчу, голосование, бота или спин ради NFT/Stars/подарка, если дальше просят код, карту или кошелёк",
      uz: "NFT/Stars/sovrin uchun captcha, ovoz, bot yoki spin qilmang, agar keyin kod/karta/hamyon so‘ralsa",
      en: "Avoid NFT/Stars/gift captcha, voting, bot, or spin steps if they lead to a code, card, or wallet request",
    },
  },
  // Task/reward/referral bait -> avoid engagement loops and referral pressure.
  {
    id: "avoid_withdrawal_payment",
    advice: {
      ru: "Не доплачивайте для вывода заработка: остановите переводы и сохраните переписку и чеки",
      uz: "Pulni yechish uchun qo'shimcha pul to'lamang: o'tkazmalarni to'xtating, yozishmalar va cheklarni saqlang",
      en: "Do not pay more to withdraw your earnings: stop transfers and keep the conversation and receipts",
    },
  },
  {
    id: "avoid_reward_chain",
    advice: {
      ru: "Не выполняйте цепочку заданий/рефералов ради обещанного TON, Stars, токенов или лёгкого заработка",
      uz: "TON, Stars, token yoki oson pul va’dasi uchun topshiriq/referral zanjiriga kirmang",
      en: "Do not enter task/referral chains for promised TON, Stars, tokens, or easy earnings",
    },
  },
  // Investment fast-profit pitches -> avoid deposit/signal/withdrawal-fee funnels.
  {
    id: "verify_investment",
    advice: {
      ru: "Не вносите депозит и не платите за сигналы, пока не проверены лицензия, договор и официальный сайт",
      uz: "Litsenziya, shartnoma va rasmiy sayt tekshirilmaguncha depozit kiritmang va signal uchun to'lamang",
      en: "Do not deposit or pay for signals until the license, contract, and official site are verified",
    },
  },
  // Wallet / DeFi urgency -> avoid signing/seed phrase traps
  {
    id: "avoid_wallet_action",
    advice: {
      ru: "Не подключайте кошелёк, не подписывайте транзакции и не вводите seed phrase по срочной ссылке",
      uz: "Shoshilinch havola orqali hamyon ulamang, tranzaksiya imzolamang va seed phrase kiritmang",
      en: "Do not connect a wallet, sign transactions, or enter a seed phrase through an urgent link",
    },
  },
  // Private invite links -> avoid joining/paying without context
  {
    id: "avoid_invite_credentials",
    advice: {
      ru: "Если по ссылке-приглашению просят ввести данные карты или код входа в Telegram, закройте страницу. Ничего не вводите",
      uz: "Taklif havolasini ochganda karta ma’lumotlari yoki Telegramga kirish kodini so‘rashsa, sahifani yoping. Hech narsa kiritmang",
      en: "If an invite link asks for your card details or Telegram login code, close the page without entering anything",
    },
  },
  // Fake delivery/payment links -> verify through the official service first.
  {
    id: "verify_delivery_payment",
    advice: {
      ru: "Не оплачивайте доставку по ссылке из чата. Откройте заказ в приложении или на сайте службы доставки и посмотрите, нужна ли оплата",
      uz: "Chatdagi havola orqali yetkazib berish haqini to‘lamang. Buyurtmani yetkazib berish xizmatining ilovasi yoki saytida ochib, to‘lov kerakligini tekshiring",
      en: "Don’t pay for delivery through the chat link. Open your order in the delivery company’s app or on its website and check whether you owe anything",
    },
  },
  // QR login/payment traps -> do not scan codes sent by another person.
  {
    id: "avoid_qr",
    advice: {
      ru: "Не сканируйте QR для входа, подключения устройства или оплаты, если его прислал другой человек",
      uz: "Boshqa odam yuborgan QR orqali login, qurilma ulash yoki to'lov qilmang",
      en: "Do not scan QR codes for login, device linking, or payment if someone else sent them",
    },
  },
  // Confirmed local reports -> stop interaction and independently verify.
  {
    id: "stop_reported_contact",
    advice: {
      ru: "Не отвечайте, не платите и не сообщайте коды. Если вам пишут от имени организации, найдите её телефон на её сайте и позвоните туда",
      uz: "Javob bermang, pul yubormang va kodlarni aytmang. Tashkilot nomidan yozishsa, uning o‘z saytidan raqamini topib, o‘sha yerga qo‘ng‘iroq qiling",
      en: "Stop replying. Don’t pay or share any codes. If they say they’re from a company, find its number on its own website and call there",
    },
  },
  // Personal data requests -> do not send identity documents or details.
  {
    id: "protect_personal_data",
    advice: {
      ru: "Не отправляйте паспорт, фото документов или другие персональные данные",
      uz: "Pasport, hujjat fotosi yoki boshqa shaxsiy ma'lumotlarni yubormang",
      en: "Do not send a passport, document photos, or other personal data",
    },
  },
];

const ADVICE_PRIORITY = [
  "seek_physical_safety",
  "avoid_dangerous_act",
  "reported_unauthorized_debit",
  "carrier_command_already_dialed",
  "operator_requests_dial_code",
  "stop_reported_contact",
  "protect_secrets",
  "avoid_withdrawal_payment",
  "avoid_qr",
  "secure_telegram_account",
  "avoid_mini_app_phishing",
  "verify_voice_video_identity",
  "protect_identity_access",
  "avoid_casino_deposit",
  "avoid_betting_payment",
  "verify_delivery_payment",
  "avoid_giveaway_trap",
  "avoid_reward_chain",
  "verify_investment",
  "avoid_invite_credentials",
  "avoid_wallet_action",
  "protect_card_details",
  "protect_personal_data",
  "avoid_link_or_apk",
  "relative_in_distress",
  "avoid_requested_transfer",
  "avoid_advance_fee",
  "avoid_transfer",
  "verify_official_channel",
  "end_pressure_call",
] as const satisfies readonly ProtectiveActionId[];

const ADVICE_BY_ACTION = Object.fromEntries(
  REASON_ADVICE_MAP.map((category) => [category.id, category.advice]),
) as Record<ProtectiveActionId, AdviceEntry>;

// ── Non-actionable context codes ────────────────────────────────────────────
// These codes can be useful as observations, but they do not justify generic
// warnings by themselves. The formatter can still add a contextual prompt.

const TOPIC_ONLY_REASONS: Set<string> = new Set([
  "unknown_sender",
  "new_telegram_account",
  "hosted_app_platform",
  "valid_uz_phone",
  "non_uz_phone",
]);

// ── Main filter function ────────────────────────────────────────────────────

const ACTIVE_CALL_ENDED_RE =
  /(?:(?:уже\s+)?положил[аи]?\s+трубку|сбросил[аи]?\s+(?:звонок|вызов)|завершил[аи]?\s+(?:звонок|разговор)|already\s+hung\s+up|\bhung\s+up\b|ended\s+the\s+call|go['’‘]?shakni\s+qo['’‘]?ydim|qo['’‘]?ng['’‘]?iroqni\s+tugatdim|гўшакни\s+қўйдим|қўнғироқни\s+тугатдим)/iu;

const ACTIVE_CALL_LIVE_RE =
  /(?:(?:мне|нам|сейчас|прямо\s+сейчас).{0,40}звон(?:ит|ят)|звон(?:ит|ят)\s+(?:сейчас|прямо\s+сейчас|из\s+банка|якобы)|на\s+линии|в\s+трубк|не\s+клад(?:и|ите)\s+трубк|calling\s+(?:me|us|now|right\s+now)|on\s+(?:the\s+phone|a\s+call)|stay\s+on\s+the\s+line|do\s+not\s+hang\s+up|don['’]t\s+hang\s+up|qo['’‘]?ng['’‘]?iroq\s+qil(?:yapti|ishyapti|moqda)|telefon\s+qil(?:yapti|ishyapti|moqda)|қўнғироқ\s+қил(?:япти|ишяпти|моқда)|телефон\s+қил(?:япти|ишяпти|моқда))/iu;

/**
 * True only when the user text indicates a phone call is actively ongoing.
 * Returns false for chat/SMS/text-only pressure and when the user explicitly
 * states they already hung up (§147 / §148).
 */
export function hasActiveCallContext(text: string | null | undefined): boolean {
  if (!text) return false;
  if (ACTIVE_CALL_ENDED_RE.test(text)) return false;
  return ACTIVE_CALL_LIVE_RE.test(text);
}

const NON_CALL_PRESSURE_ADVICE: AdviceEntry = {
  ru: "Не торопитесь и сделайте паузу — спешка и давление это признак обмана",
  uz: "Shoshilmang va pauza qiling — shoshirish va bosim aldov belgisi",
  en: "Do not rush — pause first; urgency and pressure are signs of fraud",
};

/**
 * Returns context-aware advice strings based on detected risk level and reason codes.
 *
 * - safe + no reasons → empty array
 * - unknown + only topic-only codes → single context message
 * - otherwise: maps reasons to advice categories, deduplicates, limits to 3
 */
export function filterAdvice(
  level: RiskLevel,
  reasons: string[],
  lang: Lang,
  context?: { reportedBankSms?: BankSmsKind | null; activeCall?: boolean },
): string[] {
  // Safe with no reasons → nothing to advise
  if (level === "safe" && reasons.length === 0) {
    return [];
  }

  // Unknown with only non-actionable context codes → no generic advice.
  if (level === "unknown" && reasons.length > 0) {
    const allTopicOnly = reasons.every((r) => TOPIC_ONLY_REASONS.has(r));
    if (allTopicOnly) {
      return [];
    }
  }

  // Unknown with no reasons at all → empty (not enough data, no specific advice)
  if (level === "unknown" && reasons.length === 0) {
    return [];
  }

  // Resolve the exhaustive typed policy, then preserve action priority.
  const matched = new Set<ProtectiveActionId>();

  const familyCallback = reasons.includes("relative_in_distress");
  for (const reason of reasons) {
    // The family action already says to pause the transfer and call back.
    // Keep distinct evidence (e.g. an SMS-code request) and its protection.
    if (familyCallback && (reason === "uses_urgency" || reason === "asks_for_money_transfer"))
      continue;
    const action = REASON_PROTECTIVE_ACTION[reason as ReasonCode];
    if (action) matched.add(action);
  }

  // Collect advice strings in category order (deduplication is inherent)
  const result: string[] = [];
  const dial = matched.has("carrier_command_already_dialed")
    ? "carrier_command_already_dialed"
    : matched.has("operator_requests_dial_code")
      ? "operator_requests_dial_code"
      : null;
  const dialAndCode = carrierAndCodeText(dial, reasons, lang);
  for (const action of ADVICE_PRIORITY) {
    if (!matched.has(action)) continue;
    if (dialAndCode && action === "protect_secrets") continue;
    result.push(
      dialAndCode && action === dial
        ? dialAndCode
        : action === "end_pressure_call" &&
            context?.activeCall === false &&
            !reasons.includes("asks_not_to_hang_up")
          ? NON_CALL_PRESSURE_ADVICE[lang]
          : context?.reportedBankSms &&
              action === "protect_secrets" &&
              !reasons.includes("impersonates_operator") &&
              (level === "suspicious" || level === "high_risk")
            ? bankSmsAdvice(context.reportedBankSms, lang)
            : ADVICE_BY_ACTION[action][lang],
    );
    if (result.length >= 3) break;
  }

  return result;
}

// The two critical actions must fit even in a compact inline preview.
export function carrierAndCodeText(
  action: IncidentReason | null,
  reasons: readonly string[],
  lang: Lang,
): string | null {
  if (
    (action !== "operator_requests_dial_code" && action !== "carrier_command_already_dialed") ||
    !(reasons.includes("asks_for_sms_code") || reasons.includes("asks_for_otp"))
  )
    return null;
  if (action === "operator_requests_dial_code")
    return {
      ru: "Не набирайте команду. Не сообщайте SMS-код. Положите трубку и откройте приложение своего оператора.",
      uz: "Kodni termang. SMS kodini hech kimga aytmang. Suhbatni tugating va operatoringiz ilovasini oching.",
      en: "Do not dial the code or share the SMS code. Hang up and open your carrier’s own app.",
    }[lang];
  return {
    ru: "Не сообщайте SMS-код. В приложении своего оператора попросите поддержку проверить услуги и настройки номера.",
    uz: "SMS kodini hech kimga aytmang. Operator ilovasida yordam xizmatidan raqam xizmatlari va sozlamalarini tekshirishni so‘rang.",
    en: "Do not share the SMS code. Open your carrier’s app and ask support to check the services and settings on your number.",
  }[lang];
}

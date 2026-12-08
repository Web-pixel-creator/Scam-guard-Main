// Telegram response formatter (Ishonch Guard bot).
//
// Builds the MarkdownV2 reply text and inline keyboards for the bot channel,
// localised to the user's Language. Pure module — no I/O, no secrets.
//
// Contract: design.md → "Components and Interfaces → 6. Форматтер результата".
//
// Privacy guarantee (R7.5): only `result.display` (already masked via
// `maskForDisplay`) is ever rendered — never the raw user input.
//
// MarkdownV2 safety (R8.1): ALL user-facing strings are escaped via
// `escapeMarkdownV2` BEFORE any markup (bold `*`, emoji, list markers) is added,
// so the markup we add intentionally is never broken by user content.
//
// ── callback_data contract (consumed by the router, task 8.x) ───────────────
//   "report"         → start the /report scenario (btn «Сообщить»)
//   "check_another"  → prompt for new content to check (btn «Новая проверка»)
//   "emergency"      → send the emergency checklist (btn «Я уже отправил…»)
//   "lang:ru" | "lang:uz" | "lang:en" → switch Language (welcome buttons)
// These exact strings are exported as CB below for reuse by the router.

import { bt, type BotStringKey } from "@/lib/telegram/bot-i18n";
import {
  buildGuardianAngelSnapshot,
  shouldAutoSendGuardianIntro,
} from "@/lib/telegram/guardian-angel";
import {
  escapeMarkdownV2,
  type InlineButton,
  type InlineKeyboard,
} from "@/lib/telegram/api.server";
import { t, type Lang } from "@/lib/i18n";
import { REASON_LABELS, type ReasonCode, type RiskLevel } from "@/lib/risk/rules";
import type { RunCheckResult } from "@/lib/risk/check-core";
import {
  formatNoPhoneReputationLine,
  formatPhoneReputationEvidenceLine,
  formatPhoneReputationScopeLine,
  phoneReputationConfidence,
  phoneReputationConfidenceLabel,
} from "@/lib/risk/phone-reputation";
import { findMatchingPatterns } from "@/lib/scam-patterns";
import {
  TEMPLATES,
  SECTION_EMOJI,
  SECTION_TITLE_KEY,
  type SectionId,
} from "@/lib/telegram/templates";
import { truncateExplanation } from "@/lib/telegram/truncate";
import { filterAdvice, hasActiveCallContext } from "@/lib/telegram/advice-filter";
import { buildAskedContextKeyboardRows } from "@/lib/telegram/check-context-buttons";
import { neutralLinkKind, neutralLinkReply } from "@/lib/telegram/neutral-link-dialogue";
import { NEW_CHECK_CALLBACK } from "./new-check-button";

/** Эмодзи-индикатор уровня риска (R4.5). */
export const RISK_EMOJI: Record<RiskLevel, string> = {
  safe: "🟢",
  unknown: "⚪️",
  suspicious: "🟠",
  high_risk: "🔴",
};

/**
 * Маппинг RiskLevel → ключ метки уровня в i18n (`t_dict`).
 * ВНИМАНИЕ: `high_risk` соответствует ключу `risk_high` (не `risk_high_risk`).
 */
const RISK_LABEL_KEY: Record<
  RiskLevel,
  "risk_safe" | "risk_unknown" | "risk_suspicious" | "risk_high"
> = {
  safe: "risk_safe",
  unknown: "risk_unknown",
  suspicious: "risk_suspicious",
  high_risk: "risk_high",
};

/** Verdict line key per risk level. */
const VERDICT_KEY: Record<RiskLevel, BotStringKey> = {
  safe: "verdict_safe",
  unknown: "verdict_unknown",
  suspicious: "verdict_suspicious",
  high_risk: "verdict_high_risk",
};

/** Стабильные callback_data строки (см. контракт выше; используются роутером). */
export const CB = {
  report: "report",
  checkAnother: NEW_CHECK_CALLBACK,
  conversationStart: "conversation_start",
  conversationAnalyze: "conversation_analyze",
  conversationCancel: "conversation_cancel",
  emergency: "emergency",
  liveCall: "panic:6",
  why: "why",
  explainSimple: "explain_simple",
  showLang: "show_lang",
  moreMenu: "menu:more",
  mainMenu: "menu:main",
  safety: "safety",
  howItWorks: "how_it_works",
  digest: "digest",
  trainer: "trainer:start",
  mediaTips: "media_tips",
  familyMenu: "family:menu",
  notifyTrusted: "family:notify",
  voiceCorrect: "voice_correct",
  lang: (lang: Lang) => `lang:${lang}` as const,
} as const;

export interface FormattedResult {
  text: string; // MarkdownV2, экранированный
  keyboard: InlineKeyboard; // Report / Check another / (Emergency при high_risk)
}

/** MarkdownV2-жирный поверх уже экранированного текста. */
function bold(escaped: string): string {
  return `*${escaped}*`;
}

/** Telegram message character limit. */
const TELEGRAM_MAX_CHARS = 4096;

type NeutralContext = "crypto" | "qr_menu" | "delivery" | "phone" | "telegram_profile" | "url";

const NEUTRAL_CONTEXT_BRIEF_KEY: Record<NeutralContext, BotStringKey> = {
  crypto: "brief_unknown_crypto",
  qr_menu: "brief_unknown_qr_menu",
  delivery: "brief_unknown_delivery",
  phone: "brief_unknown_phone",
  telegram_profile: "brief_unknown_telegram_profile",
  url: "brief_unknown_url",
};

const NEUTRAL_CONTEXT_PROMPT_KEY: Record<NeutralContext, BotStringKey> = {
  crypto: "prompt_more_context_crypto",
  qr_menu: "prompt_more_context_qr_menu",
  delivery: "prompt_more_context_delivery",
  phone: "prompt_more_context_phone",
  telegram_profile: "prompt_more_context_telegram_profile",
  url: "prompt_more_context_url",
};

const CRYPTO_CONTEXT_RE =
  /(крипт|биткоин|bitcoin|binance|trading|трейд|инвест|доходн|прибыл|forex|crypto|investment|investits|kripto|daromad|foyda)/i;
const QR_MENU_CONTEXT_RE =
  /(меню|ресторан|кафе|акци[яи]|лояльност|qr.{0,30}(меню|info|информац)|restaurant|menu|promo|loyalty|restoran|aksiya|ma'lumot)/i;
const DELIVERY_CONTEXT_RE =
  /(доставк|заказ|пункт.{0,12}выдач|выдач\p{L}*\s+(?:заказ|посылк|товар|отправлен)|курьер|почт|delivery|pickup|order|courier|yetkazib|buyurtma|topshirish)/iu;
const DELIVERY_FINANCE_EXCLUSION_RE =
  /(?:кредит|займ|микрозайм|ссуд|ипотек|выигрыш|приз|компенсац|страхов|loan|credit|mortgage)/iu;
const TOPIC_ONLY_OBSERVATION_REASONS = new Set([
  "unknown_sender",
  "new_telegram_account",
  "hosted_app_platform",
  "valid_uz_phone",
  "non_uz_phone",
]);

function detectNeutralContext(result: RunCheckResult): NeutralContext | null {
  if (result.level !== "unknown" && result.level !== "safe") return null;
  if (result.verifiedContact) return null;

  const haystack = `${result.type}\n${result.display}\n${result.explanation ?? ""}`;

  if (DELIVERY_CONTEXT_RE.test(haystack) && !DELIVERY_FINANCE_EXCLUSION_RE.test(haystack))
    return "delivery";
  if (QR_MENU_CONTEXT_RE.test(haystack)) return "qr_menu";
  if (CRYPTO_CONTEXT_RE.test(haystack)) return "crypto";
  if (
    result.phoneIntelligence ||
    result.type === "phone" ||
    result.reasons.includes("valid_uz_phone") ||
    result.reasons.includes("non_uz_phone")
  ) {
    return "phone";
  }
  if (result.type === "url") return "url";
  if (result.type === "telegram" || isTelegramProfileScreenshotBrief(result.explanation)) {
    return "telegram_profile";
  }

  return null;
}

function renderPhonePassportBrief(result: RunCheckResult, lang: Lang): string | null {
  const passport = result.phoneIntelligence;
  if (!passport) return null;

  const copy: Record<
    Lang,
    {
      number: string;
      unknownCountry: string;
      officialNotFound: string;
      foreignCallback: string;
      weakFormat: string;
      contextMatters: string;
      lookalike: (org: string, contact: string) => string;
      lookalikeCallback: string;
    }
  > = {
    ru: {
      number: "Номер",
      unknownCountry: "страну/оператора определить надёжно не удалось",
      officialNotFound: "В официальном справочнике Ishonch Guard совпадения нет.",
      foreignCallback:
        "Это не узбекский номер. Если представляются банком/службой Узбекистана — положите трубку и перезвоните сами.",
      weakFormat: "Формат номера выглядит неполным или необычным.",
      contextMatters:
        "Сам номер не доказывает мошенничество: важнее, просили ли SMS-код, карту, перевод, APK или QR-вход.",
      lookalike: (org, contact) =>
        `Похож на официальный контакт, но не совпадает: ${org} — ${contact}.`,
      lookalikeCallback:
        "Безопасный шаг: не перезванивайте по входящему номеру; используйте приложение, карту, официальный сайт или проверенный контакт.",
    },
    uz: {
      number: "Raqam",
      unknownCountry: "mamlakat/operatorni ishonchli aniqlab bo'lmadi",
      officialNotFound: "Ishonch Guard rasmiy ma'lumotnomasida moslik topilmadi.",
      foreignCallback:
        "Bu O'zbekiston raqami emas. Agar o'zini bank/xizmat deb tanishtirsa — qo'ng'iroqni tugating va rasmiy raqamga o'zingiz qo'ng'iroq qiling.",
      weakFormat: "Raqam formati to'liq emas yoki noodatiy ko'rinadi.",
      contextMatters:
        "Raqamning o'zi firibgarlikni isbotlamaydi: SMS-kod, karta, pul o'tkazma, APK yoki QR-login so'ralganmi — shu muhim.",
      lookalike: (org, contact) =>
        `Rasmiy kontaktga o'xshaydi, lekin aniq mos emas: ${org} — ${contact}.`,
      lookalikeCallback:
        "Xavfsiz qadam: kiruvchi raqamga qayta qo'ng'iroq qilmang; ilova, karta, rasmiy sayt yoki tekshirilgan kontaktdan foydalaning.",
    },
    en: {
      number: "Number",
      unknownCountry: "country/operator could not be identified reliably",
      officialNotFound: "No match in the Ishonch Guard official directory.",
      foreignCallback:
        "This is not an Uzbek number. If they claim to be an Uzbek bank/service, hang up and call back yourself.",
      weakFormat: "The number format looks incomplete or unusual.",
      contextMatters:
        "The number alone does not prove a scam; what matters is whether they ask for an SMS code, card, transfer, APK, or QR login.",
      lookalike: (org, contact) =>
        `Looks similar to an official contact, but it is not an exact match: ${org} — ${contact}.`,
      lookalikeCallback:
        "Safe step: do not call back via the incoming number; use the app, card, official site, or the verified contact.",
    },
  };

  const c = copy[lang];
  const labels: Record<
    Lang,
    {
      passport: string;
      region: string;
      directory: string;
      reputation: string;
      meaning: string;
      nextStep: string;
      foreignWarning: string;
      weakWarning: string;
    }
  > = {
    ru: {
      passport: "Паспорт номера",
      region: "Страна и оператор",
      directory: "Справочник",
      reputation: "Репутация Ishonch",
      meaning: "Что это значит",
      nextStep: "Следующий шаг",
      foreignWarning: "Важно",
      weakWarning: "Формат",
    },
    uz: {
      passport: "Raqam pasporti",
      region: "Mamlakat va operator",
      directory: "Ma'lumotnoma",
      reputation: "Ishonch reputatsiyasi",
      meaning: "Bu nimani bildiradi",
      nextStep: "Keyingi qadam",
      foreignWarning: "Muhim",
      weakWarning: "Format",
    },
    en: {
      passport: "Number passport",
      region: "Country and operator",
      directory: "Directory",
      reputation: "Ishonch reputation",
      meaning: "What this means",
      nextStep: "Next step",
      foreignWarning: "Important",
      weakWarning: "Format",
    },
  };
  const l = labels[lang];
  const country = passport.country
    ? `${passport.country.name[lang]} (+${passport.country.callingCode})`
    : c.unknownCountry;
  const operator = passport.uzOperator?.[lang];
  const lines: string[] = [l.passport, "", l.region];

  lines.push(`• ${c.number}: ${country}`);
  if (operator) lines.push(`• ${operator}`);

  if (!passport.isValidFormat) {
    lines.push("", l.weakWarning);
    lines.push(c.weakFormat);
  } else if (passport.country && !passport.isUzbekistan) {
    lines.push("", l.foreignWarning);
    lines.push(c.foreignCallback);
  } else if (passport.officialLookalike) {
    lines.push("", l.directory);
    lines.push(
      c.lookalike(passport.officialLookalike.org[lang], passport.officialLookalike.display),
    );
    lines.push(c.lookalikeCallback);
  } else if (passport.officialDirectoryStatus === "not_found") {
    lines.push("", l.directory);
    lines.push(c.officialNotFound);
  }

  lines.push("", l.reputation);
  if (result.phoneReputation) {
    lines.push(`• ${formatPhoneReputationEvidenceLine(result.phoneReputation, lang)}`);
    lines.push(`• ${formatPhoneReputationScopeLine(lang)}`);
  } else if (result.knownReports > 0) {
    lines.push(
      `• ${formatPhoneReputationEvidenceLine(
        {
          source: "ishonch_guard_moderated_reports",
          confirmedReportCount: result.knownReports,
          confidence: phoneReputationConfidence(result.knownReports),
          riskLevel: result.level,
          publicScope: "confirmed_moderated_reports_only",
        },
        lang,
      )}`,
    );
    lines.push(`• ${formatPhoneReputationScopeLine(lang)}`);
  } else {
    lines.push(`• ${formatNoPhoneReputationLine(lang)}`);
    lines.push(`• ${formatPhoneReputationScopeLine(lang)}`);
  }
  lines.push("", l.meaning);
  lines.push(c.contextMatters);
  lines.push("", l.nextStep);
  lines.push(bt("prompt_more_context_phone", lang));
  return lines.join("\n");
}

function renderPhoneReputationObservation(result: RunCheckResult, lang: Lang): string | null {
  const reputation = result.phoneReputation;
  if (!reputation) return null;

  const summary = bt("phone_reputation_reports", lang, {
    count: reputation.confirmedReportCount,
    confidence: phoneReputationConfidenceLabel(reputation.confidence, lang),
  });
  const limit = bt("phone_reputation_limit", lang);
  return escapeMarkdownV2(`${summary} ${limit}`);
}

// ── Section Sub-Renderers ───────────────────────────────────────────────────

type RiskPassportKind = "phone" | "telegram";

const RISK_PASSPORT_TITLE: Record<RiskPassportKind, Record<Lang, string>> = {
  phone: {
    ru: "Паспорт номера",
    uz: "Raqam pasporti",
    en: "Number passport",
  },
  telegram: {
    ru: "Telegram-паспорт",
    uz: "Telegram pasporti",
    en: "Telegram passport",
  },
};

function detectRiskPassportKind(result: RunCheckResult): RiskPassportKind | null {
  if (result.level !== "unknown") return null;

  const neutralContext = detectNeutralContext(result);
  if (neutralContext === "phone") return "phone";
  if (neutralContext === "telegram_profile") return "telegram";
  return null;
}

function renderRiskPassportHeader(kind: RiskPassportKind, lang: Lang): string {
  const title = RISK_PASSPORT_TITLE[kind][lang];
  return bold(escapeMarkdownV2(title));
}

function passportBodyAlreadyAsksForContext(body: string): boolean {
  return /(?:следующ(?:ий|ая)\s+шаг|безопасн(?:ый|ая)\s+шаг|напишите,\s*что\s+просили|пришл(?:ите|и)|отправ(?:ьте|ь)|сообщени[ея]\/скрин|скрин(?:шот)?|что просят|keyingi\s+qadam|xavfsiz\s+qadam|yuboring|nima\s+so['’]ralgan|nima\s+so['’]rashgan|next\s+step|safe\s+step|tell me what they asked|send|send me|send the|what they ask)/iu.test(
    body,
  );
}

function renderRiskPassport(result: RunCheckResult, lang: Lang): string | null {
  const kind = detectRiskPassportKind(result);
  if (!kind) return null;

  const body =
    kind === "phone"
      ? (renderPhonePassportBrief(result, lang) ?? bt("brief_unknown_phone", lang))
      : truncateExplanation(result.explanation ?? bt("brief_unknown_telegram_profile", lang), {
          maxLines: 24,
          maxChars: 1800,
        });
  const prompt =
    kind === "phone"
      ? bt("prompt_more_context_phone", lang)
      : bt("prompt_more_context_telegram_profile", lang);

  const sections = [escapeMarkdownV2(body)];
  if (!body.includes(prompt) && !passportBodyAlreadyAsksForContext(body)) {
    sections.push(escapeMarkdownV2(prompt));
  }

  return applyOverflowProtection(renderRiskPassportHeader(kind, lang), sections);
}

/**
 * Renders the risk header: emoji + bold label + thick separator + verified badge.
 */
function renderRiskHeader(result: RunCheckResult, lang: Lang): string {
  const parts: string[] = [];

  if (isDecodedInformationalQr(result)) {
    parts.push(bold(escapeMarkdownV2(bt("risk_qr_info", lang))));
    return parts.join("\n\n");
  }

  const levelLabel = t(RISK_LABEL_KEY[result.level], lang);
  parts.push(`${RISK_EMOJI[result.level]} ${bold(escapeMarkdownV2(levelLabel))}`);

  // Verified contact badge (D-011).
  if (result.verifiedContact) {
    const contact = result.verifiedContact;
    const orgName = contact.orgName;
    const levelKey: BotStringKey =
      contact.verificationLevel === "high" ? "verified_level_high" : "verified_level_medium";
    if (result.level === "high_risk" || result.level === "suspicious") {
      parts.push(escapeMarkdownV2(bt("verified_with_danger", lang, { org: orgName })));
    } else {
      parts.push(escapeMarkdownV2(bt("verified_match", lang, { org: orgName })));
      parts.push(
        escapeMarkdownV2(
          bt("verified_directory_details", lang, {
            contact: contact.display,
            description: contact.description,
            level: bt(levelKey, lang),
          }),
        ),
      );
      parts.push(escapeMarkdownV2(bt("verified_spoofing_warning", lang)));
    }
  }

  return parts.join("\n\n");
}

/**
 * Renders the verdict line from bot_dict inside a single calm blockquote.
 */
function renderVerdict(result: RunCheckResult, lang: Lang): string {
  if (isDecodedInformationalQr(result)) {
    return `>${escapeMarkdownV2(bt("verdict_qr_info", lang))}`;
  }

  const verdictText = bt(VERDICT_KEY[result.level], lang);
  return `>${escapeMarkdownV2(verdictText)}`;
}

/**
 * Renders the brief AI explanation section (uses truncateExplanation).
 * Returns empty string if no explanation is available.
 */
function renderBrief(result: RunCheckResult, lang: Lang): string {
  let content: string;
  const neutralContext = detectNeutralContext(result);
  const hasForwardSourceBrief = isForwardSourceBrief(result.explanation);
  const hasDecodedQrBrief = isDecodedQrEvidenceBrief(result.explanation);
  const hasTelegramProfileScreenshotBrief = isTelegramProfileScreenshotBrief(result.explanation);
  const truncateOptions = hasForwardSourceBrief
    ? { maxLines: 6, maxChars: 380 }
    : hasTelegramProfileScreenshotBrief
      ? { maxLines: 9, maxChars: 900 }
      : result.type === "telegram"
        ? { maxLines: 16, maxChars: 1100 }
        : result.level === "unknown"
          ? { maxLines: 3, maxChars: 190 }
          : { maxLines: 4, maxChars: 230 };

  if (result.explanation === null && result.reasons.includes("hosted_app_platform")) {
    content = truncateExplanation(bt("hosted_platform_explanation", lang), truncateOptions);
  } else if (
    neutralContext &&
    !(neutralContext === "telegram_profile" && result.explanation !== null) &&
    !(neutralContext === "qr_menu" && hasDecodedQrBrief)
  ) {
    content =
      neutralContext === "phone"
        ? (renderPhonePassportBrief(result, lang) ??
          bt(NEUTRAL_CONTEXT_BRIEF_KEY[neutralContext], lang))
        : bt(NEUTRAL_CONTEXT_BRIEF_KEY[neutralContext], lang);
  } else if (result.explanation !== null) {
    content = truncateExplanation(result.explanation, truncateOptions);
  } else {
    return "";
  }

  return formatSectionBlock("brief", lang, escapeMarkdownV2(content));
}

function isForwardSourceBrief(explanation: string | null): explanation is string {
  if (!explanation) return false;
  return /^(Источник: Telegram-|Source: Telegram |Manba: Telegram )/u.test(explanation);
}

function isDecodedQrEvidenceBrief(explanation: string | null): explanation is string {
  if (!explanation) return false;
  return /(?:QR (?:прочитан|decoded|o['’]qildi)|Адрес рядом с QR|Address visible near the QR|QR yonidagi manzil|QR виден, но|QR is visible|QR ko['’]rinadi)/iu.test(
    explanation,
  );
}

function isTelegramProfileScreenshotBrief(explanation: string | null): explanation is string {
  if (!explanation) return false;
  return /^(?:По скриншоту профиля видно:|From the Telegram profile screenshot I can see:|Telegram profil skrinshotidan ko'rinadi:)/u.test(
    explanation,
  );
}

function extractVoiceHookBrief(explanation: string | null): string | null {
  if (!explanation) return null;
  const firstLine = explanation.split(/\r?\n/u, 1)[0]?.trim() ?? "";
  return /^(?:Ключевая фраза из голосового|Key phrase from the voice note|Ovozdan asosiy ibora):/u.test(
    firstLine,
  )
    ? firstLine
    : null;
}

function extractVideoThumbnailBrief(explanation: string | null): string | null {
  if (!explanation) return null;
  const firstLine = explanation.split(/\r?\n/u, 1)[0]?.trim() ?? "";
  return /^(?:Я проверил только кадр-превью видео|I checked only the video preview frame|Men videoning faqat preview-kadrini tekshirdim)/u.test(
    firstLine,
  )
    ? firstLine
    : null;
}

function isDecodedInformationalQr(result: RunCheckResult): boolean {
  return (
    result.level === "unknown" &&
    detectNeutralContext(result) === "qr_menu" &&
    isDecodedQrEvidenceBrief(result.explanation)
  );
}

/**
 * Renders reason labels as a bullet list (max 3 items).
 */
function presentationReasonCodes(codes: readonly ReasonCode[]): ReasonCode[] {
  const filtered = codes.filter((code) => {
    // An SMS confirmation code is already an OTP. Keep both codes for scoring,
    // but show one human-readable observation instead of repeating the same fact.
    if (
      code === "asks_for_otp" &&
      codes.includes("asks_for_otp") &&
      codes.includes("asks_for_sms_code")
    ) {
      return false;
    }

    // An explicit APK-install request already tells the user that the file is
    // dangerous. Prefer a distinct visible signal (for example the suspicious
    // domain or legal threat) over a second, generic malicious-file label.
    if (code === "malicious_file_bait" && codes.includes("asks_to_install_apk")) {
      return false;
    }

    return true;
  });

  const safetyPriority: Partial<Record<ReasonCode, number>> = {
    threatens_physical_violence: 0,
    authority_coerced_dangerous_act: 1,
  };

  // Preserve detector order for ordinary evidence, but never let lower-impact
  // observations push an immediate physical-safety reason beyond the 3-line
  // presentation limit.
  return filtered.sort(
    (left, right) => (safetyPriority[left] ?? 10) - (safetyPriority[right] ?? 10),
  );
}

function renderReasons(result: RunCheckResult, lang: Lang): string {
  const reasonLines = presentationReasonCodes(result.reasons)
    .map((code) => REASON_LABELS[code]?.[lang])
    .filter((label): label is string => Boolean(label))
    .slice(0, 3);

  if (reasonLines.length === 0) return "";

  const list = reasonLines.map((label) => `• ${escapeMarkdownV2(label)}`).join("\n");
  return formatSectionBlock("reasons", lang, list);
}

/**
 * Renders context-aware advice as a bullet list (max 3 items).
 */
function renderAdvice(result: RunCheckResult, lang: Lang): string {
  let adviceItems = filterAdvice(result.level, result.reasons, lang, {
    activeCall: hasActiveCallContext(result.display),
  });

  if (
    adviceItems.length === 0 &&
    result.level === "safe" &&
    detectNeutralContext(result) === "phone"
  ) {
    const phoneBrief = renderPhonePassportBrief(result, lang);
    if (phoneBrief?.includes(bt("prompt_more_context_phone", lang))) {
      return "";
    }
    adviceItems = [bt("prompt_more_context_phone", lang)];
  }

  if (adviceItems.length === 0) return "";

  const list = adviceItems
    .slice(0, 3)
    .map((item) => `• ${escapeMarkdownV2(item)}`)
    .join("\n");
  return formatSectionBlock("safe_steps", lang, list);
}

/**
 * Renders the "what was noticed" section — reason labels + scam patterns.
 */
function renderWhatNoticed(result: RunCheckResult, lang: Lang): string {
  const explanation = result.explanation;
  if (result.level === "high_risk" && isForwardSourceBrief(explanation)) {
    const content = truncateExplanation(explanation, { maxLines: 5, maxChars: 420 });
    return formatSectionBlock("what_noticed", lang, escapeMarkdownV2(content));
  }

  const parts: string[] = [];
  const observableReasons =
    result.level === "unknown"
      ? result.reasons.filter((code) => !TOPIC_ONLY_OBSERVATION_REASONS.has(code))
      : result.reasons;

  if (
    result.level === "high_risk" &&
    result.reasons.includes("asks_to_scan_qr") &&
    isDecodedQrEvidenceBrief(explanation)
  ) {
    parts.push(escapeMarkdownV2(truncateExplanation(explanation, { maxLines: 4, maxChars: 320 })));
  }
  const voiceHookBrief = extractVoiceHookBrief(explanation);
  if (result.level === "high_risk" && voiceHookBrief) {
    parts.push(
      escapeMarkdownV2(truncateExplanation(voiceHookBrief, { maxLines: 1, maxChars: 220 })),
    );
  }
  const videoThumbnailBrief = extractVideoThumbnailBrief(explanation);
  if (result.level === "high_risk" && videoThumbnailBrief) {
    parts.push(
      escapeMarkdownV2(truncateExplanation(videoThumbnailBrief, { maxLines: 1, maxChars: 240 })),
    );
  }

  // Reason labels
  const reasonLines = presentationReasonCodes(observableReasons)
    .map((code) => REASON_LABELS[code]?.[lang])
    .filter((label): label is string => Boolean(label))
    .slice(0, 3);
  if (reasonLines.length > 0) {
    parts.push(...reasonLines.map((label) => `• ${escapeMarkdownV2(label)}`));
  }

  // Matching scam patterns
  const matchingPatterns = findMatchingPatterns(observableReasons).filter(
    // The reason label already says that an SMS/OTP code is requested. Repeating
    // the same fact as a named pattern makes the answer feel robotic and adds no
    // evidence for the user.
    (pattern) =>
      pattern.id !== "otp-code-scam" &&
      !(
        pattern.id === "penalty-points-erasure-scam" &&
        observableReasons.includes("fake_penalty_points_erasure")
      ),
  );
  if (matchingPatterns.length > 0) {
    matchingPatterns.slice(0, 3).forEach((p) => {
      parts.push(`• ${escapeMarkdownV2(p.title[lang])}`);
    });
  }

  // Known reports
  const phoneReputationLine = renderPhoneReputationObservation(result, lang);
  if (phoneReputationLine) {
    parts.push(phoneReputationLine);
  } else if (result.knownReports > 0) {
    parts.push(escapeMarkdownV2(bt("known_reports", lang, { count: result.knownReports })));
  }

  if (parts.length === 0) return "";

  // Limit combined to 3 lines
  const content = parts.slice(0, 3).join("\n");
  return formatSectionBlock("what_noticed", lang, content);
}

/**
 * Renders the "why dangerous" section for high_risk level.
 */
function renderWhyDangerous(result: RunCheckResult, lang: Lang): string {
  const parts: string[] = [];

  if (result.type === "telegram" && result.explanation !== null) {
    const truncated = truncateExplanation(
      result.explanation,
      isForwardSourceBrief(result.explanation)
        ? { maxLines: 6, maxChars: 380 }
        : { maxLines: 4, maxChars: 340 },
    );
    parts.push(escapeMarkdownV2(truncated));
  }

  // Reason labels
  const reasonLines = presentationReasonCodes(result.reasons)
    .map((code) => REASON_LABELS[code]?.[lang])
    .filter((label): label is string => Boolean(label))
    .slice(0, result.type === "telegram" ? 2 : 3);
  if (reasonLines.length > 0) {
    parts.push(...reasonLines.map((label) => `• ${escapeMarkdownV2(label)}`));
  }

  // Explanation as supplementary context
  if (result.type !== "telegram" && result.explanation !== null) {
    const truncated = truncateExplanation(
      result.explanation,
      isForwardSourceBrief(result.explanation) ? { maxLines: 6, maxChars: 380 } : undefined,
    );
    parts.push(escapeMarkdownV2(truncated));
  }

  if (parts.length === 0) return "";

  const content = parts.join("\n");
  return formatSectionBlock("why_dangerous", lang, content);
}

/**
 * Renders the "where to report" section.
 */
function renderWhereReport(result: RunCheckResult, lang: Lang): string {
  // Reporting instructions (static, trilingual)
  const reportInstructions: Record<Lang, string[]> = {
    ru: [
      "Сохраните скриншоты переписки",
      "Подайте заявление: Cyber Police — 102",
      "Заблокируйте контакт",
    ],
    uz: [
      "Yozishmalar skrinshotini saqlang",
      "Ariza bering: Cyber Police — 102",
      "Kontaktni bloklang",
    ],
    en: ["Save chat screenshots", "File a report: Cyber Police — 102", "Block the contact"],
  };

  const items = reportInstructions[lang].slice(0, 3);
  const list = items.map((item) => `• ${escapeMarkdownV2(item)}`).join("\n");
  return formatSectionBlock("where_report", lang, list);
}

/**
 * Renders the "send more context" prompt for unknown level.
 */
function renderMoreContext(result: RunCheckResult, lang: Lang): string {
  const neutralContext = detectNeutralContext(result);
  const content = neutralContext
    ? bt(NEUTRAL_CONTEXT_PROMPT_KEY[neutralContext], lang)
    : bt("prompt_more_context", lang);
  return escapeMarkdownV2(content);
}

/**
 * Renders the "action now" section for high_risk — urgent steps.
 */
function renderActionNow(result: RunCheckResult, lang: Lang): string {
  const adviceItems = filterAdvice(result.level, result.reasons, lang, {
    activeCall: hasActiveCallContext(result.display),
  });

  // Fallback to generic urgent steps if no specific advice
  const items =
    adviceItems.length > 0 ? adviceItems.slice(0, 3) : [bt("advice_send_more_context", lang)];

  const list = items.map((item) => `• ${escapeMarkdownV2(item)}`).join("\n");
  return formatSectionBlock("action_now", lang, list);
}

/**
 * Helper: format a section block with emoji header + bold title + content.
 * If the section has no title key, returns only the content.
 */
function formatSectionBlock(sectionId: SectionId, lang: Lang, content: string): string {
  const emoji = SECTION_EMOJI[sectionId];
  const titleKey = SECTION_TITLE_KEY[sectionId];

  if (!titleKey) {
    // Sections like verdict / more_context_prompt that have no title line
    return content;
  }

  const title = bt(titleKey, lang);
  const header = emoji
    ? `${emoji} ${bold(escapeMarkdownV2(title))}`
    : bold(escapeMarkdownV2(title));

  return `${header}\n${content}`;
}

/**
 * Dispatches to the correct sub-renderer for a given section ID.
 */
function renderSection(sectionId: SectionId, result: RunCheckResult, lang: Lang): string {
  switch (sectionId) {
    case "verdict":
      return renderVerdict(result, lang);
    case "brief":
      return renderBrief(result, lang);
    case "reasons":
      return renderReasons(result, lang);
    case "what_noticed":
      return renderWhatNoticed(result, lang);
    case "action_now":
      return renderActionNow(result, lang);
    case "safe_steps":
      return renderAdvice(result, lang);
    case "why_dangerous":
      return renderWhyDangerous(result, lang);
    case "where_report":
      return renderWhereReport(result, lang);
    case "more_context_prompt":
      return renderMoreContext(result, lang);
    default:
      return "";
  }
}

/**
 * Applies 4096-char overflow protection.
 * Progressively drops trailing sections while keeping:
 * - Risk_Header (always)
 * - Verdict (always — first section in template)
 * - First action section (index 1 in rendered sections, i.e. index 2 in the template)
 */
function applyOverflowProtection(header: string, sections: string[]): string {
  // Always keep header separate; sections[0] is verdict, sections[1] is first action section
  const minKeep = Math.min(2, sections.length); // Keep at least verdict + first action section

  let candidate = joinSections(header, sections);
  if (candidate.length <= TELEGRAM_MAX_CHARS) return candidate;

  // Progressively drop from the end
  let kept = sections.slice();
  while (kept.length > minKeep) {
    kept = kept.slice(0, -1);
    candidate = joinSections(header, kept);
    if (candidate.length <= TELEGRAM_MAX_CHARS) return candidate;
  }

  return candidate;
}

/**
 * Joins risk header + rendered section blocks with clean breathing room.
 */
function joinSections(header: string, sections: string[]): string {
  const nonEmpty = sections.filter((s) => s.length > 0);
  if (nonEmpty.length === 0) return header;

  const sectionBlock = nonEmpty.join("\n\n");
  return `${header}\n\n${sectionBlock}`;
}

/**
 * Template-driven result formatter (Result Message UX v2).
 *
 * 1. Renders the Risk_Header
 * 2. Looks up TEMPLATES[result.level] for section order
 * 3. For each section in the template, calls the appropriate sub-renderer
 * 4. Filters out empty results
 * 5. Joins with thin separator (┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈)
 * 6. Applies 4096 overflow protection
 * 7. Returns { text, keyboard }
 */
export interface FormatCheckResultOptions {
  /** Omit buttons repeated by the Guardian Angel card sent immediately below. */
  compactForGuardian?: boolean;
}

export function formatCheckResult(
  result: RunCheckResult,
  lang: Lang,
  options?: FormatCheckResultOptions,
): FormattedResult {
  const link = neutralLinkKind(result);
  if (link && detectNeutralContext(result) === "url") {
    return {
      text:
        renderRiskHeader(result, lang) +
        "\n\n" +
        escapeMarkdownV2(neutralLinkReply(link, lang, "card")),
      keyboard: buildResultKeyboard(result, lang, options),
    };
  }
  const passportText = renderRiskPassport(result, lang);
  if (passportText) {
    return {
      text: passportText,
      keyboard: buildResultKeyboard(result, lang, options),
    };
  }

  // Render Risk_Header (always present)
  const header = renderRiskHeader(result, lang);

  // Look up template for this risk level
  const template = TEMPLATES[result.level];

  // Render each section
  const renderedSections = template
    .map((sectionId) => renderSection(sectionId, result, lang))
    .filter((s) => s.length > 0);

  // Apply overflow protection and join with separators
  const text = applyOverflowProtection(header, renderedSections);

  return {
    text,
    keyboard: buildResultKeyboard(result, lang, options),
  };
}

/** Кнопки результата: Report / Check another, + Emergency при high_risk (R4.6, R20.3). */
function buildResultKeyboard(
  result: RunCheckResult,
  lang: Lang,
  options?: FormatCheckResultOptions,
): InlineKeyboard {
  const level = result.level;
  const row: InlineButton[] = [
    { text: bt("btn_report", lang), callback_data: CB.report },
    { text: bt("btn_check_another", lang), callback_data: CB.checkAnother },
  ];
  const keyboard: InlineKeyboard = [];
  if (neutralLinkKind(result)) {
    const labels = {
      ru: ["Просто посмотреть", "Меня попросили…"],
      uz: ["Faqat ko‘rish uchun", "Mendan so‘rashdi…"],
      en: ["Just to look", "They asked me to…"],
    }[lang];
    keyboard.push([
      { text: labels[0], callback_data: "link:watch" },
      { text: labels[1], callback_data: "link:asked" },
    ]);
  }
  if (shouldAskWhatTheyRequested(result)) {
    keyboard.push(...buildAskedContextKeyboardRows(lang));
  }
  keyboard.push(row, [
    { text: bt("btn_why", lang), callback_data: CB.why },
    { text: bt("btn_explain_simple", lang), callback_data: CB.explainSimple, style: "primary" },
  ]);
  if (level === "high_risk") {
    const compactForGuardian =
      options?.compactForGuardian ??
      Boolean(buildGuardianAngelSnapshot(result) && shouldAutoSendGuardianIntro(result));
    keyboard.push(
      compactForGuardian
        ? [{ text: bt("btn_emergency", lang), callback_data: CB.emergency, style: "danger" }]
        : [
            {
              text: bt("btn_notify_trusted", lang),
              callback_data: CB.notifyTrusted,
              style: "primary",
            },
            { text: bt("btn_emergency", lang), callback_data: CB.emergency, style: "danger" },
          ],
    );
  }
  return keyboard;
}

function shouldAskWhatTheyRequested(result: RunCheckResult): boolean {
  if (result.level !== "unknown") return false;
  const context = detectNeutralContext(result);
  return context === "phone" || context === "telegram_profile";
}

import { buildEmergencyText } from "@/lib/telegram/emergency";

/** Трилингвальный чек-лист экстренных шагов (R20). MarkdownV2-экранирован. */
export function formatEmergencyChecklist(lang: Lang): string {
  return escapeMarkdownV2(buildEmergencyText(lang));
}

export interface StructuredCardInput {
  title: string;
  /** Optional single focused blockquote (verbatim phrase, golden rule, or #1 urgent step). */
  quote?: {
    boldFirstLine?: string;
    lines?: string[];
  };
  /** Normal-size body sections with optional bold section headings. */
  sections?: Array<{
    heading?: string;
    lines: string[];
  }>;
  /** Optional closing privacy/hint line. */
  footer?: string;
}

/**
 * Unified calm MarkdownV2 card builder (works on all Telegram clients since Bot API 7.0).
 * Enforces a single focused blockquote per card, bold title/section headings, and
 * airy blank lines between blocks with zero ASCII dividers or shouting ALL CAPS.
 */
export function formatStructuredCard(input: StructuredCardInput): string {
  const parts: string[] = [`*${escapeMarkdownV2(input.title)}*`];

  if (input.quote) {
    const qLines: string[] = [];
    if (input.quote.boldFirstLine) {
      qLines.push(`>*${escapeMarkdownV2(input.quote.boldFirstLine)}*`);
    }
    for (const line of input.quote.lines ?? []) {
      qLines.push(`>${escapeMarkdownV2(line)}`);
    }
    if (qLines.length > 0) {
      parts.push(qLines.join("\n"));
    }
  }

  for (const section of input.sections ?? []) {
    const sLines: string[] = [];
    if (section.heading) {
      sLines.push(`*${escapeMarkdownV2(section.heading)}*`);
    }
    for (const line of section.lines) {
      sLines.push(escapeMarkdownV2(line));
    }
    if (sLines.length > 0) {
      parts.push(sLines.join("\n"));
    }
  }

  if (input.footer) {
    parts.push(escapeMarkdownV2(input.footer));
  }

  return parts.join("\n\n");
}

/** Render a redacted draft without interpreting user input as Telegram markup. */
export function formatReportReview(lang: Lang, redactedSummary: string, amount?: number): string {
  const chars = Array.from(redactedSummary);
  return formatStructuredCard({
    title: bt("report_review_title", lang),
    sections: [
      {
        heading: bt("report_review_description", lang),
        lines: [chars.length > 300 ? chars.slice(0, 299).join("") + "…" : redactedSummary],
      },
      {
        heading: bt("report_review_loss", lang),
        lines: [
          amount === undefined
            ? bt("report_amount_unspecified", lang)
            : `${new Intl.NumberFormat(lang).format(amount)} UZS`,
        ],
      },
    ],
    footer: bt("report_review_pending", lang),
  });
}

/** Текст команды /help (R3.1). MarkdownV2-экранирован. */
export function formatHelp(lang: Lang): string {
  const copy: Record<Lang, StructuredCardInput> = {
    ru: {
      title: "Как пользоваться ботом",
      quote: {
        boldFirstLine: "Чтобы проверить сообщение, просто отправьте его сюда.",
        lines: ["Команда не нужна — подойдёт текст, ссылка, номер, @username или скриншот."],
      },
      sections: [
        {
          heading: "Срочно",
          lines: [
            "/call — если подозрительно звонят прямо сейчас",
            "/panic или /emergency — если уже назвали код, установили APK или перевели деньги",
          ],
        },
        {
          heading: "Проверки и помощь",
          lines: [
            "/check — проверить одно сообщение",
            "/conversation — разобрать несколько сообщений из одной переписки",
            "/family — подключить близкого человека",
            "/report — сообщить о случае",
            "/appeal — попросить исправить запись",
          ],
        },
        {
          heading: "Практика и настройки",
          lines: [
            "/trainer — тренажёр звонков, /digest — схемы недели, /safety — правила",
            "/start или /menu — главное меню, /lang — сменить язык",
          ],
        },
      ],
    },
    uz: {
      title: "Botdan qanday foydalanish kerak",
      quote: {
        boldFirstLine: "Xabarni tekshirish uchun uni shunchaki shu yerga yuboring.",
        lines: ["Buyruq shart emas — matn, havola, raqam, @username yoki skrinshot mos keladi."],
      },
      sections: [
        {
          heading: "Shoshilinch",
          lines: [
            "/call — hozir shubhali qo‘ng‘iroq qilishayotgan bo‘lsa",
            "/panic yoki /emergency — kod aytgan, ilova o‘rnatgan yoki pul yuborgan bo‘lsangiz",
          ],
        },
        {
          heading: "Tekshirish va yordam",
          lines: [
            "/check — bitta xabarni tekshirish",
            "/conversation — bitta yozishmadan bir nechta xabarni tekshirish",
            "/family — yaqin kishini ulash",
            "/report — hodisa haqida xabar berish",
            "/appeal — xato yozuvni tuzatishni so‘rash",
          ],
        },
        {
          heading: "Mashq va sozlamalar",
          lines: [
            "/trainer — qo‘ng‘iroq treneri, /digest — haftalik sxemalar, /safety — qoidalar",
            "/start yoki /menu — asosiy menyu, /lang — tilni almashtirish",
          ],
        },
      ],
    },
    en: {
      title: "How to use the bot",
      quote: {
        boldFirstLine: "To check a message, just send it here.",
        lines: ["No command needed — text, link, number, @username, or screenshot all work."],
      },
      sections: [
        {
          heading: "Urgent",
          lines: [
            "/call — if someone is pressuring you on a call right now",
            "/panic or /emergency — if you already shared a code, installed an app, or sent money",
          ],
        },
        {
          heading: "Checks and help",
          lines: [
            "/check — check a single message",
            "/conversation — review several messages from one chat",
            "/family — connect a trusted helper",
            "/report — report a case",
            "/appeal — request a record correction",
          ],
        },
        {
          heading: "Practice and settings",
          lines: [
            "/trainer — call trainer, /digest — weekly scams, /safety — safety rules",
            "/start or /menu — main menu, /lang — change language",
          ],
        },
      ],
    },
  };
  return formatStructuredCard(copy[lang]);
}

/** Текст команды /safety (R3.2, R3.3). MarkdownV2-экранирован. */
export function formatSafety(lang: Lang): string {
  const copy: Record<Lang, StructuredCardInput> = {
    ru: {
      title: "Правила безопасности",
      quote: {
        boldFirstLine: "Сомневаетесь — положите трубку.",
        lines: ["Позвоните в банк сами по номеру с оборота карты или из приложения."],
      },
      sections: [
        {
          heading: "Никогда не делайте",
          lines: [
            "• Не сообщайте SMS-код, PIN, CVV или пароль.",
            "• Не устанавливайте APK по ссылкам из сообщений.",
            "• Не переводите деньги на «безопасный счёт».",
            "• Не сканируйте чужие QR-коды для входа.",
          ],
        },
        {
          heading: "Всегда безопасно",
          lines: [
            "• Завершить разговор, если вас торопят или пугают.",
            "• Проверить номер, ссылку или текст через этого бота.",
          ],
        },
      ],
      footer: "Я анализирую только то, что вы сами присылаете. Я не читаю ваши чаты.",
    },
    uz: {
      title: "Xavfsizlik qoidalari",
      quote: {
        boldFirstLine: "Shubhalansangiz — go‘shakni qo‘ying.",
        lines: [
          "Kartaning orqa tomonidagi yoki ilovadagi raqam orqali bankka o‘zingiz qo‘ng‘iroq qiling.",
        ],
      },
      sections: [
        {
          heading: "Hech qachon qilmang",
          lines: [
            "• SMS-kod, PIN, CVV yoki parolni aytmang.",
            "• Xabardagi havolalar orqali APK o‘rnatmang.",
            "• «Xavfsiz hisob»ga pul o‘tkazmang.",
            "• Kirish uchun begona QR-kodlarni skanerlamang.",
          ],
        },
        {
          heading: "Har doim xavfsiz",
          lines: [
            "• Shoshirishsa yoki qo‘rqitishsa, suhbatni tugating.",
            "• Raqam, havola yoki matnni shu bot orqali tekshiring.",
          ],
        },
      ],
      footer: "Men faqat o‘zingiz yuborgan ma’lumotni tahlil qilaman. Chatlaringizni o‘qimayman.",
    },
    en: {
      title: "Safety rules",
      quote: {
        boldFirstLine: "When in doubt — hang up.",
        lines: ["Call your bank yourself using the number on the back of your card or in the app."],
      },
      sections: [
        {
          heading: "Never do",
          lines: [
            "• Never share an SMS code, PIN, CVV, or password.",
            "• Never install APKs from message links.",
            "• Never transfer money to a “safe account”.",
            "• Never scan someone else’s QR codes to log in.",
          ],
        },
        {
          heading: "Always safe",
          lines: [
            "• End the call if anyone rushes or pressures you.",
            "• Check a number, link, or message with this bot.",
          ],
        },
      ],
      footer: "I only analyze what you send me. I don’t read your chats.",
    },
  };
  return formatStructuredCard(copy[lang]);
}

/** Экран «Что умеет бот» (из подменю «Ещё разделы»). */
export function formatWhatBotCanDo(lang: Lang): { text: string; keyboard: InlineKeyboard } {
  const copy: Record<Lang, StructuredCardInput> = {
    ru: {
      title: "Что умеет бот",
      quote: {
        boldFirstLine: "Я не читаю ваши чаты сам.",
        lines: [
          "Анализирую только то, что вы прислали, и не называю людей мошенниками без признаков.",
        ],
      },
      sections: [
        {
          heading: "Помогу проверить",
          lines: [
            "• подозрительные номера, имена в Telegram (с @) и ссылки;",
            "• текст SMS, переписки и скриншоты;",
            "• описание ситуации своими словами.",
          ],
        },
        {
          heading: "Помогу в срочной ситуации",
          lines: [
            "• подскажу фразу во время подозрительного звонка;",
            "• дам пошаговый план, если уже назвали код, перевели деньги или установили APK;",
            "• помогу одной кнопкой позвать близкого человека.",
          ],
        },
      ],
    },
    uz: {
      title: "Bot nimalar qila oladi",
      quote: {
        boldFirstLine: "Men chatlaringizni o‘zim o‘qimayman.",
        lines: [
          "Faqat siz yuborgan narsani tahlil qilaman va asossiz hech kimni firibgar demayman.",
        ],
      },
      sections: [
        {
          heading: "Tekshirishda yordam beraman",
          lines: [
            "• shubhali raqamlar, Telegram nomlari (@ bilan) va havolalar;",
            "• SMS matni, yozishmalar va skrinshotlar;",
            "• vaziyatni o‘z so‘zlaringiz bilan tushuntirish.",
          ],
        },
        {
          heading: "Shoshilinch holatda yordam beraman",
          lines: [
            "• shubhali qo‘ng‘iroq paytida aytish uchun tayyor jumla beraman;",
            "• kod aytgan, pul o‘tkazgan yoki APK o‘rnatgan bo‘lsangiz, qadam-baqadam reja beraman;",
            "• yaqin insoningizni bitta tugma bilan chaqirishga yordam beraman.",
          ],
        },
      ],
    },
    en: {
      title: "What the bot can do",
      quote: {
        boldFirstLine: "I never read your chats on my own.",
        lines: [
          "I only analyze what you send and never call anyone a scammer without concrete signals.",
        ],
      },
      sections: [
        {
          heading: "What I can check",
          lines: [
            "• suspicious numbers, Telegram handles (with @), and links;",
            "• SMS texts, chat messages, and screenshots;",
            "• a situation described in your own words.",
          ],
        },
        {
          heading: "Urgent help",
          lines: [
            "• a ready phrase during a suspicious phone call;",
            "• step-by-step actions if you shared a code, sent money, or installed an APK;",
            "• a one-tap alert for a trusted family member.",
          ],
        },
      ],
    },
  };
  return {
    text: formatStructuredCard(copy[lang]),
    keyboard: [
      [
        {
          text: bt("btn_quick_check", lang),
          callback_data: CB.checkAnother,
          style: "primary",
        },
      ],
      [{ text: bt("btn_menu_back", lang), callback_data: CB.mainMenu }],
    ],
  };
}

/** Static guide copy only. Leave user evidence and result templates to their own formatters. */
export function formatGuideText(raw: string): string {
  const [title, ...lines] = raw.split("\n");
  const body = lines
    .filter((line) => !/^[━─┈]{3,}$/u.test(line.trim()))
    .join("\n")
    .trim();
  return body
    ? `*${escapeMarkdownV2(title)}*\n\n${escapeMarkdownV2(body)}`
    : escapeMarkdownV2(title);
}

/**
 * Главный экран /start и /menu: одно действие на ряд.
 * - Ряд 1: «Проверить сообщение» (единственная синяя `primary`)
 * - Ряд 2: «Мне сейчас звонят» (обычная, на всю ширину, без капслока)
 * - Ряд 3: «Срочная помощь» (единственная красная `danger`, на всю ширину)
 * - Ряды 4 и 5: «Все разделы» и «Язык / Til»
 */
export function formatWelcome(lang: Lang): { text: string; keyboard: InlineKeyboard } {
  const [title, firstAction, ...notes] = bt("welcome", lang).split("\n\n");
  const keyboard: InlineKeyboard = [
    [
      {
        text: bt("btn_quick_check", lang),
        callback_data: CB.checkAnother,
        style: "primary",
      },
    ],
    [
      {
        text: bt("btn_live_call_now", lang),
        callback_data: CB.liveCall,
      },
    ],
    [
      {
        text: bt("btn_quick_panic", lang),
        callback_data: CB.emergency,
        style: "danger",
      },
    ],
    [{ text: bt("btn_more_sections", lang), callback_data: CB.moreMenu }],
    [{ text: bt("btn_quick_lang", lang), callback_data: CB.showLang }],
  ];
  return {
    text: formatStructuredCard({
      title,
      quote: { lines: [firstAction] },
      sections: notes.map((note) => ({ lines: note.split("\n") })),
    }),
    keyboard,
  };
}

/**
 * Подменю «Ещё разделы»: 7 второстепенных разделов, подсказка про inline
 * (`@scamguard_bot`) и кнопка возврата `← Назад` (`CB.mainMenu`).
 */
export function formatMoreMenu(
  lang: Lang,
  botUsername = "scamguard_bot",
): { text: string; keyboard: InlineKeyboard } {
  const keyboard: InlineKeyboard = [
    [
      { text: bt("btn_quick_conversation", lang), callback_data: CB.conversationStart },
      { text: bt("btn_quick_report", lang), callback_data: CB.report },
    ],
    [
      { text: bt("btn_quick_family", lang), callback_data: CB.familyMenu },
      { text: bt("btn_quick_trainer", lang), callback_data: CB.trainer },
    ],
    [
      { text: bt("btn_quick_digest", lang), callback_data: CB.digest },
      { text: bt("btn_quick_safety", lang), callback_data: CB.safety },
    ],
    [{ text: bt("btn_quick_how", lang), callback_data: CB.howItWorks }],
    [{ text: bt("btn_menu_back", lang), callback_data: CB.mainMenu }],
  ];
  return {
    text: formatGuideText(bt("more_menu", lang, { bot: botUsername })),
    keyboard,
  };
}

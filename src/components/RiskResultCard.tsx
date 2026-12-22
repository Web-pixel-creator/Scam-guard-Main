import { Check, SealCheck, Warning } from "@phosphor-icons/react";
import { useLang } from "@/lib/lang-context";
import { t } from "@/lib/i18n";
import { REASON_LABELS, type ReasonCode, type RiskLevel } from "@/lib/risk/rules";
import { resultSteps } from "@/lib/risk/result-steps";
import type { PhoneIntelligencePassport } from "@/lib/risk/phone-intelligence";
import type { PhoneReputationSummary } from "@/lib/risk/phone-reputation";
import {
  buildRiskPassportSummary,
  type RiskPassportSection,
  type RiskPassportSummary,
} from "@/lib/risk/risk-passport";
import type { BankSmsKind } from "@/lib/risk/reported-bank-sms";
import { Callout, Pill } from "@/components/viper/kit";

export type CheckResult = {
  reportedBankSms?: BankSmsKind | null; // UI-only hint from the submitted revision; no raw text.
  type: string;
  display: string;
  level: RiskLevel;
  score: number;
  reasons: ReasonCode[];
  explanation: string | null;
  knownReports: number;
  verifiedContact: {
    orgName: string;
    orgType: string;
    source: string;
    display: string;
    contactType: string;
    verificationLevel: "high" | "medium";
    description: string;
  } | null;
  phoneIntelligence?: PhoneIntelligencePassport | null;
  phoneReputation?: PhoneReputationSummary | null;
};

const TYPE_LABELS: Record<string, { ru: string; uz: string; en: string }> = {
  phone: { ru: "Телефон", uz: "Telefon", en: "Phone" },
  telegram: { ru: "Telegram", uz: "Telegram", en: "Telegram" },
  url: { ru: "Ссылка", uz: "Havola", en: "Link" },
  text: { ru: "Текст сообщения", uz: "Xabar matni", en: "Message text" },
  payment: { ru: "Платёж / перевод", uz: "To‘lov / o‘tkazma", en: "Payment / transfer" },
  apk: { ru: "Файл / APK", uz: "Fayl / APK", en: "File / APK" },
  unknown: { ru: "Запрос", uz: "So‘rov", en: "Input" },
};

const COPY = {
  ru: {
    type: "Тип",
    checked: "Проверяли",
    reports: "Жалобы",
    moreReasons: "Ещё признаки",
    moreSteps: "Что ещё сделать",
  },
  uz: {
    type: "Turi",
    checked: "Tekshirildi",
    reports: "Shikoyatlar",
    moreReasons: "Yana belgilar",
    moreSteps: "Yana nima qilish kerak",
  },
  en: {
    type: "Type",
    checked: "Checked",
    reports: "Reports",
    moreReasons: "More signs",
    moreSteps: "What else to do",
  },
} as const;

/** The short verdict above the breakdown already shows this many reasons. */
const SHOWN_REASONS = 2;

const PASSPORT_CONTEXT_REASON_CODES = new Set<ReasonCode>([
  "valid_uz_phone",
  "non_uz_phone",
  "unknown_sender",
  "new_telegram_account",
]);

/**
 * "Detailed breakdown" under the short verdict: only what the verdict does not
 * show yet (what was checked, context, further signs and steps).
 */
export function RiskResultCard({ result }: { result: CheckResult }) {
  const { lang } = useLang();
  const copy = COPY[lang];
  const typeLabel = TYPE_LABELS[result.type]?.[lang] ?? result.type;
  const passport = buildRiskPassportSummary(result, lang);
  const moreReasons = result.reasons
    .slice(SHOWN_REASONS)
    .filter((reason) => !passport || !PASSPORT_CONTEXT_REASON_CODES.has(reason));
  const moreSteps = resultSteps(result, lang).slice(1);

  return (
    <div className="vp-report">
      <dl className="vp-report-facts">
        <div>
          <dt>{copy.type}</dt>
          <dd>
            <b>{typeLabel}</b>
          </dd>
        </div>
        <div>
          <dt>{copy.checked}</dt>
          <dd>
            {result.type === "text" || result.type === "payment" ? (
              <blockquote className="vp-report-quote">
                <span>{result.display}</span>
              </blockquote>
            ) : (
              <span translate="no">{result.display}</span>
            )}
          </dd>
        </div>
        <div>
          <dt>{copy.reports}</dt>
          <dd>{Math.max(0, result.knownReports)}</dd>
        </div>
      </dl>

      {passport && <RiskPassportPanel passport={passport} />}

      {!passport && result.explanation && <p className="vp-report-text">{result.explanation}</p>}
      {!passport && !result.explanation && result.reasons.includes("hosted_app_platform") && (
        <p className="vp-report-text">
          {
            {
              ru: "Этот адрес размещён на публичной платформе для веб-приложений. Сам домен не является признаком мошенничества, но владелец конкретной страницы не подтверждён.\n\nНе вводите OTP, PIN, CVV, пароли или данные карты, если не уверены в источнике ссылки.",
              uz: "Bu manzil veb-ilovalar uchun ommaviy platformada joylashgan. Domen o‘zi firibgarlik belgisi emas, lekin aniq sahifa egasi tasdiqlanmagan.\n\nAgar havola manbasiga ishonchingiz komil bo‘lmasa, OTP, PIN, CVV, parol yoki karta ma’lumotlarini kiritmang.",
              en: "This address is hosted on a public web application platform. The domain itself is not a sign of fraud, but the owner of this specific page is not verified.\n\nDo not enter OTP, PIN, CVV, passwords or card details unless you are sure about the link source.",
            }[lang]
          }
        </p>
      )}

      {/* Verified official contact match (D-011) */}
      {result.verifiedContact && (
        <Callout
          tone="ok"
          icon={<SealCheck weight="fill" />}
          title={`${
            {
              ru: "Точное совпадение в официальном справочнике:",
              uz: "Rasmiy ma’lumotnomada aniq moslik:",
              en: "Exact match in the official directory:",
            }[lang]
          } ${result.verifiedContact.orgName}`}
        >
          <p>
            {{ ru: "Контакт", uz: "Kontakt", en: "Contact" }[lang]}:{" "}
            {result.verifiedContact.display}. {result.verifiedContact.description}.{" "}
            {{ ru: "Проверка", uz: "Tekshiruv", en: "Verification" }[lang]}:{" "}
            {
              {
                ru: result.verifiedContact.verificationLevel === "high" ? "высокая" : "средняя",
                uz: result.verifiedContact.verificationLevel === "high" ? "yuqori" : "o'rta",
                en: result.verifiedContact.verificationLevel,
              }[lang]
            }
            .
          </p>
          <p>
            {
              {
                ru: "Это не доказывает, что входящий звонок безопасен. Номер на экране могут подменить. Если просят код, карту, приложение или перевод — положите трубку и перезвоните сами.",
                uz: "Bu kiruvchi qo‘ng‘iroq xavfsizligini isbotlamaydi. Ekrandagi raqam soxtalashtirilishi mumkin. Kod, karta, ilova yoki pul so‘rashsa — go‘shakni qo‘ying va o‘zingiz qayta qo‘ng‘iroq qiling.",
                en: "This does not prove an incoming call is safe. Caller ID can be spoofed. If they ask for a code, card, app or transfer — hang up and call back yourself.",
              }[lang]
            }
          </p>
        </Callout>
      )}
      {!passport && !result.verifiedContact && result.phoneIntelligence?.officialLookalike && (
        <Callout
          tone="alert"
          icon={<Warning weight="fill" />}
          title={`${
            {
              ru: "Похож на официальный контакт, но не совпадает:",
              uz: "Rasmiy kontaktga o‘xshaydi, lekin aniq mos emas:",
              en: "Similar to an official contact, but not an exact match:",
            }[lang]
          } ${result.phoneIntelligence.officialLookalike.org[lang]} — ${result.phoneIntelligence.officialLookalike.display}`}
        >
          <p>
            {
              {
                ru: "Это не доказывает мошенничество. Не перезванивайте по входящему номеру: используйте приложение, карту, официальный сайт или проверенный контакт.",
                uz: "Bu firibgarlikni isbotlamaydi. Kiruvchi raqamga qayta qo‘ng‘iroq qilmang: ilova, karta, rasmiy sayt yoki tekshirilgan kontaktdan foydalaning.",
                en: "This does not prove fraud. Do not call back via the incoming number: use the app, card, official site, or verified contact.",
              }[lang]
            }
          </p>
        </Callout>
      )}

      {moreReasons.length > 0 && (
        <div className="vp-findings">
          <h4 className="vp-outcome-label">{copy.moreReasons}</h4>
          <ol start={SHOWN_REASONS + 1}>
            {moreReasons.map((reason, index) => (
              <li key={reason}>
                <span aria-hidden="true">{String(SHOWN_REASONS + index + 1).padStart(2, "0")}</span>
                {REASON_LABELS[reason]?.[lang] ?? reason}
              </li>
            ))}
          </ol>
        </div>
      )}

      {moreSteps.length > 0 && (
        <div className="vp-findings">
          <h4 className="vp-outcome-label">{copy.moreSteps}</h4>
          <ul>
            {moreSteps.map((step) => (
              <li key={step}>
                <Check weight="bold" aria-hidden="true" />
                {step}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Pill to="/report" tone="outline">
        {t("report_btn", lang)}
      </Pill>
    </div>
  );
}

function RiskPassportPanel({ passport }: { passport: RiskPassportSummary }) {
  return (
    <div className="vp-report-passport" aria-label={passport.title}>
      <div className="vp-card-top">
        <span>{passport.eyebrow}</span>
      </div>
      <h3>{passport.title}</h3>
      <div className="vp-report-passport-grid">
        {passport.sections.map((section, index) => (
          <RiskPassportSectionBlock section={section} key={`${section.id}-${index}`} />
        ))}
      </div>
    </div>
  );
}

function RiskPassportSectionBlock({ section }: { section: RiskPassportSection }) {
  return (
    <section className={`vp-report-passport-section is-${section.tone ?? "neutral"}`}>
      <h4>{section.title}</h4>
      <ul className="vp-list vp-list--dot">
        {section.lines.slice(0, 3).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}

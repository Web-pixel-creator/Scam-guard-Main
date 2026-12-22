import type { Lang } from "@/lib/i18n";
import type { BankSmsKind } from "@/lib/risk/reported-bank-sms";
import { ADVICE, type ReasonCode, type RiskLevel } from "@/lib/risk/rules";
import { filterAdvice } from "@/lib/telegram/advice-filter";

const SAFE_STEP: Record<Lang, string> = {
  ru: "Никогда не сообщайте OTP, PIN, CVV или пароли — даже если звонящий представляется банком.",
  uz: "Hech qachon OTP, PIN, CVV yoki parolni aytmang — hatto qo‘ng‘iroq qiluvchi o‘zini bank deb tanishtirsa ham.",
  en: "Never share OTP, PIN, CVV or passwords — even if the caller claims to be your bank.",
};

// The shared advice lines end with a period only sometimes.
const asSentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/**
 * Ordered steps for a web result: the short verdict shows the first one, the
 * breakdown the rest. The general advice for calm levels opens by repeating
 * the verdict ("no clear signs found"), which is not a step, so it is skipped.
 */
export function resultSteps(
  result: { level: RiskLevel; reasons: ReasonCode[]; reportedBankSms?: BankSmsKind | null },
  lang: Lang,
): string[] {
  const contextual = filterAdvice(result.level, result.reasons, lang, {
    reportedBankSms: result.reportedBankSms,
  });
  if (contextual.length > 0) return contextual.map(asSentence);
  const general = ADVICE[result.level][lang].map(asSentence);
  if (result.level === "safe") return [SAFE_STEP[lang], ...general.slice(2)];
  if (result.level === "unknown") return general.slice(1);
  return general.slice(0, 3);
}

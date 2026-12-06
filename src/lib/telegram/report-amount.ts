import type { Lang } from "@/lib/i18n";

/** The report API stores only whole UZS, up to ten billion. Never round or clamp evidence. */
const MAX_UZS = 10_000_000_000;
const NO_LOSS =
  /^(?:нет|нету|ущерба нет|без ущерба|yo'?q|zarar yo'?q|(?:зарар )?йўқ|no|none|no loss)[.!]?$/u;
const MULTIPLIER =
  /\s*(тыс(?:яч(?:а|и)?)?\.?|ming|минг|thousand|k|млн\.?|миллион(?:а|ов)?|mln\.?|million(?:s)?)$/u;
const MILLION = /^(?:млн|миллион|mln|million)/u;

/** null means ask again; zero means the user explicitly reported no loss. */
export function parseReportAmount(text: string, lang: Lang): number | null {
  if (text.length > 80) return null;
  let value = text
    .trim()
    .toLowerCase()
    .replace(/[‘’ʻʼ`]/gu, "'")
    .replace(/[\s\u202f]+/gu, " ");
  if (NO_LOSS.test(value)) return 0;
  value = value.replace(/\s*(?:uzs|сум(?:а|ов)?|сўм|so'?m)$/u, "").trim();
  const unit = value.match(MULTIPLIER);
  const scale = unit ? (MILLION.test(unit[1]) ? 1_000_000 : 1_000) : 1;
  if (unit) value = value.slice(0, unit.index).trimEnd();

  // Groups must have exactly three digits. A comma used for thousands in EN
  // must never swallow a decimal comma on another keyboard.
  if (lang === "en" && /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/u.test(value))
    value = value.replaceAll(",", "");
  else if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/u.test(value)) value = value.replaceAll(".", "");
  else if (/^\d{1,3}(?: \d{3})+(?:[.,]\d{1,2})?$/u.test(value)) value = value.replaceAll(" ", "");

  const parts = /^(\d{1,11})(?:[.,](\d{1,2}))?$/u.exec(value);
  if (!parts) return null;
  const whole = Number(parts[1]);
  if (whole > MAX_UZS / scale) return null;
  const fraction = parts[2] ?? "";
  const amount = whole * scale + (Number(fraction) * scale) / 10 ** fraction.length;
  return Number.isSafeInteger(amount) && amount <= MAX_UZS ? amount : null;
}

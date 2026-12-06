export const INCIDENT_ONLY_REDACTED_VALUE = "__ishonch_guard_incident_only__";
export const INCIDENT_ONLY_HASH_PREFIX = "incident-only:";

/** Operator UI and Telegram notice: an explicit zero is evidence, not a missing field. */
export function formatReportedLoss(value?: number | null, locale = "ru-RU"): string {
  if (value == null || !Number.isSafeInteger(value) || value < 0) return "не указан";
  return `${value.toLocaleString(locale)} UZS`;
}

export function isIncidentOnlyReportProjection(report: {
  entity_type?: string | null;
  redacted_value?: string | null;
}): boolean {
  return report.entity_type === "text" && report.redacted_value === INCIDENT_ONLY_REDACTED_VALUE;
}

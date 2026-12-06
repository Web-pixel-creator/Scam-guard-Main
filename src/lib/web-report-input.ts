import type { Lang } from "@/lib/i18n";
import { INCIDENT_ONLY_REDACTED_VALUE } from "@/lib/report-boundary";
import { parseReportAmount } from "@/lib/telegram/report-amount";

/** Pure form boundary; no Telegram client, server client or persistent draft. */
export function prepareWebReport(input: {
  value: string;
  description: string;
  amount: string;
  lang: Lang;
  scamType?: string;
  city?: string;
}) {
  const description = input.description.trim();
  if (description.length < 5 || description.length > 5000)
    return { ok: false, field: "description" } as const;
  const amountLostUzs = input.amount.trim()
    ? parseReportAmount(input.amount, input.lang)
    : undefined;
  if (amountLostUzs === null) return { ok: false, field: "amount" } as const;
  const value = input.value.trim();
  return {
    ok: true,
    data: {
      value: value || INCIDENT_ONLY_REDACTED_VALUE,
      incidentOnly: !value,
      description,
      amountLostUzs,
      lang: input.lang,
      scamType: input.scamType?.trim() || undefined,
      city: input.city?.trim() || undefined,
    },
  } as const;
}

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Lang } from "@/lib/i18n";

const mockLang = vi.hoisted(() => ({ value: "en" as Lang }));

vi.mock("@/lib/lang-context", () => ({
  useLang: () => ({ lang: mockLang.value, setLang: () => {} }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, className }: { children: ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

import { RiskResultCard, type CheckResult } from "@/components/RiskResultCard";
import { resultSteps } from "@/lib/risk/result-steps";
import { REASON_LABELS } from "@/lib/risk/rules";

const BASE_RESULT: CheckResult = {
  type: "payment",
  display: "Bank security: suspicious transfer detected. Tell us the SMS code to cancel.",
  level: "high_risk",
  score: 75,
  reasons: ["asks_for_sms_code", "impersonates_bank"],
  explanation: null,
  knownReports: 0,
  verifiedContact: null,
};

describe("RiskResultCard", () => {
  it.each([
    ["ru", "payment", "Платёж / перевод"],
    ["uz", "payment", "To‘lov / o‘tkazma"],
    ["en", "payment", "Payment / transfer"],
    ["ru", "apk", "Файл / APK"],
    ["uz", "apk", "Fayl / APK"],
    ["en", "apk", "File / APK"],
  ] as const)("renders localized type label for %s %s", (lang, type, expectedLabel) => {
    mockLang.value = lang;
    const html = renderToStaticMarkup(<RiskResultCard result={{ ...BASE_RESULT, type }} />);
    expect(html).toContain(`<b>${expectedLabel}</b>`);
    expect(html).not.toContain(`<b>${type}</b>`);
  });

  it("wraps text and payment quotes in an inner span so 4-line clamp does not clip into padding", () => {
    mockLang.value = "ru";
    const textHtml = renderToStaticMarkup(
      <RiskResultCard result={{ ...BASE_RESULT, type: "text" }} />,
    );
    const paymentHtml = renderToStaticMarkup(
      <RiskResultCard result={{ ...BASE_RESULT, type: "payment" }} />,
    );

    expect(textHtml).toMatch(
      /<blockquote class="vp-report-quote"><span>[\s\S]*?<\/span><\/blockquote>/,
    );
    expect(paymentHtml).toMatch(
      /<blockquote class="vp-report-quote"><span>[\s\S]*?<\/span><\/blockquote>/,
    );
  });

  it.each(["ru", "uz", "en"] as const)("adds only what the short verdict omits (%s)", (lang) => {
    mockLang.value = lang;
    const reasons = ["asks_for_sms_code", "impersonates_bank", "uses_urgency"] as const;
    const result: CheckResult = { ...BASE_RESULT, reasons: [...reasons] };
    const html = renderToStaticMarkup(<RiskResultCard result={result} />);
    const [firstStep, ...otherSteps] = resultSteps(result, lang);

    expect(html).not.toContain(REASON_LABELS.asks_for_sms_code[lang]);
    expect(html).not.toContain(REASON_LABELS.impersonates_bank[lang]);
    expect(html).toContain(REASON_LABELS.uses_urgency[lang]);
    expect(html).not.toContain(firstStep);
    expect(otherSteps.length).toBeGreaterThan(0);
    for (const step of otherSteps) expect(html).toContain(step.replaceAll("'", "&#x27;"));
    expect(html).not.toContain('href="/emergency"');
  });
});

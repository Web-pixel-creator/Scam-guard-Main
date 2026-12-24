import { describe, expect, it } from "vitest";
import { resultSteps } from "@/lib/risk/result-steps";
import { ADVICE } from "@/lib/risk/rules";
import { filterAdvice } from "@/lib/telegram/advice-filter";

const LANGS = ["ru", "uz", "en"] as const;

describe("resultSteps", () => {
  it.each(LANGS)("never offers the calm verdict itself as a step (%s)", (lang) => {
    for (const level of ["safe", "unknown"] as const) {
      const steps = resultSteps({ level, reasons: [] }, lang);
      expect(steps.length).toBeGreaterThan(1);
      expect(steps).not.toContain(ADVICE[level][lang][0]);
    }
  });

  it.each(LANGS)("keeps the advice filter's order for risky results (%s)", (lang) => {
    const reasons = ["threatens_legal_action", "impersonates_official"] as const;
    const steps = resultSteps({ level: "high_risk", reasons: [...reasons] }, lang);
    const advice = filterAdvice("high_risk", [...reasons], lang);
    expect(steps).toHaveLength(advice.length);
    steps.forEach((step, index) => {
      expect(step.startsWith(advice[index])).toBe(true);
      expect(step).toMatch(/[.!?…]$/);
    });
  });

  it("falls back to the general advice when no reason maps to a step", () => {
    expect(resultSteps({ level: "suspicious", reasons: [] }, "ru")).toEqual(
      ADVICE.suspicious.ru.slice(0, 3),
    );
  });
});

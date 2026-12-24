import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Lang } from "@/lib/i18n";

const mockLang = vi.hoisted(() => ({ value: "ru" as Lang }));

vi.mock("@/lib/lang-context", () => ({
  useLang: () => ({ lang: mockLang.value, setLang: () => {} }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, className }: { children: ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
  useRouter: () => ({}),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-start")>();
  return {
    ...actual,
    useServerFn: (fn: unknown) => fn,
  };
});

import { CheckInput } from "@/components/CheckInput";
import type { CheckResult } from "@/components/RiskResultCard";

function makeResult(overrides: Partial<CheckResult>): CheckResult {
  return {
    type: "text",
    display: "Ввели код на сайте голосования и не могу войти в Telegram",
    level: "unknown",
    score: 0,
    reasons: [],
    explanation: null,
    knownReports: 0,
    verifiedContact: null,
    ...overrides,
  };
}

describe("CheckInput unknown verdict safety", () => {
  it.each([
    [
      "ru",
      "По этому тексту нельзя сказать точно, безопасно ли это",
      "Явных опасных признаков не найдено",
      "Уже отправили код или деньги? Срочные шаги",
    ],
    [
      "uz",
      "Bu matn bo‘yicha xavfsiz yoki xavfli ekanini aniq aytib bo‘lmaydi",
      "Aniq xavf belgilari topilmadi",
      "Kod yoki pul yuborib qo‘ydingizmi? Shoshilinch qadamlar",
    ],
    [
      "en",
      "This text alone is not enough to confirm whether it is safe",
      "No clear danger signals found",
      "Already sent a code or money? Urgent steps",
    ],
  ] as const)(
    "never reassures on unknown verdicts and exposes the urgent-steps link (%s)",
    (lang, honestCopy, reassuringCopy, urgentLabel) => {
      mockLang.value = lang;
      const html = renderToStaticMarkup(
        <CheckInput
          initial={{
            value: "test",
            result: makeResult({ level: "unknown", reasons: [] }),
            checkedFromShot: false,
            metaResponse: null,
          }}
        />,
      );

      expect(html).toContain(honestCopy);
      expect(html).not.toContain(reassuringCopy);
      expect(html).toContain('href="/emergency"');
      expect(html).toContain(urgentLabel);
    },
  );

  it.each(["ru", "uz", "en"] as const)(
    "keeps safe verdicts calm without showing the urgent-steps pill (%s)",
    (lang) => {
      mockLang.value = lang;
      const html = renderToStaticMarkup(
        <CheckInput
          initial={{
            value: "hello",
            result: makeResult({ level: "safe", reasons: [] }),
            checkedFromShot: false,
            metaResponse: null,
          }}
        />,
      );

      expect(html).not.toContain('href="/emergency"');
    },
  );
});

import { describe, expect, it } from "vitest";
import type { RunCheckResult } from "@/lib/risk/check-core";
import { buildLastCheckSnapshot, neutralLinkClarification } from "./check-followup";
import { formatCheckResult } from "./format";
import { isJustShared, neutralLinkKind, withVideoAddress } from "./neutral-link-dialogue";

const now = new Date("2026-12-04T06:00:00Z");
const base: RunCheckResult = {
  type: "url",
  display: "youtube.com/…",
  level: "unknown",
  score: 0,
  reasons: [],
  knownReports: 0,
  explanation: null,
  verifiedContact: null,
  brandEvidence: [],
};

const result = withVideoAddress(base, "youtube.com/watch?v=abc123");

describe("neutral link dialogue boundaries", () => {
  it.each(["ru", "uz", "en"] as const)(
    "provides context choices for a short YouTube link (%s)",
    (lang) => {
      const short = withVideoAddress(
        { ...base, display: "youtu.be/…" },
        "https://youtu.be/demo123?t=2",
      );
      expect(neutralLinkKind(short)).toBe("youtube_url");
      expect(
        formatCheckResult(short, lang)
          .keyboard.flat()
          .map((b) => b.callback_data),
      ).toEqual(expect.arrayContaining(["link:watch", "link:asked"]));
    },
  );
  it.each([
    "youtube.com/redirect?q=example.org",
    "youtube.com/@channel",
    "youtube.com/watch",
    "youtube.com.evil.example/watch?v=abc123",
    "https://youtube.com@other.example/watch?v=abc123",
    "youtube.com:8888/watch?v=abc123",
  ])("does not call %s a video", (address) => {
    expect(neutralLinkKind(withVideoAddress(base, address))).toBe("neutral_url");
  });
  it("uses only the known host, never a lookalike or an arbitrary path, in the video copy", () => {
    for (const display of [
      "youtube.com.evil.example/…",
      "notyoutube.com/…",
      "example.org/…",
      "youtu.be/…",
    ]) {
      expect(neutralLinkKind({ ...result, display })).toBe("neutral_url");
      expect(formatCheckResult({ ...result, display }, "ru").text).not.toContain("Само видео");
    }
    const snapshot = buildLastCheckSnapshot(result, now);
    expect(snapshot.context).toBe("youtube_url");
    expect(JSON.stringify(snapshot)).not.toMatch(/youtube\.com|abc123/u);
  });
  it.each([
    { level: "high_risk" as const },
    { level: "suspicious" as const },
    { reasons: ["external_phishing_url"] as RunCheckResult["reasons"] },
    { reasons: ["asks_for_sms_code"] as RunCheckResult["reasons"] },
    { knownReports: 1 },
    { type: "apk" as const },
    { explanation: "separate evidence" },
  ])("never replaces risk or evidence with the neutral video card: %o", (delta) => {
    expect(neutralLinkKind({ ...result, ...delta })).toBeNull();
    expect(formatCheckResult({ ...result, ...delta }, "ru").text).not.toContain(
      "Само видео я не проверял",
    );
  });
  it.each([
    "Просто прислал посмотреть",
    "Да, просто посмотреть",
    "Нет, ничего не просил",
    "Просто видео, ничего не просил.",
    "Ничего не просила.",
    "Shunchaki video, hech nima so‘ramadi.",
    "Фақат кўриш учун.",
    "Just a video, he didn't ask for anything.",
  ])("understands only a complete benign answer: %s", (text) => {
    expect(isJustShared(text)).toBe(true);
  });
  it.each([
    "Просто видео, но в конце нужно перевести деньги",
    "Ничего не просил?",
    "Просто видео. Я уже назвала код",
    "Просто видео https://example.org",
    "Just a video, but I sent the code",
    "Shunchaki video, lekin pul so‘radi",
  ])("does not treat a question, a different link or new risk as a benign answer: %s", (text) => {
    expect(isJustShared(text)).toBe(false);
  });
  it("does not close an unrelated, expired or superseded check", () => {
    const lastCheck = buildLastCheckSnapshot(result, now);
    const answer = (data: Parameters<typeof neutralLinkClarification>[1], at = now) =>
      neutralLinkClarification("Просто прислал посмотреть", data, "ru", at);
    expect(answer({ lastCheck })).toContain("не вижу признаков обмана");
    expect(answer(undefined)).toBeNull();
    expect(answer({ lastCheck: { ...lastCheck, context: "generic" } })).toBeNull();
    expect(answer({ lastCheck }, new Date(now.getTime() + 21 * 60_000))).toBeNull();
    expect(answer({ lastCheck, lastPanicAt: now.toISOString() })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { resultScrollOffset } from "./check-result-scroll";

describe("new checker verdict", () => {
  it("leaves the card in place when the top gutter and first advice already fit", () => {
    expect(resultScrollOffset(100, 595, 70, 600)).toBe(0);
    expect(resultScrollOffset(82, 600, 70, 600)).toBe(0);
  });

  it("reveals the whole card heading and first advice, including when only the advice was clipped", () => {
    for (const [cardTop, advice] of [
      [680, 920],
      [355, 607],
      [185, 700],
    ]) {
      const offset = resultScrollOffset(cardTop, advice, 70, 600);
      expect(offset).toBeGreaterThan(0);
      expect(cardTop - offset).toBeGreaterThanOrEqual(82);
      expect(advice - offset).toBeLessThanOrEqual(600);
      expect(resultScrollOffset(cardTop - offset, advice - offset, 70, 600)).toBe(0);
    }
  });

  it("leaves a gutter when the card top is covered or touches the header", () => {
    for (const top of [20, 85, 90, 96.5]) {
      const offset = resultScrollOffset(top, 320, 85, 620);
      expect(offset).toBeLessThan(0);
      expect(top - offset).toBeGreaterThanOrEqual(97);
    }
  });

  it("prioritizes the top of an oversized card, not the bottom of the advice", () => {
    expect(resultScrollOffset(700, 1400, 80, 600)).toBe(608);
    expect(resultScrollOffset(92, 792, 80, 600)).toBe(0);
  });

  it("keeps the card top on screen even when the keyboard leaves less than the gutter", () => {
    expect(resultScrollOffset(250, 350, 200, 207)).toBe(50);
  });

  it("does not move an obscured viewport", () => {
    expect(resultScrollOffset(720, 1080, 320, 320)).toBe(0);
  });
});

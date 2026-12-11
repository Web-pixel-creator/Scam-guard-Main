import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckResult } from "@/components/RiskResultCard";
import {
  CHECK_MEMORY_TTL_MS,
  isHistoryReturn,
  noteHistoryAction,
  recallCheck,
  rememberCheck,
  resetCheckMemoryForTests,
  type CheckMemory,
} from "./check-memory";

const verdict: CheckResult = {
  type: "text",
  display: "Пример текста",
  level: "high_risk",
  score: 85,
  reasons: ["asks_for_sms_code"],
  explanation: null,
  knownReports: 0,
  verifiedContact: null,
};

const memory = (patch: Partial<CheckMemory> = {}): CheckMemory => ({
  value: "Пример: назовите код из SMS",
  result: verdict,
  metaResponse: null,
  checkedFromShot: false,
  detailsOpen: false,
  ...patch,
});

describe("hero checker tab memory", () => {
  beforeEach(() => {
    resetCheckMemoryForTests();
    vi.stubGlobal("window", {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps nothing during a server render", () => {
    vi.unstubAllGlobals();
    rememberCheck("/", "ru", memory(), 1_000);
    vi.stubGlobal("window", {});
    noteHistoryAction("BACK");
    expect(recallCheck("/", "ru", 2_000)).toBeNull();
  });

  it("returns the same text and verdict after Back from a page opened from the result", () => {
    rememberCheck("/", "ru", memory({ detailsOpen: true }), 1_000);
    noteHistoryAction("PUSH"); // "Urgent steps" opens /emergency
    noteHistoryAction("BACK");
    expect(recallCheck("/", "ru", 2_000)).toEqual(memory({ detailsOpen: true }));
  });

  it("treats Forward and history jumps as returns too", () => {
    for (const action of ["FORWARD", "GO"]) {
      rememberCheck("/", "ru", memory(), 1_000);
      noteHistoryAction(action);
      expect(isHistoryReturn()).toBe(true);
      expect(recallCheck("/", "ru", 2_000)?.value).toBe(memory().value);
    }
  });

  it("starts empty on a first load, a link click or a replace", () => {
    rememberCheck("/", "ru", memory(), 1_000);
    expect(recallCheck("/", "ru", 2_000)).toBeNull(); // nothing navigated yet
    for (const action of ["PUSH", "REPLACE"]) {
      noteHistoryAction(action);
      expect(isHistoryReturn()).toBe(false);
      expect(recallCheck("/", "ru", 2_000)).toBeNull();
    }
  });

  it("keeps each checker page separate", () => {
    rememberCheck("/", "ru", memory({ value: "главная" }), 1_000);
    rememberCheck("/check", "ru", memory({ value: "страница проверки" }), 1_000);
    noteHistoryAction("BACK");
    expect(recallCheck("/", "ru", 2_000)?.value).toBe("главная");
    expect(recallCheck("/check", "ru", 2_000)?.value).toBe("страница проверки");
  });

  it("does not restore in another language and forgets that entry", () => {
    rememberCheck("/", "ru", memory(), 1_000);
    noteHistoryAction("BACK");
    expect(recallCheck("/", "uz", 2_000)).toBeNull();
    expect(recallCheck("/", "ru", 2_000)).toBeNull();
  });

  it("forgets after the time limit and ignores a clock that moved backwards", () => {
    rememberCheck("/", "ru", memory(), 1_000);
    noteHistoryAction("BACK");
    expect(recallCheck("/", "ru", 1_000 + CHECK_MEMORY_TTL_MS)).toBeNull();
    rememberCheck("/", "ru", memory(), 5_000);
    expect(recallCheck("/", "ru", 4_000)).toBeNull();
    expect(recallCheck("/", "ru", 6_000)).toBeNull();
  });

  it("drops the entry when the form is cleared", () => {
    rememberCheck("/", "ru", memory(), 1_000);
    rememberCheck("/", "ru", memory({ value: "", result: null }), 1_500);
    noteHistoryAction("BACK");
    expect(recallCheck("/", "ru", 2_000)).toBeNull();
  });

  it("keeps a typed draft and a meta answer without a verdict", () => {
    rememberCheck("/", "ru", memory({ result: null }), 1_000);
    rememberCheck("/check", "en", memory({ value: "", result: null, metaResponse: "Hi" }), 1_000);
    noteHistoryAction("BACK");
    expect(recallCheck("/", "ru", 2_000)).toMatchObject({ value: memory().value, result: null });
    expect(recallCheck("/check", "en", 2_000)).toMatchObject({ metaResponse: "Hi" });
  });

  it("never writes the check to browser storage, cookies or the address", () => {
    const storageApi =
      /sessionStorage|localStorage|indexedDB|document\.cookie|history\.(push|replace)State|caches\./;
    for (const file of [
      "src/lib/check-memory.ts",
      "src/components/CheckInput.tsx",
      "src/components/home/blocks.tsx",
    ]) {
      const code = readFileSync(resolve(process.cwd(), file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(storageApi);
    }
  });

  it("holds only a handful of pages", () => {
    for (let index = 0; index < 6; index++) {
      rememberCheck(`/page-${index}`, "ru", memory(), 1_000 + index);
    }
    noteHistoryAction("BACK");
    expect(recallCheck("/page-0", "ru", 2_000)).toBeNull();
    expect(recallCheck("/page-1", "ru", 2_000)).toBeNull();
    expect(recallCheck("/page-5", "ru", 2_000)).not.toBeNull();
  });
});

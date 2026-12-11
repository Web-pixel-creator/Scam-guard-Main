import type { CheckResult } from "@/components/RiskResultCard";
import type { Lang } from "@/lib/i18n";

/**
 * Tab memory for the hero checker (`/` and `/check`). A visitor who opens a page
 * from a verdict — typically "Already sent a code or money? Urgent steps" — and
 * presses Back gets the same text and verdict again instead of an empty form.
 *
 * Privacy: kept only in this tab's JavaScript memory. Nothing is written to
 * sessionStorage, localStorage, cookies or the URL, and nothing is sent anywhere.
 * A reload, a closed tab or the time limit forgets it.
 *
 * Only a history return (Back, Forward or a jump) restores a check. A fresh
 * visit — a link to the page, a reload, a new tab — always starts empty, so a
 * later visitor on a shared device never lands on someone else's text.
 */
export type CheckMemory = {
  value: string;
  result: CheckResult | null;
  metaResponse: string | null;
  checkedFromShot: boolean;
  detailsOpen: boolean;
};

type StoredCheck = CheckMemory & { lang: Lang; savedAt: number };

export const CHECK_MEMORY_TTL_MS = 30 * 60_000;
const MAX_PAGES = 4;
const RETURN_ACTIONS = new Set(["BACK", "FORWARD", "GO"]);

const pages = new Map<string, StoredCheck>();
let lastHistoryAction: string | null = null;

/** Fed by the router's history subscription (browser only). */
export function noteHistoryAction(type: string): void {
  lastHistoryAction = type;
}

/** True when the latest navigation in this tab moved through history. */
export function isHistoryReturn(): boolean {
  return lastHistoryAction !== null && RETURN_ACTIONS.has(lastHistoryAction);
}

function isEmpty(memory: CheckMemory): boolean {
  return !memory.value && !memory.result && !memory.metaResponse;
}

export function rememberCheck(
  page: string,
  lang: Lang,
  memory: CheckMemory,
  now = Date.now(),
): void {
  // A server render is shared by every visitor: never keep anyone's text there.
  if (typeof window === "undefined") return;
  pages.delete(page);
  if (isEmpty(memory)) return;
  pages.set(page, { ...memory, lang, savedAt: now });
  while (pages.size > MAX_PAGES) {
    const oldest = pages.keys().next().value;
    if (oldest === undefined) break;
    pages.delete(oldest);
  }
}

/** The page's last check, only on a history return in the same language. */
export function recallCheck(page: string, lang: Lang, now = Date.now()): CheckMemory | null {
  if (!isHistoryReturn()) return null;
  const stored = pages.get(page);
  if (!stored) return null;
  if (stored.lang !== lang || stored.savedAt > now || now - stored.savedAt >= CHECK_MEMORY_TTL_MS) {
    pages.delete(page);
    return null;
  }
  return {
    value: stored.value,
    result: stored.result,
    metaResponse: stored.metaResponse,
    checkedFromShot: stored.checkedFromShot,
    detailsOpen: stored.detailsOpen,
  };
}

/** Test helper: start every case from an empty tab. */
export function resetCheckMemoryForTests(): void {
  pages.clear();
  lastHistoryAction = null;
}

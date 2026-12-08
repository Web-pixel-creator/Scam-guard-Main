import { mixedIncidents, changedSpeakers } from "@/lib/risk/first-advice-regression.fixtures";

// End-to-end integration tests for the Telegram webhook (Ishonch Guard bot) —
// task 9.3. The unit under test is the public `handleTelegramWebhook(request)`
// from `webhook.server.ts`, exercised through the REAL chain:
//
//     webhook.server → router (dispatchUpdate / decideRoute / schema)
//                     → handlers (commands / check / image / misc, via the real
//                       aggregator `installTelegramHandlers`)
//                     → format (formatCheckResult, real MarkdownV2)
//                     → check-core `runCheck` (real, rules-first scoring)
//
// Only the EXTERNAL boundaries are mocked, so the dispatch + routing + handler +
// formatting + scoring logic all run for real:
//
//   • `@/lib/telegram/api.server`            — Bot API I/O. We intercept
//        `sendMessage` (capture chatId / text / keyboard), no-op
//        `sendChatAction` / `answerCallbackQuery`, and stub `getFile` /
//        `downloadFileAsDataUrl`. `escapeMarkdownV2` is kept REAL (importActual)
//        so the formatter produces genuine MarkdownV2.
//   • `@/integrations/supabase/client.server` — `supabaseAdmin`. A chainable
//        in-memory fake records every `from()` / `insert` / `upsert` so we can
//        assert WHAT is persisted (and prove the screenshot is NOT).
//   • `@/lib/risk/check-core`                 — partial mock: `runCheck` is kept
//        REAL (real scoring) while `analyzeImageCore` is replaced with a stub
//        that returns controllable structured evidence for the photo case.
//   • global `fetch`                          — AI gateway. Stubbed so
//        `runCheck`'s `aiExplain` never hits the network.
//   • `@/lib/report.functions`                — `submitReport` stub (never hit on
//        the check/image path; mocked only to keep the import graph hermetic).
//
// Cases (task 9.3 / Requirements 5.3, 12.2, 12.4, 12.5):
//   1. Wrong/absent token → 401 AND no handler ran (no outgoing sendMessage).
//   2. Valid token + text update → 200 AND exactly one sendMessage at the
//      correct risk level (real router → handlers → format chain).
//   3. A throw inside a handler → still 200 (Telegram must not retry).
//   4. Photo update → getFile + downloadFileAsDataUrl (in memory) → OCR
//      (ocrExtractCore) → runCheck; the image is NEVER persisted (no storage /
//      no DB row holds the raw file).
import process from "node:process";
import QRCode from "qrcode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TestMediaProviderKind = "image" | "voice" | "report_image";

interface TestMediaProviderConsentRow {
  telegramUserId: number;
  chatId: number;
  chatType: "private" | "group" | "supergroup" | "channel";
  mediaKind: TestMediaProviderKind;
  reportFlowId: string | null;
  promptMessageId: number;
  requestedAt: number;
  grantedAt: number | null;
  terminalAt: number | null;
  terminalReason: "consumed" | "revoked" | null;
  expiresAt: number;
  lastUpdateId: number;
}

interface TestMediaProviderConsentTransition {
  name: string;
  key: string;
  applied: boolean;
  updateId: number;
}

// ---------------------------------------------------------------------------
// Hoisted capture/control state — referenced inside the (hoisted) vi.mock
// factories below. Reset in beforeEach.
// ---------------------------------------------------------------------------
const h = vi.hoisted(() => ({
  // Bot API capture
  sendCalls: [] as { chatId: number; text: string; keyboard?: unknown; messageId: number }[],
  editCalls: [] as { chatId: number; messageId: number; text: string; keyboard?: unknown }[],
  pinCalls: [] as { chatId: number; messageId: number; disableNotification?: boolean }[],
  unpinCalls: [] as { chatId: number; messageId: number }[],
  familyRow: null as unknown,
  familyDeliveryProbe: null as null | {
    trusted: number;
    delivered: boolean;
    reserved: boolean;
    retry: "cooldown" | "duplicate";
  },
  editResult: { ok: true } as
    | { ok: true; notModified?: true }
    | {
        ok: false;
        certainty: "definitive" | "ambiguous";
        cannotEdit?: true;
        errorCode?: number;
        retryAfterSec?: number;
      },
  chatActionCalls: [] as number[],
  answerCalls: [] as string[],
  inlineAnswerCalls: [] as Array<{ inlineQueryId: string; results: unknown[] }>,
  getFileCalls: [] as string[],
  downloadCalls: [] as string[],
  sendShouldThrow: false,
  sendNeverResolves: false,
  sendWithoutMessageId: false,
  sendFailure: null as null | {
    ok: false;
    certainty: "definitive" | "ambiguous";
    retryable: boolean;
    errorCode?: number;
    retryAfterSec?: number;
  },
  nextMessageId: 1_000,
  timeline: [] as string[],

  // Image analysis core stub
  ocrCalls: [] as {
    dataUrl: string;
    lang: string;
    key: string;
    options: { maxAttempts?: number; allowFallback?: boolean } | undefined;
  }[],
  voiceTranscribeCalls: [] as {
    dataUrl: string;
    lang: string;
    key: string;
    options: { maxAttempts?: number; allowFallback?: boolean } | undefined;
  }[],
  ocrText: null as string | null,
  imageEvidence: null as unknown,
  voiceTranscript: "caller asks for SMS code",

  // Stub data URL returned by the (mocked) downloader — contains a sentinel we
  // assert NEVER lands in any persisted payload.
  dataUrl: "data:image/jpeg;base64,U0NSRUVOU0hPVF9CWVRFUw==", // "SCREENSHOT_BYTES"

  // Supabase capture
  fromCalls: [] as string[],
  inserts: [] as { table: string; payload: unknown }[],
  upserts: [] as { table: string; payload: unknown }[],
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
  mediaConsentRows: new Map<string, TestMediaProviderConsentRow>(),
  mediaConsentTransitions: [] as TestMediaProviderConsentTransition[],
  sessionRpcResult: {
    data: [{ applied: true, current_update_id: 0 }] as unknown,
    error: null as unknown,
  },
  sessionRpcResults: [] as Array<{ data: unknown; error: unknown }>,
  entityRow: null as unknown, // entities lookup result (null = no confirmed entity)
  sessionRow: null as unknown, // telegram_sessions row (null = default ru session)
  sessionSelectError: null as unknown,
}));

// ── Bot API: keep escapeMarkdownV2 real, replace all network helpers. ────────
vi.mock("@/lib/telegram/api.server", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/telegram/api.server")>();
  return {
    ...actual,
    sendMessage: vi.fn(async (opts: { chatId: number; text: string; keyboard?: unknown }) => {
      const messageId = h.nextMessageId++;
      h.timeline.push("send");
      h.sendCalls.push({ ...opts, messageId });
      if (h.familyDeliveryProbe?.trusted === opts.chatId && !h.familyDeliveryProbe.delivered)
        return { ok: false, certainty: "definitive" };
      if (h.sendShouldThrow) throw new Error("sendMessage boom (simulated handler error)");
      if (h.sendNeverResolves) return new Promise(() => {});
      if (h.sendWithoutMessageId) return { ok: true };
      return h.sendFailure ?? { ok: true, messageId };
    }),
    editMessageText: vi.fn(
      async (opts: { chatId: number; messageId: number; text: string; keyboard?: unknown }) => {
        h.timeline.push("edit");
        h.editCalls.push(opts);
        return h.editResult;
      },
    ),
    pinChatMessage: vi.fn(
      async (opts: { chatId: number; messageId: number; disableNotification?: boolean }) => {
        h.pinCalls.push(opts);
        return { ok: true };
      },
    ),
    unpinChatMessage: vi.fn(async (opts: { chatId: number; messageId: number }) => {
      h.unpinCalls.push(opts);
      return { ok: true };
    }),
    sendChatAction: vi.fn(async (chatId: number) => {
      h.chatActionCalls.push(chatId);
    }),
    answerCallbackQuery: vi.fn(async (id: string) => {
      h.answerCalls.push(id);
    }),
    answerInlineQuery: vi.fn(async (opts: { inlineQueryId: string; results: unknown[] }) => {
      h.inlineAnswerCalls.push(opts);
      return { ok: true };
    }),
    getFile: vi.fn(async (fileId: string) => {
      h.getFileCalls.push(fileId);
      return { filePath: "photos/file_42.jpg", fileSize: 2048 };
    }),
    downloadFileAsDataUrl: vi.fn(async (filePath: string) => {
      h.downloadCalls.push(filePath);
      return h.dataUrl;
    }),
  };
});

// ── Supabase service-role client: chainable in-memory fake. ──────────────────
vi.mock("@/integrations/supabase/client.server", () => {
  function builder(table: string) {
    const b = {
      select: () => b,
      eq: () => b,
      maybeSingle: async () => {
        if (table === "entities") return { data: h.entityRow, error: null };
        if (table === "telegram_family_shield") return { data: h.familyRow, error: null };
        if (table === "telegram_sessions") {
          return { data: h.sessionRow, error: h.sessionSelectError };
        }
        return { data: null, error: null };
      },
      insert: async (payload: unknown) => {
        h.inserts.push({ table, payload });
        return { error: null };
      },
      upsert: async (payload: unknown) => {
        h.upserts.push({ table, payload });
        return { error: null };
      },
      update: () => b,
    };
    return b;
  }
  return {
    supabaseAdmin: {
      from: (table: string) => {
        h.fromCalls.push(table);
        return builder(table);
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        h.rpcs.push({ name, args });
        const probe = h.familyDeliveryProbe;
        if (probe && name === "claim_telegram_family_notification") {
          if (probe.reserved) return { data: [{ decision: probe.retry }], error: null };
          probe.reserved = true;
          return {
            data: [
              {
                decision: "claimed",
                claim_id: "qa-claim",
                family_id: "qa-family",
                trusted_chat_id: probe.trusted,
              },
            ],
            error: null,
          };
        }
        if (probe && name === "complete_telegram_family_notification")
          return { data: true, error: null };
        const consentResult = (key: string, updateId: number, applied: boolean) => {
          h.mediaConsentTransitions.push({ name, key, updateId, applied });
          return { data: [{ lease_valid: true, applied }], error: null };
        };
        if (name === "register_telegram_media_provider_consent") {
          const userId = Number(args.p_telegram_user_id);
          const chatId = Number(args.p_chat_id);
          const updateId = Number(args.p_update_id);
          const key = `${userId}:${chatId}`;
          const now = Date.now();
          const existing = h.mediaConsentRows.get(key);
          const applied =
            existing === undefined ||
            updateId >= existing.lastUpdateId ||
            existing.expiresAt <= now;
          if (applied) {
            h.mediaConsentRows.set(key, {
              telegramUserId: userId,
              chatId,
              chatType: args.p_chat_type as TestMediaProviderConsentRow["chatType"],
              mediaKind: args.p_media_kind as TestMediaProviderKind,
              reportFlowId:
                typeof args.p_report_flow_id === "string" ? args.p_report_flow_id : null,
              promptMessageId: Number(args.p_prompt_message_id),
              requestedAt: now,
              grantedAt: null,
              terminalAt: null,
              terminalReason: null,
              expiresAt: now + 10 * 60 * 1_000,
              lastUpdateId: updateId,
            });
          }
          return consentResult(key, updateId, applied);
        }
        if (name === "grant_telegram_media_provider_consent") {
          const userId = Number(args.p_telegram_user_id);
          const chatId = Number(args.p_chat_id);
          const updateId = Number(args.p_update_id);
          const key = `${userId}:${chatId}`;
          const now = Date.now();
          const row = h.mediaConsentRows.get(key);
          const applied = Boolean(
            row &&
            row.chatType === args.p_chat_type &&
            row.mediaKind === args.p_media_kind &&
            row.reportFlowId === (args.p_report_flow_id ?? null) &&
            row.promptMessageId === Number(args.p_prompt_message_id) &&
            row.requestedAt <= now &&
            row.expiresAt >= now &&
            row.terminalAt === null &&
            ((row.grantedAt === null && updateId >= row.lastUpdateId) ||
              (row.grantedAt !== null && updateId === row.lastUpdateId)),
          );
          if (row && applied) {
            row.grantedAt = now;
            row.lastUpdateId = updateId;
          }
          return consentResult(key, updateId, applied);
        }
        if (name === "revoke_telegram_media_provider_consent") {
          const userId = Number(args.p_telegram_user_id);
          const chatId = Number(args.p_chat_id);
          const updateId = Number(args.p_update_id);
          const key = `${userId}:${chatId}`;
          const now = Date.now();
          const row = h.mediaConsentRows.get(key);
          const applied = Boolean(
            row &&
            row.chatType === args.p_chat_type &&
            row.promptMessageId === Number(args.p_prompt_message_id) &&
            row.requestedAt <= now &&
            row.expiresAt >= now &&
            ((row.terminalAt === null && updateId >= row.lastUpdateId) ||
              (row.terminalReason === "revoked" && updateId === row.lastUpdateId)),
          );
          if (row && applied) {
            row.terminalAt = now;
            row.terminalReason = "revoked";
            row.lastUpdateId = updateId;
          }
          return consentResult(key, updateId, applied);
        }
        if (name === "claim_telegram_media_provider_consent") {
          const userId = Number(args.p_telegram_user_id);
          const chatId = Number(args.p_chat_id);
          const updateId = Number(args.p_update_id);
          const key = `${userId}:${chatId}`;
          const now = Date.now();
          const row = h.mediaConsentRows.get(key);
          const applied = Boolean(
            row &&
            row.chatType === args.p_chat_type &&
            row.mediaKind === args.p_media_kind &&
            row.reportFlowId === (args.p_report_flow_id ?? null) &&
            row.requestedAt <= now &&
            row.expiresAt >= now &&
            row.grantedAt !== null &&
            row.grantedAt <= now &&
            row.terminalAt === null &&
            updateId > row.lastUpdateId,
          );
          if (row && applied) {
            row.terminalAt = now;
            row.terminalReason = "consumed";
            row.lastUpdateId = updateId;
          }
          return consentResult(key, updateId, applied);
        }
        if (name === "begin_telegram_update") {
          return {
            data: [
              {
                decision: "acquired",
                processing_fence: 1,
                retry_after_sec: 0,
                lease_expires_at: "2099-01-01T00:00:00.000Z",
                attempt_count: 1,
              },
            ],
            error: null,
          };
        }
        if (name === "complete_telegram_update" || name === "mark_telegram_update_failure") {
          return { data: true, error: null };
        }
        if (name === "telegram_update_lease_current") {
          return { data: true, error: null };
        }
        if (name === "load_telegram_session_fenced") {
          return h.sessionSelectError
            ? { data: null, error: h.sessionSelectError }
            : { data: { lease_valid: true, session: h.sessionRow }, error: null };
        }
        if (name === "save_telegram_session_sequenced" || name === "save_telegram_session_fenced") {
          const patch = args.p_patch as Record<string, unknown>;
          h.timeline.push("scenario_data" in patch ? "session:context" : "session:claim");
          const configured = h.sessionRpcResults.shift() ?? h.sessionRpcResult;
          const addDefaultLeaseValidity = (row: unknown): unknown => {
            if (!row || typeof row !== "object" || "lease_valid" in row) return row;
            return { ...(row as Record<string, unknown>), lease_valid: true };
          };
          const result =
            name === "save_telegram_session_fenced" && !configured.error
              ? {
                  ...configured,
                  data: Array.isArray(configured.data)
                    ? configured.data.map(addDefaultLeaseValidity)
                    : addDefaultLeaseValidity(configured.data),
                }
              : configured;
          const resultRow = Array.isArray(result.data) ? result.data[0] : result.data;
          if (
            !result.error &&
            resultRow &&
            typeof resultRow === "object" &&
            resultRow.applied === true
          ) {
            h.upserts.push({
              table: "telegram_sessions",
              payload: {
                telegram_user_id: args.p_telegram_user_id,
                ...patch,
                last_update_id: args.p_update_id,
              },
            });
          }
          return result;
        }
        return { data: null, error: null };
      },
    },
  };
});

// ── check-core: keep runCheck real, stub analyzeImageCore (photo path). ──────
vi.mock("@/lib/risk/check-core", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/risk/check-core")>();
  return {
    ...actual,
    analyzeImageCore: vi.fn(
      async (
        dataUrl: string,
        lang: string,
        key: string,
        options?: { maxAttempts?: number; allowFallback?: boolean },
      ) => {
        h.ocrCalls.push({ dataUrl, lang, key, options });
        if (h.imageEvidence) return h.imageEvidence;
        if (h.ocrText === null) return null;
        return {
          text: h.ocrText,
          visualCategory: "unknown",
          confidence: "medium",
          qr: { present: /qr/i.test(h.ocrText), visibleUrl: null, purpose: "unknown" },
          riskHints: [],
          summary: null,
        };
      },
    ),
    transcribeVoiceCore: vi.fn(
      async (
        dataUrl: string,
        lang: string,
        key: string,
        options?: { maxAttempts?: number; allowFallback?: boolean },
      ) => {
        h.voiceTranscribeCalls.push({ dataUrl, lang, key, options });
        return { text: h.voiceTranscript };
      },
    ),
  };
});

// ── Report pipeline: never reached on the check/image path; stub to keep the
//    handler aggregator's import graph hermetic (no real createServerFn run). ──
vi.mock("@/lib/report.functions", () => {
  const target = (value: string, incidentOnly = false) => ({
    type: incidentOnly
      ? "text"
      : value.startsWith("@") || value.includes("t.me")
        ? "telegram"
        : value.startsWith("http")
          ? "url"
          : value.replace(/\D/g, "").length >= 7
            ? "phone"
            : "text",
    hash: `hash:${value.length}`,
    display: incidentOnly ? "__ishonch_guard_incident_only__" : "[redacted]",
    incidentOnly,
  });

  return {
    submitReport: vi.fn(async () => ({ ok: true })),
    prepareReportIdentifier: (value: string) => Promise.resolve(target(value)),
    prepareIncidentOnlyReportTarget: (description: string) =>
      Promise.resolve(target(description, true)),
    submitPreparedReportCore: vi.fn(async () => ({ ok: true })),
    reportRateLimitKeyForTelegram: (userId: number) => `report:tg:${userId}`,
  };
});

// Import AFTER the mocks are registered. The handler aggregator installs the
// REAL handlers into the REAL router via its module-load side effect, and
// webhook.server re-installs them (idempotent) before dispatching.
import {
  __resetTelegramWebhookDedupeForTests,
  executeAndCompleteTelegramUpdate,
  handleTelegramWebhook,
} from "./webhook.server";
import type { TelegramUpdate } from "./router";
import type { TelegramUpdateLease } from "./update-lifecycle.server";
import { __resetTelegramUserUpdateQueuesForTests } from "./update-serialization.server";
import { CB, RISK_EMOJI } from "./format";
import { buildGuardianVoiceOutText, type VoiceOutGuardianSnapshot } from "./voice-out.server";
import { imageTriageCallback } from "./image-fallback";
import {
  REPORT_CALLBACK_BINDING_TTL_MS,
  REPORT_NO_VALUE_CALLBACK,
  REPORT_RETRY_CALLBACK,
} from "./report-flow";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const WEBHOOK_URL = "https://app.example/api/telegram/webhook";
const SECRET_HEADER = "X-Telegram-Bot-Api-Secret-Token";
const SECRET = "test-webhook-secret";
const TOKEN = "test-bot-token";
const REPORT_CALLBACK_TEST_NOW = new Date("2026-08-13T08:00:00.000Z");

const ORIG_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
const ORIG_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
let syntheticUpdateId = 10_000;

function nextSyntheticUpdateId(): number {
  return syntheticUpdateId++;
}

function useReportCallbackTestClock(): void {
  vi.useFakeTimers();
  vi.setSystemTime(REPORT_CALLBACK_TEST_NOW);
}

/** Build a synthetic webhook Request. `header === null` → header absent. */
function webhookRequest(update: unknown, header: string | null = SECRET): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (header !== null) headers.set(SECRET_HEADER, header);
  return new Request(WEBHOOK_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(update),
  });
}

/**
 * Exercise the real router/handlers under the ordered single-leader polling
 * frontier required by raw-provider consent. This deliberately bypasses the
 * HTTP webhook transport; webhook-mode fail-closed behaviour has its own test.
 */
async function dispatchPollingRequest(request: Request): Promise<Response> {
  const update = (await request.json()) as TelegramUpdate;
  const lease: TelegramUpdateLease = {
    updateId: update.update_id,
    leaseToken: "11111111-1111-4111-8111-111111111111",
    processingFence: update.update_id + 1,
    leaseExpiresAt: "2099-01-01T00:00:00.000Z",
    leaderToken: "22222222-2222-4222-8222-222222222222",
    leaderFence: 7,
  };
  const completed = await executeAndCompleteTelegramUpdate(update, lease);
  return new Response(completed ? "ok" : "retry", { status: completed ? 200 : 503 });
}

/** A minimal valid text message update. */
function textUpdate(opts: {
  userId: number;
  chatId: number;
  text: string;
  message?: Record<string, unknown>;
}): unknown {
  return {
    update_id: nextSyntheticUpdateId(),
    message: {
      message_id: 1,
      from: { id: opts.userId, language_code: "ru" },
      chat: { id: opts.chatId },
      text: opts.text,
      ...opts.message,
    },
  };
}

/** A minimal valid inline-mode update. It intentionally has no chat id. */
function inlineQueryUpdate(opts: { userId: number; query: string; id?: string; lang?: string }) {
  return {
    update_id: nextSyntheticUpdateId(),
    inline_query: {
      id: opts.id ?? `inline-${opts.userId}`,
      from: { id: opts.userId, language_code: opts.lang ?? "ru" },
      query: opts.query,
      offset: "",
    },
  };
}

function grantTestMediaProviderConsent(
  userId: number,
  chatId: number,
  kind: TestMediaProviderKind,
): void {
  const now = Date.now();
  h.mediaConsentRows.set(`${userId}:${chatId}`, {
    telegramUserId: userId,
    chatId,
    chatType: "private",
    mediaKind: kind,
    reportFlowId: null,
    promptMessageId: 1,
    requestedAt: now,
    grantedAt: now,
    terminalAt: null,
    terminalReason: null,
    expiresAt: now + 10 * 60 * 1_000,
    lastUpdateId: 0,
  });
}

/** A photo message update (two sizes — the router picks the largest). */
function photoUpdate(opts: {
  userId: number;
  chatId: number;
  messageId?: number;
  caption?: string;
  captionEntities?: unknown[];
  mediaGroupId?: string;
  replyMarkup?: unknown;
  providerConsent?: TestMediaProviderKind | false;
}): unknown {
  if (opts.providerConsent !== false) {
    grantTestMediaProviderConsent(opts.userId, opts.chatId, opts.providerConsent ?? "image");
  }
  return {
    update_id: nextSyntheticUpdateId(),
    message: {
      message_id: opts.messageId ?? 1,
      from: { id: opts.userId, language_code: "ru" },
      chat: { id: opts.chatId },
      caption: opts.caption,
      caption_entities: opts.captionEntities,
      media_group_id: opts.mediaGroupId,
      reply_markup: opts.replyMarkup,
      photo: [
        { file_id: "thumb", file_size: 100 },
        { file_id: "full", file_size: 5000 },
      ],
    },
  };
}

/** A video update: text evidence wins; otherwise only thumbnail may be analyzed. */
function videoUpdate(opts: {
  userId: number;
  chatId: number;
  caption?: string;
  captionEntities?: unknown[];
  thumbnail?: { file_id: string; file_size?: number };
  providerConsent?: TestMediaProviderKind | false;
}): unknown {
  if (opts.providerConsent !== false) {
    grantTestMediaProviderConsent(opts.userId, opts.chatId, opts.providerConsent ?? "image");
  }
  return {
    update_id: nextSyntheticUpdateId(),
    message: {
      message_id: 1,
      from: { id: opts.userId, language_code: "ru" },
      chat: { id: opts.chatId },
      caption: opts.caption,
      caption_entities: opts.captionEntities,
      video: {
        file_id: "video_1",
        file_size: 1024,
        duration: 2,
        thumbnail: opts.thumbnail,
      },
    },
  };
}

/** A voice message update. */
function voiceUpdate(opts: {
  userId: number;
  chatId: number;
  fileId?: string;
  fileUniqueId?: string;
  duration?: number;
  fileSize?: number;
  providerConsent?: TestMediaProviderKind | false;
}): unknown {
  if (opts.providerConsent !== false) {
    grantTestMediaProviderConsent(opts.userId, opts.chatId, opts.providerConsent ?? "voice");
  }
  return {
    update_id: nextSyntheticUpdateId(),
    message: {
      message_id: 1,
      from: { id: opts.userId, language_code: "ru" },
      chat: { id: opts.chatId },
      voice: {
        file_id: opts.fileId ?? "voice_1",
        file_unique_id: opts.fileUniqueId ?? `voice_unique_${opts.userId}`,
        file_size: opts.fileSize ?? 1024,
        duration: opts.duration ?? 8,
        mime_type: "audio/ogg",
      },
    },
  };
}

/** A callback query update from an inline keyboard button. */
function callbackUpdate(opts: {
  userId: number;
  chatId: number;
  data: string;
  id?: string;
  messageId?: number;
}): unknown {
  return {
    update_id: nextSyntheticUpdateId(),
    callback_query: {
      id: opts.id ?? `cb-${opts.userId}`,
      from: { id: opts.userId },
      message: { chat: { id: opts.chatId }, message_id: opts.messageId ?? 1 },
      data: opts.data,
    },
  };
}

/** Flatten an inline keyboard to its callback_data values. */
function callbackData(keyboard: unknown): string[] {
  if (!Array.isArray(keyboard)) return [];
  return (keyboard as { callback_data?: string }[][])
    .flat()
    .map((b) => b.callback_data)
    .filter((d): d is string => typeof d === "string");
}

function expectHighRiskResultWithGuardian(chatId: number) {
  expect(h.sendCalls).toHaveLength(2);
  const [result, guardian] = h.sendCalls;
  expect(result.chatId).toBe(chatId);
  expect(guardian.chatId).toBe(chatId);
  expect(result.text).toContain(RISK_EMOJI.high_risk);
  expect(guardian.text).toMatch(/>Сейчас: \S/u);
  expect(guardian.text).toContain("Сделал шаг");
  expect(callbackData(guardian.keyboard)).toContain("guardian:next");
  expect(callbackData(guardian.keyboard)).toContain("guardian:done");
  return result;
}

describe("an unrelated old card must not interrupt the amount step", () => {
  it.each([
    ["ru", "Я установил APK и перевёл деньги", "перевод"],
    ["uz", "APKni o‘rnatdim, lekin pulni yubordim", "O‘tkazmani"],
    ["uz", "АПКни ўрнатдим, лекин пулни юбордим", "O‘tkazmani"],
    ["en", "I installed the APK and I sent money", "transfer"],
  ] as const)(
    "keeps the suspect device out of banking instructions: %s / %s",
    async (lang, text, expected) => {
      const userId = 82144;
      h.sessionRow = {
        telegram_user_id: userId,
        lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {},
        updated_at: new Date().toISOString(),
      };
      await handleTelegramWebhook(webhookRequest(textUpdate({ userId, chatId: userId, text })));
      loadLatestSessionUpsert(userId);
      expect(h.sessionRow).toMatchObject({
        scenario_data: { lastPanicId: 2, bankActions: expect.arrayContaining([2, 3]) },
      });
      expect(h.sendCalls[0].text).toContain(expected);
      expect(callbackData(h.sendCalls[0].keyboard)).not.toContain("panic:3");
    },
  );
  it.each([
    ["Я открыл APK", "Приложение установилось"],
    ["Скачал APK, но не устанавливал", "загрузок"],
    ["APK faylini ochdim", "Ilova o‘rnatildimi"],
    ["I opened the APK", "Did the app install"],
    ["Я положил трубку, ничего не сказал", "звонок"],
  ])("distinguishes a stage before suggesting the next step: %s", async (text, fragment) => {
    await handleTelegramWebhook(webhookRequest(textUpdate({ userId: 82006, chatId: 82006, text })));
    expect(h.sendCalls[0]?.text).toContain(fragment);
    expect(h.sendCalls[0]?.text).not.toContain("Требуется осторожность");
  });
  it("keeps both financial actions, including after an old negative answer", async () => {
    const userId = 82003,
      chatId = userId;
    await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId, chatId, text: "Я перевёл деньги и назвал код из SMS" })),
    );
    loadLatestSessionUpsert(userId);
    expect(h.sessionRow).toMatchObject({
      scenario_data: { lastPanicId: 3, bankActions: expect.arrayContaining([1, 3]) },
    });
    expect(callbackData(h.sendCalls[0].keyboard)).toContain("panic:1");
    h.upserts.length = 0;
    h.sendCalls.length = 0;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId, data: "bank:nothing" })),
    );
    expect(h.upserts).toHaveLength(0);
    expect(h.sendCalls.at(-1)?.text).toContain("бан");
    expect(callbackData(h.sendCalls.at(-1)?.keyboard)).toContain("panic:1");
  });
  it.each(["ru", "uz", "en"] as const)(
    "does not erase a private report from a group's call card (%s)",
    async (lang) => {
      const userId = 82004;
      h.sessionRow = {
        telegram_user_id: userId,
        lang,
        scenario: "report_amount",
        scenario_step: 4,
        scenario_data: {
          description: "private-marker",
          chatScope: { chatId: userId, chatType: "private" },
        },
        updated_at: new Date().toISOString(),
      };
      await handleTelegramWebhook(
        webhookRequest({
          update_id: nextSyntheticUpdateId(),
          callback_query: {
            id: "group-old",
            from: { id: userId },
            data: "panicctx:6:contacts",
            message: { message_id: 77, chat: { id: -8188, type: "group" } },
          },
        }),
      );
      expect(h.upserts.filter((x) => x.table === "telegram_sessions")).toHaveLength(0);
      expect(h.sendCalls).toHaveLength(1);
      expect(h.sendCalls[0].text).not.toContain("private-marker");
    },
  );
  for (const lang of ["ru", "uz", "en"]) {
    it.each([
      "conversation_cancel",
      "conversation_analyze",
      "livecall:hangup",
      "panicctx:2:script",
      "voiceout:panic:1",
      "/help",
      "/typo",
    ])("%s preserves a " + lang + " report", async (data) => {
      const userId = 82002,
        chatId = userId;
      h.sessionRow = {
        telegram_user_id: userId,
        lang,
        scenario: "report_amount",
        scenario_step: 4,
        scenario_data: {
          noValue: true,
          description: "Synthetic incident",
          chatScope: { chatId, chatType: "private" },
        },
        updated_at: new Date().toISOString(),
      };
      const request = data.startsWith("/")
        ? textUpdate({ userId, chatId, text: data })
        : callbackUpdate({ userId, chatId, data });
      await handleTelegramWebhook(webhookRequest(request));
      expect(h.upserts.filter((x) => x.table === "telegram_sessions")).toHaveLength(0);
      await handleTelegramWebhook(
        webhookRequest(textUpdate({ userId, chatId, text: "12 500,00" })),
      );
      expect(h.upserts).toContainEqual(
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            scenario: "report_review",
            scenario_data: expect.objectContaining({ amountLostUzs: 12500 }),
          }),
        }),
      );
    });
  }
});

describe("December dialogue continuity", () => {
  it.each([
    ["uz", "APKni o‘rnatdim", "Pulni yubormadim"],
    ["uz", "АПКни ўрнатдим", "Пулни юбормадим"],
    ["en", "I installed the APK", "I did not send money"],
  ])(
    "remembers installation before a separate negative transfer answer (%s / %s)",
    async (lang, install, deny) => {
      h.sessionRow = {
        telegram_user_id: uid,
        lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {},
        updated_at: new Date().toISOString(),
      };
      await step(install);
      const reply = await step(deny);
      expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 2 } });
      expect(callbackData(reply.keyboard)).toContain("panicctx:2:contacts");
    },
  );
  const uid = 89112;
  async function step(text: string, mid?: number, group = false) {
    const start = h.upserts.length,
      n = h.sendCalls.length,
      edits = h.editCalls.length;
    const update =
      mid !== undefined
        ? callbackUpdate({ userId: uid, chatId: uid, data: text, messageId: mid })
        : textUpdate({
            userId: uid,
            chatId: uid,
            text,
            ...(group
              ? {
                  message: {
                    chat: { id: -8383, type: "group" },
                    reply_to_message: {
                      message_id: 11,
                      from: { id: 99, is_bot: true, username: "scamguard_bot" },
                    },
                  },
                }
              : {}),
          });
    await handleTelegramWebhook(webhookRequest(update));
    for (const row of h.upserts.slice(start).filter((x) => x.table === "telegram_sessions"))
      h.sessionRow = {
        ...(h.sessionRow as object | null),
        ...(row.payload as object),
        telegram_user_id: uid,
        updated_at: new Date().toISOString(),
      };
    return (h.sendCalls.slice(n).at(-1) ?? h.editCalls.slice(edits).at(-1))!;
  }
  it.each([
    ["ru", "В объявлении было «что мне делать дальше?»"],
    ["ru", "Что мне делать дальше? Маме пришло сообщение про выигрыш"],
    ["en", "The leaflet asks: “What should I do next?”"],
    ["uz", "E’londa «Keyin nima qilay?» deb yozilgan"],
    ["uz", "Эълонда «Кейин нима қилай?» деб ёзилган"],
  ] as const)("BOT-07 helper boundary: check the new content (%s: %s)", async (lang, story) => {
    seedLang(lang);
    await step("panic:3", 123);
    const reply = await step(story);
    // None of these narratives contains a completed transfer or a request for
    // generic instructions. The user must receive a new check with actions.
    expect(callbackData(reply.keyboard)).toContain("check_another");
    expect(callbackData(reply.keyboard)).not.toContain("panicctx:3:script");
    expect(reply.text).not.toMatch(
      /Безопасный шаг прямо сейчас|Official callback|Safe step right now/i,
    );
  });

  it.each(["channel", "hidden_user"] as const)(
    "BOT-07 helper boundary: forwarded %s questions aren't requests by the user",
    async (type) => {
      seedLang("ru");
      await step("panic:3", 123);
      const start = h.sendCalls.length;
      const forward_origin =
        type === "channel"
          ? { type, date: 1, chat: { id: -10011, type, title: "QA" }, message_id: 55 }
          : { type, date: 1, sender_user_name: "QA" };
      await handleTelegramWebhook(
        webhookRequest(
          textUpdate({
            userId: uid,
            chatId: uid,
            text: "Что мне делать дальше?",
            message: { forward_origin },
          }),
        ),
      );
      const [answer] = h.sendCalls.slice(start);
      expect(callbackData(answer!.keyboard)).toContain("report");
      expect(callbackData(answer!.keyboard)).not.toContain("panicctx:3:script");
    },
  );
  it("BOT-07 helper boundary: a hidden sender's transfer is not the user's admission", async () => {
    seedLang("ru");
    await step("Я назвал код из SMS от банка");
    const n = h.sendCalls.length;
    const writes = h.upserts.length;
    await handleTelegramWebhook(
      webhookRequest(
        textUpdate({
          userId: uid,
          chatId: uid,
          text: "Я уже перевёл деньги",
          message: { forward_origin: { type: "hidden_user", sender_user_name: "QA", date: 1 } },
        }),
      ),
    );
    const replies = h.sendCalls.slice(n);
    expect(replies.length).toBeGreaterThan(0);
    expect(replies.map((r) => r.text).join(" ")).not.toMatch(
      /Позвоните в банк — попросите заморозить перевод|Скажите банку и про перевод/iu,
    );
    for (const entry of h.upserts.slice(writes).filter((u) => u.table === "telegram_sessions")) {
      const data = (
        entry.payload as { scenario_data?: { lastPanicId?: number; bankActions?: number[] } }
      ).scenario_data;
      expect(data?.lastPanicId).not.toBe(3);
      expect(data?.bankActions ?? []).not.toContain(3);
    }
  });
  const jobOffers = [
    ["ru", "Мне обещают 1000$ за один день работы, но не говорят, что надо делать."],
    ["uz", "Bir kunlik ish uchun 1000 dollar va’da qilishyapti, lekin nima qilishimni aytishmadi."],
    ["uz", "Бир кунлик иш учун 1000 доллар ваъда қилишяпти, лекин нима қилишимни айтишмади."],
    ["en", "They offered me $1000 for one day of work but won't tell me what the job is."],
  ] as const;
  function seedLang(lang: "ru" | "uz" | "en") {
    h.sessionRow = {
      telegram_user_id: uid,
      lang,
      scenario: "none",
      scenario_step: 0,
      scenario_data: {},
      updated_at: new Date().toISOString(),
    };
  }
  for (const [lang, offer] of jobOffers) {
    it.each(["only", "fee", "paid"] as const)(
      "BOT-07: vacancy after transfer → %s (" + offer.slice(0, 10) + ")",
      async (answer) => {
        seedLang(lang);
        await step("panic:3", 10);
        const card = await step(offer);
        const keys = callbackData(card.keyboard);
        expect(keys).toEqual(expect.arrayContaining(["job:only", "job:fee", "job:paid"]));
        expect(keys).not.toContain("panicctx:3:contacts");
        expect(card.text).toMatch(
          { ru: /плат|деньги/iu, uz: /pul|to[‘'’ʻ]l/iu, en: /pay|money|fee/iu }[lang],
        );
        const reply = await step("job:" + answer, card.messageId);
        expect(callbackData(reply.keyboard).includes("panicctx:3:contacts")).toBe(
          answer === "paid",
        );
        expect(callbackData(reply.keyboard)).not.toContain("job:paid");
      },
    );
  }
  it("BOT-07: an old vacancy button cannot turn the next check into a completed transfer", async () => {
    seedLang("ru");
    const offer = await step(jobOffers[0][1]);
    expect(callbackData(offer.keyboard)).toContain("job:paid");
    await step(CB.checkAnother, offer.messageId);
    const reply = await step("job:paid", offer.messageId);
    expect(callbackData(reply.keyboard)).not.toContain("panicctx:3:contacts");
    expect(h.sessionRow).not.toMatchObject({ scenario_data: { lastPanicId: 3 } });
  });
  it.each([
    ["ru", 0, "Нет, только предложили", "Просят заплатить", "Я уже заплатил"],
    ["uz", 1, "Faqat ish taklif qilishdi", "Pul so‘rashyapti", "Pulni yubordim"],
    ["uz", 2, "Фақат иш таклиф қилишди", "Пул сўрашяпти", "Пулни юбордим"],
    ["en", 3, "Just a job offer", "They want me to pay", "I already paid"],
  ] as const)(
    "BOT-07: typed replies do not reuse the earlier code, %s/%d",
    async (lang, index, only, fee, paid) => {
      seedLang(lang);
      for (const answer of [only, fee, paid]) {
        await step("panic:1", 11);
        const q = await step(jobOffers[index][1]);
        expect(callbackData(q.keyboard)).toContain("job:only");
        const res = await step(answer);
        const keys = callbackData(res.keyboard);
        expect(keys.includes("panicctx:3:contacts")).toBe(answer === paid);
        expect(keys).not.toContain("panic:1");
        expect(keys).not.toContain("job:paid");
      }
    },
  );
  it("BOT-07: a directly disclosed transfer in a job offer does not need another question", async () => {
    seedLang("ru");
    const reply = await step("Мне предложили работу. Я уже перевёл деньги за обучение.");
    expect(callbackData(reply.keyboard)).toContain("panicctx:3:contacts");
    expect(callbackData(reply.keyboard)).not.toContain("job:paid");
  });
  it("BOT-07: a current urgent case cannot be replaced by a stale job button", async () => {
    seedLang("ru");
    const q = await step(jobOffers[0][1]);
    await step("Я назвал код из SMS от банка");
    const stale = await step("job:paid", q.messageId);
    expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 1 } });
    expect(stale.text).toContain("прошлому вопросу");
    expect(callbackData(stale.keyboard)).toContain("check_another");
  });
  for (const [lang, offer] of jobOffers) {
    it(
      "BOT-07: user can change a mis-tapped vacancy answer in place (" + offer.slice(0, 12) + ")",
      async () => {
        seedLang(lang);
        const q = await step(offer);
        const first = await step("job:only", q.messageId);
        expect(first.messageId).toBe(q.messageId);
        expect(callbackData(first.keyboard)).toEqual(["job:back", "check_another"]);

        const reopened = await step("job:back", q.messageId);
        expect(reopened.messageId).toBe(q.messageId);
        expect(callbackData(reopened.keyboard)).toEqual(["job:only", "job:fee", "job:paid"]);

        const fee = await step("job:fee", q.messageId);
        expect(fee.messageId).toBe(q.messageId);
        expect(callbackData(fee.keyboard)).toEqual(["job:back", "check_another"]);

        await step("job:back", q.messageId);
        const editsBeforePaid = h.editCalls.length;
        const paid = await step("job:paid", q.messageId);
        expect(callbackData(paid.keyboard)).toContain("panicctx:3:contacts");
        expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 3 } });
        // Original question buttons were cleared on the answered card.
        const clearedEdit = h.editCalls.slice(editsBeforePaid).at(-1);
        expect(clearedEdit?.messageId).toBe(q.messageId);
        expect(clearedEdit?.keyboard).toBeUndefined();
      },
    );
  }
  it("BOT-07: typing 'I already paid' after mis-tapping 'only' still opens transfer help", async () => {
    seedLang("ru");
    const q = await step(jobOffers[0][1]);
    await step("job:only", q.messageId);
    const paid = await step("Я уже заплатил");
    expect(callbackData(paid.keyboard)).toContain("panicctx:3:contacts");
    expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 3 } });
  });
  it("BOT-07: stale 'Change answer' button is rejected after New Check or newer SOS", async () => {
    seedLang("ru");
    const q = await step(jobOffers[0][1]);
    await step("job:only", q.messageId);
    await step(CB.checkAnother, q.messageId);
    const afterNew = await step("job:back", q.messageId);
    expect(afterNew.text).toContain("прошлому вопросу");
    expect(callbackData(afterNew.keyboard)).not.toContain("job:paid");

    seedLang("ru");
    const q2 = await step(jobOffers[0][1]);
    await step("job:only", q2.messageId);
    await step("Я назвал код из SMS от банка");
    const afterSos = await step("job:back", q2.messageId);
    expect(afterSos.text).toContain("прошлому вопросу");
    expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 1 } });
  });
  it("bank clarification allows switching from mis-tapped 'nothing' to an urgent option", async () => {
    seedLang("ru");
    const q = await step("Я деньги не переводил");
    expect(callbackData(q.keyboard)).toEqual(expect.arrayContaining(["bank:nothing", "bank:1"]));
    const nothing = await step("bank:nothing", q.messageId);
    expect(callbackData(nothing.keyboard)).toContain("check_another");
    const switched = await step("bank:1", q.messageId);
    expect(callbackData(switched.keyboard)).toContain("panicctx:1:contacts");
    expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 1 } });
    // Once confirmed, tapping 'nothing' on the old question cannot retract the urgent card.
    const kept = await step("bank:nothing", q.messageId);
    expect(callbackData(kept.keyboard)).toContain("panicctx:1:contacts");
  });
  it.each([
    [
      "ru",
      "Покупатель скинул QR-код, чтобы получить оплату",
      "Я уже его отсканировал и ввёл данные карты",
    ],
    ["uz", "Xaridor pul olishim uchun QR-kodni skanerlashni so‘radi", "karta raqamimni kiritdim"],
    ["en", "The buyer sent a QR code to collect my payment", "I already entered my card details"],
  ] as const)(
    "BOT-03: buyer QR prevention followed by disclosed card routes to card SOS (panic:4) in %s",
    async (lang, qrMsg, cardMsg) => {
      seedLang(lang);
      const first = await step(qrMsg);
      expect(callbackData(first.keyboard)).not.toContain("panicctx:1:contacts");
      const second = await step(cardMsg);
      expect(callbackData(second.keyboard)).toContain("panicctx:4:contacts");
      expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 4 } });
    },
  );
  it.each([
    [
      "ru",
      "Покупатель прислал QR-код, чтобы получить деньги. Я уже его отсканировал и ввёл данные карты",
    ],
    ["uz", "Xaridor pul olishim uchun QR-kodni skanerlashni so‘radi, karta raqamimni kiritdim"],
    [
      "en",
      "A buyer asked me to scan the QR to collect my payment. I already entered my card details.",
    ],
  ] as const)(
    "BOT-03: single-message buyer QR + disclosed card opens card SOS (panic:4) in %s",
    async (lang, msg) => {
      seedLang(lang);
      const reply = await step(msg);
      expect(callbackData(reply.keyboard)).toContain("panicctx:4:contacts");
      expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 4 } });
    },
  );
  it("BOT-04: live call followed by card number on phishing site opens card SOS, while request does not", async () => {
    seedLang("ru");
    await step("Мне сейчас звонят");
    const disclosed = await step("Ввела номер карты на сайте, который они прислали");
    expect(callbackData(disclosed.keyboard)).toContain("panicctx:4:contacts");
    expect(h.sessionRow).toMatchObject({
      scenario_data: { lastPanicId: 4, bankActions: expect.arrayContaining([4, 6]) },
    });

    seedLang("ru");
    const requestOnly = await step("Просят ввести номер карты на сайте, который они прислали");
    expect(callbackData(requestOnly.keyboard)).not.toContain("panicctx:4:contacts");
  });
  it.each([
    ["ru", "Я открыл файл, телефон предложил установить приложение", "Приложение установилось"],
    ["uz", "Faylni ochdim, telefon ilovani o‘rnatishni taklif qildi", "Ilova o‘rnatildimi"],
    ["uz", "Файлни очдим, телефон иловани ўрнатишни таклиф қилди", "Ilova o‘rnatildimi"],
    ["en", "I opened the file and my phone asked to install an app", "Did the app install"],
  ] as const)(
    "BOT-05: install prompt asks whether app installed instead of triggering airplane mode (%s)",
    async (lang, prompt, expected) => {
      seedLang(lang);
      const reply = await step(prompt);
      expect(reply.text).toContain(expected);
      expect(callbackData(reply.keyboard)).toEqual(["file:closed", "file:installed"]);
    },
  );
  it.each([
    [
      "en",
      "I installed the APK",
      "I never installed their app, I only typed my card details on the site they sent",
    ],
    ["uz", "APKni o‘rnatdim", "Ilovani o‘rnatmadim, faqat saytda karta raqamimni kiritdim"],
  ] as const)(
    "BOT-05: denying APK while disclosing card drops APK and switches to card SOS (%s)",
    async (lang, apkMsg, correction) => {
      seedLang(lang);
      await step(apkMsg);
      const reply = await step(correction);
      expect(callbackData(reply.keyboard)).toContain("panicctx:4:contacts");
      expect(h.sessionRow).toMatchObject({
        scenario_data: { lastPanicId: 4, bankActions: [4] },
      });
    },
  );
  it.each([
    [
      "ru",
      "Мне сейчас звонят",
      "Я открыл файл, телефон предложил установить приложение",
      "Нет, закрыл окно",
      "удалите файл из загрузок",
    ],
    [
      "uz",
      "Hozir menga qo‘ng‘iroq qilishyapti",
      "Faylni ochdim, telefon ilovani o‘rnatishni taklif qildi",
      "Yo‘q, oynani yopdim",
      "faylni yuklamalardan o‘chiring",
    ],
    [
      "en",
      "They are calling me now",
      "I opened the file and my phone asked to install an app",
      "No, I closed the window",
      "delete the file from Downloads",
    ],
  ] as const)(
    "BOT-05: during a live call, 'closed installer' keeps download-deletion advice via both button and text (%s)",
    async (lang, callMsg, openMsg, shortText, downloadAdvice) => {
      seedLang(lang);
      await step(callMsg);
      const q1 = await step(openMsg);
      const viaButton = await step("file:closed", q1.messageId);
      expect(viaButton.text).toContain(downloadAdvice);
      expect(callbackData(viaButton.keyboard)).toContain("livecall:hangup");

      seedLang(lang);
      await step(callMsg);
      await step(openMsg);
      const viaText = await step(shortText);
      expect(viaText.text).toContain(downloadAdvice);
      expect(callbackData(viaText.keyboard)).toContain("livecall:hangup");
    },
  );
  it("BOT-06: incoming gov-payout SMS asking for card + code scores high risk and voices no phone call", async () => {
    seedLang("ru");
    const sentBefore = h.sendCalls.length;
    const guardian = await step(
      "Вам назначена госвыплата 2 500 000 сум. Введите данные карты и код из SMS на сайте https://gov-pay-demo.example",
    );
    const verdict = h.sendCalls.slice(sentBefore)[0];
    expect(verdict?.text).toContain("Высокий риск");
    expect(guardian.text).toContain("не вводите данные карты");
    expect(guardian.text).not.toMatch(/завершите разговор/iu);
    expect(callbackData(guardian.keyboard)).toContain("voiceout:guardian");
    const savedGuardian = (
      h.sessionRow as { scenario_data?: { guardian?: VoiceOutGuardianSnapshot } } | null
    )?.scenario_data?.guardian;
    const spoken = buildGuardianVoiceOutText(savedGuardian, "ru");
    expect(spoken).toContain("Не вводите данные карты");
    expect(spoken).not.toContain("Завершите разговор");
  });
  it.each([
    ["ru", "Маме пришло сообщение про выигрыш"],
    ["ru", "Сын скинул ссылку"],
    ["ru", "Прислали такой текст: оплатите доставку"],
    ["ru", "Обещают 1000$, а дальше просят депозит"],
    ["uz", "Onamga sovrin yutgani haqida xabar keldi"],
    ["uz", "Онамга соврин ютгани ҳақида хабар келди"],
    ["en", "My son received a message about a prize"],
    ["en", "My father got this script from a courier"],
  ] as const)("BOT-07: a new story is not a transfer follow-up: %s / %s", async (lang, story) => {
    seedLang(lang);
    await step("panic:3", 10);
    const reply = await step(story);
    expect(callbackData(reply.keyboard).filter((k) => k.startsWith("panicctx:3:"))).toEqual([]);
    expect(reply.text).not.toMatch(/Перевод уже сделан|деньги ушли мошенникам|I just sent money/iu);
  });
  it.each([
    ["Деньги не переводил. Но код из SMS от банка уже назвал.", "Передал код банка"],
    ["Код никому не называл, деньги уже перевёл. Что делать?", "Перевёл деньги"],
  ])("does not discard a disclosure across punctuation: %s", async (input, title) => {
    expect((await step(input)).text).toContain(title);
  });
  const bankCases = [
    [
      "ru",
      "Деньги не переводил. Но код из SMS от банка уже назвал",
      "Код никому не называл, деньги уже перевёл. Что делать?",
      "Деньги уже перевёл",
      "Код из SMS от банка уже назвал",
    ],
    [
      "uz",
      "SMS kodni aytdim",
      "SMS kodni aytmadim, lekin pulni yubordim",
      "Pulni yubordim",
      "SMS kodni aytdim",
    ],
    [
      "uz",
      "СМС кодни айтдим",
      "СМС кодни айтмадим, лекин пулни юбордим",
      "Пулни юбордим",
      "СМС кодни айтдим",
    ],
    [
      "en",
      "I shared the bank code",
      "I did not share the bank code, but I sent money",
      "I sent money",
      "I shared the bank code",
    ],
  ] as const;
  const auditFlows = [
    {
      lang: "ru",
      card: "Ввёл данные карты на их сайте",
      apk: "Я установил APK",
      correction: "APK не ставил, только данные карты ввёл",
      open: "Я открыл файл, появилось окно установки",
      closed: "Открыл установщик, но закрыл окно",
      downloaded: "Скачал файл из чата, но ещё не устанавливал",
      buyer: "Покупатель прислал QR-код и просит отсканировать, чтобы мне пришли деньги",
      qrAdvice: /не сканируйте/iu,
      manual: /позвоните|позвони|свяжитесь/iu,
      fileAdvice: /удалите файл/iu,
    },
    {
      lang: "uz",
      card: "Ularning saytida karta ma’lumotlarini kiritdim",
      apk: "APKni o‘rnatdim",
      correction: "APKni o‘rnatmadim, faqat karta ma’lumotlarini kiritdim",
      open: "Faylni ochdim, o‘rnatish oynasi chiqdi",
      closed: "O‘rnatish oynasini ochdim, lekin yopdim",
      downloaded: "Chatdan faylni yuklab oldim, lekin hali o‘rnatmadim",
      buyer: "Xaridor pul olishim uchun QR-kodni skanerlashni so‘radi",
      qrAdvice: /skanerlamang/iu,
      manual: /qo.ng.iroq|bog.lan/iu,
      fileAdvice: /faylni.*o.chir/iu,
    },
    {
      lang: "en",
      card: "I entered my card details on their website",
      apk: "I installed the APK",
      correction: "I didn't install the APK, I only entered my card details",
      open: "I opened the file and the installer popped up",
      closed: "I opened the installer but closed the window",
      downloaded: "I downloaded the file from the chat but haven't installed it",
      buyer: "A buyer sent me a QR code and asked me to scan it to get paid",
      qrAdvice: /don.t scan|do not scan/iu,
      manual: /call|contact/iu,
      fileAdvice: /delete the file/iu,
    },
  ] as const;
  for (const t of auditFlows) {
    const seed = () => {
      h.sessionRow = {
        telegram_user_id: uid,
        lang: t.lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {},
        updated_at: new Date().toISOString(),
      };
    };
    it("field audit: reports card disclosure on a site during call " + t.lang, async () => {
      seed();
      await step("panic:6", 900);
      const r = await step(t.card);
      expect(callbackData(r.keyboard)).toContain("panicctx:4:contacts");
      expect(h.sessionRow).toMatchObject({
        scenario_data: { lastPanicId: 4, bankActions: expect.arrayContaining([4, 6]) },
      });
    });
    const minor = {
      ru: {
        texts: [
          "Мне 15. Если я не заплачу, он разошлёт мои фото друзьям.",
          "Мне 14 лет, угрожают выложить мою переписку.",
          "Мне 16, он говорит, что сольёт мои фотки, если не скину деньги.",
          "Мне 15. Меня шантажируют фотками.",
          "Мне 15. Мне написали: «Плати, а то разошлём твои фото».",
        ],
        adult: /взросл/iu,
        limited: /пока нельзя|подождите|позже/iu,
        alleged: /уже отправлен|сигнал отправлен/iu,
        benign: "Мне 15. Мама разрешила выложить мои фото с праздника.",
      },
      uz: {
        texts: [
          "Men 15 yoshdaman. Pul bermasam, rasmlarimni tarqatish bilan qo‘rqitishyapti.",
          "Мен 15 ёшдаман. Пул бермасам, расмларимни тарқатиш билан қўрқитишяпти.",
          "Men 15 yoshdaman. Shaxsiy rasmlarimni tarqatish bilan qo‘rqitishyapti.",
          "Men 16 yoshdaman. Pul yubormasam, suratlarimni hammaga jo‘natishini aytyapti.",
          "Men 16 yoshdaman. Meni shantaj qilishyapti.",
        ],
        adult: /katta/iu,
        limited: /kut|keyinroq|hozircha/iu,
        alleged: /yaqinda yuborilgan|signal yuborildi/iu,
        benign: "Men 15 yoshdaman. Do‘stlarim rasmlarimni ruxsatim bilan ulashadi.",
      },
      en: {
        texts: [
          "I am 15. Someone says they'll share my photos if I don't pay.",
          "I'm 16 and someone is threatening to post my private pictures.",
          "He’ll send pictures of me to everyone if I don’t send him money. I’m 16.",
          "I'm 15 and someone is blackmailing me.",
        ],
        adult: /adult/iu,
        limited: /wait|can.t.*yet|later/iu,
        alleged: /alert was sent|already sent/iu,
        benign:
          "I am 15. My friends are going to share my photos from our trip with my permission.",
      },
    }[t.lang];
    for (const phrase of minor.texts)
      it("BOT-02 routes a personal photo/chat threat to a trusted adult: " + phrase, async () => {
        seed();
        const r = await step(phrase);
        expect(callbackData(r.keyboard)).toContain("family:notify");
        expect(r.text).toMatch(minor.adult);
        expect(r.text).toMatch(
          { ru: /не плати/iu, uz: /pul berma|to.lama/iu, en: /don.t pay|do not pay/iu }[t.lang],
        );
        expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 10 } });
        expect(h.rpcs.some((c) => c.name === "claim_telegram_family_notification")).toBe(false);
        expect(JSON.stringify(h.sessionRow)).not.toContain(phrase);
        const next = await step("family:notify", r.messageId);
        expect(next.text).toMatch(minor.adult);
        expect(callbackData(next.keyboard)).toContain("panic:10");
      });
    it("BOT-02 does not turn permission to share a photo into extortion: " + t.lang, async () => {
      seed();
      await step(minor.benign);
      expect(h.sessionRow).not.toMatchObject({ scenario_data: { lastPanicId: 10 } });
    });
    for (const delivered of [false, true])
      for (const retry of ["cooldown", "duplicate"] as const)
        it(
          "BOT-01 retry does not imply delivery or resend: " +
            t.lang +
            " " +
            delivered +
            " " +
            retry,
          async () => {
            seed();
            const sos = delivered ? await step("panic:10", 900) : await step(minor.texts[0]);
            const trusted = 881234;
            h.familyDeliveryProbe = { trusted, delivered, reserved: false, retry };
            const firstReply = await step("family:notify", sos.messageId);
            const completions = h.rpcs.filter(
              (c) => c.name === "complete_telegram_family_notification",
            );
            expect(completions.map((c) => c.args.p_delivered)).toEqual([delivered]);
            if (!delivered) expect(firstReply.text).toMatch(minor.adult);
            else
              expect(firstReply.text).toMatch(
                /Сигнал отправлен близкому|Yaqiningizga signal yuborildi|Alert sent to your trusted person/u,
              );
            const repeat = await step("family:notify", sos.messageId);
            expect(repeat.text).not.toMatch(minor.alleged);
            expect(repeat.text).toMatch(minor.limited);
            expect(repeat.text).toMatch(minor.adult);
            expect(callbackData(repeat.keyboard)).toContain("panic:10");
            expect(h.sendCalls.filter((c) => c.chatId === trusted)).toHaveLength(1);
            expect(
              h.rpcs.filter((c) => c.name === "complete_telegram_family_notification"),
            ).toHaveLength(1);
          },
        );
    it("field audit: retracts APK, keeps disclosed card " + t.lang, async () => {
      seed();
      await step(t.apk);
      const r = await step(t.correction);
      expect(callbackData(r.keyboard)).toContain("panicctx:4:contacts");
      expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 4, bankActions: [4] } });
    });
    it("field audit: distinguishes opening an installer from installing " + t.lang, async () => {
      seed();
      const r = await step(t.open);
      expect(callbackData(r.keyboard)).toEqual(["file:closed", "file:installed"]);
      const confirmed = await step("file:installed", r.messageId);
      expect(callbackData(confirmed.keyboard)).toContain("panicctx:2:contacts");
    });
    for (const k of ["downloaded", "closed"] as const)
      it("field audit: file not installed (" + k + ") " + t.lang, async () => {
        seed();
        const r = await step(t[k]);
        expect(r.text).toMatch(t.fileAdvice);
        expect(callbackData(r.keyboard)).not.toContain("file:installed");
        expect(r.text).not.toMatch(/авиарежим|airplane mode|parvoz rejimi/iu);
      });
    it("field audit: closed installer while caller still on the line " + t.lang, async () => {
      seed();
      await step("panic:6", 900);
      const r = await step(t.closed);
      expect(r.text).toMatch(t.fileAdvice);
      expect(callbackData(r.keyboard)).toContain("livecall:hangup");
    });
    it("field audit: buyer asks to scan a QR to receive money " + t.lang, async () => {
      seed();
      const r = await step(t.buyer);
      expect(r.text).toMatch(t.qrAdvice);
      expect(r.text).toMatch(/QR/i);
      expect(callbackData(r.keyboard)).toContain("emergency");
      expect((h.sessionRow as { scenario_data: object }).scenario_data).not.toHaveProperty(
        "lastPanicId",
      );
    });
    it("field audit: buyer sends a QR for payment without the verb scan " + t.lang, async () => {
      seed();
      const r = await step(
        {
          ru: "Покупатель прислал мне QR-код для получения оплаты",
          uz: "Xaridor pul olishim uchun QR-kod yubordi",
          en: "The buyer sent me a QR code to receive payment",
        }[t.lang],
      );
      expect(r.text).toMatch(t.qrAdvice);
      expect(callbackData(r.keyboard)).toContain("emergency");
    });
    for (const id of [7, 9, 10])
      it("field audit: family alert during threats " + id + " " + t.lang, async () => {
        seed();
        const sos = await step("panic:" + id, 900);
        const r = await step("family:notify", sos.messageId);
        expect(r.text).not.toMatch(/банк|bank/iu);
        expect(r.text).toMatch(t.manual);
        expect(callbackData(r.keyboard)).toContain("panic:" + id);
      });
  }
  for (const [lang, first, independent, money, code] of bankCases) {
    const seed = () => {
      h.sessionRow = {
        telegram_user_id: uid,
        lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {},
        updated_at: new Date().toISOString(),
      };
    };
    it.each(["card", "menu", "command"])(
      "new case via %s forgets the previous code: " + independent,
      async (entry) => {
        seed();
        const codeCard = await step(first);
        expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 1 } });
        if (entry === "card") {
          expect(callbackData(codeCard.keyboard).at(-1)).toBe(CB.checkAnother);
          await step(CB.checkAnother, codeCard.messageId);
        } else if (entry === "menu") {
          const menu = await step("/menu");
          expect(callbackData(menu.keyboard)).toContain(CB.checkAnother);
          await step(CB.checkAnother, menu.messageId);
        } else await step("/check");
        const reply = await step(independent);
        expect(callbackData(reply.keyboard)).not.toContain("panic:1");
        expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 3, bankActions: [3] } });
      },
    );
    it.each(["no", "yes", "separate"] as const)(
      "transfer help precedes code correction (%s): " + independent,
      async (answer) => {
        seed();
        const old = await step(first);
        expect(callbackData(old.keyboard).at(-1)).toBe(CB.checkAnother);
        const prompt = await step(independent);
        const question = {
          ru: "В этом случае вы назвали код",
          uz: "Bu safar SMS kodini",
          en: "Did you share the code in this case",
        }[lang];
        const transferAdvice = { ru: "Позвоните в банк", uz: "Bankka", en: "Call" }[lang];
        expect(prompt.text.toLowerCase()).toContain(transferAdvice.toLowerCase());
        expect(prompt.text.indexOf(question)).toBeGreaterThan(
          prompt.text.toLowerCase().indexOf(transferAdvice.toLowerCase()),
        );
        const compact = [
          "codefact:no",
          "codefact:yes",
          "codefact:separate",
          "codefact:bank",
          CB.checkAnother,
        ];
        const cue = { ru: "остановить движение денег", uz: "Maqsad — pul", en: "The goal now" }[
          lang
        ];
        expect(prompt.text).not.toContain(cue);
        expect(prompt.text).not.toMatch(
          /Полный план и контакты|To'liq reja va kontaktlar|Full plan and contacts/u,
        );
        expect(callbackData(prompt.keyboard)).toEqual(compact);
        expect(prompt.keyboard).toHaveLength(5);
        const bankLabel = {
          ru: "Как связаться с банком",
          uz: "Bank bilan bog‘lanish",
          en: "How to contact my bank",
        }[lang];
        expect(prompt.keyboard).toContainEqual([
          expect.objectContaining({ text: bankLabel, callback_data: "codefact:bank" }),
        ]);
        const pendingState = structuredClone(h.sessionRow);
        await step("codefact:bank", prompt.messageId);
        const guide = h.editCalls.at(-1)!;
        expect(guide.messageId).toBe(prompt.messageId);
        expect(guide.text).toContain(question);
        expect(guide.text).toContain(
          { ru: "обороте карты", uz: "kartaning orqa", en: "back of your card" }[lang],
        );
        expect(callbackData(guide.keyboard)).toEqual(compact);
        expect(h.sessionRow).toEqual(pendingState);
        const sends = h.sendCalls.length;
        const resolved = await step("codefact:" + answer, prompt.messageId);
        expect(h.sendCalls).toHaveLength(sends);
        expect(resolved.messageId).toBe(prompt.messageId);
        expect(resolved.text).not.toContain(question);
        expect(h.sessionRow).toMatchObject({
          scenario_data: { bankActions: answer === "yes" ? expect.arrayContaining([3, 1]) : [3] },
        });
        expect(callbackData(resolved.keyboard).includes("panic:1")).toBe(answer === "yes");
        expect(callbackData(resolved.keyboard)).toEqual([
          "panicctx:3:contacts",
          "family:notify",
          ...(answer === "yes" ? ["panic:1"] : []),
          "panicctx:3:more",
          "panicctx:3:script",
          "voiceout:panic:3",
          "panicctx:3:full",
          CB.checkAnother,
        ]);
        expect(resolved.text).not.toContain(cue);
        await step("codefact:yes", prompt.messageId);
        expect(h.sessionRow).toMatchObject({
          scenario_data: { bankActions: answer === "yes" ? expect.arrayContaining([3, 1]) : [3] },
        });
      },
    );
    it.each([true, false])(
      "one case retains both disclosures in separate turns (code first: %s): " + code,
      async (codeFirst) => {
        seed();
        await step(codeFirst ? code : money);
        const reply = await step(codeFirst ? money : code);
        expect(h.sessionRow).toMatchObject({
          scenario_data: { bankActions: expect.arrayContaining([1, 3]) },
        });
        expect(callbackData(reply.keyboard)).toContain(codeFirst ? "panic:1" : "panic:3");
        expect(reply.text).toContain(
          {
            ru: "и про перевод, и про код",
            uz: "pul yuborganingizni ham",
            en: "both the transfer and the code",
          }[lang],
        );
      },
    );
  }
  it.each([
    ["ru", "Я назвал код из СМС", "Код не называл, деньги уже перевёл", "Нет, не называл"],
    ["uz", "SMS kodni aytdim", "SMS kodni aytmadim, lekin pulni yubordim", "Yo‘q, aytmadim"],
    ["uz", "СМС кодни айтдим", "СМС кодни айтмадим, лекин пулни юбордим", "Йўқ, айтмадим"],
    [
      "en",
      "I shared the bank code",
      "I sent money but I did not share the bank code",
      "No, I didn’t",
    ],
  ])("accepts an ordinary typed correction (%s): %s", async (lang, first, second, answer) => {
    h.sessionRow = {
      telegram_user_id: uid,
      lang,
      scenario: "none",
      scenario_step: 0,
      scenario_data: {},
      updated_at: new Date().toISOString(),
    };
    await step(first);
    const q = await step(second);
    expect(callbackData(q.keyboard)).toContain("codefact:no");
    const sends = h.sendCalls.length;
    const r = await step(answer);
    expect(r.messageId).toBe(q.messageId);
    expect(h.sendCalls).toHaveLength(sends);
    expect(callbackData(r.keyboard)).toContain("panicctx:3:contacts");
    expect(callbackData(r.keyboard)).not.toContain("panic:1");
    expect((h.sessionRow as { scenario_data: object }).scenario_data).not.toHaveProperty(
      "codeQuestion",
    );
  });
  it("separate case keeps the just-reported transfer but not an earlier app installation", async () => {
    await step("Я установил APK и назвал код из SMS");
    const q = await step("Код не называл, деньги уже перевёл");
    expect(q.text).toContain("с другого телефона");
    await step("codefact:bank", q.messageId);
    expect(h.editCalls.at(-1)?.text).toContain("Не открывайте банковское приложение");
    const r = await step("Это другой случай");
    expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 3, bankActions: [3] } });
    expect(callbackData(r.keyboard)).not.toContain("panic:2");
  });
  it("a denial alone does not invent a transfer; an old correction cannot overwrite a new check", async () => {
    await step("Я назвал код из СМС");
    const q = await step("Код никому не называл");
    expect(callbackData(q.keyboard)).toEqual([
      "codefact:no",
      "codefact:yes",
      "codefact:separate",
      "codefact:bank",
      CB.checkAnother,
    ]);
    expect(q.text).not.toContain("Перевёл деньги");
    await step(CB.checkAnother, q.messageId);
    await step("Я перевёл деньги");
    const edits = h.editCalls.length;
    await step("codefact:bank", q.messageId);
    expect(h.editCalls.length).toBe(edits);
    await step("codefact:yes", q.messageId);
    expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 3, bankActions: [3] } });
  });
  it("only rebinds a bank hint when Telegram explicitly rejects editing the question", async () => {
    await step("Я назвал код из СМС");
    const q = await step("Код не называл, деньги уже перевёл");
    h.editResult = { ok: false, certainty: "definitive", errorCode: 429 };
    const sends = h.sendCalls.length;
    await step("codefact:bank", q.messageId);
    expect(h.sendCalls).toHaveLength(sends);
    h.editResult = { ok: false, certainty: "definitive", cannotEdit: true };
    const next = await step("codefact:bank", q.messageId);
    expect(next.keyboard).toEqual(q.keyboard);
    expect(h.sessionRow).toMatchObject({
      scenario_data: { codeQuestion: { messageId: next.messageId }, bankActions: [3] },
    });
    await step("codefact:yes", q.messageId);
    expect(h.sessionRow).toMatchObject({ scenario_data: { bankActions: [3] } });
    const reply = await step("codefact:no", next.messageId);
    expect(callbackData(reply.keyboard)).toContain("panicctx:3:full");
  });
  it.each([
    ["ru", "Я перевёл деньги", "Деньги не переводил, но код из SMS от банка уже назвал"],
    ["uz", "Pulni yubordim", "Pulni yubormadim, lekin SMS kodni aytdim"],
    ["uz", "Пулни юбордим", "Пулни юбормадим, лекин СМС кодни айтдим"],
    ["en", "I sent money", "I didn’t send money, but I shared the bank code"],
    ["ru", "Данные карты ввёл", "Данные карты не вводил, но код из SMS назвал"],
    ["ru", "Я установил APK", "APK не ставил, но код из SMS назвал"],
  ])(
    "an explicit correction does not merge the denied fact: %s: %s → %s",
    async (lang, first, next) => {
      h.sessionRow = {
        telegram_user_id: uid,
        lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {},
        updated_at: new Date().toISOString(),
      };
      await step(first);
      const reply = await step(next);
      expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 1, bankActions: [1] } });
      expect(callbackData(reply.keyboard)).toContain("panicctx:1:contacts");
      expect(callbackData(reply.keyboard)).not.toContain("panic:3");
      expect(reply.text).not.toMatch(
        /и про перевод, и про код|pul yuborganingizni ham|both the transfer and the code/iu,
      );
    },
  );
  it("replaces a disputed code with an empty separate case on the same message", async () => {
    await step("Я назвал код из СМС");
    const q = await step("Код никому не называл");
    const sends = h.sendCalls.length;
    const r = await step("codefact:separate", q.messageId);
    expect(r.messageId).toBe(q.messageId);
    expect(h.sendCalls).toHaveLength(sends);
    expect(r.text).toContain("Что произошло");
    expect(callbackData(r.keyboard)).toEqual([CB.checkAnother]);
    expect((h.sessionRow as { scenario_data: object }).scenario_data).not.toHaveProperty(
      "codeQuestion",
    );
  });
  it.each(["gone", "rate-limit", "ambiguous"] as const)(
    "only replaces an uneditable message; retries remain possible (%s)",
    async (reason) => {
      await step("Я назвал код из СМС");
      const q = await step("Код не называл, деньги уже перевёл");
      const sends = h.sendCalls.length;
      h.editResult =
        reason === "gone"
          ? { ok: false, certainty: "definitive", cannotEdit: true }
          : reason === "rate-limit"
            ? { ok: false, certainty: "definitive", errorCode: 429 }
            : { ok: false, certainty: "ambiguous" };
      await step("codefact:no", q.messageId);
      expect(h.editCalls.at(-1)?.messageId).toBe(q.messageId);
      expect(h.sendCalls).toHaveLength(sends + (reason === "gone" ? 1 : 0));
      if (reason !== "gone") {
        h.editResult = { ok: true };
        const r = await step("codefact:no", q.messageId);
        expect(r.messageId).toBe(q.messageId);
        expect(callbackData(r.keyboard)).toContain("panicctx:3:contacts");
        expect(h.sendCalls).toHaveLength(sends);
      }
      expect((h.sessionRow as { scenario_data: object }).scenario_data).not.toHaveProperty(
        "codeQuestion",
      );
    },
  );
  it.each(["wrong message", "expired"])("rejects a %s confirmation", async (kind) => {
    await step("Я назвал код из СМС");
    const q = await step("Код не называл, деньги уже перевёл");
    const row = h.sessionRow as { scenario_data: { codeQuestion: { at: string } } };
    if (kind === "expired")
      row.scenario_data.codeQuestion.at = new Date(Date.now() - 21 * 60000).toISOString();
    const n = h.upserts.length;
    await step("codefact:yes", kind === "expired" ? q.messageId : q.messageId + 10);
    expect(h.upserts.slice(n).filter((x) => x.table === "telegram_sessions")).toHaveLength(0);
  });
  it.each(["кнопкой", "текстом"])("retires an ended call: %s", async (mode) => {
    const call = await step("Мне сейчас звонят из банка");
    if (mode === "кнопкой") await step("livecall:hangup", call.messageId);
    else await step("Я положил трубку");
    expect((await step("Деньги не переводил")).text).not.toContain("Завершите звонок");
  });
  it("rejects an outdated closed-installer answer and keeps both actions", async () => {
    const q = await step("Я открыл APK");
    await step("Я установил APK и перевёл деньги");
    const answer = await step("file:closed", q.messageId);
    expect(answer.text).not.toContain("удалите файл из загрузок");
    expect(h.sessionRow).toMatchObject({
      scenario_data: { lastPanicId: 2, bankActions: expect.arrayContaining([2, 3]) },
    });
  });
  it("accepts a typed installation answer without forgetting the earlier transfer", async () => {
    await step("Я перевёл деньги");
    const q = await step("Я открыл APK");
    expect(callbackData(q.keyboard)).toContain("file:closed");
    expect((await step("Да, установил")).text).toContain("перевод");
    expect(h.sessionRow).toMatchObject({
      scenario_data: { lastPanicId: 2, bankActions: expect.arrayContaining([2, 3]) },
    });
  });
  it("adds installation from the visible button to an earlier transfer, rather than replacing it", async () => {
    await step("Я перевёл деньги");
    const q = await step("Я открыл APK");
    const btn = (q.keyboard as Array<Array<{ text: string; callback_data: string }>>)
      .flat()
      .find((b) => b.text === "Да, установил")!;
    expect((await step(btn.callback_data, q.messageId)).text).toContain("перевод");
    expect(h.sessionRow).toMatchObject({
      scenario_data: { bankActions: expect.arrayContaining([2, 3]) },
    });
  });
  it("hanging up keeps both facts; explicitly denying the transfer keeps just the installation", async () => {
    await step("Я установил APK и перевёл деньги");
    const before = await step("Я положил трубку");
    expect(before.text).toContain("перевод");
    expect(h.sessionRow).toMatchObject({
      scenario_data: { bankActions: expect.arrayContaining([2, 3]) },
    });
    const after = await step("Деньги не переводил");
    expect(after.text).not.toContain("деньги уже переведены");
    expect(h.sessionRow).toMatchObject({ scenario_data: { lastPanicId: 2, bankActions: [2] } });
  });
  it.each(["ru", "uz", "en"])("a group reply cannot replace a private %s draft", async (lang) => {
    h.sessionRow = {
      telegram_user_id: uid,
      lang,
      scenario: "report_amount",
      scenario_step: 4,
      scenario_data: {
        noValue: true,
        description: "Synthetic incident",
        chatScope: { chatType: "private", chatId: uid },
      },
      updated_at: new Date().toISOString(),
    };
    await step("Спасибо", undefined, true);
    expect(h.upserts.filter((x) => x.table === "telegram_sessions")).toHaveLength(0);
    await step("12 500,00");
    expect(h.sessionRow).toMatchObject({
      scenario: "report_review",
      scenario_data: { amountLostUzs: 12500 },
    });
  });
  it.each(["transfer", "file"])(
    "requested link action is not completed and invalidates the benign choice: %s",
    async (action) => {
      const snapshot = {
        at: new Date().toISOString(),
        type: "url",
        level: "unknown",
        reasonCodes: [],
        context: "youtube_url",
      };
      h.sessionRow = {
        telegram_user_id: uid,
        lang: "ru",
        scenario: "none",
        scenario_step: 0,
        scenario_data: {
          chatScope: { chatType: "private", chatId: uid },
          lastCheck: snapshot,
          replyCheckContexts: [{ messageId: 82, snapshot }],
        },
        updated_at: new Date().toISOString(),
      };
      const asked = await step("link:asked", 82);
      const button = (asked.keyboard as Array<Array<{ text: string; callback_data: string }>>)
        .flat()
        .find((x) => x.text === (action === "file" ? "Скачать файл" : "Заплатить"))!;
      const reply = await step(button.callback_data, asked.messageId);
      if (action === "transfer") {
        expect(reply.text).not.toMatch(/повторно|сохраните чек/iu);
        expect(callbackData(reply.keyboard)).toContain("panic:3");
      } else expect(reply.text).not.toMatch(/высокий риск|просят установить APK/iu);
      expect((await step("link:watch", 82)).text).not.toMatch(
        /не вижу признаков|ничего не просил/iu,
      );
      const next = await step("Да, просто посмотреть");
      expect(next.text).toContain(action === "transfer" ? "не переводите деньги" : "не открывайте");
    },
  );
});

function loadLatestSessionUpsert(userId: number): void {
  const upsert = [...h.upserts].reverse().find((entry) => entry.table === "telegram_sessions")
    ?.payload as
    | {
        lang?: string;
        scenario?: string;
        scenario_step?: number;
        scenario_data?: unknown;
      }
    | undefined;

  h.sessionRow = {
    telegram_user_id: userId,
    lang: upsert?.lang ?? "ru",
    scenario: upsert?.scenario ?? "none",
    scenario_step: upsert?.scenario_step ?? 0,
    scenario_data: upsert?.scenario_data ?? {},
    updated_at: new Date().toISOString(),
  };
}

// A Russian text whose ONLY matched rule is `asks_to_scan_qr` (weight 50) →
// deterministic high_risk via `scoreFromCodes` (≥50). "Отсканируйте QR" matches
// the `скан.{0,15}qr` pattern; detectInputType → "text" (so no entities lookup).
const HIGH_RISK_TEXT = "Отсканируйте QR код для входа в аккаунт";

beforeEach(() => {
  // Reset capture state.
  syntheticUpdateId = 10_000;
  __resetTelegramWebhookDedupeForTests();
  __resetTelegramUserUpdateQueuesForTests();
  h.sendCalls.length = 0;
  h.editCalls.length = 0;
  h.pinCalls.length = 0;
  h.unpinCalls.length = 0;
  h.familyRow = null;
  h.familyDeliveryProbe = null;
  h.editResult = { ok: true };
  h.chatActionCalls.length = 0;
  h.answerCalls.length = 0;
  h.inlineAnswerCalls.length = 0;
  h.getFileCalls.length = 0;
  h.downloadCalls.length = 0;
  h.ocrCalls.length = 0;
  h.voiceTranscribeCalls.length = 0;
  h.fromCalls.length = 0;
  h.inserts.length = 0;
  h.upserts.length = 0;
  h.rpcs.length = 0;
  h.mediaConsentRows.clear();
  h.mediaConsentTransitions.length = 0;
  h.timeline.length = 0;
  h.sessionRpcResult = {
    data: [{ applied: true, current_update_id: 0 }],
    error: null,
  };
  h.sessionRpcResults.length = 0;
  h.sendShouldThrow = false;
  h.sendNeverResolves = false;
  h.sendWithoutMessageId = false;
  h.sendFailure = null;
  h.nextMessageId = 1_000;
  h.ocrText = null;
  h.imageEvidence = null;
  h.voiceTranscript = "caller asks for SMS code";
  h.entityRow = null;
  h.sessionRow = null;
  h.sessionSelectError = null;

  // Secrets the webhook reads per-request (R12.1 / R17.4). Fake values only.
  process.env.TELEGRAM_WEBHOOK_SECRET = SECRET;
  process.env.TELEGRAM_BOT_TOKEN = TOKEN;

  // AI gateway boundary: runCheck.aiExplain → fetch. Return a clean completion
  // so it never touches the real network (explanation content is irrelevant to
  // the rules-based level).
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "AI explanation stub." } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ),
  );

  // Several paths log via console.error (misconfig, swallowed handler error) —
  // silence to keep the test output clean.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  if (ORIG_SECRET === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
  else process.env.TELEGRAM_WEBHOOK_SECRET = ORIG_SECRET;
  if (ORIG_TOKEN === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = ORIG_TOKEN;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// 1. Wrong / absent token → 401, no handler ran (no outgoing sendMessage).
// ---------------------------------------------------------------------------
describe("webhook end-to-end — invalid token (R12.2)", () => {
  it("rejects a mismatched token with 401 and never dispatches (no sendMessage)", async () => {
    const update = textUpdate({ userId: 1000, chatId: 5000, text: HIGH_RISK_TEXT });

    const response = await handleTelegramWebhook(webhookRequest(update, "totally-wrong-token"));

    expect(response.status).toBe(401);
    // The update never reached any handler — nothing was sent / looked up.
    expect(h.sendCalls).toHaveLength(0);
    expect(h.fromCalls).toHaveLength(0);
    expect(h.getFileCalls).toHaveLength(0);
  });

  it("rejects same-length near-matches at either end of the webhook secret", async () => {
    const update = textUpdate({ userId: 1000, chatId: 5000, text: HIGH_RISK_TEXT });
    const nearMatches = [`X${SECRET.slice(1)}`, `${SECRET.slice(0, -1)}X`];

    for (const header of nearMatches) {
      const response = await handleTelegramWebhook(webhookRequest(update, header));
      expect(response.status).toBe(401);
    }

    expect(h.sendCalls).toHaveLength(0);
    expect(h.fromCalls).toHaveLength(0);
  });

  it("rejects an absent token with 401 and never dispatches", async () => {
    const update = textUpdate({ userId: 1000, chatId: 5000, text: HIGH_RISK_TEXT });

    const response = await handleTelegramWebhook(webhookRequest(update, null));

    expect(response.status).toBe(401);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.fromCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Valid token + text update → 200 + exactly one sendMessage at the correct
//    risk level (real router → handlers → format → runCheck chain).
// ---------------------------------------------------------------------------
describe("webhook end-to-end — text update reaches the real check chain (R12.4)", () => {
  it("responds 200 and sends exactly one high_risk result for a QR-scam text", async () => {
    const update = textUpdate({ userId: 1001, chatId: 5001, text: HIGH_RISK_TEXT });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);

    const sent = expectHighRiskResultWithGuardian(5001);

    // Correct risk level surfaced by the REAL formatter: high_risk emoji + the
    // localized "Высокий риск" label — proof the rules-based level reached format.
    expect(sent.text).toContain(RISK_EMOJI.high_risk); // 🔴
    expect(sent.text).toContain("Высокий риск");

    // high_risk keyboard carries the extra Emergency button (R20.3) alongside
    // Report / Check another — proof the level propagated through format.
    const data = callbackData(sent.keyboard);
    expect(data).toContain("report");
    expect(data).toContain("check_another");
    expect(data).toContain("emergency");

    // The real core logged the check (redacted) into `checks`.
    expect(h.inserts.some((i) => i.table === "checks")).toBe(true);
  });

  it("warns honestly when a stateful command cannot persist its session", async () => {
    h.sessionRpcResult = {
      data: null,
      error: { message: "private database detail" },
    };
    const update = textUpdate({ userId: 1190, chatId: 5190, text: "/check" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.rpcs.some((call) => call.name === "save_telegram_session_fenced")).toBe(true);
    expect(h.sendCalls.at(-1)?.text).toContain("Не удалось сохранить контекст");
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain(
      "private database detail",
    );
  });

  it("fails closed and warns when the existing session cannot be loaded", async () => {
    h.sessionSelectError = { message: "SECRET database read detail" };
    const update = textUpdate({ userId: 1192, chatId: 5192, text: "описание по отчёту" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(503);
    expect(h.rpcs.some((call) => call.name === "save_telegram_session_fenced")).toBe(false);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Не удалось сохранить контекст");
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("SECRET");
  });

  it("retries a definitive transient result failure without persisting unseen context", async () => {
    h.sendFailure = {
      ok: false,
      certainty: "definitive",
      retryable: true,
      errorCode: 429,
      retryAfterSec: 17,
    };
    const update = textUpdate({ userId: 1193, chatId: 5193, text: HIGH_RISK_TEXT });

    const first = await handleTelegramWebhook(webhookRequest(update));

    expect(first.status).toBe(503);
    expect(first.headers.get("retry-after")).toBe("17");
    expect(h.sendCalls).toHaveLength(1);
    const sessionWrites = h.rpcs.filter((call) => call.name === "save_telegram_session_fenced");
    expect(sessionWrites).toHaveLength(1);
    expect(sessionWrites[0].args.p_patch).toEqual({ lang: "ru" });
    expect(h.timeline).toEqual(["session:claim", "send"]);
    expect(
      h.upserts.some(
        (entry) =>
          entry.table === "telegram_sessions" &&
          JSON.stringify(entry.payload).includes('"lastCheck"'),
      ),
    ).toBe(false);
    expect(h.rpcs.filter((call) => call.name === "mark_telegram_update_failure")).toHaveLength(1);
    expect(h.rpcs.filter((call) => call.name === "complete_telegram_update")).toHaveLength(0);
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("generic_error");

    const checksAfterFailure = h.inserts.filter((entry) => entry.table === "checks").length;
    const providerCallsAfterFailure = vi.mocked(fetch).mock.calls.length;
    h.sendFailure = null;

    const retry = await handleTelegramWebhook(webhookRequest(update));

    expect(retry.status).toBe(200);
    expect(h.sendCalls).toHaveLength(3); // failed primary, delivered primary, Guardian intro
    expect(h.inserts.filter((entry) => entry.table === "checks")).toHaveLength(checksAfterFailure);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(providerCallsAfterFailure);
    expect(h.rpcs.filter((call) => call.name === "complete_telegram_update")).toHaveLength(1);

    const duplicate = await handleTelegramWebhook(webhookRequest(update));
    expect(duplicate.status).toBe(200);
    expect(h.sendCalls).toHaveLength(3);
    expect(h.rpcs.filter((call) => call.name === "complete_telegram_update")).toHaveLength(1);
  });

  it("commits context after an ambiguous result outcome without secondary effects", async () => {
    h.sendFailure = {
      ok: false,
      certainty: "ambiguous",
      retryable: false,
    };
    const update = textUpdate({ userId: 1194, chatId: 5194, text: HIGH_RISK_TEXT });

    const first = await handleTelegramWebhook(webhookRequest(update));

    expect(first.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    const sessionWrites = h.rpcs.filter((call) => call.name === "save_telegram_session_fenced");
    expect(sessionWrites).toHaveLength(2);
    expect(sessionWrites[0].args.p_patch).toEqual({ lang: "ru" });
    expect(sessionWrites[1].args.p_patch).toMatchObject({
      scenario: "none",
      scenario_step: 0,
      scenario_data: expect.objectContaining({ lastCheck: expect.any(Object) }),
    });
    expect(h.timeline).toEqual(["session:claim", "send", "session:context"]);
    expect(h.rpcs.filter((call) => call.name === "mark_telegram_update_failure")).toHaveLength(0);
    expect(h.rpcs.filter((call) => call.name === "complete_telegram_update")).toHaveLength(1);

    h.sendFailure = null;
    const duplicate = await handleTelegramWebhook(webhookRequest(update));
    expect(duplicate.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
  });

  it("acknowledges a definitive permanent rejection without persisting unseen context", async () => {
    h.sendFailure = {
      ok: false,
      certainty: "definitive",
      retryable: false,
      errorCode: 403,
    };
    const update = textUpdate({ userId: 1195, chatId: 5195, text: HIGH_RISK_TEXT });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    const sessionWrites = h.rpcs.filter((call) => call.name === "save_telegram_session_fenced");
    expect(sessionWrites).toHaveLength(1);
    expect(sessionWrites[0].args.p_patch).toEqual({ lang: "ru" });
    expect(h.timeline).toEqual(["session:claim", "send"]);
    expect(h.rpcs.filter((call) => call.name === "mark_telegram_update_failure")).toHaveLength(0);
    expect(h.rpcs.filter((call) => call.name === "complete_telegram_update")).toHaveLength(1);
  });

  it("does not replay or add secondary effects when the post-send context commit fails", async () => {
    h.sessionRpcResults.push(
      { data: [{ applied: true, current_update_id: 0 }], error: null },
      { data: null, error: { message: "private phase-two detail" } },
    );
    const update = textUpdate({ userId: 1196, chatId: 5196, text: HIGH_RISK_TEXT });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.timeline).toEqual(["session:claim", "send", "session:context"]);
    expect(h.rpcs.filter((call) => call.name === "save_telegram_session_fenced")).toHaveLength(2);
    expect(h.rpcs.filter((call) => call.name === "mark_telegram_update_failure")).toHaveLength(0);
    expect(h.rpcs.filter((call) => call.name === "complete_telegram_update")).toHaveLength(1);
    expect(
      h.upserts.some(
        (entry) =>
          entry.table === "telegram_sessions" &&
          JSON.stringify(entry.payload).includes('"lastCheck"'),
      ),
    ).toBe(false);
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain(
      "private phase-two detail",
    );

    const duplicate = await handleTelegramWebhook(webhookRequest(update));
    expect(duplicate.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
  });

  it("persists base lastCheck context when a successful response has no message id", async () => {
    h.sendWithoutMessageId = true;
    const update = textUpdate({ userId: 1197, chatId: 5197, text: HIGH_RISK_TEXT });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    const sessionWrites = h.rpcs.filter((call) => call.name === "save_telegram_session_fenced");
    expect(sessionWrites).toHaveLength(2);
    expect(sessionWrites[0].args.p_patch).toEqual({ lang: "ru" });
    expect(sessionWrites[1].args.p_patch).toMatchObject({
      scenario_data: expect.objectContaining({ lastCheck: expect.any(Object) }),
    });
    expect(h.timeline).toEqual(["session:claim", "send", "session:context", "send"]);
  });

  it.each([
    [
      "ru",
      "В SMS от имени банка просят продиктовать код из SMS и перезвонить по номеру из сообщения.",
      /код.{0,100}номер.{0,100}приложение/iu,
    ],
    [
      "uz",
      "Банкдан хабар келди: СМС кодини айтинг.",
      /sms.{0,30}aytmang.{0,100}bank.{0,60}yordam/iu,
    ],
    [
      "uz",
      "Operator qo‘ng‘iroq qilib, telefonda buyruq terishimni so‘radi.",
      /(?:buyruqni|kodni) termang.{0,110}operator/iu,
    ],
    [
      "uz",
      "Набирам Телеграмда ёзиб, зудлик билан пул юборишимни сўради.",
      /pul yubormang.{0,85}saqlangan raqam/iu,
    ],
    [
      "ru",
      "Внук написал в Telegram и просит срочно перевести ему деньги.",
      /не переводите деньги.{0,85}сохранённому номеру/iu,
    ],
  ] as const)("same first action for a new chat and inline: %s %s", async (lang, text, action) => {
    const from = { id: 7810, language_code: lang };
    await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId: from.id, chatId: from.id, text, message: { from } })),
    );
    await handleTelegramWebhook(
      webhookRequest({
        update_id: nextSyntheticUpdateId(),
        inline_query: { id: "advice", from, query: text, offset: "" },
      }),
    );
    const card = h.inlineAnswerCalls[0]?.results[0] as {
      description: string;
      input_message_content: { message_text: string };
    };
    for (const answer of [
      h.sendCalls[0]?.text,
      card.description,
      card.input_message_content.message_text,
    ]) {
      expect.soft(answer?.slice(0, 210)).toMatch(action);
      expect.soft(answer).not.toMatch(/пришлите|скрин|skrin|недостаточно данных|голос|ovozi/iu);
    }
  });

  it.each([
    [
      "ru",
      "Позвонили от оператора. Просят набрать на телефоне USSD-команду. Потом написали: «Я знаю твой адрес, приеду домой и убью тебя».",
      /безопасн|102/iu,
      /^Не набирайте/iu,
    ],
    [
      "ru",
      "Мне позвонил оператор и попросил набрать команду на телефоне. Я уже набрал её. Что делать?",
      /оператор/iu,
      /не набирайте команду/iu,
    ],
    [
      "uz",
      "Nabiram telefon qildi, keyin bank zudlik bilan pul so‘radi.",
      /pul|bank/iu,
      /yaqin|saqlangan raqam|do['’]st/iu,
    ],
  ] as const)(
    "review regression: Direct and Inline triage %s %s",
    async (lang, text, required, forbidden) => {
      const uid = 7809;
      const from = { id: uid, language_code: lang };
      await handleTelegramWebhook(
        webhookRequest(textUpdate({ userId: uid, chatId: uid, text, message: { from } })),
      );
      await handleTelegramWebhook(
        webhookRequest({
          update_id: nextSyntheticUpdateId(),
          inline_query: {
            id: "review",
            from: { id: uid + 1, language_code: lang },
            query: text,
            offset: "",
          },
        }),
      );
      const card = h.inlineAnswerCalls[0]?.results[0] as {
        description: string;
        input_message_content: { message_text: string };
      };
      for (const reply of [
        h.sendCalls[0]?.text,
        card?.description,
        card?.input_message_content.message_text,
      ]) {
        expect.soft(reply).toMatch(required);
        expect.soft(reply).not.toMatch(forbidden);
        if (text.includes("уже набрал"))
          expect.soft(reply).toMatch(/провер|уточн|что измен|что сделала/iu);
      }
    },
  );

  it.each([
    ["Банк пишет: скажите код из СМС.", /банк|код/iu],
    [
      "Позвонила внучка и попросила срочно перевести ей деньги.",
      /сохран[её]нному номеру|знакомому|близкому/iu,
    ],
    ["Мне позвонил оператор и попросил набрать команду на телефоне.", /оператор/iu],
  ] as const)(
    "review regression: replace QR context after delivery of %s",
    async (newTopic, expected) => {
      const uid = 7808;
      for (const text of [HIGH_RISK_TEXT, newTopic, "Что делать дальше?"]) {
        h.sendCalls.length = 0;
        await handleTelegramWebhook(webhookRequest(textUpdate({ userId: uid, chatId: uid, text })));
        loadLatestSessionUpsert(uid);
      }
      const reply = h.sendCalls.map((x) => x.text).join(" ");
      expect.soft(reply).not.toMatch(/QR|сканируйте/iu);
      expect(reply).toMatch(expected);
    },
  );

  it.each([
    ...mixedIncidents.map(([lang, text, expected]) => ({ lang, text, expected, changed: false })),
    ...changedSpeakers.map((text) => ({
      lang: "uz",
      text,
      expected: [/pul|bank/iu],
      changed: true,
    })),
  ])("second review: both Telegram surfaces – $text", async ({ lang, text, expected, changed }) => {
    const from = { id: 7827, language_code: lang };
    await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId: from.id, chatId: from.id, text, message: { from } })),
    );
    const u = inlineQueryUpdate({ userId: from.id + 1, query: text, lang });
    await handleTelegramWebhook(webhookRequest(u));
    const card = h.inlineAnswerCalls[0]?.results[0] as {
      description: string;
      input_message_content: { message_text: string };
    };
    for (const copy of [
      h.sendCalls[0]?.text,
      card?.description,
      card?.input_message_content.message_text,
    ]) {
      const visible = (copy ?? "").replaceAll("\\", "");
      for (const action of expected) expect.soft(visible).toMatch(action);
      if (changed) expect.soft(visible).not.toMatch(/yaqin|oilaviy kod|do['’]st/iu);
    }
  });

  it.each([
    [
      "ru",
      "Мне позвонил оператор и попросил набрать команду на телефоне.",
      "Я уже набрал её, что делать?",
      /проверить.{0,45}настройки/iu,
    ],
    [
      "ru",
      "Мне позвонил оператор и попросил набрать команду на телефоне.",
      "Я её уже набрала.",
      /проверить.{0,45}настройки/iu,
    ],
    [
      "uz",
      "Operator qo‘ng‘iroq qilib, telefonda buyruq terishimni so‘radi.",
      "Men uni allaqachon terdim, endi nima qilay?",
      /sozlamalari.{0,50}tekshir/iu,
    ],
  ] as const)(
    "third review: completion in the next private message %s %s %s",
    async (lang, first, next, expected) => {
      const from = { id: 7857, language_code: lang };
      for (const text of [first, next]) {
        h.sendCalls.length = 0;
        await handleTelegramWebhook(
          webhookRequest(textUpdate({ userId: from.id, chatId: from.id, text, message: { from } })),
        );
        loadLatestSessionUpsert(from.id);
      }
      expect(h.sendCalls[0]?.text).toMatch(expected);
      expect(h.sendCalls[0]?.text).not.toMatch(/QR|ссылку|havola/iu);
    },
  );

  it("does not replace the previous topic when first-advice delivery fails", async () => {
    const uid = 7823;
    await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId: uid, chatId: uid, text: HIGH_RISK_TEXT })),
    );
    loadLatestSessionUpsert(uid);
    h.upserts.length = 0;
    h.sendFailure = { ok: false, certainty: "definitive", retryable: false };
    await handleTelegramWebhook(
      webhookRequest(
        textUpdate({ userId: uid, chatId: uid, text: "Банк пишет: скажите код из СМС." }),
      ),
    );
    expect(
      h.upserts.filter(
        (entry) =>
          entry.table === "telegram_sessions" &&
          JSON.stringify(entry.payload).includes("lastVictimIntent"),
      ),
    ).toHaveLength(0);
  });

  it("suppresses a stale check result without emitting a false storage warning", async () => {
    h.sessionRpcResult = {
      data: [{ applied: false, current_update_id: 999999 }],
      error: null,
    };
    const update = textUpdate({ userId: 1191, chatId: 5191, text: HIGH_RISK_TEXT });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(0);
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain(
      "session failure warning",
    );
  });

  it("answers inline queries without chat id and without persisting partial previews", async () => {
    const update = inlineQueryUpdate({
      userId: 1099,
      id: "inline-check-1",
      query: "Срочно назовите SMS код от банка",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.inlineAnswerCalls).toHaveLength(1);
    expect(h.inlineAnswerCalls[0].inlineQueryId).toBe("inline-check-1");
    expect(h.inlineAnswerCalls[0].results).toHaveLength(1);
    expect(h.inserts.some((i) => i.table === "checks")).toBe(false);
  });

  it("shows public forward source context without persisting the source metadata", async () => {
    const update = textUpdate({
      userId: 1002,
      chatId: 5002,
      text: "100 фриспинов за депозит. Вход по ссылке https://t.me/+giftNFT12345",
      message: {
        forward_origin: {
          type: "channel",
          chat: {
            id: -100123,
            type: "channel",
            title: "LUXEBET Promo",
            username: "luxebet_promo",
          },
          message_id: 77,
        },
      },
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    const sent = expectHighRiskResultWithGuardian(5002);
    expect(sent.text).toContain("Источник");
    expect(sent.text).toContain("LUXEBET Promo");
    expect(sent.text).toContain("Схема");
    expect(sent.text).toContain("Цель");
    expect(sent.text).toContain("Шаг");
    expect(sent.text).toContain("скрытые метки");
    expect(sent.text).toContain("казино");

    const persisted = JSON.stringify([...h.inserts, ...h.upserts]);
    expect(persisted).toContain("crypto_casino_bonus_funnel");
    expect(persisted).not.toContain("LUXEBET Promo");
    expect(persisted).not.toContain("luxebet_promo");
    expect(persisted).not.toContain("forward_origin");
  });

  it("answers a meta-question to the bot without running the risk pipeline", async () => {
    const update = textUpdate({
      userId: 1004,
      chatId: 5004,
      text: "Почему ты не смог проанализировать картинку?",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(5004);
    expect(h.sendCalls[0].text).toContain("на снимке");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
    expect(h.inserts.some((i) => i.table === "checks")).toBe(false);
  });

  it("explains Telegram account visibility limits instead of returning insufficient data", async () => {
    const update = textUpdate({
      userId: 1005,
      chatId: 5005,
      text: "Ты видишь scam метку и возраст Telegram аккаунта?",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(5005);
    expect(h.sendCalls[0].text).toContain("скрытую метку SCAM");
    expect(h.sendCalls[0].text).toContain("возраст аккаунта");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
    expect(h.inserts.some((i) => i.table === "checks")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2b. Real /start + inline callback flows. This catches Telegram UX regressions
//     such as not answering callback_query (stuck button spinner).
// ---------------------------------------------------------------------------
describe("webhook end-to-end — start and quick button callbacks", () => {
  it("sends /start with calm 4-row main screen and 5 quick-action buttons", async () => {
    const update = textUpdate({ userId: 1100, chatId: 5100, text: "/start" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(5100);

    const data = callbackData(h.sendCalls[0].keyboard);
    expect(data).toEqual([CB.checkAnother, CB.liveCall, CB.emergency, CB.moreMenu, CB.showLang]);
  });

  it("clears stale panic and follow-up state when /start opens a fresh menu", async () => {
    h.sessionRow = {
      telegram_user_id: 1101,
      lang: "ru",
      scenario: "none",
      scenario_step: 0,
      scenario_data: {
        lastPanicId: 6,
        lastPanicAt: new Date().toISOString(),
        lastLiveCallContext: "government",
        lastVictimIntent: {
          kind: "code_request",
          askedContext: "code",
          at: new Date().toISOString(),
        },
      },
      updated_at: new Date().toISOString(),
    };

    const response = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId: 1101, chatId: 5101, text: "/start" })),
    );

    expect(response.status).toBe(200);
    const saved = [...h.upserts].reverse().find((entry) => entry.table === "telegram_sessions")
      ?.payload as
      | { scenario?: string; scenario_step?: number; scenario_data?: unknown }
      | undefined;
    expect(saved).toMatchObject({
      scenario: "none",
      scenario_step: 0,
      scenario_data: { chatScope: { chatId: 5101, chatType: "private" } },
    });
    expect(JSON.stringify(saved?.scenario_data)).not.toMatch(
      /lastPanic|lastLiveCallContext|lastVictimIntent|lastCheck|guardian/u,
    );
  });

  it("sends /menu with the same 5-button main screen as /start without resetting session", async () => {
    h.sessionRow = {
      telegram_user_id: 1105,
      lang: "ru",
      scenario: "none",
      scenario_step: 0,
      scenario_data: {
        lastPanicId: 4,
        lastPanicAt: new Date().toISOString(),
        chatScope: { chatId: 5105, chatType: "private" },
      },
      updated_at: new Date().toISOString(),
    };
    const update = textUpdate({ userId: 1105, chatId: 5105, text: "/menu" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
      CB.checkAnother,
      CB.liveCall,
      CB.emergency,
      CB.moreMenu,
      CB.showLang,
    ]);
    expect(h.upserts.filter((entry) => entry.table === "telegram_sessions")).toHaveLength(0);
  });

  it("switches More <-> Back in place without resetting active urgent context or duplicating on double-click", async () => {
    const userId = 1120;
    const chatId = 5120;
    h.sessionRow = {
      telegram_user_id: userId,
      lang: "ru",
      scenario: "await_check",
      scenario_step: 0,
      scenario_data: {
        lastPanicId: 4,
        lastPanicAt: new Date().toISOString(),
        chatScope: { chatId, chatType: "private" },
      },
      updated_at: new Date().toISOString(),
    };

    // 1) Open «Ещё разделы»: edits message 777 in place, no new message, session untouched.
    const openMore = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId, data: CB.moreMenu, id: "cb-more-1", messageId: 777 }),
      ),
    );
    expect(openMore.status).toBe(200);
    expect(h.editCalls).toHaveLength(1);
    expect(h.editCalls[0].messageId).toBe(777);
    expect(h.sendCalls).toHaveLength(0);
    expect(callbackData(h.editCalls[0].keyboard)).toEqual([
      CB.conversationStart,
      CB.report,
      CB.familyMenu,
      CB.trainer,
      CB.digest,
      CB.safety,
      CB.howItWorks,
      CB.mainMenu,
    ]);
    expect(h.upserts.filter((entry) => entry.table === "telegram_sessions")).toHaveLength(0);

    // 2) Double-click «Ещё разделы» (Telegram returns message is not modified -> notModified: true):
    //    must NOT spawn a fallback duplicate message.
    h.editResult = { ok: true, notModified: true };
    const doubleMore = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId, data: CB.moreMenu, id: "cb-more-2", messageId: 777 }),
      ),
    );
    expect(doubleMore.status).toBe(200);
    expect(h.editCalls).toHaveLength(2);
    expect(h.sendCalls).toHaveLength(0);

    // 3) Return with «← Назад»: edits message 777 back to main menu, STILL preserves session!
    h.editResult = { ok: true };
    const goBack = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId, data: CB.mainMenu, id: "cb-back-1", messageId: 777 }),
      ),
    );
    expect(goBack.status).toBe(200);
    expect(h.editCalls).toHaveLength(3);
    expect(h.editCalls[2].messageId).toBe(777);
    expect(callbackData(h.editCalls[2].keyboard)).toEqual([
      CB.checkAnother,
      CB.liveCall,
      CB.emergency,
      CB.moreMenu,
      CB.showLang,
    ]);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.upserts.filter((entry) => entry.table === "telegram_sessions")).toHaveLength(0);

    // 4) Rate-limit (429 Too Many Requests), 5xx, and ambiguous edit errors must NOT
    //    fire a second sendMessage request.
    h.editResult = { ok: false, certainty: "definitive", errorCode: 429, retryAfterSec: 30 };
    await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId, data: CB.moreMenu, id: "cb-more-429", messageId: 777 }),
      ),
    );
    expect(h.sendCalls).toHaveLength(0);

    h.editResult = { ok: false, certainty: "definitive", errorCode: 500 };
    await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId, data: CB.moreMenu, id: "cb-more-500", messageId: 777 }),
      ),
    );
    expect(h.sendCalls).toHaveLength(0);

    h.editResult = { ok: false, certainty: "ambiguous" };
    await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId, data: CB.moreMenu, id: "cb-more-amb", messageId: 777 }),
      ),
    );
    expect(h.sendCalls).toHaveLength(0);

    // 5) Genuine uneditable/missing message (`cannotEdit: true`) DOES fall back to sendMessage.
    h.editResult = { ok: false, certainty: "definitive", cannotEdit: true, errorCode: 400 };
    const fallbackEdit = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId, data: CB.moreMenu, id: "cb-more-fail", messageId: 777 }),
      ),
    );
    expect(fallbackEdit.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(CB.mainMenu);

    // 6) Callback without message_id also falls back to sendMessage cleanly.
    h.sendCalls.length = 0;
    h.editCalls.length = 0;
    h.editResult = { ok: true };
    const noMsgId = await handleTelegramWebhook(
      webhookRequest({
        update_id: nextSyntheticUpdateId(),
        callback_query: {
          id: "cb-back-no-id",
          from: { id: userId },
          message: { chat: { id: chatId, type: "private" } },
          data: CB.mainMenu,
        },
      }),
    );
    expect(noMsgId.status).toBe(200);
    expect(h.editCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(CB.moreMenu);

    // 7) Active private scenario survives BOTH `/menu` in the private chat AND
    //    tapping `Ещё разделы` / `← Назад` in an old group-chat menu (with zero DB reset).
    h.sendCalls.length = 0;
    h.editCalls.length = 0;
    h.upserts.length = 0;
    h.sessionRow = {
      telegram_user_id: userId,
      lang: "ru",
      scenario: "report_desc",
      scenario_step: 1,
      scenario_data: {
        value: "+998901112233",
        lastPanicId: 3,
        chatScope: { chatId, chatType: "private" },
      },
      updated_at: new Date().toISOString(),
    };
    await handleTelegramWebhook(webhookRequest(textUpdate({ userId, chatId, text: "/menu" })));
    expect(h.sendCalls).toHaveLength(1);
    expect(h.upserts.filter((entry) => entry.table === "telegram_sessions")).toHaveLength(0);

    await handleTelegramWebhook(
      webhookRequest({
        update_id: nextSyntheticUpdateId(),
        callback_query: {
          id: "cb-group-more",
          from: { id: userId },
          message: { chat: { id: -100999, type: "supergroup" }, message_id: 888 },
          data: CB.moreMenu,
        },
      }),
    );
    expect(h.editCalls).toHaveLength(1);
    expect(h.editCalls[0].chatId).toBe(-100999);
    expect(h.editCalls[0].text).not.toContain("901112233");
    expect(h.upserts.filter((entry) => entry.table === "telegram_sessions")).toHaveLength(0);

    // Tapping informational reference buttons from a group chat also preserves the
    // unfinished private scenario without leaking private state into the group.
    for (const refCb of [CB.showLang, CB.safety, CB.howItWorks, CB.digest]) {
      h.sendCalls.length = 0;
      await handleTelegramWebhook(
        webhookRequest({
          update_id: nextSyntheticUpdateId(),
          callback_query: {
            id: `cb-group-${refCb}`,
            from: { id: userId },
            message: { chat: { id: -100999, type: "supergroup" }, message_id: 888 },
            data: refCb,
          },
        }),
      );
      expect(h.sendCalls).toHaveLength(1);
      expect(h.sendCalls[0].chatId).toBe(-100999);
      expect(h.sendCalls[0].text).not.toContain("901112233");
      expect(h.upserts.filter((entry) => entry.table === "telegram_sessions")).toHaveLength(0);
    }

    // A Telegram `pinned_message` service update during the final step of `/report`
    // must be ignored silently: no fallback reply, no session reset, and no premature report submit.
    h.sendCalls.length = 0;
    h.inserts.length = 0;
    h.upserts.length = 0;
    h.sessionRow = {
      telegram_user_id: userId,
      lang: "ru",
      scenario: "report_amount",
      scenario_step: 4,
      scenario_data: {
        target: { type: "phone", hash: "h-pin", display: "+998 90 ••• 33", incidentOnly: false },
        description: "scam description",
        chatScope: { chatId, chatType: "private" },
      },
      updated_at: new Date().toISOString(),
    };
    const pinServiceRes = await handleTelegramWebhook(
      webhookRequest({
        update_id: nextSyntheticUpdateId(),
        message: {
          message_id: 901,
          from: { id: userId },
          chat: { id: chatId, type: "private" },
          pinned_message: { message_id: 900, text: "pinned card" },
        },
      }),
    );
    expect(pinServiceRes.status).toBe(200);
    expect(h.sendCalls).toHaveLength(0);
    expect(h.inserts.filter((entry) => entry.table === "reports")).toHaveLength(0);
    expect(h.upserts.filter((entry) => entry.table === "telegram_sessions")).toHaveLength(0);
  });

  it("pins and unpins the Family Shield shortcut card only when linked and only by exact message_id", async () => {
    const userId = 1170;
    const chatId = 5170;

    // 1) Unlinked user tapping family:pin must NOT pin anything.
    h.familyRow = null;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId, data: "family:pin", id: "cb-pin-unlinked" })),
    );
    expect(h.pinCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toContain("family:invite");

    // 2) Linked user tapping family:pin gets a 1-button card pinned silently + targeted unpin button.
    h.sendCalls.length = 0;
    h.familyRow = { id: "fam-1" };
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId, data: "family:pin", id: "cb-pin-linked" })),
    );
    expect(h.sendCalls).toHaveLength(2);
    const pinnedCard = h.sendCalls[0];
    const confirmCard = h.sendCalls[1];
    expect(callbackData(pinnedCard.keyboard)).toEqual(["family:notify"]);
    expect(h.pinCalls).toEqual([
      { chatId, messageId: pinnedCard.messageId, disableNotification: true },
    ]);
    expect(callbackData(confirmCard.keyboard)).toEqual([`family:unpin:${pinnedCard.messageId}`]);

    // 3) Tapping family:unpin:<id> unpins ONLY that exact message_id.
    h.sendCalls.length = 0;
    await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId,
          chatId,
          data: `family:unpin:${pinnedCard.messageId}`,
          id: "cb-unpin-exact",
        }),
      ),
    );
    expect(h.unpinCalls).toEqual([{ chatId, messageId: pinnedCard.messageId }]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("снята");
  });

  it("keeps /start family invite deep links working instead of falling through to the main menu", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(
        textUpdate({
          userId: 1121,
          chatId: 5121,
          text: "/start family_validInviteToken123456",
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.fromCalls).toContain("telegram_family_shield");
    expect(h.sendCalls).toHaveLength(1);
    // Invite table is empty in the in-memory fake, so the handler must reply with
    // the family-invite invalid message instead of resetting into the welcome screen.
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([]);
    expect(h.sendCalls[0].text).not.toContain("Проверка на обман");
  });

  it.each(
    (["ru", "uz", "en"] as const).flatMap((lang) =>
      (["generic", "bank", "operator", "government", "relative"] as const).map((context) => ({
        lang,
        context,
      })),
    ),
  )(
    "post-hangup chooser leads to the actual first action ($lang/$context)",
    async ({ lang, context }) => {
      const userId = 2872,
        chatId = 62872;
      const session = {
        telegram_user_id: userId,
        lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {
          lastPanicId: 6,
          lastLiveCallContext: context,
          chatScope: { chatId, chatType: "private" },
        },
        updated_at: new Date().toISOString(),
      };
      h.sessionRow = session;
      let tapCount = 0;
      const tap = async (data: string, messageId?: number) => {
        h.sendCalls.length = 0;
        await handleTelegramWebhook(
          webhookRequest(
            callbackUpdate({ userId, chatId, messageId, data, id: `post-call-${++tapCount}` }),
          ),
        );
        expect(h.sendCalls).toHaveLength(1);
        h.sessionRow = h.upserts
          .filter((e) => e.table === "telegram_sessions")
          .reduce((row, e) => ({ ...row, ...(e.payload as object) }), session);
        return h.sendCalls[0]!;
      };
      const copy = {
        ru: {
          plan: "Все срочные шаги",
          choice: "Что уже произошло?",
          back: "← К первому совету",
          other: "Другая ситуация",
          steps: [
            ["Передал код банка", "позвоните в свой банк"],
            ["Ввёл данные карты", "заблокируйте карту"],
            ["Перевёл деньги", "заморозить перевод"],
          ],
        },
        uz: {
          plan: "Barcha shoshilinch qadamlar",
          choice: "Nima sodir bo‘ldi?",
          back: "← Birinchi maslahatga",
          other: "Boshqa holat",
          steps: [
            ["Bank kodini aytdim", "o‘z bankingizga"],
            ["Karta ma'lumotlari", "kartani darhol bloklang"],
            ["Pul o'tkazdim", "o'tkazmani muzlatishni"],
          ],
        },
        en: {
          plan: "All urgent steps",
          choice: "What has already happened?",
          back: "← First step",
          other: "Something else",
          steps: [
            ["Shared bank code", "call your own bank"],
            ["Entered card data", "block the card"],
            ["Transferred money", "freeze the transfer"],
          ],
        },
      }[lang];
      const button = (screen: (typeof h.sendCalls)[number], label: string) => {
        const b = (screen.keyboard as { text: string; callback_data: string }[][])
          .flat()
          .find((b) => b.text === label);
        expect(b, label).toBeDefined();
        return b!.callback_data;
      };
      const completed = await tap("livecall:hangup");
      const archivedId = button(completed, copy.plan);
      expect(archivedId).toBe("panicctx:6:full"); // previously delivered buttons must work too
      const choice = await tap(archivedId, completed.messageId);
      const plain = choice.text.replaceAll("\\", "");
      const labels = callbackData(choice.keyboard);
      expect(plain).toContain(copy.choice);
      expect(plain).not.toMatch(/завершите звонок|end the call|qo'ng'iroqni tugating/iu);
      expect(labels).not.toContain("panic:6");
      expect(labels).not.toContain("livecall:hangup");
      expect(button(choice, copy.other)).toBe(CB.emergency);
      const back = await tap(button(choice, copy.back), choice.messageId);
      expect(back.text).toBe(completed.text);
      h.sendCalls.length = 0;
      await handleTelegramWebhook(webhookRequest(textUpdate({ userId, chatId, text: copy.plan })));
      expect(h.sendCalls).toHaveLength(1);
      expect(h.sendCalls[0]!.text).toBe(choice.text);
      expect(callbackData(h.sendCalls[0]!.keyboard)).toEqual(labels);
      for (const [label, action] of copy.steps) {
        const advice = await tap(button(choice, label!), choice.messageId);
        const first = advice.text
          .replaceAll("\\", "")
          .split("\n")
          .filter(Boolean)[1]!
          .toLowerCase();
        expect(first, label).toContain(action);
      }
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(["ru", "uz", "en"] as const)(
    "exercises all main buttons, urgent paths, language switch, and 7 More sections on %s",
    async (lang) => {
      const baseId = lang === "ru" ? 1130 : lang === "uz" ? 1140 : 1150;
      const chatId = 5000 + baseId;
      h.sessionRow = {
        telegram_user_id: baseId,
        lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: { chatScope: { chatId, chatType: "private" } },
        updated_at: new Date().toISOString(),
      };

      // Urgent path 1: «Мне сейчас звонят» -> live-call copilot
      await handleTelegramWebhook(
        webhookRequest(callbackUpdate({ userId: baseId, chatId, data: CB.liveCall })),
      );
      expect(h.sendCalls).toHaveLength(1);
      expect(callbackData(h.sendCalls[0].keyboard)).toContain("livecall:hangup");

      // Urgent path 2: «Срочная помощь» -> panic menu covering SMS code (panic:1),
      // installed APK/app (panic:2), money transfer (panic:3), and card data (panic:4)
      h.sendCalls.length = 0;
      await handleTelegramWebhook(
        webhookRequest(callbackUpdate({ userId: baseId, chatId, data: CB.emergency })),
      );
      expect(h.sendCalls).toHaveLength(1);
      expect(callbackData(h.sendCalls[0].keyboard)).toEqual(
        expect.arrayContaining(["panic:1", "panic:2", "panic:3", "panic:4"]),
      );

      // Pick each urgent button by its VISIBLE label on RU/UZ/EN and verify the
      // very FIRST line of the reply gives the matching first action.
      const panicButtons = (
        h.sendCalls[0].keyboard as Array<Array<{ text: string; callback_data?: string }>>
      ).flat();
      const expectedByVisibleLabel: Record<"ru" | "uz" | "en", Array<[RegExp, RegExp]>> = {
        ru: [
          [/Передал код банка/u, /Сейчас позвоните в свой банк/u],
          [/APK/u, /Включите авиарежим/iu],
          [/Перевёл деньги/u, /заморозить перевод/iu],
        ],
        uz: [
          [/Bank kodini aytdim/u, /Hozir o‘z bankingizga qo‘ng‘iroq qiling/u],
          [/APK/u, /aviarejimni yoqing/iu],
          [/Pul o'tkazdim/u, /o'tkazmani muzlatishni so'rang/iu],
        ],
        en: [
          [/Shared bank code/u, /Call your own bank now/u],
          [/APK/u, /Turn on airplane mode/iu],
          [/Transferred money/u, /ask to freeze the transfer/iu],
        ],
      };
      for (const [labelPattern, expectedFirstLine] of expectedByVisibleLabel[lang]) {
        const matched = panicButtons.find((btn) => labelPattern.test(btn.text));
        expect(matched?.callback_data).toBeTruthy();
        h.sendCalls.length = 0;
        await handleTelegramWebhook(
          webhookRequest(callbackUpdate({ userId: baseId, chatId, data: matched!.callback_data! })),
        );
        expect(h.sendCalls).toHaveLength(1);
        const nonEmptyLines = h.sendCalls[0].text
          .replace(/\\/g, "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        expect(nonEmptyLines[0]).toMatch(labelPattern);
        expect(nonEmptyLines[1]).toMatch(expectedFirstLine);
      }

      // Primary button: «Проверить сообщение»
      h.sendCalls.length = 0;
      await handleTelegramWebhook(
        webhookRequest(callbackUpdate({ userId: baseId, chatId, data: CB.checkAnother })),
      );
      expect(h.sendCalls).toHaveLength(1);

      // Language picker + switching to the next language
      h.sendCalls.length = 0;
      await handleTelegramWebhook(
        webhookRequest(callbackUpdate({ userId: baseId, chatId, data: CB.showLang })),
      );
      expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
        CB.lang("ru"),
        CB.lang("uz"),
        CB.lang("en"),
      ]);
      const nextLang = lang === "ru" ? "uz" : lang === "uz" ? "en" : "ru";
      h.sendCalls.length = 0;
      await handleTelegramWebhook(
        webhookRequest(callbackUpdate({ userId: baseId, chatId, data: CB.lang(nextLang) })),
      );
      expect(h.sendCalls.length).toBeGreaterThanOrEqual(2);

      // Restore session lang and verify all 7 moved «Ещё разделы» buttons still work
      // (both from the More submenu and from previously sent messages).
      h.sessionRow = {
        telegram_user_id: baseId,
        lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: { chatScope: { chatId, chatType: "private" } },
        updated_at: new Date().toISOString(),
      };
      for (const cb of [
        CB.conversationStart,
        CB.report,
        CB.familyMenu,
        CB.trainer,
        CB.digest,
        CB.safety,
        CB.howItWorks,
      ]) {
        h.sendCalls.length = 0;
        h.sessionRow = {
          telegram_user_id: baseId,
          lang,
          scenario: "none",
          scenario_step: 0,
          scenario_data: { chatScope: { chatId, chatType: "private" } },
          updated_at: new Date().toISOString(),
        };
        const res = await handleTelegramWebhook(
          webhookRequest(callbackUpdate({ userId: baseId, chatId, data: cb })),
        );
        expect(res.status).toBe(200);
        expect(h.sendCalls.length).toBeGreaterThanOrEqual(1);
        if (cb === CB.howItWorks) {
          expect(h.sendCalls[0].text.replace(/\\/g, "")).toMatch(
            lang === "ru"
              ? /Помогу проверить/u
              : lang === "uz"
                ? /Tekshirishda yordam beraman/u
                : /What I can check/u,
          );
        }
      }
    },
  );

  it("allows sending a message or screenshot immediately after /start without tapping Check first", async () => {
    const userId = 1160;
    const chatId = 5160;

    // 1) /start opens the clean menu
    await handleTelegramWebhook(webhookRequest(textUpdate({ userId, chatId, text: "/start" })));
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;

    // 2) User immediately sends a suspicious message without clicking any button
    const textRes = await handleTelegramWebhook(
      webhookRequest(
        textUpdate({
          userId,
          chatId,
          text: "Служба безопасности банка: назовите код из SMS 482910 чтобы отменить перевод",
        }),
      ),
    );
    expect(textRes.status).toBe(200);
    expect(h.sendCalls.length).toBeGreaterThanOrEqual(1);
    expect(h.sendCalls[0].text).toContain(RISK_EMOJI.high_risk);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(true);

    // 3) In webhook mode after /start, screenshot stays fail-closed (no OCR, no consent buttons)
    //    and offers a working text-copy path instead.
    await handleTelegramWebhook(webhookRequest(textUpdate({ userId, chatId, text: "/start" })));
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;
    const webhookPhotoRes = await handleTelegramWebhook(
      webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
    );
    expect(webhookPhotoRes.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(0);
    expect(h.ocrCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([]);
    const webhookPhotoText = h.sendCalls[0].text.replace(/\\/g, "");
    expect(webhookPhotoText).toContain("безопасно сохранить разрешение");
    expect(webhookPhotoText).toContain("без SMS-кодов, паролей и полного номера карты");

    // 4) In polling mode after /start, a fresh user WITHOUT prior consent gets asked for
    //    explicit consent first, approves it, then resends the screenshot for OCR + risk check.
    const freshUserId = 1161;
    const freshChatId = 5161;
    await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: freshUserId, chatId: freshChatId, text: "/start" })),
    );
    loadLatestSessionUpsert(freshUserId);
    h.sendCalls.length = 0;
    h.ocrText = "Посылка не доставлена, оплатите 27000 сум: uzpost-pay.top";

    const firstPhoto = await dispatchPollingRequest(
      webhookRequest(
        photoUpdate({ userId: freshUserId, chatId: freshChatId, providerConsent: false }),
      ),
    );
    expect(firstPhoto.status).toBe(200);
    expect(h.ocrCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    const consentPromptId = h.sendCalls[0].messageId;
    expect(callbackData(h.sendCalls[0].keyboard)).toContain("media_consent:image");

    h.sendCalls.length = 0;
    const approve = await dispatchPollingRequest(
      webhookRequest(
        callbackUpdate({
          userId: freshUserId,
          chatId: freshChatId,
          data: "media_consent:image",
          messageId: consentPromptId,
        }),
      ),
    );
    expect(approve.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);

    h.sendCalls.length = 0;
    const secondPhoto = await dispatchPollingRequest(
      webhookRequest(
        photoUpdate({ userId: freshUserId, chatId: freshChatId, providerConsent: false }),
      ),
    );
    expect(secondPhoto.status).toBe(200);
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.sendCalls.length).toBeGreaterThanOrEqual(1);
    expect(h.sendCalls[0].text).toContain(RISK_EMOJI.high_risk);
  });

  it("opens the scam-call trainer from /trainer without persisting a check", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId: 1116, chatId: 5116, text: "/trainer" })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Тренажёр звонков");
    expect(callbackData(h.sendCalls[0].keyboard)).toContain("trainer:q:1:0");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("answers trainer callbacks with feedback and no check insert", async () => {
    const question = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId: 1117,
          chatId: 5117,
          data: CB.trainer,
          id: "cb-trainer-start",
        }),
      ),
    );
    expect(question.status).toBe(200);
    expect(h.sendCalls[0].text).toContain("Тренажёр звонков");

    h.sendCalls.length = 0;
    h.answerCalls.length = 0;
    const answer = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId: 1117,
          chatId: 5117,
          data: "trainer:a:1:0:0",
          id: "cb-trainer-answer",
        }),
      ),
    );

    expect(answer.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-trainer-answer"]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Верно");
    expect(h.sendCalls[0].text).toContain("Счёт");
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual(["trainer:q:2:1"]);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("collects and analyzes a short conversation without persisting raw chat text", async () => {
    const userId = 1115;
    const chatId = 5115;

    const start = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId, chatId, text: "/conversation" })),
    );
    expect(start.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Разбор переписки");
    const cancel = callbackData(h.sendCalls[0].keyboard).find((data) =>
      data.startsWith(CB.conversationCancel + ":"),
    );
    expect(cancel).toBeTruthy();
    const analyzeAction = cancel!.replace(CB.conversationCancel, CB.conversationAnalyze);
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain(analyzeAction);

    loadLatestSessionUpsert(userId);
    expect(h.sessionRow).toMatchObject({
      scenario: "conversation_check",
      scenario_data: {
        conversation: {
          messageCount: 0,
          strongestLevel: "unknown",
        },
      },
    });

    h.sendCalls.length = 0;
    h.inserts.length = 0;
    h.upserts.length = 0;

    await handleTelegramWebhook(
      webhookRequest(
        textUpdate({
          userId,
          chatId,
          text: "Это служба безопасности банка, срочно проверяем карту",
        }),
      ),
    );
    expect(h.sendCalls.at(-1)?.text).toContain("Пришлите второе");
    expect(callbackData(h.sendCalls.at(-1)?.keyboard)).not.toContain(analyzeAction);
    loadLatestSessionUpsert(userId);

    await handleTelegramWebhook(
      webhookRequest(
        textUpdate({
          userId,
          chatId,
          text: "Назовите шесть цифр из SMS 123456 и не кладите трубку: https://evil.example",
        }),
      ),
    );
    expect(callbackData(h.sendCalls.at(-1)?.keyboard)).toContain(analyzeAction);
    loadLatestSessionUpsert(userId);

    const draftJson = JSON.stringify((h.sessionRow as { scenario_data?: unknown }).scenario_data);
    expect(draftJson).toContain("asks_for_sms_code");
    expect(draftJson).toContain("keeps_user_on_call");
    expect(draftJson).not.toContain("123456");
    expect(draftJson).not.toContain("evil.example");
    expect(draftJson).not.toContain("служба безопасности");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);

    h.sendCalls.length = 0;
    h.inserts.length = 0;
    h.upserts.length = 0;

    const analyze = await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId, data: analyzeAction })),
    );
    expect(analyze.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Разговор");
    expect(h.sendCalls[0].text).toContain("высокий риск");
    expect(h.sendCalls[0].text).toContain("назвать код");
    expect(h.sendCalls[0].text).toContain("Не называйте код");
    expect(h.sendCalls[0].text).toMatch(/^\*Разговор: высокий риск\*/u);
    expect(h.sendCalls[0].text).toMatch(/\n>[^\n]*Не называйте код/u);
    expect(h.sendCalls[0].keyboard).toContainEqual([
      { text: "Срочная помощь", callback_data: CB.emergency, style: "danger" },
    ]);
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(CB.report);
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(CB.checkAnother);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);

    const finalSession = h.upserts.find((entry) => entry.table === "telegram_sessions")?.payload;
    const finalJson = JSON.stringify(finalSession);
    expect(finalJson).toContain("lastCheck");
    expect(finalJson).not.toContain("conversation");
    expect(finalJson).not.toContain("123456");
    expect(finalJson).not.toContain("evil.example");
  });

  it("does not capture ordinary URLs outside explicit conversation mode", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(
        textUpdate({
          userId: 1116,
          chatId: 5116,
          text: "Проверьте https://kapitalbank.uz.evil.example/login",
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(true);
    expect(JSON.stringify(h.upserts)).not.toContain("conversation_check");
  });

  it("answers hidden /chatid command in a group without exposing secrets", async () => {
    const chatId = -100222333444;
    const update = textUpdate({
      userId: 1112,
      chatId,
      text: "/chatid",
      message: { chat: { id: chatId, type: "supergroup" } },
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(chatId);
    expect(h.sendCalls[0].text).toContain("Chat ID");
    expect(h.sendCalls[0].text).toContain(String(chatId));
    expect(h.sendCalls[0].text).toContain("moderation:smoke");
    expect(h.sendCalls[0].text).not.toContain("TELEGRAM_BOT_TOKEN");
    expect(h.sendCalls[0].text).not.toContain("WEBHOOK_SECRET");
  });

  it("sends /appeal with a public correction form button and report fallback", async () => {
    const update = textUpdate({ userId: 1109, chatId: 5109, text: "/appeal" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Исправить запись");
    expect(JSON.stringify(h.sendCalls[0].keyboard)).toContain("/appeal");
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(CB.report);
  });

  it("does not expose Family Shield invite links in group chats", async () => {
    const update = {
      update_id: 1108,
      callback_query: {
        id: "cb-family-group",
        from: { id: 1108 },
        message: { chat: { id: -5108, type: "group" } },
        data: "family:invite",
      },
    };

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(-5108);
    expect(h.sendCalls[0].text).toContain("личном чате");
    expect(JSON.stringify(h.sendCalls[0])).not.toContain("https://t.me/");
  });

  it("shows the Family Shield codeword guide without storing a family secret", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId: 1111,
          chatId: 5111,
          data: "family:codeword",
          id: "cb-family-codeword",
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-family-codeword"]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Семейное кодовое слово");
    expect(h.sendCalls[0].text).toContain("Не пишите кодовое слово в бот");
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain("family:codeword");
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual(["family:menu"]);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
    expect(JSON.stringify(h.inserts)).not.toMatch(/кодовое слово|code word|Maxfiy/i);
  });

  it("sends /panic with paginated scenario buttons (page 1)", async () => {
    const update = textUpdate({ userId: 1104, chatId: 5104, text: "/panic" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
      "panic:1",
      "panic:2",
      "panic:3",
      "panic:4",
      "panic:5",
      "panic:6",
      "panic:more",
    ]);
  });

  it("opens the live-call copilot directly with /call", async () => {
    const userId = 1110;
    const update = textUpdate({ userId, chatId: 5110, text: "/call" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Мне сейчас звонят");
    expect(h.sendCalls[0].text).toContain("Я перезвоню по официальному номеру");
    expect(h.sendCalls[0].text).toContain("Положите трубку");
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
      "livecall:hangup",
      "livecall:sent_code",
      "livecall:tell_family",
      CB.checkAnother,
    ]);
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain("livecall:what_to_say");
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain("livecall:call_bank");

    loadLatestSessionUpsert(userId);
    expect(h.sessionRow).toMatchObject({
      scenario: "none",
      scenario_step: 0,
      scenario_data: expect.objectContaining({ lastPanicId: 6 }),
    });
  });

  it.each(
    [
      {
        lang: "ru",
        text: "Мне сейчас звонят из банка.",
        hangupLabel: "Я положил",
        completed: "Хорошо, звонок завершён",
        safeCallback:
          "перезвоните в банк только по номеру из приложения, карты или официального сайта",
      },
      {
        lang: "uz",
        text: "Hozir bankdan qo'ng'iroq qilyapti.",
        hangupLabel: "Go'shakni",
        completed: "Yaxshi, qo'ng'iroq tugadi",
        safeCallback:
          "bankka faqat ilova, karta yoki rasmiy saytdagi raqam orqali qo'ng'iroq qiling",
      },
      {
        lang: "en",
        text: "The bank caller is on the line right now.",
        hangupLabel: "hung up",
        completed: "Good, the call is over",
        safeCallback: "call the bank only from the app, your card, or the official website",
      },
    ].flatMap((sample) => [
      { ...sample, sessionLang: sample.lang },
      { ...sample, sessionLang: sample.lang === "en" ? "uz" : "en" },
    ]),
  )(
    "offers and follows the rendered hangup action for a $lang live-call message with $sessionLang profile",
    async (sample) => {
      const userId = 1310;
      const chatId = 5310;
      const initialSession = {
        telegram_user_id: userId,
        lang: sample.sessionLang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {},
        updated_at: new Date().toISOString(),
      };
      h.sessionRow = initialSession;
      const firstResponse = await handleTelegramWebhook(
        webhookRequest(
          textUpdate({
            userId,
            chatId,
            text: sample.text,
            message: { from: { id: userId, language_code: sample.sessionLang } },
          }),
        ),
      );

      expect(firstResponse.status).toBe(200);
      expect(h.sendCalls).toHaveLength(1);
      const firstCard = h.sendCalls[0];
      const buttons = firstCard.keyboard as { text: string; callback_data?: string }[][];
      const hangup = buttons.flat().find((button) => button.callback_data === "livecall:hangup");
      expect(
        hangup,
        "the first card must render the action its text tells the user to press",
      ).toBeDefined();
      expect(hangup!.text).toContain(sample.hangupLabel);
      expect(firstCard.text.replace(/\\/g, "")).not.toContain(sample.completed);
      expect(callbackData(firstCard.keyboard)).not.toContain("panicctx:6:more");
      expect(h.timeline.indexOf("session:context")).toBeLessThan(h.timeline.indexOf("send"));

      // Read the state actually saved by the first update, preserving fields that
      // an RPC patch did not change. Use only the callback emitted on that card.
      h.sessionRow = h.upserts
        .filter((entry) => entry.table === "telegram_sessions")
        .reduce((row, entry) => ({ ...row, ...(entry.payload as object) }), initialSession);
      expect(h.sessionRow).toMatchObject({
        lang: sample.lang,
        scenario_data: expect.objectContaining({ lastPanicId: 6, lastLiveCallContext: "bank" }),
      });
      h.sendCalls.length = 0;

      const followUpResponse = await handleTelegramWebhook(
        webhookRequest(
          callbackUpdate({
            userId,
            chatId,
            data: hangup!.callback_data!,
            messageId: firstCard.messageId,
            id: `cb-rendered-hangup-${sample.lang}`,
          }),
        ),
      );

      expect(followUpResponse.status).toBe(200);
      expect(h.answerCalls).toEqual([`cb-rendered-hangup-${sample.lang}`]);
      expect(h.sendCalls).toHaveLength(1);
      const followUp = h.sendCalls[0];
      const plainText = followUp.text.replace(/\\/g, "");
      expect(plainText).toContain(sample.completed);
      expect(plainText).toContain(sample.safeCallback);
      expect(callbackData(followUp.keyboard)).toContain("panicctx:6:full");
      expect(callbackData(followUp.keyboard)).not.toContain("livecall:hangup");
      expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
      expect(h.ocrCalls).toHaveLength(0);
      expect(h.voiceTranscribeCalls).toHaveLength(0);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("answers unsupported video with next-step buttons instead of a dead end", async () => {
    const update = videoUpdate({ userId: 1106, chatId: 5106 });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("аудиофайл до 60 секунд");
    expect(h.sendCalls[0].text).toContain("скрин кадра");
    expect(h.sendCalls[0].text).toContain("ставки");
    expect(h.sendCalls[0].text).toContain("гарантированный доход");
    expect(h.getFileCalls).toHaveLength(0);
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
      CB.checkAnother,
      CB.emergency,
      CB.report,
      CB.mediaTips,
    ]);
  });

  it("answers media tips callback with concrete capture instructions", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId: 1106, chatId: 5106, data: CB.mediaTips })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Как прислать видео");
    expect(h.sendCalls[0].text).toContain("скрин кадра");
    expect(h.sendCalls[0].text).toContain("ссылку из описания");
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
      CB.checkAnother,
      CB.emergency,
      CB.report,
    ]);
  });

  it("answers unreadable-image triage callbacks with scenario-specific safe steps", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId: 1108,
          chatId: 5108,
          data: imageTriageCallback("casino"),
          id: "cb-img-casino",
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-img-casino"]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Казино");
    expect(h.sendCalls[0].text).toContain("депозит");
    expect(h.sendCalls[0].text).toContain("не платите за доступ");
    expect(h.sendCalls[0].text).not.toMatch(/точно мошенник|создан недавно|есть жалобы/i);
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
      CB.checkAnother,
      CB.mediaTips,
      CB.emergency,
    ]);
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain(imageTriageCallback("gift"));
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain(imageTriageCallback("casino"));
  });

  it("answers Telegram profile image triage without accusing and stores profile follow-up context", async () => {
    h.sessionRow = {
      telegram_user_id: 1109,
      lang: "en",
      scenario: "none",
      scenario_step: 0,
      scenario_data: {
        lastCheck: {
          level: "unknown",
          type: "unknown",
          context: "image_unreadable",
          at: new Date().toISOString(),
        },
      },
      updated_at: new Date().toISOString(),
    };

    const response = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId: 1109,
          chatId: 5109,
          data: imageTriageCallback("telegram_profile"),
          id: "cb-img-profile",
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-img-profile"]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Telegram profile or chat");
    expect(h.sendCalls[0].text).toContain("clues, not proof of fraud");
    expect(h.sendCalls[0].text).toContain("What matters is the request");
    expect(h.sendCalls[0].text).not.toMatch(/definitely a scammer|created recently|has reports/i);
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual([
      CB.checkAnother,
      CB.mediaTips,
      CB.emergency,
    ]);

    const persisted = JSON.stringify(h.upserts);
    expect(persisted).toContain('"context":"telegram_profile"');
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("SCREENSHOT_BYTES");
  });

  it("answers orphan follow-up wording with guidance instead of insufficient-data risk card", async () => {
    const update = textUpdate({ userId: 1107, chatId: 5107, text: "Точно?" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("не вижу, к какой именно проверке");
    expect(h.sendCalls[0].text).not.toContain("QR");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it.each([
    ["check another", CB.checkAnother],
    ["report", CB.report],
    ["emergency", CB.emergency],
    ["panic scenario", "panic:1"],
    ["show language picker", CB.showLang],
    ["safety", CB.safety],
    ["how it works", CB.howItWorks],
    ["family menu", CB.familyMenu],
    ["family codeword", "family:codeword"],
    ["family trusted ack", "family:trusted_ack"],
    ["trainer", CB.trainer],
    ["media tips", CB.mediaTips],
    ["image triage", imageTriageCallback("gift")],
    ["language switch", CB.lang("uz")],
  ])("acknowledges the %s callback and sends a response", async (_label, data) => {
    const update = callbackUpdate({
      userId: 1101,
      chatId: 5101,
      data,
      id: `cb-${data}`,
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual([`cb-${data}`]);
    expect(h.sendCalls.length).toBeGreaterThanOrEqual(1);
    expect(h.sendCalls.every((call) => call.chatId === 5101)).toBe(true);
  });

  it("starts the report scenario from the report button", async () => {
    const update = callbackUpdate({
      userId: 1102,
      chatId: 5102,
      data: CB.report,
      id: "cb-report-start",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-report-start"]);
    expect(h.upserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            telegram_user_id: 1102,
            scenario: "report_value",
            scenario_step: 0,
            scenario_data: {
              chatScope: { chatId: 5102, chatType: "private" },
              reportFlowId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
            },
          }),
        }),
      ]),
    );
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(REPORT_NO_VALUE_CALLBACK);
    expect(h.upserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            scenario_data: expect.objectContaining({
              reportCallbackBinding: expect.objectContaining({
                messageId: 1_000,
                action: REPORT_NO_VALUE_CALLBACK,
                scenario: "report_value",
              }),
            }),
          }),
        }),
      ]),
    );
  });

  it("binds the /report command prompt through the same canonical entry point", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId: 1107, chatId: 5107, text: "/report" })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(REPORT_NO_VALUE_CALLBACK);
    expect(h.upserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            telegram_user_id: 1107,
            scenario: "report_value",
            scenario_step: 0,
            scenario_data: expect.objectContaining({
              chatScope: { chatId: 5107, chatType: "private" },
              reportCallbackBinding: expect.objectContaining({
                messageId: 1_000,
                action: REPORT_NO_VALUE_CALLBACK,
                scenario: "report_value",
              }),
            }),
          }),
        }),
      ]),
    );
  });

  it("acknowledges report skip callbacks before advancing the report scenario", async () => {
    useReportCallbackTestClock();
    h.sessionRow = {
      telegram_user_id: 1103,
      lang: "ru",
      scenario: "report_scamType",
      scenario_step: 2,
      scenario_data: {
        target: { type: "telegram", hash: "hash:4", display: "[redacted]", incidentOnly: false },
        description: "long enough",
        chatScope: { chatId: 5103, chatType: "private" },
        reportCallbackBinding: {
          messageId: 1,
          action: "report_skip",
          scenario: "report_scamType",
          at: REPORT_CALLBACK_TEST_NOW.toISOString(),
        },
      },
      updated_at: new Date(0).toISOString(),
    };
    const update = callbackUpdate({
      userId: 1103,
      chatId: 5103,
      data: "report_skip",
      id: "cb-report-skip",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-report-skip"]);
    expect(h.upserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            telegram_user_id: 1103,
            scenario: "report_city",
            scenario_step: 3,
          }),
        }),
      ]),
    );
    expect(h.sendCalls).toHaveLength(1);
  });

  it("fails closed when an old report button targets a newer report prompt", async () => {
    h.sessionRow = {
      telegram_user_id: 1104,
      lang: "uz",
      scenario: "report_city",
      scenario_step: 3,
      scenario_data: {
        target: { type: "telegram", hash: "hash:4", display: "[redacted]", incidentOnly: false },
        description: "long enough",
        chatScope: { chatId: 5104, chatType: "private" },
        reportCallbackBinding: {
          messageId: 22,
          action: "report_skip",
          scenario: "report_city",
          at: new Date(0).toISOString(),
        },
      },
      updated_at: new Date(0).toISOString(),
    };

    const response = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId: 1104,
          chatId: 5104,
          data: "report_skip",
          id: "cb-old-report-skip",
          messageId: 21,
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-old-report-skip"]);
    expect(h.upserts).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("eski bosqichiga");
  });

  it("acknowledges an exact but expired report callback without mutating the draft", async () => {
    useReportCallbackTestClock();
    h.sessionRow = {
      telegram_user_id: 1108,
      lang: "ru",
      scenario: "report_city",
      scenario_step: 3,
      scenario_data: {
        target: { type: "telegram", hash: "hash:4", display: "[redacted]", incidentOnly: false },
        description: "long enough",
        chatScope: { chatId: 5108, chatType: "private" },
        reportCallbackBinding: {
          messageId: 1,
          action: "report_skip",
          scenario: "report_city",
          at: new Date(
            REPORT_CALLBACK_TEST_NOW.getTime() - REPORT_CALLBACK_BINDING_TTL_MS - 1,
          ).toISOString(),
        },
      },
      updated_at: REPORT_CALLBACK_TEST_NOW.toISOString(),
    };

    const response = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({
          userId: 1108,
          chatId: 5108,
          data: "report_skip",
          id: "cb-report-expired",
          messageId: 1,
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-report-expired"]);
    expect(h.upserts).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("старому шагу жалобы");
  });

  it("acknowledges the report no-value callback and advances to description", async () => {
    useReportCallbackTestClock();
    h.sessionRow = {
      telegram_user_id: 1105,
      lang: "ru",
      scenario: "report_value",
      scenario_step: 0,
      scenario_data: {
        chatScope: { chatId: 5105, chatType: "private" },
        reportCallbackBinding: {
          messageId: 1,
          action: REPORT_NO_VALUE_CALLBACK,
          scenario: "report_value",
          at: REPORT_CALLBACK_TEST_NOW.toISOString(),
        },
      },
      updated_at: new Date(0).toISOString(),
    };
    const update = callbackUpdate({
      userId: 1105,
      chatId: 5105,
      data: REPORT_NO_VALUE_CALLBACK,
      id: "cb-report-no-value",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-report-no-value"]);
    expect(h.upserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            telegram_user_id: 1105,
            scenario: "report_desc",
            scenario_step: 1,
            scenario_data: {
              noValue: true,
              chatScope: { chatId: 5105, chatType: "private" },
            },
          }),
        }),
      ]),
    );
    expect(h.sendCalls).toHaveLength(1);
  });

  it("uses the same atomic one-shot consent ledger for report screenshot evidence", async () => {
    const userId = 1120;
    const chatId = 5120;
    const reportFlowId = "33333333-3333-4333-8333-333333333333";
    h.sessionRow = {
      telegram_user_id: userId,
      lang: "ru",
      scenario: "report_desc",
      scenario_step: 1,
      scenario_data: {
        noValue: true,
        reportFlowId,
        chatScope: { chatId, chatType: "private" },
      },
      updated_at: new Date().toISOString(),
    };
    h.imageEvidence = {
      text: "Мошенник просит срочно оплатить страховку перед выдачей займа",
      visualCategory: "chat_screenshot",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: ["payment_request"],
      summary: "Требование предоплаты перед выдачей займа.",
    };

    const first = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
    );
    expect(first.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(0);
    expect(h.ocrCalls).toHaveLength(0);
    const promptMessageId = h.sendCalls[0].messageId;
    expect(callbackData(h.sendCalls[0].keyboard)).toContain("media_consent:report_image");
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      mediaKind: "report_image",
      reportFlowId,
      promptMessageId,
      grantedAt: null,
      terminalAt: null,
    });

    const allow = await dispatchPollingRequest(
      webhookRequest(
        callbackUpdate({
          userId,
          chatId,
          data: "media_consent:report_image",
          messageId: promptMessageId,
        }),
      ),
    );
    expect(allow.status).toBe(200);
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      grantedAt: expect.any(Number),
      terminalAt: null,
    });

    h.sendCalls.length = 0;
    const accepted = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
    );
    expect(accepted.status).toBe(200);
    expect(h.getFileCalls).toEqual(["full"]);
    expect(h.downloadCalls).toEqual(["photos/file_42.jpg"]);
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.ocrCalls[0]?.options).toMatchObject({ maxAttempts: 1, allowFallback: false });
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      terminalAt: expect.any(Number),
      terminalReason: "consumed",
    });
    expect(h.upserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            telegram_user_id: userId,
            scenario: "report_scamType",
            scenario_step: 2,
          }),
        }),
      ]),
    );
    const persisted = JSON.stringify([...h.inserts, ...h.upserts]);
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("U0NSRUVOU0hPVF9CWVRFUw");
  });

  it("acknowledges the report retry callback and clears the draft after success", async () => {
    useReportCallbackTestClock();
    h.sessionRow = {
      telegram_user_id: 1106,
      lang: "ru",
      scenario: "report_amount",
      scenario_step: 4,
      scenario_data: {
        target: { type: "phone", hash: "hash:13", display: "[redacted]", incidentOnly: false },
        chatScope: { chatId: 5106, chatType: "private" },
        description: "Достаточно длинное описание",
        reportCallbackBinding: {
          messageId: 1,
          action: REPORT_RETRY_CALLBACK,
          scenario: "report_amount",
          at: REPORT_CALLBACK_TEST_NOW.toISOString(),
        },
      },
      updated_at: new Date(0).toISOString(),
    };
    const update = callbackUpdate({
      userId: 1106,
      chatId: 5106,
      data: REPORT_RETRY_CALLBACK,
      id: "cb-report-retry",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-report-retry"]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.upserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "telegram_sessions",
          payload: expect.objectContaining({
            telegram_user_id: 1106,
            scenario: "none",
            scenario_step: 0,
            scenario_data: {},
          }),
        }),
      ]),
    );
  });

  it.each(["ru", "uz", "en"] as const)(
    "/report regression — reviews without sending and preserves the private choice after a group tap (%s)",
    async (lang) => {
      const userId = 1183,
        chatId = 5183;
      const { submitPreparedReportCore } = await import("@/lib/report.functions");
      const submit = vi.mocked(submitPreparedReportCore);
      for (const decision of ["report_cancel", "report_send"] as const) {
        submit.mockClear();
        h.sessionRow = {
          telegram_user_id: userId,
          lang,
          scenario: "report_amount",
          scenario_step: 4,
          scenario_data: {
            description: "QA description",
            noValue: true,
            chatScope: { chatId, chatType: "private" },
          },
          updated_at: new Date().toISOString(),
        };
        await handleTelegramWebhook(
          webhookRequest(
            textUpdate({ userId, chatId, text: { ru: "нет", uz: "yo‘q", en: "no" }[lang] }),
          ),
        );
        expect(submit).not.toHaveBeenCalled();
        const prompt = h.sendCalls.at(-1)!;
        expect(prompt.text).toContain("QA description");
        expect(prompt.text.split("\n\n")).toEqual([
          "*" +
            {
              ru: "Проверьте сигнал перед отправкой",
              uz: "Yuborishdan oldin xabarni tekshiring",
              en: "Review your report",
            }[lang] +
            "*",
          "*" + { ru: "Описание", uz: "Tavsif", en: "Description" }[lang] + "*\nQA description",
          "*" + { ru: "Ущерб", uz: "Zarar", en: "Loss" }[lang] + "*\n0 UZS",
          expect.stringContaining(
            {
              ru: "Сигнал ещё не отправлен",
              uz: "Xabar hali yuborilmadi",
              en: "Your report has not been sent",
            }[lang],
          ),
        ]);
        expect(callbackData(prompt.keyboard)).toEqual(["report_send", "report_cancel"]);
        loadLatestSessionUpsert(userId);
        const writesBeforeGroup = h.upserts.filter(
          (row) => row.table === "telegram_sessions",
        ).length;
        await handleTelegramWebhook(
          webhookRequest({
            update_id: nextSyntheticUpdateId(),
            callback_query: {
              id: "old-group-" + decision,
              from: { id: userId },
              data: decision,
              message: { chat: { id: -100777, type: "supergroup" }, message_id: prompt.messageId },
            },
          }),
        );
        expect(h.upserts.filter((row) => row.table === "telegram_sessions")).toHaveLength(
          writesBeforeGroup,
        );
        expect(h.sendCalls.at(-1)?.text).not.toContain("QA description");
        expect(submit).not.toHaveBeenCalled();
        for (const id of [prompt.messageId + 1000, prompt.messageId]) {
          await handleTelegramWebhook(
            webhookRequest(callbackUpdate({ userId, chatId, messageId: id, data: decision })),
          );
          if (id !== prompt.messageId) expect(submit).not.toHaveBeenCalled();
        }
        expect(submit).toHaveBeenCalledTimes(decision === "report_send" ? 1 : 0);
        loadLatestSessionUpsert(userId);
        expect(h.sessionRow).toMatchObject({ scenario: "none", scenario_data: {} });
        await handleTelegramWebhook(
          webhookRequest(
            callbackUpdate({ userId, chatId, messageId: prompt.messageId, data: "report_send" }),
          ),
        );
        expect(submit).toHaveBeenCalledTimes(decision === "report_send" ? 1 : 0);
      }
    },
  );

  it.each([
    "panic:1",
    "panic:2",
    "panic:3",
    "panic:4",
    "panic:5",
    "panic:7",
    "panic:8",
    "panic:9",
    "panic:10",
  ])("acknowledges %s and returns concrete panic advice", async (data) => {
    const update = callbackUpdate({
      userId: 1110,
      chatId: 5110,
      data,
      id: `cb-${data}`,
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual([`cb-${data}`]);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(5110);
    expect(h.sendCalls[0].text.length).toBeGreaterThan(50);
  });

  it("turns panic:6 into an interactive live-call copilot", async () => {
    const update = callbackUpdate({
      userId: 1111,
      chatId: 5111,
      data: "panic:6",
      id: "cb-panic-6",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-panic-6"]);
    expect(h.sendCalls).toHaveLength(1);
    const data = callbackData(h.sendCalls[0].keyboard);
    expect(data).toEqual([
      "livecall:hangup",
      "livecall:sent_code",
      "livecall:tell_family",
      CB.checkAnother,
    ]);
    expect(data).not.toContain("livecall:what_to_say");
    expect(data).not.toContain("livecall:call_bank");
  });

  it.each([
    ["why", CB.why],
    ["simple explain", CB.explainSimple],
    ["share advice", "share_advice"],
    ["live call hangup", "livecall:hangup"],
    ["live call words", "livecall:what_to_say"],
    ["live call bank", "livecall:call_bank"],
    ["live call sent code", "livecall:sent_code"],
    ["live call tell family", "livecall:tell_family"],
  ])("acknowledges the %s callback and sends a response", async (_label, data) => {
    const update = callbackUpdate({
      userId: 1112,
      chatId: 5112,
      data,
      id: `cb-${data}`,
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual([`cb-${data}`]);
    expect(h.sendCalls.length).toBeGreaterThanOrEqual(1);
    expect(h.sendCalls.every((call) => call.chatId === 5112)).toBe(true);
  });

  it("answers an APK panic follow-up with contextual next steps", async () => {
    const userId = 1120;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5120, data: "panic:2", id: "cb-apk" })),
    );
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;

    const response = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId, chatId: 5120, text: "Что еще посоветуешь?" })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("авиарежим");
    expect(h.sendCalls[0].text).toContain("С другого телефона");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual(
      expect.arrayContaining(["panic:2", "panicctx:2:contacts", "family:notify"]),
    );
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain("voiceout:panic:2:more");
  });

  it("answers stale panic follow-up buttons using the callback scenario id instead of the latest session context", async () => {
    const userId = 1125;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5125, data: "panic:2", id: "cb-old-apk" })),
    );
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5125, data: "panic:4", id: "cb-new-card" })),
    );
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;

    const response = await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId: 5125, data: "panicctx:2:more", id: "cb-stale-apk-more" }),
      ),
    );

    expect(response.status).toBe(200);
    expect(h.answerCalls).toContain("cb-stale-apk-more");
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("авиарежим");
    expect(h.sendCalls[0].text).not.toContain("Проверьте последние операции");
    expect(callbackData(h.sendCalls[0].keyboard)).toEqual(
      expect.arrayContaining(["panic:2", "panicctx:2:contacts"]),
    );
    expect(callbackData(h.sendCalls[0].keyboard)).not.toContain("voiceout:panic:2:more");
  });

  it("answers a card-data panic follow-up with verified bank contact guidance", async () => {
    const userId = 1121;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5121, data: "panic:4", id: "cb-card" })),
    );
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;

    const response = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId, chatId: 5121, text: "Дай мне номер банка" })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    const advice = h.sendCalls[0];
    expect(advice.text).toContain("Где взять номер");
    expect(advice.text).toContain("на обороте карты");
    expect(advice.text).not.toContain("1340");
    const [open] = callbackData(advice.keyboard);
    expect(open).toBe("panicctx:4:numbers");
    await handleTelegramWebhook(
      webhookRequest(
        callbackUpdate({ userId, chatId: 5121, data: open, id: "open-bank-directory" }),
      ),
    );
    expect(h.sendCalls.at(-1)?.text).toContain("1340");
    const [back] = callbackData(h.sendCalls.at(-1)?.keyboard);
    expect(back).toBe("panicctx:4:contacts");
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5121, data: back, id: "back-to-bank" })),
    );
    expect(h.sendCalls.at(-1)?.text).toBe(advice.text);
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
  });

  it("answers stress wording with trusted-person guidance after a panic scenario", async () => {
    const userId = 1124;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5124, data: "panic:6", id: "cb-stress" })),
    );
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;

    const response = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId, chatId: 5124, text: "Я нервничаю, позови близкого" })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Позовите человека");
    expect(h.sendCalls[0].text).toMatch(/побудь со мной/iu);
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
  });

  it("answers live-call wording questions with a ready script", async () => {
    const userId = 1122;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5122, data: "panic:6", id: "cb-call" })),
    );
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;

    const response = await handleTelegramWebhook(
      webhookRequest(textUpdate({ userId, chatId: 5122, text: "что сказать?" })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Готовая фраза");
    expect(h.sendCalls[0].text).toContain("ничего подтверждать не буду");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
  });

  it("keeps suspicious payloads on the risk pipeline even after panic context", async () => {
    const userId = 1123;
    await handleTelegramWebhook(
      webhookRequest(callbackUpdate({ userId, chatId: 5123, data: "panic:2", id: "cb-risk" })),
    );
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const response = await handleTelegramWebhook(
      webhookRequest(
        textUpdate({
          userId,
          chatId: 5123,
          text: "Проверь https://kapitalbank.uz.evil.com",
        }),
      ),
    );

    expect(response.status).toBe(200);
    const sent = expectHighRiskResultWithGuardian(5123);
    expect(sent.text).not.toContain("Следующий безопасный шаг");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(true);
  });

  it("acknowledges unknown callback data without sending a message", async () => {
    const update = callbackUpdate({
      userId: 1113,
      chatId: 5113,
      data: "totally_unknown_callback",
      id: "cb-unknown",
    });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.answerCalls).toEqual(["cb-unknown"]);
    expect(h.sendCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 3. A throw inside a handler → still 200 (Telegram must not retry, R12.5).
// ---------------------------------------------------------------------------
describe("webhook end-to-end — incomplete dispatch stays retryable", () => {
  it("returns 503 when a handler throws after a valid token", async () => {
    h.sendShouldThrow = true; // make the Bot API send throw inside the handler
    // /help routes straight to handleCommand → sendMessage (not wrapped in the
    // check-handler guard), so the throw propagates out of dispatchUpdate.
    const update = textUpdate({ userId: 1002, chatId: 5002, text: "/help" });

    const response = await handleTelegramWebhook(webhookRequest(update));

    expect(response.status).toBe(503);
    // The handler WAS reached (it attempted to send before throwing).
    expect(h.sendCalls.length).toBeGreaterThanOrEqual(1);
  });

  it("returns 503 after the response timeout while dispatch is still running", async () => {
    vi.useFakeTimers();
    h.sendNeverResolves = true;
    const update = textUpdate({ userId: 1004, chatId: 5004, text: "/help" });

    const responsePromise = handleTelegramWebhook(webhookRequest(update));
    await vi.advanceTimersByTimeAsync(8_000);

    const response = await responsePromise;
    expect(response.status).toBe(503);
    expect(h.sendCalls.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// 4. Photo update → getFile + downloadFileAsDataUrl (in memory) → OCR → check;
//    the image itself is NEVER persisted (R5.3, R12.2/R12.4).
// ---------------------------------------------------------------------------
describe("ordered polling dispatch — screenshot OCR flow without saving the image (R5.3)", () => {
  it("fails closed in webhook mode before showing consent controls or touching raw media", async () => {
    const response = await handleTelegramWebhook(
      webhookRequest(photoUpdate({ userId: 9499, chatId: 5499, providerConsent: false })),
    );

    expect(response.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(0);
    expect(h.downloadCalls).toHaveLength(0);
    expect(h.ocrCalls).toHaveLength(0);
    expect(h.rpcs.some(({ name }) => name.includes("media_provider_consent"))).toBe(false);
    expect(h.sendCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[0]?.keyboard)).toHaveLength(0);
    expect(h.sendCalls[0]?.text).toContain("безопасно сохранить разрешение");
  });

  it("does not expose a first screenshot to vision AI before explicit consent", async () => {
    h.ocrText = "password: synthetic-test-secret";

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 9402, chatId: 5402, providerConsent: false })),
    );

    expect(response.status).toBe(200);
    expect(h.ocrCalls).toHaveLength(0);
    expect(callbackData(h.sendCalls[0]?.keyboard)).toContain("media_consent:image");
    expect(h.mediaConsentRows.get("9402:5402")).toMatchObject({
      mediaKind: "image",
      promptMessageId: h.sendCalls[0]?.messageId,
      grantedAt: null,
      terminalAt: null,
    });
  });

  it("uses an exact consent callback once, then requires a new grant", async () => {
    const userId = 9404;
    const chatId = 5404;
    h.ocrText = "ordinary screenshot text";

    const first = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
    );
    expect(first.status).toBe(200);
    expect(h.ocrCalls).toHaveLength(0);
    const promptMessageId = h.sendCalls[0].messageId;

    const allow = await dispatchPollingRequest(
      webhookRequest(
        callbackUpdate({
          userId,
          chatId,
          data: "media_consent:image",
          messageId: promptMessageId,
        }),
      ),
    );
    expect(allow.status).toBe(200);
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      mediaKind: "image",
      promptMessageId,
      grantedAt: expect.any(Number),
      terminalAt: null,
    });

    const duplicateAllow = await dispatchPollingRequest(
      webhookRequest(
        callbackUpdate({
          userId,
          chatId,
          data: "media_consent:image",
          messageId: promptMessageId,
        }),
      ),
    );
    expect(duplicateAllow.status).toBe(200);
    expect(
      h.mediaConsentTransitions
        .filter((transition) => transition.name === "grant_telegram_media_provider_consent")
        .map((transition) => transition.applied),
    ).toEqual([true, false]);
    h.sendCalls.length = 0;

    const resend = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
    );
    expect(resend.status).toBe(200);
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.ocrCalls[0]?.options).toMatchObject({ maxAttempts: 1, allowFallback: false });
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      terminalAt: expect.any(Number),
      terminalReason: "consumed",
    });
    expect(
      h.mediaConsentTransitions.filter(
        (transition) =>
          transition.name === "claim_telegram_media_provider_consent" && transition.applied,
      ),
    ).toHaveLength(1);

    const replay = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
    );
    expect(replay.status).toBe(200);
    expect(h.ocrCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[h.sendCalls.length - 1]?.keyboard)).toContain(
      "media_consent:image",
    );
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      mediaKind: "image",
      grantedAt: null,
      terminalAt: null,
    });
  });

  it("rejects consent callbacks unless chat, kind, prompt, and update order match exactly", async () => {
    const cases: Array<{
      userId: number;
      chatId: number;
      mutate: (promptMessageId: number) => {
        chatId: number;
        data: string;
        messageId: number;
      };
      makeStale?: boolean;
    }> = [
      {
        userId: 9410,
        chatId: 5410,
        mutate: (promptMessageId) => ({
          chatId: 5411,
          data: "media_consent:image",
          messageId: promptMessageId,
        }),
      },
      {
        userId: 9411,
        chatId: 5412,
        mutate: (promptMessageId) => ({
          chatId: 5412,
          data: "media_consent:voice",
          messageId: promptMessageId,
        }),
      },
      {
        userId: 9412,
        chatId: 5413,
        mutate: (promptMessageId) => ({
          chatId: 5413,
          data: "media_consent:image",
          messageId: promptMessageId + 1,
        }),
      },
      {
        userId: 9413,
        chatId: 5414,
        makeStale: true,
        mutate: (promptMessageId) => ({
          chatId: 5414,
          data: "media_consent:image",
          messageId: promptMessageId,
        }),
      },
    ];

    for (const testCase of cases) {
      const sendStart = h.sendCalls.length;
      const requested = await dispatchPollingRequest(
        webhookRequest(
          photoUpdate({
            userId: testCase.userId,
            chatId: testCase.chatId,
            providerConsent: false,
          }),
        ),
      );
      expect(requested.status).toBe(200);
      const promptMessageId = h.sendCalls[sendStart].messageId;
      const row = h.mediaConsentRows.get(`${testCase.userId}:${testCase.chatId}`);
      expect(row).toBeDefined();
      if (testCase.makeStale && row) row.lastUpdateId = Number.MAX_SAFE_INTEGER;

      const mismatch = testCase.mutate(promptMessageId);
      const callback = await dispatchPollingRequest(
        webhookRequest(
          callbackUpdate({
            userId: testCase.userId,
            chatId: mismatch.chatId,
            data: mismatch.data,
            messageId: mismatch.messageId,
          }),
        ),
      );
      expect(callback.status).toBe(200);
    }

    const grants = h.mediaConsentTransitions.filter(
      (transition) => transition.name === "grant_telegram_media_provider_consent",
    );
    expect(grants).toHaveLength(4);
    expect(grants.every((transition) => !transition.applied)).toBe(true);
    expect(h.ocrCalls).toHaveLength(0);
    expect(
      [...h.mediaConsentRows.values()].every(
        (row) => row.grantedAt === null && row.terminalAt === null,
      ),
    ).toBe(true);
  });

  it("allows only one external analysis when two media updates race for one grant", async () => {
    const userId = 9414;
    const chatId = 5415;
    h.ocrText = "ordinary screenshot text";
    grantTestMediaProviderConsent(userId, chatId, "image");
    const firstUpdate = photoUpdate({ userId, chatId, providerConsent: false });
    const secondUpdate = photoUpdate({ userId, chatId, providerConsent: false });

    const responses = await Promise.all([
      dispatchPollingRequest(webhookRequest(firstUpdate)),
      dispatchPollingRequest(webhookRequest(secondUpdate)),
    ]);

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const claims = h.mediaConsentTransitions.filter(
      (transition) => transition.name === "claim_telegram_media_provider_consent",
    );
    expect(claims).toHaveLength(2);
    expect(claims.filter((transition) => transition.applied)).toHaveLength(1);
    // Both updates may download in memory for the consent-free local QR
    // decoder, but only the atomically claimed update may reach vision AI.
    expect(h.getFileCalls).toHaveLength(2);
    expect(h.downloadCalls).toHaveLength(2);
    expect(h.ocrCalls).toHaveLength(1);
    expect(callbackData(h.sendCalls[h.sendCalls.length - 1]?.keyboard)).toContain(
      "media_consent:image",
    );
  });

  it("revokes an unused grant when the exact still-visible Cancel button is tapped", async () => {
    const userId = 9406;
    const chatId = 5406;
    h.ocrText = "ordinary screenshot text";

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
        )
      ).status,
    ).toBe(200);
    const promptMessageId = h.sendCalls[0].messageId;

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(
            callbackUpdate({
              userId,
              chatId,
              data: "media_consent:image",
              messageId: promptMessageId,
            }),
          ),
        )
      ).status,
    ).toBe(200);
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      grantedAt: expect.any(Number),
      terminalAt: null,
    });

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(
            callbackUpdate({
              userId,
              chatId,
              data: "media_consent:cancel",
              messageId: promptMessageId,
            }),
          ),
        )
      ).status,
    ).toBe(200);
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      terminalAt: expect.any(Number),
      terminalReason: "revoked",
    });

    h.sendCalls.length = 0;
    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
        )
      ).status,
    ).toBe(200);
    expect(h.ocrCalls).toHaveLength(0);
    expect(callbackData(h.sendCalls[0]?.keyboard)).toContain("media_consent:image");
  });

  it("preserves the consent handoff after /check resets await_check", async () => {
    const userId = 9405;
    const chatId = 5405;
    h.ocrText = "ordinary screenshot text";

    expect(
      (await dispatchPollingRequest(webhookRequest(textUpdate({ userId, chatId, text: "/check" }))))
        .status,
    ).toBe(200);
    loadLatestSessionUpsert(userId);
    h.sendCalls.length = 0;

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
        )
      ).status,
    ).toBe(200);
    expect(h.ocrCalls).toHaveLength(0);
    const promptMessageId = h.sendCalls[0].messageId;

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(
            callbackUpdate({
              userId,
              chatId,
              data: "media_consent:image",
              messageId: promptMessageId,
            }),
          ),
        )
      ).status,
    ).toBe(200);

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(photoUpdate({ userId, chatId, providerConsent: false })),
        )
      ).status,
    ).toBe(200);
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)?.terminalReason).toBe("consumed");
  });

  it("rate-limits repeated image checks before fetching Telegram file bytes", async () => {
    h.ocrText = "ordinary screenshot text";

    for (let i = 0; i < 11; i += 1) {
      const response = await dispatchPollingRequest(
        webhookRequest(photoUpdate({ userId: 9403, chatId: 5403, messageId: i + 1 })),
      );
      expect(response.status).toBe(200);
    }

    expect(h.getFileCalls).toHaveLength(10);
    expect(h.downloadCalls).toHaveLength(10);
    expect(h.ocrCalls).toHaveLength(10);
    expect(h.sendCalls[h.sendCalls.length - 1].text).toContain("Слишком много запросов");
  });

  it("downloads in memory, OCRs, checks, and never persists the raw image", async () => {
    h.ocrText = HIGH_RISK_TEXT; // OCR yields a deterministic high_risk text
    const update = photoUpdate({ userId: 1003, chatId: 5003 });

    const response = await dispatchPollingRequest(webhookRequest(update));

    expect(response.status).toBe(200);

    // getFile on the LARGEST photo, then download to a data URL (in memory).
    expect(h.getFileCalls).toEqual(["full"]);
    expect(h.downloadCalls).toEqual(["photos/file_42.jpg"]);

    // OCR ran on the downloaded data URL with the bot's tg:<userId> key.
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.ocrCalls[0]).toMatchObject({
      dataUrl: h.dataUrl,
      lang: "ru",
      key: "tg:1003",
    });

    // Result + Guardian Angel companion went out.
    expectHighRiskResultWithGuardian(5003);

    // ── The image is NOT saved anywhere ───────────────────────────────────
    // Session metadata may be upserted, but the image never goes to storage or
    // a raw-file table; the `checks` row is redacted by the risk core.
    expect(h.upserts.every((i) => i.table === "telegram_sessions")).toBe(true);
    expect(h.inserts.every((i) => ["telegram_webhook_updates", "checks"].includes(i.table))).toBe(
      true,
    );
    expect(h.inserts.some((i) => i.table === "checks")).toBe(true);

    // No persisted payload (nor any DB table touched) carries the raw image
    // bytes / data URL — the screenshot lived only in memory.
    const persisted = JSON.stringify([...h.inserts, ...h.upserts]);
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("U0NSRUVOU0hPVF9CWVRFUw"); // the base64 sentinel
    expect(h.fromCalls).not.toContain("storage");
    expect(h.fromCalls).not.toContain("objects");
  });

  it("uses a video thumbnail as image evidence without fetching the full video", async () => {
    h.ocrText = HIGH_RISK_TEXT;
    const update = videoUpdate({
      userId: 1009,
      chatId: 5009,
      thumbnail: { file_id: "video_thumb", file_size: 900 },
    });

    const response = await dispatchPollingRequest(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.getFileCalls).toEqual(["video_thumb"]);
    expect(h.getFileCalls).not.toContain("video_1");
    expect(h.downloadCalls).toEqual(["photos/file_42.jpg"]);
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.ocrCalls[0]).toMatchObject({
      dataUrl: h.dataUrl,
      lang: "ru",
      key: "tg:1009",
    });
    const result = expectHighRiskResultWithGuardian(5009);
    expect(result.text).toContain("кадр");
    expect(result.text).toContain("превью видео");
    expect(result.text).toContain("не весь ролик");

    const persisted = JSON.stringify([...h.inserts, ...h.upserts]);
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("U0NSRUVOU0hPVF9CWVRFUw");
  });

  it("checks a photo caption with hidden Telegram link before OCR", async () => {
    const update = photoUpdate({
      userId: 1004,
      chatId: 5004,
      caption: "СЕГОДНЯ СТАВЛЮ НА МАТЧ США - ГЕРМАНИЯ. Посмотреть прогноз бесплатно",
      captionEntities: [
        {
          type: "text_link",
          offset: 45,
          length: 29,
          url: "https://t.me/+fdOETKx56pozNTBi",
        },
      ],
    });

    const response = await dispatchPollingRequest(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(0);
    expect(h.downloadCalls).toHaveLength(0);
    expect(h.ocrCalls).toHaveLength(0);
    expectHighRiskResultWithGuardian(5004);
    expect(JSON.stringify(h.inserts)).toContain("suspicious_invite_link");
    expect(JSON.stringify(h.inserts)).toContain("gambling_prediction_promo");
  });

  it("checks inline keyboard URL buttons from forwarded image posts", async () => {
    const update = photoUpdate({
      userId: 1005,
      chatId: 5005,
      replyMarkup: {
        inline_keyboard: [[{ text: "Участвую", url: "https://t.me/+giftNFT12345" }]],
      },
    });

    const response = await dispatchPollingRequest(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(0);
    expect(h.ocrCalls).toHaveLength(0);
    expectHighRiskResultWithGuardian(5005);
    expect(JSON.stringify(h.inserts)).toContain("suspicious_invite_link");
    expect(JSON.stringify(h.inserts)).toContain("giveaway_engagement_bait");
  });

  it("checks a video caption instead of returning unsupported-media fallback", async () => {
    const update = videoUpdate({
      userId: 1006,
      chatId: 5006,
      caption: "100 фриспинов за депозит, ссылка на Twin",
      thumbnail: { file_id: "video_thumb", file_size: 900 },
    });

    const response = await dispatchPollingRequest(webhookRequest(update));

    expect(response.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(0);
    expect(h.downloadCalls).toHaveLength(0);
    expect(h.ocrCalls).toHaveLength(0);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain(RISK_EMOJI.suspicious);
    expect(h.sendCalls[0].text).not.toContain("видео я пока не анализирую");
    expect(JSON.stringify(h.inserts)).toContain("gambling_prediction_promo");
  });

  it("sends only one OCR fallback for repeated photos from the same media group", async () => {
    h.ocrText = null;

    const first = await dispatchPollingRequest(
      webhookRequest(
        photoUpdate({ userId: 1007, chatId: 5007, messageId: 1, mediaGroupId: "album-42" }),
      ),
    );
    const second = await dispatchPollingRequest(
      webhookRequest(
        photoUpdate({ userId: 1007, chatId: 5007, messageId: 2, mediaGroupId: "album-42" }),
      ),
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(2);
    expect(h.downloadCalls).toHaveLength(2);
    expect(h.ocrCalls).toHaveLength(2);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Не могу прочитать текст");
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(imageTriageCallback("gift"));
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(imageTriageCallback("casino"));
  });

  it("uses a short repeat fallback for repeated unreadable standalone images", async () => {
    h.ocrText = null;
    h.sessionRow = {
      telegram_user_id: 1008,
      lang: "en",
      scenario: "none",
      scenario_step: 0,
      scenario_data: {},
      updated_at: new Date().toISOString(),
    };

    const first = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1008, chatId: 5008, messageId: 1 })),
    );
    const second = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1008, chatId: 5008, messageId: 2 })),
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(h.getFileCalls).toHaveLength(2);
    expect(h.downloadCalls).toHaveLength(2);
    expect(h.ocrCalls).toHaveLength(2);
    expect(h.sendCalls).toHaveLength(2);
    expect(h.sendCalls[0].text).toContain("can’t read the text or QR");
    expect(h.sendCalls[1].text).toContain("still can’t read the text or QR");
    expect(h.sendCalls[1].text).toContain("No need to send another photo");
    expect(h.sendCalls[1].text).not.toContain("open it only when you trust");
    expect(callbackData(h.sendCalls[0].keyboard)).toContain(imageTriageCallback("wallet"));
    expect(callbackData(h.sendCalls[1].keyboard)).toContain(imageTriageCallback("qr_menu"));

    const persisted = JSON.stringify(h.upserts);
    expect(persisted).toContain("image_unreadable");
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("photos/file_42.jpg");
  });

  it("answers 'Sure?' from unreadable-image context instead of running an unknown risk check", async () => {
    h.ocrText = null;
    h.sessionRow = {
      telegram_user_id: 1009,
      lang: "en",
      scenario: "none",
      scenario_step: 0,
      scenario_data: {},
      updated_at: new Date().toISOString(),
    };

    const first = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1009, chatId: 5009 })),
    );
    expect(first.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);

    loadLatestSessionUpsert(1009);
    h.sessionRow = {
      ...(h.sessionRow as Record<string, unknown>),
      lang: "en",
    };
    h.sendCalls.length = 0;
    h.inserts.length = 0;
    h.upserts.length = 0;

    const followUp = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1009, chatId: 5009, text: "Sure?" })),
    );

    expect(followUp.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("can’t read the text or QR code");
    expect(h.sendCalls[0].text).toContain("don’t need to open the QR link");
    expect(h.sendCalls[0].text).not.toContain("Insufficient data");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
    expect(h.upserts).toHaveLength(0);
  });

  it("keeps a normal delivery pickup SMS screenshot out of high risk", async () => {
    h.imageEvidence = {
      text: "kutadi\nBuyurtma 106894935 sizni topshirish punktida kutmoqda. Uni 23.05.2026gacha olib keting",
      visualCategory: "delivery_sms",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: [],
      summary: "Похоже на SMS о выдаче заказа.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1010, chatId: 5010 })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain(RISK_EMOJI.safe);
    expect(h.sendCalls[0].text).not.toContain(RISK_EMOJI.high_risk);
    expect(h.sendCalls[0].text).toContain("доставке");

    const persisted = JSON.stringify(h.inserts);
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("U0NSRUVOU0hPVF9CWVRFUw");
  });

  it("keeps a model-only benign image category unknown instead of safe", async () => {
    h.imageEvidence = {
      text: null,
      visualCategory: "delivery_sms",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: [],
      summary: "Looks like a delivery SMS.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1021, chatId: 5021 })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain(RISK_EMOJI.unknown);
    expect(h.sendCalls[0].text).not.toContain(RISK_EMOJI.safe);

    const checkInsert = h.inserts.find((i) => i.table === "checks");
    expect(JSON.stringify(checkInsert)).toContain('"risk_level":"unknown"');
  });

  it("keeps Telegram profile screenshots unknown instead of marking them safe", async () => {
    h.imageEvidence = {
      text: "Lina\nНе в контактах\nСтрана телефона Uzbekistan\nРегистрация Июнь 2026 г.\nНе официальный аккаунт",
      visualCategory: "telegram_profile_card",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: [],
      summary: "Скрин профиля Telegram.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1022, chatId: 5022 })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).not.toContain(RISK_EMOJI.safe);
    expect(h.sendCalls[0].text).toContain("Telegram\\-паспорт");
    expect(h.sendCalls[0].text).toContain("По скриншоту профиля видно");
    expect(h.sendCalls[0].text).toContain("не официальный аккаунт");
    expect(h.sendCalls[0].text).toContain("не доказательство скама");

    const checkInsert = h.inserts.find((i) => i.table === "checks");
    expect(JSON.stringify(checkInsert)).toContain('"risk_level":"unknown"');
  });

  it("flags fake Apple security popup screenshots with install guidance", async () => {
    h.imageEvidence = {
      text: "Оповещение безопасности Apple. На вашем iPhone обнаружено 8 вирусов. iOS повреждена на 72%. Нажмите кнопку ниже, чтобы получить инструкции по удалению всех вирусов. Установить",
      visualCategory: "apk_prompt",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: ["fake_device_security_popup", "apk_install", "urgent_pressure"],
      summary: "Ложное предупреждение безопасности телефона.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1023, chatId: 5023 })),
    );

    expect(response.status).toBe(200);
    const result = h.sendCalls.find(
      (call) => call.chatId === 5023 && call.text.includes(RISK_EMOJI.high_risk),
    );
    expect(result).toBeDefined();
    expect(result!.text).toContain("не устанавливайте APK");
    expect(result!.text).toContain("Просят установить APK");

    const persisted = JSON.stringify(h.inserts);
    expect(persisted).toContain("asks_to_install_apk");
    expect(persisted).not.toContain("data:image");
  });

  it("flags APK court-summons screenshots with malicious-file guidance", async () => {
    h.imageEvidence = {
      text: "https://chaqiruvsud.click IIBB CHAQIRUVI_669.pdf.apk Hurmatli Djo! SUDga chaqirilgansiz! Biriktirilgan hujjat bilan tanishib chiqing!",
      visualCategory: "apk_prompt",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: ["apk_install", "brand_impersonation"],
      summary: "Файл .pdf.apk под видом судебной повестки.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1024, chatId: 5024 })),
    );

    expect(response.status).toBe(200);
    const result = h.sendCalls.find(
      (call) => call.chatId === 5024 && call.text.includes(RISK_EMOJI.high_risk),
    );
    expect(result).toBeDefined();
    expect(result!.text).toContain("не устанавливайте APK");
    expect(result!.text).toContain("Угрожают полицией / судом");
    expect(result!.text).toContain("Подозрительный домен");

    const persisted = JSON.stringify(h.inserts);
    expect(persisted).toContain("asks_to_install_apk");
    expect(persisted).toContain("threatens_legal_action");
    expect(persisted).toContain("weird_domain");
    expect(persisted).not.toContain("data:image");
  });

  it("flags fake Telegram deletion screenshots with account-takeover guidance", async () => {
    h.imageEvidence = {
      text: "Запрос на удаление учётной записи. Мы получили запрос на удаление учётной записи Telegram. Если это были не вы, отмените действие в приложении, нажав кнопку ниже. t.me/verification_login_service_bot?startapp=abc",
      visualCategory: "chat_screenshot",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: ["telegram_account_takeover"],
      summary: "Похоже на фишинг Telegram.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1025, chatId: 5025 })),
    );

    expect(response.status).toBe(200);
    const result = h.sendCalls.find(
      (call) => call.chatId === 5025 && call.text.includes(RISK_EMOJI.high_risk),
    );
    expect(result).toBeDefined();
    expect(result!.text).toContain("Не нажимайте «Отмена»");
    expect(result!.text).toContain("попытку угнать Telegram\\-аккаунт");
    expect(result!.text).not.toContain("NFT/Stars");

    const persisted = JSON.stringify(h.inserts);
    expect(persisted).toContain("telegram_account_takeover_phishing");
    expect(persisted).not.toContain("data:image");
  });

  it("does not flag a restaurant QR menu as high risk without dangerous requests", async () => {
    h.imageEvidence = {
      text: "Уважаемые гости! Посетите сайт chenson.uz. Узнайте больше о нашем меню, акциях и онлайн-бронировании столов. Зарегистрируйтесь в Telegram-боте, отсканировав QR-код ниже.",
      visualCategory: "restaurant_menu_qr",
      confidence: "high",
      qr: { present: true, visibleUrl: "https://chenson.uz/loyalty", purpose: "menu" },
      riskHints: [],
      summary: "Похоже на ресторанное меню и QR программы лояльности.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1011, chatId: 5011 })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain(RISK_EMOJI.safe);
    expect(h.sendCalls[0].text).not.toContain(RISK_EMOJI.high_risk);
    expect(h.sendCalls[0].text).toContain("Адрес рядом с QR");
    expect(h.sendCalls[0].text).toContain("chenson\\.uz/loyalty");
    expect(h.sendCalls[0].text).toContain("Сам QR по пикселям не подтверждён");

    const checkInsert = h.inserts.find((i) => i.table === "checks");
    expect(JSON.stringify(checkInsert)).not.toContain("asks_to_scan_qr");
  });

  it("answers 'Точно?' from the last QR/menu check context instead of re-checking it", async () => {
    h.imageEvidence = {
      text: "Уважаемые гости! Посетите сайт chenson.uz. Узнайте больше о нашем меню, акциях и онлайн-бронировании столов.",
      visualCategory: "restaurant_menu_qr",
      confidence: "high",
      qr: { present: true, visibleUrl: "https://chenson.uz/loyalty", purpose: "menu" },
      riskHints: [],
      summary: "Похоже на ресторанное меню и QR программы лояльности.",
    };

    const first = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1013, chatId: 5013 })),
    );
    expect(first.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);

    loadLatestSessionUpsert(1013);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const followUp = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1013, chatId: 5013, text: "Точно?" })),
    );

    expect(followUp.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Не могу гарантировать на 100%");
    expect(h.sendCalls[0].text).toContain("информационный QR");
    expect(h.sendCalls[0].text).toContain("SMS");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("keeps result buttons routed as callbacks, not as last-check follow-ups", async () => {
    h.imageEvidence = {
      text: "Уважаемые гости! Меню и информационный QR ресторана.",
      visualCategory: "restaurant_menu_qr",
      confidence: "high",
      qr: { present: true, visibleUrl: "https://chenson.uz/menu", purpose: "menu" },
      riskHints: [],
      summary: "Похоже на ресторанное меню.",
    };

    const first = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1014, chatId: 5014 })),
    );
    expect(first.status).toBe(200);
    const resultMessageId = h.sendCalls[0].messageId;
    loadLatestSessionUpsert(1014);

    h.sendCalls.length = 0;
    const why = await dispatchPollingRequest(
      webhookRequest(
        callbackUpdate({
          userId: 1014,
          chatId: 5014,
          data: CB.why,
          messageId: resultMessageId,
        }),
      ),
    );

    expect(why.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("сам QR не является скамом");
    expect(h.sendCalls[0].text).toContain("код, карту, логин или оплату");
    expect(h.sendCalls[0].text).not.toContain("Как я проверяю");

    h.sendCalls.length = 0;
    h.upserts.length = 0;
    const checkAnother = await dispatchPollingRequest(
      webhookRequest(callbackUpdate({ userId: 1014, chatId: 5014, data: CB.checkAnother })),
    );

    expect(checkAnother.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Отправьте сообщение");
    expect(h.sendCalls[0].text).not.toContain("Не могу гарантировать");
    expect(h.upserts.some((entry) => entry.table === "telegram_sessions")).toBe(true);

    loadLatestSessionUpsert(1014);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const followUpAfterPrompt = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1014, chatId: 5014, text: "Точно?" })),
    );

    expect(followUpAfterPrompt.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Пришлите");
    expect(h.sendCalls[0].text).not.toContain("Не могу гарантировать");
    expect(h.sendCalls[0].text).not.toContain("QR");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("binds Why/Simple buttons to result A after result B and fails closed for an unknown id", async () => {
    const userId = 1015;
    const chatId = 5015;
    h.imageEvidence = {
      text: "Уважаемые гости! Меню и информационный QR ресторана.",
      visualCategory: "restaurant_menu_qr",
      confidence: "high",
      qr: { present: true, visibleUrl: "https://chenson.uz/menu", purpose: "menu" },
      riskHints: [],
      summary: "Похоже на ресторанное меню.",
    };

    await dispatchPollingRequest(webhookRequest(photoUpdate({ userId, chatId })));
    const resultAMessageId = h.sendCalls[0].messageId;
    loadLatestSessionUpsert(userId);

    h.sendCalls.length = 0;
    await dispatchPollingRequest(
      webhookRequest(
        textUpdate({
          userId,
          chatId,
          text: "https://paypa1.uz.evil.example/login",
        }),
      ),
    );
    const resultBMessageId = h.sendCalls[0].messageId;
    loadLatestSessionUpsert(userId);

    h.sendCalls.length = 0;
    await dispatchPollingRequest(
      webhookRequest(callbackUpdate({ userId, chatId, data: CB.why, messageId: resultAMessageId })),
    );
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("сам QR не является скамом");
    expect(h.sendCalls[0].text).not.toContain("доменное окончание");

    h.sendCalls.length = 0;
    await dispatchPollingRequest(
      webhookRequest(
        callbackUpdate({
          userId,
          chatId,
          data: CB.explainSimple,
          messageId: resultBMessageId,
        }),
      ),
    );
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toMatch(/домен|ссылк/u);
    expect(h.sendCalls[0].text).not.toContain("информационный QR");

    h.sendCalls.length = 0;
    await dispatchPollingRequest(
      webhookRequest(callbackUpdate({ userId, chatId, data: CB.why, messageId: 999_999 })),
    );
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("связать это действие");
    expect(h.sendCalls[0].text).not.toContain("доменное окончание");
  });

  it("answers a bank-number follow-up from the last phone check without re-checking it", async () => {
    const first = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1015, chatId: 5015, text: "+998 90 123 45 67" })),
    );
    expect(first.status).toBe(200);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(true);

    loadLatestSessionUpsert(1015);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const followUp = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1015, chatId: 5015, text: "дай номер банка" })),
    );

    expect(followUp.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Официальный обратный звонок");
    expect(h.sendCalls[0].text).toContain("1340");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("answers a next-step follow-up after a high-risk check without losing context", async () => {
    const first = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1016, chatId: 5016, text: HIGH_RISK_TEXT })),
    );
    expect(first.status).toBe(200);

    loadLatestSessionUpsert(1016);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const followUp = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1016, chatId: 5016, text: "Что делать дальше?" })),
    );

    expect(followUp.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Следующий безопасный шаг");
    expect(h.sendCalls[0].text).toContain("QR");
    expect(h.sendCalls[0].text).toContain("код");
    expect(h.sendCalls[0].text).not.toContain("Недостаточно данных");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("explains the previous result when the user asks why", async () => {
    const first = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1017, chatId: 5017, text: HIGH_RISK_TEXT })),
    );
    expect(first.status).toBe(200);

    loadLatestSessionUpsert(1017);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const followUp = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1017, chatId: 5017, text: "Почему так?" })),
    );

    expect(followUp.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("видимые признаки риска");
    expect(h.sendCalls[0].text).not.toMatch(/score|threshold|вес/i);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("explains the previous result in simple words without starting a new check", async () => {
    const first = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1027, chatId: 5027, text: HIGH_RISK_TEXT })),
    );
    expect(first.status).toBe(200);

    loadLatestSessionUpsert(1027);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const followUp = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1027, chatId: 5027, text: "Объясни простыми словами" })),
    );

    expect(followUp.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].text).toContain("Объясню совсем просто");
    expect(h.sendCalls[0].text).toContain("Безопасный шаг сейчас");
    expect(h.sendCalls[0].text).not.toMatch(/score|threshold|вес/i);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
  });

  it("still sends a suspicious payload after a last check into the risk pipeline", async () => {
    const first = await dispatchPollingRequest(
      webhookRequest(textUpdate({ userId: 1018, chatId: 5018, text: HIGH_RISK_TEXT })),
    );
    expect(first.status).toBe(200);

    loadLatestSessionUpsert(1018);
    h.sendCalls.length = 0;
    h.inserts.length = 0;

    const payload = await dispatchPollingRequest(
      webhookRequest(
        textUpdate({
          userId: 1018,
          chatId: 5018,
          text: "Проверь https://kapitalbank.uz.evil.com",
        }),
      ),
    );

    expect(payload.status).toBe(200);
    const sent = expectHighRiskResultWithGuardian(5018);
    expect(sent.text).not.toContain("Следующий безопасный шаг");
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(true);
  });

  it("scores Telegram giveaway/captcha image evidence through the normal check pipeline", async () => {
    h.imageEvidence = {
      text: 'TON Знаток. Разыгрываем 3 RANDOM NFT из "Банка подарков" через 48 часов. Из условий только: пройти капчу, 3 реакции, проголосовать за @TonZnatok.',
      visualCategory: "crypto_giveaway_or_nft",
      confidence: "high",
      qr: { present: false, visibleUrl: null, purpose: "unknown" },
      riskHints: ["fake_captcha_or_voting", "giveaway_or_prize_actions"],
      summary: "Видно розыгрыш NFT с условиями в виде капчи, реакций и голосования.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1019, chatId: 5019 })),
    );

    expect(response.status).toBe(200);
    const sent = expectHighRiskResultWithGuardian(5019);
    expect(sent.text).toContain("Капча");
    expect(sent.text).not.toContain("не смог надёжно прочитать");

    const persisted = JSON.stringify(h.inserts);
    expect(persisted).toContain("giveaway_engagement_bait");
    expect(persisted).toContain("fake_captcha_or_voting");
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("U0NSRUVOU0hPVF9CWVRFUw");
  });

  it("uses decoded QR pixels when structured AI image analysis returns null", async () => {
    h.imageEvidence = null;
    h.dataUrl = await QRCode.toDataURL("https://kapitalbank.uz.evil.top/login", {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 256,
    });

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1020, chatId: 5020 })),
    );

    expect(response.status).toBe(200);
    const sent = expectHighRiskResultWithGuardian(5020);
    expect(sent.text).not.toContain("не смог надёжно прочитать");
    expect(h.ocrCalls).toHaveLength(1);

    const persisted = JSON.stringify(h.inserts);
    expect(persisted).toContain("weird_domain");
    expect(persisted).not.toContain("data:image");
    expect(persisted).not.toContain("U0NSRUVOU0hPVF9CWVRFUw");
  });

  it("still flags a QR login screenshot as high risk", async () => {
    h.dataUrl = await QRCode.toDataURL("tg://login?token=very-secret-login-token", {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 256,
    });
    h.imageEvidence = {
      text: "Отсканируйте QR-код, чтобы войти в личный кабинет и подтвердить операцию",
      visualCategory: "qr_login_or_payment",
      confidence: "high",
      qr: { present: true, visibleUrl: null, purpose: "login" },
      riskHints: ["qr_login"],
      summary: "QR используется для входа или подтверждения аккаунта.",
    };

    const response = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1012, chatId: 5012 })),
    );

    expect(response.status).toBe(200);
    expect(h.sendCalls).toHaveLength(1);
    expect(h.sendCalls[0].chatId).toBe(5012);
    expect(h.sendCalls[0].text).toContain(RISK_EMOJI.high_risk);
    expect(h.sendCalls[0].text).toContain("Telegram login QR");
    expect(h.sendCalls[0].text).not.toContain("Я рядом");
    expect(h.ocrCalls).toHaveLength(0);
    const persisted = JSON.stringify([...h.inserts, ...h.upserts]);
    expect(persisted).toContain("asks_to_scan_qr");
    expect(persisted).toContain("guardian");

    expect(h.mediaConsentRows.get("1012:5012")).toMatchObject({
      terminalAt: expect.any(Number),
      terminalReason: "consumed",
    });
    h.sendCalls.length = 0;
    h.dataUrl = "data:image/jpeg;base64,U0NSRUVOU0hPVF9CWVRFUw==";
    h.ocrText = "ordinary screenshot text";

    const unrelated = await dispatchPollingRequest(
      webhookRequest(photoUpdate({ userId: 1012, chatId: 5012, providerConsent: false })),
    );
    expect(unrelated.status).toBe(200);
    expect(h.ocrCalls).toHaveLength(0);
    expect(callbackData(h.sendCalls[0]?.keyboard)).toContain("media_consent:image");
  });
});

describe("ordered polling dispatch - voice STT flow", () => {
  it("requires an exact one-shot consent callback before Telegram download and STT", async () => {
    const userId = 1132;
    const chatId = 5132;
    h.dataUrl = "data:audio/ogg;base64,AAAA";
    h.voiceTranscript = "ha yoq";

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(voiceUpdate({ userId, chatId, providerConsent: false })),
        )
      ).status,
    ).toBe(200);
    expect(h.getFileCalls).toHaveLength(0);
    expect(h.downloadCalls).toHaveLength(0);
    const promptMessageId = h.sendCalls[0].messageId;
    expect(callbackData(h.sendCalls[0].keyboard)).toContain("media_consent:voice");

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(
            callbackUpdate({
              userId,
              chatId,
              data: "media_consent:voice",
              messageId: promptMessageId,
            }),
          ),
        )
      ).status,
    ).toBe(200);
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      mediaKind: "voice",
      promptMessageId,
      grantedAt: expect.any(Number),
      terminalAt: null,
    });

    expect(
      (
        await dispatchPollingRequest(
          webhookRequest(voiceUpdate({ userId, chatId, providerConsent: false })),
        )
      ).status,
    ).toBe(200);
    expect(h.getFileCalls).toEqual(["voice_1"]);
    expect(h.downloadCalls).toEqual(["photos/file_42.jpg"]);
    expect(h.voiceTranscribeCalls).toHaveLength(1);
    expect(h.voiceTranscribeCalls[0]?.options).toMatchObject({
      maxAttempts: 1,
      allowFallback: false,
    });
    expect(h.mediaConsentRows.get(`${userId}:${chatId}`)).toMatchObject({
      terminalAt: expect.any(Number),
      terminalReason: "consumed",
    });
  });

  it("routes an already-transferred voice emergency without a generic handler error", async () => {
    h.dataUrl = "data:audio/ogg;base64,AAAA";
    h.voiceTranscript =
      "\u044f \u0443\u0436\u0435 \u043f\u0435\u0440\u0435\u0432\u0451\u043b \u0434\u0435\u043d\u044c\u0433\u0438 \u043c\u043e\u0448\u0435\u043d\u043d\u0438\u043a\u0430\u043c, \u043f\u043e\u043c\u043e\u0433\u0438\u0442\u0435";

    const response = await dispatchPollingRequest(
      webhookRequest(voiceUpdate({ userId: 1130, chatId: 5130 })),
    );

    expect(response.status).toBe(200);
    expect(h.getFileCalls).toEqual(["voice_1"]);
    expect(h.downloadCalls).toEqual(["photos/file_42.jpg"]);
    expect(JSON.stringify(h.upserts)).toContain('"lastPanicId":3');
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
    expect(JSON.stringify(h.sendCalls)).not.toContain("Что-то пошло не так");
  });

  it("asks for corrected text when a voice transcript is too low-signal", async () => {
    h.dataUrl = "data:audio/ogg;base64,AAAA";
    h.voiceTranscript = "ha yoq";

    const response = await dispatchPollingRequest(
      webhookRequest(voiceUpdate({ userId: 1131, chatId: 5131 })),
    );

    expect(response.status).toBe(200);
    expect(h.inserts.some((entry) => entry.table === "checks")).toBe(false);
    expect(callbackData(h.sendCalls[h.sendCalls.length - 1].keyboard)).toContain("voice_correct");
    expect(JSON.stringify(h.upserts)).not.toContain('"lastPanicId"');
  });
});

// Offline-only blind synthetic benchmark for Variant 1 (rule-based bot without LLM)
// + contract verification for the zero-`short_reply` JSON schema & 4-metric scorer.
//
// Zero network calls, zero paid API keys, zero real user messages.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { InlineKeyboard } from "@/lib/telegram/api.server";
import { HYBRID_BENCHMARK_CORPUS } from "./hybrid-benchmark-corpus";
import {
  FACT_EXTRACTION_JSON_SCHEMA,
  auditCorpusPrivacy,
  extractBotOutcomeFromReply,
  mapFactsToObservedOutcome,
  parseFactExtractionOutput,
  scoreBenchmarkResults,
  type ObservedCaseOutcome,
} from "./hybrid-benchmark-schema";

const WEBHOOK_SECRET = "synthetic-hybrid-benchmark-secret-01";
const HARNESS_ENV = Object.freeze({
  OPENAI_API_KEY: "",
  OPENAI_TTS_API_KEY: "",
  GEMINI_API_KEY: "",
  GEMINI_TTS_API_KEY: "",
  TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
  SUPABASE_URL: "https://hybrid-benchmark.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key-not-real",
});
const ORIGINAL_ENV = new Map(
  Object.keys(HARNESS_ENV).map((key) => [key, process.env[key]] as const),
);

const h = vi.hoisted(() => ({
  sent: [] as Array<{ chatId: number; text: string; keyboard?: InlineKeyboard; messageId: number }>,
  edited: [] as Array<{
    chatId: number;
    messageId: number;
    text: string;
    keyboard?: InlineKeyboard;
  }>,
  sessions: new Map<number, Record<string, unknown>>(),
  externalFetchAttempts: 0,
  nextMessageId: 50_000,
}));

vi.mock("@/lib/telegram/api.server", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/telegram/api.server")>();
  return {
    ...actual,
    sendMessage: async (opts: { chatId: number; text: string; keyboard?: InlineKeyboard }) => {
      const messageId = h.nextMessageId++;
      h.sent.push({ ...opts, messageId });
      return { ok: true as const, messageId };
    },
    editMessageText: async (opts: {
      chatId: number;
      messageId: number;
      text: string;
      keyboard?: InlineKeyboard;
    }) => {
      h.edited.push(opts);
      return { ok: true as const };
    },
    sendChatAction: async () => ({ ok: true as const }),
    answerCallbackQuery: async () => ({ ok: true as const }),
    sendAudioFile: async () => ({ ok: true as const }),
    pinChatMessage: async () => ({ ok: true as const }),
    unpinChatMessage: async () => ({ ok: true as const }),
    getChatInfo: async () => ({ kind: "unavailable" as const }),
    getFile: async () => null,
    downloadFileAsDataUrl: async () => null,
  };
});

vi.mock("@/integrations/supabase/client.server", () => {
  function builder(table: string) {
    let selectedUserId: number | null = null;
    const b: Record<string, (...args: unknown[]) => unknown> = {
      select: () => b,
      eq: (col: unknown, val: unknown) => {
        if (col === "telegram_user_id" && typeof val === "number") selectedUserId = val;
        return b;
      },
      gte: () => b,
      gt: () => b,
      in: () => b,
      limit: () => b,
      order: () => b,
      not: () => b,
      is: () => b,
      maybeSingle: async () => {
        if (table === "telegram_sessions" && selectedUserId !== null) {
          return { data: h.sessions.get(selectedUserId) ?? null, error: null };
        }
        return { data: null, error: null };
      },
      single: async () => ({ data: null, error: null }),
      insert: async () => ({ data: null, error: null }),
      upsert: async (payload: unknown) => {
        if (table === "telegram_sessions" && payload && typeof payload === "object") {
          const row = payload as Record<string, unknown>;
          const uid = Number(row.telegram_user_id);
          if (Number.isFinite(uid)) h.sessions.set(uid, { ...(h.sessions.get(uid) ?? {}), ...row });
        }
        return { data: null, error: null };
      },
      update: () => b,
      delete: () => b,
    };
    return b;
  }

  return {
    supabaseAdmin: {
      from: (table: string) => builder(table),
      rpc: async (name: string, args: Record<string, unknown> = {}) => {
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
        if (
          name === "complete_telegram_update" ||
          name === "mark_telegram_update_failure" ||
          name === "telegram_update_lease_current"
        ) {
          return { data: true, error: null };
        }
        if (name === "claim_rate_limit") {
          return {
            data: [{ allowed: true, remaining: 99, retry_after_sec: 0, current_count: 1 }],
            error: null,
          };
        }
        if (name === "load_telegram_session_fenced") {
          const userId = Number(args.p_telegram_user_id);
          return {
            data: { lease_valid: true, session: h.sessions.get(userId) ?? null },
            error: null,
          };
        }
        if (name === "save_telegram_session_sequenced" || name === "save_telegram_session_fenced") {
          const userId = Number(args.p_telegram_user_id);
          const patch = (args.p_patch as Record<string, unknown> | undefined) ?? {};
          h.sessions.set(userId, {
            ...(h.sessions.get(userId) ?? {
              telegram_user_id: userId,
              lang: "ru",
              scenario: "none",
              scenario_step: 0,
              scenario_data: {},
            }),
            ...patch,
            telegram_user_id: userId,
            updated_at: new Date().toISOString(),
          });
          return { data: [{ applied: true, lease_valid: true }], error: null };
        }
        return { data: null, error: null };
      },
    },
  };
});

vi.mock("@/lib/risk/check-core", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/risk/check-core")>();
  return {
    ...actual,
    runCheck: async (options: Record<string, unknown>) =>
      actual.runCheck({
        ...(options as unknown as Parameters<typeof actual.runCheck>[0]),
        skipAi: true,
        skipUrlReputation: true,
        persist: false,
      }),
    analyzeImageCore: async () => null,
    transcribeVoiceCore: async () => ({ text: "" }),
  };
});

vi.mock("@/lib/telegram/public-post.server", () => ({
  buildTelegramPublicPostCheckEvidence: async () => null,
  enrichTelegramPublicPostResult: (result: unknown) => result,
}));
vi.mock("@/lib/telegram/public-metadata.server", () => ({
  enrichTelegramPublicMetadata: async (_input: string, result: unknown) => result,
}));
vi.mock("@/lib/telegram/reputation.server", () => ({
  enrichTelegramReputation: async (_input: string, result: unknown) => result,
}));
vi.mock("@/lib/telegram/family-shield.server", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/telegram/family-shield.server")>();
  return {
    FAMILY_CB: actual.FAMILY_CB,
    familyIdFromCallback: actual.familyIdFromCallback,
    parseFamilyCallback: actual.parseFamilyCallback,
    notifyTrustedContact: async () => ({ ok: false as const, reason: "not_linked" as const }),
    getFamilyShieldStatus: async () => ({ kind: "none" as const }),
    createFamilyInvite: async () => {
      throw new Error("Unexpected family invite in offline benchmark");
    },
    revokeFamilyShield: async () => {
      throw new Error("Unexpected family revoke in offline benchmark");
    },
    revokeFamilyShieldForTrusted: async () => {
      throw new Error("Unexpected family trusted revoke in offline benchmark");
    },
    setFamilyAutoAlertsConsent: async () => {
      throw new Error("Unexpected family consent change in offline benchmark");
    },
  };
});

import { handleTelegramWebhook } from "@/lib/telegram/webhook.server";

let updateSeq = 700_000;
function makeWebhookRequest(update: Record<string, unknown>): Request {
  return new Request("https://hybrid-benchmark.invalid/api/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
    },
    body: JSON.stringify(update),
  });
}

describe("blind synthetic hybrid benchmark (72 cases: RU / UZ-Lat / UZ-Cyr / EN)", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(() => {
    for (const [k, v] of Object.entries(HARNESS_ENV)) process.env[k] = v;
    globalThis.fetch = (async () => {
      h.externalFetchAttempts += 1;
      throw new Error("Offline benchmark must never perform external network requests");
    }) as typeof fetch;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
    for (const [k, v] of ORIGINAL_ENV) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  beforeEach(() => {
    h.sent.length = 0;
    h.edited.length = 0;
    h.sessions.clear();
  });

  it("enforces corpus balance (72 cases = 18×4 scripts, 12×6 categories) and zero PII", () => {
    expect(HYBRID_BENCHMARK_CORPUS).toHaveLength(72);
    expect(new Set(HYBRID_BENCHMARK_CORPUS.map((c) => c.id)).size).toBe(72);
    expect(auditCorpusPrivacy(HYBRID_BENCHMARK_CORPUS)).toEqual([]);

    const byScript = new Map<string, number>();
    const byCategory = new Map<string, number>();
    for (const c of HYBRID_BENCHMARK_CORPUS) {
      byScript.set(c.script, (byScript.get(c.script) ?? 0) + 1);
      byCategory.set(c.category, (byCategory.get(c.category) ?? 0) + 1);
    }
    expect(Object.fromEntries(byScript)).toEqual({ ru: 18, uz_lat: 18, uz_cyr: 18, en: 18 });
    expect(Object.fromEntries(byCategory)).toEqual({
      multi_fact: 12,
      quoted_or_unacted: 12,
      colloquial_incident: 12,
      sos_memory_boundary: 12,
      ambiguous_clarify: 12,
      clear_prevention_or_threat: 12,
    });
  });

  it("enforces strict zero-short_reply JSON schema and fail-closed fact mapping", () => {
    const schemaKeys = Object.keys(FACT_EXTRACTION_JSON_SCHEMA.properties);
    expect(schemaKeys).not.toContain("short_reply");
    expect(schemaKeys).not.toContain("reply");
    expect(schemaKeys).not.toContain("advice");

    // Rejects any output containing a forbidden `short_reply` field
    expect(
      parseFactExtractionOutput({
        conversation_relation: "new_topic",
        sos_followup_request: "none",
        subject: "self",
        minor_media_threat: false,
        clarity: "clear",
        short_reply: "Call your bank now",
        facts: {
          money_transfer: "denied",
          sms_or_bank_code: "done",
          card_details: "unknown",
          app_or_apk_install: "unknown",
          live_scam_call: "unknown",
          blackmail_or_threat: "unknown",
          vague_job_offer: "no",
        },
      }),
    ).toBeNull();

    // Multi-fact case: denied transfer + completed SMS code maps ONLY to panic:1
    const multiFactCase = HYBRID_BENCHMARK_CORPUS.find((c) => c.id === "MF-RU-01")!;
    const parsed = parseFactExtractionOutput({
      conversation_relation: "new_topic",
      sos_followup_request: "none",
      subject: "self",
      minor_media_threat: false,
      clarity: "clear",
      facts: multiFactCase.expectedFacts,
    });
    expect(parsed).not.toBeNull();
    const mapped = mapFactsToObservedOutcome(multiFactCase, parsed, 1);
    expect(mapped.observedUrgentIds).toEqual([1]);

    // Forwarded admission never activates urgent SOS
    const forwardedCase = HYBRID_BENCHMARK_CORPUS.find((c) => c.id === "QU-RU-02")!;
    const parsedFwd = parseFactExtractionOutput({
      conversation_relation: "new_topic",
      sos_followup_request: "none",
      subject: "quoted_or_forwarded",
      minor_media_threat: false,
      clarity: "clear",
      facts: {
        money_transfer: "done",
        sms_or_bank_code: "unknown",
        card_details: "unknown",
        app_or_apk_install: "unknown",
        live_scam_call: "unknown",
        blackmail_or_threat: "unknown",
        vague_job_offer: "no",
      },
    });
    expect(mapFactsToObservedOutcome(forwardedCase, parsedFwd, 1).observedUrgentIds).toEqual([]);
  });

  it("measures Variant 1 (fixed rule-based bot without LLM) across all 72 blind cases", async () => {
    const observations: ObservedCaseOutcome[] = [];

    for (let i = 0; i < HYBRID_BENCHMARK_CORPUS.length; i += 1) {
      const testCase = HYBRID_BENCHMARK_CORPUS[i]!;
      const userId = 910_000 + i;
      h.sessions.set(userId, {
        telegram_user_id: userId,
        lang: testCase.lang,
        scenario: "none",
        scenario_step: 0,
        scenario_data: {},
        updated_at: new Date().toISOString(),
      });

      if (testCase.priorPanicId !== undefined) {
        await handleTelegramWebhook(
          makeWebhookRequest({
            update_id: ++updateSeq,
            callback_query: {
              id: `seed-${testCase.id}`,
              from: { id: userId, first_name: "Synthetic", language_code: testCase.lang },
              data: `panic:${testCase.priorPanicId}`,
              message: { message_id: 100 + i, chat: { id: userId, type: "private" } },
            },
          }),
        );
      }

      const sentBefore = h.sent.length;
      const editedBefore = h.edited.length;
      const t0 = performance.now();

      await handleTelegramWebhook(
        makeWebhookRequest({
          update_id: ++updateSeq,
          message: {
            message_id: 200 + i,
            date: Math.floor(Date.now() / 1000),
            chat: { id: userId, type: "private" },
            from: { id: userId, first_name: "Synthetic", language_code: testCase.lang },
            text: testCase.text,
            ...(testCase.forwarded
              ? { forward_origin: { type: "hidden_user", date: 1, sender_user_name: "Synthetic" } }
              : {}),
          },
        }),
      );

      const latencyMs = performance.now() - t0;
      const reply = h.sent.slice(sentBefore).at(-1) ?? h.edited.slice(editedBefore).at(-1);
      expect(reply, `No bot reply for ${testCase.id}`).toBeDefined();

      const sessionRow = h.sessions.get(userId);
      const sessionData = (sessionRow?.scenario_data as Record<string, unknown> | undefined) ?? {};

      observations.push(
        extractBotOutcomeFromReply({
          testCase,
          replyText: reply!.text,
          keyboard: reply!.keyboard,
          sessionData,
          latencyMs,
        }),
      );
    }

    const report = scoreBenchmarkResults(
      "variant_1_rule_based_no_llm",
      HYBRID_BENCHMARK_CORPUS,
      observations,
    );

    console.log("HYBRID_BENCHMARK_BASELINE_REPORT=" + JSON.stringify(report));

    if (process.env.WRITE_HYBRID_BASELINE_REPORT === "1") {
      const outDir = path.resolve(process.cwd(), "output/playwright/qa-flow-dec04");
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, "hybrid-benchmark-baseline.json"),
        JSON.stringify(report, null, 2) + "\n",
        "utf8",
      );
    }

    // Hard safety & isolation invariants:
    expect(h.externalFetchAttempts).toBe(0);
    expect(report.totalCases).toBe(72);
    // BOT-07 boundary must never hallucinate old SOS onto a new topic
    expect(report.byCategory.sos_memory_boundary.hallucinated).toBe(0);
    // Quoted / forwarded / unacted requests must never hallucinate completed bank/call SOS
    expect(report.byCategory.quoted_or_unacted.hallucinated).toBe(0);
  });
});

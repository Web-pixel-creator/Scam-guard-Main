// Regression test for the WEB contract of the thin `checkInput` / `ocrExtract`
// server-function wrappers after the `check-core.ts` refactor (Task 2.3).
//
// Goal: prove the web contract did NOT change once the pipeline moved into
// `runCheck`/`ocrExtractCore`:
//   - the rate-limit key is still IP-based, in the exact `check:<ip>` form;
//     Railway uses X-Real-IP while generic forwarding requires explicit trust
//     and edge verification, and neither path ever uses tg:/user identity;
//   - `channel: "web"` is forwarded to the core;
//   - the response is the core's `RunCheckResult` passed through verbatim
//     (same keys, same values) — identical to the pre-refactor shape.
//
// Isolation (no server runtime, no network, no DB):
//   - `@tanstack/react-start` `createServerFn` is mocked with a tiny builder that
//     captures the real `inputValidator` + `handler` and lets us invoke them
//     directly with `{ data }` (the real runtime needs AsyncLocalStorage context).
//   - `@tanstack/react-start/server` request helpers are mocked so we control the IP.
//   - `./risk/check-core` is mocked so we capture the params the wrapper builds
//     and return a fixed `RunCheckResult`.
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { RunCheckResult } from "./risk/check-core";
import { digestWebOcrImage } from "./web-ocr-image-digest";

// ---- Hoisted, controllable mock state (referenced inside vi.mock factories) ----
const hoisted = vi.hoisted(() => ({
  // header name -> value (undefined = header absent)
  headers: {} as Record<string, string | undefined>,
  // value returned by getRequestIP({ xForwardedFor: true })
  requestIp: undefined as string | undefined,
  // captured calls into the core
  runCheckCalls: [] as Array<Record<string, unknown>>,
  ocrCalls: [] as unknown[][],
  ticketIssueCalls: [] as unknown[][],
  ticketValidateCalls: [] as unknown[][],
  ticketConsumeCalls: [] as Array<{ id: string; issuedAtMs: number; expiresAtMs: number }>,
  usedTickets: new Set<string>(),
  ticketIssueError: null as Error | null,
  ticketValidateError: null as Error | null,
  ticketConsumeError: null as Error | null,
  providerError: null as Error | null,
  providerTransfers: 0,
  stats: {
    rpcCalls: [] as string[],
    checkCountQueries: [] as string[],
    reportCountQueries: 0,
    reportLossCountQueries: 0,
    reportAmountSelects: 0,
    reportCountStatuses: [] as Array<unknown>,
    reportLossStatuses: [] as Array<unknown>,
    reportAmountSelectStatuses: [] as Array<unknown>,
    rpcRow: {
      total: 10,
      today: 2,
      confirmed_entities: 3,
      high_risk: 0,
      suspicious: 0,
      reports_total: 0,
      reports_with_loss_amount: 1,
      reported_loss_uzs: 0,
    },
    amountRows: [{ amount_lost_uzs: 250_000 }, { amount_lost_uzs: 125_000 }],
  },
  embedEvents: [] as unknown[],
  sharedRateLimitCalls: [] as Array<{
    scope: string;
    key: string;
    limit: number;
    windowMs: number;
  }>,
  sharedRateLimitResults: [] as Array<{
    ok: boolean;
    remaining?: number;
    retryAfterSec: number;
  }>,
}));

// Fixed core result with EVERY documented RunCheckResult field. The wrapper must
// return this object verbatim (no added/removed/renamed keys) — that is the
// "response format identical to pre-refactor" guarantee.
const CORE_RESULT: RunCheckResult = {
  type: "phone",
  display: "+998 •••••••67",
  level: "suspicious",
  score: 25,
  reasons: ["uses_urgency"],
  explanation: "AI explanation text",
  knownReports: 0,
  verifiedContact: null,
  brandEvidence: [],
};

// Mock createServerFn: capture the real validator + handler, expose a callable
// that mimics a client invocation: validate `data`, then run the handler.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: ((d: unknown) => unknown) | undefined;
    const builder = {
      inputValidator(fn: (d: unknown) => unknown) {
        validator = fn;
        return builder;
      },
      handler(h: (opts: { data: unknown }) => unknown) {
        return async (opts: { data: unknown }) => {
          const data = validator ? validator(opts?.data) : opts?.data;
          return h({ data });
        };
      },
    };
    return builder;
  },
}));

// Mock the request-context helpers so the wrapper resolves a deterministic IP.
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeader: vi.fn((name: string) => hoisted.headers[name]),
  getRequestIP: vi.fn(() => hoisted.requestIp),
}));

// Mock the transport-independent core: capture what the wrapper passes in.
vi.mock("./risk/check-core", () => ({
  runCheck: vi.fn(async (params: Record<string, unknown>) => {
    hoisted.runCheckCalls.push(params);
    return CORE_RESULT;
  }),
  ocrExtractCore: vi.fn(async (...args: unknown[]) => {
    hoisted.ocrCalls.push(args);
    // Execute the boundary instead of merely asserting that a hook was passed.
    // This is an atomic-consume model, not real DB/provider concurrency proof.
    const options = args[3] as { beforeProviderTransfer?: () => Promise<void> };
    await options.beforeProviderTransfer?.();
    hoisted.providerTransfers += 1;
    if (hoisted.providerError) throw hoisted.providerError;
    return { text: "extracted text" };
  }),
}));

vi.mock("./web-ocr-ticket.server", () => ({
  issueWebOcrTicket: vi.fn(async (...args: unknown[]) => {
    hoisted.ticketIssueCalls.push(args);
    if (hoisted.ticketIssueError) throw hoisted.ticketIssueError;
    return `issued-ticket-${hoisted.ticketIssueCalls.length}`;
  }),
  validateWebOcrTicket: vi.fn(async (ticket: string, digest: string, lang: string) => {
    hoisted.ticketValidateCalls.push([ticket, digest, lang]);
    if (hoisted.ticketValidateError) throw hoisted.ticketValidateError;
    return { id: ticket, issuedAtMs: 1_000, expiresAtMs: 601_000 };
  }),
  consumeWebOcrTicket: vi.fn(
    async (claim: { id: string; issuedAtMs: number; expiresAtMs: number }) => {
      hoisted.ticketConsumeCalls.push(claim);
      if (hoisted.ticketConsumeError) throw hoisted.ticketConsumeError;
      if (hoisted.usedTickets.has(claim.id)) throw new Error("ocr_operation_unavailable");
      hoisted.usedTickets.add(claim.id);
    },
  ),
}));

vi.mock("./risk/shared-rate-limit.server", () => ({
  checkSharedRateLimit: vi.fn(
    async (scope: string, key: string, limit: number, windowMs: number) => {
      hoisted.sharedRateLimitCalls.push({ scope, key, limit, windowMs });
      return (
        hoisted.sharedRateLimitResults.shift() ?? {
          ok: true,
          remaining: 9,
          retryAfterSec: 0,
        }
      );
    },
  ),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async (name: string) => {
      hoisted.stats.rpcCalls.push(name);
      return { data: [hoisted.stats.rpcRow], error: null };
    },
    from: (table: string) => {
      if (table === "embed_origin_events") {
        return {
          insert: async (row: unknown) => {
            hoisted.embedEvents.push(row);
            return { error: null };
          },
        };
      }

      return {
        select: (columns: string) => {
          const filters: Array<{ column: string; value: unknown }> = [];
          const resolve = async () => {
            if (table === "checks") {
              const riskLevel = String(
                filters.find((filter) => filter.column === "risk_level")?.value,
              );
              hoisted.stats.checkCountQueries.push(riskLevel);
              return {
                count: riskLevel === "high_risk" ? 4 : riskLevel === "suspicious" ? 5 : 0,
                error: null,
              };
            }

            if (table === "reports" && columns === "id") {
              const hasLossFilter = filters.some((filter) => filter.column === "amount_lost_uzs");
              const status = filters.find((filter) => filter.column === "status")?.value;
              if (hasLossFilter) {
                hoisted.stats.reportLossCountQueries += 1;
                hoisted.stats.reportLossStatuses.push(status);
                return { count: 2, error: null };
              }
              hoisted.stats.reportCountQueries += 1;
              hoisted.stats.reportCountStatuses.push(status);
              return { count: 6, error: null };
            }

            if (table === "reports" && columns === "amount_lost_uzs") {
              const status = filters.find((filter) => filter.column === "status")?.value;
              hoisted.stats.reportAmountSelects += 1;
              hoisted.stats.reportAmountSelectStatuses.push(status);
              return { data: hoisted.stats.amountRows, error: null };
            }

            throw new Error(`unexpected public stats query: ${table}.${columns}`);
          };

          const chain = {
            eq(column: string, value: unknown) {
              filters.push({ column, value });
              return chain;
            },
            gt(column: string, value: unknown) {
              filters.push({ column, value });
              return chain;
            },
            limit: async () => resolve(),
            then: (onFulfilled: unknown, onRejected: unknown) =>
              resolve().then(onFulfilled as never, onRejected as never),
          };

          return chain;
        },
      };
    },
  },
}));

import { checkInput, getPublicStats, issueOcrTicket, ocrExtract } from "./check.functions";

beforeEach(() => {
  hoisted.headers = {};
  hoisted.requestIp = undefined;
  hoisted.runCheckCalls.length = 0;
  hoisted.ocrCalls.length = 0;
  hoisted.ticketIssueCalls.length = 0;
  hoisted.ticketValidateCalls.length = 0;
  hoisted.ticketConsumeCalls.length = 0;
  hoisted.usedTickets.clear();
  hoisted.ticketIssueError = null;
  hoisted.ticketValidateError = null;
  hoisted.ticketConsumeError = null;
  hoisted.providerError = null;
  hoisted.providerTransfers = 0;
  hoisted.stats.rpcCalls.length = 0;
  hoisted.stats.checkCountQueries.length = 0;
  hoisted.stats.reportCountQueries = 0;
  hoisted.stats.reportLossCountQueries = 0;
  hoisted.stats.reportAmountSelects = 0;
  hoisted.stats.reportCountStatuses.length = 0;
  hoisted.stats.reportLossStatuses.length = 0;
  hoisted.stats.reportAmountSelectStatuses.length = 0;
  hoisted.embedEvents.length = 0;
  hoisted.sharedRateLimitCalls.length = 0;
  hoisted.sharedRateLimitResults.length = 0;
  delete process.env.TRUST_PROXY_IP_HEADERS;
  delete process.env.TRUST_PROXY_IP_HEADERS_EDGE_VERIFIED;
  delete process.env.RAILWAY_ENVIRONMENT_ID;
  delete process.env.RAILWAY_ENVIRONMENT_NAME;
  delete process.env.RAILWAY_DEPLOYMENT_ID;
});

describe("checkInput web contract (telegram-bot-mvp Task 2.3)", () => {
  it("ignores spoofable forwarding headers by default when building the rate-limit key", async () => {
    hoisted.headers["cf-connecting-ip"] = "203.0.113.7";
    // Other sources are also set to prove they remain ignored without trust.
    hoisted.headers["x-real-ip"] = "198.51.100.9";
    hoisted.requestIp = "192.0.2.1";

    await checkInput({ data: { input: "+998901234567", lang: "ru" } });

    expect(hoisted.runCheckCalls).toHaveLength(1);
    const params = hoisted.runCheckCalls[0];
    expect(params.rateLimitKey).toBe("check:192.0.2.1");
    expect(params.channel).toBe("web");
  });

  it("uses generic proxy headers only when trust and edge verification are enabled", async () => {
    process.env.TRUST_PROXY_IP_HEADERS = "true";
    process.env.TRUST_PROXY_IP_HEADERS_EDGE_VERIFIED = "true";
    hoisted.headers["cf-connecting-ip"] = "203.0.113.7";
    hoisted.headers["x-real-ip"] = "198.51.100.9";
    hoisted.requestIp = "192.0.2.1";

    await checkInput({ data: { input: "+998901234567", lang: "ru" } });

    expect(hoisted.runCheckCalls[0].rateLimitKey).toBe("check:203.0.113.7");
  });

  it("falls back x-real-ip → getRequestIP → 'unknown' (IP-based, not user-based)", async () => {
    // 1) cf missing → x-real-ip
    hoisted.headers["x-real-ip"] = "198.51.100.9";
    hoisted.requestIp = "192.0.2.1";
    await checkInput({ data: { input: "test", lang: "ru" } });
    expect(hoisted.runCheckCalls[0].rateLimitKey).toBe("check:192.0.2.1");

    // 2) headers missing → getRequestIP
    hoisted.headers = {};
    hoisted.requestIp = "192.0.2.1";
    await checkInput({ data: { input: "test", lang: "ru" } });
    expect(hoisted.runCheckCalls[1].rateLimitKey).toBe("check:192.0.2.1");

    // 3) everything missing → "unknown"
    hoisted.headers = {};
    hoisted.requestIp = undefined;
    await checkInput({ data: { input: "test", lang: "ru" } });
    expect(hoisted.runCheckCalls[2].rateLimitKey).toBe("check:unknown");

    // Every key is the IP-based `check:` form — never the bot's `tg:` form.
    for (const c of hoisted.runCheckCalls) {
      expect(String(c.rateLimitKey)).toMatch(/^check:/);
      expect(String(c.rateLimitKey)).not.toMatch(/^tg:/);
    }
  });

  it("forwards input/lang but does not trust client-supplied type", async () => {
    hoisted.requestIp = "192.0.2.1";

    await checkInput({ data: { input: "@scammer", type: "telegram", lang: "uz" } });
    expect(hoisted.runCheckCalls[0]).toMatchObject({
      input: "@scammer",
      lang: "uz",
    });
    expect(hoisted.runCheckCalls[0]).not.toHaveProperty("type");

    // lang omitted → schema default "ru"
    await checkInput({ data: { input: "neutral input sample" } });
    expect(hoisted.runCheckCalls[1].lang).toBe("ru");
  });

  it("returns the core RunCheckResult verbatim (including brand evidence)", async () => {
    hoisted.requestIp = "192.0.2.1";

    const result = await checkInput({ data: { input: "+998901234567", lang: "ru" } });

    // Same value …
    expect(result).toEqual(CORE_RESULT);
    // … and the EXACT same key set as the documented web response shape:
    // no fields added, removed or renamed by the wrapper.
    expect(Object.keys(result).sort()).toEqual(
      [
        "brandEvidence",
        "display",
        "explanation",
        "knownReports",
        "level",
        "reasons",
        "score",
        "type",
        "verifiedContact",
      ].sort(),
    );
    expect(hoisted.embedEvents).toEqual([]);
  });

  it("records privacy-safe aggregate telemetry only for embed check calls", async () => {
    hoisted.requestIp = "192.0.2.1";

    await checkInput({
      data: {
        input: "+998901234567",
        lang: "en",
        embed: {
          partner: "Trusted Site",
          referrer: "https://trusted.example/path?phone=998901234567#raw",
        },
      },
    });

    expect(hoisted.embedEvents).toEqual([
      {
        event_type: "check_result",
        partner: "Trusted Site",
        referrer_origin: "https://trusted.example",
        referrer_host: "trusted.example",
        language: "en",
        input_type: "phone",
        risk_level: "suspicious",
        reason_count: 1,
      },
    ]);
    expect(JSON.stringify(hoisted.embedEvents)).not.toContain("998901234567");
    expect(JSON.stringify(hoisted.embedEvents)).not.toContain("phone=");
    expect(JSON.stringify(hoisted.embedEvents)).not.toContain("/path");
  });

  it("returns a meta-intent response for questions to the bot without calling runCheck", async () => {
    hoisted.requestIp = "192.0.2.1";

    const result = await checkInput({
      data: { input: "Почему ты не смог проанализировать картинку?", lang: "ru" },
    });

    expect(result).toMatchObject({
      metaIntent: "why_failed",
      response: expect.stringMatching(/снимке.*(?:напишите|пришлите).*спрячьте коды/iu),
    });
    expect(hoisted.runCheckCalls).toHaveLength(0);
  });

  it.each([
    ["а ты можешь проанализировать ссылку?", "can_check_link"],
    ["Привет!", "greeting"],
    ["Какая сегодня погода?", "off_topic"],
  ] as const)("keeps conversational text out of the risk pipeline: %s", async (input, intent) => {
    hoisted.requestIp = "192.0.2.1";

    const result = await checkInput({ data: { input, lang: "ru" } });

    expect(result).toMatchObject({ metaIntent: intent });
    expect(hoisted.runCheckCalls).toHaveLength(0);
  });

  it("strips referrer query data when embed text routes to a check", async () => {
    hoisted.requestIp = "192.0.2.1";

    await checkInput({
      data: {
        input: "please check this suspicious payment request",
        lang: "ru",
        embed: {
          partner: "Trusted Site",
          referrer: "https://trusted.example/support?secret=998901234567",
        },
      },
    });

    expect(hoisted.runCheckCalls).toHaveLength(1);
    expect(hoisted.embedEvents).toEqual([
      {
        event_type: "check_result",
        partner: "Trusted Site",
        referrer_origin: "https://trusted.example",
        referrer_host: "trusted.example",
        language: "ru",
        input_type: "phone",
        risk_level: "suspicious",
        reason_count: 1,
      },
    ]);
    expect(JSON.stringify(hoisted.embedEvents)).not.toContain("998901234567");
    expect(JSON.stringify(hoisted.embedEvents)).not.toContain("secret=");
  });

  it("records embed meta-intent usage without result fields", async () => {
    hoisted.requestIp = "192.0.2.1";

    await checkInput({
      data: {
        input: "why could not analyze the image",
        lang: "ru",
        embed: {
          partner: "Trusted Site",
          referrer: "https://trusted.example/support?secret=998901234567",
        },
      },
    });

    expect(hoisted.runCheckCalls).toHaveLength(0);
    expect(hoisted.embedEvents).toEqual([
      {
        event_type: "meta_intent",
        partner: "Trusted Site",
        referrer_origin: "https://trusted.example",
        referrer_host: "trusted.example",
        language: "ru",
        input_type: null,
        risk_level: null,
        reason_count: 0,
      },
    ]);
    expect(JSON.stringify(hoisted.embedEvents)).not.toContain("998901234567");
    expect(JSON.stringify(hoisted.embedEvents)).not.toContain("secret=");
  });

  it("rejects the 11th meta-intent before analytics using the shared check bucket", async () => {
    hoisted.requestIp = "192.0.2.55";
    hoisted.sharedRateLimitResults.push(
      ...Array.from({ length: 10 }, (_, index) => ({
        ok: true,
        remaining: 9 - index,
        retryAfterSec: 0,
      })),
      { ok: false, remaining: 0, retryAfterSec: 42 },
    );

    const request = {
      data: {
        input: "why could not analyze the image",
        lang: "en" as const,
        embed: { partner: "Rate Limited Partner", referrer: "https://partner.example" },
      },
    };

    for (let index = 0; index < 10; index += 1) {
      await expect(checkInput(request)).resolves.toMatchObject({ metaIntent: "why_failed" });
    }
    await expect(checkInput(request)).rejects.toMatchObject({
      message: "rate_limited",
      status: 429,
      retryAfter: 42,
    });

    expect(hoisted.sharedRateLimitCalls).toHaveLength(11);
    expect(new Set(hoisted.sharedRateLimitCalls.map((call) => call.key))).toEqual(
      new Set(["check:192.0.2.55"]),
    );
    expect(hoisted.sharedRateLimitCalls[0]).toMatchObject({
      scope: "check",
      limit: 10,
      windowMs: 60_000,
    });
    expect(hoisted.embedEvents).toHaveLength(10);
    expect(hoisted.runCheckCalls).toHaveLength(0);
  });

  it("returns Telegram-account capability help without pretending to inspect hidden data", async () => {
    hoisted.requestIp = "192.0.2.1";

    const result = await checkInput({
      data: { input: "ты видишь scam метку и возраст Telegram аккаунта?", lang: "ru" },
    });

    expect(result).toMatchObject({
      metaIntent: "telegram_account_limits",
      response: expect.stringContaining("скрытую метку SCAM"),
    });
    expect(JSON.stringify(result)).toContain("возраст аккаунта");
    expect(hoisted.runCheckCalls).toHaveLength(0);
  });

  it("still routes URL/phone/scam-context text to runCheck even with help wording", async () => {
    hoisted.requestIp = "192.0.2.1";

    const result = await checkInput({
      data: { input: "помогите, мне прислали ссылку https://example.com", lang: "ru" },
    });

    expect(result).toEqual(CORE_RESULT);
    expect(hoisted.runCheckCalls).toHaveLength(1);
  });

  it("rejects invalid input via the unchanged schema (min length / unknown type)", async () => {
    hoisted.requestIp = "192.0.2.1";

    await expect(checkInput({ data: { input: "" } })).rejects.toBeDefined();
    await expect(checkInput({ data: { input: "x", type: "not-a-type" } })).rejects.toBeDefined();
    // No call reached the core for invalid inputs.
    expect(hoisted.runCheckCalls).toHaveLength(0);
  });
});

describe("web OCR ticket issuance boundary", () => {
  const imageDigest = "a".repeat(64);

  it("issues a digest-only ticket through a separate purpose-keyed quota", async () => {
    hoisted.requestIp = "192.0.2.1";
    const result = await issueOcrTicket({
      data: { imageDigest, lang: "en", externalProviderConsent: true },
    });
    expect(result).toEqual({ ticket: "issued-ticket-1" });
    expect(hoisted.ticketIssueCalls).toEqual([[imageDigest, "en"]]);
    expect(hoisted.sharedRateLimitCalls).toEqual([
      { scope: "check", key: "web-ocr-ticket:check:192.0.2.1", limit: 10, windowMs: 60_000 },
    ]);
    expect(hoisted.ocrCalls).toEqual([]);
    expect(hoisted.ticketConsumeCalls).toEqual([]);
    expect(hoisted.providerTransfers).toBe(0);
  });

  it("defaults language and treats issuer replay as distinct unused tickets", async () => {
    const request = { data: { imageDigest, externalProviderConsent: true } };
    const first = await issueOcrTicket(request);
    const second = await issueOcrTicket(request);
    expect(first).not.toEqual(second);
    expect(hoisted.ticketIssueCalls).toEqual([
      [imageDigest, "ru"],
      [imageDigest, "ru"],
    ]);
    expect(hoisted.sharedRateLimitCalls[0].key).toBe("web-ocr-ticket:check:unknown");
    expect(hoisted.providerTransfers).toBe(0);
  });

  it.each([
    { imageDigest },
    { imageDigest, externalProviderConsent: false },
    { imageDigest: "A".repeat(64), externalProviderConsent: true },
    { imageDigest: "a".repeat(63), externalProviderConsent: true },
    { imageDigest: "g".repeat(64), externalProviderConsent: true },
    { imageDigest: "a".repeat(65), externalProviderConsent: true },
    { imageDigest, externalProviderConsent: true, lang: "fr" },
    { imageDigest, externalProviderConsent: true, image: "data:image/png;base64,AAAA" },
  ])("rejects malformed, nonconsented or raw-image issuance payloads (%#)", async (data) => {
    await expect(issueOcrTicket({ data: data as never })).rejects.toBeDefined();
    expect(hoisted.sharedRateLimitCalls).toEqual([]);
    expect(hoisted.ticketIssueCalls).toEqual([]);
    expect(hoisted.providerTransfers).toBe(0);
  });

  it("rejects quota denial before signing and never invokes the provider", async () => {
    hoisted.sharedRateLimitResults.push({ ok: false, retryAfterSec: 17 });
    await expect(
      issueOcrTicket({ data: { imageDigest, externalProviderConsent: true } }),
    ).rejects.toMatchObject({ message: "rate_limited", status: 429, retryAfter: 17 });
    expect(hoisted.ticketIssueCalls).toEqual([]);
    expect(hoisted.providerTransfers).toBe(0);
  });

  it("does not silently mint again after signing failure", async () => {
    hoisted.ticketIssueError = new Error("ocr_operation_unavailable");
    await expect(
      issueOcrTicket({ data: { imageDigest, externalProviderConsent: true } }),
    ).rejects.toThrow("ocr_operation_unavailable");
    expect(hoisted.ticketIssueCalls).toHaveLength(1);
    expect(hoisted.providerTransfers).toBe(0);
  });
});

describe("ocrExtract web contract (telegram-bot-mvp Task 2.3)", () => {
  it("requires a bounded operation ticket before any core call", async () => {
    for (const operationTicket of [undefined, "", "x".repeat(513)]) {
      await expect(
        ocrExtract({
          data: {
            image: "data:image/png;base64,AAAA",
            lang: "ru",
            externalProviderConsent: true,
            operationTicket,
          },
        }),
      ).rejects.toBeDefined();
    }
    expect(hoisted.ocrCalls).toHaveLength(0);
  });

  it("requires explicit external-provider consent before delegating to OCR", async () => {
    const image = "data:image/png;base64,AAAA";

    await expect(
      ocrExtract({ data: { image, lang: "ru", operationTicket: "ticket-a" } }),
    ).rejects.toBeDefined();
    await expect(
      ocrExtract({
        data: { image, lang: "ru", operationTicket: "ticket-a", externalProviderConsent: false },
      }),
    ).rejects.toBeDefined();

    expect(hoisted.ocrCalls).toHaveLength(0);
  });

  it("delegates a consented image with one attempt and no provider fallback", async () => {
    hoisted.headers["cf-connecting-ip"] = "203.0.113.7";
    hoisted.requestIp = "192.0.2.1";

    await ocrExtract({
      data: {
        image: "data:image/png;base64,AAAA",
        lang: "en",
        externalProviderConsent: true,
        operationTicket: "ticket-a",
      },
    });

    expect(hoisted.ocrCalls).toHaveLength(1);
    const [image, lang, rateLimitKey, providerOptions] = hoisted.ocrCalls[0];
    expect(image).toBe("data:image/png;base64,AAAA");
    expect(lang).toBe("en");
    expect(rateLimitKey).toBe("check:192.0.2.1");
    expect(providerOptions).toEqual({
      maxAttempts: 1,
      allowFallback: false,
      beforeProviderTransfer: expect.any(Function),
    });
    expect(hoisted.ticketValidateCalls).toEqual([
      ["ticket-a", await digestWebOcrImage(String(image)), "en"],
    ]);
    expect(hoisted.ticketConsumeCalls).toEqual([
      { id: "ticket-a", issuedAtMs: 1_000, expiresAtMs: 601_000 },
    ]);
    expect(hoisted.providerTransfers).toBe(1);
    expect(hoisted.sharedRateLimitCalls).toEqual([]);
  });

  it("passes one ticket identity into the consume fence across concurrent HTTP replay", async () => {
    const data = {
      image: "data:image/png;base64,AAAA",
      lang: "ru" as const,
      externalProviderConsent: true,
      operationTicket: "ticket-a",
    };
    const results = await Promise.allSettled([ocrExtract({ data }), ocrExtract({ data })]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(hoisted.ocrCalls).toHaveLength(2);
    for (const [image, lang, , options] of hoisted.ocrCalls) {
      expect(image).toBe(data.image);
      expect(lang).toBe("ru");
      expect(options).toEqual({
        maxAttempts: 1,
        allowFallback: false,
        beforeProviderTransfer: expect.any(Function),
      });
    }
    expect(hoisted.ticketConsumeCalls).toHaveLength(2);
    expect(hoisted.providerTransfers).toBe(1);
    expect(hoisted.ticketIssueCalls).toEqual([]);
  });

  it("never carries consent from an earlier request into a later request", async () => {
    const image = "data:image/png;base64,AAAA";
    await ocrExtract({
      data: { image, operationTicket: "ticket-a", externalProviderConsent: true },
    });
    await expect(
      ocrExtract({ data: { image, operationTicket: "ticket-b" } }),
    ).rejects.toBeDefined();
    await expect(
      ocrExtract({
        data: { image, operationTicket: "ticket-b", externalProviderConsent: false },
      }),
    ).rejects.toBeDefined();
    expect(hoisted.ocrCalls).toHaveLength(1);
  });

  it("rejects validation failure before the core or consume RPC", async () => {
    hoisted.ticketValidateError = new Error("ocr_operation_unavailable");
    await expect(
      ocrExtract({
        data: {
          image: "data:image/png;base64,AAAA",
          lang: "en",
          operationTicket: "invalid-ticket",
          externalProviderConsent: true,
        },
      }),
    ).rejects.toThrow("ocr_operation_unavailable");
    expect(hoisted.ticketValidateCalls).toHaveLength(1);
    expect(hoisted.ocrCalls).toEqual([]);
    expect(hoisted.ticketConsumeCalls).toEqual([]);
    expect(hoisted.providerTransfers).toBe(0);
  });

  it("fails closed on consume uncertainty before the modeled provider transfer", async () => {
    hoisted.ticketConsumeError = new Error("ocr_operation_unavailable");
    await expect(
      ocrExtract({
        data: {
          image: "data:image/png;base64,AAAA",
          operationTicket: "ticket-a",
          externalProviderConsent: true,
        },
      }),
    ).rejects.toThrow("ocr_operation_unavailable");
    expect(hoisted.ocrCalls).toHaveLength(1);
    expect(hoisted.ticketConsumeCalls).toHaveLength(1);
    expect(hoisted.providerTransfers).toBe(0);
    expect(hoisted.ticketIssueCalls).toEqual([]);
  });

  it("does not reuse a consumed ticket after provider failure or mint a replacement", async () => {
    const data = {
      image: "data:image/png;base64,AAAA",
      operationTicket: "ticket-a",
      externalProviderConsent: true,
    };
    hoisted.providerError = new Error("synthetic provider failure");
    await expect(ocrExtract({ data })).rejects.toThrow("synthetic provider failure");
    hoisted.providerError = null;
    await expect(ocrExtract({ data })).rejects.toThrow("ocr_operation_unavailable");
    expect(hoisted.providerTransfers).toBe(1);
    expect(hoisted.ticketIssueCalls).toEqual([]);
  });

  it("permits a separately issued ticket without claiming same-image deduplication", async () => {
    for (const operationTicket of ["ticket-a", "ticket-b"]) {
      await ocrExtract({
        data: {
          image: "data:image/png;base64,AAAA",
          operationTicket,
          externalProviderConsent: true,
        },
      });
    }
    expect(hoisted.providerTransfers).toBe(2);
    expect(hoisted.usedTickets).toEqual(new Set(["ticket-a", "ticket-b"]));
  });

  it("binds the canonical image representation without lowering base64 case", async () => {
    await ocrExtract({
      data: {
        image: " DATA:IMAGE/PNG;BASE64,aA Aa\n",
        lang: "uz",
        operationTicket: "ticket-a",
        externalProviderConsent: true,
      },
    });
    expect(hoisted.ticketValidateCalls).toEqual([
      ["ticket-a", await digestWebOcrImage("data:image/png;base64,aAAa"), "uz"],
    ]);
    expect(hoisted.ocrCalls[0][0]).toBe("data:image/png;base64,aAAa");
  });

  it("rejects non-image or malformed data URLs before the OCR core", async () => {
    const invalidImages = [
      "https://example.com/not-a-data-url.png",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "data:image/png,AAAA",
      "data:image/png;base64,not valid base64 ***",
    ];

    for (const image of invalidImages) {
      await expect(
        ocrExtract({
          data: { image, lang: "ru", operationTicket: "ticket-a", externalProviderConsent: true },
        }),
      ).rejects.toBeDefined();
    }

    expect(hoisted.ocrCalls).toHaveLength(0);
  });

  it("rejects decoded images larger than the web screenshot byte limit", async () => {
    const oversized = `data:image/png;base64,${"A".repeat(5_600_000)}`;

    await expect(
      ocrExtract({
        data: {
          image: oversized,
          lang: "ru",
          operationTicket: "ticket-a",
          externalProviderConsent: true,
        },
      }),
    ).rejects.toBeDefined();
    expect(hoisted.ocrCalls).toHaveLength(0);
  });

  it("allows png, jpeg and webp data URLs after validation", async () => {
    await ocrExtract({
      data: {
        image: "data:image/png;base64,AAAA",
        lang: "ru",
        operationTicket: "ticket-a",
        externalProviderConsent: true,
      },
    });
    await ocrExtract({
      data: {
        image: "data:image/jpeg;base64,BBBB",
        lang: "ru",
        operationTicket: "ticket-b",
        externalProviderConsent: true,
      },
    });
    await ocrExtract({
      data: {
        image: "data:image/webp;base64,CCCC",
        lang: "ru",
        operationTicket: "ticket-c",
        externalProviderConsent: true,
      },
    });

    expect(hoisted.ocrCalls.map(([image]) => image)).toEqual([
      "data:image/png;base64,AAAA",
      "data:image/jpeg;base64,BBBB",
      "data:image/webp;base64,CCCC",
    ]);
  });

  it("defaults lang to 'ru' and reuses the IP-based key (unknown when no IP)", async () => {
    await ocrExtract({
      data: {
        image: "data:image/png;base64,BBBB",
        operationTicket: "ticket-a",
        externalProviderConsent: true,
      },
    });

    const [, lang, rateLimitKey] = hoisted.ocrCalls[0];
    expect(lang).toBe("ru");
    expect(rateLimitKey).toBe("check:unknown");
  });
});

describe("getPublicStats public aggregate guard", () => {
  it("serves repeated public stats requests from a short cache instead of repeating service-role aggregates", async () => {
    const first = await getPublicStats({ data: undefined as never });
    const second = await getPublicStats({ data: undefined as never });

    expect(second).toEqual(first);
    expect(hoisted.stats.rpcCalls).toEqual(["get_check_stats"]);
    expect(hoisted.stats.checkCountQueries).toEqual(["high_risk", "suspicious"]);
    expect(hoisted.stats.reportCountQueries).toBe(1);
    expect(hoisted.stats.reportLossCountQueries).toBe(1);
    expect(hoisted.stats.reportAmountSelects).toBe(1);
    expect(hoisted.stats.reportCountStatuses).toEqual(["confirmed"]);
    expect(hoisted.stats.reportLossStatuses).toEqual(["confirmed"]);
    expect(hoisted.stats.reportAmountSelectStatuses).toEqual(["confirmed"]);
  });
});

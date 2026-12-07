import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  reportRows: [] as Array<Record<string, unknown>>,
  entityInserts: [] as Array<Record<string, unknown>>,
  entityUpdates: [] as Array<Record<string, unknown>>,
  reputationUpserts: [] as Array<Record<string, unknown>>,
  moderationNotices: [] as Array<Record<string, unknown>>,
  existingReportIds: [] as Array<string>,
  existingReportsByHash: new Map<string, Record<string, unknown>>(),
  reportHashQueries: [] as string[],
  existingEntity: null as null | { id: string; report_count: number },
}));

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

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      if (table === "reports") {
        return {
          insert: async (row: Record<string, unknown>) => {
            hoisted.reportRows.push(row);
            return { data: null, error: null };
          },
          select: () => ({
            eq: (_column: string, hash: string) => ({
              gte: () => ({
                limit: () => {
                  hoisted.reportHashQueries.push(hash);
                  const row = hoisted.existingReportsByHash.get(hash);
                  return Promise.resolve({
                    data: row ? [row] : hoisted.existingReportIds.map((id) => ({ id })),
                    error: null,
                  });
                },
              }),
            }),
          }),
        };
      }

      if (table === "entities") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: hoisted.existingEntity, error: null }),
            }),
          }),
          insert: async (row: Record<string, unknown>) => {
            hoisted.entityInserts.push(row);
            return { data: null, error: null };
          },
          update: (row: Record<string, unknown>) => ({
            eq: async () => {
              hoisted.entityUpdates.push(row);
              return { data: null, error: null };
            },
          }),
        };
      }

      if (table === "telegram_reputation_targets") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
          insert: async (row: Record<string, unknown>) => {
            hoisted.reputationUpserts.push(row);
            return { data: null, error: null };
          },
          update: (row: Record<string, unknown>) => ({
            eq: async () => {
              hoisted.reputationUpserts.push(row);
              return { data: null, error: null };
            },
          }),
        };
      }

      throw new Error(`unexpected table: ${table}`);
    },
  },
}));

vi.mock("@/lib/telegram/moderation-notifier.server", () => ({
  notifyModeration: async (notice: Record<string, unknown>) => {
    hoisted.moderationNotices.push(notice);
    return { ok: true };
  },
}));

import { INCIDENT_ONLY_REDACTED_VALUE } from "./report-boundary";
import {
  prepareReportIdentifier,
  reportRateLimitKeyForTelegram,
  submitPreparedReportCore,
  submitReport,
  submitReportCore,
} from "./report.functions";
import { hashIdentifierCandidates } from "./risk/hash";

const maxDigitRun = (s: string): number =>
  Math.max(0, ...(s.match(/\d+/g) ?? []).map((run) => run.length));

beforeEach(() => {
  hoisted.reportRows.length = 0;
  hoisted.entityInserts.length = 0;
  hoisted.entityUpdates.length = 0;
  hoisted.reputationUpserts.length = 0;
  hoisted.moderationNotices.length = 0;
  hoisted.existingReportIds.length = 0;
  hoisted.existingReportsByHash.clear();
  hoisted.reportHashQueries.length = 0;
  hoisted.existingEntity = null;
});

describe("submitReport privacy", () => {
  it("masks a synthetic alphabetic password after a Russian copula before storing the report", async () => {
    await submitReportCore(
      { value: "@example", description: "Мой пароль это qwerty", lang: "ru" },
      "web-copula-redaction",
    );
    expect(hoisted.reportRows).toHaveLength(1);
    expect(JSON.stringify([...hoisted.reportRows, ...hoisted.moderationNotices])).not.toContain(
      "qwerty",
    );
  });
  it.each([
    ["ru", "12 500,00", 12500],
    ["uz", "150 ming", 150000],
    ["uz", "150 минг сўм", 150000],
    ["uz", "йўқ", 0],
    ["en", "12,500.00", 12500],
    ["ru", "150 тысяч", 150000],
    ["ru", "0", 0],
    ["uz", "", null],
  ] as const)("web form → moderation: %s / %s", async (lang, amount, expected) => {
    const { prepareWebReport } = await import("./web-report-input");
    const prepared = prepareWebReport({ value: "", description: "Example incident", amount, lang });
    if (!prepared.ok) throw new Error("Unexpected form error");
    const result = await submitReportCore(prepared.data, "web-form:" + lang + amount);
    expect(result.ok).toBe(true);
    expect(hoisted.reportRows[0]).toMatchObject({
      amount_lost_uzs: expected,
      redacted_value: INCIDENT_ONLY_REDACTED_VALUE,
    });
    expect(hoisted.moderationNotices[0]).toMatchObject({
      amountLostUzs: expected,
      incidentOnly: true,
    });
    expect(hoisted.entityInserts).toHaveLength(0);
  });

  it("keeps a real contact and rejects ambiguous amounts or a whitespace-only description before submit", async () => {
    const { prepareWebReport } = await import("./web-report-input");
    const form = {
      lang: "ru" as const,
      amount: "",
      description: "Example report",
      value: "@example",
    };
    expect(prepareWebReport(form)).toMatchObject({
      ok: true,
      data: { value: "@example", incidentOnly: false },
    });
    for (const amount of ["100 или 500", "-5", "12,50", "10 000 000 001"])
      expect(prepareWebReport({ ...form, amount })).toEqual({ ok: false, field: "amount" });
    expect(prepareWebReport({ ...form, description: "  abc  " })).toEqual({
      ok: false,
      field: "description",
    });
  });
  it("deduplicates against the previous pepper and preserves the established canonical hash", async () => {
    vi.stubEnv("HASH_PEPPER_SECRET", "old-report-test-pepper");
    vi.stubEnv("HASH_PEPPER_ACTIVE_VERSION", "v2");
    vi.stubEnv("HASH_PEPPER_ACTIVE_SECRET", "new-report-test-pepper");
    const normalized = "@fakebank_support";
    const [active, previous] = await hashIdentifierCandidates(normalized);
    if (!active || !previous) throw new Error("expected active and previous report hashes");
    hoisted.existingReportsByHash.set(previous.hash, {
      id: "legacy-report",
      entity_hash: previous.hash,
      entity_hash_version: previous.version,
    });

    const result = await submitReportCore(
      {
        value: normalized,
        description: "Operator asked for an SMS code.",
        lang: "en",
      },
      "report:test:pepper-rotation",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportHashQueries).toContain(previous.hash);
    expect(hoisted.reportRows[0]).toMatchObject({
      entity_hash: previous.hash,
      entity_hash_version: "legacy",
      status: "duplicate",
    });
    expect(hoisted.reportRows[0]?.entity_hash).not.toBe(active.hash);
  });

  it("redacts sensitive data from the report description before persistence", async () => {
    const result = await submitReport({
      data: {
        value: "@fakebank_support",
        type: "telegram",
        description:
          "Menga kod 123456, karta 8600 1234 5678 9012 va telefon +998901234567 yuborildi.",
        scamType: "telegram-bank",
        lang: "ru",
      },
    });

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);

    const description = String(hoisted.reportRows[0].description);
    expect(description).not.toContain("123456");
    expect(description).not.toContain("8600 1234 5678 9012");
    expect(description).not.toContain("+998901234567");
    expect(maxDigitRun(description)).toBeLessThanOrEqual(3);
  });

  it("removes credential classes from every report persistence and notification sink", async () => {
    const password = "Correct-Horse-Battery-Staple";
    const separatedOtp = "9 1 4 2 8 7";
    const recoveryPhrase =
      "apple bicycle candle dragon eagle forest garden harbor island jungle kitten lemon";

    const result = await submitReportCore(
      {
        value: `password = ${password}`,
        description: `OTP: ${separatedOtp}. seed phrase: ${recoveryPhrase}`,
        scamType: "password notifier-secret",
        city: "OTP: 1 2 3 4",
        lang: "en",
      },
      "report:test:credential-sink",
    );

    expect(result).toEqual({ ok: true });
    const allSinkPayloads = JSON.stringify({
      reports: hoisted.reportRows,
      entities: hoisted.entityInserts,
      notices: hoisted.moderationNotices,
    });
    for (const marker of [password, separatedOtp, recoveryPhrase, "notifier-secret", "1 2 3 4"]) {
      expect(allSinkPayloads).not.toContain(marker);
    }
    expect(String(hoisted.reportRows[0].description)).toContain("seed phrase");
  });

  it("redacts narrative identifiers and metadata before persistence", async () => {
    const result = await submitReportCore(
      {
        value: "+998 90 123 45 67",
        type: "text",
        description:
          "Email victim@example.com, Telegram @FakeSupportBot, link https://evil.example/reset?token=secret.",
        scamType: "contact @FakeSupportBot",
        city: "https://city.example/private",
        lang: "ru",
      },
      "report:test:redaction-boundary",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);
    expect(hoisted.reportRows[0]).toMatchObject({
      entity_type: "phone",
    });

    const stored = JSON.stringify(hoisted.reportRows[0]);
    expect(stored).not.toContain("victim@example.com");
    expect(stored).not.toContain("@FakeSupportBot");
    expect(stored).not.toContain("https://evil.example/reset?token=secret");
    expect(stored).not.toContain("https://city.example/private");
    expect(stored).toContain("[telegram]");
    expect(stored).toContain("[link]");

    expect(hoisted.moderationNotices).toHaveLength(1);
    const alert = JSON.stringify(hoisted.moderationNotices[0]);
    expect(alert).not.toContain("@FakeSupportBot");
    expect(alert).not.toContain("https://city.example/private");
  });

  it("fails malformed URL target displays closed before persistence and moderation", async () => {
    const result = await submitReportCore(
      {
        value: "https://victim:secret-token@%",
        description: "Malformed credential-bearing target submitted for review.",
        lang: "ru",
      },
      "report:test:malformed-url-display",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows[0]).toMatchObject({
      entity_type: "url",
      redacted_value: "[link]",
    });
    expect(hoisted.entityInserts[0]).toMatchObject({ display_mask: "[link]" });
    expect(JSON.stringify(hoisted.reportRows)).not.toContain("secret-token");
    expect(JSON.stringify(hoisted.moderationNotices)).not.toContain("secret-token");
  });

  it("redacts Telegram custom schemes from report narratives and metadata", async () => {
    const result = await submitReportCore(
      {
        value: "@FakeSupportBot",
        description: "Contact tg://resolve?domain=Secret_Handle&start=private-token now.",
        scamType: "telegram://resolve?domain=SchemeSecret&start=scam-token",
        city: "tg://resolve?domain=CitySecret&start=city-token",
        lang: "ru",
      },
      "report:test:telegram-custom-scheme",
    );

    expect(result).toEqual({ ok: true });
    const stored = JSON.stringify(hoisted.reportRows[0]);
    expect(stored).not.toContain("Secret_Handle");
    expect(stored).not.toContain("private-token");
    expect(stored).not.toContain("SchemeSecret");
    expect(stored).not.toContain("CitySecret");
    expect(stored).toContain("[telegram]");
  });

  it("accepts a prepared Telegram target without receiving the raw report value", async () => {
    const target = await prepareReportIdentifier("@FakeSupportRaw");
    const result = await submitPreparedReportCore(
      {
        target,
        description: "Email victim@example.com and link https://evil.example/reset?token=secret.",
        scamType: "contact @FakeSupportRaw",
        lang: "ru",
      },
      "report:test:prepared-target",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);
    expect(hoisted.reportRows[0]).toMatchObject({
      entity_type: "telegram",
      entity_hash: target.hash,
      redacted_value: target.display,
    });

    const stored = JSON.stringify(hoisted.reportRows[0]);
    expect(stored).not.toContain("@FakeSupportRaw");
    expect(stored).not.toContain("victim@example.com");
    expect(stored).not.toContain("https://evil.example/reset?token=secret");
  });

  it("stores situation-only reports without creating or updating public entities", async () => {
    const result = await submitReportCore(
      {
        value: INCIDENT_ONLY_REDACTED_VALUE,
        type: "text",
        description: "Victim reports pressure in chat, but has no phone, username, or link.",
        scamType: "social-engineering",
        lang: "ru",
        incidentOnly: true,
      },
      "report:test:incident-only",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);
    expect(hoisted.reportRows[0]).toMatchObject({
      entity_type: "text",
      redacted_value: INCIDENT_ONLY_REDACTED_VALUE,
      scam_type: "social-engineering",
    });
    expect(String(hoisted.reportRows[0].description)).toContain("Victim reports pressure");
    expect(hoisted.entityInserts).toHaveLength(0);
    expect(hoisted.entityUpdates).toHaveLength(0);
  });

  it("treats placeholder-only targets as situation-only reports", async () => {
    const result = await submitReportCore(
      {
        value: "\u2014",
        description: "Victim describes a new scam pattern without a concrete target.",
        lang: "ru",
      },
      "report:test:placeholder-target",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);
    expect(hoisted.reportRows[0]).toMatchObject({
      entity_type: "text",
      redacted_value: INCIDENT_ONLY_REDACTED_VALUE,
    });
    expect(hoisted.entityInserts).toHaveLength(0);
    expect(hoisted.entityUpdates).toHaveLength(0);
    expect(hoisted.moderationNotices[0]).toMatchObject({
      incidentOnly: true,
    });
  });

  it("continues to create an entity candidate when a report names a target", async () => {
    const result = await submitReportCore(
      {
        value: "@fakebank_support_entity",
        type: "telegram",
        description: "Asked for an SMS code during a fake bank support chat.",
        lang: "ru",
      },
      "report:test:target-entity",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);
    expect(hoisted.entityInserts).toHaveLength(1);
    expect(hoisted.entityInserts[0]).toMatchObject({
      entity_type: "telegram",
      display_mask: "@fa•••ty",
      moderation_status: "new",
      report_count: 0,
    });
    expect(hoisted.reputationUpserts).toHaveLength(1);
    expect(hoisted.reputationUpserts[0]).toMatchObject({
      target_type: "public_username",
      source_type: "user_submitted_unverified",
      confidence: "low",
      moderation_status: "new",
      unverified_report_count: 1,
    });
  });

  it("does not increment the public confirmed report count for an unmoderated follow-up report", async () => {
    hoisted.existingEntity = { id: "entity-confirmed", report_count: 3 };

    const result = await submitReportCore(
      {
        value: "@fakebank_support_entity",
        type: "telegram",
        description: "Another user submitted a new report that is not moderated yet.",
        lang: "ru",
      },
      "report:test:confirmed-entity-unmoderated",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);
    expect(hoisted.entityInserts).toHaveLength(0);
    expect(hoisted.entityUpdates).toHaveLength(1);
    expect(hoisted.entityUpdates[0]).not.toHaveProperty("report_count");
    expect(hoisted.entityUpdates[0]).toHaveProperty("last_seen_at");
  });

  it("stores same-day duplicate report evidence without updating public entities", async () => {
    hoisted.existingReportIds.push("existing-report-id");

    const result = await submitReportCore(
      {
        value: "@fakebank_support_duplicate",
        type: "telegram",
        description: "Asked for an SMS code during a fake bank support chat.",
        scamType: "fake bank",
        city: "Tashkent",
        lang: "ru",
      },
      "report:test:duplicate-target",
    );

    expect(result).toEqual({ ok: true });
    expect(hoisted.reportRows).toHaveLength(1);
    expect(hoisted.reportRows[0]).toMatchObject({
      entity_type: "telegram",
      status: "duplicate",
      scam_type: "fake bank",
      city: "Tashkent",
      language: "ru",
    });
    expect(hoisted.entityInserts).toHaveLength(0);
    expect(hoisted.entityUpdates).toHaveLength(0);
    expect(hoisted.moderationNotices).toHaveLength(1);
    expect(hoisted.moderationNotices[0]).toMatchObject({
      kind: "report",
      entityType: "telegram",
      scamType: "fake bank",
      city: "Tashkent",
      language: "ru",
      duplicateOfExisting: true,
    });
  });

  it("rate-limits Telegram report submissions per user key", async () => {
    const base = {
      value: "@fakebank_support",
      type: "telegram" as const,
      description: "Asked for an SMS code during a fake bank support chat.",
      lang: "ru" as const,
    };
    const userAKey = reportRateLimitKeyForTelegram(881001);
    const userBKey = reportRateLimitKeyForTelegram(881002);

    expect(await submitReportCore({ ...base, value: "@fakebank_support_1" }, userAKey)).toEqual({
      ok: true,
    });
    expect(await submitReportCore({ ...base, value: "@fakebank_support_2" }, userAKey)).toEqual({
      ok: true,
    });
    expect(await submitReportCore({ ...base, value: "@fakebank_support_3" }, userAKey)).toEqual({
      ok: true,
    });

    const blocked = await submitReportCore({ ...base, value: "@fakebank_support_4" }, userAKey);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error).toBe("rate_limited");
      expect(blocked.retryAfterSec).toBeGreaterThan(0);
    }

    expect(await submitReportCore({ ...base, value: "@another_fakebank" }, userBKey)).toEqual({
      ok: true,
    });
  });
});

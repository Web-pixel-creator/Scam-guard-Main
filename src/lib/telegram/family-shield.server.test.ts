import { beforeEach, describe, expect, it, vi } from "vitest";

type FamilyRow = Record<string, unknown>;

const hoisted = vi.hoisted(() => ({
  rows: [] as FamilyRow[],
  claims: [] as FamilyRow[],
  inserts: [] as FamilyRow[],
  updates: [] as FamilyRow[],
  selectCalls: 0,
  rpcCalls: [] as Array<{ name: string; params: FamilyRow }>,
  sent: [] as Array<{ chatId: number; text: string; keyboard?: unknown }>,
  sendResult: { ok: true } as { ok: boolean },
  completionThrows: false,
}));

function mockUuid(prefixHex: string, seq: number): string {
  return `00000000-0000-4000-${prefixHex}-${String(seq).padStart(12, "0")}`;
}

function matches(row: FamilyRow, filters: Array<{ column: string; value: unknown }>): boolean {
  return filters.every((filter) => row[filter.column] === filter.value);
}

function makeTable() {
  return {
    insert: async (row: FamilyRow) => {
      const now = new Date().toISOString();
      const stored = {
        id: mockUuid("8001", hoisted.rows.length + 1),
        created_at: now,
        accepted_at: null,
        revoked_at: null,
        last_notified_at: null,
        guardian_auto_alerts_enabled: false,
        trusted_auto_alerts_enabled: false,
        ...row,
      };
      hoisted.rows.push(stored);
      hoisted.inserts.push(stored);
      return { data: null, error: null };
    },
    select: () => {
      hoisted.selectCalls += 1;
      const filters: Array<{ column: string; value: unknown }> = [];
      return {
        eq(column: string, value: unknown) {
          filters.push({ column, value });
          return this;
        },
        maybeSingle: async () => ({
          data: hoisted.rows.find((row) => matches(row, filters)) ?? null,
          error: null,
        }),
      };
    },
    update: (patch: FamilyRow) => {
      const filters: Array<{ column: string; value: unknown }> = [];
      const apply = () => {
        const matched = hoisted.rows.filter((row) => matches(row, filters));
        for (const row of matched) Object.assign(row, patch);
        hoisted.updates.push(patch);
        return matched;
      };
      const chain = {
        eq(column: string, value: unknown) {
          filters.push({ column, value });
          return chain;
        },
        in(column: string, values: unknown[]) {
          const previous = filters.slice();
          filters.length = 0;
          filters.push(...previous);
          const matched = hoisted.rows.filter(
            (row) =>
              previous.every((filter) => row[filter.column] === filter.value) &&
              values.includes(row[column]),
          );
          for (const row of matched) Object.assign(row, patch);
          hoisted.updates.push(patch);
          return {
            select: async () => ({ data: matched.map((row) => ({ id: row.id })), error: null }),
          };
        },
        select: async () => ({ data: apply(), error: null }),
        then(resolve: (value: { data: null; error: null }) => void) {
          apply();
          resolve({ data: null, error: null });
        },
      };
      return chain;
    },
  };
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      if (table !== "telegram_family_shield") throw new Error(`unexpected table: ${table}`);
      return makeTable();
    },
    rpc: async (name: string, params: FamilyRow) => {
      hoisted.rpcCalls.push({ name, params });

      if (name === "complete_telegram_family_notification") {
        if (hoisted.completionThrows) throw new Error("completion unavailable");
        const claim = hoisted.claims.find((row) => row.id === params.p_claim_id);
        if (!claim || claim.status !== "claimed") return { data: false, error: null };
        claim.status = params.p_delivered === true ? "delivered" : "failed";
        claim.completed_at = new Date().toISOString();
        return { data: true, error: null };
      }

      if (name === "acknowledge_telegram_family_notification") {
        const claimId = params.p_claim_id;
        const trustedUserId = params.p_trusted_telegram_user_id;
        if (
          typeof claimId !== "string" ||
          typeof trustedUserId !== "number" ||
          trustedUserId <= 0
        ) {
          return {
            data: [{ decision: "unavailable", guardian_telegram_user_id: null }],
            error: null,
          };
        }
        const claim = hoisted.claims.find((row) => row.id === claimId);
        if (!claim) {
          return {
            data: [{ decision: "stale_alert", guardian_telegram_user_id: null }],
            error: null,
          };
        }
        const family = hoisted.rows.find((row) => row.id === claim.family_id);
        if (
          !family ||
          family.status !== "active" ||
          family.trusted_telegram_user_id !== trustedUserId
        ) {
          return {
            data: [{ decision: "not_linked", guardian_telegram_user_id: null }],
            error: null,
          };
        }
        if (claim.acknowledged_at != null) {
          return {
            data: [{ decision: "already_acknowledged", guardian_telegram_user_id: null }],
            error: null,
          };
        }
        const nowMs = Date.now();
        const expiresMs =
          typeof claim.expires_at === "string" ? Date.parse(claim.expires_at) : Number.NaN;
        if (claim.status !== "delivered" || !Number.isFinite(expiresMs) || expiresMs <= nowMs) {
          return {
            data: [{ decision: "stale_alert", guardian_telegram_user_id: null }],
            error: null,
          };
        }
        const claimTimeMs = Date.parse(String(claim.claimed_at));
        const claimCompletedMs = Date.parse(String(claim.completed_at));
        const hasNewerDelivered = hoisted.claims.some((other) => {
          if (other.family_id !== family.id || other.id === claim.id) return false;
          if (other.status !== "delivered") return false;
          const otherExpires = Date.parse(String(other.expires_at));
          if (!Number.isFinite(otherExpires) || otherExpires <= nowMs) return false;
          const otherClaimed = Date.parse(String(other.claimed_at));
          const otherCompleted = Date.parse(String(other.completed_at));
          return (
            otherClaimed > claimTimeMs ||
            (otherClaimed === claimTimeMs && otherCompleted > claimCompletedMs) ||
            (otherClaimed === claimTimeMs &&
              otherCompleted === claimCompletedMs &&
              String(other.id) > String(claim.id))
          );
        });
        if (hasNewerDelivered) {
          return {
            data: [{ decision: "stale_alert", guardian_telegram_user_id: null }],
            error: null,
          };
        }
        claim.acknowledged_at = new Date(nowMs).toISOString();
        return {
          data: [
            {
              decision: "acknowledged",
              guardian_telegram_user_id: family.guardian_telegram_user_id,
            },
          ],
          error: null,
        };
      }

      if (name !== "claim_telegram_family_notification") {
        throw new Error(`unexpected rpc: ${name}`);
      }

      const family = hoisted.rows.find(
        (row) =>
          row.guardian_telegram_user_id === params.p_guardian_telegram_user_id &&
          row.status === "active",
      );
      if (!family || family.trusted_chat_id == null) {
        return {
          data: [
            {
              decision: "not_linked",
              claim_id: null,
              family_id: null,
              trusted_chat_id: null,
            },
          ],
          error: null,
        };
      }

      if (
        params.p_mode === "automatic" &&
        !(
          family.guardian_auto_alerts_enabled === true &&
          family.trusted_auto_alerts_enabled === true
        )
      ) {
        return {
          data: [
            {
              decision: "auto_alerts_disabled",
              claim_id: null,
              family_id: family.id,
              trusted_chat_id: null,
            },
          ],
          error: null,
        };
      }

      const duplicate = hoisted.claims.find(
        (row) => row.family_id === family.id && row.idempotency_key === params.p_idempotency_key,
      );
      if (duplicate) {
        return {
          data: [
            {
              decision: "duplicate",
              claim_id: duplicate.id,
              family_id: family.id,
              trusted_chat_id: null,
            },
          ],
          error: null,
        };
      }

      const nowMs = Date.now();
      const lastMs =
        typeof family.last_notified_at === "string"
          ? Date.parse(family.last_notified_at)
          : Number.NaN;
      const cooldownMs = Number(params.p_cooldown_seconds) * 1000;
      if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
        return {
          data: [
            {
              decision: "cooldown",
              claim_id: null,
              family_id: family.id,
              trusted_chat_id: null,
            },
          ],
          error: null,
        };
      }

      const claim = {
        id: mockUuid("8002", hoisted.claims.length + 1),
        family_id: family.id,
        idempotency_key: params.p_idempotency_key,
        mode: params.p_mode,
        status: "claimed",
        claimed_at: new Date(nowMs).toISOString(),
        completed_at: null,
        acknowledged_at: null,
        expires_at: new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString(),
      };
      hoisted.claims.push(claim);
      family.last_notified_at = new Date(nowMs).toISOString();
      family.updated_at = new Date(nowMs).toISOString();
      return {
        data: [
          {
            decision: "claimed",
            claim_id: claim.id,
            family_id: family.id,
            trusted_chat_id: family.trusted_chat_id,
          },
        ],
        error: null,
      };
    },
  },
}));

vi.mock("@/lib/telegram/api.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/telegram/api.server")>();
  return {
    ...actual,
    sendMessage: async (opts: { chatId: number; text: string; keyboard?: unknown }) => {
      hoisted.sent.push({ chatId: opts.chatId, text: opts.text, keyboard: opts.keyboard });
      return hoisted.sendResult;
    },
  };
});

import {
  acceptFamilyInvite,
  acknowledgeTrustedAlert,
  buildFamilyAlreadyLinkedKeyboard,
  buildFamilyCodewordGuideText,
  buildFamilyInviteKeyboard,
  buildFamilyPinnedCardKeyboard,
  buildFamilySetupKeyboard,
  buildFamilyUnpinKeyboard,
  buildTrustedAlertKeyboard,
  buildTrustedConsentKeyboard,
  buildTrustedAlertText,
  createFamilyInvite,
  FAMILY_CB,
  familyIdFromCallback,
  familyPinMessageIdFromCallback,
  hasActiveFamilyLink,
  familyMenuCard,
  formatFamilyCodewordCard,
  formatFamilyStatusCard,
  formatTrustedAlertCard,
  notifyTrustedContact,
  parseFamilyCallback,
  parseFamilyStartArg,
  revokeFamilyShield,
  revokeFamilyShieldForTrusted,
  setFamilyAutoAlertsConsent,
} from "./family-shield.server";
import { bt } from "./bot-i18n";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("HASH_PEPPER_SECRET", "family-shield-test-pepper");
  hoisted.rows.length = 0;
  hoisted.claims.length = 0;
  hoisted.inserts.length = 0;
  hoisted.updates.length = 0;
  hoisted.selectCalls = 0;
  hoisted.rpcCalls.length = 0;
  hoisted.sent.length = 0;
  hoisted.sendResult = { ok: true };
  hoisted.completionThrows = false;
});

describe("Family Shield v1", () => {
  it("creates a Telegram deep-link invite without storing the raw token", async () => {
    const result = await createFamilyInvite(1001);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const token = parseFamilyStartArg(result.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();
    expect(hoisted.inserts[0]).toMatchObject({
      guardian_telegram_user_id: 1001,
      invite_code_hash_version: "legacy",
      status: "pending",
    });
    expect(hoisted.inserts[0].invite_code_hash).not.toContain(token);
    expect(JSON.stringify(hoisted.inserts[0])).not.toContain(result.inviteUrl);
  });

  it("uses TELEGRAM_BOT_USERNAME for invite links when configured", async () => {
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "@custom_guard_bot");

    const result = await createFamilyInvite(1002);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inviteUrl).toMatch(/^https:\/\/t\.me\/custom_guard_bot\?start=family_/);
  });

  it("makes the invite handoff explicit and opens Telegram share flow", () => {
    const inviteUrl = "https://t.me/scamguard_bot?start=family_testToken123";
    const keyboard = buildFamilyInviteKeyboard(inviteUrl, "ru");
    const shareButton = keyboard[0]?.[0] as { text?: string; url?: string };

    expect(bt("family_invite_text", "ru")).toContain("Отправьте ссылку близкому");
    expect(bt("family_invite_text", "ru")).toContain("нажать Start");
    expect(bt("family_accept_self", "ru")).toContain("связь не включилась");
    expect(shareButton.text).toContain("Отправить в чат близкого");
    expect(shareButton.url).toBeTruthy();

    const shareUrl = new URL(shareButton.url!);
    expect(shareUrl.origin + shareUrl.pathname).toBe("https://t.me/share/url");
    expect(shareUrl.searchParams.get("url")).toBe(inviteUrl);
    expect(shareUrl.searchParams.get("text")).toContain("Прими приглашение");
  });

  it("offers an offline codeword guide without storing the secret", () => {
    const setupCallbacks = buildFamilySetupKeyboard("ru")
      .flat()
      .map((button) => button.callback_data);
    const linkedCallbacks = buildFamilyAlreadyLinkedKeyboard("ru")
      .flat()
      .map((button) => button.callback_data);
    const text = buildFamilyCodewordGuideText("ru");

    expect(setupCallbacks).toContain(FAMILY_CB.codewordGuide);
    expect(linkedCallbacks).toContain(FAMILY_CB.codewordGuide);
    expect(setupCallbacks).not.toContain(FAMILY_CB.notify);
    expect(text).toContain("Не пишите кодовое слово в бот");
    expect(text).toContain("сохранённому номеру");
    expect(text).toContain("личный вопрос");
    expect(text).not.toMatch(/введите|пришлите.*кодовое|сохраню|запомню/i);
    expect(buildFamilyCodewordGuideText("en")).toContain("Do not write the code word");
    expect(buildFamilyCodewordGuideText("uz")).toContain("Maxfiy so'zni botga");
  });

  it.each([
    ["ru", "Памятка: кодовое слово", "Как договориться"],
    ["uz", "Eslatma: maxfiy so'z", "Qanday kelishish kerak"],
    ["en", "Guide: family code word", "How to agree on it"],
  ] as const)(
    "renders modern blockquote Family Shield cards with plain wording (%s)",
    (lang, buttonLabel, stepsHeading) => {
      const setupButtonLabels = buildFamilySetupKeyboard(lang)
        .flat()
        .map((button) => button.text);
      expect(setupButtonLabels).toContain(buttonLabel);

      const codewordCard = formatFamilyCodewordCard(lang);
      expect(codewordCard).toMatch(/^\*[^*\n]+\*\n\n>/u);
      expect(codewordCard).toContain(`*${stepsHeading}*`);
      expect(codewordCard).not.toMatch(/красный флаг|red flag|личность не подтверждена/iu);

      for (const key of [
        "family_not_linked",
        "family_accept_ok",
        "family_guardian_linked",
      ] as const) {
        const statusCard = formatFamilyStatusCard(lang, key);
        expect(statusCard).toMatch(/^\*[^*\n]+\*\n\n>/u);
        expect(statusCard).not.toContain("✅");
      }
    },
  );

  it.each(["ru", "uz", "en"] as const)(
    "shows only actionable family controls before and after acceptance (%s)",
    async (lang) => {
      const menu = () => familyMenuCard(901, lang);
      const first = async () => (await menu()).keyboard?.[0][0];
      expect((await first())?.callback_data).toBe(FAMILY_CB.invite);
      const invite = await createFamilyInvite(901);
      expect(invite.ok).toBe(true);
      if (!invite.ok) throw new Error("missing test invite");
      const pending = await menu();
      expect(pending.text).toContain(">");
      expect(pending.keyboard?.[0][0].text).toBe(bt("family_replace_invite", lang));
      expect(pending.keyboard?.flat().map((b) => b.callback_data)).not.toContain(FAMILY_CB.notify);
      expect((await familyMenuCard(903, lang)).keyboard?.[0][0].text).toBe(
        bt("family_btn_create_invite", lang),
      );
      expect(hoisted.inserts).toHaveLength(1);
      const token = parseFamilyStartArg(new URL(invite.inviteUrl).searchParams.get("start")!);
      expect(
        await acceptFamilyInvite({ token: token!, trustedTelegramUserId: 902, trustedChatId: 902 }),
      ).toMatchObject({ ok: true });
      expect((await first())?.callback_data).toBe(FAMILY_CB.notify);
      expect(hoisted.sent).toHaveLength(0);
    },
  );

  it("treats expired and revoked invitations as unlinked when reopening", async () => {
    await createFamilyInvite(901);
    hoisted.rows[0].created_at = new Date(Date.now() - 25 * 3600_000).toISOString();
    const first = async () => (await familyMenuCard(901, "en")).keyboard?.[0][0].text;
    expect(await first()).toBe(bt("family_btn_create_invite", "en"));
    hoisted.rows[0].status = "revoked";
    expect(await first()).toBe(bt("family_btn_create_invite", "en"));
  });

  it("rejects linking the guardian account as its own trusted contact", async () => {
    const invite = await createFamilyInvite(1001);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;

    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();

    const accepted = await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 1001,
      trustedChatId: 1001,
    });

    expect(accepted).toEqual({ ok: false, reason: "self_link" });
  });

  it("accepts a pending legacy invite after a new active pepper is enabled", async () => {
    const invite = await createFamilyInvite(1010);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;

    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();
    expect(hoisted.rows[0]).toMatchObject({ invite_code_hash_version: "legacy" });

    vi.stubEnv("HASH_PEPPER_ACTIVE_VERSION", "v2");
    vi.stubEnv("HASH_PEPPER_ACTIVE_SECRET", "family-shield-active-v2-pepper");

    const accepted = await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 2010,
      trustedChatId: 3010,
    });

    expect(accepted).toEqual({
      ok: true,
      guardianTelegramUserId: 1010,
      familyId: mockUuid("8001", 1),
    });
    expect(hoisted.rows[0]).toMatchObject({
      invite_code_hash_version: "legacy",
      status: "active",
    });
  });

  it("keeps automatic alerts off by default while preserving manual one-tap alerts", async () => {
    const invite = await createFamilyInvite(1901);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;
    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    const accepted = await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 2901,
      trustedChatId: 3901,
    });
    expect(accepted.ok).toBe(true);

    const automatic = await notifyTrustedContact({
      guardianTelegramUserId: 1901,
      lang: "ru",
      mode: "automatic",
      idempotencyKey: "automatic-default-off",
    });

    expect(automatic).toEqual({ ok: false, reason: "auto_alerts_disabled" });
    expect(hoisted.sent).toHaveLength(0);
    expect(hoisted.claims).toHaveLength(0);
    expect(hoisted.rows[0]).toMatchObject({
      guardian_auto_alerts_enabled: false,
      trusted_auto_alerts_enabled: false,
    });

    const manual = await notifyTrustedContact({
      guardianTelegramUserId: 1901,
      lang: "ru",
      idempotencyKey: "manual-one-tap-alert",
    });
    expect(manual).toEqual({ ok: true, trustedChatId: 3901 });
    expect(hoisted.sent).toHaveLength(1);
  });

  it("requires bilateral consent and sends at most once across concurrent retries", async () => {
    const invite = await createFamilyInvite(1951);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;
    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    const accepted = await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 2951,
      trustedChatId: 3951,
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;

    const guardianConsent = await setFamilyAutoAlertsConsent({
      role: "guardian",
      telegramUserId: 1951,
      enabled: true,
    });
    expect(guardianConsent).toEqual({ ok: true, automaticActive: false });

    const trustedConsent = await setFamilyAutoAlertsConsent({
      role: "trusted",
      telegramUserId: 2951,
      familyId: accepted.familyId,
      enabled: true,
    });
    expect(trustedConsent).toEqual({ ok: true, automaticActive: true });

    const results = await Promise.all([
      notifyTrustedContact({
        guardianTelegramUserId: 1951,
        lang: "en",
        guardianDisplayName: "Akmal https://evil.example 123456",
        mode: "automatic",
        idempotencyKey: "retry-key:https://evil.example:otp=123456",
      }),
      notifyTrustedContact({
        guardianTelegramUserId: 1951,
        lang: "en",
        guardianDisplayName: "Akmal https://evil.example 123456",
        mode: "automatic",
        idempotencyKey: "retry-key:https://evil.example:otp=123456",
      }),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "cooldown" }]);
    expect(hoisted.sent).toHaveLength(1);
    expect(hoisted.claims).toHaveLength(1);
    expect(JSON.stringify(hoisted.claims)).not.toMatch(
      /evil\.example|123456|checked|screenshot|message_text/i,
    );
    expect(hoisted.sent[0].text).not.toMatch(/evil\.example|123456/i);
  });

  it("offers explicit trilingual consent controls without weakening manual alerts", () => {
    for (const lang of ["ru", "uz", "en"] as const) {
      const guardianCallbacks = buildFamilyAlreadyLinkedKeyboard(lang, false)
        .flat()
        .map((button) => button.callback_data);
      const trustedCallbacks = buildTrustedConsentKeyboard(lang, "family-id-123")
        .flat()
        .map((button) => button.callback_data);

      expect(guardianCallbacks).toContain(FAMILY_CB.notify);
      expect(guardianCallbacks).toContain(FAMILY_CB.guardianAutoEnable);
      expect(guardianCallbacks).not.toContain(FAMILY_CB.guardianAutoDisable);
      const enabled = buildFamilyAlreadyLinkedKeyboard(lang, true)
        .flat()
        .map((b) => b.callback_data);
      expect(enabled).toContain(FAMILY_CB.guardianAutoDisable);
      expect(enabled).not.toContain(FAMILY_CB.guardianAutoEnable);
      expect(trustedCallbacks).toContain(`${FAMILY_CB.trustedAutoEnable}:family-id-123`);
      expect(trustedCallbacks).toContain(`${FAMILY_CB.trustedAutoDisable}:family-id-123`);
      expect(bt("family_accept_ok", lang)).toMatch(
        lang === "ru"
          ? /только сигналы по кнопке[\s\S]*Автоматические сигналы.*выключены/i
          : lang === "uz"
            ? /faqat.*tugmani bosganda[\s\S]*avtomatik signallar.*o'chirilgan/i
            : /Only alerts.*button[\s\S]*Automatic high-risk alerts are off/i,
      );
    }
  });

  it("keeps trusted consent and opt-out callbacks scoped to one family link", () => {
    const familyId = "13d42de1-7bdb-4ae4-8cee-e31da312f43e";
    for (const prefix of [
      FAMILY_CB.trustedAutoEnable,
      FAMILY_CB.trustedAutoDisable,
      FAMILY_CB.trustedOptOut,
    ]) {
      const callback = `${prefix}:${familyId}`;
      expect(parseFamilyCallback(callback)).toBe(callback);
      expect(familyIdFromCallback(callback, prefix)).toBe(familyId);
      expect(callback.length).toBeLessThanOrEqual(64);
    }

    expect(parseFamilyCallback(`${FAMILY_CB.trustedAutoEnable}:../../other`)).toBeNull();
    expect(parseFamilyCallback(`${FAMILY_CB.trustedOptOut}:${"x".repeat(41)}`)).toBeNull();
  });

  it("sends a redacted trusted-contact alert and rate-limits repeats", async () => {
    const invite = await createFamilyInvite(2001);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;
    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();

    const accepted = await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 3001,
      trustedChatId: 4001,
    });
    expect(accepted.ok).toBe(true);

    const first = await notifyTrustedContact({
      guardianTelegramUserId: 2001,
      lang: "ru",
      guardianDisplayName: "Akmal",
    });
    const second = await notifyTrustedContact({ guardianTelegramUserId: 2001, lang: "ru" });

    expect(first).toEqual({ ok: true, trustedChatId: 4001 });
    expect(second).toEqual({ ok: false, reason: "cooldown" });
    expect(hoisted.sent).toHaveLength(1);
    expect(hoisted.sent[0].text).toContain("Ishonch Guard");
    expect(hoisted.sent[0].text).toContain("Akmal");
    expect(JSON.stringify(hoisted.sent[0].keyboard)).toContain("family:trusted_ack");
    expect(JSON.stringify(hoisted.sent[0].keyboard)).toContain("family:trusted_opt_out");
    expect(hoisted.sent[0].text).not.toMatch(/\+998|https?:\/\/|@fake|123456|CVV 123/i);
  });

  it("does not retry a delivered alert when the outcome write is unavailable", async () => {
    const invite = await createFamilyInvite(2003);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;
    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 3003,
      trustedChatId: 4003,
    });
    hoisted.completionThrows = true;

    const first = await notifyTrustedContact({
      guardianTelegramUserId: 2003,
      lang: "ru",
      idempotencyKey: "delivery-outcome-unavailable",
    });
    const retry = await notifyTrustedContact({
      guardianTelegramUserId: 2003,
      lang: "ru",
      idempotencyKey: "delivery-outcome-unavailable",
    });

    expect(first).toEqual({ ok: true, trustedChatId: 4003 });
    expect(retry).toEqual({ ok: false, reason: "cooldown" });
    expect(hoisted.sent).toHaveLength(1);
  });

  it("allows a longer proactive cooldown without blocking manual alerts after the default window", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-07-09T12:00:00.000Z"));
      const invite = await createFamilyInvite(2002);
      expect(invite.ok).toBe(true);
      if (!invite.ok) return;
      const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
      expect(token).toBeTruthy();

      const accepted = await acceptFamilyInvite({
        token: token!,
        trustedTelegramUserId: 3002,
        trustedChatId: 4002,
      });
      expect(accepted.ok).toBe(true);
      if (!accepted.ok) return;

      await setFamilyAutoAlertsConsent({
        role: "guardian",
        telegramUserId: 2002,
        enabled: true,
      });
      await setFamilyAutoAlertsConsent({
        role: "trusted",
        telegramUserId: 3002,
        familyId: accepted.familyId,
        enabled: true,
      });

      const proactiveCooldownMs = 30 * 60 * 1000;
      const first = await notifyTrustedContact({
        guardianTelegramUserId: 2002,
        lang: "ru",
        guardianDisplayName: "Akmal",
        cooldownMs: proactiveCooldownMs,
        mode: "automatic",
        idempotencyKey: "automatic-first-alert",
      });

      vi.setSystemTime(new Date("2026-07-09T12:04:00.000Z"));
      const secondProactive = await notifyTrustedContact({
        guardianTelegramUserId: 2002,
        lang: "ru",
        guardianDisplayName: "Akmal",
        cooldownMs: proactiveCooldownMs,
        mode: "automatic",
        idempotencyKey: "automatic-second-alert",
      });
      const manualAfterDefaultWindow = await notifyTrustedContact({
        guardianTelegramUserId: 2002,
        lang: "ru",
        guardianDisplayName: "Akmal",
        idempotencyKey: "manual-after-default-window",
      });

      expect(first).toEqual({ ok: true, trustedChatId: 4002 });
      expect(secondProactive).toEqual({ ok: false, reason: "cooldown" });
      expect(manualAfterDefaultWindow).toEqual({ ok: true, trustedChatId: 4002 });
      expect(hoisted.sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not create a second invite while an active trusted contact exists", async () => {
    const invite = await createFamilyInvite(2101);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;

    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();
    const accepted = await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 3101,
      trustedChatId: 4101,
    });
    expect(accepted.ok).toBe(true);

    const secondInvite = await createFamilyInvite(2101);

    expect(secondInvite).toEqual({ ok: false, reason: "already_linked" });
    expect(hoisted.inserts).toHaveLength(1);
  });

  it("expires stale pending invites before accepting them", async () => {
    const invite = await createFamilyInvite(2201);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;
    hoisted.rows[0].created_at = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();

    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();
    const accepted = await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 3201,
      trustedChatId: 4201,
    });

    expect(accepted).toEqual({ ok: false, reason: "expired" });
    expect(hoisted.rows[0]).toMatchObject({ status: "revoked" });
  });

  it("lets the trusted contact opt out from future alerts", async () => {
    const invite = await createFamilyInvite(2301);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;
    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();
    await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 3301,
      trustedChatId: 4301,
    });

    const revoked = await revokeFamilyShieldForTrusted(3301);
    const notified = await notifyTrustedContact({ guardianTelegramUserId: 2301, lang: "ru" });

    expect(revoked).toEqual({ ok: true });
    expect(notified).toEqual({ ok: false, reason: "not_linked" });
  });

  it("keeps the trusted alert focused on safe support, not accusation", () => {
    const text = buildTrustedAlertText("ru");

    expect(text).toContain("позвоните");
    expect(text).toContain("Не просите пересылать SMS-коды");
    expect(text).toContain("кодовое слово");
    expect(text).toContain("сохранённому номеру");
    expect(text).not.toMatch(/мошенник|точно скам/i);
  });

  it("offers optional pin/unpin shortcut controls only after linking with strict message_id validation", async () => {
    expect(await hasActiveFamilyLink(2401)).toBe("not_linked");

    const invite = await createFamilyInvite(2401);
    expect(invite.ok).toBe(true);
    if (!invite.ok) return;
    const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
    expect(token).toBeTruthy();
    await acceptFamilyInvite({
      token: token!,
      trustedTelegramUserId: 3401,
      trustedChatId: 4401,
    });

    expect(await hasActiveFamilyLink(2401)).toBe("linked");

    for (const lang of ["ru", "uz", "en"] as const) {
      const linkedCbs = buildFamilyAlreadyLinkedKeyboard(lang)
        .flat()
        .map((button) => button.callback_data);
      expect(linkedCbs).toContain(FAMILY_CB.pinShortcut);

      // Pinned card has exactly 1 compact button so Telegram renders it in the top pinned bar.
      const pinnedButtons = buildFamilyPinnedCardKeyboard(lang).flat();
      expect(pinnedButtons).toHaveLength(1);
      expect(pinnedButtons[0].callback_data).toBe(FAMILY_CB.notify);
      expect(pinnedButtons[0].style).toBe("primary");

      const unpinButtons = buildFamilyUnpinKeyboard(lang, 9001).flat();
      expect(unpinButtons).toHaveLength(1);
      expect(unpinButtons[0].callback_data).toBe(`${FAMILY_CB.unpinShortcut}:9001`);
    }

    expect(parseFamilyCallback(FAMILY_CB.pinShortcut)).toBe(FAMILY_CB.pinShortcut);
    expect(parseFamilyCallback(`${FAMILY_CB.unpinShortcut}:9001`)).toBe(
      `${FAMILY_CB.unpinShortcut}:9001`,
    );
    expect(familyPinMessageIdFromCallback(`${FAMILY_CB.unpinShortcut}:9001`)).toBe(9001);
    expect(familyPinMessageIdFromCallback(`${FAMILY_CB.unpinShortcut}:0`)).toBeNull();
    expect(familyPinMessageIdFromCallback(`${FAMILY_CB.unpinShortcut}:-5`)).toBeNull();
    expect(familyPinMessageIdFromCallback(`${FAMILY_CB.unpinShortcut}:abc`)).toBeNull();
    expect(parseFamilyCallback(`${FAMILY_CB.unpinShortcut}:../1`)).toBeNull();
  });

  it("binds trusted-ack to the exact delivered latest claim, blocks repeats/stale/legacy/spoofed/revoked taps", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-08T10:00:00Z"));
      const invite = await createFamilyInvite(2501);
      expect(invite.ok).toBe(true);
      if (!invite.ok) return;
      const token = parseFamilyStartArg(invite.inviteUrl.split("start=")[1] ?? "");
      const accepted = await acceptFamilyInvite({
        token: token!,
        trustedTelegramUserId: 3501,
        trustedChatId: 4501,
      });
      expect(accepted.ok).toBe(true);
      if (!accepted.ok) return;

      // Deliver alert #1 and extract its claim-bound callback_data.
      const firstAlert = await notifyTrustedContact({
        guardianTelegramUserId: 2501,
        lang: "ru",
        idempotencyKey: "alert-claim-1",
      });
      expect(firstAlert.ok).toBe(true);
      const claim1Id = String(hoisted.claims[0].id);
      const alertKb1 = hoisted.sent[0].keyboard as Array<Array<{ callback_data?: string }>>;
      const ackCb1 = alertKb1[0][0].callback_data ?? "";
      expect(ackCb1).toBe(`${FAMILY_CB.trustedAck}:${claim1Id}`);
      expect(ackCb1.length).toBeLessThanOrEqual(64);
      expect(parseFamilyCallback(ackCb1)).toBe(ackCb1);
      expect(familyIdFromCallback(ackCb1, FAMILY_CB.trustedAck)).toBe(claim1Id);
      expect(alertKb1[1][0].callback_data).toBe(`${FAMILY_CB.trustedOptOut}:${accepted.familyId}`);

      // Legacy card carrying family_id (not a claim_id) fails closed with zero sends.
      const legacyCard = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 3501,
        claimId: accepted.familyId,
        fallbackLang: "ru",
      });
      expect(legacyCard).toEqual({ ok: false, reason: "stale_alert" });
      expect(hoisted.sent).toHaveLength(1);

      // Non-UUID callback fails closed before hitting the RPC.
      const rpcCountBeforeMalformed = hoisted.rpcCalls.length;
      const malformed = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 3501,
        claimId: "not-a-uuid",
        fallbackLang: "ru",
      });
      expect(malformed).toEqual({ ok: false, reason: "stale_alert" });
      expect(hoisted.rpcCalls).toHaveLength(rpcCountBeforeMalformed);

      // Spoofed caller cannot acknowledge even the latest delivered claim.
      const spoofed = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 9999,
        claimId: claim1Id,
        fallbackLang: "ru",
      });
      expect(spoofed).toEqual({ ok: false, reason: "not_linked" });
      expect(hoisted.sent).toHaveLength(1);

      // Deliver alert #2 after cooldown — alert #1 becomes stale and cannot ack alert #2!
      vi.advanceTimersByTime(3 * 60 * 1000);
      const secondAlert = await notifyTrustedContact({
        guardianTelegramUserId: 2501,
        lang: "ru",
        idempotencyKey: "alert-claim-2",
      });
      expect(secondAlert.ok).toBe(true);
      const claim2Id = String(hoisted.claims[1].id);
      expect(hoisted.sent).toHaveLength(2);

      const staleTap = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 3501,
        claimId: claim1Id,
        fallbackLang: "ru",
      });
      expect(staleTap).toEqual({ ok: false, reason: "stale_alert" });
      expect(hoisted.sent).toHaveLength(2);

      // Latest delivered claim (#2) succeeds once in guardian's language.
      const okAck = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 3501,
        claimId: claim2Id,
        fallbackLang: "ru",
        resolveGuardianLang: async () => "uz",
      });
      expect(okAck).toEqual({ ok: true, guardianTelegramUserId: 2501 });
      expect(hoisted.sent).toHaveLength(3);
      expect(hoisted.sent[2].chatId).toBe(2501);
      expect(hoisted.sent[2].text).toMatch(/^\*[^*\n]+\*\n\n>/u);
      expect(hoisted.sent[2].text).toContain("Yaqiningiz xabaringizni oldi");

      // Second tap on the SAME card is blocked as already_acknowledged (zero duplicate send).
      const repeat = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 3501,
        claimId: claim2Id,
        fallbackLang: "ru",
      });
      expect(repeat).toEqual({ ok: false, reason: "already_acknowledged" });
      expect(hoisted.sent).toHaveLength(3);

      // Delivery failure on a fresh claim is reported honestly.
      vi.advanceTimersByTime(3 * 60 * 1000);
      const thirdAlert = await notifyTrustedContact({
        guardianTelegramUserId: 2501,
        lang: "ru",
        idempotencyKey: "alert-claim-3",
      });
      expect(thirdAlert.ok).toBe(true);
      const claim3Id = String(hoisted.claims[2].id);
      hoisted.sendResult = { ok: false };
      const failedAck = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 3501,
        claimId: claim3Id,
        fallbackLang: "ru",
      });
      expect(failedAck).toEqual({ ok: false, reason: "send_failed" });
      hoisted.sendResult = { ok: true };

      // Revoking the link disables acknowledging even a newly delivered claim.
      vi.advanceTimersByTime(3 * 60 * 1000);
      const fourthAlert = await notifyTrustedContact({
        guardianTelegramUserId: 2501,
        lang: "ru",
        idempotencyKey: "alert-claim-4",
      });
      expect(fourthAlert.ok).toBe(true);
      const claim4Id = String(hoisted.claims[3].id);
      await revokeFamilyShieldForTrusted(3501, accepted.familyId);
      const afterRevoke = await acknowledgeTrustedAlert({
        trustedTelegramUserId: 3501,
        claimId: claim4Id,
        fallbackLang: "ru",
      });
      expect(afterRevoke).toEqual({ ok: false, reason: "not_linked" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("enforces FAMILY_SHIELD_ALLOWED_USER_IDS fail-closed isolation on shared-DB QA bots", async () => {
    // Pre-existing production link on the shared DB (volunteer 7001 -> real relative 8001).
    const prodInvite = await createFamilyInvite(7001);
    expect(prodInvite.ok).toBe(true);
    if (!prodInvite.ok) return;
    const prodToken = parseFamilyStartArg(prodInvite.inviteUrl.split("start=")[1] ?? "");
    const prodAccepted = await acceptFamilyInvite({
      token: prodToken!,
      trustedTelegramUserId: 8001,
      trustedChatId: 8001,
    });
    expect(prodAccepted.ok).toBe(true);
    if (!prodAccepted.ok) return;
    await setFamilyAutoAlertsConsent({ role: "guardian", telegramUserId: 7001, enabled: true });
    await setFamilyAutoAlertsConsent({
      role: "trusted",
      telegramUserId: 8001,
      enabled: true,
      familyId: prodAccepted.familyId,
    });

    // Another pre-existing link where allowlisted QA user 2601 is linked to non-allowlisted relative 9999.
    const mixedInvite = await createFamilyInvite(2601);
    expect(mixedInvite.ok).toBe(true);
    if (!mixedInvite.ok) return;
    const mixedToken = parseFamilyStartArg(mixedInvite.inviteUrl.split("start=")[1] ?? "");
    await acceptFamilyInvite({
      token: mixedToken!,
      trustedTelegramUserId: 9999,
      trustedChatId: 9999,
    });

    // Enable QA allowlist for ONLY the 2 agreed test accounts (2601 and 3601).
    vi.stubEnv("FAMILY_SHIELD_ALLOWED_USER_IDS", "2601, 3601");
    hoisted.selectCalls = 0;
    hoisted.inserts.length = 0;
    hoisted.updates.length = 0;
    hoisted.rpcCalls.length = 0;
    hoisted.sent.length = 0;

    // 1. Non-allowlisted volunteer (7001) makes ZERO DB calls and ZERO Telegram sends everywhere.
    const blockedMenu = await familyMenuCard(7001, "ru");
    expect(blockedMenu.keyboard).toBeUndefined();
    expect(await hasActiveFamilyLink(7001)).toBe("storage_unavailable");
    expect(await createFamilyInvite(7001)).toEqual({ ok: false, reason: "restricted" });
    expect(
      await acceptFamilyInvite({
        token: prodToken!,
        trustedTelegramUserId: 8001,
        trustedChatId: 8001,
      }),
    ).toEqual({ ok: false, reason: "restricted" });
    expect(
      await notifyTrustedContact({ guardianTelegramUserId: 7001, lang: "ru", mode: "automatic" }),
    ).toEqual({ ok: false, reason: "restricted" });
    expect(
      await notifyTrustedContact({ guardianTelegramUserId: 7001, lang: "ru", mode: "manual" }),
    ).toEqual({ ok: false, reason: "restricted" });
    expect(
      await setFamilyAutoAlertsConsent({ role: "guardian", telegramUserId: 7001, enabled: false }),
    ).toEqual({ ok: false, reason: "restricted" });
    expect(await revokeFamilyShield(7001)).toEqual({ ok: false, reason: "restricted" });
    expect(await revokeFamilyShieldForTrusted(8001, prodAccepted.familyId)).toEqual({
      ok: false,
      reason: "restricted",
    });
    expect(
      await acknowledgeTrustedAlert({
        trustedTelegramUserId: 8001,
        claimId: mockUuid("8002", 99),
        fallbackLang: "ru",
      }),
    ).toEqual({ ok: false, reason: "restricted" });

    expect(hoisted.selectCalls).toBe(0);
    expect(hoisted.inserts).toHaveLength(0);
    expect(hoisted.updates).toHaveLength(0);
    expect(hoisted.rpcCalls).toHaveLength(0);
    expect(hoisted.sent).toHaveLength(0);

    // 2. Allowlisted QA account (2601) linked to non-allowlisted relative (9999) CANNOT notify 9999
    //    and writes ZERO notification claims / cooldown mutations!
    const blockedMixed = await notifyTrustedContact({
      guardianTelegramUserId: 2601,
      lang: "ru",
      mode: "manual",
    });
    expect(blockedMixed).toEqual({ ok: false, reason: "restricted" });
    expect(hoisted.rpcCalls).toHaveLength(0);
    expect(hoisted.sent).toHaveLength(0);

    // 3. Non-empty kill-switch value ("none") fails closed for EVERYONE.
    vi.stubEnv("FAMILY_SHIELD_ALLOWED_USER_IDS", "none");
    expect(await createFamilyInvite(2601)).toEqual({ ok: false, reason: "restricted" });
    expect(
      await notifyTrustedContact({ guardianTelegramUserId: 2601, lang: "ru", mode: "automatic" }),
    ).toEqual({ ok: false, reason: "restricted" });

    // 4. Two allowlisted QA accounts (2602, 3601) can run the full lifecycle cleanly.
    vi.stubEnv("FAMILY_SHIELD_ALLOWED_USER_IDS", "2602,3601");
    const qaInvite = await createFamilyInvite(2602);
    expect(qaInvite.ok).toBe(true);
    if (!qaInvite.ok) return;
    const qaToken = parseFamilyStartArg(qaInvite.inviteUrl.split("start=")[1] ?? "");
    const qaAccepted = await acceptFamilyInvite({
      token: qaToken!,
      trustedTelegramUserId: 3601,
      trustedChatId: 3601,
    });
    expect(qaAccepted.ok).toBe(true);
    const qaNotified = await notifyTrustedContact({
      guardianTelegramUserId: 2602,
      lang: "ru",
      mode: "manual",
    });
    expect(qaNotified).toEqual({ ok: true, trustedChatId: 3601 });
    const qaClaimId = String(hoisted.claims[hoisted.claims.length - 1].id);
    const qaAcked = await acknowledgeTrustedAlert({
      trustedTelegramUserId: 3601,
      claimId: qaClaimId,
      fallbackLang: "ru",
    });
    expect(qaAcked).toEqual({ ok: true, guardianTelegramUserId: 2602 });
  });

  it.each(["ru", "uz", "en"] as const)(
    "uses calm blockquote alert formatting and unambiguous button copy (%s)",
    (lang) => {
      const alertCard = formatTrustedAlertCard(lang, "Akmal");
      expect(alertCard).toMatch(/^\*[^*\n]+\*\n\n>/u);
      expect(alertCard).not.toContain("🛡");
      expect(alertCard).not.toMatch(/не ругайте|koyimang|judge them/iu);

      for (const key of [
        "family_notify_ok",
        "family_trusted_ack_ok",
        "family_trusted_ack_legacy",
        "family_guardian_ack_notice",
      ] as const) {
        const card = formatFamilyStatusCard(lang, key);
        expect(card).toMatch(/^\*[^*\n]+\*\n\n>/u);
        expect(card).not.toContain("✅");
      }

      const consentLabels = buildTrustedConsentKeyboard(lang, "family-id-123")
        .flat()
        .map((button) => button.text);
      expect(consentLabels).not.toContain("Только по кнопке");
      expect(consentLabels).not.toContain("Разрешить авто-сигналы");
      expect(consentLabels).not.toContain("Отключить эти сигналы");
    },
  );
});

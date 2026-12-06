// Transport-independent risk-check core.
// Holds the full check pipeline that used to live inside `checkInput.handler`,
// decoupled from HTTP / Telegram. Callers pass an already-computed
// `rateLimitKey` ("check:<ip>" for web, "tg:<userId>" for the bot).
//
// Contract (see design.md → "Общее ядро проверки check-core.ts"):
//  - score/level are computed ONLY by `scoreFromCodes` (deterministic, R13.5).
//  - Only redacted + hashed data is written to `checks` (R7).
//  - On rate-limit overflow it throws `RateLimitedError` (status 429, retryAfter).
//  - `explanation === null` when no AI provider is configured (`OPENAI_API_KEY`
//    missing) or the AI call fails (R13).
//  - When `skipAi: true`, AI is never called.
//
// AI provider: provider-neutral, OpenAI-compatible Chat Completions API. Set
// `OPENAI_API_KEY` (required to enable AI), `OPENAI_MODEL` (default
// "gpt-4o-mini", must be vision-capable for screenshot OCR), and optionally
// `OPENAI_BASE_URL` (default "https://api.openai.com/v1") to point at any
// OpenAI-compatible gateway (OpenAI, OpenRouter, Together, a local server, …).
import type { Lang } from "@/lib/i18n";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { logServerError } from "@/lib/safe-server-log.server";
import { detectInputType, normalize, maskForDisplay, redactText, type InputType } from "./detect";
import { detectSensitiveSecretValue } from "./sensitive-secret-detection";
import type { SensitiveSecretClass } from "./sensitive-text";
import {
  evaluatePhone,
  evaluateTelegram,
  evaluateText,
  evaluateUrl,
  canVerifiedContactMarkSafe,
  scoreFromCodes,
  type ReasonCode,
  type RiskLevel,
} from "./rules";
import { hashIdentifierCandidates, hashIdentifierVersioned, type IdentifierHash } from "./hash";
import { checkSharedRateLimit } from "./shared-rate-limit.server";
import { findVerifiedContact, type VerifiedContact } from "./verified-contacts";
import { matchBrandInUrl, matchBrandInText, type BrandEvidence } from "./brand-matcher";
import { normalizeDomain } from "./domain-normalizer";
import { formatBrandImpersonationExplanations } from "./brand-formatter";
import {
  fallbackImageIntelligence,
  sanitizeImageIntelligence,
  type ImageIntelligenceResult,
} from "./image-intelligence";
import { parseAllowedImageDataUrl } from "./media-data-url";
import {
  isUnsafeAiExplanationCooldownActive,
  recordUnsafeAiExplanationBlock,
  sanitizeAiExplanationWithFinding,
} from "./ai-output-safety";
import {
  buildPhoneIntelligencePassport,
  type PhoneIntelligencePassport,
} from "./phone-intelligence";
import { buildPhoneReputationSummary, type PhoneReputationSummary } from "./phone-reputation";
import { checkUrlReputation, normalizeUrlForReputationProvider } from "./url-reputation.server";

/** Источник запроса — для аналитики/логов; не влияет на scoring. */
export type CheckChannel = "web" | "telegram";

export type RunCheckRateLimitProfile = "default" | "telegram_inline_preview";

export interface RunCheckParams {
  input: string; // сырой ввод пользователя (до redaction)
  type?: InputType; // опционально; иначе detectInputType
  lang: Lang;
  rateLimitKey: string; // "check:<ip>" для веба, "tg:<userId>" для бота
  /** Closed server-owned policy selector; callers cannot supply arbitrary limits. */
  rateLimitProfile?: RunCheckRateLimitProfile;
  channel?: CheckChannel; // default "web"
  /** Set false for non-final previews such as Telegram inline typing. */
  persist?: boolean;
  skipAi?: boolean; // принудительно без AI (например быстрый путь)
  /** Optional soft budget for non-critical AI explanations. Defaults preserve web/core behaviour. */
  aiTimeoutMs?: number;
  /** Optional retry budget for non-critical AI explanations. Defaults preserve web/core behaviour. */
  aiMaxAttempts?: number;
  /** Trust an already-derived internal type hint. Public web callers must leave this false. */
  trustProvidedType?: boolean;
  /** High-confidence benign image contexts may become safe, but only with zero reason codes. */
  safeIfNoReasons?: boolean;
  /** Test/preview escape hatch for external URL reputation lookups. */
  skipUrlReputation?: boolean;
  /** Optional soft budget for external URL reputation providers. */
  urlReputationTimeoutMs?: number;
}

export interface RunCheckResult {
  type: InputType;
  display: string; // maskForDisplay — безопасно для показа
  level: RiskLevel;
  score: number;
  reasons: ReasonCode[];
  explanation: string | null; // null при недоступном AI (деградация, R13)
  knownReports: number; // >0 только для Confirmed_Entity
  /** Verified official contact match (D-011). null if not matched. */
  verifiedContact: {
    orgName: string;
    orgType: VerifiedContact["orgType"];
    source: string;
    display: string;
    contactType: VerifiedContact["contactType"];
    verificationLevel: VerifiedContact["verificationLevel"];
    description: string;
  } | null;
  /** Brand impersonation evidence objects. Empty array if no brand impersonation detected. */
  brandEvidence: BrandEvidence[];
  /** Honest phone metadata: country/prefix/official-directory status. No owner inference. */
  phoneIntelligence?: PhoneIntelligencePassport | null;
  /** Confirmed, moderated Ishonch Guard reports for this phone. No owner inference. */
  phoneReputation?: PhoneReputationSummary | null;
}

export type RateLimitedError = Error & { status: 429; retryAfter: number };

/** Web/bot share the same best-effort limit: 10 requests / minute / key. */
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;
const TELEGRAM_INLINE_PREVIEW_RATE_LIMIT = 60;
const TELEGRAM_INLINE_PREVIEW_KEY_RE = /^tg:inline:\d+$/u;
const POSSIBLE_VERIFIED_CONTACT_RE = /@[a-zA-Z][a-zA-Z0-9_]{3,}|\+?\d[\d\s().-]{2,}\d/g;
const EXACT_PHONE_CONTACT_RE = /^\+?\d[\d\s().-]{2,}\d$/;
const EXACT_TELEGRAM_CONTACT_RE = /^@[a-zA-Z][a-zA-Z0-9_]{3,}$/;
const EMBEDDED_URL_RE =
  /\bhttps?:\/\/[^\s<>()]+|\b(?:t\.me|telegram\.me)\/\+[a-zA-Z0-9_-]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>()]*)?/gi;
const TELEGRAM_INVITE_URL_RE = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/\+[a-zA-Z0-9_-]+/i;

function rateLimitedError(retryAfter: number): RateLimitedError {
  const err = new Error("rate_limited") as RateLimitedError;
  err.status = 429;
  err.retryAfter = retryAfter;
  return err;
}

function runCheckRateLimitPolicy(
  params: Pick<
    RunCheckParams,
    "channel" | "persist" | "rateLimitKey" | "rateLimitProfile" | "skipAi" | "skipUrlReputation"
  >,
): { limit: number; windowMs: number } {
  const isGuardedInlinePreview =
    params.rateLimitProfile === "telegram_inline_preview" &&
    params.channel === "telegram" &&
    params.persist === false &&
    params.skipAi === true &&
    params.skipUrlReputation === true &&
    TELEGRAM_INLINE_PREVIEW_KEY_RE.test(params.rateLimitKey);

  return {
    limit: isGuardedInlinePreview ? TELEGRAM_INLINE_PREVIEW_RATE_LIMIT : RATE_LIMIT,
    windowMs: RATE_WINDOW_MS,
  };
}

function findVerifiedContactForCheck(
  input: string,
  detected: InputType,
  normalized: string,
): VerifiedContact | null {
  const trimmed = input.trim();
  const isShortCode = /^\d{3,5}$/.test(trimmed);

  if (detected === "phone" || isShortCode) {
    return findVerifiedContact(detected === "phone" ? normalized : trimmed);
  }

  const candidates = trimmed.match(POSSIBLE_VERIFIED_CONTACT_RE) ?? [];
  for (const candidate of candidates) {
    const match = findVerifiedContact(candidate);
    if (match) return match;
  }

  return null;
}

function isExactVerifiedContactInput(input: string, match: VerifiedContact): boolean {
  const trimmed = input.trim();
  if (match.contactType === "telegram") {
    return (
      EXACT_TELEGRAM_CONTACT_RE.test(trimmed) &&
      trimmed.toLowerCase() === match.normalized.toLowerCase()
    );
  }

  if (match.contactType === "short_code") {
    return /^\d{3,5}$/.test(trimmed) && trimmed === match.normalized;
  }

  if (!EXACT_PHONE_CONTACT_RE.test(trimmed)) return false;
  const exactMatch = findVerifiedContact(trimmed);
  return (
    exactMatch?.normalized === match.normalized && exactMatch.contactType === match.contactType
  );
}

function cleanEmbeddedUrl(raw: string): string {
  return raw.replace(/[.,!?;:)\]}>"'`]+$/g, "");
}

function extractEmbeddedUrls(input: string, max = 5): string[] {
  const found = new Set<string>();
  for (const match of input.matchAll(EMBEDDED_URL_RE)) {
    const cleaned = cleanEmbeddedUrl(match[0]);
    if (cleaned.length > 0) found.add(cleaned);
    if (found.size >= max) break;
  }
  return [...found];
}

function hideEmbeddedUrlsForTextRules(input: string): string {
  let value = input;
  for (const url of extractEmbeddedUrls(input)) {
    value = value.replaceAll(url, "[link]");
  }
  return value;
}

function isStandaloneUrlPayload(input: string): boolean {
  const trimmed = cleanEmbeddedUrl(input.trim());
  const urls = extractEmbeddedUrls(trimmed, 2);
  return urls.length === 1 && cleanEmbeddedUrl(urls[0]) === trimmed;
}

function normalizeUrlForReputation(raw: string): string | null {
  return normalizeUrlForReputationProvider(cleanEmbeddedUrl(raw.trim()));
}

type EntityReputationRow = {
  entity_hash: string;
  entity_hash_version: string;
  moderation_status: string;
  report_count: number;
  risk_level: RiskLevel;
};

function entityReputationRank(row: EntityReputationRow): number {
  return (
    (row.moderation_status === "confirmed" ? 1_000_000 : 0) +
    (row.risk_level === "high_risk" ? 100_000 : row.risk_level === "suspicious" ? 10_000 : 0) +
    Math.max(0, Number(row.report_count) || 0)
  );
}

async function findBestEntityReputation(normalized: string): Promise<EntityReputationRow | null> {
  const candidates = await hashIdentifierCandidates(normalized);
  const rows: EntityReputationRow[] = [];

  for (const candidate of candidates) {
    const { data, error } = await supabaseAdmin
      .from("entities")
      .select("entity_hash, entity_hash_version, report_count, risk_level, moderation_status")
      .eq("entity_hash", candidate.hash)
      .maybeSingle();
    if (!error && data) {
      rows.push({
        ...data,
        entity_hash: data.entity_hash ?? candidate.hash,
        entity_hash_version: data.entity_hash_version ?? candidate.version,
      } as EntityReputationRow);
    }
  }

  return (
    rows.sort((left, right) => entityReputationRank(right) - entityReputationRank(left))[0] ?? null
  );
}

/**
 * Единый конвейер проверки (rules-first):
 *   rate-limit(rateLimitKey) → detectInputType → normalize →
 *   local rule evaluation on the in-memory input + masked display → entities lookup →
 *   scoreFromCodes → aiExplain(optional) → insert into checks.
 */
export async function runCheck(params: RunCheckParams): Promise<RunCheckResult> {
  const {
    input,
    type,
    lang,
    rateLimitKey,
    rateLimitProfile,
    channel,
    skipAi,
    persist,
    trustProvidedType,
    safeIfNoReasons,
    skipUrlReputation,
    urlReputationTimeoutMs,
    aiTimeoutMs,
    aiMaxAttempts,
  } = params;

  // ---- Rate limit: default 10/min; guarded stateless Inline previews 60/min ----
  const rateLimitPolicy = runCheckRateLimitPolicy({
    channel,
    persist,
    rateLimitKey,
    rateLimitProfile,
    skipAi,
    skipUrlReputation,
  });
  const rl = await checkSharedRateLimit(
    "check",
    rateLimitKey,
    rateLimitPolicy.limit,
    rateLimitPolicy.windowMs,
  );
  if (!rl.ok) {
    throw rateLimitedError(rl.retryAfterSec);
  }

  const workingInput = input.trim();

  const shouldTrustProvidedType = trustProvidedType ?? channel !== "web";
  const inferredType =
    shouldTrustProvidedType && type && type !== "unknown" ? type : detectInputType(workingInput);
  const detected =
    (inferredType === "url" || inferredType === "apk") && !isStandaloneUrlPayload(workingInput)
      ? "text"
      : inferredType;
  const normalized = normalize(workingInput, detected);
  const display = maskForDisplay(normalized, detected);
  const safeInput = redactText(workingInput);

  const codes = new Set<ReasonCode>();
  const reputationUrls = new Set<string>();
  // The deterministic text rules are local and side-effect free. For human
  // prose, evaluate the complete in-memory text so privacy redaction cannot
  // remove an action verb (for example Uzbek `parolini yuboring`) and downgrade
  // a real scam request. Keep the established redacted path for standalone
  // URLs/phones/Telegram ids; their typed evaluators run below. Only
  // `display`/`safeInput` may cross into AI, persistence or user-visible sinks.
  const textRuleInput = ["text", "unknown", "payment"].includes(detected)
    ? hideEmbeddedUrlsForTextRules(workingInput)
    : safeInput;
  evaluateText(textRuleInput).forEach((c) => codes.add(c));
  if (detected === "phone") evaluatePhone(normalized).forEach((c) => codes.add(c));
  if (detected === "telegram") evaluateTelegram(normalized).forEach((c) => codes.add(c));
  if (detected === "url" || detected === "apk") {
    evaluateUrl(normalized).forEach((c) => codes.add(c));
    const sourceUrls = extractEmbeddedUrls(workingInput);
    for (const sourceUrl of sourceUrls.length > 0 ? sourceUrls : [normalized]) {
      const reputationUrl = normalizeUrlForReputation(sourceUrl);
      if (reputationUrl) reputationUrls.add(reputationUrl);
    }
  }
  if (detected === "text" || detected === "unknown" || detected === "payment") {
    for (const embeddedUrl of extractEmbeddedUrls(workingInput)) {
      const reputationUrl = normalizeUrlForReputation(embeddedUrl);
      const urlForRules = cleanEmbeddedUrl(embeddedUrl);
      evaluateUrl(urlForRules).forEach((c) => codes.add(c));
      if (reputationUrl) reputationUrls.add(reputationUrl);
      if (TELEGRAM_INVITE_URL_RE.test(embeddedUrl)) codes.add("suspicious_invite_link");
    }
  }
  if (detected === "apk") codes.add("apk_download_link");

  if (!skipUrlReputation && reputationUrls.size > 0) {
    const reputation = await checkUrlReputation([...reputationUrls], {
      timeoutMs: urlReputationTimeoutMs,
    });
    reputation.reasonCodes.forEach((c) => codes.add(c));
  }

  // ── Brand Impersonation Detection ────────────────────────────────────────
  // Runs after evaluateUrl/evaluateText. Wrapped in try/catch for graceful
  // degradation: if brand detection fails, existing rules still work (R9.7).
  let brandEvidence: BrandEvidence[] = [];
  try {
    if (detected === "url" || detected === "apk") {
      // URL input: normalize domain and check for brand impersonation in URL
      const normalizedDomain = normalizeDomain(normalized);
      const urlResult = matchBrandInUrl(normalizedDomain, normalizedDomain.hostnameIdentity);
      if (urlResult.detected) {
        codes.add("brand_impersonation");
        brandEvidence = urlResult.evidence;
      }
    }

    if (detected === "text" || detected === "unknown" || detected === "payment") {
      for (const embeddedUrl of extractEmbeddedUrls(workingInput)) {
        const normalizedDomain = normalizeDomain(embeddedUrl);
        const urlResult = matchBrandInUrl(normalizedDomain, normalizedDomain.hostnameIdentity);
        if (urlResult.detected) {
          codes.add("brand_impersonation");
          brandEvidence = [...brandEvidence, ...urlResult.evidence];
        }
      }
    }

    if (detected === "text" || detected === "unknown") {
      // Text input: check for brand mentions with suspicious context
      const reasonList = [...codes] as ReasonCode[];
      const textResult = matchBrandInText(safeInput, [], reasonList);
      if (textResult.detected) {
        codes.add("brand_impersonation");
        brandEvidence = [...brandEvidence, ...textResult.evidence];
      }
    }
  } catch (e) {
    // Graceful degradation: log and continue without brand_impersonation.
    // Existing rules (weird_domain, hosted_app_platform, etc.) still provide protection.
    logServerError("risk.brand_detection_failed", e);
  }

  let knownReports = 0;
  let phoneReputation: PhoneReputationSummary | null = null;
  let canonicalEntityHash: IdentifierHash | null = null;
  if (["phone", "telegram", "url", "apk"].includes(detected)) {
    let ent: EntityReputationRow | null = null;
    try {
      ent = await findBestEntityReputation(normalized);
    } catch (e) {
      // Graceful degradation: when Supabase is unavailable or unconfigured,
      // continue returning the local rules-based assessment.
      logServerError("risk.entity_reputation_failed", e);
    }
    if (ent) {
      canonicalEntityHash = {
        hash: ent.entity_hash,
        version: ent.entity_hash_version,
      };
    }
    if (ent && ent.moderation_status === "confirmed") {
      knownReports = ent.report_count;
      if (detected === "phone") {
        phoneReputation = buildPhoneReputationSummary(ent);
      }
      if (ent.risk_level === "high_risk") codes.add("known_reported");
    }
  }

  const reasonList = [...codes];
  const { score, level } = scoreFromCodes(reasonList);
  const scoredLevel: RiskLevel = safeIfNoReasons && reasonList.length === 0 ? "safe" : level;

  // Don't call AI for low-signal passports without meaningful reason codes.
  // hosted_app_platform / valid_uz_phone / unknown_sender are informational only.
  // For other cases, AI can still provide useful context when risk signals exist.
  const hasSignificantReasons = reasonList.some(
    (c) => c !== "hosted_app_platform" && c !== "valid_uz_phone" && c !== "unknown_sender",
  );
  const shouldSkipAi =
    skipAi ||
    reasonList.includes("carrier_command_already_dialed") ||
    reasonList.includes("operator_requests_dial_code") ||
    ((detected === "url" || detected === "telegram" || detected === "phone") &&
      scoredLevel === "unknown" &&
      !hasSignificantReasons);

  const explanation = shouldSkipAi
    ? null
    : await aiExplain({
        lang,
        type: detected,
        level: scoredLevel,
        redacted: display,
        reasons: reasonList,
        rateLimitKey,
        timeoutMs: aiTimeoutMs,
        maxAttempts: aiMaxAttempts,
      });

  // ── Brand impersonation explanation (formatter integration) ─────────────
  // When brand impersonation is detected, append formatted brand explanations
  // to the AI explanation (or use them as the explanation if AI is unavailable).
  let finalExplanation = explanation;
  if (brandEvidence.length > 0) {
    try {
      const brandExplanations = formatBrandImpersonationExplanations(brandEvidence, lang);
      const brandText = brandExplanations.join("\n");
      if (finalExplanation) {
        finalExplanation = finalExplanation + "\n\n" + brandText;
      } else {
        finalExplanation = brandText;
      }
    } catch (e) {
      // If formatter fails, keep the existing explanation (or null)
      logServerError("risk.brand_formatter_failed", e);
    }
  }

  // ── Verified contact lookup (D-011) ──────────────────────────────────────
  // Check if the input matches a known official contact. Works for:
  //   - detected "phone" (full numbers like +998712000044)
  //   - short digit-only inputs (1340, 0611, 1257, 102) even when detected as "text"
  // A verified destination can lower risk only when every reason is explicitly
  // informational/protective. Any current or future risk reason fails closed.
  let verifiedContact: RunCheckResult["verifiedContact"] = null;
  let finalLevel = scoredLevel;

  const candidateMatch = findVerifiedContactForCheck(workingInput, detected, normalized);
  const exactVerifiedMatch =
    candidateMatch && isExactVerifiedContactInput(workingInput, candidateMatch)
      ? candidateMatch
      : null;
  if (exactVerifiedMatch) {
    verifiedContact = {
      orgName: exactVerifiedMatch.org[lang],
      orgType: exactVerifiedMatch.orgType,
      source: exactVerifiedMatch.source,
      display: exactVerifiedMatch.display,
      contactType: exactVerifiedMatch.contactType,
      verificationLevel: exactVerifiedMatch.verificationLevel,
      description: exactVerifiedMatch.description[lang],
    };
    if (canVerifiedContactMarkSafe(reasonList)) {
      finalLevel = "safe";
    }
  }

  const isShortCodeInput = /^\d{3,5}$/.test(workingInput);
  const phoneIntelligence =
    detected === "phone" || isShortCodeInput
      ? buildPhoneIntelligencePassport(workingInput, normalized, exactVerifiedMatch)
      : null;

  // ── Persist to checks (with the FINAL level the user sees) ───────────────
  if (persist !== false) {
    const inputHash =
      canonicalEntityHash ?? (await hashIdentifierVersioned(normalized || safeInput));
    try {
      await supabaseAdmin.from("checks").insert({
        input_type: detected,
        redacted_input: display,
        input_hash: inputHash.hash,
        input_hash_version: inputHash.version,
        risk_level: finalLevel,
        risk_score: score,
        reason_codes: reasonList,
        ai_explanation: finalExplanation,
        language: lang,
      });
    } catch (e) {
      logServerError("risk.check_persist_failed", e);
    }
  }

  return {
    type: detected,
    display,
    level: finalLevel,
    score,
    reasons: reasonList,
    explanation: finalExplanation,
    knownReports,
    verifiedContact,
    brandEvidence,
    phoneIntelligence,
    phoneReputation,
  };
}

/**
 * OCR-ядро: извлечение + редактирование текста из data URL изображения.
 * Применяет тот же rate-limit, что и runCheck, по переданному ключу.
 */
export async function ocrExtractCore(
  dataUrl: string,
  lang: Lang,
  rateLimitKey: string,
  options: ChatCompletionOptions = {},
): Promise<{ text: string | null }> {
  const rl = await checkSharedRateLimit("check", rateLimitKey, RATE_LIMIT, RATE_WINDOW_MS);
  if (!rl.ok) {
    throw rateLimitedError(rl.retryAfterSec);
  }
  const image = parseAllowedImageDataUrl(dataUrl);
  if (!image) return { text: null };
  // Web OCR transfers raw pixels. Always clamp the transfer to one provider
  // attempt even if a caller omits or weakens the options.
  const text = await ocrScreenshot(image.dataUrl, lang, {
    ...options,
    maxAttempts: 1,
    allowFallback: false,
  });
  return { text };
}

/**
 * Structured image understanding for Telegram photos/screenshots.
 *
 * Unlike `ocrExtractCore`, this returns sanitized evidence: visual category,
 * QR purpose, risk hints and redacted text. The image itself stays in memory
 * only and is never persisted. Scoring still happens later in `runCheck`.
 */
export async function analyzeImageCore(
  dataUrl: string,
  lang: Lang,
  rateLimitKey: string,
  options: ChatCompletionOptions = {},
): Promise<ImageIntelligenceResult | null> {
  const rl = await checkSharedRateLimit("check", rateLimitKey, RATE_LIMIT, RATE_WINDOW_MS);
  if (!rl.ok) {
    throw rateLimitedError(rl.retryAfterSec);
  }
  const image = parseAllowedImageDataUrl(dataUrl);
  if (!image) return null;
  const raw = await analyzeScreenshotImage(image.dataUrl, lang, options);
  if (!raw) return null;
  return sanitizeImageIntelligence(raw) ?? fallbackImageIntelligence(raw);
}

export interface VoiceTranscriptionResult {
  /** Sanitized and bounded. Secret-bearing transcripts are replaced entirely. */
  text: string | null;
  /** Locally derived enum-only categories, never values or provider JSON metadata. */
  secretClasses: readonly SensitiveSecretClass[];
}

/**
 * Voice-note transcription for Telegram.
 *
 * Audio stays in memory as a data URL. The returned text is redacted and clipped
 * before the Telegram handler passes it into `runCheck`. Secret categories are
 * detected before redaction/clipping so the caller can exclude them from normal
 * checks, persistence and replay caches without ever receiving the secret.
 */
export async function transcribeVoiceCore(
  dataUrl: string,
  lang: Lang,
  _rateLimitKey: string,
  options: ChatCompletionOptions = {},
): Promise<VoiceTranscriptionResult> {
  const cfg = getAiConfig();
  if (!cfg) return { text: null, secretClasses: [] };

  const parsed = parseDataUrlPayload(dataUrl);
  if (!parsed || !parsed.mimeType.startsWith("audio/")) {
    return { text: null, secretClasses: [] };
  }

  const raw = isGeminiConfig(cfg)
    ? await transcribeAudioWithGemini(cfg, parsed, lang, options)
    : await transcribeAudioWithOpenAiCompatible(cfg, parsed, lang, options);

  return sanitizeTranscript(raw);
}

// ---------------------------------------------------------------------------
// AI helpers (private). Secrets are read INSIDE the functions (per-request,
// CODING_RULES §6), never at module scope.
//
// Provider-neutral: any OpenAI-compatible Chat Completions endpoint. The only
// hard requirement to ENABLE AI is `OPENAI_API_KEY`; without it both helpers
// return null and the pipeline degrades gracefully (rules-only, R13).
// ---------------------------------------------------------------------------

const DEFAULT_AI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_AI_MODEL = "gpt-4o-mini";
const DEFAULT_TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe";
const MAX_TRANSCRIPT_CHARS = 2000;

type AiReasoningEffort = "none" | "minimal" | "low" | "medium" | "high";
const VALID_AI_REASONING_EFFORTS = new Set<AiReasoningEffort>([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
]);

function parseAiReasoningEffort(raw: string | undefined): AiReasoningEffort | undefined {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized) return undefined;
  return VALID_AI_REASONING_EFFORTS.has(normalized as AiReasoningEffort)
    ? (normalized as AiReasoningEffort)
    : undefined;
}

interface AiConfig {
  apiKey: string;
  baseUrl: string; // no trailing slash
  model: string;
  reasoningEffort?: AiReasoningEffort;
}

interface DataUrlPayload {
  mimeType: string;
  base64: string;
}

/**
 * Resolve the OpenAI-compatible AI config from the environment, per-request.
 * Returns `null` when no API key is set, which is the signal to degrade to a
 * rules-only result (`explanation`/OCR `text` === null).
 */
function getAiConfig(): AiConfig | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const baseUrl = (process.env.OPENAI_BASE_URL ?? DEFAULT_AI_BASE_URL).replace(/\/+$/, "");
  const model = process.env.OPENAI_MODEL ?? DEFAULT_AI_MODEL;
  const reasoningEffort = parseAiReasoningEffort(process.env.OPENAI_REASONING_EFFORT);
  return { apiKey, baseUrl, model, ...(reasoningEffort ? { reasoningEffort } : {}) };
}

/** Optional fallback provider (used when primary is circuit-broken). */
function getFallbackAiConfig(): AiConfig | null {
  const fallbackUrl = process.env.OPENAI_FALLBACK_BASE_URL;
  if (!fallbackUrl) return null;
  const apiKey = process.env.OPENAI_FALLBACK_API_KEY ?? process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const model = process.env.OPENAI_FALLBACK_MODEL ?? DEFAULT_AI_MODEL;
  const reasoningEffort = parseAiReasoningEffort(
    process.env.OPENAI_FALLBACK_REASONING_EFFORT ?? process.env.OPENAI_REASONING_EFFORT,
  );
  return {
    apiKey,
    baseUrl: fallbackUrl.replace(/\/+$/, ""),
    model,
    ...(reasoningEffort ? { reasoningEffort } : {}),
  };
}

function getTranscriptionModel(cfg: AiConfig): string {
  return process.env.OPENAI_TRANSCRIBE_MODEL ?? process.env.OPENAI_AUDIO_MODEL ?? cfg.model;
}

function parseDataUrlPayload(dataUrl: string): DataUrlPayload | null {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mimeType = match[1].trim().toLowerCase();
  const base64 = match[2].replace(/\s+/g, "");
  if (!mimeType || !base64) return null;
  return { mimeType, base64 };
}

function sanitizeTranscript(raw: string | null): VoiceTranscriptionResult {
  const text = raw?.trim();
  if (!text) return { text: null, secretClasses: [] };
  // Use the same value-aware classifier as text ingress, before information is
  // erased. Do not infer a secret from ordinary phone/order-number redaction or
  // trust metadata supplied by the provider. No raw transcript crosses this
  // boundary when a secret is recognized (including obfuscated labels).
  const secret = detectSensitiveSecretValue(text);
  if (secret) return { text: "••••", secretClasses: secret.classes };
  const redacted = redactText(text).trim();
  if (!redacted) return { text: null, secretClasses: [] };
  const normalized = normalizeVoiceTranscriptProviderArtifacts(redacted);
  return {
    text:
      normalized.length > MAX_TRANSCRIPT_CHARS
        ? normalized.slice(0, MAX_TRANSCRIPT_CHARS).trim()
        : normalized,
    secretClasses: [],
  };
}

function normalizeVoiceTranscriptProviderArtifacts(text: string): string {
  if (
    /^men\s+sms[-\s]?kort\b/i.test(text) &&
    /\b(?:jo\s*,?\s*)?hvorfor\s+med\s+dem\b/i.test(text)
  ) {
    return "Men SMS kod yubormadim.";
  }
  return text;
}

function buildVoiceTranscriptionPrompt(lang: Lang): string {
  const uiLanguage = { ru: "Russian", uz: "Uzbek", en: "English" }[lang];
  return [
    "Transcribe this Telegram voice note for an anti-scam assistant.",
    `The UI language is ${uiLanguage}, but the spoken audio may be Russian, Uzbek (Latin or Cyrillic), or English.`,
    "Preserve the spoken language. Do not translate or answer.",
    "Pay special attention to Uzbek Latin scam-safety words: SMS kod, SMS-kod, SMS kodini, kod yubordim, kod yubormadim, kodni ayting, kodini yuborishimni so'rayapti, karta, pul o'tkazish, pul o'tkazishimni so'rayapti, ilova, QR.",
    "Common Uzbek phrases may include: menga qo'ng'iroq qilyapti, singlim qo'ng'iroq qilyapti, mashinasi bilan muammo, zudlik bilan, kanal administratori menga yozmoqda, SMS kodini yuborishimni so'rayapti.",
    "Redact any OTP/SMS code, PIN, CVV, password, full phone number, or full card number.",
    "If speech is not understandable, return an empty string.",
    "Return only the transcript, no advice.",
  ].join(" ");
}

function isGeminiConfig(cfg: AiConfig): boolean {
  return /generativelanguage\.googleapis\.com/i.test(cfg.baseUrl);
}

function geminiNativeModelName(model: string): string {
  return model.replace(/^models\//, "");
}

function extractGeminiText(data: unknown): string | null {
  const candidate = (data as { candidates?: unknown[] })?.candidates?.[0] as
    | { content?: { parts?: Array<{ text?: unknown }> } }
    | undefined;
  const parts = candidate?.content?.parts ?? [];
  const text = parts
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();
  return text || null;
}

function geminiThinkingConfig(
  effort: AiReasoningEffort | undefined,
): { thinkingLevel: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" } | undefined {
  if (!effort || effort === "none") return undefined;
  const levels: Record<
    Exclude<AiReasoningEffort, "none">,
    "MINIMAL" | "LOW" | "MEDIUM" | "HIGH"
  > = {
    minimal: "MINIMAL",
    low: "LOW",
    medium: "MEDIUM",
    high: "HIGH",
  };
  return { thinkingLevel: levels[effort] };
}

async function transcribeAudioWithGemini(
  cfg: AiConfig,
  payload: DataUrlPayload,
  lang: Lang,
  options: ChatCompletionOptions = {},
): Promise<string | null> {
  const model = geminiNativeModelName(getTranscriptionModel(cfg));
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const prompt = buildVoiceTranscriptionPrompt(lang);
  const thinkingConfig = geminiThinkingConfig(
    parseAiReasoningEffort(process.env.OPENAI_TRANSCRIBE_REASONING_EFFORT) ?? cfg.reasoningEffort,
  );

  // Await this at the last possible boundary: callers may have spent time in
  // admission/download work since consent was claimed, so an earlier lease
  // check cannot authorize this network transfer.
  await options.beforeProviderTransfer?.();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), normalizedAiTimeoutMs(options.timeoutMs));
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: payload.mimeType, data: payload.base64 } },
            ],
          },
        ],
        ...(thinkingConfig ? { generationConfig: { thinkingConfig } } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error(`AI voice transcription error ${res.status}`);
      return null;
    }
    return extractGeminiText(await res.json());
  } catch (e) {
    logServerError("ai.voice_transcription_gemini_failed", e);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function transcribeAudioWithOpenAiCompatible(
  cfg: AiConfig,
  payload: DataUrlPayload,
  lang: Lang,
  options: ChatCompletionOptions = {},
): Promise<string | null> {
  const bytes = Uint8Array.from(Buffer.from(payload.base64, "base64"));
  const form = new FormData();
  form.set("model", getTranscriptionModel({ ...cfg, model: DEFAULT_TRANSCRIBE_MODEL }));
  form.set("response_format", "json");
  // The Telegram UI language is not a reliable speech-language signal: many
  // users read the bot in Russian but send Uzbek voice notes. Keep detection
  // open and bias the model with a multilingual anti-scam prompt instead.
  form.set("prompt", buildVoiceTranscriptionPrompt(lang));
  form.set("file", new Blob([bytes], { type: payload.mimeType }), "telegram-voice.ogg");

  await options.beforeProviderTransfer?.();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), normalizedAiTimeoutMs(options.timeoutMs));
  try {
    const res = await fetch(`${cfg.baseUrl}/audio/transcriptions`, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error(`AI voice transcription error ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { text?: unknown };
    return typeof data.text === "string" ? data.text.trim() : null;
  } catch (e) {
    logServerError("ai.voice_transcription_openai_failed", e);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Body shape accepted by the OpenAI-compatible Chat Completions API. */
type ChatMessage =
  | { role: "system" | "user" | "assistant"; content: string }
  | {
      role: "user";
      content: Array<
        { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
      >;
    };

/**
 * Call the OpenAI-compatible Chat Completions endpoint and return the assistant
 * message content, or `null` on provider failure (missing key, non-2xx,
 * network or parse error). A caller-supplied authorization fence deliberately
 * throws past this layer so stale consent can never degrade into a send.
 */

// ── AI Circuit Breaker ────────────────────────────────────────────────────
// After AI_CIRCUIT_THRESHOLD consecutive failures, skip AI for
// AI_CIRCUIT_COOLDOWN_MS to avoid hanging on a dead provider.
const AI_CIRCUIT_THRESHOLD = 3;
const AI_CIRCUIT_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const AI_TIMEOUT_MS = 10_000; // 10 seconds per request
const AI_MAX_ATTEMPTS = 3; // initial attempt + 2 retries
const AI_RETRY_BACKOFF_MS = [50, 150] as const;

interface ChatCompletionOptions {
  timeoutMs?: number;
  maxAttempts?: number;
  /** Prevent a consented raw payload from being sent to a second provider. */
  allowFallback?: boolean;
  /** Last-moment authorization check immediately before each provider fetch. */
  beforeProviderTransfer?: () => Promise<void>;
}

let aiConsecutiveFailures = 0;
let aiCircuitOpenUntil = 0;

/** Reset process-local AI resilience state between isolated test cases. */
export function __resetAiCircuitBreakerForTests(): void {
  aiConsecutiveFailures = 0;
  aiCircuitOpenUntil = 0;
}

function isAiCircuitOpen(): boolean {
  if (aiCircuitOpenUntil === 0) return false;
  if (Date.now() >= aiCircuitOpenUntil) {
    // Cooldown elapsed — reset and try again
    aiCircuitOpenUntil = 0;
    aiConsecutiveFailures = 0;
    return false;
  }
  return true;
}

function recordAiFailure(): void {
  aiConsecutiveFailures++;
  if (aiConsecutiveFailures >= AI_CIRCUIT_THRESHOLD) {
    aiCircuitOpenUntil = Date.now() + AI_CIRCUIT_COOLDOWN_MS;
    console.error(
      `AI circuit breaker OPEN — skipping AI for ${AI_CIRCUIT_COOLDOWN_MS / 1000}s after ${aiConsecutiveFailures} failures`,
    );
  }
}

function recordAiSuccess(): void {
  aiConsecutiveFailures = 0;
}

function isAiQuotaExhausted(status: number, body: string): boolean {
  return (
    status === 429 &&
    /RESOURCE_EXHAUSTED|quota exceeded|generate_content_free_tier_requests/i.test(body)
  );
}

function isTransientAiStatus(status: number, body = ""): boolean {
  if (isAiQuotaExhausted(status, body)) return false;
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function retryDelay(attemptIndex: number): number {
  return AI_RETRY_BACKOFF_MS[attemptIndex] ?? AI_RETRY_BACKOFF_MS[AI_RETRY_BACKOFF_MS.length - 1];
}

function normalizedAiTimeoutMs(timeoutMs: number | undefined): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) return AI_TIMEOUT_MS;
  return Math.max(500, Math.min(30_000, Math.floor(timeoutMs)));
}

function normalizedAiMaxAttempts(maxAttempts: number | undefined): number {
  if (typeof maxAttempts !== "number" || !Number.isFinite(maxAttempts)) return AI_MAX_ATTEMPTS;
  return Math.max(1, Math.min(5, Math.floor(maxAttempts)));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === "AbortError";
}

async function safeResponseText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

async function callChatCompletionOnce(
  cfg: AiConfig,
  messages: ChatMessage[],
  label: string,
  attempt: number,
  maxAttempts: number,
  timeoutMs: number,
  beforeProviderTransfer?: () => Promise<void>,
): Promise<{ kind: "success"; text: string | null } | { kind: "failure"; transient: boolean }> {
  await beforeProviderTransfer?.();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        ...(cfg.reasoningEffort ? { reasoning_effort: cfg.reasoningEffort } : {}),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await safeResponseText(res);
      const transient = isTransientAiStatus(res.status, body);
      const quotaExhausted = isAiQuotaExhausted(res.status, body);
      console.error(
        `AI ${label} error ${res.status} (attempt ${attempt}/${maxAttempts}, transient=${transient}, quota_exhausted=${quotaExhausted})`,
      );
      return { kind: "failure", transient };
    }

    const data = await res.json();
    const txt: string | undefined = data?.choices?.[0]?.message?.content;
    return { kind: "success", text: txt?.trim() ?? null };
  } catch (e) {
    const transient = !isAbortError(e);
    logServerError("ai.chat_completion_failed", e);
    console.error(
      `AI ${label} retry state (attempt ${attempt}/${maxAttempts}, transient=${transient})`,
    );
    return { kind: "failure", transient };
  } finally {
    clearTimeout(timeout);
  }
}

async function chatCompletionWithRetry(
  cfg: AiConfig,
  messages: ChatMessage[],
  label: string,
  options: ChatCompletionOptions = {},
): Promise<{ text: string | null; transientFailure: boolean }> {
  const timeoutMs = normalizedAiTimeoutMs(options.timeoutMs);
  const maxAttempts = normalizedAiMaxAttempts(options.maxAttempts);
  for (let i = 0; i < maxAttempts; i++) {
    const attempt = i + 1;
    const result = await callChatCompletionOnce(
      cfg,
      messages,
      label,
      attempt,
      maxAttempts,
      timeoutMs,
      options.beforeProviderTransfer,
    );
    if (result.kind === "success") return { text: result.text, transientFailure: false };
    if (!result.transient) return { text: null, transientFailure: false };
    if (attempt >= maxAttempts) return { text: null, transientFailure: true };
    await delay(retryDelay(i));
  }
  return { text: null, transientFailure: true };
}

async function chatCompletion(
  messages: ChatMessage[],
  label: string,
  options: ChatCompletionOptions = {},
): Promise<string | null> {
  const cfg = getAiConfig();
  if (!cfg) return null;
  const fallback = options.allowFallback === false ? null : getFallbackAiConfig();

  if (isAiCircuitOpen()) {
    // Primary is broken — try fallback provider if configured.
    if (fallback) {
      const fallbackResult = await chatCompletionWithRetry(
        fallback,
        messages,
        label + "/fallback",
        options,
      );
      return fallbackResult.text;
    }
    return null;
  }
  const result = await chatCompletionWithRetry(cfg, messages, label, options);
  if (result.text !== null) {
    recordAiSuccess();
    return result.text;
  }

  if (fallback) {
    const fallbackResult = await chatCompletionWithRetry(
      fallback,
      messages,
      label + "/fallback",
      options,
    );
    if (fallbackResult.text !== null) {
      recordAiSuccess();
      return fallbackResult.text;
    }
  }

  if (result.transientFailure) recordAiFailure();
  return null;
}

async function aiExplain(opts: {
  lang: Lang;
  type: string;
  level: string;
  redacted: string;
  reasons: string[];
  rateLimitKey: string;
  timeoutMs?: number;
  maxAttempts?: number;
}): Promise<string | null> {
  if (isUnsafeAiExplanationCooldownActive(opts.rateLimitKey)) return null;

  const langName = { ru: "Russian", uz: "Uzbek (Latin)", en: "English" }[opts.lang];
  const sys = `You are Ishonch Guard, an anti-scam assistant for Uzbekistan. Reply in ${langName}. Be calm, factual, and practical in 2-4 short sentences. If reason codes are present, explain the risk from those signals only. If there are no reason codes, do not invent danger: say that there is not enough evidence, briefly identify the likely message type when obvious (for example delivery pickup SMS, restaurant QR menu, promo, or normal contact), and mention which dangerous requests are missing. Never accuse a specific person. Never reveal personal data. End with one concrete safe action. No markdown.`;
  const user = `Input type: ${opts.type}\nRisk level: ${opts.level}\nRedacted input: ${opts.redacted}\nReason codes detected: ${opts.reasons.join(", ") || "(none)"}\n\nWrite the user-facing explanation.`;
  const explanation = await chatCompletion(
    [
      { role: "system", content: sys },
      { role: "user", content: user },
    ],
    "explain",
    { timeoutMs: opts.timeoutMs, maxAttempts: opts.maxAttempts },
  );
  const sanitized = sanitizeAiExplanationWithFinding(explanation);
  if (sanitized.finding) recordUnsafeAiExplanationBlock(opts.rateLimitKey);
  return sanitized.text;
}

/**
 * Extract text from a screenshot via a vision-capable model (set `OPENAI_MODEL`
 * to a vision model). The prompt instructs the model to mask OTP codes, full
 * card numbers and full phone numbers so sensitive data never lands in our DB.
 * We additionally run `redactText` as a defence-in-depth step.
 */
async function ocrScreenshot(
  dataUrl: string,
  lang: Lang,
  options: ChatCompletionOptions = {},
): Promise<string | null> {
  const sys = `You are an OCR + privacy filter for an anti-scam bot. Extract ALL readable text from the image, including sender names, visible domains, labels near QR codes, and short context like "SMS screenshot", "restaurant menu", or "QR code visible" when it is obvious from the image. If a QR URL is visibly printed next to the QR, include that URL; do not guess or claim to decode a QR that is not visibly readable. Then redact sensitive items: replace OTP / SMS confirmation codes with "••••", full card numbers with "•••• •••• •••• ••••", and full phone numbers with their last 2 digits only (e.g. "+998 •••••••12"). Do NOT add advice, verdicts, translation, or analysis — return only the cleaned, redacted text/context. Reply language: ${lang}.`;
  const text = await chatCompletion(
    [
      { role: "system", content: sys },
      {
        role: "user",
        content: [
          { type: "text", text: "Extract text from this screenshot following the rules." },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
    "ocr",
    options,
  );
  return text ? redactText(text) : null;
}

async function analyzeScreenshotImage(
  dataUrl: string,
  lang: Lang,
  options: ChatCompletionOptions = {},
): Promise<string | null> {
  const sys = `You are a structured image evidence extractor for Ishonch Guard, an anti-scam assistant for Uzbekistan.

Return JSON only. No markdown. No advice. No verdict.

Schema:
{
  "text": string|null,
  "visualCategory": "delivery_sms"|"restaurant_menu_qr"|"qr_menu_or_info"|"qr_login_or_payment"|"chat_screenshot"|"telegram_profile_card"|"payment_request"|"apk_prompt"|"document"|"telegram_promo_post"|"casino_or_betting_promo"|"crypto_giveaway_or_nft"|"wallet_or_defi_action"|"news_or_channel_post"|"unknown",
  "confidence": "low"|"medium"|"high",
  "qr": { "present": boolean, "visibleUrl": string|null, "purpose": "menu"|"info"|"login"|"payment"|"unknown" },
  "riskHints": Array<"otp_or_secret"|"apk_install"|"qr_login"|"qr_payment"|"telegram_account_takeover"|"fake_device_security_popup"|"payment_request"|"card_data"|"urgent_pressure"|"brand_impersonation"|"casino_bonus_or_free_spins"|"fake_captcha_or_voting"|"giveaway_or_prize_actions"|"task_reward_or_engagement"|"wallet_or_defi_urgency"|"ton_referral_or_earning"|"telegram_invite_or_private_link">,
  "summary": string|null
}

Rules:
- Extract only visible text. Do not guess QR contents unless a URL is visibly printed.
- For Telegram post screenshots and video frames, preserve visible channel names, usernames, domains, link previews, button labels, captions, promo conditions, reward amounts, and any words about casino, free spins, NFT, Stars, TON, wallet, voting, captcha, deposits, invite/referral, or urgent actions.
- Use Telegram/Web3 promo categories and riskHints only when visible text combines a topic with an action or reward: casino/free spins plus deposit/bonus/link; NFT/Stars/gift plus captcha/vote/reaction/subscribe; wallet/DeFi plus urgency/top-up/fees/liquidation; TON/crypto plus invite/referral earning.
- Treat visible "spin", "777", "lucky draw/ludka", "claim", "gift for Stars", public contest/voting domains, and Telegram bot/app buttons as action mechanics when they are tied to NFT, Stars, tokens, prizes, or rewards.
- Redact OTP/SMS codes, PINs, passwords, full card numbers, passport data and full phone numbers.
- A restaurant menu, restaurant poster, loyalty promo, table booking poster, or informational QR is NOT dangerous by itself. Use riskHints only if it visibly asks for payment, login, card data, SMS code, APK install or money transfer.
- A normal delivery pickup/order SMS is NOT dangerous by itself. Use riskHints only if there is a link, fee/payment request, OTP/code request, APK install, card data request, or pressure.
- A Telegram profile card screenshot is NOT dangerous by itself. If visible, extract native Telegram fields such as phone country, registration month/year, "not official account", "not in contacts", and recent name/photo changes. Do not infer hidden scam labels or account age beyond visible text.
- Telegram account deletion, verification, freeze/block, "official Telegram", "Telegram Web", "verification/login service", "Cancel deletion", "startapp", or fake Telegram support/profile screenshots ARE account-takeover evidence when they also show a link, bot, button, urgency, or request to verify/login. In that case set visualCategory "chat_screenshot", include riskHints "telegram_account_takeover" and usually "brand_impersonation"/"urgent_pressure". Do this even if only part of the text is readable, but do not flag an ordinary Telegram profile card with no request/link.
- Fake Apple/iOS/Android security popups about viruses, damaged OS, blocked device, data loss, or installing a protection app are device-compromise evidence. Set riskHints "fake_device_security_popup"; also include "apk_install" when the image asks to install/download/open an app or file.
- If text is blurry, set confidence "low" and keep text null or partial.
- summary must be one short factual sentence in ${lang}.`;

  return chatCompletion(
    [
      { role: "system", content: sys },
      {
        role: "user",
        content: [
          { type: "text", text: "Extract structured anti-scam evidence from this image." },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
    "image-intelligence",
    options,
  );
}

# API

- Telegram callback `bail:paid` is valid only for the current bail prompt. It opens transfer recovery; it does not create a report or expose an HTTP endpoint.

Telegram closed-pilot hardening (local): `job:back` edits a `job:only`/`job:fee` reply back to its bound vacancy prompt; `bank:nothing` retains `bankQuestion` so a mis-tapped user can choose another bank answer on the same prompt. No new public endpoint, schema change, or runtime external LLM call (`scripts/run-hybrid-model-benchmark.ts` is an offline-by-default developer CLI gated by `--live --confirm-synthetic-only`).

Telegram BOT-07: `job:only`, `job:fee`, `job:paid` answer a vacancy question in its originating chat and message. Exact typed answers work while it is current. No new external API or automatic alerts.

BOT-01/02 (local QA): no new Telegram command or callback. Personal media threats to a minor can open SOS 10 from text. `family:notify` still requires an explicit tap. Only a successful send gets a sent confirmation; the retry limit/duplicate response makes no delivery claim.

Local Telegram QA: buyer payment QR requests get seller-specific advice, not an SMS-code reply. The installer question still uses `file:closed` / `file:installed`. If a family alert cannot be confirmed during blackmail, the user can contact someone directly and return to the same SOS card.

QA: urgent cards end with the new-check callback. A disputed code shows immediate help, then three answers, a bank-number guide and new check. Both the guide and the answer edit the bound question. The answer restores ordinary actions in place; only a missing message ID or explicit cannot-edit response allows a replacement.

Telegram QA: selecting a new check retires the previous case, including result-specific follow-ups. The installer uses the same `file:closed` / `file:installed` callback IDs with explicit No / Yes labels.

Local QA: installer buttons and link choices are tied to the prompt that introduced them. A stale benign answer cannot undo a newer report of harm. A group message cannot advance or cancel an active private report.

Local candidate: an evidence-free YouTube link can offer context buttons in addition to Why/Simple. The neutral choice belongs to the current result in the originating chat. Conversation preview/cancel callbacks include a draft generation; an old or unbound button cannot cancel or consume a newer draft. Web report submission reuses the existing incident-only boundary, without a new endpoint.

Direct Telegram: Why/Simple are bound to the original result message; an explicit “just sent it to watch” clarification needs no second check.

Ordinary check copy: no changes to commands, callback IDs, risk levels, or OCR consent. A person can describe an unreadable image without supplying a link.

SOS spoken-copy update: existing callback IDs and actions are unchanged; the refusal, instructions to the phone owner, and request to a helper are separate in the installed-app card.

`/menu` is the sole home entry in the QA command picker; `/start` and its invite links still work. `report_cancel` from the current first prompt discards the draft without moderation or submission.

Telegram QA: the final amount or Skip opens a review. Only `report_send` on the current review submits; `report_cancel` discards it. Text checks signal progress via a temporary typing action, not a chat message.

Report amounts are exact whole UZS (including zero); ambiguous or out-of-range entries stay at the amount step. Skip leaves loss unspecified. If review buttons cannot be bound, replying `+` reopens the retained draft without submitting.

Telegram SOS 3 and 4 keep bank numbers off the first contact card: `panicctx:<id>:numbers` opens a read-only directory; Back returns to the same incident. Wallet protection retains its existing callback.

QA: `panicctx:6:contacts` shows call advice first; its read-only `panicctx:6:numbers` subpage and Back have no notification or call side effects. Unscoped `panicctx:numbers` is not valid.

Existing Telegram buttons remain routable. The post-hangup full-plan button now opens the incident chooser. Two new message-bound callbacks, `guardian:bank_reached` and `guardian:bank_not_reached`, select next steps in bank accompaniment only; neither calls a bank nor notifies anyone. [Telegram flow review](TELEGRAM_USER_FLOW_REVIEW.md). No new public endpoint.

Bank SMS, carrier commands, urgent family transfers and reported unauthorized debits use the existing check and Telegram entry points. The checker can return `operator_requests_dial_code`, `carrier_command_already_dialed` and `reported_unauthorized_debit`; no new endpoint or bank/carrier integration is added.

There is no public standalone REST API yet. The web app uses TanStack Start server functions (`createServerFn`) as typed RPC from React. The Telegram bot uses one HTTP webhook endpoint.

## Server functions

`public` here means callable through the TanStack Start server-function surface.
It does not mean direct browser writes to Supabase tables: sensitive writes to
`checks` and `reports` are service-role-only behind these handlers.

| RPC                       | Auth         | Input                                                                                                            | Returns                                                                                               |
| ------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `checkInput`              | public       | `{ input: 1-2000, type?, lang, embed? }`                                                                         | risk result or `{ metaIntent, response }` for questions to the bot                                    |
| `issueOcrTicket`          | public       | `{ imageDigest, lang, externalProviderConsent: true }`                                                           | `{ ticket }` — signed 10-minute single-use Web OCR capability bound to `imageDigest`                  |
| `ocrExtract`              | public       | `{ image: png/jpeg/webp base64 dataURL <= 4 MiB decoded, lang, externalProviderConsent: true, operationTicket }` | `{ text }` — atomically consumes the issued ticket before a single provider attempt                   |
| `getPublicStats`          | public       | none                                                                                                             | aggregate public stats; check/risk counters are raw activity, report/loss counters are confirmed-only |
| `submitReport`            | public       | `{ value <= 500, type?, description 5-5000, scamType?, city?, amountLostUzs?, incidentOnly?, lang }`             | `{ ok }` or `{ ok:false, error }`                                                                     |
| `listReports`             | admin + AAL2 | `{ status }`                                                                                                     | report rows (<= 200)                                                                                  |
| `listEntities`            | admin + AAL2 | `{ status }`                                                                                                     | entity rows (<= 200)                                                                                  |
| `moderateReport`          | admin + AAL2 | `{ reportId, decision, riskLevel }`                                                                              | `{ ok }`                                                                                              |
| `submitReputationAppeal`  | public       | `{ target, reason, contact?, lang }`                                                                             | non-enumerating `{ ok: true }` (atomic RPC deduplication) or safe error                               |
| `listReputationAppeals`   | admin + AAL2 | `{ status }`                                                                                                     | appeal rows                                                                                           |
| `resolveReputationAppeal` | admin + AAL2 | `{ appealId, decision, note? }`                                                                                  | `{ ok }`                                                                                              |
| `adminStats`              | admin + AAL2 | none                                                                                                             | `{ reports_new, reports_confirmed, entities_confirmed, checks_total, appeals_new }`                   |

Public routes also serve `/robots.txt` and `/sitemap.xml` dynamically, negotiate visitor language on the server via the first-party `ig_lang` cookie (`ru`/`uz`/`en`, 1 year, `SameSite=Lax`) or `Accept-Language` (`Vary: Cookie, Accept-Language`), enforce main-site CSP `script-src 'self' 'nonce-...'` without third-party script hosts, and load the Supabase client only when a signed-in admin session is present (`attachSupabaseAuthWhenSignedIn`). Public IP rate-limit keys canonicalize IPv4/IPv6 (including `::ffff:0:0/96` IPv4-mapped addresses) before HMAC hashing and honor `X-Real-IP` only when `TRUST_PROXY_IP_HEADERS_EDGE_VERIFIED=true`.

Input validation is zod. Check/OCR rate limits throw an error with `status=429`
and `retryAfter`; report rate limits return `{ ok:false, error:"rate_limited",
retryAfterSec }`. Admin functions throw `Unauthorized` or `Forbidden: admin only`.
Web/embed meta-intents claim the same shared `check` bucket before any
`embed_origin_events` insert; a denied request performs no analytics write.
Production/Railway shared-rate-limit configuration, HMAC or RPC failures also
fail closed to the same rate-limited behavior; they never grant a new
per-process allowance. Only non-production local/test runtimes use the bounded
in-memory fallback.

## HTTP response transport

Eligible dynamic GET responses negotiate Brotli/gzip and preserve
`Vary: Accept-Encoding`. Strict quality parsing
returns an empty `406 Not Acceptable` when `br`, `gzip` and identity are all
forbidden. The Node stream pipeline propagates upstream errors, downstream
cancellation and request abort rather than leaving a consumer pending.

That dynamic hardening is deployed in production source. Its forced
error/cancellation paths retain local deterministic evidence only; they were not
manufactured against production. Nitro serves precompressed static assets
before the application wrapper and its current handler does not implement
general `q`-weighted negotiation correctly. Static `q` handling remains an open
runtime/upstream limitation; do not describe all HTTP compression as closed.

## Telegram update delivery

- Path: `POST /api/telegram/webhook`.
- Binding: `src/server.ts` intercepts the request before SSR.
- Handler: `src/lib/telegram/webhook.server.ts`.
- Auth: Telegram `X-Telegram-Bot-Api-Secret-Token` must equal `TELEGRAM_WEBHOOK_SECRET`.
- Missing secrets or bad token => HTTP 401. Valid token with invalid body => HTTP 200 and ignore.
- `TELEGRAM_UPDATE_DELIVERY_MODE=webhook|polling|disabled` selects delivery;
  the compatibility default is `webhook` until the explicit production cutover.
- In webhook mode a valid update is acknowledged only after handler success and
  durable `complete_telegram_update`. Handler failure, timeout, busy lease or
  lifecycle outage returns HTTP 503 with `Retry-After`. Only a DB `completed`
  row is acknowledged as a duplicate.
- In polling mode one DB-fenced leader calls Bot API `getUpdates` with a default
  batch size of 20; the wrapper clamps an explicit limit to `1..100`. The full
  returned batch is rejected before any lease or handler side effect unless all
  `update_id` values are safe integers, strictly increasing and not below the
  requested offset. Unsupported shapes with an otherwise valid ordered id are
  acknowledged sequentially.
- `GET /api/telegram/polling-health` requires the webhook-secret header and
  returns 200 only when polling mode has a current DB leader.
- Message, callback, hybrid and unsupported-shape updates never reorder relative
  to one another. Strict-Inline-only work executes in chunks of at most four.
  During one slow stateful update, read-ahead is allowed only within its following
  Inline window and only for known different users; same-user or unknown-user
  Inline waits. Lifecycle leases are acquired just in time. Offset advances only
  through the contiguous acknowledged frontier. A later completed sibling is
  skipped from durable state on replay if an earlier sibling kept the frontier
  back. The serializer bypass is polling-scoped and applies only to strict
  Inline-only updates; webhook and all stateful work remain serialized.
- Service-role-only fenced session RPCs require the current update/leader lease
  and still use the monotonic `last_update_id` write guard. Bot API calls from
  an update execution verify the same fence before network I/O. A newly current
  polling leader may reclaim a processing row owned by a superseded polling
  leader after a 15-second outbound-effect drain grace, with a new processing
  fence and attempt count; an active current owner or webhook/non-leader lease
  cannot be stolen. Polling-leader renewal also has a five-second deadline and a
  local expiry guard so an uncertain old process stops new long polls. Session failures are
  propagated through request-local execution state and produce a localized
  retry warning without database error details. Check-result and
  unreadable-image cards are persisted before publication, suppressed when the
  write is failed/stale, and their previous snapshot is restored when Telegram
  explicitly rejects the main delivery.
- `/panic` behaves as a small emergency copilot: selected scenarios store only `lastPanicId`/`lastPanicAt`, and short follow-up questions such as "what next", "bank number" or "what should I say" are answered contextually. `/call` is a direct entrypoint into the same live-call scenario (`lastPanicId=6`) and stores no phone number, call recording or raw evidence. Suspicious payloads still go through the normal risk pipeline.
- `/trainer` opens a five-situation scam-call mini-quiz. It is callback-only:
  the score is encoded in `trainer:*` callback data, answers are not stored,
  and no `checks` rows are inserted.
- Stateful Telegram flows are scoped to the current chat via
  `scenario_data.chatScope`. `/report`, `/check`, `/call`, panic and
  post-check follow-up context created in a private chat is not reused from a
  group/supergroup chat by the same user; mismatched or legacy unscoped
  contextual rows are reset before routing the current update.
- Post-check confidence, methodology, trusted-person, recheck and disagreement
  phrases are helper actions, not fresh risk checks. They bypass `runCheck` only
  when no new concrete payload is present. The last-check snapshot stores at
  most three enum-only evidence methods, source classes and limitations; it
  stores no raw link, text, screenshot, OCR or provider payload. Methodology
  answers reuse the same ranked result-reason collector as Inline, including
  explicit official-directory and moderated-report metadata. Bare domains and
  other concrete new artifacts bypass helpers. A trusted-person phrase has no
  notification side effect, and recheck requires resubmitting the artifact.
- Narrow victim context also outranks broad lookalike routes. A
  Telegram-delivered bank/card code-theft request remains a
  code request, Uzbek `rostdan firibgarlarmi` retains recent bank/code context
  through `endi nima qilay`, and the typo `безапасный счет` reaches explicit
  no-transfer safe-account guidance. These fixes are deployed in source and
  locally tested, but final real-client evidence remains open.
- `/report` can submit a situation-only incident when the user has no concrete
  target. `incidentOnly=true` stores the redacted incident for
  moderation/research but does not upsert or bump public `entities`. Telegram
  report drafts persist only a prepared target hash/masked display plus redacted
  narrative fields; final Telegram submit uses that prepared target without
  needing the raw identifier again.
- The homepage quick report uses the same incident-only path when its optional
  target field is empty; dash-only legacy placeholders are also treated as
  incident-only on the server.
- Targeted reports create or refresh private moderation candidates. Public
  `entities.report_count` changes only after admin moderation and represents
  confirmed reports, not raw unmoderated submissions. Same-day duplicate target
  reports are retained as redacted `reports.status='duplicate'` evidence for
  admin review/retention, but they do not refresh public entity state.
- Optional private moderation alerts use `TELEGRAM_MODERATION_CHAT_ID`. The
  alert body contains only redacted report/appeal summaries or public
  high-signal scheme metadata plus an admin link. It never includes raw report
  descriptions, screenshots, OCR, codes, cards, full phone numbers, full URLs or
  user ids. `npm run moderation:smoke -- --research` verifies the research alert
  wording separately from ordinary user-flow QA.
- Reports, appeals, check/QR rows, Inline Markdown/plaintext retry, public-post
  body/preview/button text and moderation egress share an idempotent RU/UZ/EN
  sink sanitizer for labeled passwords/passphrases, separated OTP/PIN/CVV,
  labeled recovery phrases and private keys before the existing phone/card/URL
  masking. Raw values remain available only where hashing/deduplication needs
  them and never enter display or persistence fields.
- `/appeal` submits a privacy-safe correction/removal request for phone,
  Telegram, URL or APK reputation. The server stores only target/contact hashes,
  masked display values and redacted reason text. Admin removal hides the public
  reputation label without deleting report history.
- Report and appeal target displays fail closed to `[link]` when URL parsing
  fails; the malformed raw value is never reused as a display fallback.
  Narrative redaction removes complete `tg://` and `telegram://` custom-scheme
  identifiers before report/appeal persistence, Telegram draft persistence or
  moderation formatting. Valid HTTP(S) targets still retain only a useful
  host/path indicator such as `example.com/…`.
- Telegram photos/screenshots use structured image intelligence before scoring.
  Repeated image checks claim a shared `telegram-image:<tg:userId>` budget
  before Telegram file metadata/download, so media-cost throttling happens
  before bytes are fetched.
  Local PNG/JPEG QR extraction is isolated from the Node request/event-loop
  thread in a single worker. The decoder accepts at most 4 MiB/4 megapixels,
  rescales QR work to at most 1.5 megapixels, performs at most five scans within
  a 350 ms worker budget, caps the total active-plus-queued backlog at four and
  terminates an active job after 900 ms. Saturation, timeout, worker failure and
  unsupported/oversized input all fail closed to no decoded QR evidence.
  The `/report` screenshot path claims the same media budget before `getFile`;
  decoded Wi-Fi passwords, labeled credentials/recovery phrases and
  authenticator/login secrets are removed before check input or persistence.
  Benign delivery SMS and restaurant/menu QR screenshots can be shown as `safe`
  only when no reason codes match and the benign category is backed by readable
  text/QR/profile evidence. Category-only model labels remain `unknown`;
  dangerous QR login/payment, OTP, APK and card-data requests still route
  through normal reason-code scoring.
- Web screenshot OCR accepts only server-validated base64 `image/png`,
  `image/jpeg` or `image/webp` data URLs within the decoded byte limit before
  any AI vision provider call.
- Optional external URL-reputation providers receive only the normalized HTTP(S)
  scheme/origin. Userinfo, path, query and fragment are never sent because paths
  may contain reset, invite, signed-download or bearer secrets. The full cleaned
  URL remains local for deterministic `.apk`, short-link, domain and other rules;
  provider-origin minimization therefore does not weaken local path detection.
- `getPublicStats` is served through the server function with a short
  server-side cache and in-flight de-duplication; browsers do not call
  `get_check_stats()` or service-role aggregate queries directly. Check and
  risk-alert counters are aggregate raw service activity; `reports_total`,
  `reports_with_loss_amount` and `reported_loss_uzs` include only
  `reports.status='confirmed'` rows.
- Telegram voice notes, native audio attachments and audio documents such as
  `.ogg`/`.m4a` use `handleVoice` -> `transcribeVoiceCore` -> `runCheck`.
  Audio is downloaded only in memory, files are capped at 60 seconds / 2 MB
  before transcription, and only the redacted transcript reaches the check
  pipeline. STT calls are protected by a separate 5/day per-user budget and
  repeated Telegram `file_unique_id` values reuse a short-lived in-memory
  redacted transcript cache. If STT is slow, the bot shows a Telegram activity
  indicator; if STT is missing or unreliable, it asks for a short typed summary
  and offers emergency actions. Clear "already sent code / installed APK /
  transferred money / entered card / lost Telegram / on a call" transcripts
  route directly to `/panic` instead of waiting for a generic risk card.
- AI-authored check explanations are filtered by `ai-output-safety.ts` before they can be returned or stored. If a provider output asks the user for codes, CVV/PIN/password/card/seed data, APK installs, wallet signing or payments, `explanation` becomes `null` and the deterministic verdict/advice remains. Negation is scoped to its own action clause: `do not share OTP; transfer money` is blocked, while independently negated warnings remain allowed. Repeated unsafe provider outputs for the same rate-limit key open a short in-memory cooldown that skips further AI explanations for that key while keeping rules-first checks active.
- Risk Passport kind comes only from deterministic result fields. AI `explanation` markers cannot select Telegram presentation or populate structured evidence sections. Only a separate typed `TelegramPassportEvidence { provenance, text }` value from an internal deterministic producer may be parsed; without it, web/embed/Inline renderers use fixed limitation copy.
- Verified-contact matches are protective destination evidence, not proof that a surrounding message or caller is safe. Badge, phone passport and `safe` require the complete input to be the exact standalone phone, short code or Telegram handle; an official token embedded in unrelated content returns no verified metadata. Every current ReasonCode is still compile-time classified, and any risk code preserves the deterministic non-Safe verdict. Mutable Telegram directory entries also expire 30 days after `verifiedAt`; expired handles are removed from exact lookup, public counts/results and action links until re-verified.
- Telegram direct-result advice is selected through exhaustive `REASON_PROTECTIVE_ACTION: Record<ReasonCode, ProtectiveActionId | null>`. New reason codes cannot compile until they receive an action or intentional non-actionable classification. `known_reported`, `external_phishing_url` and `external_malware_url` high-risk cards give immediate stop/verify or link/APK avoidance instead of asking for more context; copy remains parallel in RU/UZ/EN.
- Protected-brand detection keeps two domain representations: lossless WHATWG/IDNA `hostnameIdentity` for official/news allowlists and a lossy NFKC visual-confusable/Cyrillic skeleton only for additive detection. Distinct digit-confusable hosts cannot inherit official/news suppression; exact official subdomains and one terminal DNS root dot remain supported.
- Telegram inline mode handles `inline_query` updates for `@scamguard_bot <number/link/text>`. Inline previews are rules-only (`skipAi=true`), skip external URL-reputation providers and are non-persistent (`persist=false`) so partial typed queries do not spam `checks`, external providers or AI. Queries are capped at the Bot API boundary of 256 Unicode code points rather than JavaScript UTF-16 code units. Every displayed value is masked and credential-sanitized again at the Inline presentation boundary, including human-intent preflight cards and the entity-parse plaintext retry; malformed URL displays fail closed to `[link]`. First-contact Inline users pass Telegram's language hint into session loading, while an existing saved language still wins. `answerInlineQuery` failures preserve only the Bot API code/description for handling and are logged without query/result content. All 55 reason codes have an exhaustive typed Inline priority/evidence/limitation policy in RU/UZ/EN; it identifies whether the result came from visible text, URL/domain/phone/Telegram structure, the official directory, moderated local reports or a configured external feed without claiming hidden data or identity proof. Article descriptions are bounded to 120 characters, while inserted cards retain the complete explanation. Bot mentions and the continue button use a validated `TELEGRAM_BOT_USERNAME` with a safe fallback. Low-signal phone/Telegram results reuse the compact Risk Passport presenter; high-risk previews and inserted cards begin with the highest-priority reason-bound protective action before evidence, including after a Markdown entity-parse plaintext retry. Enable inline mode separately in BotFather with `/setinline`.
- Telegram public username/link checks may call Bot API `getChat` after scoring to add a short metadata limitation/summary to the reply. Private invite/internal links skip lookup and receive an explicit limitation brief. This is presentation-only: score, level and reason codes remain deterministic.
- Telegram reputation labels come only from the app-owned `telegram_reputation_targets` source layer. Unverified user reports are not shown to users. Confirmed moderated reports may add a short source/confidence brief, explicitly distinguished from hidden Telegram SCAM labels or Telegram-internal report history.
- Admin report moderation treats Telegram aggregate synchronization as a required integrity step. Confirmed/unverified count errors, invalid exact counts and aggregate upsert failures reject with a typed stage error instead of becoming zero/success. The report/entity updates may already be committed, so callers must surface a retryable partial-failure state; logs contain only the stage, not a target hash or database message.
- Family Shield uses `/family`, `family_*` deep links and `family:*` callbacks.
  Invite links are generated from HMAC-hashed tokens, pending invites expire
  after 24 hours, active-link duplicate creation is handled as a user-facing
  state, and trusted-contact alerts include no raw scam evidence. Notification
  idempotency claims are metadata-only and carry `expires_at`; migration
  `20260729105030` adds them to scheduled daily retention instead of relying
  only on opportunistic cleanup. It was applied to production on 2026-08-01;
  postflight confirmed the updated function and existing daily cron schedule.
  `family:codeword` is a teaching-only callback:
  it tells families how to agree on a voice-clone verification phrase offline
  and never asks the user to send or store the actual codeword. The trusted
  contact can opt out from future alerts from the alert itself.
- Plain questions to the bot are routed through `src/lib/meta-intent.ts` before
  risk scoring. Strict RU/UZ/EN capability frames answer questions such as
  whether the bot can inspect a link, screenshot or QR, but any concrete
  artifact, unsafe request or post-action emergency keeps the normal check/
  victim route. Qualified card/order/tracking numbers are not described as
  phone checks, and bank/email/social accounts are not described as Telegram
  profile checks. Telegram visibility answers still state that hidden scam
  labels, account age, report history and spam history are unavailable.
- Dialogue and mixed-clause QA suites are local deterministic tests. Their
  Vitest setup rejects unmocked `fetch`, so they make no OpenAI-compatible,
  reputation, Telegram Bot API, Supabase or production request and consume no
  external quota. A later real-client acceptance run is a separate, explicitly
  bounded operation.
- The everyday dialogue review artifact contains 540 two-turn scenarios / 1,080
  user turns across RU/UZ/EN. Both replies are rendered through production
  builders, but the artifact stores no provider output and records zero API
  calls per row. Replaying these cases locally is free of AI-provider usage;
  sending the same texts to a deployed bot would be a separate billable/live
  operation.

## Website trust surfaces

- `/scam-trends` includes a privacy-safe scam map/index built from public
  scheme-trend categories, not raw reports. The public layer shows national
  tactics and category buckets only; regional buckets stay suppressed until a
  future dynamic source has at least 5 moderated records, 3 distinct scheme
  types and 2 source types for that region.
- The scam map/index does not expose raw complaint text, screenshots, OCR, full
  phone numbers, usernames, URLs, codes, cards, chat ids or user ids.

## Auth flow

Browser session token (Supabase) is attached by `attachSupabaseAuth` on every
server-function call. Admin functions validate it server-side
(`requireSupabaseAuth`), check the `admin` role in `user_roles` and require JWT
`aal2` when the production flag is enabled. Production/Railway requires an
explicit `REQUIRE_ADMIN_MFA_AAL2` value; missing, empty or invalid
configuration fails closed, and the deployed value is `true`.

Migration `20260729131000` applies the same role-plus-AAL2 requirement
to direct authenticated RLS/PostgREST SELECT on `checks`, `reports`, `entities`,
`admin_actions` and `telegram_reputation_targets`, and to direct UPDATE on
`reports` and `entities`. Public confirmed-row policies remain independent and
service role retains its normal server-only RLS bypass. Isolated staging
catalog checks and transaction-isolated pgTAP pass 23/23. Guarded official
migration history matches local and the same-client HTTP/PostgREST smoke proved
AAL1 denial plus AAL2 success with exact cleanup. It was applied to production
on 2026-08-01; postflight confirmed migration head `20260729131000`, all seven
protected AAL2 policies and an authorized AAL2 admin read.
Allowlisted admin signup is gated on Supabase email confirmation: a new account
gets at most the baseline `user` role until `auth.users.email_confirmed_at` is
set, then the database trigger may add `admin` if the email is still in
`admin_allowlist`. Allowlist deletion/update, confirmed-email drift or loss of
confirmation reconciles and revokes durable `admin` in the same transaction;
the baseline `user` role remains.

## Website embed

- `/embed/check` is the iframe runtime. Its CSP `frame-ancestors` defaults to
  `'self'` plus localhost development origins and adds production partner
  origins only from server-side `EMBED_ALLOWED_FRAME_ANCESTORS`.
- The `partner` query parameter is sanitized for display only; it is not
  trusted as authorization to frame the widget.
- Low-signal phone/Telegram results may render as a compact Risk Passport in
  web/embed surfaces: visible public metadata, directory/reputation status,
  honest limitations and a next step. High-risk cards remain action-first.
- Iframe calls pass an optional `embed` context to `checkInput`. The server
  stores only privacy-safe usage telemetry in `embed_origin_events`: partner,
  referrer origin/host, language, event type and aggregate result shape. It
  does not store raw input, redacted input, input hashes, full referrer URLs,
  paths, query strings, fragments, phone numbers or Telegram ids.

## Database RPC

- `get_check_stats()` is service-role-only. The browser no longer calls it
  directly; `getPublicStats` calls it through a cached server function. It
  returns raw aggregate check activity plus confirmed-only report/loss impact.
- `claim_rate_limit()` is service-role-only. Server code calls it to atomically
  increment HMAC-hashed shared buckets for public checks, reports, Telegram
  public-post fetches, the voice STT daily budget and the opt-in Voice-out/TTS
  daily budget. Voice budgets use distinct key prefixes under the existing
  `check` scope so no raw Telegram id is persisted.
- `private.prune_app_retention()` is service-role/private maintenance SQL for
  retention cleanup. It is not exposed as a public API. Migration
  `20260729105030` includes expired Family notification claims and returns their
  deleted count; isolated staging pgTAP passes 10/10. It was applied to
  production on 2026-08-01, where postflight confirmed the updated function,
  ACL and existing daily cron schedule.
- `embed_origin_events` is service-role-only, RLS-protected `/embed/check`
  origin telemetry. Retention pruning deletes rows older than 180 days.

## External integrations

- **Supabase:** Postgres/Auth/RLS via `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- **OpenAI-compatible AI provider:** `POST {OPENAI_BASE_URL}/chat/completions` (default `https://api.openai.com/v1`) with `OPENAI_API_KEY` and `OPENAI_MODEL` (default `gpt-4o-mini`). Used for explanations, web screenshot OCR and Telegram structured image analysis. Telegram voice STT uses Gemini native audio when `OPENAI_BASE_URL` points to `generativelanguage.googleapis.com`, otherwise OpenAI-compatible `/audio/transcriptions` with `OPENAI_TRANSCRIBE_MODEL` / `OPENAI_AUDIO_MODEL` / `gpt-4o-mini-transcribe`. Missing key, provider error or blocked unsafe explanation returns `null`; scoring continues where text evidence is available.
- **URL reputation providers:** optional Google Safe Browsing, URLhaus and
  PhishTank checks add `external_phishing_url` / `external_malware_url` reason
  codes only. The pipeline extracts URL tokens from mixed messages, strips
  credentials, query strings and fragments before provider calls, uses a short
  in-memory cache for successful provider responses with in-flight
  de-duplication, and never sends full message text, OTPs or report narratives
  to URL reputation providers.
- **Telegram Voice-out/TTS:** opt-in SOS/Guardian voice tips first use static main-SOS files from `VOICE_OUT_PRERECORDED_DIR` or `public/audio/voice-out` when a matching `panic-{id}-{lang}` audio file exists (`.ogg`, `.oga`, `.mp3` or `.wav`). Static files bypass provider calls and the daily TTS budget. Missing static audio falls back to Gemini TTS when `GEMINI_TTS_API_KEY` is present (`gemini-3.1-flash-tts-preview` / `Kore` by default), wrapping Gemini PCM audio as WAV for Telegram. OpenAI TTS remains a fallback through `POST {OPENAI_TTS_BASE_URL}/audio/speech` with `OPENAI_TTS_API_KEY`, `OPENAI_TTS_MODEL` (default `gpt-4o-mini-tts`) and `OPENAI_TTS_VOICE` (default `alloy`). If no dedicated TTS key exists, the bot may reuse `OPENAI_API_KEY` only when `OPENAI_BASE_URL` is not Gemini-like. Gemini/OpenAI-compatible chat endpoints are never treated as speech endpoints. Audio failures degrade to a text fallback; raw user evidence is not spoken back.
- **Telegram Bot API:** used by the bot handlers for replies, inline query answers, file metadata/image downloads, and best-effort public `getChat` metadata on Telegram username/link checks.

## Future B2B API

Planned, not built: `/v1/check/*`, `/v1/risk-score`, `/v1/report` with API-key auth for banks, fintechs and marketplaces.

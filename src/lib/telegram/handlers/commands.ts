// Telegram command handlers (Ishonch Guard bot) — task 8.2.
//
// Implements the command side of the `Handlers` contract from `router.ts`:
// a single `handleCommand(cmd, ctx)` that dispatches each bot command to the
// right localized response. All user-facing text is rendered on the CURRENT
// session language (`ctx.session.lang`, default "ru" — R1.4).
//
// Owned commands (fully implemented here):
//   /start     → main menu with quick-action buttons      (R1.1, R1.3*, R1.5, R20… n/a)
//   /menu      → same main menu as /start
//   /lang      → show language selection buttons           (R2.1, R2.5)
//   /help      → command list                              (R3.1)
//   /call      → live-call copilot direct entry
//   /appeal    → public correction form for reputation labels
//   /safety    → basic safety rules + scope reminder       (R3.2, R3.3)
//   /emergency → numbered emergency checklist              (R20.1, R20.2, R20.5)
//
// Command-initiated scenarios. `/report` delegates to report.ts's canonical
// entry point so its prompt and callback binding cannot drift from button entry:
//   /check        → set scenario "await_check", prompt for content   (R4.1, R4.8, R15.2)
//   /conversation → set scenario "conversation_check", collect short text chain
//   /report       → set scenario "report_value", prompt for value    (R6.1, R15.2)
//
// callback_data for the language buttons (consumed by the callback handler,
// task 8.5) comes from the shared `CB.lang(...)` contract in `format.ts`:
//   "lang:ru" | "lang:uz" | "lang:en"
// so the welcome buttons here and the result buttons in `format.ts` stay in
// sync and 8.5 has a single source of truth to switch on.
//
// Server-only: pulls in `session.server.ts` (service-role Supabase) and
// `api.server.ts` (bot token) at runtime. Never import into the client bundle.

import {
  CB,
  formatEmergencyChecklist,
  formatHelp,
  formatGuideText,
  formatSafety,
  formatWelcome,
} from "@/lib/telegram/format";
import { getTelegramBotUsername } from "@/lib/config.server";
import { formatWeeklyScamDigest } from "@/lib/telegram/digest";
import { buildTrainerIntro, formatTrainerCard } from "@/lib/telegram/scam-trainer";
import {
  buildLiveCallActiveKeyboard,
  buildPanicMenuText,
  buildPanicKeyboardPage1,
  formatLiveCallActiveCard,
  withPanicContextData,
} from "@/lib/telegram/emergency";
import { escapeMarkdownV2, sendMessage, type InlineKeyboard } from "@/lib/telegram/api.server";
import { bt } from "@/lib/telegram/bot-i18n";
import { loadSession, saveSession, withSessionChatScope } from "@/lib/telegram/session.server";
import type { HandlerCtx, ParsedCommand } from "@/lib/telegram/router";
import type { Lang } from "@/lib/i18n";
import { startReport } from "@/lib/telegram/handlers/report";
import { getPublicAppUrl } from "@/lib/config.server";
import { startConversationCheck } from "@/lib/telegram/handlers/conversation";
import {
  acceptFamilyInvite,
  buildFamilyAlreadyLinkedKeyboard,
  buildFamilyInviteKeyboard,
  familyMenuCard,
  formatFamilyMenuText,
  formatFamilyStatusCard,
  buildTrustedConsentKeyboard,
  createFamilyInvite,
  parseFamilyStartArg,
} from "@/lib/telegram/family-shield.server";

/**
 * Language selection keyboard (R2.1). Mirrors the welcome keyboard built by
 * `formatWelcome`, reusing the same `CB.lang(...)` callback_data so task 8.5
 * handles a single set of values. Button labels keep each language's own name
 * in every locale (see `btn_lang_*` in bot-i18n).
 */
function languageKeyboard(lang: Lang): InlineKeyboard {
  return [
    [
      { text: bt("btn_lang_ru", lang), callback_data: CB.lang("ru") },
      { text: bt("btn_lang_uz", lang), callback_data: CB.lang("uz") },
      { text: bt("btn_lang_en", lang), callback_data: CB.lang("en") },
    ],
  ];
}

/**
 * Shared entry for `/check` and its inline button. A new case starts here,
 * not on the next message: no reply snapshots, open questions or bank actions
 * from the old case may be inherited. We do NOT run the Check_Pipeline here (that is task
 * 8.3); instead we mark the session as awaiting content and prompt the user.
 * The scenario is persisted IMMEDIATELY, before the user's next message, as
 * required by R15.2. The follow-up message is routed to the check flow by the
 * router (active scenario → step handling, tasks 8.3/8.4).
 */
export async function startCheckScenario(ctx: HandlerCtx): Promise<void> {
  const saved = await saveSession(ctx.userId, {
    scenario: "await_check",
    scenarioStep: 0,
    scenarioData: withSessionChatScope({}, ctx.chatId, ctx.chatType),
  });
  if (!saved.ok) {
    if (saved.reason !== "stale")
      await sendMessage({
        chatId: ctx.chatId,
        text: escapeMarkdownV2(bt("generic_error", ctx.session.lang)),
      });
    return;
  }
  await sendMessage({
    chatId: ctx.chatId,
    text: formatGuideText(bt("check_prompt", ctx.session.lang)),
  });
}

/**
 * `/report` entry point (R6.1). Starts the multi-step report scenario by
 * asking for the value first; the subsequent steps (description, optional
 * fields, submit) are handled by task 8.4's `handleScenarioStep`. The scenario
 * state is saved immediately (R15.2) so the next message is interpreted as the
 * answer to the value step (R15.3).
 */
async function startReportScenario(ctx: HandlerCtx): Promise<void> {
  await startReport(ctx);
}

/**
 * Show the panic/emergency scenario selection menu (paginated inline buttons).
 * Page 1 shows scenarios 1–6 + "More" button. User picks their situation →
 * bot replies with specific steps + verified numbers.
 */
async function showPanicMenu(ctx: HandlerCtx): Promise<void> {
  const { lang } = ctx.session;
  const keyboard = buildPanicKeyboardPage1(lang);
  await sendMessage({
    chatId: ctx.chatId,
    text: formatGuideText(buildPanicMenuText(lang)),
    keyboard,
  });
}

async function startLiveCallCopilot(ctx: HandlerCtx): Promise<void> {
  const { lang } = ctx.session;
  await saveSession(ctx.userId, {
    scenario: "none",
    scenarioStep: 0,
    scenarioData: withSessionChatScope(
      withPanicContextData(undefined, 6),
      ctx.chatId,
      ctx.chatType,
    ),
  });
  await sendMessage({
    chatId: ctx.chatId,
    text: formatLiveCallActiveCard(lang),
    keyboard: buildLiveCallActiveKeyboard(lang),
  });
}

async function sendChatId(ctx: HandlerCtx): Promise<void> {
  const chatType = ctx.chatType ?? "unknown";
  const isGroup = chatType === "group" || chatType === "supergroup";
  const { lang } = ctx.session;
  const text = isGroup
    ? bt("chatid_group", lang, { chatId: ctx.chatId, chatType })
    : bt("chatid_private", lang, { bot: getTelegramBotUsername() });

  await sendMessage({
    chatId: ctx.chatId,
    text: escapeMarkdownV2(text),
  });
}

function isPrivateChat(ctx: HandlerCtx): boolean {
  return ctx.chatType == null || ctx.chatType === "private";
}

async function requirePrivateFamilyChat(ctx: HandlerCtx): Promise<boolean> {
  if (isPrivateChat(ctx)) return true;
  await sendMessage({
    chatId: ctx.chatId,
    text: escapeMarkdownV2(bt("family_private_chat_only", ctx.session.lang)),
  });
  return false;
}

async function showFamilyMenu(ctx: HandlerCtx): Promise<void> {
  if (!(await requirePrivateFamilyChat(ctx))) return;
  const { lang } = ctx.session;
  await sendMessage({
    chatId: ctx.chatId,
    ...(await familyMenuCard(ctx.userId, lang)),
  });
}

async function showAppealHelp(ctx: HandlerCtx): Promise<void> {
  const { lang } = ctx.session;
  await sendMessage({
    chatId: ctx.chatId,
    text: formatGuideText(bt("appeal_help", lang)),
    keyboard: [
      [{ text: bt("btn_open_appeal", lang), url: `${getPublicAppUrl()}/appeal` }],
      [{ text: bt("btn_report", lang), callback_data: CB.report }],
    ],
  });
}

async function sendFamilyInvite(ctx: HandlerCtx): Promise<void> {
  if (!(await requirePrivateFamilyChat(ctx))) return;
  const { lang } = ctx.session;
  const invite = await createFamilyInvite(ctx.userId);
  if (!invite.ok) {
    if (invite.reason === "already_linked") {
      await sendMessage({
        chatId: ctx.chatId,
        text: escapeMarkdownV2(bt("family_already_linked", lang)),
        keyboard: buildFamilyAlreadyLinkedKeyboard(lang),
      });
      return;
    }
    await sendMessage({
      chatId: ctx.chatId,
      text: escapeMarkdownV2(bt("family_storage_error", lang)),
    });
    return;
  }
  await sendMessage({
    chatId: ctx.chatId,
    text: formatFamilyMenuText(lang, "family_invite_text"),
    keyboard: buildFamilyInviteKeyboard(invite.inviteUrl, lang),
  });
}

async function acceptFamilyStartLink(cmd: ParsedCommand, ctx: HandlerCtx): Promise<boolean> {
  const token = parseFamilyStartArg(cmd.arg);
  if (!token) return false;

  if (!(await requirePrivateFamilyChat(ctx))) return true;

  const { lang } = ctx.session;
  const accepted = await acceptFamilyInvite({
    token,
    trustedTelegramUserId: ctx.userId,
    trustedChatId: ctx.chatId,
  });

  if (accepted.ok) {
    await sendMessage({
      chatId: ctx.chatId,
      text: formatFamilyStatusCard(lang, "family_accept_ok"),
      keyboard: buildTrustedConsentKeyboard(lang, accepted.familyId),
    });
    const guardianSession = await loadSession(accepted.guardianTelegramUserId);
    await sendMessage({
      chatId: accepted.guardianTelegramUserId,
      text: formatFamilyStatusCard(guardianSession.lang, "family_guardian_linked"),
      keyboard: buildFamilyAlreadyLinkedKeyboard(guardianSession.lang),
    });
    return true;
  }

  if (accepted.reason === "self_link") {
    await sendMessage({
      chatId: ctx.chatId,
      text: escapeMarkdownV2(bt("family_accept_self", lang)),
    });
    return true;
  }

  const key =
    accepted.reason === "invalid"
      ? "family_accept_invalid"
      : accepted.reason === "expired"
        ? "family_accept_expired"
        : "family_storage_error";
  await sendMessage({ chatId: ctx.chatId, text: escapeMarkdownV2(bt(key, lang)) });
  return true;
}

/**
 * Dispatch a parsed bot command to its handler, replying on the current
 * session language. Matches the `Handlers["handleCommand"]` signature so task
 * 9.1 can register it directly. The switch is exhaustive over `BotCommand`.
 */
export async function handleCommand(cmd: ParsedCommand, ctx: HandlerCtx): Promise<void> {
  const { lang } = ctx.session;

  switch (cmd.command) {
    case "/start": {
      if (await acceptFamilyStartLink(cmd, ctx)) return;
      // `/start` is an explicit fresh entry point. Clear every previous panic,
      // check, guardian and victim-follow-up context so an old incident cannot
      // answer questions asked after the new welcome screen.
      await saveSession(ctx.userId, {
        scenario: "none",
        scenarioStep: 0,
        scenarioData: withSessionChatScope({}, ctx.chatId, ctx.chatType),
      });
      // Greeting + quick-action menu (R1.1, R1.5). Text is already escaped.
      const { text, keyboard } = formatWelcome(lang);
      await sendMessage({ chatId: ctx.chatId, text, keyboard });
      return;
    }

    case "/menu": {
      const { text, keyboard } = formatWelcome(lang);
      await sendMessage({ chatId: ctx.chatId, text, keyboard });
      return;
    }

    case "/lang": {
      // Show language selection buttons (R2.1).
      await sendMessage({
        chatId: ctx.chatId,
        text: formatGuideText(bt("choose_language", lang)),
        keyboard: languageKeyboard(lang),
      });
      return;
    }

    case "/help":
      await sendMessage({ chatId: ctx.chatId, text: formatHelp(lang) });
      return;

    case "/chatid":
      await sendChatId(ctx);
      return;

    case "/call":
      await startLiveCallCopilot(ctx);
      return;

    case "/conversation":
      await startConversationCheck(ctx);
      return;

    case "/trainer": {
      const { text, keyboard } = buildTrainerIntro(lang);
      await sendMessage({ chatId: ctx.chatId, text: formatTrainerCard(text), keyboard });
      return;
    }

    case "/digest": {
      const { text, keyboard } = formatWeeklyScamDigest(lang);
      await sendMessage({ chatId: ctx.chatId, text, keyboard });
      return;
    }

    case "/appeal":
      await showAppealHelp(ctx);
      return;

    case "/safety":
      await sendMessage({ chatId: ctx.chatId, text: formatSafety(lang) });
      return;

    case "/family":
      await showFamilyMenu(ctx);
      return;

    case "/emergency":
    case "/panic":
      await showPanicMenu(ctx);
      return;

    case "/check":
      await startCheckScenario(ctx);
      return;

    case "/report":
      await startReportScenario(ctx);
      return;
  }
}

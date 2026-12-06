import {
  editMessageText,
  escapeMarkdownV2,
  sendMessage,
  type SendMessageOptions,
} from "./api.server";
import { sendPanicRoute } from "./incident-dialogue.server";
import { jobOfferCard, type JobAnswer } from "./job-offer-dialogue";
import type { HandlerCtx } from "./router";
import { saveSession, withSessionChatScope } from "./session.server";

// A clearly separate vacancy starts a new case. Keep exact Telegram reply
// history, not the previous transfer/installation, draft answers or SOS buttons.
function jobCase(ctx: HandlerCtx, promptId?: number, at = new Date().toISOString()) {
  const { replyCheckContexts } = ctx.session.scenarioData;
  return withSessionChatScope(
    {
      ...(replyCheckContexts?.length ? { replyCheckContexts } : {}),
      lastVictimIntent: {
        kind: "job_offer",
        at,
        ...(promptId === undefined ? {} : { jobOfferMessageId: promptId }),
      },
    },
    ctx.chatId,
    ctx.chatType,
  );
}

function activeJobQuestion(ctx: HandlerCtx, button: boolean) {
  const s = ctx.session.scenarioData;
  const q = s.lastVictimIntent;
  const at = Date.parse(q?.at ?? "");
  const age = Date.now() - at;
  if (
    ctx.foreignDraft ||
    ctx.session.scenario !== "none" ||
    q?.kind !== "job_offer" ||
    q.jobOfferMessageId === undefined ||
    !(age >= 0 && age < 20 * 60_000) ||
    Date.parse(s.lastCheck?.at ?? "") >= at ||
    Date.parse(s.lastPanicAt ?? "") >= at ||
    (button && q.jobOfferMessageId !== ctx.messageId) ||
    (!button && ctx.replyToMessageId !== undefined && ctx.replyToMessageId !== q.jobOfferMessageId)
  )
    return null;
  return { q, messageId: q.jobOfferMessageId };
}

async function replaceJobCard(card: SendMessageOptions, messageId?: number) {
  if (messageId !== undefined) {
    const edit = await editMessageText({ ...card, messageId });
    if (edit.ok) return { ok: true as const, messageId };
    if (!edit.cannotEdit) return { ok: false as const };
  }
  return sendMessage(card);
}

export async function openJobQuestion(ctx: HandlerCtx) {
  const { text, keyboard } = jobOfferCard(ctx.session.lang, "offer");
  const sent = await sendMessage({ chatId: ctx.chatId, text: escapeMarkdownV2(text), keyboard });
  if (sent?.ok)
    await saveSession(ctx.userId, {
      lang: ctx.session.lang,
      scenarioData: jobCase(ctx, sent.messageId),
    });
}

export async function reopenJobQuestion(ctx: HandlerCtx) {
  const active = activeJobQuestion(ctx, true);
  if (!active) return false;
  const { text, keyboard } = jobOfferCard(ctx.session.lang, "offer");
  const delivery = await replaceJobCard(
    { chatId: ctx.chatId, text: escapeMarkdownV2(text), keyboard },
    active.messageId,
  );
  if (delivery?.ok && delivery.messageId !== undefined && delivery.messageId !== active.messageId) {
    await saveSession(ctx.userId, {
      lang: ctx.session.lang,
      scenarioData: jobCase(ctx, delivery.messageId, active.q.at),
    });
  }
  return true;
}

export async function answerJobQuestion(ctx: HandlerCtx, answer: JobAnswer, button: boolean) {
  const active = activeJobQuestion(ctx, button);
  if (!active) return false;
  if (answer === "paid") {
    const scenarioData = jobCase(ctx);
    await sendPanicRoute({ ...ctx, session: { ...ctx.session, scenarioData } }, 3);
    if (button) {
      // Clear the three buttons on the answered prompt so they cannot linger above the SOS card.
      const offer = jobOfferCard(ctx.session.lang, "offer");
      await editMessageText({
        chatId: ctx.chatId,
        messageId: active.messageId,
        text: escapeMarkdownV2(offer.text),
      });
    }
  } else {
    const { text, keyboard } = jobOfferCard(ctx.session.lang, answer);
    const card: SendMessageOptions = {
      chatId: ctx.chatId,
      text: escapeMarkdownV2(text),
      keyboard,
    };
    const delivery = button
      ? await replaceJobCard(card, active.messageId)
      : await sendMessage(card);
    if (delivery?.ok) {
      await saveSession(ctx.userId, {
        lang: ctx.session.lang,
        scenarioData: jobCase(ctx, delivery.messageId ?? active.messageId, active.q.at),
      });
    }
  }
  return true;
}

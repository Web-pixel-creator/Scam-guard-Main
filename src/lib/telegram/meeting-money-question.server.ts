import {
  editMessageText,
  escapeMarkdownV2,
  sendMessage,
  type SendMessageOptions,
} from "./api.server";
import { sendPanicRoute } from "./incident-dialogue.server";
import { meetingMoneyCard, type MeetingMoneyAnswer } from "./meeting-money-dialogue";
import type { HandlerCtx } from "./router";
import { saveSession, withSessionChatScope } from "./session.server";

function meetingMoneyCase(ctx: HandlerCtx, promptId?: number, at = new Date().toISOString()) {
  const { replyCheckContexts } = ctx.session.scenarioData;
  return withSessionChatScope(
    {
      ...(replyCheckContexts?.length ? { replyCheckContexts } : {}),
      lastVictimIntent: {
        kind: "romance_money",
        at,
        ...(promptId === undefined ? {} : { meetingMoneyMessageId: promptId }),
      },
    },
    ctx.chatId,
    ctx.chatType,
  );
}

function activeMeetingMoneyQuestion(ctx: HandlerCtx, button: boolean) {
  const s = ctx.session.scenarioData;
  const q = s.lastVictimIntent;
  const at = Date.parse(q?.at ?? "");
  const age = Date.now() - at;
  if (
    ctx.foreignDraft ||
    ctx.session.scenario !== "none" ||
    q?.kind !== "romance_money" ||
    q.meetingMoneyMessageId === undefined ||
    !(age >= 0 && age < 20 * 60_000) ||
    Date.parse(s.lastCheck?.at ?? "") >= at ||
    Date.parse(s.lastPanicAt ?? "") >= at ||
    (button && q.meetingMoneyMessageId !== ctx.messageId) ||
    (!button &&
      ctx.replyToMessageId !== undefined &&
      ctx.replyToMessageId !== q.meetingMoneyMessageId)
  )
    return null;
  return { q, messageId: q.meetingMoneyMessageId };
}

async function replaceMeetingMoneyCard(card: SendMessageOptions, messageId?: number) {
  if (messageId !== undefined) {
    const edit = await editMessageText({ ...card, messageId });
    if (edit.ok) return { ok: true as const, messageId };
    if (!edit.cannotEdit) return { ok: false as const };
  }
  return sendMessage(card);
}

export async function openMeetingMoneyQuestion(ctx: HandlerCtx) {
  const { text, keyboard } = meetingMoneyCard(ctx.session.lang, "ambiguous");
  const sent = await sendMessage({ chatId: ctx.chatId, text: escapeMarkdownV2(text), keyboard });
  if (sent?.ok) {
    await saveSession(ctx.userId, {
      lang: ctx.session.lang,
      scenarioData: meetingMoneyCase(ctx, sent.messageId),
    });
  }
}

export async function reopenMeetingMoneyQuestion(ctx: HandlerCtx) {
  const active = activeMeetingMoneyQuestion(ctx, true);
  if (!active) return false;
  const { text, keyboard } = meetingMoneyCard(ctx.session.lang, "ambiguous");
  const delivery = await replaceMeetingMoneyCard(
    { chatId: ctx.chatId, text: escapeMarkdownV2(text), keyboard },
    active.messageId,
  );
  if (delivery?.ok && delivery.messageId !== undefined && delivery.messageId !== active.messageId) {
    await saveSession(ctx.userId, {
      lang: ctx.session.lang,
      scenarioData: meetingMoneyCase(ctx, delivery.messageId, active.q.at),
    });
  }
  return true;
}

export async function answerMeetingMoneyQuestion(
  ctx: HandlerCtx,
  answer: MeetingMoneyAnswer,
  button: boolean,
) {
  const active = activeMeetingMoneyQuestion(ctx, button);
  if (!active) return false;
  if (answer === "sent") {
    const scenarioData = meetingMoneyCase(ctx);
    await sendPanicRoute({ ...ctx, session: { ...ctx.session, scenarioData } }, 3);
    if (button) {
      // Clear the three buttons on the answered prompt so they cannot linger above the SOS card.
      const prompt = meetingMoneyCard(ctx.session.lang, "ambiguous");
      await editMessageText({
        chatId: ctx.chatId,
        messageId: active.messageId,
        text: escapeMarkdownV2(prompt.text),
      });
    }
  } else {
    const { text, keyboard } = meetingMoneyCard(ctx.session.lang, answer);
    const card: SendMessageOptions = {
      chatId: ctx.chatId,
      text: escapeMarkdownV2(text),
      keyboard,
    };
    const delivery = button
      ? await replaceMeetingMoneyCard(card, active.messageId)
      : await sendMessage(card);
    if (delivery?.ok) {
      await saveSession(ctx.userId, {
        lang: ctx.session.lang,
        scenarioData: meetingMoneyCase(ctx, delivery.messageId ?? active.messageId, active.q.at),
      });
    }
  }
  return true;
}

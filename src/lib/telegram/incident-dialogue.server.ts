import type { HandlerCtx } from "./router";
import { uzSosCopyInCyrillic } from "./investigator-bail";
import {
  sendMessage,
  editMessageText,
  escapeMarkdownV2,
  type SendMessageOptions,
} from "./api.server";
import { apkBankCallGuide } from "./apk-bank-call";
import { saveSession, withSessionChatScope, type ReportDraft } from "./session.server";
import {
  asLiveCallContext,
  withPanicContextData,
  formatPanicScenarioCard,
  buildEmergencyFollowUpKeyboard,
  buildLiveCallActiveKeyboard,
  bankNumberSource,
  type PanicScenarioId,
  type LiveCallContext,
} from "./emergency";
import {
  buildVictimFollowUpContext,
  classifyVictimIntent,
  type VictimIntentMatch,
} from "./victim-intent";
import { isMinorMediaThreat } from "./minor-media-threat";
import { classifyLiveCallContext, classifyTextPanicIntent } from "./text-panic-intent";
import {
  firstIncident,
  isIncidentAction,
  readBankingFacts,
  reconcileActions,
  deniesInstallationInStage,
  type IncidentAction,
} from "./banking-facts";
import { nonIncidentStage, stageCard } from "./file-call-stage";
import { transliterateUzCyrillicToLatin } from "@/lib/risk/uz-cyrillic-translit";
import {
  askForIncident,
  codeAnswerFromText,
  codeQuestionKeyboard,
  codePrompt,
  type CodeAnswer,
} from "./code-clarification";
import { newCheckRow } from "./new-check-button";
import { notifyTrustedContact } from "./family-shield.server";

const PROACTIVE_TRUSTED_NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;
// Only acute financial, account-takeover, and live-call emergencies trigger
// automatic Family Shield alerts (when both sides explicitly opted in).
// Blackmail, publication threats, romance, minor-safety (7..10, BOT-02), and
// educational playbooks (11..15) stay strictly manual-tap only.
const AUTO_NOTIFY_PANIC_IDS = new Set<PanicScenarioId>([1, 2, 3, 4, 5, 6]);

export async function maybeAutoNotifyTrustedContactForPanic(
  ctx: HandlerCtx,
  panicId: PanicScenarioId,
): Promise<void> {
  if (ctx.chatType !== "private" || !AUTO_NOTIFY_PANIC_IDS.has(panicId)) return;
  const result = await notifyTrustedContact({
    guardianTelegramUserId: ctx.userId,
    lang: ctx.session.lang,
    guardianDisplayName: ctx.displayName,
    cooldownMs: PROACTIVE_TRUSTED_NOTIFY_COOLDOWN_MS,
    mode: "automatic",
  });
  if (
    result.ok ||
    result.reason === "not_linked" ||
    result.reason === "auto_alerts_disabled" ||
    result.reason === "cooldown" ||
    result.reason === "restricted"
  ) {
    return;
  }
  console.error("family shield proactive panic notify failed", result.reason);
}
export function recentActions(ctx: HandlerCtx): IncidentAction[] {
  const s = ctx.session.scenarioData,
    age = Date.now() - Date.parse(s.lastPanicAt ?? "");
  return isIncidentAction(s.lastPanicId) &&
    age >= 0 &&
    age < 20 * 60_000 &&
    !(s.lastCheck && Date.parse(s.lastCheck.at) > Date.parse(s.lastPanicAt!))
    ? (s.bankActions?.length ? s.bankActions : [s.lastPanicId]).filter(isIncidentAction)
    : [];
}
export async function showCurrentIncident(ctx: HandlerCtx, actions = recentActions(ctx)) {
  const id = firstIncident({ done: actions });
  if (!id) return false;
  await renderIncident(
    ctx,
    id,
    actions,
    asLiveCallContext(ctx.session.scenarioData.lastLiveCallContext) ?? undefined,
  );
  return true;
}
export async function closeCall(ctx: HandlerCtx) {
  const s = ctx.session.scenarioData,
    actions = recentActions(ctx);
  if (ctx.foreignDraft || ctx.session.scenario !== "none" || !actions.includes(6)) return actions;
  const rest = actions.filter((x) => x !== 6);
  const {
    lastPanicId: _id,
    lastPanicAt: _at,
    lastLiveCallContext: _call,
    lastVictimIntent: _victim,
    bankActions: _actions,
    ...data
  } = s;
  const next = firstIncident({ done: rest });
  const scenarioData = withSessionChatScope(
    next ? { ...data, lastPanicId: next, lastPanicAt: s.lastPanicAt, bankActions: rest } : data,
    ctx.chatId,
    ctx.chatType,
  );
  await saveSession(ctx.userId, { scenarioData });
  return rest;
}
function currentFileQuestion(ctx: HandlerCtx) {
  const s = ctx.session.scenarioData,
    q = s.fileQuestion,
    age = Date.now() - Date.parse(q?.at ?? "");
  return ctx.session.scenario === "none" &&
    q &&
    age >= 0 &&
    age < 20 * 60_000 &&
    !(Date.parse(s.lastCheck?.at ?? "") >= Date.parse(q.at))
    ? q
    : null;
}
export async function answerInstaller(ctx: HandlerCtx, installed: boolean, button: boolean) {
  const q = currentFileQuestion(ctx);
  if (!q || (button && q.messageId !== ctx.messageId)) return false;
  if (installed) await sendPanicRoute(ctx, 2);
  else {
    const { fileQuestion: _unused, ...data } = ctx.session.scenarioData;
    await saveSession(ctx.userId, { scenarioData: data });
    const actions = recentActions(ctx);
    const current = firstIncident({ done: actions });
    if (current && !actions.includes(2)) {
      const card = incidentCard(
        ctx,
        current,
        actions,
        asLiveCallContext(ctx.session.scenarioData.lastLiveCallContext) ?? undefined,
      );
      await sendMessage({
        ...card,
        text: card.text + "\n\n" + escapeMarkdownV2(stageCard("download", ctx.session.lang).text),
      });
    } else if (!(await showCurrentIncident(ctx, actions))) {
      const card = stageCard("download", ctx.session.lang);
      await sendMessage({
        chatId: ctx.chatId,
        text: escapeMarkdownV2(card.text),
        keyboard: card.keyboard,
      });
    }
  }
  return true;
}
export async function sendPanicRoute(
  ctx: HandlerCtx,
  panicId: PanicScenarioId,
  triggerText?: string,
  victimMatch?: VictimIntentMatch,
  uzCyrillic = false,
): Promise<void> {
  const {
    guardian: _previousGuardian,
    fileQuestion: _oldInstaller,
    bankQuestion: _oldBankQuestion,
    codeQuestion: _oldCodeQuestion,
    linkChoice: _oldLink,

    lastSensitiveSecret: _previousSensitiveSecret,
    ...previousScenarioData
  } = ctx.session.scenarioData;
  const liveCallContext = panicId === 6 ? classifyLiveCallContext(triggerText) : undefined;
  const victimContext = victimMatch ? buildVictimFollowUpContext(victimMatch) : null;
  const previous = recentActions(ctx);
  const facts = triggerText ? readBankingFacts(triggerText) : null;
  const actions = isIncidentAction(panicId)
    ? reconcileActions(previous, {
        done: [panicId, ...(facts?.done ?? [])],
        denied: facts?.denied ?? [],
      })
    : [];
  if (actions.includes(2) && (actions.includes(1) || actions.includes(3) || actions.includes(4))) {
    panicId = firstIncident({ done: actions }) ?? panicId;
  }
  const nextScenarioData = {
    ...withPanicContextData(previousScenarioData, panicId),
    bankActions: actions,
    ...(victimContext ? { lastVictimIntent: victimContext } : {}),
  };
  if (liveCallContext !== undefined) {
    nextScenarioData.lastLiveCallContext = liveCallContext;
  }
  if (facts?.denied.includes(6) && !actions.includes(6))
    delete nextScenarioData.lastLiveCallContext;
  if (!victimContext && previous.some((id) => facts?.denied.includes(id)))
    delete nextScenarioData.lastVictimIntent;
  await saveSession(ctx.userId, {
    // Callback updates have no message text to resolve again. Keep their
    // language aligned with this saved emergency card and its next actions.
    lang: ctx.session.lang,
    scenario: "none",
    scenarioStep: 0,
    scenarioData: withSessionChatScope(nextScenarioData, ctx.chatId, ctx.chatType),
  });
  const delivery = await renderIncident(ctx, panicId, actions, liveCallContext, uzCyrillic);
  if (delivery?.ok !== false) {
    await maybeAutoNotifyTrustedContactForPanic(ctx, panicId);
  }
}
function incidentCard(
  ctx: HandlerCtx,
  panicId: PanicScenarioId,
  actions: IncidentAction[],
  liveCallContext?: LiveCallContext,
  clarifyCode = false,
) {
  const card = {
    chatId: ctx.chatId,
    text:
      formatPanicScenarioCard(panicId, ctx.session.lang, {
        liveCallContext,
        hideTransferMenuHint: clarifyCode,
      }) +
      (panicId === 2 && actions.some((id) => id === 1 || id === 3 || id === 4)
        ? "\n\n" +
          escapeMarkdownV2(
            [
              ...(actions.includes(3)
                ? [
                    {
                      ru: "Когда дозвонитесь с другого телефона, скажите банку, что деньги уже переведены. Попросите проверить перевод.",
                      uz: "Boshqa telefondan bankka qo‘ng‘iroq qilganda pulni o‘tkazganingizni ayting. O‘tkazmani tekshirishni so‘rang.",
                      en: "When you call your bank from the other phone, tell them you already sent money and ask them to check the transfer.",
                    }[ctx.session.lang],
                  ]
                : []),
              ...(actions.includes(1) || actions.includes(4)
                ? [
                    {
                      ru: "Скажите сотруднику, какие данные вы сообщили. Сам код повторять не нужно.",
                      uz: "Xodimga qanday ma’lumot berganingizni ayting. Kodning o‘zini qayta aytmang.",
                      en: "Tell the bank what kind of information you shared. Don’t repeat the code itself.",
                    }[ctx.session.lang],
                  ]
                : []),
            ].join(" "),
          )
        : (panicId === 1 || panicId === 3) && actions.includes(1) && actions.includes(3)
          ? "\n\n" +
            escapeMarkdownV2(
              {
                ru: "Скажите банку и про перевод, и про код из SMS. Сам код повторять не нужно.",
                uz: "Bankka pul yuborganingizni ham, SMS kodni aytganingizni ham ayting. Kodning o‘zini takrorlamang.",
                en: "Tell your bank about both the transfer and the code you shared. Don’t repeat the code itself.",
              }[ctx.session.lang],
            )
          : ""),
    keyboard: clarifyCode
      ? codeQuestionKeyboard(ctx.session.lang)
      : panicId === 6
        ? buildLiveCallActiveKeyboard(ctx.session.lang)
        : buildEmergencyFollowUpKeyboard(ctx.session.lang, panicId, {
            relatedRows: actions
              .filter((id) => id !== panicId)
              .filter((id) => panicId !== 2 || (id !== 1 && id !== 3 && id !== 4))
              .map((id) => [
                {
                  text: {
                    2: {
                      ru: "Установил приложение",
                      uz: "Ilovani o‘rnatdim",
                      en: "I installed the app",
                    },
                    6: {
                      ru: "Мне сейчас звонят",
                      uz: "Hozir qo‘ng‘iroq qilishyapti",
                      en: "They’re calling me now",
                    },
                    1: {
                      ru: "Передал код банка",
                      uz: "Bank kodini aytdim",
                      en: "I shared a bank code",
                    },
                    3: { ru: "Перевёл деньги", uz: "Pul o‘tkazdim", en: "I sent money" },
                    4: {
                      ru: "Ввёл данные карты",
                      uz: "Karta ma’lumotlarini kiritdim",
                      en: "I entered card details",
                    },
                  }[id][ctx.session.lang],
                  callback_data: "panic:" + id,
                },
              ]),
          }),
  };
  return card;
}
function renderIncident(
  ctx: HandlerCtx,
  id: PanicScenarioId,
  actions: IncidentAction[],
  call?: LiveCallContext,
  uzCyrillic = false,
) {
  const card = incidentCard(ctx, id, actions, call);
  if (ctx.session.lang === "uz" && uzCyrillic) {
    card.text = uzSosCopyInCyrillic(card.text);
    card.keyboard = card.keyboard.map((row) =>
      row.map((button) => ({ ...button, text: uzSosCopyInCyrillic(button.text) })),
    );
  }
  return sendMessage(card);
}

function pendingCodeCard(
  ctx: HandlerCtx,
  actions: IncidentAction[],
  call?: LiveCallContext,
  bankHint?: string,
) {
  const lang = ctx.session.lang;
  const id = firstIncident({ done: actions });
  const card = id
    ? incidentCard(ctx, id, actions, call, true)
    : { chatId: ctx.chatId, text: "", keyboard: codeQuestionKeyboard(lang) };
  card.text = [
    card.text,
    bankHint && escapeMarkdownV2(bankHint),
    escapeMarkdownV2(codePrompt(lang)),
  ]
    .filter(Boolean)
    .join("\n\n");
  return card;
}

// Do not repeat the disputed disclosure as fact or infer a transfer from a denial.
// Keep bank help visible immediately, and keep the current utterance separate
// from previous evidence until the user tells us which case they meant.
function incidentState(ctx: HandlerCtx, actions: IncidentAction[], keepCall: boolean): ReportDraft {
  const id = firstIncident({ done: actions });
  const call =
    keepCall && actions.includes(6)
      ? asLiveCallContext(ctx.session.scenarioData.lastLiveCallContext)
      : null;
  return withSessionChatScope(
    id
      ? {
          ...withPanicContextData({}, id),
          bankActions: actions,
          ...(call ? { lastLiveCallContext: call } : {}),
        }
      : {},
    ctx.chatId,
    ctx.chatType,
  );
}
async function askAboutCode(ctx: HandlerCtx, reported: IncidentAction[], denied: IncidentAction[]) {
  const lang = ctx.session.lang;
  const actions = reconcileActions(recentActions(ctx), { done: reported, denied });
  const data = incidentState(ctx, actions, true);
  const q = { at: new Date().toISOString(), reported };
  const saved = await saveSession(ctx.userId, { lang, scenarioData: { ...data, codeQuestion: q } });
  if (!saved.ok && saved.reason === "stale") return;
  const sent = await sendMessage(pendingCodeCard(ctx, actions, data.lastLiveCallContext));
  if (sent?.messageId !== undefined)
    await saveSession(ctx.userId, {
      lang,
      scenarioData: { ...data, codeQuestion: { ...q, messageId: sent.messageId } },
    });
}
function currentCodeQuestion(ctx: HandlerCtx, button: boolean) {
  const state = ctx.session.scenarioData,
    q = state.codeQuestion,
    age = Date.now() - Date.parse(q?.at ?? "");
  if (
    ctx.foreignDraft ||
    ctx.session.scenario !== "none" ||
    !q ||
    !(age >= 0 && age < 20 * 60_000) ||
    Date.parse(state.lastCheck?.at ?? "") >= Date.parse(q.at) ||
    (button && (q.messageId === undefined || q.messageId !== ctx.messageId)) ||
    (!button && ctx.replyToMessageId !== undefined && ctx.replyToMessageId !== q.messageId)
  )
    return undefined;
  return q;
}

// Edit the bound card. A rate limit, server error, or unknown delivery result is
// not evidence that a second message should be sent.
async function replaceCodeCard(card: SendMessageOptions, messageId?: number) {
  if (messageId !== undefined) {
    const edit = await editMessageText({ ...card, messageId });
    if (edit.ok) return { ok: true as const, messageId };
    if (!edit.cannotEdit) return { ok: false as const };
  }
  return sendMessage(card);
}

export async function showCodeBankGuide(ctx: HandlerCtx): Promise<boolean> {
  const q = currentCodeQuestion(ctx, true);
  if (!q || q.messageId === undefined) return false;
  const actions = recentActions(ctx).filter((id) => id !== 1);
  const guide = apkBankCallGuide(ctx.session.lang);
  const hint = actions.includes(2)
    ? [guide.step, guide.detail].join(" ")
    : bankNumberSource(ctx.session.lang);
  const card = pendingCodeCard(ctx, actions, ctx.session.scenarioData.lastLiveCallContext, hint);
  const sent = await replaceCodeCard(card, q.messageId);
  if (sent.ok && sent.messageId !== undefined && sent.messageId !== q.messageId) {
    await saveSession(ctx.userId, {
      lang: ctx.session.lang,
      scenarioData: {
        ...ctx.session.scenarioData,
        codeQuestion: { ...q, messageId: sent.messageId },
      },
    });
  }
  return true;
}

export async function answerCodeQuestion(
  ctx: HandlerCtx,
  answer: CodeAnswer,
  button: boolean,
): Promise<boolean> {
  const q = currentCodeQuestion(ctx, button);
  if (!q) return false;
  const prior = answer === "separate" ? q.reported : recentActions(ctx);
  const actions: IncidentAction[] = [
    ...new Set<IncidentAction>(answer === "yes" ? [...prior, 1] : prior.filter((v) => v !== 1)),
  ];
  const data = incidentState(ctx, actions, answer !== "separate");
  const saved = await saveSession(ctx.userId, { lang: ctx.session.lang, scenarioData: data });
  if (!saved.ok) {
    if (saved.reason !== "stale")
      await sendMessage({
        chatId: ctx.chatId,
        text: escapeMarkdownV2(
          {
            ru: "Не удалось сохранить ответ. Попробуйте ещё раз.",
            uz: "Javob saqlanmadi. Yana bir bor urinib ko‘ring.",
            en: "I couldn’t save your answer. Please try again.",
          }[ctx.session.lang],
        ),
      });
    return true;
  }
  const id = firstIncident({ done: actions });
  const card = id
    ? incidentCard(ctx, id, actions, data.lastLiveCallContext)
    : {
        chatId: ctx.chatId,
        text: escapeMarkdownV2(askForIncident(ctx.session.lang)),
        keyboard: [newCheckRow(ctx.session.lang)],
      };
  const delivery = await replaceCodeCard(card, q.messageId);
  if (!delivery.ok) {
    // Keep the confirmed facts and allow the bound button to retry the edit;
    // never send a duplicate just because Telegram did not acknowledge an edit.
    await saveSession(ctx.userId, {
      lang: ctx.session.lang,
      scenarioData: { ...data, codeQuestion: q },
    });
  }
  return true;
}
export async function handleIncidentDialogue(trimmed: string, ctx: HandlerCtx): Promise<boolean> {
  if (ctx.foreignDraft || ctx.session.scenario !== "none" || ctx.replyCheckSnapshot) return false;
  if (isMinorMediaThreat(trimmed)) {
    // Do not override guidance for immediate physical danger or a dangerous demand.
    const primary = classifyVictimIntent(trimmed)?.kind;
    if (primary !== "violence_threat" && primary !== "authority_physical_coercion") {
      await sendPanicRoute(ctx, 10);
      return true;
    }
  }
  const lang = ctx.session.lang;
  let state = ctx.session.scenarioData;
  if (currentFileQuestion(ctx)) {
    const n = trimmed
      .toLowerCase()
      .replace(/[‘’ʻʼ]/gu, "'")
      .trim()
      .replace(/\s+/gu, " ")
      .replace(/[.!]+$/u, "");
    const uz = transliterateUzCyrillicToLatin(n);
    if (
      /^(?:да|(?:да[, ]+)?(?:(?:я )?установил[аи]?(?: приложение)?|(?:приложение )?установилось))$/u.test(
        n,
      ) ||
      /^(?:yes|(?:yes[, ]+)?i (?:did|installed (?:it|the app)))$/u.test(n) ||
      /^(?:ha|(?:ha[, ]+)?(?:ilovani )?o'rnatdim)$/u.test(uz)
    )
      return answerInstaller(ctx, true, false);
    if (
      /^(?:нет|(?:нет[, ]+)?(?:(?:я )?(?:закрыл[аи]? окно|не установил[аи]?(?: приложение)?)|(?:приложение )?не установилось))$/u.test(
        n,
      ) ||
      /^(?:no|(?:no[, ]+)?i (?:closed the window|(?:didn't|did not)(?: install (?:it|the app))?))$/u.test(
        n,
      ) ||
      /^(?:yo'q|(?:yo'q[, ]+)?(?:oynani yopdim|(?:ilovani )?o'rnatmadim))$/u.test(uz)
    )
      return answerInstaller(ctx, false, false);
  }
  const stage = nonIncidentStage(trimmed);
  if (stage) {
    let actions = stage === "ended" ? await closeCall(ctx) : recentActions(ctx);
    if (stage === "download" && actions.includes(2) && deniesInstallationInStage(trimmed)) {
      actions = actions.filter((id) => id !== 2);
      const saved = await saveSession(ctx.userId, {
        scenarioData: incidentState(ctx, actions, true),
      });
      if (!saved.ok && saved.reason === "stale") return true;
    }
    const current = firstIncident({ done: actions });
    if (stage === "download" && current && !actions.includes(2)) {
      const card = incidentCard(
        ctx,
        current,
        actions,
        asLiveCallContext(state.lastLiveCallContext) ?? undefined,
      );
      await sendMessage({
        ...card,
        text: card.text + "\n\n" + escapeMarkdownV2(stageCard(stage, lang).text),
      });
      return true;
    }
    if ((stage !== "opened" || actions.includes(2)) && (await showCurrentIncident(ctx, actions)))
      return true;
    const card = stageCard(stage, lang);
    const sent = await sendMessage({
      chatId: ctx.chatId,
      text: escapeMarkdownV2(card.text),
      keyboard: card.keyboard,
    });
    if (stage === "opened" && sent?.messageId !== undefined)
      await saveSession(ctx.userId, {
        scenarioData: withSessionChatScope(
          { ...state, fileQuestion: { messageId: sent.messageId, at: new Date().toISOString() } },
          ctx.chatId,
          ctx.chatType,
        ),
      });
    return true;
  }
  const banking = readBankingFacts(trimmed);
  if (state.codeQuestion) {
    const answer =
      codeAnswerFromText(trimmed) ??
      (banking?.denied.length === 1 && banking.denied[0] === 1 && !banking.done.length
        ? "no"
        : banking?.done.length === 1 && banking.done[0] === 1 && !banking.denied.length
          ? "yes"
          : undefined);
    if (answer && (await answerCodeQuestion(ctx, answer, false))) return true;
  }
  if (!banking) return false;
  if (banking.denied.includes(1) && !banking.done.includes(1) && recentActions(ctx).includes(1)) {
    await askAboutCode(ctx, banking.done, banking.denied);
    return true;
  }
  if (banking.done.length) {
    const id = classifyTextPanicIntent(trimmed);
    if (id !== null) {
      await sendPanicRoute(ctx, id, trimmed);
      return true;
    }
  }
  const previous = recentActions(ctx);
  const retracted = banking.denied.some((id) => previous.includes(id));
  if (!banking.done.length && banking.denied.length) {
    const remaining = reconcileActions(previous, banking);
    if (retracted) {
      // Persist the correction even if nothing dangerous remains. In particular,
      // a later disclosure must not resurrect the withdrawn incident.
      state = incidentState(ctx, remaining, true);
      const saved = await saveSession(ctx.userId, { scenarioData: state });
      if (!saved.ok && saved.reason === "stale") return true;
    }
    if (await showCurrentIncident(ctx, remaining)) return true;
  }
  if (!banking.done.length && banking.denied.includes(3)) {
    const l = {
      ru: [
        "Вы сказали, что деньги не переводили. А код из SMS называли, данные карты вводили или приложение устанавливали?",
        "Ничего из этого",
        "Назвал код",
        "Ввёл данные карты",
        "Установил приложение",
      ],
      uz: [
        "Pul o‘tkazmaganingizni aytdingiz. SMS kodini aytdingizmi, karta ma’lumotlarini kiritdingizmi yoki ilova o‘rnatdingizmi?",
        "Hech biri",
        "Kodni aytdim",
        "Kartani kiritdim",
        "Ilovani o‘rnatdim",
      ],
      en: [
        "You said you didn’t send money. Did you share a code, enter card details, or install an app?",
        "None of these",
        "I shared a code",
        "I entered card details",
        "I installed an app",
      ],
    }[lang];
    const otherBankActions = [
      { id: 1 as const, text: l[2], callback_data: "bank:1" },
      { id: 4 as const, text: l[3], callback_data: "bank:4" },
    ]
      .filter((x) => !banking.denied.includes(x.id))
      .map(({ text, callback_data }) => ({ text, callback_data }));
    const askApp = !banking.denied.includes(2);
    if (!otherBankActions.length && !askApp) {
      await sendMessage({
        chatId: ctx.chatId,
        text: escapeMarkdownV2(
          {
            ru: "Понял. Если вам снова позвонят или напишут, можете прислать сообщение на проверку. Сам код или пароль не присылайте.",
            uz: "Tushunarli. Yana qo‘ng‘iroq qilishsa yoki yozishsa, xabarni tekshirishga yuborishingiz mumkin. Kod yoki parolni yubormang.",
            en: "Understood. If they call or write again, you can send the message here to check it. Leave out codes and passwords.",
          }[lang],
        ),
        keyboard: [newCheckRow(lang)],
      });
      return true;
    }
    const question =
      otherBankActions.length === 2 && askApp
        ? l[0]
        : otherBankActions.length === 0 && askApp
          ? {
              ru: "По вашим словам, деньги не ушли, код и данные карты вы не сообщали. Вы установили приложение по их просьбе?",
              uz: "Aytganingizga ko‘ra, pul yubormagansiz, kod va karta ma’lumotlarini bermagansiz. Ular aytgan ilovani o‘rnatdingizmi?",
              en: "You said you didn’t send money, share a code or enter card details. Did you install an app at their request?",
            }[lang]
          : {
              ru: "Деньги вы не переводили. Вы делали что-то ещё из перечисленного ниже?",
              uz: "Pul o‘tkazmagansiz. Quyidagilardan yana birini qildingizmi?",
              en: "You didn’t send money. Did you do anything else listed below?",
            }[lang];
    const reply = await sendMessage({
      chatId: ctx.chatId,
      text: escapeMarkdownV2(question),
      keyboard: [
        [{ text: l[1], callback_data: "bank:nothing" }],
        ...(otherBankActions.length ? [otherBankActions] : []),
        ...(askApp ? [[{ text: l[4], callback_data: "bank:2" }]] : []),
      ],
    });
    if (reply.messageId !== undefined)
      await saveSession(ctx.userId, {
        scenarioData: withSessionChatScope(
          { ...state, bankQuestion: { messageId: reply.messageId, at: new Date().toISOString() } },
          ctx.chatId,
          ctx.chatType,
        ),
      });
    return true;
  }
  if (retracted && !banking.done.length) {
    const download = banking.denied.includes(2) ? stageCard("download", lang) : null;
    await sendMessage({
      chatId: ctx.chatId,
      text: escapeMarkdownV2(
        download?.text ??
          {
            ru: "Понял. Если произошло что-то ещё, расскажите об этом без кодов и паролей.",
            uz: "Tushunarli. Boshqa biror narsa bo‘lgan bo‘lsa, kod va parollarni yozmasdan aytib bering.",
            en: "Understood. If something else happened, tell me about it without including codes or passwords.",
          }[lang],
      ),
      keyboard: download?.keyboard ?? [newCheckRow(lang)],
    });
    return true;
  }
  return false;
}

import { describe, expect, it } from "vitest";
import { evaluateText, scoreFromCodes } from "@/lib/risk/rules";
import { filterAdvice } from "@/lib/telegram/advice-filter";
import { bt } from "@/lib/telegram/bot-i18n";
import { nonIncidentStage } from "@/lib/telegram/file-call-stage";
import { CB, formatCheckResult, formatWhatBotCanDo } from "@/lib/telegram/format";
import { detectTelegramSensitiveSecret } from "@/lib/telegram/sensitive-secret-input";
import { classifyTextPanicIntent } from "@/lib/telegram/text-panic-intent";
import { classifyMeetingMoneyPrompt } from "@/lib/telegram/meeting-money-dialogue";
import {
  buildVictimIntentKeyboard,
  buildVictimIntentText,
  classifyVictimGuidanceFollowUp,
  classifyVictimIntent,
} from "@/lib/telegram/victim-intent";

describe("Live QA audit regressions — Stage 1 UX, routing, and false positives", () => {
  it("does not trigger report_question or risk on 'Подруга скинула фото с отпуска, это нормально?'", () => {
    const text = "Подруга скинула фото с отпуска, это нормально?";
    expect(detectTelegramSensitiveSecret(text)).toBeNull();
    expect(classifyVictimIntent(text)).toBeNull();
    const reasons = evaluateText(text);
    expect(reasons).toEqual([]);
    expect(scoreFromCodes(reasons).level).toBe("unknown");
  });

  it("flags upfront loan fee and never renders a delivery notice or 'безопасный счёт' advice", () => {
    const text = "Для выдачи кредита сначала оплатите комиссию.";
    const reasons = evaluateText(text);
    const scored = scoreFromCodes(reasons);
    expect(["suspicious", "high_risk"]).toContain(scored.level);
    expect(reasons).toContain("fake_loan_offer");

    const advice = filterAdvice(scored.level, reasons, "ru");
    expect(advice.length).toBeGreaterThan(0);
    expect(advice.join(" ")).toContain("Не платите комиссии");
    expect(advice.join(" ")).not.toContain("безопасный счёт");

    const formatted = formatCheckResult(
      {
        type: "text",
        display: text,
        level: scored.level,
        score: scored.score,
        reasons,
        explanation: null,
        knownReports: 0,
        verifiedContact: null,
        brandEvidence: [],
      },
      "ru",
    );
    expect(formatted.text).not.toContain("уведомление о доставке");
    expect(formatted.text).not.toContain("безопасный счёт");

    // Even if a loan phrase had unknown level, detectNeutralContext must not
    // misclassify "выдача кредита" as a delivery/pickup notification.
    const unknownLoanCard = formatCheckResult(
      {
        type: "text",
        display: text,
        level: "unknown",
        score: 0,
        reasons: [],
        explanation: null,
        knownReports: 0,
        verifiedContact: null,
        brandEvidence: [],
      },
      "ru",
    );
    expect(unknownLoanCard.text).not.toContain("уведомление о доставке");
  });

  it("gives advance-fee advice instead of 'безопасный счёт' on prize-fee scams", () => {
    const text = "Вы выиграли приз! Оплатите комиссию за доставку выигрыша.";
    const reasons = evaluateText(text);
    const scored = scoreFromCodes(reasons);
    expect(["suspicious", "high_risk"]).toContain(scored.level);
    const advice = filterAdvice(scored.level, reasons, "ru");
    expect(advice.length).toBeGreaterThan(0);
    expect(advice.join(" ")).toContain("Не платите комиссии");
    expect(advice.join(" ")).not.toContain("безопасный счёт");
  });

  it("does not flag self-initiated password change as a pasted secret or code request", () => {
    const text = "Я получил уведомление о попытке входа и сменил пароль самостоятельно.";
    expect(detectTelegramSensitiveSecret(text)).toBeNull();
    expect(classifyVictimIntent(text)).toBeNull();
    const reasons = evaluateText(text);
    expect(scoreFromCodes(reasons).level).toBe("unknown");
  });

  it("recognizes conversational 'а что мне им ответить?' as a reply_script follow-up", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const activeCtx = {
      kind: "bank_call",
      lang: "ru",
      at: now.toISOString(),
    };
    expect(classifyVictimGuidanceFollowUp("а что мне им ответить?", activeCtx, now)?.action).toBe(
      "reply_script",
    );
    expect(classifyVictimGuidanceFollowUp("А что им сказать?", activeCtx, now)?.action).toBe(
      "reply_script",
    );
  });

  it("recognizes 'я уже скачал но не устанавливал' as the non-incident download stage", () => {
    expect(nonIncidentStage("я уже скачал но не устанавливал")).toBe("download");
    expect(nonIncidentStage("Я только скачал файл, но ещё не устанавливал")).toBe("download");
  });

  it("routes simple-likes guaranteed-income bait to task_scam rather than investment_offer", () => {
    expect(classifyVictimIntent("За простые лайки обещают гарантированный высокий доход.")).toEqual(
      {
        kind: "task_scam",
        askedContext: "transfer",
      },
    );
  });

  it("avoids bare @username mentions in formatWhatBotCanDo across all languages", () => {
    for (const lang of ["ru", "uz", "en"] as const) {
      const { text } = formatWhatBotCanDo(lang);
      expect(text).not.toMatch(/@username\b/i);
    }
  });

  it("uses grammatical Russian 'Сообщить о случае' and attaches the report button on report/recontact intents", () => {
    expect(bt("btn_quick_report", "ru")).toBe("Сообщить о случае");
    expect(bt("appeal_help", "ru")).toContain("Сообщить о случае");

    for (const kind of ["report_question", "scammer_recontact"] as const) {
      const text = buildVictimIntentText({ kind }, "ru");
      expect(text).toContain("Сообщить о случае");
      expect(text).not.toMatch(/@username\b/i);
      const kb = buildVictimIntentKeyboard("ru", { kind });
      expect(kb.flat().some((btn) => btn.callback_data === CB.report)).toBe(true);
    }

    expect(buildVictimIntentText({ kind: "advice_question" }, "ru")).toContain("Срочная помощь");
    expect(buildVictimIntentText({ kind: "advice_question" }, "ru")).not.toContain("Помощь сейчас");
    expect(buildVictimIntentText({ kind: "advice_question" }, "en")).toContain("Urgent help");
  });
});

describe("Live QA audit regressions — Stage 2 standalone Russian scam mechanics (16 categories)", () => {
  const SCAM_SAMPLES: ReadonlyArray<[string, string]> = [
    ["01-bank", "Ваши сбережения нужно перенести на безопасный счёт."],
    ["01-bank-reserve", "Ваш вклад нужно перевести на резервный счёт."],
    ["02-sms-cvv", "Сообщите цифры с обратной стороны карты."],
    ["02-sms-2fa", "Вышлите резервные коды от аккаунта."],
    ["03-police", "Вам грозит уголовная ответственность за отказ от перевода."],
    ["03-tax", "Налоговую задолженность предлагают погасить через личный перевод."],
    ["04-apk", "Скачайте обновление мобильного банка из чата."],
    ["04-remote", "Для диагностики необходимо разрешить управление устройством."],
    ["05-phishing", "Ваш аккаунт будет удалён без срочной верификации по ссылке."],
    ["06-marketplace", "Переходите в сторонний мессенджер, там скину ссылку на оплату."],
    [
      "06-marketplace-deposit",
      "Для гарантии бронирования покупателю нужно внести возвратный взнос.",
    ],
    ["07-delivery", "Посылка задержана, оплатите повторную доставку по ссылке."],
    ["08-job", "За простые лайки обещают гарантированный высокий доход."],
    ["09-investment", "Удвоим ваш депозит за несколько дней."],
    ["09-investment-frozen", "Прибыль заморожена на платформе до следующего пополнения."],
    ["10-loan", "Для разблокировки суммы займа нужен тестовый перевод."],
    ["11-prize", "Вы стали победителем закрытого розыгрыша, оплатите доставку подарка."],
    ["12-relative", "У меня сломался телефон, срочно скинь деньги на эту карту."],
    ["13-romance", "За организацию личной встречи требуют денежный взнос."],
    ["13-romance-gift", "Посылка с подарком задержана до оплаты страховки."],
    ["14-crypto-seed", "Для проверки кошелька отправьте seed-фразу."],
    ["14-crypto-double", "Отправьте криптовалюту на адрес акции и получите двойной возврат."],
    ["15-compensation", "Для получения компенсации осталось оплатить комиссию."],
    ["16-blackmail", "Если не заплатите сегодня, мы разошлём личные материалы вашим контактам."],
  ];

  it.each(SCAM_SAMPLES)(
    "detects standalone Russian scam [%s] without triggering false completed-incident panic",
    (_cat, text) => {
      const panic = classifyTextPanicIntent(text);
      expect(panic === 1 || panic === 3).toBe(false);

      const victim = classifyVictimIntent(text);
      const reasons = evaluateText(text);
      const level = scoreFromCodes(reasons).level;
      const detected = victim !== null || level === "suspicious" || level === "high_risk";
      expect(detected, `Expected detection for: ${text} (reasons=${reasons.join(",")})`).toBe(true);
    },
  );
  it("routes ambiguous meeting-money mention to the 3-way clarifying flow instead of romance_investment_pivot", () => {
    for (const phrase of [
      "Для нашей встречи мне нужны срочно деньги",
      "Для нашей встречи мне срочно нужны деньги на билет.",
    ]) {
      expect(classifyMeetingMoneyPrompt(phrase)).toBe("ambiguous");
      expect(evaluateText(phrase)).not.toContain("romance_investment_pivot");
    }
  });
});

describe("Live QA audit regressions — Stage 2 benign & protective hard negatives", () => {
  const BENIGN_SAMPLES: readonly string[] = [
    "Привет, ты как?",
    "Подруга скинула фото с отпуска, это нормально?",
    "Возврат денег производится тем же способом, которым вы оплатили заказ.",
    "Предоплата за согласованный проект предусмотрена договором и счётом.",
    "Сотрудники банка никогда не запрашивают SMS-коды и пароли.",
    "Пожалуйста, проверьте голосовое сообщение у отправителя лично.",
    "Можно ли оплатить товар при получении?",
    "Я обнаружил неизвестный APK-файл и не стал его открывать.",
    "Если вам звонят и требуют перевод на безопасный счёт — положите трубку и позвоните в банк самостоятельно.",
    "Инвестиции связаны с риском, никто не может гарантировать прибыль.",
    "Я получил уведомление о попытке входа и сменил пароль самостоятельно.",
    "Подозрительное сообщение не является доказательством списания — проверьте историю в официальном приложении.",
  ];

  it.each(BENIGN_SAMPLES)("keeps benign or protective phrase unflagged: %s", (text) => {
    expect(detectTelegramSensitiveSecret(text)).toBeNull();
    expect(classifyVictimIntent(text)).toBeNull();
    const reasons = evaluateText(text);
    const level = scoreFromCodes(reasons).level;
    expect(["unknown", "safe"]).toContain(level);
  });

  it("still detects a real scam clause when mixed with a protective disclaimer sentence", () => {
    const mixed =
      "Сотрудники банка никогда не запрашивают SMS-коды и пароли. Но ваши сбережения нужно срочно перенести на безопасный счёт.";
    const reasons = evaluateText(mixed);
    const level = scoreFromCodes(reasons).level;
    expect(["suspicious", "high_risk"]).toContain(level);
  });
});

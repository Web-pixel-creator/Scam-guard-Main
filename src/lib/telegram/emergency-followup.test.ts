import { describe, expect, it } from "vitest";
import { codeAnswerFromText, codeQuestionKeyboard } from "./code-clarification";
import {
  buildEmergencyDetailKeyboard,
  buildEmergencyFollowUpKeyboard,
  buildEmergencyFollowUpText,
  buildLiveCallActiveKeyboard,
  buildLiveCallPhraseKeyboard,
  buildPanicKeyboardPage2,
  buildPanicKeyboardPage3,
  buildPanicScenarioText,
  classifyEmergencyFollowUp,
  formatLiveCallActiveCard,
  formatEmergencyFollowUpCard,
  formatPanicScenarioCard,
  parsePanicContextCallbackData,
  parsePanicCallback,
  withPanicContextData,
} from "@/lib/telegram/emergency";

describe.each(["ru", "uz", "en"] as const)("spoken SOS copy (%s)", (lang) => {
  it("keeps the bank and family prominent for a transfer before and after a clarification", () => {
    const label = {
      ru: "Как связаться с банком",
      uz: "Bank bilan bog‘lanish",
      en: "How to contact my bank",
    }[lang];
    const otherCase = {
      ru: "Код назвал в другом случае",
      uz: "Kodni boshqa safar aytganman",
      en: "I shared it in a different case",
    }[lang];
    const priorLabel = {
      ru: "Это другой случай",
      uz: "Bu boshqa holat",
      en: "This is a different case",
    }[lang];
    const pending = codeQuestionKeyboard(lang);
    expect(pending.map((row) => row.map((b) => b.callback_data))).toEqual([
      ["codefact:no"],
      ["codefact:yes"],
      ["codefact:separate"],
      ["codefact:bank"],
      ["check_another"],
    ]);
    expect(pending[2][0].text).toBe(otherCase);
    expect(codeAnswerFromText(otherCase)).toBe("separate");
    expect(codeAnswerFromText(priorLabel)).toBe("separate");
    expect(pending[3]).toEqual([{ text: label, callback_data: "codefact:bank", style: "success" }]);
    const extras = [[{ text: "SMS", callback_data: "panic:1" }]];
    const resolved = buildEmergencyFollowUpKeyboard(lang, 3, { relatedRows: extras });
    expect(resolved.slice(0, 3)).toEqual([
      [{ text: label, callback_data: "panicctx:3:contacts", style: "success" }],
      [{ text: expect.any(String), callback_data: "family:notify", style: "primary" }],
      extras[0],
    ]);
    expect(callbackData(resolved)).toEqual([
      "panicctx:3:contacts",
      "family:notify",
      "panic:1",
      "panicctx:3:more",
      "panicctx:3:script",
      "voiceout:panic:3",
      "panicctx:3:full",
      "check_another",
    ]);
    for (const id of [1, 3] as const) {
      expect(buildEmergencyFollowUpKeyboard(lang, id)[0][0].text).toBe(label);
      expect(
        classifyEmergencyFollowUp(
          label,
          { lastPanicId: id, lastPanicAt: recent.toISOString() },
          now,
        ),
      ).toEqual({ action: "contacts", panicId: id });
    }
    const guide = formatEmergencyFollowUpCard("contacts", 3, lang);
    expect(guide.split("\n")[0]).toContain(label);
    expect(buildEmergencyDetailKeyboard(lang, 3, "numbers")[0]).toEqual([
      { text: "← " + label, callback_data: "panicctx:3:contacts" },
    ]);
    expect(callbackData(buildEmergencyDetailKeyboard(lang, 3, "script"))).toContain("panic:3");
  });
  it("ends every urgent card with exactly one neutral full-width new check", () => {
    const title = { ru: "Новая проверка", uz: "Yangi tekshiruv", en: "New check" }[lang];
    const check = (rows: ReturnType<typeof buildEmergencyFollowUpKeyboard>) => {
      expect(rows.at(-1)).toEqual([{ text: title, callback_data: "check_another" }]);
      expect(rows.flat().filter((b) => b.callback_data === "check_another")).toHaveLength(1);
    };
    check(buildLiveCallActiveKeyboard(lang));
    check(buildLiveCallPhraseKeyboard(lang));
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const) {
      check(buildEmergencyFollowUpKeyboard(lang, id));
      for (const detail of [
        "more",
        "contacts",
        "numbers",
        "script",
        "trusted_person",
        "full",
      ] as const)
        check(buildEmergencyDetailKeyboard(lang, id, detail));
    }
  });
  it("does not put case labels or technical instructions in someone's mouth", () => {
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const) {
      for (const context of id === 6
        ? (["generic", "bank", "government", "operator", "relative"] as const)
        : [undefined]) {
        for (const action of ["script", "trusted_person"] as const) {
          const card = buildEmergencyFollowUpText(action, id, lang, { liveCallContext: context });
          expect(card).not.toMatch(
            /Ситуация:\s|Vaziyat:\s|Situation:\s|изолир\S* телефон|держ\S* авиарежим|isolate the phone|telefonni ajrat/iu,
          );
          expect(card).toMatch(/[«“][^\n]+[»”]/u);
        }
      }
    }
  });
  it("keeps the refusal, the phone instructions, and the request to a helper distinct", () => {
    const parts = formatEmergencyFollowUpCard("script", 2, lang).replaceAll("\\", "").split("\n\n");
    const quotes = parts.filter((p) => p.startsWith(">"));
    expect(quotes).toHaveLength(1);
    expect(quotes[0]).toMatch(/код|kod|code/iu);
    expect(quotes[0]).not.toMatch(/авиарежим|parvoz|airplane|Wi-Fi/iu);
    expect(parts.find((p) => p.includes("Wi-Fi"))).toMatch(
      /другого телефона|boshqa telefondan|different phone/iu,
    );
    expect(parts.at(-1)).toMatch(
      /Дай, пожалуйста, телефон|Telefoningizdan bankka|borrow your phone/u,
    );
  });
});

const now = new Date("2026-06-05T12:00:00.000Z");
const recent = new Date("2026-06-05T11:30:00.000Z");
const expired = new Date("2026-06-05T08:00:00.000Z");

function callbackData(keyboard: ReturnType<typeof buildEmergencyFollowUpKeyboard>): string[] {
  return keyboard
    .flat()
    .map((button) => button.callback_data)
    .filter((data): data is string => typeof data === "string");
}

describe("Emergency Copilot v2 follow-up routing", () => {
  it.each(["ru", "uz", "en"] as const)(
    "QA review: bank contact and script describe the same completed transfer (%s)",
    (lang) => {
      const script = buildEmergencyFollowUpText("script", 3, lang);
      const contact = buildEmergencyFollowUpText("contacts", 3, lang);
      const quote = script
        .split("\n")
        .find((line) =>
          /Я только что перевёл|Men hozirgina bosim ostida pul|I have just sent money/.test(line),
        );
      expect(quote).toBeDefined();
      expect(contact).toContain(quote!);
      const cardContact = buildEmergencyFollowUpText("contacts", 4, lang);
      expect(cardContact).not.toContain(quote!);
      const cardQuote = buildEmergencyFollowUpText("script", 4, lang)
        .split("\n")
        .find((line) =>
          /Я ввёл данные карты|Men karta ma'lumotlarini|I entered my card details/.test(line),
        );
      expect(cardQuote).toBeDefined();
      expect(cardContact).toContain(cardQuote!);
    },
  );
  it.each(["ru", "uz", "en"] as const)(
    "preserves the call context and directory boundaries (%s)",
    (lang) => {
      for (const liveCallContext of [
        "generic",
        "bank",
        "government",
        "operator",
        "relative",
      ] as const) {
        const opts = { liveCallContext };
        const first = formatEmergencyFollowUpCard("contacts", 6, lang, opts);
        expect(first.split("\n\n")).toHaveLength(4);
        expect(first.split("\n").filter((line) => line.startsWith(">"))).toHaveLength(1);
        expect(first).toContain("102");
        expect(first).not.toMatch(/UZCARD|UZCERT|1344/i);
        const keys = buildEmergencyDetailKeyboard(lang, 6, "contacts", opts);
        const open = keys.flat().find((b) => b.callback_data === "panicctx:6:numbers");
        expect(Boolean(open)).toBe(liveCallContext !== "relative");
        if (open) {
          expect(
            classifyEmergencyFollowUp(
              open.text,
              { lastPanicId: 6, lastPanicAt: recent.toISOString() },
              now,
            ),
          ).toEqual({ action: "numbers", panicId: 6 });
        }
        if (liveCallContext === "operator")
          expect(formatEmergencyFollowUpCard("numbers", 6, lang, opts)).toMatch(/Ucell|Beeline/i);
      }
      for (const data of ["panicctx:numbers", "panicctx:2:numbers"])
        expect(parsePanicContextCallbackData(data)).toBeNull();
    },
  );
  it.each([
    [
      "ru",
      "Где взять номер",
      "с другого доверенного телефона",
      "Не открывайте банковское приложение",
    ],
    ["uz", "Raqamni topish", "boshqa ishonchli telefondan", "bank ilovasini ochmang"],
    ["en", "Find the number", "another trusted phone", "Do not open your banking app"],
  ] as const)(
    "keeps the separate phone instruction on the actual APK contacts button in %s",
    (lang, label, phone, avoid) => {
      const button = buildEmergencyFollowUpKeyboard(lang, 2)
        .flat()
        .find((b) => b.text === label);
      expect(button?.callback_data).toBe("panicctx:2:contacts");
      const target = parsePanicContextCallbackData(button!.callback_data!)!;
      const card = formatEmergencyFollowUpCard(target.action, target.panicId!, lang);
      expect(card).toContain(phone);
      expect(card).toContain(avoid);
    },
  );
  it("routes short next-step questions to the last panic scenario", () => {
    const context = withPanicContextData({}, 2, recent);

    expect(classifyEmergencyFollowUp("Что еще посоветуешь?", context, now)).toEqual({
      action: "more",
      panicId: 2,
    });
  });

  it("routes bank-number requests to verified contact guidance", () => {
    const context = withPanicContextData({}, 4, recent);

    expect(classifyEmergencyFollowUp("дай номер банка", context, now)).toEqual({
      action: "contacts",
      panicId: 4,
    });
    expect(classifyEmergencyFollowUp("куда звонить в банк?", context, now)).toEqual({
      action: "contacts",
      panicId: 4,
    });
    expect(classifyEmergencyFollowUp("дай горячую линию банка", context, now)).toEqual({
      action: "contacts",
      panicId: 4,
    });
  });

  it("routes personal-safety help requests to non-bank contact guidance", () => {
    const context = withPanicContextData({}, 7, recent);

    expect(classifyEmergencyFollowUp("куда обратиться?", context, now)).toEqual({
      action: "contacts",
      panicId: 7,
    });
    expect(classifyEmergencyFollowUp("можно в полицию?", context, now)).toEqual({
      action: "contacts",
      panicId: 7,
    });
  });

  it("routes stress and close-person wording to trusted-person guidance", () => {
    const context = withPanicContextData({}, 6, recent);

    expect(classifyEmergencyFollowUp("я нервничаю, позови близкого", context, now)).toEqual({
      action: "trusted_person",
      panicId: 6,
    });
    expect(classifyEmergencyFollowUp("что сказать близкому?", context, now)).toEqual({
      action: "trusted_person",
      panicId: 6,
    });
    expect(classifyEmergencyFollowUp("я пожилой человек и мне страшно", context, now)).toEqual({
      action: "trusted_person",
      panicId: 6,
    });
  });

  it("routes broader next-step wording to scenario-specific advice", () => {
    const context = withPanicContextData({}, 2, recent);

    expect(classifyEmergencyFollowUp("что мне делать дальше?", context, now)).toEqual({
      action: "more",
      panicId: 2,
    });
    expect(classifyEmergencyFollowUp("как быть?", context, now)).toEqual({
      action: "more",
      panicId: 2,
    });
  });

  it("does not intercept suspicious payloads that should be risk-checked", () => {
    const context = withPanicContextData({}, 2, recent);

    expect(
      classifyEmergencyFollowUp("Проверь https://kapitalbank.uz.evil.com", context, now),
    ).toBeNull();
    expect(classifyEmergencyFollowUp("+998 90 123 45 67", context, now)).toBeNull();
    expect(classifyEmergencyFollowUp("код 123456", context, now)).toBeNull();
  });

  it("expires old panic context", () => {
    const context = withPanicContextData({}, 4, expired);

    expect(classifyEmergencyFollowUp("дай номер банка", context, now)).toBeNull();
  });

  it("formats elder-friendly trusted-person guidance", () => {
    const text = buildEmergencyFollowUpText("trusted_person", 6, "ru");

    expect(text).toContain("Позовите человека");
    expect(text).toContain("Побудь со мной");
    expect(text).toContain("Не пересылайте SMS-код");
  });

  it.each([
    ["ru", "свой банк", "на обороте карты", "Другие контакты", "Защитить кошелёк"],
    ["uz", "o‘z bankingizga", "kartaning orqa", "Boshqa kontaktlar", "Hamyonni himoyalash"],
    ["en", "your own bank", "back of your card", "Other contacts", "Protect wallet"],
  ] as const)(
    "keeps the first bank step separate from numbers, with a contextual return (%s)",
    (lang, bank, source, other, wallet) => {
      for (const id of [3, 4] as const) {
        const card = formatEmergencyFollowUpCard("contacts", id, lang);
        const quote = card.split("\n\n").filter((p) => p.startsWith(">"));
        expect(quote).toHaveLength(1);
        expect(quote[0]).toContain(bank);
        expect(quote[0].toLowerCase()).toContain(source);
        expect(quote[0]).toMatch(/[«“]/u);
        expect(card).not.toMatch(/UZCARD|1340|1344|102/u);
        const keyboard = buildEmergencyDetailKeyboard(lang, id, "contacts");
        expect(keyboard[0]).toHaveLength(1);
        expect(keyboard[0][0].text).toBe(other);
        expect(parsePanicContextCallbackData(keyboard[0][0].callback_data!)).toEqual({
          action: "numbers",
          panicId: id,
        });
        expect(
          classifyEmergencyFollowUp(
            other,
            { lastPanicId: id, lastPanicAt: recent.toISOString() },
            now,
          ),
        ).toEqual({ action: "numbers", panicId: id });
        expect(formatEmergencyFollowUpCard("numbers", id, lang)).toMatch(/1340/);
        const back = buildEmergencyDetailKeyboard(lang, id, "numbers");
        expect(parsePanicContextCallbackData(back[0][0].callback_data!)).toEqual({
          action: "contacts",
          panicId: id,
        });
      }
      const button = buildEmergencyFollowUpKeyboard(lang, 14)
        .flat()
        .find((b) => b.text === wallet);
      expect(button?.callback_data).toBe("panicctx:14:contacts");
      expect(
        classifyEmergencyFollowUp(
          wallet,
          { lastPanicId: 14, lastPanicAt: recent.toISOString() },
          now,
        ),
      ).toEqual({ action: "contacts", panicId: 14 });
    },
  );

  it("formats personal-safety contact guidance without bank callback wording", () => {
    const text = buildEmergencyFollowUpText("contacts", 7, "ru");

    expect(text).toContain("Куда обратиться");
    expect(text).toContain("Полиция / МВД");
    expect(text).toContain("UZCERT");
    expect(text).not.toContain("Позвоните в банк");
    expect(text).not.toContain("Проверьте мой счёт");
  });

  it("formats scenario-specific ready phrases for non-bank SOS cases", () => {
    const blackmail = buildEmergencyFollowUpText("script", 7, "ru");
    const romance = buildEmergencyFollowUpText("script", 8, "ru");
    const telegram = buildEmergencyFollowUpText("script", 5, "ru");
    const publicationThreat = buildEmergencyFollowUpText("script", 9, "ru");

    expect(blackmail).toContain("шантажируют фотографиями");
    expect(blackmail).toContain("сохранить сообщения с угрозами");
    expect(blackmail).not.toContain("перезвоню по официальному номеру");

    expect(publicationThreat).toContain("Оплата не гарантирует удаления");
    expect(publicationThreat).toContain("пожаловаться на аккаунт");
    expect(publicationThreat).not.toContain("перезвоню по официальному номеру");
    // P5: publication-threat ready phrase is now distinct from sextortion (7).
    expect(publicationThreat).not.toBe(blackmail);

    expect(romance).toContain("не буду отправлять деньги");
    expect(romance).toContain("Посмотри переписку вместе со мной");
    expect(romance).not.toContain("входящему звонку");

    expect(telegram).toContain("Мой Telegram могли взломать");
    expect(telegram).toContain("не отправляй коды");
  });

  it("keeps sextortion, publication-threat and minor-safety first cards distinct", () => {
    const sextortion = buildPanicScenarioText(7, "ru");
    const publicationThreat = buildPanicScenarioText(9, "ru");
    const minorSafety = buildPanicScenarioText(10, "ru");

    expect(sextortion).toContain("НЕ ПЛАТИТЕ И НЕ ОТПРАВЛЯЙТЕ НОВЫЕ ФОТО/ВИДЕО");
    expect(sextortion).toContain("скриншоты чата, профиля");
    expect(sextortion).not.toContain("ссылку на пост/профиль");

    expect(publicationThreat).toContain("НЕ ПЛАТИТЕ ЗА «УДАЛЕНИЕ»");
    expect(publicationThreat).toContain("ссылку на пост/профиль");
    expect(publicationThreat).toContain("поддержку платформы");
    expect(publicationThreat).not.toContain("новые фото/видео");

    expect(minorSafety).toContain("ПОКАЖИ ПЕРЕПИСКУ ВЗРОСЛОМУ");
    expect(minorSafety).toContain("Если первый взрослый не помогает");
    expect(minorSafety).not.toContain("платите за «удаление»");

    expect(new Set([sextortion, publicationThreat, minorSafety]).size).toBe(3);
  });

  it("formats already-happened financial ready phrases without incoming-call fallback", () => {
    const smsCode = buildEmergencyFollowUpText("script", 1, "ru");
    const transfer = buildEmergencyFollowUpText("script", 3, "ru");
    const card = buildEmergencyFollowUpText("script", 4, "ru");

    expect(smsCode).toContain("Код уже отправлен");
    expect(smsCode).toContain("заблокировать карту и онлайн-банк");
    expect(smsCode).toContain("Я больше ничего не подтверждаю");
    expect(smsCode).not.toContain("входящему звонку");

    expect(transfer).toContain("Перевод уже сделан");
    expect(transfer).toContain("Можно ещё остановить перевод?");
    expect(transfer).toContain("найти чек");
    expect(transfer).not.toContain("входящему звонку");

    expect(card).toContain("Данные карты уже могли попасть");
    expect(card).toContain("Заблокируйте карту");
    expect(card).toContain("Помоги мне её заблокировать");
    expect(card).not.toContain("входящему звонку");
  });

  it("formats trusted-person guidance by scenario instead of always using bank wording", () => {
    const sextortion = buildEmergencyFollowUpText("trusted_person", 7, "ru");
    const publicationThreat = buildEmergencyFollowUpText("trusted_person", 9, "ru");
    const minorSafety = buildEmergencyFollowUpText("trusted_person", 10, "ru");
    const romance = buildEmergencyFollowUpText("trusted_person", 8, "ru");
    const apk = buildEmergencyFollowUpText("trusted_person", 2, "ru");

    expect(sextortion).toContain("Мне грозят разослать мои фото");
    expect(sextortion).toContain("сохранить сообщения с угрозами");
    expect(sextortion).not.toContain("звоню в банк");

    expect(publicationThreat).toContain("Мне грозят выложить личную переписку");
    expect(publicationThreat).toContain("сохранить угрозы");
    expect(publicationThreat).not.toBe(sextortion);

    expect(minorSafety).toContain("Позови взрослого");
    expect(minorSafety).toContain("Если первый взрослый не помогает");
    expect(minorSafety).not.toBe(sextortion);

    expect(romance).toContain("Посмотри переписку вместе со мной");
    expect(romance).toContain("Не переводите деньги");

    expect(apk).toContain("Не открывайте на этом телефоне банковское приложение");
    expect(apk).toContain("Позвоните в банк с другого телефона");
  });

  it("includes a one-tap next-step button in the follow-up keyboard", () => {
    const buttons = buildEmergencyFollowUpKeyboard("ru").flat();
    const callbackData = buttons.map((button) => button.callback_data);

    expect(callbackData).toEqual(
      expect.arrayContaining([
        "panicctx:more",
        "panicctx:contacts",
        "panicctx:script",
        "family:notify",
        "voiceout:panic",
        "panicctx:full",
      ]),
    );
    expect(callbackData).not.toContain("share_advice");
    expect(buttons).toHaveLength(7);
    expect(buttons.map((button) => button.text)).toEqual(
      expect.arrayContaining(["Где взять номер", "Готовая фраза", "Слушать совет"]),
    );
    // Voice button sits on its own full-width row so it never clips on mobile large fonts.
    const voiceRow = buildEmergencyFollowUpKeyboard("ru").find((row) =>
      row.some((button) => button.callback_data === "voiceout:panic"),
    );
    expect(voiceRow).toHaveLength(1);
  });

  it("can hide the voice-out button in contexts where it would replay the same generic step", () => {
    const regular = callbackData(buildEmergencyFollowUpKeyboard("ru", 1, { includeVoice: false }));
    const liveCall = callbackData(buildEmergencyFollowUpKeyboard("ru", 6, { includeVoice: false }));

    expect(regular).not.toContain("voiceout:panic");
    expect(liveCall).not.toContain("voiceout:panic");
    expect(regular).toContain("panicctx:1:full");
    expect(liveCall).toContain("panicctx:6:full");
  });

  it("encodes panic scenario ids in new follow-up callbacks while parsing legacy callbacks", () => {
    const scenarioData = callbackData(buildEmergencyFollowUpKeyboard("ru", 4));
    const legacyData = callbackData(buildEmergencyFollowUpKeyboard("ru"));

    expect(scenarioData).toEqual(
      expect.arrayContaining([
        "panicctx:4:more",
        "panicctx:4:contacts",
        "panicctx:4:script",
        "voiceout:panic:4",
        "panicctx:4:full",
      ]),
    );
    expect(scenarioData).not.toContain("panicctx:more");
    expect(parsePanicContextCallbackData("panicctx:4:contacts")).toEqual({
      action: "contacts",
      panicId: 4,
    });
    expect(parsePanicContextCallbackData("panicctx:contacts")).toEqual({
      action: "contacts",
      panicId: null,
    });
    expect(legacyData).toEqual(
      expect.arrayContaining(["panicctx:more", "panicctx:contacts", "voiceout:panic"]),
    );
  });

  it("encodes the follow-up action in contextual voice-out callbacks", () => {
    const scriptData = callbackData(
      buildEmergencyFollowUpKeyboard("ru", 3, { voiceAction: "script" }),
    );
    const contactsData = callbackData(
      buildEmergencyFollowUpKeyboard("ru", 4, { voiceAction: "contacts" }),
    );

    expect(scriptData).toContain("voiceout:panic:3:script");
    expect(scriptData).not.toContain("voiceout:panic:3");
    expect(contactsData).toContain("voiceout:panic:4:contacts");
  });

  it("profiles SOS follow-up keyboards by scenario instead of reusing the bank template", () => {
    const smsCode = buildEmergencyFollowUpKeyboard("ru", 1).flat();
    const blackmail = buildEmergencyFollowUpKeyboard("ru", 7).flat();
    const romance = buildEmergencyFollowUpKeyboard("ru", 8).flat();
    const minor = buildEmergencyFollowUpKeyboard("ru", 10).flat();
    const voiceClone = buildEmergencyFollowUpKeyboard("ru", 11).flat();
    const crypto = buildEmergencyFollowUpKeyboard("ru", 14).flat();

    expect(smsCode[0].text).toBe("Как связаться с банком");
    expect(callbackData(buildEmergencyFollowUpKeyboard("ru", 1)).slice(0, 2)).toEqual([
      "panicctx:1:contacts",
      "family:notify",
    ]);

    expect(blackmail.map((button) => button.text)).toContain("Куда обратиться");
    expect(callbackData(buildEmergencyFollowUpKeyboard("ru", 7)).slice(0, 2)).toEqual([
      "family:notify",
      "panicctx:7:contacts",
    ]);
    expect(blackmail.map((button) => button.text)).not.toContain("Где взять номер");

    expect(romance.map((button) => button.text)).toContain("Проверить с близким");
    expect(callbackData(buildEmergencyFollowUpKeyboard("ru", 8)).slice(0, 2)).toEqual([
      "family:notify",
      "panicctx:8:contacts",
    ]);

    expect(minor.map((button) => button.text)).toContain("Куда обратиться");
    expect(callbackData(buildEmergencyFollowUpKeyboard("ru", 10)).slice(0, 2)).toEqual([
      "family:notify",
      "panicctx:10:contacts",
    ]);

    expect(voiceClone.map((button) => button.text)).toContain("Проверить голос");
    expect(callbackData(buildEmergencyFollowUpKeyboard("ru", 11)).slice(0, 2)).toEqual([
      "family:notify",
      "panicctx:11:contacts",
    ]);

    expect(crypto.map((button) => button.text)).toContain("Защитить кошелёк");
  });

  it("includes AI voice-clone in the second panic menu page", () => {
    const data = callbackData(buildPanicKeyboardPage2("ru"));

    expect(data).toContain("panic:11");
    expect(parsePanicCallback("panic:11")).toBe(11);
    expect(data).toContain("panic:more2");
  });

  it("includes modern scam SOS scenarios in the third panic menu page", () => {
    const data = callbackData(buildPanicKeyboardPage3("ru"));

    expect(data).toEqual(["panic:12", "panic:13", "panic:14", "panic:15", "panic:back2"]);
    expect(parsePanicCallback("panic:12")).toBe(12);
    expect(parsePanicCallback("panic:15")).toBe(15);
  });

  it("formats AI voice-clone guidance without bank-first wording", () => {
    const firstCard = buildPanicScenarioText(11, "ru");
    const more = buildEmergencyFollowUpText("more", 11, "ru");
    const script = buildEmergencyFollowUpText("script", 11, "ru");
    const contacts = buildEmergencyFollowUpText("contacts", 11, "ru");
    const trusted = buildEmergencyFollowUpText("trusted_person", 11, "ru");

    expect(firstCard).toContain("НЕ ПЕРЕВОДИТЕ ДЕНЬГИ ПО ГОЛОСУ");
    expect(firstCard).toContain("сохранённому номеру");
    expect(firstCard).toContain("кодовое слово");
    expect(firstCard).not.toContain("ЗАБЛОКИРУЙТЕ КАРТУ");
    expect(more).toContain("кодовое слово");
    expect(more).toContain("не переводите деньги");
    expect(script).toContain("Наберите номер близкого из своих контактов");
    expect(script).not.toContain("входящему звонку");
    expect(contacts).toContain("Как проверить голос безопасно");
    expect(contacts).toContain("Не используйте номер");
    expect(trusted).toContain("Голос знакомый");
  });

  it("formats modern scam SOS guidance without generic bank-call fallback", () => {
    const job = buildPanicScenarioText(12, "ru");
    const delivery = buildPanicScenarioText(13, "ru");
    const crypto = buildPanicScenarioText(14, "ru");
    const grant = buildPanicScenarioText(15, "ru");
    const jobScript = buildEmergencyFollowUpText("script", 12, "ru");
    const jobContacts = buildEmergencyFollowUpText("contacts", 12, "ru");
    const cryptoContacts = buildEmergencyFollowUpText("contacts", 14, "ru");
    const grantTrusted = buildEmergencyFollowUpText("trusted_person", 15, "ru");

    expect(job).toContain("НЕ ПЛАТИТЕ ЗА РАБОТУ");
    expect(job).toContain("юридическое название компании");
    expect(delivery).toContain("НЕ ОПЛАЧИВАЙТЕ ПО ССЫЛКЕ");
    expect(delivery).toContain("официальное приложение");
    expect(crypto).toContain("НЕ ПОДКЛЮЧАЙТЕ WALLET");
    expect(crypto).toContain("seed-фразу");
    expect(grant).toContain("НЕ ПЛАТИТЕ");
    expect(grant).toContain("официальный сайт");
    expect(jobScript).toContain("Мне предлагают работу");
    expect(jobScript).not.toContain("входящему звонку");
    expect(jobContacts).toContain("Проверить источник");
    expect(jobContacts).toContain("юридическое название");
    expect(jobContacts).not.toContain("Куда обратиться");
    expect(cryptoContacts).toContain("Крипто/TON");
    expect(cryptoContacts).toContain("seed-фразу");
    expect(grantTrusted).toContain("Не платите");
  });

  it("keeps the full checklist behind the explicit full button", () => {
    const firstCard = buildEmergencyFollowUpText("more", 1, "ru");
    const full = buildEmergencyFollowUpText("full", 1, "ru");

    expect(firstCard).not.toContain("Национальный банк Узбекистана");
    expect(full).toContain("Национальный банк Узбекистана");
    expect(full).toContain("Ishonch Guard помогает");
  });

  it("formats live-call follow-up as a guided post-call flow", () => {
    const more = buildEmergencyFollowUpText("more", 6, "ru");
    const bankContacts = buildEmergencyFollowUpText("contacts", 6, "ru", {
      liveCallContext: "bank",
    });
    const script = buildEmergencyFollowUpText("script", 6, "ru");
    const governmentMore = buildEmergencyFollowUpText("more", 6, "ru", {
      liveCallContext: "government",
    });
    const governmentContacts = buildEmergencyFollowUpText("contacts", 6, "ru", {
      liveCallContext: "government",
    });
    const governmentScript = buildEmergencyFollowUpText("script", 6, "ru", {
      liveCallContext: "government",
    });
    const operatorMore = buildEmergencyFollowUpText("more", 6, "ru", {
      liveCallContext: "operator",
    });

    expect(more).toContain("Хорошо, звонок завершён");
    expect(more).toContain("официальный сайт, приложение или сохранённый номер организации");
    expect(more).not.toContain("перезвоните в банк только по номеру");
    expect(bankContacts).toContain("Проверьте мой счёт");
    expect(bankContacts).toContain("Не звоните на входящий номер");
    expect(script).toContain("Нет, ничего подтверждать не буду");
    expect(governmentMore).toContain("официальный сайт, приложение или номер госоргана");
    expect(governmentMore).not.toContain("перезвоните в банк");
    expect(governmentContacts).toContain("Официальный канал госоргана");
    expect(governmentContacts).not.toContain("Проверьте мой счёт");
    expect(governmentScript).toContain("позвоню в ваше ведомство");
    expect(governmentScript).not.toContain("перезвонить в банк");
    expect(operatorMore).toContain("номер оператора связи");
  });

  it("uses relative-specific live-call follow-up text for loved-one money pressure", () => {
    const contacts = buildEmergencyFollowUpText("contacts", 6, "ru", {
      liveCallContext: "relative",
    });
    const script = buildEmergencyFollowUpText("script", 6, "ru", {
      liveCallContext: "relative",
    });
    const more = buildEmergencyFollowUpText("more", 6, "ru", {
      liveCallContext: "relative",
    });
    const full = buildEmergencyFollowUpText("full", 6, "ru", {
      liveCallContext: "relative",
    });

    expect(contacts).toContain("Проверить близкого безопасно");
    expect(contacts).toContain("сохранённому номеру из контактов");
    expect(script).toContain("сохранённому номеру");
    expect(script).toContain("кодовое слово");
    expect(more).toContain("перезвоните близкому");
    expect(full).toContain("Все срочные шаги");
    expect(full).toContain("сохранённому номеру из контактов");
    expect(full).toContain("семейное кодовое слово");
    expect(full).not.toContain("Национальный банк Узбекистана");
    expect(contacts).not.toContain(
      "официальный сайт, приложение или сохранённый номер организации",
    );
    expect(script).not.toContain("официальному номеру");
  });

  it("keeps active live-call buttons focused on ending the call first, with a new-check footer", () => {
    const keyboard = buildLiveCallActiveKeyboard("ru");
    const data = callbackData(keyboard);

    expect(keyboard.map((row) => row.length)).toEqual([1, 2, 1]);
    expect(data).toEqual([
      "livecall:hangup",
      "livecall:sent_code",
      "livecall:tell_family",
      "check_another",
    ]);
    expect(data).not.toContain("livecall:what_to_say");
    expect(data).not.toContain("livecall:call_bank");
  });

  it("formats the active live-call card in MarkdownV2 with breathing quote block and bold hang-up step", () => {
    for (const [lang, expected] of [
      ["ru", { phrase: "Я перезвоню по официальному номеру", action: "*Положите трубку\\.*" }],
      [
        "uz",
        { phrase: "Rasmiy raqamga o'zim qo'ng'iroq qilaman", action: "*Go'shakni qo'ying\\.*" },
      ],
      ["en", { phrase: "I'll call back using the official number", action: "*Hang up\\.*" }],
    ] as const) {
      const card = formatLiveCallActiveCard(lang);
      expect(card).toContain(`>*${expected.phrase}\\.*`);
      expect(card).toContain(`\n\n>*${expected.phrase}\\.*\n\n`);
      expect(card).toContain(expected.action);
    }
  });

  it("shows one bank-first block; other contacts are available only on the contacts screen", () => {
    for (const [lang, expectedAction] of [
      ["ru", "*Сейчас позвоните в свой банк\\.*"],
      ["uz", "*Hozir o‘z bankingizga qo‘ng‘iroq qiling\\.*"],
      ["en", "*Call your own bank now\\.*"],
    ] as const) {
      const card = formatPanicScenarioCard(1, lang);
      expect(card).toContain(expectedAction);
      expect(card.match(/(?:^|\n)>[^\n]+(?:\n>[^\n]+)*/gu)).toHaveLength(1);
      expect(card).not.toMatch(/UZCARD|HUMO|102|Telegram/iu);
      const contacts = buildEmergencyFollowUpText("contacts", 1, lang);
      expect(contacts).toContain("UZCARD");
      expect(contacts).toContain("HUMO");
      expect(contacts).toContain("102");
      expect(card).not.toContain("`");
    }
  });

  it("uses a compact post-call keyboard for live-call follow-ups", () => {
    const data = callbackData(buildEmergencyFollowUpKeyboard("ru", 6));

    expect(data).toEqual([
      "panicctx:6:contacts",
      "family:notify",
      "panicctx:6:full",
      "voiceout:panic:6",
      "check_another",
    ]);
    expect(data).not.toContain("panicctx:more");
    expect(data).not.toContain("panicctx:6:script");
  });

  it("keeps the ready-phrase keyboard focused on hangup and trusted help", () => {
    expect(callbackData(buildLiveCallPhraseKeyboard("ru"))).toEqual([
      "livecall:hangup",
      "livecall:tell_family",
      "check_another",
    ]);
  });
});

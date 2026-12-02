// Test: /start and /menu send a calm 4-row / 5-button main screen while moving
// the seven secondary sections + inline hint into «Ещё разделы» with «← Назад».
//
// _Requirements: 1.1_

import { describe, it, expect } from "vitest";
import { formatMoreMenu, formatWelcome, CB } from "@/lib/telegram/format";
import type { Lang } from "@/lib/i18n";

const LANGS: Lang[] = ["ru", "uz", "en"];

describe("/start main menu and «More sections» submenu", () => {
  it.each(LANGS)(
    "formatWelcome(%s) keeps 5 buttons in 4 calm rows with one blue and one red accent",
    (lang) => {
      const { text, keyboard } = formatWelcome(lang);

      expect(keyboard).toBeDefined();
      expect(keyboard).toHaveLength(4);
      expect(keyboard.map((row) => row.length)).toEqual([1, 1, 1, 2]);

      const flat = keyboard.flat();
      expect(flat.map((btn) => btn.callback_data)).toEqual([
        CB.checkAnother,
        CB.liveCall,
        CB.emergency,
        CB.moreMenu,
        CB.showLang,
      ]);

      // Exactly one primary (blue) and one danger (red); live call and bottom row stay neutral.
      expect(flat.map((btn) => btn.style)).toEqual([
        "primary",
        undefined,
        "danger",
        undefined,
        undefined,
      ]);

      // No decorative line, no noisy emojis, no ALL CAPS shouting on main-screen buttons.
      expect(text).not.toContain("━━━");
      for (const btn of flat) {
        expect(btn.text.trim().length).toBeGreaterThan(0);
        expect(btn.text).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
        expect(btn.text).not.toBe(btn.text.toUpperCase());
      }
    },
  );

  it("mentions screenshot, code, money, and installed app on the first screen (RU/UZ/EN)", () => {
    const ru = formatWelcome("ru");
    expect(ru.text).toContain("скриншот");
    expect(ru.text).toContain("код");
    expect(ru.text).toContain("деньги");
    expect(ru.text).toContain("приложение");
    expect(ru.text).toContain("Срочная помощь");
    expect(ru.keyboard[0][0].text).toBe("Проверить сообщение");
    expect(ru.keyboard[1][0].text).toBe("Мне сейчас звонят");
    expect(ru.keyboard[2][0].text).toBe("Срочная помощь");
    expect(ru.keyboard[3][0].text).toBe("Ещё разделы");
    expect(ru.keyboard[3][1].text).toBe("Язык / Til");

    const uz = formatWelcome("uz");
    expect(uz.text).toContain("skrinshot");
    expect(uz.text).toContain("Kod");
    expect(uz.text).toContain("pul");
    expect(uz.text).toContain("ilova");
    expect(uz.text).toContain("Shoshilinch yordam");
    expect(uz.keyboard[3][1].text).toBe("Til / Язык");

    const en = formatWelcome("en");
    expect(en.text).toContain("screenshot");
    expect(en.text).toContain("code");
    expect(en.text).toContain("money");
    expect(en.text).toContain("app");
    expect(en.keyboard[3][1].text).toBe("Language / Til");
  });

  it.each(LANGS)(
    "formatMoreMenu(%s) contains all 7 secondary sections, inline hint, and Back button",
    (lang) => {
      const { text, keyboard } = formatMoreMenu(lang);

      expect(text).toContain("@scamguard\\_bot");
      expect(text).not.toContain("━━━");
      expect(keyboard.map((row) => row.length)).toEqual([2, 2, 2, 1, 1]);

      const flat = keyboard.flat();
      expect(flat.map((btn) => btn.callback_data)).toEqual([
        CB.conversationStart,
        CB.report,
        CB.familyMenu,
        CB.trainer,
        CB.digest,
        CB.safety,
        CB.howItWorks,
        CB.mainMenu,
      ]);
      for (const btn of flat) {
        expect(btn.text.trim().length).toBeGreaterThan(0);
        expect(btn.style).toBeUndefined();
      }
      expect(flat[flat.length - 1].text.startsWith("← ")).toBe(true);
      const aboutBtn = flat.find((btn) => btn.callback_data === CB.howItWorks);
      expect(aboutBtn?.text).toBe(
        lang === "ru"
          ? "Что умеет бот"
          : lang === "uz"
            ? "Bot nimalar qila oladi"
            : "What the bot can do",
      );
    },
  );
});

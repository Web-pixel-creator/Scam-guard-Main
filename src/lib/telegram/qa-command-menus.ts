import type { Lang } from "@/lib/i18n";

// Published only by the allow-listed QA runner. /start remains a valid deep-link entry.
const labels = {
  menu: ["Главное меню", "Asosiy menyu", "Main menu"],
  family: ["Близкий рядом", "Yaqin kishi", "Trusted helper"],
  lang: ["Язык / Til", "Til / Язык", "Language / Til"],
  help: ["Справка", "Yordam", "Help"],
} as const;

export function qaCommandMenus() {
  return ([undefined, "ru", "uz", "en"] as const).map((lang: Lang | undefined) => ({
    ...(lang ? { language_code: lang } : {}),
    commands: Object.entries(labels).map(([command, [ru, uz, en]]) => ({
      command,
      description:
        lang === "en"
          ? en
          : lang === "uz"
            ? uz
            : lang === "ru"
              ? ru
              : command === "lang"
                ? ru
                : ru + " / " + uz,
    })),
  }));
}

import type { Lang } from "@/lib/i18n";
import type { ReportDraft } from "./session.server";
import type { InlineKeyboard } from "./api.server";
import { bt } from "./bot-i18n";
export type LinkAction = "transfer" | "code" | "login" | "file";
export function currentLinkChoice(state: ReportDraft) {
  const c = state.linkChoice,
    age = c ? Date.now() - Date.parse(c.at) : NaN;
  return c &&
    age >= 0 &&
    age < 20 * 60_000 &&
    state.lastCheck?.at === c.at &&
    !(Date.parse(state.lastPanicAt ?? "") >= Date.parse(c.at))
    ? c
    : null;
}
export function linkAdvice(action: LinkAction, lang: Lang) {
  const copy = {
    ru: {
      transfer:
        "Если вас просят заплатить, не переводите деньги по этой ссылке. Если деньги уже отправили, откройте «Уже перевёл деньги».",
      code: "Не называйте код и не вводите его на странице из сообщения. Если это был банковский код и вы его уже назвали, выберите кнопку ниже.",
      file: "Если вы не ждали файл, не открывайте его. Сначала спросите отправителя по знакомому номеру, что это. Если вам прислали приложение и вы его уже установили, нажмите кнопку ниже.",
      login:
        "Не вводите пароль на странице из сообщения. Если хотите проверить аккаунт, откройте знакомое приложение сами.",
      paid: "Уже перевёл деньги",
      shared: "Уже назвал код банка",
      installed: "Установил приложение",
    },
    uz: {
      transfer:
        "Havola orqali to‘lashni so‘rashsa, pul o‘tkazmang. Pulni yuborgan bo‘lsangiz, pastdagi tugmani bosing.",
      code: "Kodni aytmang va xabardagi sahifaga kiritmang. Bank kodini aytib qo‘ygan bo‘lsangiz, pastdagi tugmani bosing.",
      file: "Faylni kutmagan bo‘lsangiz, uni ochmang. Avval yuborgan odamga tanish raqami orqali bog‘lanib, bu qanday fayl ekanini so‘rang. Agar u ilova bo‘lsa va uni o‘rnatgan bo‘lsangiz, pastdagi tugmani bosing.",
      login:
        "Xabardagi sahifaga parolingizni kiritmang. Hisobni tekshirish uchun odatdagi ilovani o‘zingiz oching.",
      paid: "Pulni yubordim",
      shared: "Bank kodini aytdim",
      installed: "Ilovani o‘rnatdim",
    },
    en: {
      transfer:
        "If they’re asking you to pay, don’t send money through this link. If you already paid, choose “I already sent money”.",
      code: "Don’t share the code or enter it on the page they sent. If it was a bank code and you already shared it, use the button below.",
      file: "If you weren’t expecting a file, don’t open it. Ask the sender what it is using a number you already know. If it was an app and you installed it, use the button below.",
      login:
        "Don’t enter your password on the page they sent. To check your account, open your usual app yourself.",
      paid: "I already sent money",
      shared: "I shared a bank code",
      installed: "I installed an app",
    },
  }[lang];
  const keyboard: InlineKeyboard =
    action === "login"
      ? [[{ text: bt("btn_emergency", lang), callback_data: "emergency", style: "danger" }]]
      : [
          [
            {
              text:
                action === "transfer"
                  ? copy.paid
                  : action === "code"
                    ? copy.shared
                    : copy.installed,
              callback_data:
                action === "transfer" ? "panic:3" : action === "code" ? "panic:1" : "panic:2",
              style: "danger",
            },
          ],
        ];
  return { text: copy[action], keyboard };
}

import type { Lang } from "@/lib/i18n";

// Both Guardian and the SOS directory must keep banking off the suspect device.
const APK_CALL = {
  ru: {
    title: "Где взять номер банка",
    step: "Позвоните в банк с другого доверенного телефона.",
    detail:
      "Номер возьмите с оборота карты или найдите на официальном сайте банка с другого устройства. Не открывайте банковское приложение на телефоне с подозрительным APK. Не используйте номер из сообщения или входящего звонка.",
  },
  uz: {
    title: "Bank raqamini qayerdan olish mumkin?",
    step: "Bankka boshqa ishonchli telefondan qo‘ng‘iroq qiling.",
    detail:
      "Raqamni kartaning orqa tomonidan oling yoki boshqa qurilmada bankning rasmiy saytidan toping. Shubhali APK o‘rnatilgan telefonda bank ilovasini ochmang. Xabardagi yoki sizga qo‘ng‘iroq qilgan raqamdan foydalanmang.",
  },
  en: {
    title: "Where to find your bank’s number",
    step: "Call your bank from another trusted phone.",
    detail:
      "Use the number on the back of your card or look it up on the bank’s official website on the other device. Do not open your banking app on the phone with the suspicious APK. Don’t use a number from a message or the incoming call.",
  },
} as const;

export function apkBankCallGuide(lang: Lang) {
  return APK_CALL[lang];
}

import { createFileRoute } from "@tanstack/react-router";
import {
  DeviceMobile,
  Key,
  Megaphone,
  Money,
  PhoneCall,
  WarningCircle,
} from "@phosphor-icons/react";
import { UrgentPlans } from "@/components/home/blocks";
import { Callout, PageHero, Pill, RowHead } from "@/components/viper/kit";
import { useLang } from "@/lib/lang-context";
import { apkBankCallGuide } from "@/lib/telegram/apk-bank-call";

export const Route = createFileRoute("/emergency")({
  component: EmergencyPage,
});

const GUIDES = {
  ru: [
    {
      icon: Key,
      title: "Назвали код из банковского SMS",
      steps: [
        "Срочно позвоните в банк по номеру с обратной стороны карты.",
        "Скажите: «Я назвал код из SMS постороннему. Помогите защитить карту и проверить операции».",
        "Сохраните скриншоты переписки и номер.",
        "Сообщите о случае в Ishonch Guard.",
      ],
    },
    {
      icon: DeviceMobile,
      title: "Установили APK / приложение",
      steps: [
        "Включите авиарежим и убедитесь, что Wi-Fi выключен.",
        apkBankCallGuide("ru").step,
        apkBankCallGuide("ru").detail,
      ],
    },
    {
      icon: Money,
      title: "Перевели деньги",
      steps: [
        "Сразу позвоните в свой банк и попросите попытаться отозвать перевод.",
        "Зафиксируйте всё: чек, скриншоты, номер телефона, Telegram, ссылки.",
        "Подайте заявление в правоохранительные органы — чем раньше, тем выше шанс возврата.",
        "Не продолжайте общение с мошенником, не отправляйте «комиссии за возврат».",
      ],
    },
  ],
  uz: [
    {
      icon: Key,
      title: "Bankdan kelgan SMS-kodni aytdingiz",
      steps: [
        "Karta orqa tomonidagi raqam bo‘yicha bankka darhol qo‘ng‘iroq qiling.",
        "«SMS-kodni boshqa odamga aytdim. Kartamni himoya qilish va operatsiyalarni tekshirishga yordam bering», deb ayting.",
        "Yozishmalar skrinshotini va raqamni saqlang.",
        "Ishonch Guard’ga xabar bering.",
      ],
    },
    {
      icon: DeviceMobile,
      title: "APK / ilova o‘rnatdingiz",
      steps: [
        "Parvoz rejimini yoqing. Wi-Fi ham o‘chiq ekanini tekshiring.",
        apkBankCallGuide("uz").step,
        apkBankCallGuide("uz").detail,
      ],
    },
    {
      icon: Money,
      title: "Pul o‘tkazib yubordingiz",
      steps: [
        "Darhol bankka qo‘ng‘iroq qilib, o‘tkazmani qaytarishga urinib ko‘ring.",
        "Hamma narsani saqlang: chek, skrinshot, raqam, Telegram, havolalar.",
        "Huquq idoralariga ariza yozing — qancha tez bo‘lsa, shuncha yaxshi.",
        "Firibgar bilan suhbatni davom ettirmang, «komissiya» yubormang.",
      ],
    },
  ],
  en: [
    {
      icon: Key,
      title: "I shared a code from my bank",
      steps: [
        "Call the bank now using the number on the back of your card.",
        "Say: “I gave someone a code from my bank. Please help me secure my card and check my transactions.”",
        "Save screenshots of the chat and the phone number.",
        "Report the case to Ishonch Guard.",
      ],
    },
    {
      icon: DeviceMobile,
      title: "I installed an APK / app",
      steps: [
        "Turn on airplane mode and make sure Wi-Fi is off.",
        apkBankCallGuide("en").step,
        apkBankCallGuide("en").detail,
      ],
    },
    {
      icon: Money,
      title: "I transferred money",
      steps: [
        "Call your bank immediately and ask them to try to recall the transfer.",
        "Save everything: receipt, screenshots, phone, Telegram, links.",
        "File a police report — the sooner, the better the chance of recovery.",
        "Do not keep chatting with the scammer; do not pay any \u201Crecovery fee\u201D.",
      ],
    },
  ],
} as const;

const PAGE = {
  ru: {
    eyebrow: "Срочно · каждая минута важна",
    title: ["Уже отправили код или деньги?", "Действуйте по порядку."],
    lead: "Уже назвали банковский код или перевели деньги? **Позвоните в свой банк**. Если установили приложение по чужой просьбе, звоните с другого телефона.",
    asideTitle: "Перезванивайте только сами",
    asideText:
      "Номер своего банка возьмите с оборота карты. Не набирайте номер из SMS или входящего звонка.",
    callLabel: "Другие службы",
    callNote: "Проверенные номера из справочника",
    guidesLabel: "Что делать — по ситуации",
    guidesNote: "Делайте шаги по порядку",
    situation: "Ситуация",
    ctaTitle: "Поделитесь случаем — предупредите других",
    ctaText: "Жалоба анонимная и проходит модерацию. Чужие личные данные не публикуются.",
    cta: "Сообщить о случае",
  },
  uz: {
    eyebrow: "Shoshilinch · har bir daqiqa muhim",
    title: ["Kod yoki pulni yuborib qo‘ydingizmi?", "Tartib bilan harakat qiling."],
    lead: "Bank kodini aytdingizmi yoki pul o‘tkazdingizmi? **O‘z bankingizga qo‘ng‘iroq qiling**. Birovning iltimosi bilan ilova o‘rnatgan bo‘lsangiz, boshqa telefondan qo‘ng‘iroq qiling.",
    asideTitle: "Faqat o‘zingiz qayta qo‘ng‘iroq qiling",
    asideText:
      "Bank raqamini kartangizning orqa tomonidan oling. SMS yoki kiruvchi qo‘ng‘iroqdagi raqamni termang.",
    callLabel: "Boshqa xizmatlar",
    callNote: "Ma’lumotnomadagi tasdiqlangan raqamlar",
    guidesLabel: "Nima qilish kerak — holatga qarab",
    guidesNote: "Qadamlarni tartib bilan bajaring",
    situation: "Holat",
    ctaTitle: "Holatni baham ko‘ring — boshqalarni ogohlantiring",
    ctaText:
      "Shikoyat anonim va moderatsiyadan o‘tadi. Boshqalarning shaxsiy ma’lumotlari e’lon qilinmaydi.",
    cta: "Holat haqida xabar berish",
  },
  en: {
    eyebrow: "Urgent · every minute counts",
    title: ["Already sent a code or money?", "Act in this order."],
    lead: "Shared a bank code or sent money? **Call your own bank**. If someone had you install an app, call from a different phone.",
    asideTitle: "Only call back yourself",
    asideText:
      "Use the number on the back of your card, not the number from the message or incoming call.",
    callLabel: "Other services",
    callNote: "Verified numbers from the directory",
    guidesLabel: "What to do — by situation",
    guidesNote: "Follow the steps in order",
    situation: "Situation",
    ctaTitle: "Share the case — warn others",
    ctaText:
      "Reports are anonymous and moderated. Other people’s personal data is never published.",
    cta: "Report an incident",
  },
} as const;

function EmergencyPage() {
  const { lang } = useLang();
  const guides = GUIDES[lang];
  const page = PAGE[lang];

  return (
    <div className="vp-home vp-page">
      <div className="vp-shell">
        <PageHero
          alert
          icon={<WarningCircle weight="bold" />}
          eyebrow={page.eyebrow}
          title={page.title}
          lead={page.lead}
          aside={
            <Callout tone="alert" icon={<PhoneCall weight="bold" />} title={page.asideTitle}>
              <p>{page.asideText}</p>
            </Callout>
          }
        />

        <section className="vp-page-section" aria-labelledby="emergency-call">
          <RowHead id="emergency-call" label={page.callLabel} note={page.callNote} />
          <UrgentPlans />
        </section>

        <section className="vp-page-section" aria-labelledby="emergency-guides">
          <RowHead id="emergency-guides" label={page.guidesLabel} note={page.guidesNote} />
          <div className="vp-guides">
            {guides.map((guide, index) => (
              <article className="vp-guide" key={guide.title}>
                <div className="vp-card-top">
                  <span className="vp-card-icon" aria-hidden="true">
                    <guide.icon weight="bold" />
                  </span>
                  <span>
                    {page.situation} {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <h3>{guide.title}</h3>
                <ol className="vp-numbered">
                  {guide.steps.map((step, stepIndex) => (
                    <li key={step}>
                      <span aria-hidden="true">{stepIndex + 1}</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </article>
            ))}
          </div>
        </section>

        <section className="vp-cta-band">
          <span className="vp-cta-band-icon" aria-hidden="true">
            <Megaphone weight="fill" />
          </span>
          <div>
            <h2>{page.ctaTitle}</h2>
            <p>{page.ctaText}</p>
          </div>
          <Pill to="/report" tone="white">
            {page.cta}
          </Pill>
        </section>
      </div>
    </div>
  );
}

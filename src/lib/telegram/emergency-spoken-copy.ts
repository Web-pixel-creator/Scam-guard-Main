import type { Lang } from "@/lib/i18n";
import type { LiveCallContext, PanicScenarioId } from "./emergency";

type Copy = Record<Lang, string>;
// Words a person can actually say. Menu labels belong on buttons, not in quotations.
const helperRequests = {
  1: {
    ru: "У них теперь код из моего сообщения. Помоги позвонить в банк, чтобы заблокировать карту и онлайн-банк.",
    uz: "SMSdagi kodni aytib qo‘ydim. Bankka qo‘ng‘iroq qilib, kartamni bloklatishga yordam bering.",
    en: "I gave someone the code from my text. Can you help me call my bank and block my card?",
  },
  2: {
    ru: "Дай, пожалуйста, телефон на минуту. Мне нужно позвонить в банк.",
    uz: "Telefoningizdan bankka qo‘ng‘iroq qilsam maylimi?",
    en: "Could I borrow your phone for a minute? I need to call my bank.",
  },
  3: {
    ru: "Кажется, деньги ушли мошенникам. Помоги мне найти чек и позвонить в банк.",
    uz: "Pulim firibgarlarga ketganga o‘xshaydi. Chekni topib, bankka qo‘ng‘iroq qilishimga yordam bering.",
    en: "I think I sent money to a scammer. Can you help me find the receipt and call my bank?",
  },
  4: {
    ru: "Кажется, у кого-то есть данные моей карты. Помоги мне её заблокировать.",
    uz: "Kartamning ma’lumotlari boshqa odamga tushgan bo‘lishi mumkin. Uni bloklatishga yordam bering.",
    en: "I think someone has my card details. Can you help me block the card?",
  },
  5: {
    ru: "Если с моего Telegram попросят денег, не переводи. Позвони мне.",
    uz: "Telegramimdan pul so‘rab yozishsa, yubormang. Menga qo‘ng‘iroq qiling.",
    en: "If you get a Telegram message from me asking for money, don’t send any. Call me.",
  },
  7: {
    ru: "Мне грозят разослать мои фото. Побудь со мной, пожалуйста. Помоги сохранить сообщения с угрозами.",
    uz: "Suratlarimni tarqatamiz deb qo‘rqitishyapti. Iltimos, yonimda bo‘ling. Shu xabarlarni saqlashga yordam bering.",
    en: "Someone’s threatening to share my photos. Could you stay with me and help me save the messages?",
  },
  8: {
    ru: "Человек, с которым я переписываюсь, просит денег. Посмотри переписку вместе со мной?",
    uz: "Men yozishib yurgan odam pul so‘rayapti. Shu xabarlarni men bilan birga ko‘rib chiqasizmi?",
    en: "Someone I’ve been talking to online is asking for money. Can we look at the messages together?",
  },
  9: {
    ru: "Мне грозят выложить личную переписку. Помоги сохранить угрозы и пожаловаться на аккаунт.",
    uz: "Shaxsiy yozishmalarimni tarqatamiz deb qo‘rqitishyapti. Xabarlarni saqlashga va shu akkaunt ustidan shikoyat qilishga yordam bering.",
    en: "Someone’s threatening to post my private messages. Can you help me save the threats and report the account?",
  },
  10: {
    ru: "Помоги, пожалуйста. Мне в интернете угрожают. Можно я покажу тебе сообщения?",
    uz: "Qo‘rqyapman. Internetda meni qo‘rqitishyapti. Sizga yozishmani ko‘rsatsam maylimi?",
    en: "I’m scared. Someone online is threatening me. Can I show you the messages?",
  },
  11: {
    ru: "Голос знакомый, но меня торопят с деньгами. Помоги найти номер в моих контактах. Я хочу позвонить и спросить, всё ли в порядке.",
    uz: "Ovoz tanish, lekin tezroq pul yuborishimni so‘rashyapti. Kontaktlarimdagi raqamni topishga yordam bering. O‘zim qo‘ng‘iroq qilib so‘ramoqchiman.",
    en: "The voice sounded familiar, but they wanted money right away. Help me find the number in my contacts so I can call and see if they’re OK.",
  },
  12: {
    ru: "Мне предлагают работу, но сначала просят заплатить. Посмотри со мной, что они написали?",
    uz: "Ish taklif qilishdi, lekin avval pul so‘rashyapti. Xabarni birga ko‘rib chiqamizmi?",
    en: "I got a job offer, but they want money up front. Can we look at the offer together?",
  },
  13: {
    ru: "Мне прислали ссылку на оплату доставки. Помоги найти заказ в приложении магазина.",
    uz: "Yetkazib berish uchun to‘lov havolasini yuborishdi. Buyurtmani do‘kon ilovasidan topishga yordam bering.",
    en: "I got a link asking me to pay for delivery. Can you help me find the order in the shop’s app?",
  },
  14: {
    ru: "Меня просят подключить кошелёк к сайту. Посмотри со мной на сообщение? Ссылку не открывай.",
    uz: "Hamyonimni saytga ulashimni so‘rashyapti. Xabarni birga ko‘ramizmi? Havolani ochmang.",
    en: "Someone wants me to connect my wallet to a website. Can we look at the message together without opening the link?",
  },
  15: {
    ru: "Мне обещают выплату, но сначала просят денег. Помоги узнать, есть ли такая выплата на самом деле.",
    uz: "Menga nafaqa va’da qilishdi, lekin avval pul so‘rashyapti. Bunday to‘lov haqiqatan bormi, bilishga yordam bering.",
    en: "They say I’m eligible for a payment, but they want a fee first. Can you help me find out if the payment is real?",
  },
  generic: {
    ru: "Мне только что звонили. Побудь со мной, пожалуйста. Помоги найти номер тех, от чьего имени звонили.",
    uz: "Hozirgina menga qo‘ng‘iroq qilishdi. Iltimos, yonimda bo‘ling. Ular aytgan tashkilotning raqamini topishga yordam bering.",
    en: "I just had a strange call. Could you stay with me and help me look up the number of the place they said they were calling from?",
  },
  bank: {
    ru: "Мне позвонили якобы из банка. Помоги найти номер на карте, я хочу сам туда позвонить.",
    uz: "Bankdanmiz deb qo‘ng‘iroq qilishdi. Kartadagi raqamni topishga yordam bering, o‘zim qo‘ng‘iroq qilmoqchiman.",
    en: "Someone called saying they were from my bank. Help me find the number on my card so I can call the bank myself.",
  },
  government: {
    ru: "Мне позвонили из какого-то ведомства. Помоги найти телефон на его сайте, я спрошу, правда ли они звонили.",
    uz: "Davlat idorasidanmiz deb qo‘ng‘iroq qilishdi. Idoraning saytida telefon raqamini topishga yordam bering. O‘zim qo‘ng‘iroq qilib so‘rayman.",
    en: "Someone said they were calling from a government office. Can you help me find its number so I can ask if they really called?",
  },
  operator: {
    ru: "Мне позвонили якобы от оператора. Помоги найти номер поддержки, я хочу их спросить.",
    uz: "Mobil operatordanmiz deb qo‘ng‘iroq qilishdi. Yordam xizmatining raqamini topishga yordam bering. O‘zim so‘rayman.",
    en: "Someone said they were from my phone company. Can you help me find its support number so I can ask?",
  },
  relative: {
    ru: "Мне звонили от имени близкого и просили денег. Помоги дозвониться ему по тому номеру, который у нас уже есть.",
    uz: "Yaqinimizning nomidan qo‘ng‘iroq qilib pul so‘rashdi. O‘zimizda bor raqamga qo‘ng‘iroq qilishga yordam bering.",
    en: "Someone called asking for money and sounded like family. Help me reach them on the number we already have.",
  },
} satisfies Record<Exclude<PanicScenarioId, 6> | LiveCallContext, Copy>;

export function helperRequest(
  id: PanicScenarioId,
  lang: Lang,
  call: LiveCallContext = "generic",
): string {
  const words = helperRequests[id === 6 ? call : id][lang];
  return lang === "en" ? `“${words}”` : `«${words}»`;
}

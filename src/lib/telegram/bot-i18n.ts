// Bot-specific trilingual strings for the Telegram bot (Ishonch Guard).
//
// Form mirrors `t_dict` in `src/lib/i18n.ts`: every entry MUST provide all three
// languages (ru / uz / en) — required by CODING_RULES (i18n). Uzbek is Latin script.
// Tone: calm and plain (audience includes elderly users).
//
// Risk-level labels (risk_*), the privacy promise and other generic app strings
// already live in `src/lib/i18n.ts` (`t()` / `t_dict`) and are NOT duplicated here.
// Reason labels (REASON_LABELS) and advice (ADVICE) live in `src/lib/risk/rules.ts`.
// This module only holds strings that are specific to the bot channel.
//
// Strings are plain text (no MarkdownV2 markup). The response formatter
// (`format.ts`, task 6.2) is responsible for MarkdownV2 escaping.

import type { Lang } from "@/lib/i18n";

type BotDict = Record<string, { ru: string; uz: string; en: string }>;

export const bot_dict: BotDict = {
  // ── /start: greeting + capabilities (R1.1, R1.5) ──────────────────────────
  welcome: {
    ru: "Ishonch Guard · Проверка на обман\n\nПришлите сюда подозрительное сообщение, ссылку, номер или скриншот. Кнопку нажимать не нужно.\n\nНе присылайте SMS-коды, пароли и полный номер карты.\n\nЗвонок ещё идёт? → «Мне сейчас звонят».\nУже назвали код, перевели деньги или установили приложение по чужой просьбе? → «Срочная помощь».",
    uz: "Ishonch Guard · Aldovni tekshirish\n\nShubhali xabar, havola, raqam yoki skrinshotni shu yerga yuboring. Tugma bosish shart emas.\n\nSMS-kod, parol yoki to‘liq karta raqamini yubormang.\n\nHali telefonda gaplashyapsizmi? → «Hozir qo‘ng‘iroq qilishyapti».\nKodni aytib qo‘ydingizmi, pul o‘tkazdingizmi yoki birovning iltimosi bilan ilova o‘rnatdingizmi? → «Shoshilinch yordam».",
    en: "Ishonch Guard · Scam check\n\nSend the suspicious message, link, number or screenshot here. No need to tap a button.\n\nDon’t send SMS codes, passwords or your full card number.\n\nStill on the call? → “Someone is calling me now”.\nAlready shared a code, sent money or installed an app at someone’s request? → “Urgent help”.",
  },

  // ── «Ещё разделы» submenu (secondary sections + inline hint) ──────────────
  more_menu: {
    ru: "Все разделы\n\nЗдесь можно разобрать переписку, сообщить о случае или подключить близкого. Выберите, что вам нужно.\n\nДля проверки в другом чате наберите @{bot} и добавьте номер или ссылку.",
    uz: "Barcha bo‘limlar\n\nBu yerda yozishmani tekshirish, hodisa haqida xabar berish yoki yaqin kishini ulash mumkin. Kerakli bo‘limni tanlang.\n\nBoshqa chatda tekshirish uchun @{bot} deb yozib, raqam yoki havolani kiriting.",
    en: "All sections\n\nCheck a conversation, report an incident, or connect someone you trust. Choose a section below.\n\nTo check something in another chat, type @{bot} followed by the number or link.",
  },

  // Prompt shown when asking the user to pick/switch a language (R2.1) ────────
  choose_language: {
    ru: "Язык / Til / Language\n\nВыберите удобный язык:",
    uz: "Til / Язык / Language\n\nQulay tilni tanlang:",
    en: "Language / Til / Язык\n\nChoose your preferred language:",
  },

  // Confirmation after a language was changed (R2.2) ─────────────────────────
  language_changed: {
    ru: "Готово, отвечаю на русском. В любой момент можно сменить язык командой /lang.",
    uz: "Tayyor, o‘zbek tilida javob beraman. Istalgan vaqtda /lang buyrug‘i bilan tilni o‘zgartirishingiz mumkin.",
    en: "Done, I’ll reply in English. You can change the language any time with /lang.",
  },

  // What the user can send (shown after language choice) (R1.3) ──────────────
  input_instruction: {
    ru: "Что можно прислать на проверку:\n• номер телефона;\n• Telegram-username или ссылку;\n• ссылку на сайт или на APK-файл;\n• текст подозрительного сообщения;\n• скриншот переписки;\n• карточку контакта;\n• описание ситуации словами.\n\nДля нескольких сообщений переписки используйте /conversation.\n\nПросто отправьте это сообщением — я отвечу оценкой риска. Команды: /help.",
    uz: "Tekshirish uchun nima yuborish mumkin:\n• telefon raqami;\n• Telegram-username yoki havola;\n• sayt yoki APK-fayl havolasi;\n• shubhali xabar matni;\n• yozishma skrinshoti;\n• kontakt kartasi;\n• vaziyatni o‘z so‘zlaringiz bilan tavsiflash.\n\nBir nechta yozishma xabari uchun /conversation dan foydalaning.\n\nShunchaki xabar qilib yuboring — men xavf bahosini qaytaraman. Buyruqlar: /help.",
    en: "What you can send for a check:\n• a phone number;\n• a Telegram username or link;\n• a website or APK file link;\n• the text of a suspicious message;\n• a screenshot of a chat;\n• a contact card;\n• a description of the situation in your own words.\n\nFor several chat messages, use /conversation.\n\nJust send it as a message — I’ll reply with a risk assessment. Commands: /help.",
  },

  // ── /check (R4.1) ─────────────────────────────────────────────────────────
  check_prompt: {
    ru: "Проверить сообщение\n\nЧто вам прислали? Отправьте сообщение, ссылку, номер телефона, имя в Telegram (с @) или скриншот. Я посмотрю, нет ли признаков обмана.\n\nСначала уберите SMS-коды, пароли и полный номер карты.",
    uz: "Xabarni tekshirish\n\nSizga nima yuborishdi? Xabarni, havolani, telefon raqamini, Telegramdagi ismni (@ bilan) yoki skrinshotni yuboring. Aldov alomatlari bormi, ko‘rib chiqaman.\n\nAvval SMS-kodlar, parollar va kartaning to‘liq raqamini olib tashlang.",
    en: "Check a message\n\nWhat did you receive? Send the message, link, phone number, Telegram username (with @), or a screenshot. I’ll look for signs of a scam.\n\nRemove SMS codes, passwords and full card numbers first.",
  },
  analyzing: {
    ru: "Анализирую…",
    uz: "Tahlil qilinmoqda…",
    en: "Analyzing…",
  },
  conversation_prompt: {
    ru: "Разбор переписки\n\nПришлите 2–{max} сообщений из одной переписки, по одному. Уберите коды, пароли и номера карт — я сохраняю только признаки риска, а не сам текст.\n\nПосле второго сообщения появится кнопка «Анализировать».",
    uz: "Yozishma tahlili\n\nBitta yozishmadan 2–{max} ta xabarni bittadan yuboring. Kodlar, parollar va karta raqamlarini olib tashlang — men matnni emas, faqat xavf belgilarini saqlayman.\n\nIkkinchi xabardan keyin «Tahlil qilish» tugmasi chiqadi.",
    en: "Check a chat\n\nSend 2–{max} messages from one conversation, one at a time. Remove codes, passwords, and card numbers — I keep only risk signals, not the original text.\n\nAfter the second message, “Analyze” will appear.",
  },
  conversation_added: {
    ru: "Добавил сообщение {count}/{max}. Пришлите следующее или нажмите «Анализировать».",
    uz: "{count}/{max} xabar qo'shildi. Keyingisini yuboring yoki «Tahlil qilish»ni bosing.",
    en: "Added message {count}/{max}. Send the next one or tap “Analyze”.",
  },
  conversation_first_added: {
    ru: "Первое сообщение принято (1/{max}). Пришлите второе из той же переписки — без паролей и кодов.",
    uz: "Birinchi xabar qabul qilindi (1/{max}). Shu yozishmadan ikkinchi xabarni yuboring. Parol va kodlarni yubormang.",
    en: "First message received (1/{max}). Send a second message from the same conversation, without passwords or codes.",
  },
  conversation_ready: {
    ru: "Собраны все {max} сообщений. Нажмите «Анализировать», чтобы получить результат.",
    uz: "{max} ta xabar yig‘ildi. Natijani ko‘rish uchun «Tahlil qilish»ni bosing.",
    en: "All {max} messages are ready. Tap “Analyze” to see the result.",
  },
  conversation_empty: {
    ru: "Не вижу текста сообщения. Пришлите текст из переписки или нажмите «Отмена».",
    uz: "Xabar matni ko'rinmayapti. Yozishma matnini yuboring yoki «Bekor qilish»ni bosing.",
    en: "I do not see message text. Send chat text or tap “Cancel”.",
  },
  conversation_too_long: {
    ru: "Это слишком длинно для короткой проверки переписки. Пришлите более короткий фрагмент или самое подозрительное сообщение.",
    uz: "Bu qisqa yozishma tekshiruvi uchun juda uzun. Qisqaroq parcha yoki eng shubhali xabarni yuboring.",
    en: "This is too long for a short conversation check. Send a shorter fragment or the most suspicious message.",
  },
  conversation_too_many: {
    ru: "Лимит {max} сообщений уже достигнут. Нажмите «Анализировать» или «Отмена».",
    uz: "{max} ta xabar limiti tugadi. «Tahlil qilish» yoki «Bekor qilish»ni bosing.",
    en: "The {max}-message limit is reached. Tap “Analyze” or “Cancel”.",
  },
  conversation_not_enough: {
    ru: "Для проверки переписки нужно минимум 2 сообщения. Пришлите ещё одно или нажмите «Отмена».",
    uz: "Yozishmani tekshirish uchun kamida 2 ta xabar kerak. Yana bitta yuboring yoki «Bekor qilish»ni bosing.",
    en: "I need at least 2 messages to check a conversation. Send one more or tap “Cancel”.",
  },
  conversation_expired: {
    ru: "Проверка переписки истекла. Я очистил черновик. Начните заново через /conversation.",
    uz: "Yozishma tekshiruvi muddati tugadi. Qoralama tozalandi. /conversation orqali qayta boshlang.",
    en: "The conversation check expired. I cleared the draft. Start again with /conversation.",
  },
  conversation_cancelled: {
    ru: "Ок, проверку переписки отменил. Можно прислать отдельный номер, ссылку, скриншот или сообщение.",
    uz: "Yaxshi, yozishma tekshiruvi bekor qilindi. Alohida raqam, havola, skrinshot yoki xabar yuborishingiz mumkin.",
    en: "OK, conversation check cancelled. You can send a single number, link, screenshot, or message.",
  },

  // ── /help: command list (R3.1) ───────────────────────────────────────────
  help: {
    ru: "Как пользоваться ботом\n\nЧтобы проверить сообщение, просто пришлите его сюда — команда не нужна.\n\nЕсли звонят прямо сейчас: /call\nЕсли уже назвали код, установили приложение или перевели деньги: /panic или /emergency\n\nПроверки: /check — одно сообщение, /conversation — несколько из одной переписки.\nПомощь: /family — подключить близкого, /report — сообщить о случае, /appeal — попросить исправить запись.\nПрактика и справка: /trainer, /digest, /safety.\n\n/start или /menu — главное меню. /lang — сменить язык.",
    uz: "Botdan qanday foydalanish kerak\n\nXabarni tekshirish uchun uni shu yerga yuboring — buyruq shart emas.\n\nHozir qo‘ng‘iroq qilishyaptimi? /call\nKod aytdingizmi, ilova o‘rnatdingizmi yoki pul yubordingizmi? /panic yoki /emergency\n\nTekshirish: /check — bitta xabar, /conversation — bitta yozishmadan bir nechta xabar.\nYordam: /family — yaqin kishini ulash, /report — hodisa haqida xabar berish, /appeal — xato yozuvni tuzatishni so‘rash.\nMashq va ma’lumot: /trainer, /digest, /safety.\n\n/start yoki /menu — asosiy menyu. /lang — tilni almashtirish.",
    en: "How to use the bot\n\nTo check a message, send it here. No command needed.\n\nSomeone calling now? /call\nAlready shared a code, installed an app or sent money? /panic or /emergency\n\nChecks: /check for one message, /conversation for several from one chat.\nHelp: /family to connect someone you trust, /report to report an incident, /appeal to request a correction.\nPractice and guides: /trainer, /digest, /safety.\n\n/start or /menu opens the menu. /lang changes the language.",
  },

  appeal_help: {
    ru: "Исправить запись\n\nЭто не новая жалоба на мошенника. Используйте эту форму, если ваш номер, Telegram-аккаунт, ссылка или APK уже получили публичную метку Ishonch Guard и вы считаете, что запись ошибочная или устарела.\n\nДля нового случая нажмите «Сообщить о случае». Для исправления откройте форму и коротко объясните, почему запись нужно пересмотреть.\n\nНе отправляйте SMS-коды, PIN, CVV, пароли, seed-фразы или фото документов.",
    uz: "Yozuvni tuzatish\n\nBu yangi firibgarlik shikoyati emas. Raqamingiz, Telegram akkauntingiz, havolangiz yoki APK havolangiz Ishonch Guard'da ommaviy belgi olgan bo'lsa va yozuv xato yoki eskirgan deb hisoblasangiz, shu formadan foydalaning.\n\nYangi holat uchun «Holatni yuborish»ni bosing. Tuzatish uchun formani oching va nega yozuv qayta ko'rilishi kerakligini qisqa yozing.\n\nSMS-kod, PIN, CVV, parol, seed-fraza yoki hujjat fotosini yubormang.",
    en: "Correct a record\n\nThis is not a new scam report. Use this form only if your number, Telegram account, link, or APK URL already has a public Ishonch Guard label and you believe the record is wrong or outdated.\n\nFor a new incident, tap “Report case”. To correct a record, open the form and briefly explain why it should be reviewed.\n\nDo not send SMS codes, PINs, CVVs, passwords, seed phrases, or document photos.",
  },
  btn_open_appeal: {
    ru: "Открыть форму исправления",
    uz: "Tuzatish formasini ochish",
    en: "Open correction form",
  },

  // ── Meta-intent answers: questions TO the bot, not scam content ───────────
  meta_how_to_use: {
    ru: "Можно просто отправить мне то, что вызывает сомнение: номер телефона, Telegram-username, ссылку, текст сообщения или скриншот. Если это QR-код, лучше пришлите ссылку, которая открывается после сканирования, или опишите, что просят сделать.\n\nЯ отвечу уровнем риска и короткими шагами. Команды: /check, /report, /panic, /family, /safety.",
    uz: "Shubhali narsani shunchaki yuboring: telefon raqami, Telegram-username, havola, xabar matni yoki skrinshot. Agar bu QR-kod bo'lsa, skanerdan keyin ochiladigan havolani yuboring yoki sizdan nima so'ralganini yozing.\n\nMen xavf darajasi va qisqa qadamlar bilan javob beraman. Buyruqlar: /check, /report, /panic, /family, /safety.",
    en: "Just send what feels suspicious: a phone number, Telegram username, link, message text, or screenshot. If it is a QR code, it is better to send the link it opens or describe what you are asked to do.\n\nI will reply with a risk level and short next steps. Commands: /check, /report, /panic, /family, /safety.",
  },
  meta_what_can_you_do: {
    ru: "Я помогаю проверить подозрительные номера, Telegram-аккаунты, ссылки, SMS, скриншоты и описания ситуаций. Могу подсказать срочные шаги, если вы уже отправили код, установили приложение или перевели деньги.\n\nЯ не читаю ваши чаты сам и не называю людей мошенниками без признаков — анализирую только то, что вы прислали.",
    uz: "Men shubhali raqamlar, Telegram akkauntlar, havolalar, SMS, skrinshotlar va vaziyat tavsiflarini tekshirishga yordam beraman. Agar kod yuborgan, ilova o'rnatgan yoki pul o'tkazgan bo'lsangiz, shoshilinch qadamlarni aytaman.\n\nMen chatlaringizni o'zim o'qimayman va asossiz hech kimni firibgar demayman — faqat siz yuborgan narsani tahlil qilaman.",
    en: "I help check suspicious numbers, Telegram accounts, links, SMS messages, screenshots, and situation descriptions. I can also give urgent steps if you already sent a code, installed an app, or transferred money.\n\nI do not read your chats by myself, and I do not call people scammers without signals — I only analyze what you send.",
  },
  meta_how_do_you_check: {
    ru: "Я ищу конкретные признаки риска: просьбу назвать SMS-код, PIN, CVV или пароль; установить APK; перейти по подозрительной ссылке; перевести деньги; давление и срочность; имитацию банка или госоргана.\n\nЕсли таких признаков нет, я пишу «недостаточно данных». Даже официальный номер на экране может быть подменён, поэтому при сомнении лучше перезвонить самому.",
    uz: "Men aniq xavf belgilarini qidiraman: SMS-kod, PIN, CVV yoki parol so'rash; APK o'rnatish; shubhali havolaga o'tish; pul o'tkazish; bosim va shoshiltirish; bank yoki davlat tashkiloti nomidan yozish.\n\nBunday belgilar bo'lmasa, «ma'lumot yetarli emas» deb javob beraman. Ekrandagi rasmiy raqam ham soxtalashtirilishi mumkin, shuning uchun shubhada o'zingiz qayta qo'ng'iroq qiling.",
    en: "I look for concrete risk signs: asking for an SMS code, PIN, CVV, or password; installing an APK; opening a suspicious link; transferring money; pressure and urgency; impersonating a bank or government agency.\n\nIf those signs are missing, I say “not enough data.” Even an official-looking caller ID can be spoofed, so when in doubt, call back yourself.",
  },
  meta_why_failed: {
    ru: "Не могу разобрать текст или QR-код на снимке. Напишите, что вас попросили сделать, или пришлите снимок покрупнее. Спрячьте коды, пароли и номер карты. Открывать QR-ссылку не нужно.",
    uz: "Suratdagi matn yoki QR-kodni o‘qiy olmadim. Sizdan nima so‘rashganini yozing yoki yirikroq surat yuboring. Kodlar, parollar va karta raqamini berkitib qo‘ying. QR-koddagi havolani ochish shart emas.",
    en: "I can’t read the text or QR code in the picture. Tell me what they asked you to do or send a closer picture. Cover any codes, passwords and card numbers. You don’t need to open the QR link.",
  },
  meta_explain_risk: {
    ru: "Уровни риска простые: «безопасно» — опасных признаков не найдено; «недостаточно данных» — мало контекста; «требуется осторожность» — есть подозрительные признаки; «высокий риск» — есть сильные признаки обмана.\n\nЭто подсказка, а не юридический приговор. Если просят код, пароль, APK или деньги — не выполняйте просьбу и проверьте её через официальный канал.",
    uz: "Xavf darajalari oddiy: «xavfsiz» — xavfli belgi topilmadi; «ma'lumot yetarli emas» — kontekst kam; «ehtiyot bo'ling» — shubhali belgilar bor; «yuqori xavf» — aldov belgilari kuchli.\n\nBu maslahat, yuridik hukm emas. Agar kod, parol, APK yoki pul so'rashsa — to'xtang va rasmiy kanal orqali tekshiring.",
    en: "Risk levels are simple: “safe” means no dangerous signs found; “not enough data” means too little context; “be cautious” means suspicious signs exist; “high risk” means strong fraud signs.\n\nThis is guidance, not a legal verdict. If someone asks for a code, password, APK, or money, do not comply; verify the request through an official channel.",
  },
  meta_telegram_account_limits: {
    ru: "👤 Проверка Telegram-аккаунта\n\nЯ могу проверить только видимые признаки: username или t.me-ссылку, публичное название/описание, если Telegram отдаёт его боту, и сам контекст: просят ли код, деньги, карту, APK, вход по QR или ссылку.\n\nЯ не вижу скрытую метку SCAM, возраст аккаунта, историю жалоб и кому он писал — Telegram обычно не отдаёт это боту.\n\nЛучше пришлите @username вместе с сообщением или скриншотом, где видно, что человек просит сделать.",
    uz: "👤 Telegram akkauntni tekshirish\n\nMen faqat ko‘rinadigan belgilarni tekshira olaman: username yoki t.me havolasi, agar Telegram botga bersa ommaviy nom/tavsif, hamda kontekst: kod, pul, karta, APK, QR orqali kirish yoki havola so‘ralyaptimi.\n\nMen yashirin SCAM belgisini, akkaunt yoshini, shikoyatlar tarixini yoki u kimlarga yozganini ko‘ra olmayman — Telegram odatda buni botga bermaydi.\n\nYaxshisi @username bilan birga odam sizdan nima so‘rayotgani ko‘ringan xabar yoki skrinshotni yuboring.",
    en: "👤 Telegram account checks\n\nI can check only visible signals: a username or t.me link, public title/description if Telegram exposes it to the bot, and the context: whether they ask for a code, money, card details, APK, QR login, or a link.\n\nI cannot see hidden SCAM labels, account age, report history, or who they messaged — Telegram usually does not expose that to bots.\n\nBest: send the @username together with the message or screenshot showing what the person asks you to do.",
  },
  meta_can_check_link: {
    ru: "Да. Пришлите ссылку целиком — открывать её не нужно. Я проверю адрес и видимые признаки риска, а потом коротко объясню результат. До проверки ничего на странице не вводите.",
    uz: "Ha. Havolani to'liq yuboring — uni ochish shart emas. Men manzil va ko'rinadigan xavf belgilarini tekshirib, natijani qisqa tushuntiraman. Tekshiruvgacha sahifaga hech narsa kiritmang.",
    en: "Yes. Send the full link — you do not need to open it. I will check the address and visible risk signs, then explain the result briefly. Do not enter anything on the page before the check.",
  },
  meta_can_check_phone: {
    ru: "Да. Пришлите номер телефона целиком. Я проверю формат, доступные открытые признаки и подтверждённые данные Ishonch Guard, но не буду угадывать владельца. Если был звонок, добавьте одной фразой, что вас просили сделать.",
    uz: "Ha. Telefon raqamini to'liq yuboring. Men format, ochiq belgilar va Ishonch Guard tasdiqlagan ma'lumotlarni tekshiraman, lekin egasini taxmin qilmayman. Qo'ng'iroq bo'lgan bo'lsa, sizdan nima so'ralganini bir jumlada yozing.",
    en: "Yes. Send the full phone number. I will check its format, available public signs, and confirmed Ishonch Guard data without guessing the owner. If there was a call, add one sentence about what they asked you to do.",
  },
  meta_can_check_image: {
    ru: "Да. Отправьте изображение как фото или скриншот, чтобы текст был хорошо виден. Исходный файл не сохраняется в базе Ishonch Guard; для распознавания он может быть передан настроенному сервису анализа. Не присылайте фото паспорта, карты, пароля или SMS-кода.",
    uz: "Ha. Matn aniq ko'rinadigan qilib rasm yoki skrinshot yuboring. Asl fayl Ishonch Guard bazasida saqlanmaydi; tanib olish uchun u sozlangan tahlil xizmatiga yuborilishi mumkin. Pasport, karta, parol yoki SMS-kod rasmini yubormang.",
    en: "Yes. Send a clear photo or screenshot with readable text. The original file is not stored in the Ishonch Guard database; it may be sent to the configured analysis service for recognition. Do not send passport, card, password, or SMS-code photos.",
  },
  meta_can_check_account: {
    ru: "Да. Пришлите @username или t.me-ссылку и, если можете, сообщение или скриншот с просьбой аккаунта. Я вижу только открытые признаки Telegram и не буду угадывать скрытую историю или владельца.",
    uz: "Ha. @username yoki t.me havolasini, imkon bo'lsa akkaunt nima so'raganini ko'rsatadigan xabar yoki skrinshot bilan yuboring. Men faqat Telegramdagi ochiq belgilarni ko'raman; yashirin tarix yoki egani taxmin qilmayman.",
    en: "Yes. Send the @username or t.me link and, if possible, the message or screenshot showing what the account asked for. I can check only public Telegram signs and will not guess hidden history or ownership.",
  },
  meta_can_check_message: {
    ru: "Да. Скопируйте сообщение целиком или отправьте скриншот. Перед отправкой уберите настоящий SMS-код, пароль и полные данные карты — для оценки они не нужны.",
    uz: "Ha. Xabarni to'liq ko'chirib yuboring yoki skrinshot jo'nating. Yuborishdan oldin haqiqiy SMS-kod, parol va to'liq karta ma'lumotlarini olib tashlang — tekshiruv uchun ular kerak emas.",
    en: "Yes. Paste the full message or send a screenshot. Remove any real SMS code, password, and full card details first — they are not needed for the check.",
  },
  meta_can_check_qr: {
    ru: "Да. Пришлите чёткий скриншот QR-кода и, если ссылка уже известна, добавьте её текстом. Не сканируйте подозрительный QR только ради проверки и ничего не подтверждайте на открывшейся странице.",
    uz: "Ha. QR-kodning aniq skrinshotini yuboring; agar havola allaqachon ma'lum bo'lsa, uni matn bilan ham qo'shing. Faqat tekshirish uchun shubhali QRni skanerlamang va ochilgan sahifada hech narsani tasdiqlamang.",
    en: "Yes. Send a clear screenshot of the QR code and add the link as text if you already know it. Do not scan a suspicious QR just to test it, and do not confirm anything on the page it opens.",
  },
  meta_greeting: {
    ru: "Привет! Я помогу спокойно проверить подозрительную ссылку, номер, сообщение или скриншот. Пришлите то, что вас насторожило, или коротко напишите, что произошло.",
    uz: "Salom! Shubhali havola, raqam, xabar yoki skrinshotni xotirjam tekshirishga yordam beraman. Sizni nima bezovta qilganini yuboring yoki vaziyatni qisqa yozing.",
    en: "Hello! I can help you calmly check a suspicious link, number, message, or screenshot. Send what concerned you, or briefly tell me what happened.",
  },
  meta_off_topic: {
    ru: "С этим я не лучший помощник — я помогаю разбираться с мошенничеством и цифровой безопасностью. Если вас насторожили ссылка, звонок, сообщение или просьба о деньгах, пришлите это сюда.",
    uz: "Bu mavzuda yaxshi yordam bera olmayman — men firibgarlik va raqamli xavfsizlik bo'yicha yordam beraman. Shubhali havola, qo'ng'iroq, xabar yoki pul so'rovi bo'lsa, shu yerga yuboring.",
    en: "That is outside what I handle — I focus on scams and digital safety. If a link, call, message, or request for money concerns you, send it here.",
  },
  meta_help: {
    ru: "Отправьте номер, username, ссылку, текст подозрительного сообщения или скриншот — я проверю. Если вы уже сообщили код, установили приложение или перевели деньги, нажмите /panic.\n\nПолезные команды: /check — проверка, /report — сообщить о случае, /family — подключить близкого, /safety — правила безопасности, /lang — язык.",
    uz: "Raqam, username, havola, shubhali xabar matni yoki skrinshot yuboring — tekshiraman. Agar kod yuborgan, ilova o'rnatgan yoki pul o'tkazgan bo'lsangiz, /panic ni bosing.\n\nFoydali buyruqlar: /check — tekshirish, /report — holat haqida xabar berish, /family — yaqin insonni ulash, /safety — xavfsizlik qoidalari, /lang — til.",
    en: "Send a number, username, link, suspicious message text, or screenshot — I will check it. If you already sent a code, installed an app, or transferred money, use /panic.\n\nUseful commands: /check — check, /report — report a case, /family — link trusted person, /safety — safety rules, /lang — language.",
  },

  // ── /safety: basic safety rules + scope reminder (R3.2, R3.3) ─────────────
  safety: {
    ru: "Правила безопасности\n\nСомневаетесь — положите трубку и позвоните в банк сами по номеру на обороте карты.\n\nНикогда не делайте:\n• Не называйте SMS-код, PIN, CVV или пароль.\n• Не устанавливайте APK по ссылкам из сообщений.\n• Не переводите деньги на «безопасный счёт».\n• Не сканируйте чужие QR-коды для входа.\n\nВсегда безопасно:\n• Завершить звонок, если вас торопят или пугают.\n• Проверить номер, ссылку или текст через этого бота.\n\nЯ анализирую только то, что вы присылаете. Я не читаю ваши чаты.",
    uz: "Xavfsizlik qoidalari\n\nShubhalansangiz — go‘shakni qo‘ying va kartaning orqa tomonidagi raqam orqali bankka o‘zingiz qo‘ng‘iroq qiling.\n\nHech qachon qilmang:\n• SMS-kod, PIN, CVV yoki parolni aytmang.\n• Xabardagi havolalar orqali APK o‘rnatmang.\n• «Xavfsiz hisob»ga pul o‘tkazmang.\n• Kirish uchun begona QR-kodlarni skanerlamang.\n\nHar doim xavfsiz:\n• Shoshirishsa yoki qo‘rqitishsa, qo‘ng‘iroqni tugatish.\n• Raqam, havola yoki matnni shu bot orqali tekshirish.\n\nMen faqat o‘zingiz yuborgan ma’lumotni tahlil qilaman. Chatlaringizni o‘qimayman.",
    en: "Safety rules\n\nWhen in doubt — hang up and call your bank yourself using the number on the back of your card.\n\nNever do:\n• Never share an SMS code, PIN, CVV, or password.\n• Never install APKs from message links.\n• Never transfer money to a “safe account”.\n• Never scan someone else’s QR codes to log in.\n\nAlways safe:\n• End the call if anyone rushes or pressures you.\n• Check a number, link, or message with this bot.\n\nI only analyze what you send me. I don’t read your chats.",
  },

  // ── /emergency: numbered checklist (R20.1, R20.2, R20.5) ──────────────────
  emergency: {
    ru: "Срочные шаги. Действуйте спокойно и по порядку:\n\n1. Положите трубку и не продолжайте разговор. Если давят «не кладите трубку» — это признак мошенничества.\n2. Срочно позвоните в банк по официальному номеру (он на обратной стороне карты) и заблокируйте карту и онлайн-банк.\n3. Смените пароль Telegram и завершите активные сессии: Настройки → Устройства → Завершить все остальные сеансы.\n4. Не сканируйте чужие QR-коды.\n5. Сохраните скриншоты переписки и звонков как доказательства.\n6. Подайте заявление в Cyber Police по номеру 102.\n\nЕсли давят прямо во время звонка — завершите его и сами перезвоните в организацию по официальному номеру.",
    uz: "Shoshilinch qadamlar. Xotirjam va tartib bilan harakat qiling:\n\n1. Go‘shakni qo‘ying va suhbatni davom ettirmang. «Go‘shakni qo‘ymang» deb bosim qilishsa — bu firibgarlik belgisi.\n2. Bankka rasmiy raqami orqali (u karta orqasida) zudlik bilan qo‘ng‘iroq qiling va karta hamda onlayn-bankni bloklang.\n3. Telegram parolini o‘zgartiring va faol seanslarni tugating: Sozlamalar → Qurilmalar → Boshqa barcha seanslarni tugatish.\n4. Begona QR-kodlarni skanerlamang.\n5. Yozishma va qo‘ng‘iroqlar skrinshotini dalil sifatida saqlang.\n6. Cyber Police’ga 102 raqami orqali ariza bering.\n\nQo‘ng‘iroq paytida bosim qilishsa — uni tugatib, tashkilotga rasmiy raqami orqali o‘zingiz qo‘ng‘iroq qiling.",
    en: "Urgent steps. Stay calm and go in order:\n\n1. Hang up and don’t continue the conversation. If they pressure you to “stay on the line”, that’s a scam sign.\n2. Call your bank right away on the official number (it’s on the back of your card) and block the card and online banking.\n3. Change your Telegram password and end active sessions: Settings → Devices → Terminate all other sessions.\n4. Don’t scan anyone else’s QR codes.\n5. Save screenshots of chats and calls as evidence.\n6. File a report with Cyber Police at 102.\n\nIf you’re being pressured during the call — end it and call the organization yourself on the official number.",
  },

  // ── /report scenario step prompts (R6.1–R6.7) ────────────────────────────
  report_ask_value: {
    ru: "Кого или что нужно передать модератору? Пришлите номер телефона, Telegram-username или ссылку. Если конкретного контакта нет, нажмите «Нет номера/ссылки».",
    uz: "Moderatorga kim yoki nimani yuboramiz? Telefon raqami, Telegram-username yoki havolani yuboring. Aniq kontakt bo'lmasa, «Raqam/havola yo'q» tugmasini bosing.",
    en: "What should I send to moderation? Send a phone number, Telegram username, or link. If there is no concrete contact, tap “No number/link”.",
  },
  report_ask_description: {
    ru: "Опишите в 1–2 фразах, что у вас просили. Например: «Просили код из SMS». Сам код, пароль или полный номер карты не присылайте. Если отправляете скриншот, сначала закройте эти данные.",
    uz: "Sizdan nima so‘rashganini 1–2 jumlada yozing. Masalan: «SMS-kodni so‘rashdi». Kodning o‘zini, parolni yoki to‘liq karta raqamini yubormang. Skrinshotda ham bu ma’lumotlarni yoping.",
    en: "In 1–2 sentences, say what they asked for. For example: “They asked for an SMS code.” Don’t send the code itself, passwords or full card numbers. Cover them in any screenshot.",
  },
  report_ask_scam_type: {
    ru: "Если знаете тип схемы, напишите коротко: фейковый банк, OTP, кредит, доставка, инвестиции. Если не уверены — нажмите «Пропустить».",
    uz: "Sxema turini bilsangiz, qisqacha yozing: soxta bank, OTP, kredit, yetkazib berish, investitsiya. Ishonchingiz komil bo'lmasa — «O'tkazib yuborish» tugmasini bosing.",
    en: "If you know the scheme type, write it briefly: fake bank, OTP, loan, delivery, investments. If unsure, tap “Skip”.",
  },
  report_ask_city: {
    ru: "Город или регион? Это необязательно — можно нажать «Пропустить».",
    uz: "Shahar yoki hudud? Bu majburiy emas — «O'tkazib yuborish» mumkin.",
    en: "City or region? This is optional — you can tap “Skip”.",
  },
  report_ask_amount: {
    ru: "Если потеряли деньги, укажите сумму в сумах. Если потерь не было, напишите «нет». Если не хотите указывать сумму, нажмите «Пропустить».",
    uz: "Pul yo‘qotgan bo‘lsangiz, summani so‘mda yozing. Pul yo‘qotmagan bo‘lsangiz, «yo‘q» deb yozing. Summani ko‘rsatishni istamasangiz, «O‘tkazib yuborish» tugmasini bosing.",
    en: "If you lost money, enter the amount in UZS. If you lost nothing, type “no”. If you prefer not to give an amount, tap “Skip”.",
  },
  report_amount_invalid: {
    ru: "Не могу однозначно прочитать сумму. Введите одну сумму в целых сумах, например 12 500. Если потерь не было, напишите «нет». Чтобы не указывать сумму, отправьте «-».",
    uz: "Summani aniq tushunmadim. Bitta summani butun so‘mda yozing, masalan 12 500. Pul yo‘qotmagan bo‘lsangiz, «yo‘q» deb yozing. Summani ko‘rsatmaslik uchun «-» yuboring.",
    en: "I couldn’t read the amount unambiguously. Enter one amount in whole UZS, for example 12 500. Type “no” if you lost nothing, or send “-” to leave the amount unspecified.",
  },
  report_review_reopen: {
    ru: "Черновик сохранён. Сигнал не отправлен. Чтобы снова открыть подтверждение с рабочими кнопками, отправьте «+».",
    uz: "Qoralama saqlandi. Xabar yuborilmadi. Tasdiqlash tugmalarini qayta ochish uchun «+» yuboring.",
    en: "Your draft is saved. No report was sent. Send “+” to reopen the confirmation buttons.",
  },
  report_skip_hint: {
    ru: "Это поле необязательное. Чтобы пропустить, отправьте «-» или нажмите «Пропустить».",
    uz: "Bu maydon ixtiyoriy. O‘tkazib yuborish uchun «-» yuboring yoki «O‘tkazib yuborish» tugmasini bosing.",
    en: "This field is optional. To skip, send “-” or tap “Skip”.",
  },
  report_callback_expired: {
    ru: "Эта кнопка относится к старому шагу жалобы и больше не действует. Используйте кнопку в последнем сообщении бота или начните заново через /report.",
    uz: "Bu tugma shikoyatning eski bosqichiga tegishli va endi ishlamaydi. Botning eng so'nggi xabaridagi tugmadan foydalaning yoki /report orqali qayta boshlang.",
    en: "This button belongs to an older report step and no longer works. Use the button in the bot's latest message or restart with /report.",
  },
  btn_report_send: {
    ru: "Отправить сигнал",
    uz: "Xabarni yuborish",
    en: "Send report",
  },
  report_review_title: {
    ru: "Проверьте сигнал перед отправкой",
    uz: "Yuborishdan oldin xabarni tekshiring",
    en: "Review your report",
  },
  report_review_description: { ru: "Описание", uz: "Tavsif", en: "Description" },
  report_review_loss: { ru: "Ущерб", uz: "Zarar", en: "Loss" },
  report_review_pending: {
    ru: "Сигнал ещё не отправлен.",
    uz: "Xabar hali yuborilmadi.",
    en: "Your report has not been sent.",
  },
  report_amount_unspecified: {
    ru: "не указано",
    uz: "ko‘rsatilmagan",
    en: "not specified",
  },
  report_cancelled: {
    ru: "Сигнал отменён. Модератору ничего не отправлено.",
    uz: "Xabar bekor qilindi. Moderatorga hech narsa yuborilmadi.",
    en: "Report cancelled. Nothing was sent to the moderator.",
  },

  // ── /report validation messages (R6.5, R6.6) ──────────────────────────────
  report_value_too_long: {
    ru: "Значение слишком длинное (максимум 500 символов). Пришлите номер, username или ссылку покороче.",
    uz: "Qiymat juda uzun (maksimum 500 belgi). Qisqaroq raqam, username yoki havola yuboring.",
    en: "The value is too long (max 500 characters). Send a shorter number, username or link.",
  },
  report_value_invalid: {
    ru: "Здесь нужен номер телефона, Telegram-username или ссылка. Если их нет, нажмите «Нет номера/ссылки» — тогда я приму жалобу по описанию ситуации.",
    uz: "Bu yerda telefon raqami, Telegram-username yoki havola kerak. Agar ular bo'lmasa, «Raqam/havola yo'q» tugmasini bosing — shunda holat tavsifi bo'yicha qabul qilaman.",
    en: "This step needs a phone number, Telegram username, or link. If you don't have one, tap “No number/link” and I will accept the report from the situation description.",
  },
  report_description_too_short: {
    ru: "Описание слишком короткое (нужно минимум 5 символов). Опишите ситуацию чуть подробнее.",
    uz: "Tavsif juda qisqa (kamida 5 belgi kerak). Vaziyatni biroz batafsilroq yozing.",
    en: "The description is too short (at least 5 characters needed). Please describe the situation a bit more.",
  },
  report_description_too_long: {
    ru: "Описание слишком длинное (максимум 5000 символов). Сократите его, пожалуйста.",
    uz: "Tavsif juda uzun (maksimum 5000 belgi). Iltimos, qisqartiring.",
    en: "The description is too long (max 5000 characters). Please shorten it.",
  },

  // ── /report result messages (R6.7, R6.8) ──────────────────────────────────
  report_confirm: {
    ru: "✅ Спасибо, сигнал принят.\n\nВы помогли предупредить других людей. Мы проверим сообщение вручную: публичная метка появится только после модерации. Если похожий сигнал уже был, ваш помогает поднять приоритет проверки.\n\nМодератор получил только безопасную краткую сводку — без кодов, карт, скриншотов и полных контактов.",
    uz: "✅ Rahmat, signal qabul qilindi.\n\nSiz boshqa odamlarni ogohlantirishga yordam berdingiz. Xabar qo'lda tekshiriladi: ommaviy belgi faqat moderatsiyadan keyin chiqadi. Agar shunga o'xshash signal oldin ham bo'lgan bo'lsa, sizniki tekshiruv ustuvorligini oshirishga yordam beradi.\n\nModerator faqat xavfsiz qisqa xulosa oldi — kodlar, kartalar, skrinshotlar va to'liq kontaktlarsiz.",
    en: "✅ Thank you, the signal was received.\n\nYou helped warn other people. We will review it manually: a public label appears only after moderation. If a similar signal already exists, yours helps raise review priority.\n\nThe moderator received only a safe short summary — without codes, cards, screenshots, or full contacts.",
  },
  report_error: {
    ru: "Не удалось отправить жалобу. Попробуйте, пожалуйста, ещё раз чуть позже.",
    uz: "Shikoyatni yuborib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.",
    en: "Couldn’t submit the report. Please try again a little later.",
  },
  report_start_save_failed: {
    ru: "Не удалось безопасно начать жалобу. Попробуйте, пожалуйста, чуть позже.",
    uz: "Shikoyatni xavfsiz boshlashning iloji bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.",
    en: "I could not start the report safely. Please try again a little later.",
  },
  report_image_added: {
    ru: "Скриншот добавлен к жалобе как краткое описание:\n\n{summary}\n\nСамо изображение я не сохраняю.",
    uz: "Skrinshot shikoyatga qisqa tavsif sifatida qo‘shildi:\n\n{summary}\n\nRasmning o‘zini saqlamayman.",
    en: "Screenshot added to the report as a short summary:\n\n{summary}\n\nI do not store the image itself.",
  },
  report_image_unreadable: {
    ru: "Я получил скриншот, но не смог надёжно извлечь суть для жалобы. Напишите 1-2 фразы: что просили сделать и через что с вами связались.",
    uz: "Skrinshotni oldim, lekin shikoyat uchun mazmunini ishonchli ajrata olmadim. 1-2 jumla yozing: nima qilishni so‘rashdi va siz bilan qayerda bog‘lanishdi.",
    en: "I received the screenshot, but could not reliably extract the incident details. Type 1-2 sentences: what they asked you to do and where they contacted you.",
  },
  report_image_save_failed: {
    ru: "Не удалось сохранить извлечённое описание. Сам скриншот не сохранён. Попробуйте позже или пришлите очищенное описание текстом.",
    uz: "Ajratilgan tavsifni saqlab bo‘lmadi. Skrinshotning o‘zi saqlanmadi. Keyinroq urinib ko‘ring yoki tozalangan tavsifni matn bilan yuboring.",
    en: "I could not save the extracted description. The screenshot itself was not stored. Try later or send a redacted description as text.",
  },
  media_image_provider_consent_required: {
    ru: "Для чтения текста исходное изображение, файл изображения или кадр видео один раз передаётся настроенному внешнему сервису анализа. Сначала закройте или обрежьте SMS/OTP-коды, PIN, CVV, пароли, данные карты, seed-фразы, приватные ключи и документы. Можно вместо медиа прислать очищенный текст. Если согласны — нажмите кнопку и отправьте очищенный медиафайл заново.",
    uz: "Matnni o‘qish uchun asl rasm, rasm fayli yoki video kadri sozlangan tashqi tahlil xizmatiga bir marta yuboriladi. Avval SMS/OTP-kod, PIN, CVV, parol, karta ma’lumoti, seed-ibora, maxfiy kalit va hujjatlarni yoping yoki kesib tashlang. Media o‘rniga tozalangan matn yuborishingiz mumkin. Rozilik bersangiz, tugmani bosing va tozalangan mediafaylni qayta yuboring.",
    en: "To read text, the original image, image file, or video frame is sent once to the configured external analysis service. First crop or cover SMS/OTP codes, PINs, CVVs, passwords, card details, seed phrases, private keys, and documents. You can send redacted text instead. If you agree, tap the button and resend the redacted media file.",
  },
  media_report_image_provider_consent_required: {
    ru: "Чтобы сделать краткое описание для жалобы, исходный скриншот один раз передаётся настроенному внешнему сервису анализа. Сначала закройте или обрежьте SMS/OTP-коды, PIN, CVV, пароли, карты, seed-фразы, приватные ключи и документы. Можно написать описание вручную. Если согласны — нажмите кнопку и отправьте скриншот заново.",
    uz: "Shikoyat uchun qisqa tavsif tuzish maqsadida asl skrinshot sozlangan tashqi tahlil xizmatiga bir marta yuboriladi. Avval SMS/OTP-kod, PIN, CVV, parol, karta, seed-ibora, maxfiy kalit va hujjatlarni yoping yoki kesib tashlang. Tavsifni qo‘lda yozishingiz ham mumkin. Rozilik bersangiz, tugmani bosing va skrinshotni qayta yuboring.",
    en: "To create a short report description, the original screenshot is sent once to the configured external analysis service. First crop or cover SMS/OTP codes, PINs, CVVs, passwords, card details, seed phrases, private keys, and documents. You can type the description instead. If you agree, tap the button and resend the screenshot.",
  },
  media_voice_provider_consent_required: {
    ru: "Для распознавания исходный аудиофайл или голосовое сообщение один раз передаётся настроенному внешнему сервису речи. Не отправляйте голосом SMS/OTP-коды, PIN, CVV, пароли, данные карты, seed-фразы, приватные ключи или документы. Можно вместо аудио написать очищенный текст. Если согласны — нажмите кнопку и отправьте очищенное аудио или голосовое заново.",
    uz: "Tanib olish uchun asl audiofayl yoki ovozli xabar sozlangan tashqi nutq xizmatiga bir marta yuboriladi. Ovozda SMS/OTP-kod, PIN, CVV, parol, karta ma’lumoti, seed-ibora, maxfiy kalit yoki hujjat yubormang. Audio o‘rniga tozalangan matn yozishingiz mumkin. Rozilik bersangiz, tugmani bosing va tozalangan audio yoki ovozli xabarni qayta yuboring.",
    en: "For transcription, the original audio file or voice note is sent once to the configured external speech service. Do not speak SMS/OTP codes, PINs, CVVs, passwords, card details, seed phrases, private keys, or documents. You can type redacted text instead. If you agree, tap the button and resend the redacted audio or voice note.",
  },
  media_image_provider_consent_granted: {
    ru: "Согласие сохранено для одного изображения или кадра. Теперь отправьте очищенный медиафайл заново.",
    uz: "Rozilik bitta rasm yoki kadr uchun saqlandi. Endi tozalangan mediafaylni qayta yuboring.",
    en: "Consent is saved for one image or frame. Now resend the redacted media file.",
  },
  media_report_image_provider_consent_granted: {
    ru: "Согласие сохранено для одного скриншота жалобы. Теперь отправьте очищенный скриншот заново.",
    uz: "Rozilik shikoyatning bitta skrinshoti uchun saqlandi. Endi tozalangan skrinshotni qayta yuboring.",
    en: "Consent is saved for one report screenshot. Now resend the redacted screenshot.",
  },
  media_voice_provider_consent_granted: {
    ru: "Согласие сохранено для одного аудиофайла или голосового сообщения. Теперь отправьте его заново без кодов, паролей и других секретов.",
    uz: "Rozilik bitta audiofayl yoki ovozli xabar uchun saqlandi. Endi uni kod, parol va boshqa sirlarsiz qayta yuboring.",
    en: "Consent is saved for one audio file or voice note. Now resend it without codes, passwords, or other secrets.",
  },
  media_provider_consent_cancelled: {
    ru: "Хорошо, внешнюю обработку не запускаю. Пришлите очищенный текст — я проверю его без фото или голосового.",
    uz: "Yaxshi, tashqi tahlilni ishga tushirmayman. Tozalangan matnni yuboring — rasm yoki ovozsiz tekshiraman.",
    en: "OK, I will not start external processing. Send redacted text and I will check it without the image or voice note.",
  },
  media_provider_consent_invalid: {
    ru: "Это нажатие не изменило согласие. Ранее данное разрешение может ещё действовать. Самый безопасный вариант — прислать очищенный текст. Отправляйте медиа без секретов заново только если по-прежнему согласны на внешнюю обработку. Если бот попросит согласие, используйте новую кнопку.",
    uz: "Bu bosish rozilikni o‘zgartirmadi. Oldin berilgan ruxsat hali amal qilishi mumkin. Eng xavfsiz yo‘l — tozalangan matn yuborish. Mediani sirlarsiz faqat tashqi tahlilga hali ham rozi bo‘lsangiz qayta yuboring. Bot rozilik so‘rasa, yangi tugmadan foydalaning.",
    en: "This tap did not change consent. Earlier permission may still be active. The safest option is to send redacted text. Resend media without secrets only if you still agree to external processing. If the bot asks for consent, use the new button.",
  },
  media_provider_consent_storage_failed: {
    ru: "Не удалось безопасно сохранить разрешение, поэтому внешнюю обработку не запускаю. Попробуйте позже или пришлите очищенный текст.",
    uz: "Rozilikni xavfsiz saqlab bo‘lmadi, shuning uchun tashqi tahlilni ishga tushirmayman. Keyinroq urinib ko‘ring yoki tozalangan matn yuboring.",
    en: "I could not safely save permission, so I will not start external processing. Try later or send redacted text.",
  },
  media_image_provider_consent_unsupported: {
    ru: "Не удалось безопасно сохранить разрешение, поэтому скриншот не обрабатываю. Пришлите текст сообщения без SMS-кодов, паролей и полного номера карты.",
    uz: "Rozilikni xavfsiz saqlab bo‘lmadi, shuning uchun skrinshotni qayta ishlamayman. Xabar matnini SMS-kod, parol va to‘liq karta raqamisiz yuboring.",
    en: "I could not safely save permission, so I will not process this screenshot. Send the message text without SMS codes, passwords, or full card numbers.",
  },

  // ── Rate limit (R10.2) — {seconds} placeholder filled via bt(..., { seconds }) ─
  rate_limited: {
    ru: "Слишком много запросов. Подождите {seconds} сек. и попробуйте снова.",
    uz: "So‘rovlar juda ko‘p. {seconds} soniya kuting va qayta urinib ko‘ring.",
    en: "Too many requests. Please wait {seconds} sec. and try again.",
  },
  voice_stt_limit_reached: {
    ru: "Сегодня лимит голосовых исчерпан. Напишите, что у вас попросили. Если звонок ещё идёт, откройте /call. Если уже назвали код, установили приложение или перевели деньги — /panic.",
    uz: "Bugun ovozli xabarlar limiti tugadi. Sizdan nima so‘rashganini yozing. Hali telefonda gaplashayotgan bo‘lsangiz, /call ni oching. Kodni aytgan, ilova o‘rnatgan yoki pul o‘tkazgan bo‘lsangiz — /panic.",
    en: "Today’s voice message limit has been reached. Please type what they asked you to do. If you’re still on the call, open /call. If you shared a code, installed an app or sent money, open /panic.",
  },

  // ── Input length (R4.10) ──────────────────────────────────────────────────
  text_too_long: {
    ru: "Сообщение слишком длинное (максимум 2000 символов). Пришлите текст покороче или только подозрительную часть.",
    uz: "Xabar juda uzun (maksimum 2000 belgi). Qisqaroq matn yoki faqat shubhali qismni yuboring.",
    en: "The message is too long (max 2000 characters). Send a shorter text or just the suspicious part.",
  },

  // ── Image / OCR (R5.5, R5.6, R16.3) ───────────────────────────────────────
  image_too_large: {
    ru: "Изображение слишком большое (максимум 6 МБ). Пришлите файл поменьше или вставьте текст вручную.",
    uz: "Rasm juda katta (maksimum 6 MB). Kichikroq fayl yuboring yoki matnni qo‘lda joylashtiring.",
    en: "The image is too large (max 6 MB). Send a smaller file or paste the text manually.",
  },
  voice_too_large: {
    ru: "Голосовое или аудио слишком большое. Пришлите короткое сообщение до 60 секунд или напишите 1-2 фразы: что обещают и что просят сделать.",
    uz: "Ovozli xabar yoki audio juda katta. 60 soniyagacha qisqa xabar yuboring yoki 1-2 jumla yozing: nima va'da qilishdi va nima so'rashyapti.",
    en: "The voice note or audio file is too large. Send a short message up to 60 seconds, or type 1-2 sentences: what they promise and what they ask you to do.",
  },
  voice_processing: {
    ru: "🎧 Распознаю голос. Обычно это занимает до 10 секунд. Если текст получится неточным, нажмите «Исправить текст».",
    uz: "🎧 Ovozni matnga aylantiryapman. Odatda bu 10 soniyagacha davom etadi. Matn noto'g'ri chiqsa, «Matnni tuzatish» tugmasini bosing.",
    en: "🎧 Transcribing the voice note. This usually takes up to 10 seconds. If the text is wrong, tap “Correct text”.",
  },
  voice_transcription_failed: {
    ru: "Я пока не смог надёжно разобрать голосовое или аудио.\n\nНапишите коротко: что вам обещают и что просят сделать — код, карту, перевод, APK, QR или ссылку.\n\nЕсли вы уже отправили код, установили приложение или сейчас на звонке — нажмите «Что делать срочно».",
    uz: "Ovozli xabar yoki audioni ishonchli tushuna olmadim.\n\nQisqa yozing: sizga nima va'da qilishdi va nima so'rashyapti — kod, karta, pul o'tkazish, APK, QR yoki havola.\n\nAgar kod yuborgan, ilova o'rnatgan yoki hozir qo'ng'iroqda bo'lsangiz — «Shoshilinch qadamlar» tugmasini bosing.",
    en: "I could not reliably understand the voice note or audio file yet.\n\nBriefly type what they promise and what they ask you to do: code, card, transfer, APK, QR, or link.\n\nIf you already sent a code, installed an app, or are on a call right now, tap “Emergency steps”.",
  },
  voice_metadata_fallback_note: {
    ru: "Я пока не смог надёжно разобрать голос, но вижу текст в названии или подписи аудио:\n«{text}»\n\nПроверю этот текст как подсказку.",
    uz: "Ovozni ishonchli tushuna olmadim, lekin audio nomi yoki izohida matn ko'rinyapti:\n«{text}»\n\nShu matnni ko'rsatma sifatida tekshiraman.",
    en: 'I could not reliably understand the voice, but I can see text in the audio name or caption:\n"{text}"\n\nI will check that text as a hint.',
  },
  voice_transcript_uncertain: {
    ru: "Я распознал голос, но текста мало для честной проверки.\n\nНажмите «Исправить текст» или напишите одним сообщением: что обещают и что просят сделать.\n\nЕсли уже отправили код, установили APK или сейчас на звонке — нажмите «Что делать срочно».",
    uz: "Ovozni o'qidim, lekin halol tekshiruv uchun matn juda kam.\n\n«Matnni tuzatish» tugmasini bosing yoki bitta xabarda yozing: nima va'da qilishdi va nima so'rashyapti.\n\nAgar kod yuborgan, APK o'rnatgan yoki hozir qo'ng'iroqda bo'lsangiz — «Shoshilinch qadamlar» tugmasini bosing.",
    en: "I recognized the voice, but there is too little text for a fair check.\n\nTap “Correct text” or send one message: what they promise and what they ask you to do.\n\nIf you already sent a code, installed an APK, or are on a call right now, tap “Emergency steps”.",
  },
  voice_negated_done_ack: {
    ru: "Не называйте SMS-код, PIN, CVV или пароль. Если сомневаетесь, кто звонил, положите трубку и сами наберите номер с оборота карты. Если вы уже назвали код или ввели данные карты, нажмите «Срочная помощь».",
    uz: "SMS-kod, PIN, CVV yoki parolni aytmang. Kim qo‘ng‘iroq qilganiga ishonchingiz komil bo‘lmasa, suhbatni tugating va kartaning orqasidagi raqamni o‘zingiz tering. Kod yoki karta ma’lumotlarini bergan bo‘lsangiz, «Shoshilinch yordam»ni bosing.",
    en: "Don’t share an SMS code, PIN, CVV or password. If you’re unsure who called, hang up and dial the number on your card yourself. If you already shared a code or entered card details, tap “Urgent help”.",
  },
  voice_correct_button: {
    ru: "Исправить текст",
    uz: "Matnni tuzatish",
    en: "Correct text",
  },
  voice_correction_prompt: {
    ru: "Пришлите исправленный текст голосового одним сообщением. Я проверю уже его, без повторного распознавания голоса.",
    uz: "Ovozli xabarning tuzatilgan matnini bitta xabar qilib yuboring. Men uni tekshiraman, ovozni qayta tanimayman.",
    en: "Send the corrected voice transcript as one message. I will check that text without transcribing the voice again.",
  },
  ocr_failed: {
    ru: "Не могу прочитать текст или QR-код на снимке. Выберите подходящий вариант ниже или напишите, что вас попросили сделать. Сам код, пароль и номер карты не присылайте. Открывать ссылку не нужно.",
    uz: "Suratdagi matn yoki QR-kodni o‘qiy olmadim. Pastdan mos javobni tanlang yoki sizdan nima so‘rashganini yozing. Kod, parol va karta raqamini yubormang. Havolani ochish shart emas.",
    en: "I can’t read the text or QR code. Pick an option below or tell me what they asked you to do. Leave out any codes, passwords and card numbers. You don’t need to open the link.",
  },
  ocr_failed_repeat: {
    ru: "На новом снимке текст или QR-код тоже не читается. Можно обойтись без фото: выберите вариант ниже или своими словами напишите, чего от вас хотят. Без кодов, паролей и номера карты.",
    uz: "Yangi suratda ham matn yoki QR-kod o‘qilmadi. Boshqa surat shart emas: pastdan javobni tanlang yoki sizdan nima so‘rashganini yozing. Kod, parol va karta raqamini yubormang.",
    en: "I still can’t read the text or QR code. No need to send another photo: choose an option below or tell me in your own words what they want you to do. Leave out codes, passwords and card numbers.",
  },
  multiple_images: {
    ru: "За один раз я обрабатываю одно изображение. Проверяю первое из присланных.",
    uz: "Men bir vaqtning o‘zida bitta rasmni qayta ishlayman. Yuborilganlardan birinchisini tekshiraman.",
    en: "I process one image at a time. Checking the first of the ones you sent.",
  },

  // ── Confirmed reports line in a check result (R4.11) ──────────────────────
  // {count} placeholder filled via bt("known_reports", lang, { count }).
  known_reports: {
    ru: "В базе есть {count} подтверждённых жалоб на этот контакт.",
    uz: "Bazada bu kontakt bo‘yicha {count} ta tasdiqlangan shikoyat bor.",
    en: "There are {count} confirmed reports about this contact in our database.",
  },
  phone_reputation_reports: {
    ru: "Источник: подтверждённые модераторами жалобы Ishonch Guard. Количество: {count} подтверждённых жалоб. Уверенность: {confidence}.",
    uz: "Manba: Ishonch Guard moderatorlari tasdiqlagan shikoyatlar. Soni: {count} ta tasdiqlangan shikoyat. Ishonchlilik: {confidence}.",
    en: "Source: Ishonch Guard moderator-confirmed reports. Count: {count} confirmed report(s). Confidence: {confidence}.",
  },
  phone_reputation_limit: {
    ru: "Не включает непроверенные жалобы, владельца номера, данные оператора или скрытые внешние метки.",
    uz: "Tekshirilmagan shikoyatlar, raqam egasi, operator ma'lumoti yoki yashirin tashqi belgilar kiritilmaydi.",
    en: "Does not include unverified reports, number owner data, carrier data, or hidden external labels.",
  },

  // ── Contact card (R21.4) ──────────────────────────────────────────────────
  contact_no_number: {
    ru: "В карточке контакта не нашёлся номер телефона. Пришлите номер текстом, пожалуйста.",
    uz: "Kontakt kartasida telefon raqami topilmadi. Iltimos, raqamni matn ko‘rinishida yuboring.",
    en: "I couldn’t find a phone number in the contact card. Please send the number as text.",
  },

  // ── Empty / unsupported input (R16.1) ─────────────────────────────────────
  unsupported_input: {
    ru: "Пока не умею анализировать этот тип сообщения. Пришлите номер телефона, Telegram-username, ссылку, текст сообщения или изображение как фото/скриншот. Если проверяете QR — лучше отправьте ссылку, которая под ним открывается. Команды — /help.",
    uz: "Bu turdagi xabarni hozircha tahlil qila olmayman. Telefon raqami, Telegram-username, havola, xabar matni yoki rasm/skrinshot yuboring. QR tekshirayotgan bo‘lsangiz, uning ochadigan havolasini yuborgan yaxshi. Buyruqlar — /help.",
    en: "I can’t analyze this message type yet. Send a phone number, Telegram username, link, message text, or an image as a photo/screenshot. If you are checking a QR, it is better to send the link it opens. Commands — /help.",
  },

  // ── Out-of-scope content: long audio/video (R22.3) ───────────────────────
  out_of_scope: {
    ru: "Я не смотрю весь ролик как человек. Если Telegram даёт кадр-превью, я проверяю его автоматически; если вы видите это сообщение — кадра, текста или ссылки не хватило.\n\nЧто прислать вместо этого:\n• ссылку из описания, комментария или кнопки;\n• скрин кадра, где видны QR, username, реквизиты или обещание;\n• короткий голос или аудиофайл до 60 секунд отдельным сообщением;\n• текст: что обещают и что просят сделать.\n\nЕсли в видео про ставки, крипту, «гарантированный доход», APK или вход по QR — не платите и не вводите данные, пока не проверим.",
    uz: "Men rolikni odamdek boshidan oxirigacha ko'ra olmayman. Agar Telegram kadr-preview bersa, uni avtomatik tekshiraman; agar shu xabar chiqsa — kadr, matn yoki havola yetarli bo'lmadi.\n\nBuning o'rniga yuboring:\n• tavsif, izoh yoki tugmadagi havola;\n• QR, username, rekvizit yoki va'da ko'ringan kadr skrinshoti;\n• 60 soniyagacha qisqa ovoz/audio alohida xabar sifatida;\n• matn: nima va'da qilishdi va nima qilishni so'rashdi.\n\nVideoda stavka, kripto, «kafolatlangan daromad», APK yoki QR orqali kirish bo'lsa — tekshirmaguncha pul to'lamang va ma'lumot kiritmang.",
    en: "I cannot watch a full video like a person. If Telegram provides a preview frame, I check it automatically; if you see this message, the frame, text, or link was not enough.\n\nSend one of these instead:\n• the link from the description, comment, or button;\n• a screenshot frame with a QR, username, payment details, or promise;\n• a short voice/audio message up to 60 seconds as a separate message;\n• a short text: what they promise and what they ask you to do.\n\nIf the video mentions betting, crypto, “guaranteed income”, APKs, or QR login, do not pay or enter data before we check it.",
  },
  media_capture_help: {
    ru: "📸 Как прислать видео на проверку\n\nЯ могу проверить видимый кадр-превью, но не весь ролик. Чтобы вывод был точнее:\n• поставьте видео на паузу и пришлите скрин кадра с QR, username, ссылкой, реквизитами или обещанием дохода;\n• скопируйте ссылку из описания, комментария или кнопки под видео;\n• коротко напишите: что обещают и что просят сделать — оплатить, подписаться, ввести код, карту или установить приложение;\n• если это речь — отправьте короткое голосовое/аудио до 60 секунд отдельным сообщением.\n\nДо проверки не платите за «прогнозы», VIP-доступ, крипто-доход и не вводите коды/данные карты.",
    uz: "📸 Videoni tekshirish uchun qanday yuborish kerak\n\nMen ko'rinadigan preview-kadrni tekshira olaman, lekin butun rolikni emas. Aniqlik uchun:\n• videoni pauza qiling va QR, username, havola, rekvizit yoki daromad va'dasi ko'ringan kadr skrinini yuboring;\n• tavsif, izoh yoki video ostidagi tugmadan havolani ko'chiring;\n• qisqa yozing: nima va'da qilishdi va nima so'rashyapti — to'lov, obuna, kod, karta yoki ilova o'rnatish;\n• agar bu nutq bo'lsa — 60 soniyagacha qisqa ovoz/audio alohida xabar sifatida yuboring.\n\nTekshirmaguncha «prognoz», VIP kirish, kripto daromad uchun pul to'lamang va kod/karta ma'lumotlarini kiritmang.",
    en: "📸 How to send a video for checking\n\nI can check the visible preview frame, but not the whole clip. For a more precise result:\n• pause the video and send a screenshot frame with a QR, username, link, payment details, or income promise;\n• copy the link from the description, comment, or button under the video;\n• briefly write what they promise and what they ask you to do: pay, subscribe, enter a code/card, or install an app;\n• if it is speech, send a short voice/audio message up to 60 seconds separately.\n\nBefore checking, do not pay for predictions, VIP access, crypto income, or enter codes/card data.",
  },
  btn_image_triage_gift: {
    ru: "NFT/Stars/подарок",
    uz: "NFT/Stars/sovg'a",
    en: "NFT/Stars/gift",
  },
  btn_image_triage_casino: {
    ru: "Казино/фриспины",
    uz: "Kazino/frispin",
    en: "Casino/free spins",
  },
  btn_image_triage_wallet: {
    ru: "TON/Wallet",
    uz: "TON/Hamyon",
    en: "TON/Wallet",
  },
  btn_image_triage_bank: {
    ru: "Банк/код",
    uz: "Bank/kod",
    en: "Bank/code",
  },
  btn_image_triage_telegram_account: {
    ru: "Telegram аккаунт",
    uz: "Telegram akkaunt",
    en: "Telegram account",
  },
  btn_image_triage_telegram_profile: {
    ru: "Профиль/чат",
    uz: "Profil/chat",
    en: "Profile/chat",
  },
  btn_image_triage_qr_menu: {
    ru: "Меню/QR",
    uz: "Menyu/QR",
    en: "Menu/QR",
  },
  image_triage_gift: {
    ru: "🎁 Подарок, NFT, Stars или розыгрыш\n\nПриманка: подарок, бонус или шанс выиграть. Риск начинается, если дальше просят капчу, реакции, wallet, комиссию или код.\n\nБезопасный шаг: ничего не вводите и не подключайте. Пришлите ссылку или скрин следующего экрана.",
    uz: "🎁 Sovg'a, NFT, Stars yoki o'yin\n\nTuzoq: sovg'a, bonus yoki yutuq imkoniyati. Keyin captcha, reaksiya, wallet, komissiya yoki kod so'ralsa — xavf boshlanadi.\n\nXavfsiz qadam: hech narsa kiritmang va wallet ulamang. Havola yoki keyingi ekran skrinini yuboring.",
    en: "🎁 Gift, NFT, Stars, or giveaway\n\nHook: a gift, bonus, or chance to win. Risk starts if the next step asks for captcha, reactions, wallet connection, a fee, or a code.\n\nSafe step: enter nothing and connect no wallet. Send the link or the next-screen screenshot.",
  },
  image_triage_casino: {
    ru: "🎰 Казино, ставки, фриспины или VIP-прогноз\n\nПриманка: «бонус», «100 фриспинов», «прогноз бесплатно». Цель часто одна: депозит, платный доступ, карта или код.\n\nБезопасный шаг: не пополняйте баланс и не платите за доступ. Пришлите ссылку/username или условия.",
    uz: "🎰 Kazino, stavka, frispin yoki VIP prognoz\n\nTuzoq: «bonus», «100 frispin», «bepul prognoz». Maqsad ko'pincha depozit, pulli kirish, karta yoki kod.\n\nXavfsiz qadam: balans to'ldirmang va kirish uchun pul to'lamang. Havola/username yoki shartlarni yuboring.",
    en: "🎰 Casino, betting, free spins, or VIP prediction\n\nHook: “bonus”, “100 free spins”, or “free prediction”. The goal is often deposit, paid access, card data, or a code.\n\nSafe step: do not top up or pay for access. Send the link/username or terms.",
  },
  image_triage_wallet: {
    ru: "💼 TON, wallet, DeFi или токены\n\nПриманка: airdrop, battery, fee, срочность или «обновление». Цель может быть wallet connect, подпись транзакции, seed phrase или top up.\n\nБезопасный шаг: не подключайте кошелёк и ничего не подписывайте. Пришлите ссылку кнопки.",
    uz: "💼 TON, wallet, DeFi yoki tokenlar\n\nTuzoq: airdrop, battery, fee, shoshilinchlik yoki «yangilanish». Maqsad wallet connect, tranzaksiya imzosi, seed phrase yoki top up bo'lishi mumkin.\n\nXavfsiz qadam: wallet ulamang va hech narsa imzolamang. Tugma havolasini yuboring.",
    en: "💼 TON, wallet, DeFi, or tokens\n\nHook: airdrop, battery, fee, urgency, or an “update”. The goal may be wallet connect, transaction signature, seed phrase, or top up.\n\nSafe step: do not connect a wallet or sign anything. Send the button link.",
  },
  image_triage_bank: {
    ru: "🏦 Банк, код, карта или APK\n\nОпасно, если просят SMS-код, PIN, CVV, пароль, карту, APK или «защитное приложение». Банк не просит это в Telegram.\n\nБезопасный шаг: ничего не отправляйте. Если уже ввели код/карту или APK — нажмите /panic.",
    uz: "🏦 Bank, kod, karta yoki APK\n\nSMS-kod, PIN, CVV, parol, karta, APK yoki «xavfsizlik ilovasi» so'ralsa — xavfli. Bank Telegram orqali buni so'ramaydi.\n\nXavfsiz qadam: hech narsa yubormang. Kod/karta kiritgan yoki APK o'rnatgan bo'lsangiz — /panic ni bosing.",
    en: "🏦 Bank, code, card, or APK\n\nDanger: SMS code, PIN, CVV, password, card data, APK, or “security app”. Banks do not ask for this through Telegram.\n\nSafe step: send nothing. If you already entered a code/card or installed an APK, use /panic.",
  },
  image_triage_telegram_account: {
    ru: "🔐 Telegram аккаунт: проверка, удаление или блокировка\n\nЕсли на скрине пугают удалением, заморозкой, «проверкой», галочкой Telegram, кнопкой «Отмена/Запустить» или ведут в бот/по ссылке — это похоже на угон аккаунта.\n\nБезопасный шаг: не нажимайте кнопку и не вводите код. Откройте Telegram сами: Настройки → Устройства, завершите чужие сеансы и включите двухэтапную защиту.",
    uz: "🔐 Telegram akkaunt: tekshiruv, o'chirish yoki bloklash\n\nSkrinda o'chirish, muzlatish, «tekshiruv», Telegram belgisi, «Bekor qilish/Boshlash» tugmasi yoki bot/havola orqali kirish bo'lsa — bu akkauntni o'g'irlashga o'xshaydi.\n\nXavfsiz qadam: tugmani bosmang va kod kiritmang. Telegramni o'zingiz oching: Sozlamalar → Qurilmalar, begona seanslarni yoping va ikki bosqichli himoyani yoqing.",
    en: "🔐 Telegram account: verification, deletion, or block\n\nIf the screen scares you with deletion, freezing, “verification”, a Telegram checkmark, a “Cancel/Start” button, or sends you to a bot/link, it looks like account-takeover phishing.\n\nSafe step: do not tap the button or enter a code. Open Telegram yourself: Settings → Devices, end unknown sessions, and enable two-step verification.",
  },
  image_triage_telegram_profile: {
    ru: "👤 Профиль или чат Telegram\n\nПо одному скрину профиля я не могу честно сказать, кто это. Поля вроде «не в контактах», страны телефона или «не официальный аккаунт» — это подсказки, но не доказательство мошенничества.\n\nВажнее просьба: код, деньги, карта, APK, ссылка/QR или срочность. Пришлите сообщение, следующий экран или коротко напишите, что человек просит сделать.",
    uz: "👤 Telegram profili yoki chat\n\nFaqat profil skriniga qarab bu kimligini aniq ayta olmayman. «Kontaktlarda yo'q», telefon mamlakati yoki «rasmiy akkaunt emas» kabi belgilar yordam beradi, lekin firibgarlik isboti emas.\n\nMuhimi — nima so'rashyapti: kod, pul, karta, APK, havola/QR yoki shoshirish. Xabarni, keyingi ekranni yoki odam nima qilishni so'raganini qisqa yuboring.",
    en: "👤 Telegram profile or chat\n\nFrom one profile screenshot, I cannot honestly say who this is. Fields like “not in contacts”, phone country, or “not official account” are clues, not proof of fraud.\n\nWhat matters is the request: code, money, card data, APK, link/QR, or urgency. Send the message, the next screen, or briefly write what they ask you to do.",
  },
  image_triage_qr_menu: {
    ru: "🍽 Меню, ресторанный QR или информационный QR\n\nСам QR обычно не скам: он может открыть меню, акцию или бронирование. Риск появляется после перехода, если просят оплату, Telegram-вход, SMS-код, карту или APK.\n\nБезопасный шаг: проверьте адрес страницы. Если просят данные — пришлите адрес или следующий скрин.",
    uz: "🍽 Menyu, restoran QR yoki ma'lumot QR\n\nQRning o'zi odatda firibgarlik emas: u menyu, aksiya yoki bron sahifasini ochishi mumkin. Xavf keyin to'lov, Telegram login, SMS-kod, karta yoki APK so'ralganda boshlanadi.\n\nXavfsiz qadam: sahifa manzilini tekshiring. Ma'lumot so'ralsa, manzil yoki keyingi skrinni yuboring.",
    en: "🍽 Menu, restaurant QR, or informational QR\n\nA QR alone is usually not a scam: it may open a menu, promo, or booking page. Risk starts after opening if it asks for payment, Telegram login, SMS code, card data, or APK.\n\nSafe step: check the page address. If it asks for data, send the address or next screenshot.",
  },

  // ── Document/APK safety response ──────────────────────────────────────────
  document_safety: {
    ru: "⚠️ Файлы (APK, документы) не скачиваются и не анализируются ботом.\n\nДля вашей безопасности Ishonch Guard не открывает и не сохраняет такие файлы. Если вам прислали APK от имени банка, оператора или «безопасности» — это сильный признак мошенничества.\n\nЧто делать:\n• Не устанавливайте файл\n• Удалите его\n• Не давайте приложению доступ к SMS, уведомлениям или контактам\n• Если уже установили — отправьте /panic и выберите «Установил APK»",
    uz: "⚠️ Fayllar (APK, hujjatlar) bot tomonidan yuklanmaydi va tahlil qilinmaydi.\n\nXavfsizligingiz uchun Ishonch Guard bunday fayllarni ochmaydi va saqlamaydi. Agar sizga bank, operator yoki «xavfsizlik xizmati» nomidan APK yuborishgan bo'lsa — bu firibgarlik belgisi.\n\nNima qilish kerak:\n• Faylni o'rnatmang\n• Uni o'chirib tashlang\n• Ilovaga SMS, bildirishnomalar yoki kontaktlarga ruxsat bermang\n• Agar allaqachon o'rnatgan bo'lsangiz — /panic yuboring va «APK o'rnatdim» ni tanlang",
    en: '⚠️ Files (APK, documents) are not downloaded or analyzed by the bot.\n\nFor your safety, Ishonch Guard does not open or save such files. If someone sent you an APK on behalf of a bank, operator or "security service" — this is a strong sign of fraud.\n\nWhat to do:\n• Do not install the file\n• Delete it\n• Do not grant the app access to SMS, notifications or contacts\n• If you already installed it — send /panic and choose "Installed APK"',
  },

  // ── Unknown command (R16.2) ───────────────────────────────────────────────
  unknown_command: {
    ru: "Не знаю такой команды. Список команд — /help.",
    uz: "Bunday buyruqni bilmayman. Buyruqlar ro‘yxati — /help.",
    en: "I don’t know that command. See the list of commands — /help.",
  },

  // ── Generic error (R11.3) ─────────────────────────────────────────────────
  generic_error: {
    ru: "Что-то пошло не так. Попробуйте, пожалуйста, ещё раз.",
    uz: "Nimadir xato ketdi. Iltimos, qayta urinib ko‘ring.",
    en: "Something went wrong. Please try again.",
  },

  // ── Inline button labels (R1.1, R4.6, R20.3, R6.3) ────────────────────────
  btn_report: {
    ru: "Сообщить",
    uz: "Xabar berish",
    en: "Report",
  },
  btn_check_another: {
    ru: "Новая проверка",
    uz: "Yangi tekshiruv",
    en: "New check",
  },
  btn_conversation_analyze: {
    ru: "Анализировать",
    uz: "Tahlil qilish",
    en: "Analyze",
  },
  btn_conversation_cancel: {
    ru: "Отмена",
    uz: "Bekor qilish",
    en: "Cancel",
  },
  btn_media_provider_consent_image: {
    ru: "Разрешить: одно фото",
    uz: "Ruxsat: bitta rasm",
    en: "Allow one image",
  },
  btn_media_provider_consent_report_image: {
    ru: "Разрешить: один скриншот",
    uz: "Ruxsat: bitta skrinshot",
    en: "Allow one screenshot",
  },
  btn_media_provider_consent_voice: {
    ru: "Разрешить: одно голосовое",
    uz: "Ruxsat: bitta ovozli xabar",
    en: "Allow one voice message",
  },
  btn_media_provider_consent_cancel: {
    ru: "Отмена — отправлю текст",
    uz: "Bekor qilish — matn yuboraman",
    en: "Cancel — I will send text",
  },
  btn_emergency: {
    ru: "Срочная помощь",
    uz: "Shoshilinch yordam",
    en: "Urgent help",
  },
  btn_skip: {
    ru: "Пропустить",
    uz: "O‘tkazib yuborish",
    en: "Skip",
  },
  btn_report_no_value: {
    ru: "Нет номера/ссылки",
    uz: "Raqam/havola yo'q",
    en: "No number/link",
  },
  btn_report_retry: {
    ru: "Повторить отправку",
    uz: "Qayta yuborish",
    en: "Retry submit",
  },
  btn_media_tips: {
    ru: "Что прислать?",
    uz: "Nima yuborish?",
    en: "What to send?",
  },
  // Language buttons keep the language’s own name in every locale (like LANGS in i18n.ts).
  btn_lang_ru: {
    ru: "Русский",
    uz: "Русский",
    en: "Русский",
  },
  btn_lang_uz: {
    ru: "O‘zbekcha",
    uz: "O‘zbekcha",
    en: "O‘zbekcha",
  },
  btn_lang_en: {
    ru: "English",
    uz: "English",
    en: "English",
  },

  // ── Verified contacts (D-011) ─────────────────────────────────────────────
  verified_match: {
    ru: "✅ Есть точное совпадение в официальном справочнике: {org}.",
    uz: "✅ Rasmiy ma'lumotnomada aniq moslik bor: {org}.",
    en: "✅ Exact match in the official directory: {org}.",
  },
  verified_directory_details: {
    ru: "Контакт: {contact}. Назначение: {description}. Проверка: {level}.",
    uz: "Kontakt: {contact}. Vazifasi: {description}. Tekshiruv: {level}.",
    en: "Contact: {contact}. Used for: {description}. Verification: {level}.",
  },
  verified_level_high: {
    ru: "высокая",
    uz: "yuqori",
    en: "high",
  },
  verified_level_medium: {
    ru: "средняя",
    uz: "o'rta",
    en: "medium",
  },
  verified_spoofing_warning: {
    ru: "⚠️ Важно: это не доказывает, что входящий звонок безопасен. Номер на экране могут подменить. Если просят код, карту, приложение или перевод — положите трубку и перезвоните сами.",
    uz: "⚠️ Muhim: bu kiruvchi qo'ng'iroq xavfsizligini isbotlamaydi. Ekrandagi raqam soxtalashtirilishi mumkin. Kod, karta, ilova yoki pul so'rashsa — go'shakni qo'ying va o'zingiz qayta qo'ng'iroq qiling.",
    en: "⚠️ Important: this does not prove an incoming call is safe. Caller ID can be spoofed. If they ask for a code, card, app or transfer — hang up and call back yourself.",
  },
  verified_with_danger: {
    ru: "🚨 Номер похож на официальный контакт ({org}), но сообщение содержит опасные признаки. Даже официальный номер на экране может быть подменён. Не выполняйте инструкции и свяжитесь с организацией самостоятельно.",
    uz: "🚨 Raqam rasmiy kontaktga ({org}) o'xshaydi, lekin xabarda xavfli belgilar bor. Hatto rasmiy raqam ham soxta bo'lishi mumkin. Ko'rsatmalarni bajarmang va tashkilotga o'zingiz murojaat qiling.",
    en: "🚨 Number resembles an official contact ({org}), but the message contains dangerous signals. Even an official number on screen can be spoofed. Do not follow the instructions — contact the organization yourself.",
  },

  // ── Quick action buttons (welcome screen & «More sections» submenu) ───────
  btn_quick_check: {
    ru: "Проверить сообщение",
    uz: "Xabarni tekshirish",
    en: "Check a message",
  },
  btn_quick_conversation: {
    ru: "Разбор переписки",
    uz: "Yozishma tahlili",
    en: "Check a chat",
  },
  btn_quick_report: {
    ru: "Сообщить о случае",
    uz: "Holatni yuborish",
    en: "Report case",
  },
  btn_quick_panic: {
    ru: "Срочная помощь",
    uz: "Shoshilinch yordam",
    en: "Urgent help",
  },
  btn_live_call_now: {
    ru: "Мне сейчас звонят",
    uz: "Hozir qo‘ng‘iroq qilishyapti",
    en: "Someone is calling me now",
  },
  btn_more_sections: {
    ru: "Все разделы",
    uz: "Barcha bo‘limlar",
    en: "All sections",
  },
  btn_menu_back: {
    ru: "← Назад",
    uz: "← Orqaga",
    en: "← Back",
  },
  btn_quick_safety: {
    ru: "Правила",
    uz: "Qoidalar",
    en: "Safety",
  },
  btn_quick_lang: {
    ru: "Язык / Til",
    uz: "Til / Язык",
    en: "Language / Til",
  },
  btn_quick_how: {
    ru: "Что умеет бот",
    uz: "Bot nimalar qila oladi",
    en: "What the bot can do",
  },
  btn_quick_digest: {
    ru: "Схемы недели",
    uz: "Haftalik sxemalar",
    en: "Weekly scams",
  },
  btn_quick_trainer: {
    ru: "Тренажёр",
    uz: "Trener",
    en: "Trainer",
  },

  // ── Live call copilot (Sprint 3.1) ────────────────────────────────────────
  live_call_header: {
    ru: "📞 Похоже, звонок рискованный.\n\nГлавное сейчас — завершить разговор. Не спорьте и не отвечайте на вопросы.",
    uz: "📞 Qo'ng'iroq xavfli bo'lishi mumkin.\n\nHozir eng muhimi — suhbatni tugatish. Tortishmang va savollarga javob bermang.",
    en: "📞 This call may be risky.\n\nThe safe move is to end it now. Do not argue or answer questions.",
  },
  live_call_hangup: {
    ru: "Скажите одну фразу: «Я перезвоню по официальному номеру.»\n\nПоложите трубку и нажмите «✅ Я положил трубку».\n\nКод, PIN, CVV, пароль и данные карты не называйте.",
    uz: "Bitta jumla ayting: «Rasmiy raqamga o'zim qo'ng'iroq qilaman.»\n\nGo'shakni qo'ying va «✅ Go'shakni qo'ydim» tugmasini bosing.\n\nKod, PIN, CVV, parol va karta ma'lumotini aytmang.",
    en: "Say one sentence: “I will call back myself using the official number.”\n\nHang up and tap “✅ I hung up”.\n\nDo not share codes, PIN, CVV, passwords, or card data.",
  },
  live_call_what_to_say: {
    ru: "💬 Прочитайте и завершите звонок:\n\n«Я не обсуждаю деньги, коды и карты по входящему звонку. Я перезвоню по официальному номеру.»\n\nНе объясняйте причину — просто положите трубку.",
    uz: "💬 O'qing va qo'ng'iroqni tugating:\n\n«Kiruvchi qo'ng'iroqda pul, kod va kartani muhokama qilmayman. Rasmiy raqamga o'zim qo'ng'iroq qilaman.»\n\nSabab tushuntirmang — go'shakni qo'ying.",
    en: "💬 Read this and end the call:\n\n“I do not discuss money, codes, or cards on an incoming call. I will call back myself using the official number.”\n\nDo not explain — just hang up.",
  },
  live_call_tell_family: {
    ru: "👪 Позовите близкого как помощника, не как судью.\n\nСкопируйте или прочитайте ему:\n«Мне сейчас звонили от имени банка/службы поддержки и торопили. Я волнуюсь. Побудь со мной 5 минут и помоги набрать официальный номер банка.»\n\nНе пересылайте SMS-код, PIN, CVV, пароль или фото карты. Близкому можно показать переписку без кодов.",
    uz: "👪 Yaqiningizni yordamchi sifatida chaqiring.\n\nUnga shuni o'qing yoki yuboring:\n«Menga bank/qo'llab-quvvatlash nomidan qo'ng'iroq qilishdi va shoshirishdi. Hayajondaman. 5 daqiqa yonimda bo'lib, bankning rasmiy raqamini topishga yordam bering.»\n\nSMS-kod, PIN, CVV, parol yoki karta rasmini yubormang. Yozishmani kodlarsiz ko'rsatish mumkin.",
    en: "👪 Call someone trusted as a helper, not as a judge.\n\nRead or send them this:\n“Someone called claiming to be my bank/support and rushed me. I am worried. Please stay with me for 5 minutes and help me call the bank using an official number.”\n\nDo not forward SMS codes, PINs, CVVs, passwords, or card photos. You can show the chat without codes.",
  },
  btn_live_hangup: {
    ru: "Я положил трубку",
    uz: "Go'shakni qo'ydim",
    en: "I hung up",
  },
  btn_live_what_to_say: {
    ru: "\u{1F4AC} \u0427\u0442\u043E \u0441\u043A\u0430\u0437\u0430\u0442\u044C?",
    uz: "\u{1F4AC} Nima deyish?",
    en: "\u{1F4AC} What to say?",
  },
  btn_live_call_bank: {
    ru: "\u{1F4DE} \u041F\u043E\u0437\u0432\u043E\u043D\u0438\u0442\u044C \u0432 \u0431\u0430\u043D\u043A",
    uz: "\u{1F4DE} Bankka qo'ng'iroq",
    en: "\u{1F4DE} Call the bank",
  },
  btn_live_sent_code: {
    ru: "Передал код банка",
    uz: "Bank kodini aytdim",
    en: "Shared bank code",
  },
  btn_live_tell_family: {
    ru: "Позвать близкого",
    uz: "Yaqinni chaqirish",
    en: "Alert family",
  },

  // ── "Why" explanation button (Sprint 3.5) ─────────────────────────────────
  btn_why: {
    ru: "Почему так?",
    uz: "Nima uchun?",
    en: "Why?",
  },
  btn_explain_simple: {
    ru: "Простыми словами",
    uz: "Oddiy tilda",
    en: "In plain language",
  },
  why_explanation: {
    ru: "Как я проверяю\n\nЯ не угадываю и не называю людей мошенниками без оснований. Я ищу конкретные признаки риска:\n\n1. Просят SMS-код, PIN, CVV или пароль.\n2. Просят установить APK или «безопасное приложение».\n3. Торопят, пугают или говорят «не кладите трубку».\n4. Представляются банком, госорганом или службой поддержки.\n5. Просят перевести деньги, перейти по ссылке или подтвердить вход.\n\nЕсли признаков мало, я попрошу больше контекста. Даже официальный номер на экране может быть подменён — при сомнении лучше завершить разговор и позвонить самому.\n\n🔒 Ваши данные не сохраняются в открытом виде.",
    uz: "Qanday tekshiraman\n\nMen taxmin qilmayman va asossiz hech kimni firibgar deb aytmayman. Men aniq xavf belgilarini qidiraman:\n\n1. SMS-kod, PIN, CVV yoki parol so'rashyapti.\n2. APK yoki «xavfsiz ilova» o'rnatishni aytishyapti.\n3. Shoshiltiradi, qo'rqitadi yoki «go'shakni qo'ymang» deydi.\n4. Bank, davlat idorasi yoki qo'llab-quvvatlash xizmati nomidan yozadi.\n5. Pul o'tkazish, havolaga kirish yoki loginni tasdiqlashni so'raydi.\n\nBelgilar kam bo'lsa, men ko'proq kontekst so'rayman. Ekrandagi rasmiy raqam ham soxtalashtirilishi mumkin — shubhada suhbatni tugating va o'zingiz qo'ng'iroq qiling.\n\n🔒 Ma'lumotlaringiz ochiq holda saqlanmaydi.",
    en: "How I check\n\nI don't guess and I don't call people scammers without reason. I look for concrete risk signs:\n\n1. Asking for an SMS code, PIN, CVV, or password.\n2. Asking you to install an APK or a “secure app”.\n3. Rushing you, scaring you, or saying “don't hang up”.\n4. Claiming to be a bank, government agency, or support team.\n5. Asking you to transfer money, open a link, or confirm a login.\n\nIf signs are scarce, I ask for more context. Even an official-looking caller ID can be spoofed — when in doubt, hang up and call back yourself.\n\n🔒 Your data is not stored in plain form.",
  },

  // ── Share advice + elder hints (Sprint 3.3 / 3.6) ────────────────────────
  btn_share_advice: {
    ru: "Текст для близкого",
    uz: "Yaqin uchun matn",
    en: "Text for family",
  },
  share_advice_text: {
    ru: "Сообщение от Ishonch Guard\n\nВам прислали подозрительное сообщение. Пожалуйста:\n• Не отправляйте SMS-коды\n• Не устанавливайте приложения\n• Не переводите деньги\n\nПоложите трубку и позвоните в банк сами по номеру с карты.\n\nПроверить: @{bot}",
    uz: "Ishonch Guard xabari\n\nSizga shubhali xabar keldi. Iltimos:\n• SMS-kodlarni yubormang\n• Ilovalar o'rnatmang\n• Pul o'tkazmang\n\nGo'shakni qo'ying va bankka kartadagi raqam orqali o'zingiz qo'ng'iroq qiling.\n\nTekshirish: @{bot}",
    en: "Message from Ishonch Guard\n\nYou received a suspicious message. Please:\n• Don't send SMS codes\n• Don't install apps\n• Don't transfer money\n\nHang up and call the bank yourself using the number on your card.\n\nCheck: @{bot}",
  },

  // ── Family Shield v1 ─────────────────────────────────────────────────────
  btn_quick_family: {
    ru: "Близкий рядом",
    uz: "Yaqin kishi",
    en: "Trusted helper",
  },
  btn_notify_trusted: {
    ru: "Позвать близкого",
    uz: "Yaqinni chaqirish",
    en: "Alert family",
  },
  family_btn_create_invite: {
    ru: "Создать приглашение",
    uz: "Taklif yaratish",
    en: "Create invite",
  },
  family_btn_open_invite: {
    ru: "Отправить в чат близкого",
    uz: "Yaqin kishiga yuborish",
    en: "Send invite to trusted person",
  },
  family_btn_notify: {
    ru: "Позвать близкого",
    uz: "Yaqinni chaqirish",
    en: "Alert family",
  },
  family_btn_pin_shortcut: {
    ru: "Закрепить «Позвать» наверху",
    uz: "«Chaqirish»ni mahkamlash",
    en: "Pin “Alert now” at the top",
  },
  family_btn_unpin_shortcut: {
    ru: "Открепить кнопку",
    uz: "Tugmani yechish",
    en: "Unpin button",
  },
  family_btn_pin_call: {
    ru: "Позвать",
    uz: "Chaqirish",
    en: "Alert now",
  },
  family_pinned_card_text: {
    ru: "Близкий рядом · нужна помощь?\n\nЕсли сомневаетесь или вам звонят — нажмите кнопку ниже, чтобы позвать близкого.",
    uz: "Yaqin kishi · yordam kerakmi?\n\nShubhalansangiz yoki hozir qo‘ng‘iroq qilishayotgan bo‘lsa, pastdagi tugmani bosing.",
    en: "Trusted helper · need help?\n\nIf you are unsure or on a suspicious call, tap the button below to alert your trusted contact.",
  },
  family_pin_ok: {
    ru: "Готово: карточка «Позвать» закреплена вверху чата. Если передумаете — можно открепить кнопкой ниже.",
    uz: "Tayyor: «Chaqirish» kartasi chat yuqorisiga mahkamlandi. Fikringiz o‘zgarsa, pastdagi tugma bilan yechishingiz mumkin.",
    en: "Done: the “Alert now” card is pinned at the top of this chat. You can unpin it any time below.",
  },
  family_pin_failed: {
    ru: "Не удалось закрепить сообщение наверху чата. Кнопка «Позвать близкого» всё равно доступна в карточке выше и в разделе «Близкий рядом».",
    uz: "Xabarni chat yuqorisiga mahkamlab bo‘lmadi. «Yaqinni chaqirish» tugmasi yuqoridagi kartada va «Yaqin kishi» bo‘limida baribir ishlaydi.",
    en: "Could not pin the message at the top of the chat. The “Notify trusted person” button is still available above and in “Trusted helper”.",
  },
  family_unpin_ok: {
    ru: "Закреплённая карточка снята.",
    uz: "Mahkamlangan karta yechildi.",
    en: "Pinned card removed.",
  },
  family_unpin_failed: {
    ru: "Не удалось снять закреплённую карточку. Вы можете открепить её вручную вверху чата.",
    uz: "Mahkamlangan kartani yechib bo‘lmadi. Uni chat yuqorisidan qo‘lda yechishingiz mumkin.",
    en: "Could not unpin the card. You can unpin it manually from the top bar.",
  },
  family_btn_codeword: {
    ru: "Памятка: кодовое слово",
    uz: "Eslatma: maxfiy so'z",
    en: "Guide: family code word",
  },
  family_btn_revoke: {
    ru: "Отключить связь",
    uz: "Aloqani o'chirish",
    en: "Disable link",
  },
  family_btn_guardian_auto_enable: {
    ru: "Авто-сигнал при опасности",
    uz: "Xavf bo'lganda avto-signal",
    en: "Auto-alert on high risk",
  },
  family_btn_guardian_auto_disable: {
    ru: "Только когда я позову сам",
    uz: "Faqat o'zim chaqirganimda",
    en: "Only when I ask for help",
  },
  family_btn_trusted_auto_enable: {
    ru: "Авто-сигнал при опасности",
    uz: "Xavf bo'lganda avto-signal",
    en: "Auto-alert on high risk",
  },
  family_btn_trusted_auto_disable: {
    ru: "Только когда близкий позовёт сам",
    uz: "Faqat yaqinim o'zi chaqirganda",
    en: "Only when they ask for help",
  },
  family_btn_trusted_stop_alerts: {
    ru: "Отключить связь с близким",
    uz: "Yaqin kishi bilan aloqani o'chirish",
    en: "Disconnect trusted link",
  },
  family_btn_trusted_ack: {
    ru: "Я помогу сейчас",
    uz: "Hozir yordam beraman",
    en: "I will help now",
  },
  family_menu_text: {
    ru: "Близкий рядом\n\nСоздайте приглашение для человека, которому доверяете. Когда он примет его, вы сможете позвать его одной кнопкой.",
    uz: "Yaqin kishi\n\nIshonadigan insoningiz uchun taklif yarating. U taklifni qabul qilgach, uni bir tugma bilan yordamga chaqira olasiz.",
    en: "Trusted helper\n\nCreate an invitation for someone you trust. Once they accept, you can ask them for help with one tap.",
  },
  family_pending_menu: {
    ru: "Приглашение ещё не принято\n\nОтправьте близкому ссылку из сообщения «Приглашение создано». Если ссылка потерялась, создайте новую — прежняя перестанет работать.",
    uz: "Taklif hali qabul qilinmagan\n\n«Taklif tayyor» xabaridagi havolani yaqin kishingizga yuboring. Havola yo‘qolgan bo‘lsa, yangisini yarating. Eski havola ishlamay qoladi.",
    en: "Invitation not yet accepted\n\nSend the link from the “Invitation ready” message. If you lost it, create a new invitation. The old link will stop working.",
  },
  family_replace_invite: {
    ru: "Создать новую ссылку",
    uz: "Yangi havola yaratish",
    en: "Create a new link",
  },
  family_linked_menu: {
    ru: "Близкий подключён\n\nЕсли нужна помощь, нажмите «Позвать близкого». Ему придёт короткая просьба связаться с вами.",
    uz: "Yaqin kishi ulangan\n\nYordam kerak bo‘lsa, yaqin kishingizni chaqiring. Unga siz bilan bog‘lanishni so‘rab qisqa xabar boradi.",
    en: "Trusted helper connected\n\nIf you need help, notify your trusted person. They will get a short message asking them to contact you.",
  },
  family_privacy_note: {
    ru: "Текст проверок, коды и скриншоты остаются в этом чате. Авто-сигналы (автоматическая просьба позвонить при опасной проверке или срочной ситуации) включаются только с согласия вас обоих.",
    uz: "Tekshiruv matni, kodlar va skrinshotlar yaqin kishingizga yuborilmaydi. Avto-signallar (xavfli tekshiruv yoki shoshilinch holatda qo'ng'iroq qilish haqida avtomatik xabar) faqat ikkalangiz rozi bo'lsangiz yoqiladi.",
    en: "Your helper never receives the text you check, codes, or screenshots. Automatic alerts (an automatic request to call on a high-risk check or urgent situation) require consent from both of you.",
  },
  family_codeword_guide: {
    ru: "Семейное кодовое слово\n\nЗащита от звонков и голосовых, где мошенник говорит голосом вашего близкого.\n\nКак договориться:\n1. Выберите короткую фразу, которую нельзя угадать из соцсетей.\n2. Обсудите её лично или по сохранённому номеру.\n3. Не пишите кодовое слово в бот, чат, заметки или SMS.\n4. Если просят деньги или код — завершите разговор, перезвоните по сохранённому номеру и спросите кодовое слово или личный вопрос.\n\nЕсли человек злится, торопит или запрещает перезванивать — это явный признак обмана. Не отправляйте деньги и коды, пока сами не убедитесь, что это ваш близкий.",
    uz: "Oilaviy maxfiy so'z\n\nYaqin insoningiz ovozida kelgan soxta qo'ng'iroq yoki audio xabarlardan himoya.\n\nQanday kelishish kerak:\n1. Ijtimoiy tarmoqlardan topib bo'lmaydigan qisqa iborani tanlang.\n2. Uni yuzma-yuz yoki saqlangan raqam orqali kelishib oling.\n3. Maxfiy so'zni botga, chatga, eslatmaga yoki SMSga yozmang.\n4. Pul yoki kod so'rashsa — suhbatni tugating, saqlangan raqamga qayta qo'ng'iroq qiling va maxfiy so'z yoki shaxsiy savolni so'rang.\n\nAgar odam jahli chiqsa, shoshirsa yoki qayta qo'ng'iroq qilishni taqiqlasa — bu aniq aldov belgisi. Bu rostdan ham yaqiningiz ekaniga o'zingiz ishonch hosil qilmaguncha pul va kod yubormang.",
    en: "Family code word\n\nProtection against calls or voice notes where a scammer imitates the voice of someone close to you.\n\nHow to agree on it:\n1. Choose a short phrase that cannot be guessed from social media.\n2. Discuss it in person or through a saved phone number.\n3. Do not write the code word in the bot, chat, notes, or SMS.\n4. If someone asks for money or a code, end the call, call back on the saved number, and ask the code word or a private question.\n\nIf the person gets angry, rushes you, or forbids calling back, that is a clear sign of a scam. Do not send money or codes until you confirm it is really them.",
  },
  family_invite_text: {
    ru: "Приглашение создано\n\nОтправьте ссылку близкому. Попросите его открыть бота и нажать Start.",
    uz: "Taklif tayyor\n\nHavolani yaqin kishingizga yuboring. Undan botni ochib, Start tugmasini bosishini so‘rang.",
    en: "Invitation ready\n\nSend the link to your trusted person. Ask them to open the bot and tap Start.",
  },
  family_already_linked: {
    ru: "Близкий уже подключён.\n\nЧтобы создать новое приглашение, сначала отключите текущую связь. Если ситуация срочная, можно сразу позвать подключённого близкого.",
    uz: "Yaqin inson allaqachon ulangan.\n\nYangi taklif yaratish uchun avval hozirgi aloqani o'chiring. Agar vaziyat shoshilinch bo'lsa, ulangan yaqin insonni hoziroq chaqirishingiz mumkin.",
    en: "A trusted person is already linked.\n\nTo create a new invite, disable the current link first. If this is urgent, you can notify the linked trusted person now.",
  },
  family_private_chat_only: {
    ru: "Семейный щит настраивается только в личном чате с ботом, чтобы не раскрыть приглашение в группе. Откройте бота в личных сообщениях и нажмите /family.",
    uz: "Oila qalqoni faqat bot bilan shaxsiy chatda sozlanadi, taklif guruhda ko'rinib qolmasligi uchun. Botni shaxsiy xabarlarda oching va /family bosing.",
    en: "Family Shield can be set up only in a private chat with the bot, so the invite is not exposed in a group. Open the bot privately and tap /family.",
  },
  family_accept_ok: {
    ru: "Вы стали доверенным контактом Ishonch Guard\n\nСейчас включены только сигналы по кнопке близкого — бот напишет вам, когда он сам нажмёт «Позвать близкого».\n\nАвтоматические сигналы выключены. Если вы оба разрешите их отдельно, бот сможет сам прислать вам просьбу позвонить близкому при проверке с высоким риском обмана или срочной финансовой ситуации (код, карта, перевод, подозрительный звонок) — даже если он не нажал кнопку.\n\nТекст проверок, личные данные, коды, ссылки, номера и скриншоты никогда не пересылаются.",
    uz: "Siz Ishonch Guard ishonchli kontakti bo'ldingiz\n\nHozir faqat yaqin inson tugmani bosganda signal keladi — u «Yaqinni chaqirish»ni bossa, bot sizga yozadi.\n\nAvtomatik signallar o'chirilgan. Ikkalangiz alohida ruxsat bersangiz, yaqiningiz yuqori firibgarlik xavfi bor xabarni tekshirganda yoki shoshilinch moliyaviy holatda (kod, karta, o'tkazma, shubhali qo'ng'iroq) bot sizga o'zi qo'ng'iroq qilishni so'rab yozadi — u tugmani bosmasa ham.\n\nTekshiruv matni, shaxsiy ma'lumotlar, kodlar, havolalar, raqamlar va skrinshotlar hech qachon yuborilmaydi.",
    en: "You are now an Ishonch Guard trusted contact\n\nOnly alerts requested with your trusted person's button are enabled now — the bot messages you when they tap “Notify trusted person”.\n\nAutomatic high-risk alerts are off. If both of you allow them separately, the bot can automatically ask you to call on a high-risk check or urgent financial situation (code, card, transfer, suspicious call) — even if they did not tap the button.\n\nChecked text, personal data, codes, links, phone numbers, and screenshots are never forwarded.",
  },
  family_guardian_linked: {
    ru: "Близкий подключён\n\nТеперь в срочной ситуации вы сможете позвать его одной кнопкой «Позвать близкого».\n\nАвтоматические сигналы при опасной проверке или срочной ситуации пока выключены — они включатся только после отдельного согласия вас обоих.",
    uz: "Yaqin inson ulandi\n\nEndi shoshilinch holatda uni «Yaqinni chaqirish» tugmasi bilan darhol chaqira olasiz.\n\nXavfli tekshiruv yoki shoshilinch holatda avtomatik signallar hozircha o'chirilgan — ular faqat ikkalangiz alohida rozilik berganingizdan keyin yoqiladi.",
    en: "Trusted person connected\n\nIn an emergency, you can now notify them with one tap using “Notify trusted person”.\n\nAutomatic alerts on high-risk checks or urgent situations are still off — they activate only after both of you consent separately.",
  },
  family_accept_invalid: {
    ru: "Ссылка приглашения недействительна или уже использована. Попросите создать новое приглашение через /family.",
    uz: "Taklif havolasi yaroqsiz yoki allaqachon ishlatilgan. /family orqali yangi taklif yaratishni so'rang.",
    en: "This invite link is invalid or already used. Ask them to create a new invite with /family.",
  },
  family_accept_expired: {
    ru: "Ссылка приглашения устарела. Попросите создать новое приглашение через /family.",
    uz: "Taklif havolasi eskirgan. /family orqali yangi taklif yaratishni so'rang.",
    en: "This invite link has expired. Ask them to create a new invite with /family.",
  },
  family_accept_self: {
    ru: "Вы открыли свою же ссылку, поэтому связь не включилась. Это приглашение должен открыть другой человек.\n\nВернитесь к сообщению с приглашением, нажмите «📤 Отправить в чат близкого» и выберите родственника или друга в Telegram.",
    uz: "Siz o'zingizning havolangizni ochdingiz, shuning uchun aloqa yoqilmadi. Bu taklifni boshqa inson ochishi kerak.\n\nTaklif xabariga qayting, «📤 Yaqin kishiga yuborish»ni bosing va Telegramda qarindosh yoki do'stingizni tanlang.",
    en: "You opened your own invite link, so the connection was not enabled. Another person must open this invite.\n\nGo back to the invite message, tap “📤 Send invite to trusted person”, and choose a relative or friend in Telegram.",
  },
  family_storage_error: {
    ru: "Семейный щит сейчас недоступен. Если нужна помощь, позвоните близкому сами. Можно сказать: «Побудь со мной, пожалуйста».",
    uz: "Oila qalqoni hozir ishlamayapti. Yordam kerak bo‘lsa, yaqiningizga o‘zingiz qo‘ng‘iroq qiling. «Iltimos, yonimda bo‘ling», desangiz bo‘ladi.",
    en: "Family Shield is unavailable. If you need help, call someone you trust yourself. You can say: “Please stay with me.”",
  },
  family_not_linked: {
    ru: "Близкий ещё не подключён\n\nСначала создайте приглашение и отправьте его человеку, которому доверяете. После принятия я смогу позвать его одной кнопкой.",
    uz: "Yaqin inson hali ulanmagan\n\nAvval taklif yarating va ishonchli insonga yuboring. U qabul qilgandan keyin men uni bitta tugma bilan chaqira olaman.",
    en: "No trusted person is linked yet\n\nCreate an invite and send it to someone you trust. After they accept, I can notify them with one tap.",
  },
  family_notify_ok: {
    ru: "Сигнал отправлен близкому\n\nЕму ушла короткая просьба связаться с вами.\n\nНе пересылайте ему коды, PIN, CVV, пароли, фото карты или подозрительные файлы.",
    uz: "Yaqiningizga signal yuborildi\n\nUnga siz bilan bog'lanishni so'rab qisqa xabar ketdi.\n\nUnga kodlar, PIN, CVV, parollar, karta rasmi yoki shubhali fayllarni yubormang.",
    en: "Alert sent to your trusted person\n\nThey received a short request to contact you.\n\nDo not forward codes, PIN, CVV, passwords, card photos, or suspicious files.",
  },
  family_notify_cooldown: {
    ru: "Отправить сигнал ещё раз пока нельзя. Попробуйте позже.",
    uz: "Hozircha qayta signal yuborib bo‘lmaydi. Keyinroq urinib ko‘ring.",
    en: "You can’t send another alert yet. You can try again later.",
  },
  family_call_directly: {
    ru: "Если помощь нужна сейчас, позвоните близкому сами.",
    uz: "Hozir yordam kerak bo‘lsa, yaqiningizga o‘zingiz qo‘ng‘iroq qiling.",
    en: "If you need help now, call someone you trust yourself.",
  },
  family_notify_failed: {
    ru: "Не удалось подтвердить отправку сигнала. Позвоните близкому сами и скажите: «Мне нужна помощь. Побудь со мной, пожалуйста».",
    uz: "Xabar yetganini tasdiqlay olmadim. Yaqiningizga o‘zingiz qo‘ng‘iroq qiling: «Menga yordam kerak. Iltimos, yonimda bo‘ling».",
    en: "I couldn’t confirm the alert was sent. Call someone you trust yourself and say: “I need help. Please stay with me.”",
  },
  family_auto_guardian_waiting: {
    ru: "Ваше согласие сохранено. Автоматические сигналы пока не включены: близкий тоже должен отдельно разрешить их. Кнопка «Позвать близкого» уже работает.",
    uz: "Sizning roziligingiz saqlandi. Avtomatik signallar hali yoqilmadi: yaqin inson ham ularga alohida ruxsat berishi kerak. «Yaqinni chaqirish» tugmasi ishlayapti.",
    en: "Your consent is saved. Automatic alerts are not active yet: your trusted person must also allow them separately. The one-tap notify button already works.",
  },
  family_auto_trusted_waiting: {
    ru: "Ваше согласие сохранено. Автоматические сигналы пока не включены: близкий человек тоже должен отдельно разрешить их. Сигналы по его кнопке уже работают.",
    uz: "Sizning roziligingiz saqlandi. Avtomatik signallar hali yoqilmadi: yaqin inson ham ularga alohida ruxsat berishi kerak. Uning tugmasi orqali signallar ishlayapti.",
    en: "Your consent is saved. Automatic alerts are not active yet: your trusted person must also allow them separately. Their one-tap alerts already work.",
  },
  family_auto_on: {
    ru: "Автоматические сигналы включены по согласию вас обоих. При результате высокого риска или срочной финансовой ситуации (код, карта, перевод, подозрительный звонок) близкому придёт только короткая просьба помочь — без текста проверки, кодов, ссылок, номеров и скриншотов.",
    uz: "Avtomatik signallar ikkalangizning roziligingiz bilan yoqildi. Yuqori xavf natijasida yoki shoshilinch moliyaviy holatda (kod, karta, o'tkazma, shubhali qo'ng'iroq) yaqin insonga faqat qisqa yordam so'rovi boradi — tekshiruv matni, kodlar, havolalar, raqamlar va skrinshotlarsiz.",
    en: "Automatic alerts are on with consent from both of you. On a high-risk result or urgent financial situation (code, card, transfer, suspicious call), your trusted person receives only a short request for help — never checked text, codes, links, numbers, or screenshots.",
  },
  family_auto_off: {
    ru: "Автоматические сигналы выключены. Кнопка «Позвать близкого» продолжает работать. Включить авто-сигналы снова можно только с отдельного согласия вас обоих.",
    uz: "Avtomatik signallar o'chirildi. «Yaqinni chaqirish» tugmasi ishlashda davom etadi. Avto-signallarni qayta yoqish uchun ikkalangiz yana alohida rozilik berishingiz kerak.",
    en: "Automatic alerts are off. The one-tap notify button still works. Turning automatic alerts on again requires separate consent from both of you.",
  },
  family_auto_not_linked: {
    ru: "Не удалось изменить авто-сигналы: эта связь с близким уже отключена или не найдена. Откройте /family, чтобы проверить подключение.",
    uz: "Avto-signallarni o'zgartirib bo'lmadi: yaqin inson bilan aloqa o'chirilgan yoki topilmadi. Ulanishni tekshirish uchun /family ni oching.",
    en: "Automatic alert settings could not be changed because this trusted link is disabled or no longer exists. Open /family to check the connection.",
  },
  family_revoke_ok: {
    ru: "Готово. Семейный щит отключён для этого контакта.",
    uz: "Tayyor. Bu kontakt uchun Oila qalqoni o'chirildi.",
    en: "Done. Family Shield is disabled for this contact.",
  },
  family_revoke_empty: {
    ru: "Сейчас нет активного или ожидающего доверенного контакта.",
    uz: "Hozir faol yoki kutilayotgan ishonchli kontakt yo'q.",
    en: "There is no active or pending trusted contact right now.",
  },
  family_trusted_opt_out_ok: {
    ru: "Готово. Я отключил эти сигналы для вас. Если человек снова захочет подключить вас как близкого, он отправит новое приглашение.",
    uz: "Tayyor. Siz uchun bu signallarni o'chirdim. Agar u inson sizni yana ishonchli kontakt qilmoqchi bo'lsa, yangi taklif yuboradi.",
    en: "Done. I stopped these alerts for you. If this person wants to link you again, they will send a new invite.",
  },
  family_trusted_opt_out_empty: {
    ru: "Активных сигналов для вас сейчас нет.",
    uz: "Siz uchun hozir faol signal yo'q.",
    en: "There are no active alerts linked to you right now.",
  },
  family_trusted_ack_ok: {
    ru: "Передали близкому, что вы на связи\n\nПозвоните ему по сохранённому номеру и спокойно помогите проверить ситуацию.\n\nНе просите пересылать SMS-коды, PIN, CVV, пароли, фото карты, ссылки или файлы.",
    uz: "Yaqiningizga aloqada ekaningiz yetkazildi\n\nUnga saqlangan raqam orqali qo'ng'iroq qiling va vaziyatni xotirjam tekshirishga yordam bering.\n\nSMS-kod, PIN, CVV, parol, karta rasmi, havola yoki fayl yuborishni so'ramang.",
    en: "We let your trusted person know you are on it\n\nCall them on a saved number and calmly help check the situation.\n\nDo not ask them to forward SMS codes, PIN, CVV, passwords, card photos, links, or files.",
  },
  family_trusted_ack_legacy: {
    ru: "Позвоните близкому по сохранённому номеру\n\nСпокойно помогите проверить ситуацию и не просите пересылать SMS-коды, PIN, CVV, пароли, фото карты, ссылки или файлы.",
    uz: "Yaqiningizga saqlangan raqam orqali qo'ng'iroq qiling\n\nVaziyatni xotirjam tekshirishga yordam bering va SMS-kod, PIN, CVV, parol, karta rasmi, havola yoki fayl yuborishni so'ramang.",
    en: "Call your trusted person on a saved number\n\nCalmly help check the situation and do not ask them to forward SMS codes, PIN, CVV, passwords, card photos, links, or files.",
  },
  family_trusted_ack_cooldown: {
    ru: "Близкому уже передали, что вы на связи. Позвоните ему по сохранённому номеру.",
    uz: "Yaqiningizga aloqada ekaningiz allaqachon yetkazilgan. Unga saqlangan raqam orqali qo'ng'iroq qiling.",
    en: "We already let your trusted person know you are on it. Call them on a saved number.",
  },
  family_trusted_ack_stale: {
    ru: "Этот сигнал уже неактуален. Если хотите проверить, как дела у близкого, позвоните ему по сохранённому номеру.",
    uz: "Bu signal endi dolzarb emas. Yaqiningizning holidan xabar olmoqchi bo'lsangiz, unga saqlangan raqam orqali qo'ng'iroq qiling.",
    en: "This alert is no longer active. If you want to check in on your trusted person, call them on a saved number.",
  },
  family_trusted_ack_failed: {
    ru: "Не удалось передать ответ через бот. Позвоните близкому сами по сохранённому номеру.",
    uz: "Bot orqali javob yuborib bo'lmadi. Yaqiningizga o'zingiz saqlangan raqam orqali qo'ng'iroq qiling.",
    en: "Could not send confirmation through the bot. Call your trusted person yourself on a saved number.",
  },
  family_guardian_ack_notice: {
    ru: "Близкий получил ваш сигнал\n\nОн уже на связи и скоро свяжется с вами. Не переводите деньги, не диктуйте коды и не ставьте приложения, пока не поговорите с ним.",
    uz: "Yaqiningiz xabaringizni oldi\n\nU aloqada va tez orada siz bilan bog'lanadi. U bilan gaplashmaguncha pul o'tkazmang, kod aytmang va ilova o'rnatmang.",
    en: "Your trusted person saw your alert\n\nThey are on it and will contact you shortly. Do not send money, share codes, or install apps until you speak with them.",
  },

  // ── Deterministic fallback for hosted URLs without reason codes ────────────
  hosted_platform_explanation: {
    ru: "Этот адрес размещён на публичной платформе для веб-приложений. Сам домен не является признаком мошенничества, но владелец конкретной страницы не подтверждён.\n\nНе вводите OTP, PIN, CVV, пароли или данные карты, если не уверены в источнике ссылки.",
    uz: "Bu manzil veb-ilovalar uchun ommaviy platformada joylashgan. Domen o'zi firibgarlik belgisi emas, lekin aniq sahifa egasi tasdiqlanmagan.\n\nAgar havola manbasiga ishonchingiz komil bo'lmasa, OTP, PIN, CVV, parol yoki karta ma'lumotlarini kiritmang.",
    en: "This address is hosted on a public web application platform. The domain itself is not a sign of fraud, but the owner of this specific page is not verified.\n\nDo not enter OTP, PIN, CVV, passwords or card details unless you are sure about the source of the link.",
  },

  // ── Verdict lines (Result Message UX v2) ──────────────────────────────────
  verdict_safe: {
    ru: "Явных признаков скама не найдено",
    uz: "Aniq firibgarlik belgilari topilmadi",
    en: "No obvious scam signs found",
  },
  verdict_unknown: {
    ru: "Недостаточно данных для точной оценки",
    uz: "Aniq baho berish uchun ma'lumot yetarli emas",
    en: "Not enough data for a precise assessment",
  },
  verdict_suspicious: {
    ru: "Есть подозрительные признаки",
    uz: "Shubhali belgilar mavjud",
    en: "Suspicious signs found",
  },
  verdict_high_risk: {
    ru: "Высокий риск мошенничества",
    uz: "Firibgarlik xavfi yuqori",
    en: "High fraud risk",
  },
  risk_qr_info: {
    ru: "QR-контекст проверен",
    uz: "QR konteksti tekshirildi",
    en: "QR context checked",
  },
  verdict_qr_info: {
    ru: "Похоже на меню или информационный QR",
    uz: "Menyu yoki ma'lumot beruvchi QRga o'xshaydi",
    en: "Looks like a menu or informational QR",
  },

  // ── Context-specific advice (Result Message UX v2) ────────────────────────
  advice_crypto_topic_only: {
    ru: "Я вижу тему крипто/инвестиций, но без ссылки или номера точный вывод невозможен.",
    uz: "Kripto/investitsiya mavzusini ko'ryapman, lekin havola yoki raqamsiz aniq xulosa chiqarib bo'lmaydi.",
    en: "I see a crypto/investment topic, but without a link or number a precise conclusion isn't possible.",
  },
  advice_send_more_context: {
    ru: "Что вас попросили сделать? Пришлите текст сообщения без кодов и паролей.",
    uz: "Sizdan nima qilishni so‘rashdi? Xabar matnini kod va parollarsiz yuboring.",
    en: "What did they ask you to do? Send the message without any codes or passwords.",
  },
  prompt_more_context: {
    ru: "Что вам написали или сказали? Можно пересказать своими словами. Не присылайте коды из SMS, пароли и полный номер карты.",
    uz: "Sizga nima yozishdi yoki aytishdi? O‘z so‘zingiz bilan yozsangiz ham bo‘ladi. SMS-kod, parol va kartaning to‘liq raqamini yubormang.",
    en: "What did they ask you to do? You can send the message or tell me in your own words. Leave out SMS codes, passwords and full card numbers.",
  },
  brief_unknown_crypto: {
    ru: "Вижу тему инвестиций/крипто, но пока нет ссылки, контакта или просьбы оплатить. Оценивайте это как рекламу: риск начинается, если дальше ведут к депозиту, платным сигналам, «комиссии за вывод» или подключению кошелька.",
    uz: "Investitsiya/kripto mavzusini ko'ryapman, lekin hozircha havola, kontakt yoki to'lov so'rovi yo'q. Buni reklama sifatida baholang: xavf keyin depozit, pulli signal, «yechish komissiyasi» yoki hamyon ulash so'ralganda boshlanadi.",
    en: "I see an investment/crypto topic, but no link, contact, or payment request yet. Treat it as advertising: risk starts if it leads to a deposit, paid signals, a “withdrawal fee”, or wallet connection.",
  },
  brief_unknown_qr_menu: {
    ru: "По видимому тексту похоже на меню, акцию или информационный QR. Я не буду утверждать, что прочитал сам QR: важен адрес, который откроется после сканирования. Риск появляется, если дальше просят оплату, вход, SMS-код или карту.",
    uz: "Ko'rinayotgan matnga qaraganda bu menyu, aksiya yoki ma'lumot beruvchi QRga o'xshaydi. QR ichidagi manzilni aniq o'qidim deb aytmayman: skan qilgandan keyin ochiladigan sahifa muhim. Xavf keyin to'lov, login, SMS-kod yoki karta so'ralganda boshlanadi.",
    en: "From the visible text, this looks like a menu, promo, or informational QR. I will not claim I decoded the QR itself: the important part is the page that opens after scanning. Risk starts if the next page asks for payment, login, SMS code, or card data.",
  },
  brief_unknown_delivery: {
    ru: "Похоже на уведомление о доставке или заказе. Без ссылки, оплаты, APK или кода это не выглядит как явный скам.",
    uz: "Bu yetkazib berish yoki buyurtma xabariga o'xshaydi. Havola, to'lov, APK yoki kod so'rovisiz bu aniq firibgarlikka o'xshamaydi.",
    en: "This looks like a delivery or order notice. Without a link, payment, APK, or code request, it does not look like an obvious scam.",
  },
  brief_unknown_phone: {
    ru: "Похоже на обычный узбекский номер. Я не могу назвать владельца без официального источника. Риск зависит от того, что просили во время звонка.",
    uz: "Bu oddiy O'zbekiston raqamiga o'xshaydi. Rasmiy manbasiz egasini ayta olmayman. Xavf qo'ng'iroqda sizdan nima so'ralganiga bog'liq.",
    en: "This looks like a regular Uzbek phone number. I cannot name the owner without an official source. Risk depends on what they asked during the call.",
  },
  brief_unknown_telegram_profile: {
    ru: "По одному @username нельзя честно сказать «безопасно» или «скам». Telegram не показывает мне скрытую SCAM-метку, возраст аккаунта, жалобы и кому он писал. Я оцениваю только открытые признаки и то, что вы прислали.",
    uz: "Faqat @username bo'yicha «xavfsiz» yoki «firibgarlik» deb halol aytib bo'lmaydi. Telegram menga yashirin SCAM belgisi, akkaunt yoshi, shikoyatlar va kimga yozganini ko'rsatmaydi. Men faqat ochiq belgilar va siz yuborgan ma'lumotni baholayman.",
    en: "A @username alone is not enough to honestly say “safe” or “scam”. Telegram does not show me hidden SCAM labels, account age, complaints, or who they messaged. I assess only public signs and what you send.",
  },
  brief_unknown_url: {
    ru: "Адрес ссылки проверен: явных локальных признаков подделки не найдено. Это не подтверждает владельца страницы и не гарантирует безопасность её содержимого.",
    uz: "Havola manzili tekshirildi: mahalliy tekshiruvda aniq soxtalik belgisi topilmadi. Bu sahifa egasini tasdiqlamaydi va uning mazmuni xavfsizligini kafolatlamaydi.",
    en: "The link address was checked: no obvious local signs of spoofing were found. This does not verify the page owner or guarantee that its content is safe.",
  },
  prompt_more_context_crypto: {
    ru: "Для точной проверки пришлите ссылку, username автора или условия: доходность, депозит, платные сигналы, вывод средств или комиссия.",
    uz: "Aniq tekshirish uchun havola, muallif username'i yoki shartlarni yuboring: daromad, depozit, pulli signal, pul yechish yoki komissiya.",
    en: "For a precise check, send the link, author username, or terms: returns, deposit, paid signals, withdrawals, or fees.",
  },
  prompt_more_context_qr_menu: {
    ru: "Если после QR открылась страница с оплатой, логином, SMS-кодом или картой — пришлите адрес страницы или скрин следующего экрана.",
    uz: "QRdan keyin to'lov, login, SMS-kod yoki karta sahifasi ochilsa, sahifa manzilini yoki keyingi ekran skrinini yuboring.",
    en: "If the QR opens a payment, login, SMS-code, or card page, send the page address or a screenshot of the next screen.",
  },
  prompt_more_context_delivery: {
    ru: "Если в SMS есть ссылка, просьба оплатить или назвать код — пришлите её отдельно.",
    uz: "SMSda havola, to'lov yoki kod so'rovi bo'lsa, uni alohida yuboring.",
    en: "If the SMS has a link, payment request, or code request, send it separately.",
  },
  prompt_more_context_phone: {
    ru: "Напишите, что просили по телефону. Например: «Назвать код из SMS» или «Установить приложение». Сам код не присылайте.",
    uz: "Telefonda sizdan nima so‘rashdi? Masalan: «SMS-kodni ayting» yoki «Ilova o‘rnating». Kodning o‘zini yubormang.",
    en: "What did the caller ask you to do? For example, “Read me your SMS code” or “Install this app”. Don’t send the code itself.",
  },
  prompt_more_context_telegram_profile: {
    ru: "Лучше пришлите сообщение или скрин переписки: просят код, деньги, карту, APK, QR-вход, подписку/VIP или перейти по ссылке?",
    uz: "Yaxshisi yozishma xabari yoki skrinini yuboring: kod, pul, karta, APK, QR-login, obuna/VIP yoki havola so'ralyaptimi?",
    en: "Best next step: send the message or chat screenshot: are they asking for a code, money, card data, APK, QR login, VIP/subscription, or a link?",
  },
  prompt_more_context_url: {
    ru: "Ссылку я уже вижу. Открывать её не нужно. Напишите, что вам предложили или что просили сделать. Сам код или пароль не присылайте.",
    uz: "Havolani ko‘ryapman. Uni ochish shart emas. Sizga nima taklif qilishdi yoki sizdan nima so‘rashdi? Kod yoki parolni yubormang.",
    en: "I already have the link. You don’t need to open it. What did they offer or ask you to do? Leave out any codes or passwords.",
  },

  // ── Section titles (Result Message UX v2) ─────────────────────────────────
  section_brief: {
    ru: "Кратко",
    uz: "Qisqacha",
    en: "Brief",
  },
  section_reasons: {
    ru: "Причины",
    uz: "Sabablar",
    en: "Reasons",
  },
  section_noticed: {
    ru: "Что заметил",
    uz: "Nimani payqadim",
    en: "What I noticed",
  },
  section_action_now: {
    ru: "Что сделать",
    uz: "Nima qilish",
    en: "What to do",
  },
  section_safe_steps: {
    ru: "Что делать",
    uz: "Nima qilish",
    en: "What to do",
  },
  section_why_danger: {
    ru: "Почему опасно",
    uz: "Xavf sababi",
    en: "Why dangerous",
  },
  section_where_report: {
    ru: "Куда обратиться",
    uz: "Kimga murojaat",
    en: "Where to report",
  },

  // ── /chatid — operator setup helper (admin-only, group context) ────────────
  // {chatId} and {chatType} are filled via bt(..., { chatId, chatType }).
  chatid_group: {
    ru: "🛠 Chat ID для настройки\n\nChat ID: {chatId}\nТип чата: {chatType}\n\nСкопируйте это значение в Railway:\nTELEGRAM_MODERATION_CHAT_ID={chatId}\n\nПосле redeploy проверьте:\nrailway run npm run moderation:smoke\n\nНе отправляйте сюда реальные жалобы, пока smoke-тест не прошёл.",
    uz: "🛠 Chat ID sozlash uchun\n\nChat ID: {chatId}\nChat turi: {chatType}\n\nBu qiymatni Railway'ga ko'chiring:\nTELEGRAM_MODERATION_CHAT_ID={chatId}\n\nRedeploydan keyin tekshiring:\nrailway run npm run moderation:smoke\n\nSmoke-test o'tmaguncha shu yerga haqiqiy shikoyatlar yuburmang.",
    en: "🛠 Chat ID for setup\n\nChat ID: {chatId}\nChat type: {chatType}\n\nCopy this value into Railway:\nTELEGRAM_MODERATION_CHAT_ID={chatId}\n\nAfter redeploy, verify with:\nrailway run npm run moderation:smoke\n\nDo not send real reports here until the smoke test passes.",
  },
  chatid_private: {
    ru: "🛠 Chat ID\n\nЭто личный чат. Для moderation-уведомлений нужен ID приватной группы.\n\nСоздайте приватную группу, добавьте туда @{bot} и напишите там:\n/chatid",
    uz: "🛠 Chat ID\n\nBu shaxsiy chat. Moderatsiya xabarlari uchun yopiq guruh ID si kerak.\n\nYopiq guruh yarating, @{bot} ni qo'shing va u yerda yozing:\n/chatid",
    en: "🛠 Chat ID\n\nThis is a private chat. Moderation notifications need a private group ID.\n\nCreate a private group, add @{bot} there and run:\n/chatid",
  },
};

export type BotStringKey = keyof typeof bot_dict;

/**
 * Accessor for bot-specific strings, analogous to `t()` in `src/lib/i18n.ts`.
 * Default language is `ru` (R1.4). Optionally interpolates `{name}` placeholders,
 * e.g. `bt("rate_limited", lang, { seconds: 30 })`.
 */
export function bt(
  key: BotStringKey,
  lang: Lang = "ru",
  vars?: Record<string, string | number>,
): string {
  const entry = bot_dict[key];
  let str = entry?.[lang] ?? entry?.ru ?? String(key);
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      str = str.split(`{${name}}`).join(String(value));
    }
  }
  return str;
}

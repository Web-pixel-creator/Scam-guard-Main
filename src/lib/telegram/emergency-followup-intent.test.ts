import { describe, expect, it } from "vitest";
import { classifyEmergencyFollowUp, type EmergencyFollowUpAction } from "./emergency";

// A transfer happened in an earlier conversation. Today's message must itself
// ask to continue that case; the presence of an SOS in memory is not enough.
const now = new Date("2026-12-06T12:00:00Z");
const recent = { lastPanicId: 3, lastPanicAt: "2026-12-06T10:01:00Z" };
const expired = { ...recent, lastPanicAt: "2026-12-06T09:59:00Z" };

type Examples = {
  language: string;
  explicit: [string, EmergencyFollowUpAction][];
  different: string[];
};

const cases: Examples[] = [
  {
    language: "RU",
    explicit: [
      ["Я сейчас один, мне страшно", "trusted_person"],
      ["Что сказать банку?", "script"],
      ["Куда звонить?", "contacts"],
      ["Что мне делать дальше?", "more"],
    ],
    different: [
      "Мне обещают тысячу долларов за один день работы, про обязанности молчат",
      "Маме пришло сообщение про выигрыш",
      "Сын скинул ссылку",
      "Рядом с домом предлагают подработку",
      "Прислали такой текст: оплатите доставку",
      "В договоре слова про обязательный взнос",
      "За каждую заявку платят, а дальше просят депозит",
      "Дочери угрожают выложить её фото",
      "В объявлении написано «что сказать банку?»",
      "Что мне делать дальше? Маме пришло сообщение про выигрыш",
    ],
  },
  {
    language: "UZ-Latn",
    explicit: [
      ["Hozir yolg‘izman, qo‘rqyapman", "trusted_person"],
      ["Bankka nima deyishim kerak?", "script"],
      ["Bank raqamini qayerdan topsam bo‘ladi?", "contacts"],
      ["Keyin nima qilay?", "more"],
    ],
    different: [
      "Bir kunlik ishga katta pul taklif qilishdi, vazifasi noma’lum",
      "Onamga yutuq haqida xabar keldi",
      "Otamga yetkazib berish uchun to‘lov haqida xabar keldi",
      "Keyin nima qilishni ish beruvchi depozit to‘lagach tushuntirar ekan",
      "Singlimning rasmlarini tarqatish bilan qo‘rqitishyapti",
      "E’londa «Bankka nima deyishim kerak?» deb yozilgan",
    ],
  },
  {
    language: "UZ-Cyrl",
    explicit: [
      ["Ҳозир ёлғизман, қўрқяпман", "trusted_person"],
      ["Банкка нима дейишим керак?", "script"],
      ["Банк рақамини қаердан топсам бўлади?", "contacts"],
      ["Кейин нима қилай?", "more"],
    ],
    different: [
      "Бир кунлик ишга катта пул таклиф қилишди, вазифаси номаълум",
      "Онамга ютуқ ҳақида хабар келди",
      "Отамга етказиб бериш учун тўлов ҳақида хабар келди",
      "Ишга кириш учун олдин депозит керак экан",
      "Синглимнинг расмларини тарқатиш билан қўрқитишяпти",
      "Эълонда «Банкка нима дейишим керак?» деб ёзилган",
    ],
  },
  {
    language: "EN",
    explicit: [
      ["I'm alone and scared", "trusted_person"],
      ["What should I say to the bank?", "script"],
      ["Where can I find the bank's number?", "contacts"],
      ["What should I do next?", "more"],
    ],
    different: [
      "A one-day job pays a thousand dollars but the ad doesn't say what the work is",
      "My son got a link about a prize",
      "My mother got a text about a delivery fee",
      "The installer wants permission to run a script",
      "What happens next in the job depends on paying a deposit",
      "My daughter is being threatened over a photo",
      "The job post says “what should I say to the bank?”",
      "What next? My mother received a job offer",
    ],
  },
];

describe.each(cases)("BOT-07: SOS text boundary ($language)", ({ explicit, different }) => {
  it.each(explicit)("keeps the current transfer for an explicit request: %s", (text, action) => {
    expect(classifyEmergencyFollowUp(text, recent, now)).toEqual({ action, panicId: 3 });
  });
  it.each(different)("does not reuse the old transfer for a new story: %s", (text) => {
    expect(classifyEmergencyFollowUp(text, recent, now)).toBeNull();
  });
  it("does not invent or revive a case when the request is otherwise valid", () => {
    const [request] = explicit[1]!;
    expect(classifyEmergencyFollowUp(request, {}, now)).toBeNull();
    expect(classifyEmergencyFollowUp(request, expired, now)).toBeNull();
  });
});

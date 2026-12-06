import { describe, expect, it } from "vitest";
import { isMinorMediaThreat } from "./minor-media-threat";

describe("BOT-02: personal media threat, not age or money alone", () => {
  it.each([
    "Он грозится выложить мои фото, мне 15.",
    "I’m under 18. They say they'll post my private messages unless I pay.",
    "Расмларимни тарқатиш билан қўрқитишяпти. Мен 16 ёшдаман.",
  ])("understands another word order: %s", (text) => expect(isMinorMediaThreat(text)).toBe(true));
  it.each([
    "Мне 18 лет. Он грозится выложить мои фото.",
    "Мне 15 минут назад угрожали разослать мои фото.",
    "Мне 15. Мне никто не угрожает выложить мои фото.",
    "I am 15. Nobody is threatening to share my photos.",
    "Men 15 yoshdaman. Rasmlarimni tarqatish bilan hech kim qo‘rqitmayapti.",
    "I am 15 months behind on a bill. They threaten to share my photos.",
    "A friend wrote: “I am 15. They threaten to share my photos.”",
    "Мне 15. Если я не заплачу за фотокнигу, заказ отменят.",
    "Men 15 yoshdaman. Rasmlarimni bugun o‘zim yuboraman.",
    "I am 15. My friend is being blackmailed over her photos.",
    "Мне 15. Меня не шантажируют.",
    "I am 15. I'm not being blackmailed.",
    "Мне 15. Другому человеку написали: «Плати, а то разошлём твои фото».",
  ])("does not infer a teen incident from a quote, denial or unrelated story: %s", (text) =>
    expect(isMinorMediaThreat(text)).toBe(false),
  );
});

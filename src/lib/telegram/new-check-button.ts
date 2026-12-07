import type { Lang } from "../i18n";
import type { InlineKeyboard } from "./api.server";
import { bt } from "./bot-i18n";

export const NEW_CHECK_CALLBACK = "check_another";
export function newCheckRow(lang: Lang): InlineKeyboard[number] {
  return [{ text: bt("btn_check_another", lang), callback_data: NEW_CHECK_CALLBACK }];
}

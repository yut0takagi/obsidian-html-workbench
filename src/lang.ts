import { getLanguage } from "obsidian";
import { stringsFor } from "./i18n";

/** 画面の文言。言語の変更は Obsidian の再起動で反映される（本体と同じ）。 */
export const t = stringsFor(getLanguage());

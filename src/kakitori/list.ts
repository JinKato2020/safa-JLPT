// 級別の書き取り対象は練習の漢字リストと同じ正本から取る。
import { DICTIONARY_KANJI, dictionaryKanjiByChar } from '../data/dictView';
import type { Level } from '../engine/engine';

/** 指定級の漢字配列。辞書のデータ順を維持する。 */
export function kanjiListFor(level: Level): string[] {
  return DICTIONARY_KANJI.filter((k) => k.level === level).map((k) => k.char);
}

/** 漢字1字の情報(読み/意味/画数)。 */
export const kanjiInfo = dictionaryKanjiByChar;

// 単語タブ(自レベル学習)用: コアデータの当該レベルのみを返す純関数。拡張辞書(DICT_EXT)は含めない。
import { VOCAB, GRAMMAR, meaningIn } from '../data';
import type { GrammarItem, KanjiItem, StudyItem, VocabItem } from '../data';
import { DICTIONARY_KANJI } from '../data/dictView';
import { PRACTICE_ADDITIONS } from '../data/content/practiceCatalog';
import { normalizeKanaLookup } from './kana';
import upper from '../data/dict/upperDictionary.json';

export type Kubun = 'kanji' | 'vocab' | 'grammar';

/** 語彙リストと練習問題で共用する級別の正本。 */
export function vocabListFor(level: string): VocabItem[] {
  const source = level === 'N1' || level === 'N2' ? upper.vocab as VocabItem[] : VOCAB;
  const list = [...source, ...PRACTICE_ADDITIONS.vocab].filter((item) => item.level === level);
  const marker = /[～~]/;
  const plain = new Set(list.filter(({ word }) => !marker.test(word)).map(({ word }) => word));
  return list.filter(({ word }) => !marker.test(word) || !plain.has(word.replace(/[～~]/g, '')));
}

export function grammarListFor(level: string): GrammarItem[] {
  const source = level === 'N1' || level === 'N2' ? upper.grammar as GrammarItem[] : GRAMMAR;
  return [...source, ...PRACTICE_ADDITIONS.grammar].filter((item) => item.level === level);
}

export function searchStudyList(items: StudyItem[], query: string, lang: string): StudyItem[] {
  const normalize = (text: string) => normalizeKanaLookup(text.replace(/[（(][ぁ-ゖァ-ヶー]+[）)]/g, '')).toLowerCase();
  const term = normalize(query).trim();
  if (!term) return items;
  if (/^n[1-5]-[vg]-\d+$/.test(term)) return items.filter((item) => item.id === term);
  return items.filter((item) => {
    if (item.type === 'kanji') return false;
    const forms = item.type === 'vocab' ? [item.word, item.reading] : [item.point, item.romaji];
    return [...forms, item.meaning, meaningIn(item.id, lang) ?? '', item.id]
      .some((field) => normalize(field).includes(term));
  });
}

/** kubun の当該 level のコア項目(安定順=元データ順)。
 * 語彙は「～付き」が同レベルに素の基語を持つ場合は重複として除外(例: ～前/前, ～時間/時間)。 */
export function levelListFor(kubun: Kubun, level: string): StudyItem[] {
  if (kubun === 'kanji') {
    return DICTIONARY_KANJI.filter((item): item is KanjiItem => item.level !== '' && item.level === level);
  }
  return kubun === 'vocab' ? vocabListFor(level) : grammarListFor(level);
}

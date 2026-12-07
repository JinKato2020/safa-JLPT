// 単語タブ(自レベル学習)用: コアデータの当該レベルのみを返す純関数。拡張辞書(DICT_EXT)は含めない。
import { VOCAB, GRAMMAR, meaningIn } from '../data';
import type { GrammarItem, KanjiItem, StudyItem, VocabItem } from '../data';
import { STUDY_KANJI } from '../data/dictView';
import { grammarDictionaryEnglishMeaning } from '../data/grammarExampleEnglish';
import { PRACTICE_ADDITIONS } from '../data/content/practiceCatalog';
import { normalizeKanaLookup } from './kana';
import upper from '../data/dict/upperDictionary.json';

export type Kubun = 'kanji' | 'vocab' | 'grammar';

const vocabKey = ({ word, reading, meaning }: VocabItem) => [word.replace(/[～〜~]/g, ''), normalizeKanaLookup(reading),
  meaning.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()].join('|');
const practiceVocabulary = [...VOCAB, ...upper.vocab as VocabItem[], ...PRACTICE_ADDITIONS.vocab];
const practiceLevels = ['N5', 'N4', 'N3', 'N2', 'N1'];
const firstVocabLevel = new Map<string, string>();
for (const level of practiceLevels) for (const item of practiceVocabulary) {
  if (item.level === level && !firstVocabLevel.has(vocabKey(item))) firstVocabLevel.set(vocabKey(item), level);
}

/** 語彙リストと練習問題で共用する級別の正本。 */
export function vocabListFor(level: string): VocabItem[] {
  // 出題・保存済みの参照IDは辞書に残し、上級の練習では既習語を重ねて出さない。
  const list = practiceVocabulary.filter((item) => item.level === level && item.id !== 'n2-v-407'
    && (!(level === 'N1' || level === 'N2') || firstVocabLevel.get(vocabKey(item)) === level));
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
    const englishMeaning = item.type === 'grammar' ? grammarDictionaryEnglishMeaning(item) : item.meaning;
    return [...forms, englishMeaning, meaningIn(item.id, lang) ?? '', item.id]
      .some((field) => normalize(field).includes(term));
  });
}

/** kubun の当該 level のコア項目(安定順=元データ順)。
 * 語彙は「～付き」が同レベルに素の基語を持つ場合は重複として除外(例: ～前/前, ～時間/時間)。 */
export function levelListFor(kubun: Kubun, level: string): StudyItem[] {
  if (kubun === 'kanji') {
    return STUDY_KANJI.filter((item): item is KanjiItem => item.level !== '' && item.level === level);
  }
  return kubun === 'vocab' ? vocabListFor(level) : grammarListFor(level);
}

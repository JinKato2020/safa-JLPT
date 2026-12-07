// JLPT辞書用の項目。学習エンジンの級・出題範囲とは別に管理する。
import {
  VOCAB, KANJI, GRAMMAR, DICT_EXT_VOCAB, DICT_EXT_KANJI,
  KANJI_CARDS, KANJI_EXAMPLE_MULTI, exampleIn, grammarExtraFor, type KanjiCard,
  type VocabItem, type KanjiItem, type GrammarItem,
} from '.';
import upper from './dict/upperDictionary.json';
import { PRACTICE_ADDITIONS } from './content/practiceCatalog';
import type { SharedDict } from './dict/dictRemote';
import bundledChanges from '../../content/lexicon/dictionaryChanges.json';
import { DICTIONARY_CHANGES_PATH, applyGrammarExampleChanges, readDictionaryChanges } from './content/dictionaryChanges';
import { getContentFiles } from './content/source';
import { grammarExampleEnglish } from './grammarExampleEnglish';

type DictionaryLevel = 'N5' | 'N4' | 'N3' | 'N2' | 'N1' | '';
export type DictionaryVocab = Omit<VocabItem, 'level'> & { level: DictionaryLevel };
export type DictionaryKanji = Omit<KanjiItem, 'level'> & { level: DictionaryLevel };
export type DictionaryGrammar = Omit<GrammarItem, 'level'> & { level: DictionaryLevel };
export type DictionaryItem = DictionaryVocab | DictionaryKanji | DictionaryGrammar;

function dictionaryChanges() {
  try {
    return readDictionaryChanges(getContentFiles()[DICTIONARY_CHANGES_PATH] ?? bundledChanges);
  } catch {
    return readDictionaryChanges(bundledChanges);
  }
}
const changes = dictionaryChanges();
export const isVisibleDictionaryItem = (item: DictionaryItem): boolean => !changes.hiddenIds.has(item.id);

function appendNewEntries<T extends DictionaryItem>(baseline: T[], added: readonly T[], key: (item: T) => string) {
  const ids = new Set(baseline.map(({ id }) => id));
  const keys = new Set(baseline.map(key));
  return [...baseline, ...added.filter((item) => {
    const entryKey = key(item);
    if (ids.has(item.id) || keys.has(entryKey)) return false;
    ids.add(item.id);
    keys.add(entryKey);
    return true;
  })];
}

const addedVocab = changes.additions.flatMap(({ vocab }) => vocab);
const addedKanji = changes.additions.flatMap(({ kanji }) => kanji);
export const DICTIONARY_VOCAB = appendNewEntries(
  [...VOCAB, ...upper.supplemental.vocab, ...upper.vocab, ...PRACTICE_ADDITIONS.vocab] as DictionaryVocab[], addedVocab, item => item.id);
export const STUDY_KANJI = [...KANJI, ...upper.supplemental.kanji, ...upper.kanji, ...PRACTICE_ADDITIONS.kanji] as DictionaryKanji[];
export const DICTIONARY_KANJI = appendNewEntries(STUDY_KANJI, addedKanji, item => item.char);
export const DICTIONARY_GRAMMAR = appendNewEntries(
  [...GRAMMAR, ...upper.supplemental.grammar, ...upper.grammar, ...PRACTICE_ADDITIONS.grammar] as DictionaryGrammar[],
  changes.additions.flatMap(({ grammar }) => grammar), item => item.id);
type UpperExample = { ja:string; en:string; target:string; tr?:Record<string,string> };
type UpperGrammarExamples = { baseTarget:string; baseTr?:Record<string,string>; extra?:UpperExample[] };
export const UPPER_VOCAB_EXAMPLES = upper.examples as Record<string, UpperExample>;
export const UPPER_GRAMMAR_EXAMPLES = upper.grammarExamples as Record<string, UpperGrammarExamples>;
export const KANJI_QUIZ_OTHER_READINGS: Readonly<Record<string, readonly string[]>> = upper.kanjiQuizConstraints.otherReadings;
export const KANJI_QUIZ_HOMOPHONES: Readonly<Record<string, string>> = upper.kanjiQuizConstraints.homophoneChars;
const UPPER_KANJI_EXAMPLES = upper.kanjiExamples as Record<string, Partial<Record<'on' | 'kun',
  Record<string, {word:string; reading:string; gloss:string}>>>>;
const practiceKanjiExamples = new Map(PRACTICE_ADDITIONS.kanji.map(({ id, examples }) => [id, examples]));
const addedKanjiExamples = new Map(addedKanji.filter(item => DICTIONARY_KANJI.includes(item)).map(({ id, examples }) => [id, examples]));
const addedVocabExamples = new Map(addedVocab.filter(item => DICTIONARY_VOCAB.includes(item)).map(({ id, example }) => [id, example]));
export const dictionaryVocabExample = (id: string) => addedVocabExamples.get(id);

export function dictionaryGrammarExamples(item: DictionaryGrammar, lang: string, target = item.point) {
  const upper = UPPER_GRAMMAR_EXAMPLES[item.id];
  const base = { ja: item.exampleJa, en: grammarExampleEnglish(item, item.exampleJa, item.exampleEn), target: upper?.baseTarget ?? target,
    tr: lang !== 'en' ? { [lang]: upper?.baseTr?.[lang] ?? exampleIn(item.id, lang) ?? '' } : undefined };
  const extras = upper?.extra?.map((example, i) => ({ ...example,
    tr: lang !== 'en' ? { [lang]: example.tr?.[lang] ?? exampleIn(`${item.id}:${i + 1}`, lang) ?? '' } : undefined,
  })) ?? grammarExtraFor(item.id).map(example => ({ ...example, target }));
  const examples = [base, ...extras.map(example => ({ ...example, en: grammarExampleEnglish(item, example.ja, example.en) }))];
  return applyGrammarExampleChanges(examples, changes.grammarExamples.get(item.id));
}

const wordKey = (word: string, reading: string) => `${word}|${reading}`;
const vocabByPair = new Map<string, DictionaryVocab>();
for (const v of DICTIONARY_VOCAB) {
  const key = wordKey(v.word, v.reading);
  if (!vocabByPair.has(key)) vocabByPair.set(key, v);
}
const kanjiByChar = new Map(DICTIONARY_KANJI.map(k => [k.char, k]));
const referenceVocab = new Map<string, DictionaryVocab>();
for (const v of DICT_EXT_VOCAB) {
  const key = wordKey(v.word, v.reading);
  if (!vocabByPair.has(key) && !referenceVocab.has(key)) referenceVocab.set(key, { ...v, level:'' });
}
const referenceKanji = new Map<string, DictionaryKanji>();
for (const k of DICT_EXT_KANJI) {
  if (!kanjiByChar.has(k.char)) referenceKanji.set(k.char, { ...k, level:'' });
}
export const OFFLINE_DICTIONARY_VOCAB = [...DICTIONARY_VOCAB, ...referenceVocab.values()];
export const OFFLINE_DICTIONARY_KANJI = [...DICTIONARY_KANJI, ...referenceKanji.values()];
const byId = new Map<string, DictionaryItem>();
// 旧参考辞書で保存したIDも引けるようにする。通常の級別一覧は正本IDを使う。
for (const item of [...DICT_EXT_VOCAB, ...DICT_EXT_KANJI, ...DICTIONARY_VOCAB, ...DICTIONARY_KANJI, ...DICTIONARY_GRAMMAR]) {
  byId.set(item.id, item);
}

export const dictionaryItemById = (id: string): DictionaryItem | undefined => byId.get(id);
export const dictionaryKanjiByChar = (char: string) => kanjiByChar.get(char) ?? referenceKanji.get(char);

function sharedLevel(level: string): DictionaryLevel {
  return level === 'N5' || level === 'N4' || level === 'N3' ? level : '';
}

/** 共有辞書は参考項目を補う。正本の項目と同名・同音の別IDは、各級の項目として残す。 */
export function sharedVocabItems(dict: SharedDict): DictionaryVocab[] {
  const lowerGlosses = new Map<string, string>();
  const extras = new Map(referenceVocab);
  for (const v of dict.vocab) {
    const key = wordKey(v.word, v.reading);
    const meaning = v.gloss || v.senses?.join(', ') || '';
    const item = vocabByPair.get(key);
    if (item) {
      if (item.level !== 'N1' && item.level !== 'N2' && meaning) lowerGlosses.set(item.id, meaning);
    } else if (!extras.has(key)) {
      extras.set(key, { id: `sv:${key}`, level: sharedLevel(v.level), category:'moji_goi', type:'vocab',
        word:v.word, reading:v.reading, meaning, tags:[] });
    }
  }
  return [
    ...DICTIONARY_VOCAB.map(v => lowerGlosses.has(v.id) ? { ...v, meaning:lowerGlosses.get(v.id)! } : v),
    ...extras.values(),
  ];
}

export function sharedKanjiItems(dict: SharedDict): DictionaryKanji[] {
  const extras = new Map(referenceKanji);
  for (const k of dict.kanji) {
    if (kanjiByChar.has(k.char) || extras.has(k.char)) continue;
    extras.set(k.char, { id:`sk:${k.char}`, level:'', category:'moji_goi', type:'kanji', char:k.char,
      on:(k.on || []).join('、'), kun:(k.kun || []).join('、'), meaning:(k.meanings || []).join('; '),
      strokes:k.strokes ?? 0, grade:k.grade ?? 0 });
  }
  return [...DICTIONARY_KANJI, ...extras.values()];
}

const normalizeReading = (value: string) => value.replace(/[.-]/g, '').replace(/[ァ-ヶ]/g, c =>
  String.fromCharCode(c.charCodeAt(0) - 0x60));

/** 既存カードを優先し、上級は正本の読みと一致する既存例語で補う。 */
export function dictionaryKanjiCard(char: string): KanjiCard | undefined {
  const existing = KANJI_CARDS[char];
  if (existing) return existing;
  const item = dictionaryKanjiByChar(char);
  if (!item) return undefined;
  const exampleData = KANJI_EXAMPLE_MULTI[char];
  const curated = addedKanjiExamples.get(item.id) ?? practiceKanjiExamples.get(item.id) ?? UPPER_KANJI_EXAMPLES[item.id];
  const upperLevel = item.level === 'N2' || item.level === 'N1';
  return {
    level:item.level, glossShort:item.meaning, glossFull:item.meaning,
    readings: (['on','kun'] as const).flatMap(type => {
      const readings = new Set(item[type].split(/[、,]/).map(value => normalizeReading(value.trim())).filter(Boolean));
      return [...readings].map(reading => {
        const example = curated?.[type]?.[reading];
        const reference = upperLevel ? undefined : (exampleData?.[type] ?? []).find(ex => normalizeReading(ex.reading) === reading);
        const examples = example ? [example] : reference ? [{
          word:reference.word, reading:reference.wordReading,
          gloss:vocabByPair.get(wordKey(reference.word, reference.wordReading))?.meaning ?? '',
        }] : [];
        return {type, reading, level:item.level, gloss:'', examples};
      });
    }),
  };
}

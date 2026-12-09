// 単語タブの受容MC問題(4択)を実データ+distractorから組む。設計書 §2.1, §3.5。
// 産出系(かなタイル/完全並べ替え/書き取り)は別形式のため別モジュール。
import { JLPT_LEVELS } from '../engine/engine';
import { meaningIn } from '../data';
import { grammarDictionaryEnglishMeaning } from '../data/grammarExampleEnglish';
import { grammarListFor, vocabListFor } from '../words/levelList';
import { foldKanaSpellingVariants, normalizeKanaLookup as hiragana } from '../words/kana';
import kanjiCards from '../data/words/kanjiCards.json';
import kanjiFacets from '../data/words/kanjiFacets.json';
import grammarCategories from '../data/dict/grammarCategory.json';
import { Facet } from './mastery';
import { Candidate, inferPos, pickSimilar } from './distractor';
import { mulberry32 } from './rng';
import joyoReadings from '../data/dict/joyoReadings.json';

export interface McProblem {
  itemId: string;
  facet: Facet;
  promptKind: 'audio' | 'kanji' | 'grammar'; // audio=読みを再生 / kanji=字を表示 / grammar=文法点を表示
  prompt: string;
  choices: string[];
  answerIndex: number;
}

// 正解+ダミーを seed で決定論シャッフルし、正解位置を返す。
function place(answer: string, distractors: string[], seed: number): { choices: string[]; answerIndex: number } {
  const rng = mulberry32(seed);
  const choices = [answer, ...distractors]
    .map((c) => ({ c, r: rng() }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.c);
  return { choices, answerIndex: choices.indexOf(answer) };
}

const KANJI = kanjiCards as Record<string, { level: string; glossShort: string }>;
const FACETS = kanjiFacets as Record<string, { meaningClear: boolean }>;

const kanaOnly = /^[ぁ-ゖー]+$/;
const kanji = /[\p{Unified_Ideograph}々〆〇]/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const misleadingPeers = [
  ['巧み', '巧妙'], ['大工', '職人'], ['人目', '一目'], ['一体', '身', '身体'],
  ['少ない', '少し', '小さい'], ['外部', '外'], ['乗換', '乗り換え'], ['出会い', '出合い'],
];
const unsuitableVocab = new Set(['めくら', '盲']);
/** 辞書の用例で日本語の答えが見えてしまう部分を除き、意味の手がかりを残す。 */
export function vocabMeaningClue(meaning: string): string {
  return meaning.replace(/[（(][^()（）]*[）)]/g, (note) => japanese.test(note) ? '' : note)
    .split(';').map((part) => part.trim()).filter((part) => part && !japanese.test(part)).join('; ');
}
function localizedClue(id: string, lang: string): string | undefined {
  if (lang === 'en') return undefined;
  return meaningIn(id, lang)?.trim() || undefined;
}

/** A translated spelling hint may contain the Japanese answer verbatim, especially in Chinese. */
export function practiceVocabClue(
  vocab: { id: string; word: string; reading: string; meaning: string }, lang: string,
): string {
  const clue = localizedClue(vocab.id, lang);
  if (clue) {
    const normalized = clue.normalize('NFKC');
    const answerForms = [vocab.word, vocab.reading]
      .map((form) => form.normalize('NFKC').replace(/[～〜~]/g, '').trim()).filter(Boolean);
    if (!answerForms.some((form) => normalized.includes(form))) return clue;
  }
  return vocabMeaningClue(vocab.meaning);
}

const meaningKey = (text: string): string => text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
function meaningChoices<T extends { id: string }>(
  lang: string, target: T, peers: T[], english: (item: T) => string,
  bucket: (item: T) => string, n: number, seed: number,
): Pick<McProblem, 'choices' | 'answerIndex'> | null {
  const choose = (meaning: (item: T) => string | undefined, localized = false) => {
    const answer = meaning(target);
    if (!answer) return null;
    const key = localized ? meaningKey(answer) : answer;
    const senses = new Set(glossKeys(key));
    const pool: Candidate<string>[] = [];
    for (const item of peers) {
      const value = meaning(item);
      if (!value) continue;
      const candidateKey = localized ? meaningKey(value) : value;
      if (key === candidateKey || glossKeys(candidateKey).some((sense) => senses.has(sense))) continue;
      pool.push({ key: candidateKey, item: value, bucket: bucket(item) });
    }
    const options = pickSimilar(key, bucket(target), pool, n, seed);
    return options.length === n ? place(answer, options, seed) : null;
  };
  if (lang !== 'en') {
    const localized = choose((item) => localizedClue(item.id, lang), true);
    if (localized) return localized;
  }
  return choose(english);
}
const glossKeys = (meaning: string) => meaningKey(meaning).replace(/\([^()]*\)/g, '')
  .split(/[,;、，；]/u).map((part) => part.trim().replace(/^(?:to|a|an|the)\s+/, '')).filter(Boolean);
const recognitions = JLPT_LEVELS.flatMap(vocabListFor).map((item) => ({
  ...item, spelling: item.word.normalize('NFKC'), kana: hiragana(item.reading), senses: glossKeys(item.meaning),
  spellingStem: item.word.normalize('NFKC').replace(/[ぁ-ゖァ-ヶー]/g, ''),
}));
type RecognitionWord = typeof recognitions[number];
const conflictsInMeaning = (a: RecognitionWord, b: RecognitionWord) =>
  a.spelling === b.spelling || misleadingPeers.some((words) => words.includes(a.word) && words.includes(b.word));
const joyoSpelling = (word: string) => Array.from(word).every((char) =>
  !kanji.test(char) || char in joyoReadings || char === '々');
const recognitionById = new Map(recognitions.map((item) => [item.id, item]));
const recognitionByLevel = new Map(JLPT_LEVELS.map((level) => [level, recognitions.filter((item) => item.level === level)]));
const sensesBySpelling = new Map<string, Set<string>>();
const readingsBySpelling = new Map<string, Set<string>>();
for (const item of recognitions) {
  const senses = sensesBySpelling.get(item.spelling) ?? new Set<string>();
  for (const sense of item.senses) senses.add(sense);
  sensesBySpelling.set(item.spelling, senses);
  const readings = readingsBySpelling.get(item.spelling) ?? new Set<string>();
  readings.add(item.kana);
  readingsBySpelling.set(item.spelling, readings);
}

export const stripGrammarRuby = (text: string) => text.replace(/[（(][ぁ-ゖァ-ヶー]+[）)]/g, '');

export function grammarPracticeForms(point: string): string[] {
  return stripGrammarRuby(point).replace(/[（(][^()（）]*[）)]/g, '')
    .split(/[／/・、,]/).map((form) => form.trim().replace(/^[～〜~]+|[～〜~]+$/g, '').trim())
    .filter((form) => form && !/[～〜~\s]/.test(form));
}

// 辞書に接続式や日本語の引用が混ざる項目は、例文の用法を短く示す。
const grammarClueOverrides: Readonly<Record<string, string>> = {
  'n2-g-21': 'showing signs of a feeling in appearance or behavior',
  'n2-g-55': 'one case would be understandable, but the actual case goes too far',
  'n1-g-71': 'it goes without saying that something is true or necessary',
  'n1-g-105': 'repeat the same verb to stress intensity or duration',
  'n1-g-128': 'too unpleasant or painful to bear',
  'n1-g-205': 'every single one, with emphasis on the whole group',
  'n1-g-207': 'throughout the whole of a particular period',
  'n1-g-229': 'do something completely or exhaustively',
  'n1-g-230': 'alternate between two actions',
};
const grammarCategory: Readonly<Record<string, string>> = grammarCategories;
const grammarByLevel = new Map(JLPT_LEVELS.map((level) => [level, grammarListFor(level).map((g) => {
  const upper = level === 'N2' || level === 'N1';
  // 英語の見出しは辞書と同じ見直し済みの語義を使う（例文の語義と対応させるため）。
  const meaning = grammarDictionaryEnglishMeaning(g);
  const clue = upper ? grammarClueOverrides[g.id] ?? vocabMeaningClue(meaning) : meaning;
  return { ...g, clue, forms: grammarPracticeForms(g.point), senses: glossKeys(clue) };
})]));
const grammarById = new Map([...grammarByLevel.values()].flatMap((items) => items.map((item) => [item.id, item] as const)));

export function grammarPracticeMeaning(id: string, lang = 'en'): string | undefined {
  return localizedClue(id, lang) ?? grammarById.get(id)?.clue;
}

// 語彙 音→意(受容): 🔊読み → 意味を4択。ダミー=同レベル・同品詞の意味。
export function vocabMeaningProblem(vId: string, seed = 1, n = 3, lang = 'en'): McProblem | null {
  const v = recognitionById.get(vId);
  if (!v?.meaning.trim()) return null;
  const senses = sensesBySpelling.get(v.spelling);
  const pool = (recognitionByLevel.get(v.level) ?? [])
    .filter((x) => !conflictsInMeaning(v, x) && !unsuitableVocab.has(x.word) && x.meaning.trim() && x.meaning !== v.meaning
      && !x.senses.some((sense) => senses?.has(sense)));
  const options = meaningChoices(lang, v, pool, (x) => x.meaning, (x) => inferPos(x.meaning), n, seed);
  return options && { itemId: v.id, facet: 'meaning', promptKind: 'audio', prompt: v.reading, ...options };
}

// 語彙 読み認識(受容): 漢字を含む語 → 読みを4択。別の読みがある同じ表記は単語単体の出題から外す。
export function vocabReadingProblem(vId: string, seed = 1, n = 3): McProblem | null {
  const v = recognitionById.get(vId);
  if (!v || !kanji.test(v.word) || !kanaOnly.test(v.kana)
    || readingsBySpelling.get(v.spelling)?.size !== 1) return null;
  const answerKey = foldKanaSpellingVariants(v.kana);
  const readings = (recognitionByLevel.get(v.level) ?? [])
    .filter((x) => foldKanaSpellingVariants(x.kana) !== answerKey && kanaOnly.test(x.kana) && !unsuitableVocab.has(x.word)
      && (!/^[ァ-ヶー]+$/.test(x.word) || /^[ァ-ヶー]+$/.test(v.word)));
  const spelling = hiragana(v.spelling);
  const prefix = spelling.match(/^[ぁ-ゖー]+/)?.[0] ?? '';
  const suffix = spelling.match(/[ぁ-ゖー]+$/)?.[0] ?? '';
  const matching = readings.filter(({ kana }) => kana.startsWith(prefix) && kana.endsWith(suffix));
  const candidates = new Set(matching.map(({ kana }) => foldKanaSpellingVariants(kana))).size >= n ? matching : readings;
  const pool = candidates.map(({ kana }) => ({ key: foldKanaSpellingVariants(kana), bucket: String(kana.length), item: kana }));
  const distractors = pickSimilar(answerKey, String(v.kana.length), pool, n, seed);
  if (distractors.length < n) return null; // ダミー不足=出題しない(4択を割らない)
  return { itemId: v.id, facet: 'on', promptKind: 'kanji', prompt: v.word, ...place(v.kana, distractors, seed) };
}

// 語彙 表記認識: 意味 → 正しい漢字表記の単語を4択。
export function vocabWritingProblem(vId: string, seed = 1, n = 3, lang = 'en'): McProblem | null {
  const v = recognitionById.get(vId);
  if (!v || !kanji.test(v.spelling) || /[～~〜]/.test(v.word) || !joyoSpelling(v.spelling)
    || unsuitableVocab.has(v.word)) return null;
  // 「傘を差す」など、辞書の注記で表記が見えてしまう部分を外す。
  const prompt = practiceVocabClue(v, lang);
  if (!prompt) return null;
  const senses = sensesBySpelling.get(v.spelling) ?? new Set<string>();
  const displayedSenses = new Set(glossKeys(prompt));
  const spellingKey = foldKanaSpellingVariants(v.spelling);
  const peers = (recognitionByLevel.get(v.level) ?? [])
    .filter((x) => !conflictsInMeaning(v, x) && !unsuitableVocab.has(x.word)
      && kanji.test(x.spelling) && joyoSpelling(x.spelling) && !/[～~〜]/.test(x.word)
      && foldKanaSpellingVariants(x.spelling) !== spellingKey
      && !(x.kana === v.kana && x.spellingStem === v.spellingStem)
      && ![...(sensesBySpelling.get(x.spelling) ?? [])].some((sense) => senses.has(sense))
      && (lang === 'en' || !glossKeys(practiceVocabClue(x, lang)).some((sense) => displayedSenses.has(sense))));
  const letters = new Set(Array.from(v.spelling).filter((char) => kanji.test(char)));
  const candidates: Candidate<string>[] = peers.map((x) => ({
    key: foldKanaSpellingVariants(x.spelling), item: x.word,
    bucket: Array.from(x.spelling).some((char) => letters.has(char)) ||
      (x.spelling.length === v.spelling.length && (x.kana[0] === v.kana[0] || x.kana.at(-1) === v.kana.at(-1)))
      ? 'similar' : 'other',
  }));
  const homophoneKeys = new Set(peers.filter((x) => x.kana === v.kana).map((x) => foldKanaSpellingVariants(x.spelling)));
  const homophones = candidates.filter((x) => homophoneKeys.has(x.key));
  const near = candidates.filter((x) => !homophoneKeys.has(x.key));
  const first = n > 0 ? pickSimilar(spellingKey, 'similar', homophones, 1, seed) : [];
  const others = n > first.length ? pickSimilar(spellingKey, 'similar', near, n - first.length, seed + 1) : [];
  const distractors = [...first, ...others];
  if (distractors.length < n) return null; // ダミー不足=出題しない(4択を割らない)
  return { itemId: v.id, facet: 'kanji_write', promptKind: 'grammar', prompt, ...place(v.word, distractors, seed) };
}

// 漢字 意味(受容・明快字のみ): 字 → 意味を4択。ダミー=同レベルの別字の意味。
export function kanjiMeaningProblem(ch: string, seed = 1, n = 3): McProblem | null {
  const card = KANJI[ch];
  if (!card || !FACETS[ch]?.meaningClear) return null; // bound字は意味問題を出さない
  const pool: Candidate<string>[] = Object.entries(KANJI)
    .filter(([c, k]) => c !== ch && k.level === card.level && FACETS[c]?.meaningClear && k.glossShort !== card.glossShort)
    .map(([, k]) => ({ key: k.glossShort, bucket: 'other', item: k.glossShort }));
  const distractors = pickSimilar(card.glossShort, 'other', pool, n, seed);
  return { itemId: `kanji:${ch}`, facet: 'kanji_meaning', promptKind: 'kanji', prompt: ch, ...place(card.glossShort, distractors, seed) };
}

// 文法 意味(受容・意味が言える点): 文法点 → 意味を4択。ダミー=同レベルの別文法点の意味。
export function grammarMeaningProblem(gId: string, seed = 1, n = 3, lang = 'en'): McProblem | null {
  const g = grammarById.get(gId);
  if (!g?.clue.trim()) return null;
  const upper = g.level === 'N2' || g.level === 'N1';
  const eligible = (grammarByLevel.get(g.level) ?? []).filter((x) => x.clue.trim() && x.clue !== g.clue
    && !x.forms.some((form) => g.forms.some((own) => own === form || (
      Math.min(own.length, form.length) >= 2 && (own.startsWith(form) || form.startsWith(own)))))
    && !x.senses.some((sense) => g.senses.includes(sense)));
  const distinctFunctions = upper && grammarCategory[g.id] ? eligible.filter((x) => grammarCategory[x.id] !== grammarCategory[g.id]) : eligible;
  const source = new Set(distinctFunctions.map((x) => x.clue)).size >= n ? distinctFunctions : eligible;
  const options = meaningChoices(lang, g, source, (x) => x.clue,
    (x) => x.clue.length >= g.clue.length * 0.65 && x.clue.length <= g.clue.length * 1.5 ? 'close' : 'other',
    n, seed);
  const prompt = g.id === 'n2-g-133' ? '動詞のます形（「ます」を除く）＋ 次第（しだい）' : g.point;
  return options && { itemId: g.id, facet: 'g_meaning', promptKind: 'grammar', prompt, ...options };
}

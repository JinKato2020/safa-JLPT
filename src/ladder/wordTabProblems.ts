// 単語タブの受容MC問題(4択)を実データ+distractorから組む。設計書 §2.1, §3.5。
// 産出系(かなタイル/完全並べ替え/書き取り)は別形式のため別モジュール。
import { JLPT_LEVELS } from '../engine/engine';
import { grammarListFor, vocabListFor } from '../words/levelList';
import { normalizeKanaLookup as hiragana } from '../words/kana';
import kanjiCards from '../data/words/kanjiCards.json';
import kanjiFacets from '../data/words/kanjiFacets.json';
import grammarCategories from '../data/dict/grammarCategory.json';
import { Facet } from './mastery';
import { Candidate, inferPos, pickSimilar } from './distractor';
import { mulberry32 } from './rng';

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
/** 辞書の用例で日本語の答えが見えてしまう部分を除き、意味の手がかりを残す。 */
export function vocabMeaningClue(meaning: string): string {
  return meaning.replace(/[（(][^()（）]*[）)]/g, (note) => japanese.test(note) ? '' : note)
    .split(';').map((part) => part.trim()).filter((part) => part && !japanese.test(part)).join('; ');
}
const glossKeys = (meaning: string) => meaning.toLowerCase().replace(/\([^()]*\)/g, '')
  .split(/[,;]/).map((part) => part.trim().replace(/^to\s+/, '')).filter(Boolean);
const recognitions = JLPT_LEVELS.flatMap(vocabListFor).map((item) => ({
  ...item, spelling: item.word.normalize('NFKC'), kana: hiragana(item.reading), senses: glossKeys(item.meaning),
}));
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
  const clue = upper ? grammarClueOverrides[g.id] ?? vocabMeaningClue(g.meaning) : g.meaning;
  return { ...g, clue, forms: grammarPracticeForms(g.point), senses: glossKeys(clue) };
})]));
const grammarById = new Map([...grammarByLevel.values()].flatMap((items) => items.map((item) => [item.id, item] as const)));

export function grammarPracticeMeaning(id: string): string | undefined {
  return grammarById.get(id)?.clue;
}

// 語彙 音→意(受容): 🔊読み → 意味を4択。ダミー=同レベル・同品詞の意味。
export function vocabMeaningProblem(vId: string, seed = 1, n = 3): McProblem | null {
  const v = recognitionById.get(vId);
  if (!v?.meaning.trim()) return null;
  const senses = sensesBySpelling.get(v.spelling);
  const pool = (recognitionByLevel.get(v.level) ?? [])
    .filter((x) => x.spelling !== v.spelling && x.meaning.trim() && x.meaning !== v.meaning
      && !x.senses.some((sense) => senses?.has(sense)))
    .map((x) => ({ key: x.meaning, bucket: inferPos(x.meaning), item: x.meaning }));
  const distractors = pickSimilar(v.meaning, inferPos(v.meaning), pool, n, seed);
  if (distractors.length < n) return null;
  return { itemId: v.id, facet: 'meaning', promptKind: 'audio', prompt: v.reading, ...place(v.meaning, distractors, seed) };
}

// 語彙 読み認識(受容): 漢字を含む語 → 読みを4択。別の読みがある同じ表記は単語単体の出題から外す。
export function vocabReadingProblem(vId: string, seed = 1, n = 3): McProblem | null {
  const v = recognitionById.get(vId);
  if (!v || !kanji.test(v.word) || !kanaOnly.test(v.kana)
    || readingsBySpelling.get(v.spelling)?.size !== 1) return null;
  const readings = (recognitionByLevel.get(v.level) ?? [])
    .filter((x) => x.kana !== v.kana && kanaOnly.test(x.kana));
  const spelling = hiragana(v.spelling);
  const prefix = spelling.match(/^[ぁ-ゖー]+/)?.[0] ?? '';
  const suffix = spelling.match(/[ぁ-ゖー]+$/)?.[0] ?? '';
  const matching = readings.filter(({ kana }) => kana.startsWith(prefix) && kana.endsWith(suffix));
  const candidates = new Set(matching.map(({ kana }) => kana)).size >= n ? matching : readings;
  const pool = candidates.map(({ kana }) => ({ key: kana, bucket: String(kana.length), item: kana }));
  const distractors = pickSimilar(v.kana, String(v.kana.length), pool, n, seed);
  if (distractors.length < n) return null; // ダミー不足=出題しない(4択を割らない)
  return { itemId: v.id, facet: 'on', promptKind: 'kanji', prompt: v.word, ...place(v.kana, distractors, seed) };
}

// 語彙 表記認識: 意味 → 正しい漢字表記の単語を4択。
export function vocabWritingProblem(vId: string, seed = 1, n = 3): McProblem | null {
  const v = recognitionById.get(vId);
  if (!v || !kanji.test(v.spelling) || /[～~]/.test(v.word)) return null;
  // 「傘を差す」など、辞書の注記で表記が見えてしまう部分を外す。
  const prompt = vocabMeaningClue(v.meaning);
  if (!prompt) return null;
  const senses = sensesBySpelling.get(v.spelling) ?? new Set<string>();
  const peers = (recognitionByLevel.get(v.level) ?? [])
    .filter((x) => x.spelling !== v.spelling && kanji.test(x.spelling) && !/[～~]/.test(x.word)
      && x.meaning !== v.meaning && ![...(sensesBySpelling.get(x.spelling) ?? [])].some((sense) => senses.has(sense)));
  const letters = new Set(Array.from(v.spelling).filter((char) => kanji.test(char)));
  const candidates: Candidate<string>[] = peers.map((x) => ({
    key: x.spelling, item: x.word,
    bucket: Array.from(x.spelling).some((char) => letters.has(char)) ||
      (x.spelling.length === v.spelling.length && (x.kana[0] === v.kana[0] || x.kana.at(-1) === v.kana.at(-1)))
      ? 'similar' : 'other',
  }));
  const homophoneKeys = new Set(peers.filter((x) => x.kana === v.kana).map((x) => x.spelling));
  const homophones = candidates.filter((x) => homophoneKeys.has(x.key));
  const near = candidates.filter((x) => !homophoneKeys.has(x.key));
  const first = n > 0 ? pickSimilar(v.spelling, 'similar', homophones, 1, seed) : [];
  const others = n > first.length ? pickSimilar(v.spelling, 'similar', near, n - first.length, seed + 1) : [];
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
export function grammarMeaningProblem(gId: string, seed = 1, n = 3): McProblem | null {
  const g = grammarById.get(gId);
  if (!g?.clue.trim()) return null;
  const upper = g.level === 'N2' || g.level === 'N1';
  const eligible = (grammarByLevel.get(g.level) ?? []).filter((x) => x.clue.trim() && x.clue !== g.clue
    && !x.forms.some((form) => g.forms.includes(form)) && !x.senses.some((sense) => g.senses.includes(sense)));
  const distinctFunctions = upper && grammarCategory[g.id] ? eligible.filter((x) => grammarCategory[x.id] !== grammarCategory[g.id]) : eligible;
  const source = new Set(distinctFunctions.map((x) => x.clue)).size >= n ? distinctFunctions : eligible;
  const pool: Candidate<string>[] = source.map((x) => ({
    key: x.clue, item: x.clue,
    bucket: x.clue.length >= g.clue.length * 0.65 && x.clue.length <= g.clue.length * 1.5 ? 'close' : 'other',
  }));
  const distractors = pickSimilar(g.clue, 'close', pool, n, seed);
  if (distractors.length < n) return null;
  return { itemId: g.id, facet: 'g_meaning', promptKind: 'grammar', prompt: g.point, ...place(g.clue, distractors, seed) };
}

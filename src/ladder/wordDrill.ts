// 単語タブ「新形式問題」の出題生成。試験タブ(本番形式)とは独立した産出/受容問題。
//  ・vProduce  語彙: 意味 → かなタイルで単語を組む(産出)。itemId=<vocabId>#produce → 語彙カバー率。
//  ・gBuild    文法: 例文の空所に入る文法語を、かなタイルを順に並べて作る(産出)。itemId=<gId>#gbuild → 文法カバー率。
//               ※文の並べ替えは日本語の語順自由で答えが一意にならないため廃止。文法語の綴りは一意=堅牢。
//  ・gMeaning  文法: 文法点の意味を4択(受容)。itemId=<gId>#gmeaning → 文法カバー率。
// 出題順は SRS(state.items の忘却/未習を優先)。専門用語はUIに出さない。タイルは約8個(ダミー多め)。
import grammarDrillBlank from '../data/shared/grammarDrillBlank.json';
import vocabProduceOverride from '../data/shared/vocabProduceOverride.json';
import { meaningIn, VOCAB_EXAMPLE, VOCAB_FURIGANA, type GrammarItem } from '../data';
import { grammarListFor, vocabListFor } from '../words/levelList';
import { foldKanaSpellingVariants, normalizeKanaLookup } from '../words/kana';
import { PRACTICE_ADDITIONS } from '../data/content/practiceCatalog';
import { OFFLINE_DICTIONARY_VOCAB, UPPER_GRAMMAR_EXAMPLES, UPPER_VOCAB_EXAMPLES } from '../data/dictView';
// 産出(語彙パズル)の上書き。機械的な～除去では正しい産出形にならない語(いくら～ても→いくら/～おわる→おわり)用。
const PRODUCE_OVERRIDE = (vocabProduceOverride as { items: Record<string, { reading: string; example: string }> }).items;
import {
  grammarMeaningProblem, grammarPracticeForms, grammarPracticeMeaning, stripGrammarRuby,
  practiceVocabClue, vocabMeaningProblem, vocabReadingProblem, vocabWritingProblem,
} from './wordTabProblems';
import { mulberry32 } from './rng';

export type DrillKind = 'vProduce' | 'gBuild' | 'gMeaning' | 'vMeaning' | 'vReading' | 'vWriting' | 'mixed';

export type DrillProblem =
  | { kind: 'vProduce'; itemId: string; prompt: string; hint?: string; example?: string; reading: string; answer: string[]; tiles: string[] }
  | { kind: 'gBuild'; itemId: string; prompt: string; hint?: string; reading: string; answer: string[]; tiles: string[] }
  | { kind: 'gMeaning'; itemId: string; prompt: string; choices: string[]; answerIndex: number; example?: string; hit?: string }
  // 語彙 意味認識(受容): 語(表記)を単独提示→意味を4択。文脈が無いので当てずっぽが効かない。reading=採点後に表示。
  | { kind: 'vMeaning'; itemId: string; prompt: string; reading: string; choices: string[]; answerIndex: number }
  // 語彙 読み認識(受容): 語(表記)を単独提示→読みを4択。ルビは出さない(ルビ=答え)。meaning=採点後に表示。
  | { kind: 'vReading'; itemId: string; prompt: string; meaning: string; choices: string[]; answerIndex: number }
  // 語彙 表記認識(受容・かたち): 意味を提示→正しい漢字表記の語を4択。文脈なし。reading=採点後に表示。
  | { kind: 'vWriting'; itemId: string; prompt: string; reading: string; choices: string[]; answerIndex: number };

type V = { id: string; level: string; word: string; reading: string; meaning: string };
const TARGET_TILES = 8; // タイル総数の目安(答えのモーラ＋ダミー)

// 拗音・小書き・長音は直前のかなに結合して1タイル(モーラ)にする。促音「っ」は独立タイルのまま。
const COMBINE = new Set(['ゃ', 'ゅ', 'ょ', 'ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'ゎ', 'ー', 'ャ', 'ュ', 'ョ', 'ァ', 'ィ', 'ゥ', 'ェ', 'ォ', 'ヮ']);
export function toMorae(reading: string): string[] {
  const out: string[] = [];
  for (const ch of reading) {
    if (COMBINE.has(ch) && out.length) out[out.length - 1] += ch;
    else out.push(ch);
  }
  return out;
}
const KANA_POOL = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ'.split('');
// カタカナ語(アパート/カメラ等)の産出用タイル。ひらがな→カタカナは符号位置 +0x60。
const KATAKANA_POOL = KANA_POOL.map((h) => String.fromCharCode(h.charCodeAt(0) + 0x60));
const isKatakana = (s: string) => /[ァ-ヶ]/.test(s);

const strip = (s: string) => (s || '').replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '');

function shuffle<T>(arr: T[], seed: number): T[] {
  const rng = mulberry32(seed);
  return arr.map((v) => ({ v, r: rng() })).sort((a, b) => a.r - b.r).map((x) => x.v);
}

function canAssemble(tiles: string[], reading: string[]): boolean {
  const available = tiles.map(foldKanaSpellingVariants);
  for (const mora of reading) {
    const index = available.indexOf(foldKanaSpellingVariants(mora));
    if (index < 0) return false;
    available.splice(index, 1);
  }
  return true;
}

// 答えのモーラ＋ダミーで約8タイルを作る。ダミー=答えに無いかな。カタカナ語はカタカナのダミーを使う。
function buildTiles(answer: string[], seed: number, alternatives: string[][] = []): string[] {
  const inAns = new Set(answer.map(foldKanaSpellingVariants));
  const distractCount = Math.max(2, TARGET_TILES - answer.length);
  const hasKatakana = answer.some(isKatakana);
  const hasHiragana = answer.some((part) => /[ぁ-ゖ]/.test(part));
  const src = hasKatakana && hasHiragana ? [...KANA_POOL, ...KATAKANA_POOL] : hasKatakana ? KATAKANA_POOL : KANA_POOL;
  const tiles = [...answer];
  for (const tile of shuffle(src.filter((tile) => !inAns.has(foldKanaSpellingVariants(tile))), seed)) {
    if (tiles.length >= answer.length + distractCount) break;
    const key = foldKanaSpellingVariants(tile);
    if (inAns.has(key)) continue;
    if (!alternatives.some((other) => canAssemble([...tiles, tile], other))) {
      tiles.push(tile);
      inAns.add(key);
    }
  }
  return shuffle(tiles, seed ^ 0x9e3779b9);
}

// ── 語彙 産出(意味→かな) ────────────────────────────────
// 接辞(～付き)は ～ を外した形で作問する(ユーザー方針: 接辞は～を外して例文の中でパズル化)。
const stripWave = (s: string) => s.replace(/[～~〜]/g, '');
type VocabPuzzle = Omit<Extract<DrillProblem, { kind: 'vProduce' }>, 'tiles'>;
const singleKanjiReadings = new Map<string, Set<string>>();
for (const { word, reading } of OFFLINE_DICTIONARY_VOCAB) {
  const char = stripWave(word).trim();
  if (!/^\p{Unified_Ideograph}$/u.test(char)) continue;
  const readings = singleKanjiReadings.get(char) ?? new Set<string>();
  if (reading) readings.add(normalizeKanaLookup(stripWave(reading)));
  singleKanjiReadings.set(char, readings);
}

function prepareVocabPuzzle(v: V, lang = 'en'): VocabPuzzle | null {
  const ov = PRODUCE_OVERRIDE[v.id];
  const word = stripWave(v.word).trim();
  const reading = (ov?.reading ?? stripWave(v.reading)).trim().normalize('NFKC');
  const prompt = practiceVocabClue(v, lang);
  if (!word || !prompt || !/^[ぁ-ゖァ-ヶー]+$/.test(reading) || (singleKanjiReadings.get(word)?.size ?? 0) > 1) return null;
  const answer = toMorae(reading);
  if (answer.length < 2 || answer.length > 8) return null;
  const source = UPPER_VOCAB_EXAMPLES[v.id];
  const dictionaryExample = VOCAB_EXAMPLE[v.id]?.ja ?? '';
  const ruby = VOCAB_FURIGANA[v.id];
  const exampleWithReading = ruby && stripGrammarRuby(ruby) === stripGrammarRuby(dictionaryExample) ? ruby : dictionaryExample;
  const target = ov?.reading ?? word;
  // 空欄に解答がそのまま入る例文だけを出題中に表示する。活用した形は辞書の例文で確認できる。
  const sentence = ov?.example ?? source?.ja ?? exampleWithReading;
  const context = !ov && source && source.target !== target ? null : annotatedBlank(sentence, target);
  const readingKey = normalizeKanaLookup(reading);
  const example = context && normalizeKanaLookup(context.blank.reading) === readingKey
    && !context.prompt.includes(word) && !normalizeKanaLookup(context.prompt).includes(readingKey)
    ? context.prompt : undefined;
  if ((ov || word !== v.word) && !example) return null;
  const hint = !ov && normalizeKanaLookup(word) !== normalizeKanaLookup(reading) ? word : undefined;
  return { kind: 'vProduce', itemId: `${v.id}#produce`, prompt, hint, example, reading, answer };
}

export function produceEligible(level: string): V[] {
  return vocabListFor(level).filter((v) => prepareVocabPuzzle(v) !== null);
}

// ── 文法 産出(例文の空所に文法語をかなタイルで作る) ─────────
const isKana = (s: string) => /^[ぁ-ゖァ-ヶーん]+$/.test(s);
// 文法点のクリーンなかな表層形(だけ/ちゃいけない 等)。複数形は先頭、〜や記号は除去。
const DRILL_BLANK: Record<string, { target: string; reading: string }> = {
  ...grammarDrillBlank,
  ...Object.fromEntries(PRACTICE_ADDITIONS.grammar.flatMap(({ id, blank }) => blank ? [[id, blank] as const] : [])),
};
// 漢字（かな）→ かな で純かな読みを得る(#2: 漢字を含む文法点の読みタイル用)。
const toKanaReading = (s: string): string =>
  s.replace(/[一-龥々〆ヶ]+（([ぁ-ゖァ-ヶー]+)）/g, '$1').replace(/（[^）]*）/g, '');
const onceIn = (ex: string, s: string): boolean => {
  if (!s) return false;
  const i = ex.indexOf(s);
  return i >= 0 && ex.indexOf(s, i + s.length) < 0;
};
type Blank = { target: string; reading: string }; // target=例文中の空所にする連続部分 / reading=純かな
// 下位級の例文で、かな表層またはルビ付きの表記が一度だけ現れる場合に使う。
function resolveBlank(g: GrammarItem): Blank | null {
  const ex = g.exampleJa;
  if (!ex) return null;
  const kana = strip(g.point).split(/[・／/、,]/)[0].replace(/[〜～\s　]/g, ''); // 既存: かな表層
  if (kana && isKana(kana) && kana.length >= 2 && kana.length <= 8 && onceIn(ex, kana)) return { target: kana, reading: kana };
  const token = g.point.split(/[・／/、,]/)[0].replace(/[〜～\s　]/g, ''); // #2: ふりがな込みトークン(漢字含む)
  if (token && /[一-龥]/.test(token) && onceIn(ex, token)) {
    const reading = toKanaReading(token);
    if (isKana(reading) && toMorae(reading).length >= 2 && toMorae(reading).length <= 8) return { target: token, reading };
  }
  return null;
}
type GrammarPuzzle = { g: GrammarItem; blank: Blank; prompt: string };
// 語尾や接続を例文に残すと、同時に成り立つ短い形と区別しやすい。
const puzzleTargets: Readonly<Record<string, string>> = {
  'n1-g-25': '早いか', 'n1-g-187': 'というもの', 'n1-g-193': 'ても元々', 'n1-g-220': 'もなると',
  'n2-g-32': 'かの', 'n2-g-58': 'まま', 'n2-g-171': 'とか',
};
const puzzleSynonyms: Readonly<Record<string, string[]>> = {
  'n1-g-25': ['や', 'やいなや'], 'n1-g-220': ['もなれば'], 'n2-g-190': ['ようは'],
};

/** 空所の範囲は例文の文字列と完全一致させ、付属するルビを空所の外に残さない。 */
function annotatedBlank(example: string, target: string): Pick<GrammarPuzzle, 'blank' | 'prompt'> | null {
  const tokens = [...example.matchAll(/([\p{Unified_Ideograph}々〆〇ヶ]+)[（(]([ぁ-ゖァ-ヶー]+)[）)]|([\s\S])/gu)]
    .map(([raw, base, reading]) => ({ raw, base: base ?? raw, reading: reading ?? raw }));
  const surface = tokens.map(({ base }) => base).join('');
  if (!onceIn(surface, target)) return null;
  const start = surface.indexOf(target);
  const end = start + target.length;
  let offset = 0;
  const boundaries = [0];
  for (const { base } of tokens) {
    offset += base.length;
    boundaries.push(offset);
  }
  const first = boundaries.indexOf(start);
  const last = boundaries.indexOf(end);
  if (first < 0 || last < 0) return null;
  const reading = tokens.slice(first, last).map((token) => token.reading).join('');
  if (!isKana(reading) || toMorae(reading).length < 2 || toMorae(reading).length > 8) return null;
  const collected = (from: number, to?: number) => tokens.slice(from, to).map(({ raw }) => raw).join('');
  const prompt = collected(0, first) + '〔　　〕' + collected(last);
  return { blank: { target, reading }, prompt };
}

function upperGrammarPuzzle(g: GrammarItem): Pick<GrammarPuzzle, 'blank' | 'prompt'> | null {
  const lesson = UPPER_GRAMMAR_EXAMPLES[g.id];
  const examples = [{ ja: g.exampleJa, target: lesson?.baseTarget }, ...(lesson?.extra ?? [])];
  const forms = grammarPracticeForms(g.point).sort((a, b) => b.length - a.length);
  for (const { ja, target } of examples) {
    const narrowed = puzzleTargets[g.id] && annotatedBlank(ja, puzzleTargets[g.id]);
    if (narrowed) return narrowed;
    const highlighted = stripGrammarRuby(target ?? ja);
    for (const form of forms) {
      if (!highlighted.includes(form)) continue;
      const puzzle = annotatedBlank(ja, form);
      if (puzzle) return puzzle;
    }
  }
  return null;
}

function otherGrammarForms(g: GrammarItem, reading: string): string[][] {
  return [...grammarPracticeForms(toKanaReading(g.point)), ...(puzzleSynonyms[g.id] ?? [])]
    .filter((form) => form !== reading && isKana(form)).map(toMorae);
}

export function buildEligible(level: string): GrammarPuzzle[] {
  return grammarListFor(level).flatMap((g) => {
    if (!g.exampleJa || !grammarPracticeMeaning(g.id)) return [];
    const override = DRILL_BLANK[g.id];
    if (!puzzleTargets[g.id] && override && onceIn(g.exampleJa, override.target) && isKana(override.reading)
      && toMorae(override.reading).length >= 2 && toMorae(override.reading).length <= 8) {
      return [{ g, blank: override, prompt: g.exampleJa.replace(override.target, '〔　　〕') }];
    }
    if (g.level === 'N2' || g.level === 'N1') {
      const puzzle = upperGrammarPuzzle(g);
      return puzzle ? [{ g, ...puzzle }] : [];
    }
    const blank = resolveBlank(g);
    return blank ? [{ g, blank, prompt: g.exampleJa.replace(blank.target, '〔　　〕') }] : [];
  }).filter(({ g, blank }) => {
    const answer = toMorae(blank.reading);
    return !otherGrammarForms(g, blank.reading).some((form) => form.length === answer.length && canAssemble(answer, form));
  });
}
function gBuild(src: GrammarPuzzle, seed: number, lang: string): DrillProblem {
  const answer = toMorae(src.blank.reading);
  const alternatives = otherGrammarForms(src.g, src.blank.reading).filter((form) => !canAssemble(answer, form));
  const localized = grammarPracticeMeaning(src.g.id, lang);
  const normalized = localized && normalizeKanaLookup(localized);
  const hint = normalized && !normalized.includes(normalizeKanaLookup(src.blank.reading))
    ? localized : grammarPracticeMeaning(src.g.id);
  return { kind: 'gBuild', itemId: `${src.g.id}#gbuild`, prompt: src.prompt,
    hint, reading: src.blank.reading, answer, tiles: buildTiles(answer, seed, alternatives) };
}

// ── 文法 意味(受容4択) ──────────────────────────────────
export function meaningEligible(level: string): GrammarItem[] {
  return grammarListFor(level).filter((g) => Boolean(grammarPracticeMeaning(g.id)));
}

// SRS優先度: 未習(state無し)を最優先、次に p(習得度)が低い順。state未提供なら seed シャッフル。
type DrillPriority = Record<string, { p: number }> | ((id: string) => number);

function orderBySrs<T>(items: T[], keyOf: (t: T) => string, itemsState: DrillPriority | undefined, seed: number): T[] {
  const shuffled = shuffle(items, seed);
  if (!itemsState) return shuffled;
  const score = typeof itemsState === 'function' ? itemsState : (id: string) => itemsState[id]?.p ?? -1;
  return shuffled.map(item => ({ item, score: score(keyOf(item)) })).sort((a, b) => a.score - b.score).map(entry => entry.item);
}

/** 指定形式・レベルの出題バッチ(count問)。itemsState を渡すと SRS(未習/低習得優先)で並べる。
 *  mixed=今日のオススメ: 語彙産出/文法作成/文法意味の3形式を横断で交互出題(単語タブ内で完結・試験タブとは独立)。 */
export function buildDrill(kind: DrillKind, level: string, count = 10, seed = 1, itemsState?: DrillPriority, lang = 'en'): DrillProblem[] {
  if (kind === 'mixed') {
    const per = Math.ceil(count / 3);
    const a = buildDrill('vProduce', level, per, seed, itemsState, lang);
    const b = buildDrill('gBuild', level, per, seed + 101, itemsState, lang);
    const g = buildDrill('gMeaning', level, per, seed + 202, itemsState, lang);
    const mixed: DrillProblem[] = [];
    for (let i = 0; i < per; i++) { if (a[i]) mixed.push(a[i]); if (b[i]) mixed.push(b[i]); if (g[i]) mixed.push(g[i]); }
    return mixed.slice(0, count);
  }
  if (kind === 'vProduce') {
    const pool = orderBySrs(vocabListFor(level), (v) => `${v.id}#produce`, itemsState, seed);
    const problems: DrillProblem[] = [];
    const words = new Set<string>();
    for (const v of pool) {
      if (problems.length >= count) break;
      if (words.has(v.word)) continue;
      const p = prepareVocabPuzzle(v, lang);
      if (!p) continue;
      problems.push({ ...p, tiles: buildTiles(p.answer, seed + problems.length * 7919) });
      words.add(v.word);
    }
    return problems;
  }
  if (kind === 'gBuild') {
    const pool = orderBySrs(buildEligible(level), (s) => `${s.g.id}#gbuild`, itemsState, seed);
    return pool.slice(0, count).map((s, i) => gBuild(s, seed + i * 7919, lang));
  }
  if (kind === 'vMeaning' || kind === 'vReading' || kind === 'vWriting') {
    const formats = {
      vMeaning: ['#vrecog_mean', vocabMeaningProblem],
      vReading: ['#vrecog_read', vocabReadingProblem],
      vWriting: ['#vrecog_write', vocabWritingProblem],
    } as const;
    const [unit, makeProblem] = formats[kind];
    const pool = orderBySrs(vocabListFor(level), (v) => v.id + unit, itemsState, seed);
    const problems: DrillProblem[] = [];
    const usedWords = new Set<string>();
    for (const v of pool) {
      if (problems.length >= count) break;
      if (usedWords.has(v.word)) continue;
      const p = makeProblem(v.id, seed + problems.length * 7919, 3, lang);
      if (!p) continue;
      const item = { itemId: v.id + unit, prompt: kind === 'vWriting' ? p.prompt : v.word, choices: p.choices, answerIndex: p.answerIndex };
      problems.push(kind === 'vReading' ? { ...item, kind, meaning: meaningIn(v.id, lang) ?? v.meaning } : { ...item, kind, reading: v.reading });
      usedWords.add(v.word);
    }
    return problems;
  }
  const pool = orderBySrs(meaningEligible(level), (g) => `${g.id}#gmeaning`, itemsState, seed);
  const questions: DrillProblem[] = [];
  for (const g of pool) {
    if (questions.length >= count) break;
    const p = grammarMeaningProblem(g.id, seed + questions.length * 7919, 3, lang);
    if (!p) continue;
    const hit = UPPER_GRAMMAR_EXAMPLES[g.id]?.baseTarget ?? g.point;
    questions.push({ kind: 'gMeaning', itemId: `${g.id}#gmeaning`, prompt: p.prompt,
      choices: p.choices, answerIndex: p.answerIndex, example: g.exampleJa, hit });
  }
  return questions;
}

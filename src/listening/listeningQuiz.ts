// 聞き取りドリルの出題生成(純関数)。rng注入でテスト可能・毎回ダミーと順が変わる。
import { vocabIdForWord } from '../words/vocabIndex';
import { JLPT_LEVELS } from '../engine/engine';
import { foldKanaSpellingVariants, normalizeKanaLookup } from '../words/kana';
import { vocabListFor } from '../words/levelList';

export type LQItem = { id: string; word: string; reading: string; meaning: string; readingsForWord?: ReadonlySet<string> };
export type KanjiRep = {
  id: string; char: string; level: string; bound: boolean; word: string; reading: string;
  sameSoundChars?: ReadonlySet<string>;
};
export type LQQuestion = {
  answerId: string;
  audioVocabId: string | null; // mp3再生用(あればplayVocab、無ければTTS)
  audioReading: string;        // TTS用の読み
  audioWord?: string;          // 熟語を聞かせる漢字問題の答え合わせに使う。
  audioChar?: string;          // 漢字ドリル専用: kanji mp3再生用(audioVocabId無い時のフォールバック元)
  choices: string[];
  answerIndex: number;
};

const KANJI_RE = /[一-龿々〆]/;
function kanjiSet(s: string): Set<string> { const o = new Set<string>(); for (const c of s ?? '') if (KANJI_RE.test(c)) o.add(c); return o; }
function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)) % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function pickItems<T extends { id: string }>(pool: T[], count: number, rng: () => number): T[] {
  return shuffle(pool, rng).slice(0, Math.min(count, pool.length));
}

const readingKey = (reading: string | undefined | null) => foldKanaSpellingVariants(normalizeKanaLookup(reading?.trim() ?? ''));
const spellingKey = (word: string) => word.normalize('NFKC').trim();

const vocabularyByLevel = new Map(JLPT_LEVELS.map((level) => [level, vocabListFor(level)]));
const readingsBySpelling = new Map<string, Set<string>>();
for (const items of vocabularyByLevel.values()) for (const item of items) {
  const spelling = spellingKey(item.word);
  const readings = readingsBySpelling.get(spelling) ?? new Set<string>();
  readings.add(readingKey(item.reading));
  readingsBySpelling.set(spelling, readings);
}

/** 語彙リストの同じ級から、単独で読み上げられる語を取り出す。 */
export function vocabListeningPool(level: (typeof JLPT_LEVELS)[number]): LQItem[] {
  return (vocabularyByLevel.get(level) ?? []).flatMap((item) => {
    if (!/^[ぁ-ゖー]+$/.test(readingKey(item.reading)) || /[～~〜]/.test(item.word) || item.word === 'では') return [];
    return [{ ...item, readingsForWord: readingsBySpelling.get(spellingKey(item.word)) }];
  });
}

/** 語彙ダミー: 共通漢字>読み長/かな一致 でスコアし近いプールから。不足は補充。 */
export function nearDistractors(correct: LQItem, pool: LQItem[], count: number, rng: () => number): LQItem[] {
  const ck = kanjiSet(correct.word);
  const cr = readingKey(correct.reading);
  const correctWord = spellingKey(correct.word);
  const kanaScript = (word: string) => /^[ァ-ヶー]+$/.test(word) ? 'kata' : /^[ぁ-ゖー]+$/.test(word) ? 'hira' : 'mixed';
  const script = kanaScript(correctWord);
  if (!cr) return [];
  // 同じ表記に登録された別の読みも調べ、正解の音で読める選択肢を全て除く。
  const conflicting = new Set(pool.filter((p) => readingKey(p.reading) === cr || p.readingsForWord?.has(cr))
    .map((p) => spellingKey(p.word)));
  const scored = pool
    .map((p) => ({ p, word: spellingKey(p.word), reading: readingKey(p.reading) }))
    .filter(({ p, word, reading }) => p.id !== correct.id && word !== correctWord
      && reading && !conflicting.has(word) && p.meaning !== correct.meaning
      && (script === 'mixed' || kanaScript(word) === script)
      && (correctWord.length < 2 || !/^\p{Unified_Ideograph}$/u.test(word)) && !/[～〜~]/.test(word))
    .map((candidate) => {
      const { p, reading: pr } = candidate;
      let s = 0; for (const k of kanjiSet(p.word)) if (ck.has(k)) s += 3;
      if (pr.length === cr.length) s += 1;
      if (pr[0] === cr[0] || pr[pr.length - 1] === cr[cr.length - 1]) s += 1;
      return { ...candidate, score: s };
    });
  scored.sort((a, b) => b.score - a.score);
  const boundary = Math.min(20, scored.filter(({ score }) => score > 0).length);
  const candidates = [...shuffle(scored.slice(0, boundary), rng), ...shuffle(scored.slice(boundary), rng)];
  const chosen: LQItem[] = [];
  const words = new Set<string>();
  const meanings = new Set<string>();
  const readings = new Set<string>();
  for (const { p, word, reading } of candidates) {
    if (chosen.length >= count) break;
    if (words.has(word) || meanings.has(p.meaning) || readings.has(reading)) continue;
    chosen.push(p);
    words.add(word);
    meanings.add(p.meaning);
    readings.add(reading);
  }
  return chosen;
}

export function buildVocabQuiz(items: LQItem[], pool: LQItem[], rng: () => number, count = items.length): LQQuestion[] {
  const questions: LQQuestion[] = [];
  const words = new Set<string>();
  const readings = new Set<string>();
  for (const it of items) {
    if (questions.length >= count) break;
    const word = spellingKey(it.word);
    const reading = readingKey(it.reading);
    if (!word || !reading || words.has(word) || readings.has(reading)) continue;
    const distractors = nearDistractors(it, pool, 3, rng);
    if (distractors.length < 3) continue;
    const options = shuffle([it, ...distractors], rng);
    questions.push({
      answerId: it.id,
      audioVocabId: it.id, // 同じ辞書IDの録音を優先。取得できない場合は端末で読み上げる。
      audioReading: it.reading,
      choices: options.map((o) => o.word),
      answerIndex: options.findIndex((o) => o.id === it.id),
    });
    words.add(word);
    readings.add(reading);
  }
  return questions;
}

/** 同じ級の字から、読み上げる語や既知の同音語に含まれる字を除いて選ぶ。 */
export function nearKanjiDistractors(correct: KanjiRep, pool: KanjiRep[], count: number, rng: () => number): KanjiRep[] {
  const candidates = pool.filter((item) => item.level === correct.level && item.char !== correct.char
    && readingKey(item.reading) !== readingKey(correct.reading) && !correct.word.includes(item.char)
    && !correct.sameSoundChars?.has(item.char));
  return shuffle(candidates, rng).slice(0, count);
}

export function buildKanjiQuiz(
  items: KanjiRep[], pool: KanjiRep[], rng: () => number, count = items.length,
): LQQuestion[] {
  const questions: LQQuestion[] = [];
  for (const it of items) {
    if (questions.length >= count) break;
    if (!it.reading.trim()) continue;
    const distractors = nearKanjiDistractors(it, pool, 3, rng);
    if (distractors.length < 3) continue;
    const options = shuffle([it, ...distractors], rng);
    const audioVocabId = it.bound || !it.word ? null : vocabIdForWord(it.word, it.reading);
    questions.push({
      // 面別マスタリーは char をキーに listen 面へ計上する(段階B②)。
      // 旧: it.id(=n5-k-1)だと facetMap が char と一致せず listen が記録されずカバー率に反映されなかった。
      answerId: it.char,
      audioVocabId,
      audioReading: it.reading,
      audioWord: !it.bound && it.word && it.word !== it.char ? it.word : undefined,
      audioChar: it.char,
      choices: options.map((o) => o.char),
      answerIndex: options.findIndex((o) => o.id === it.id),
    });
  }
  return questions;
}

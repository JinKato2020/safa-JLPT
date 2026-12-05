import { JLPT_LEVELS, type Level } from '../../engine/engine';
import type { GrammarItem, KanjiItem, VocabItem } from '..';

export type PracticeExample = { word: string; reading: string; gloss: string };
export type StrokeData = { strokes: string[]; medians: number[][][] };
type ReadingExamples = Partial<Record<'on' | 'kun', Record<string, PracticeExample>>>;
type PracticeVocab = VocabItem & { example?: { ja: string; en?: string } };
type PracticeGrammar = GrammarItem & { blank?: { target: string; reading: string } };
type PracticeKanji = KanjiItem & { examples?: ReadingExamples; strokeData?: StrokeData };
type PracticeCatalog = { vocab: PracticeVocab[]; grammar: PracticeGrammar[]; kanji: PracticeKanji[] };

export function practiceLevelForPath(path: string): Level | undefined {
  return JLPT_LEVELS.find((level) => path === `practice/v1_${level}.json`);
}

type Row = Record<string, unknown>;
const row = (value: unknown): value is Row => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const kana = (value: unknown): value is string => nonempty(value) && /^[ぁ-ゖァ-ヶー]+$/.test(value);
const strings = (values: unknown): values is string[] => Array.isArray(values) && values.every((value) => typeof value === 'string');

function validStrokeData(value: unknown, count: unknown): value is StrokeData {
  return row(value) && strings(value.strokes) && value.strokes.length === count && value.strokes.length > 0
    && value.strokes.every(nonempty) && Array.isArray(value.medians) && value.medians.length === count
    && value.medians.every((stroke) => Array.isArray(stroke) && stroke.length >= 2
      && stroke.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)));
}

function validExamples(value: unknown, item: Row): boolean {
  return row(value) && Object.entries(value).every(([kind, entries]) => {
    if ((kind !== 'on' && kind !== 'kun') || !row(entries)) return false;
    const readings = new Set(String(item[kind]).split(/[、,]/).map((reading) => reading.trim().replace(/[.-]/g, '')
      .replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60))));
    return Object.entries(entries).every(([reading, example]) => kana(reading) && readings.has(reading)
      && row(example) && nonempty(example.word) && example.word.includes(String(item.char))
      && kana(example.reading) && nonempty(example.gloss));
  });
}

/** 共通の形式検査。配信前に不整合を報告し、端末では不正なファイルをスキップする。 */
export function readPracticeFile(path: string, value: unknown): PracticeCatalog {
  const level = practiceLevelForPath(path);
  if (!level || !row(value) || value.schema !== 1 || value.level !== level) throw new Error(`${path}: ファイル名とschema・級を確認してください`);
  const catalog: PracticeCatalog = { vocab: [], grammar: [], kanji: [] };
  const ids = new Set<string>();
  const chars = new Set<string>();
  for (const kind of ['vocab', 'grammar', 'kanji'] as const) {
    const items = value[kind] ?? [];
    if (!Array.isArray(items)) throw new Error(`${path}: ${kind} は配列で指定してください`);
    for (const item of items) {
      const id = row(item) && item.id;
      const prefix = `${level.toLowerCase()}-${kind[0]}-`;
      const fail = () => new Error(`${path}: ${String(id || kind)} の必須データ、出題用データまたは重複を確認してください`);
      if (!row(item) || !nonempty(id) || !id.startsWith(prefix) || !/^\d+$/.test(id.slice(prefix.length))
        || ids.has(id) || !nonempty(item.meaning)) throw fail();
      ids.add(id);
      if (kind === 'vocab') {
        if (!nonempty(item.word) || !nonempty(item.reading) || !/^[ぁ-ゖァ-ヶー～~]+$/.test(item.reading)
          || (item.tags !== undefined && !strings(item.tags))) throw fail();
        const example = item.example;
        if (example !== undefined && (!row(example) || !nonempty(example.ja)
          || (example.en !== undefined && typeof example.en !== 'string'))) throw fail();
        catalog.vocab.push({ ...item, id, level, type: kind, category: 'moji_goi', tags: item.tags ?? [] } as PracticeVocab);
      } else if (kind === 'grammar') {
        if (!nonempty(item.point) || !nonempty(item.exampleJa)) throw fail();
        const blank = item.blank;
        if (blank !== undefined && (!row(blank) || !nonempty(blank.target) || !kana(blank.reading)
          || item.exampleJa.split(blank.target).length !== 2)) throw fail();
        catalog.grammar.push({ ...item, id, level, type: kind, category: 'bunpou',
          romaji: typeof item.romaji === 'string' ? item.romaji : '',
          exampleEn: typeof item.exampleEn === 'string' ? item.exampleEn : '' } as PracticeGrammar);
      } else {
        if (!nonempty(item.char) || !/^\p{Unified_Ideograph}$/u.test(item.char) || chars.has(item.char)
          || typeof item.on !== 'string' || typeof item.kun !== 'string' || !(item.on || item.kun).trim()
          || typeof item.strokes !== 'number' || !Number.isInteger(item.strokes) || item.strokes < 1
          || (item.examples !== undefined && !validExamples(item.examples, item))
          || (item.strokeData !== undefined && !validStrokeData(item.strokeData, item.strokes))) throw fail();
        chars.add(item.char);
        catalog.kanji.push({ ...item, id, level, type: kind, category: 'moji_goi', grade: 0 } as PracticeKanji);
      }
    }
  }
  return catalog;
}

export function loadPracticeCatalog(files: Record<string, unknown>, baseline: Iterable<{ id: string; char?: string }>,
  onInvalid: (error: unknown) => void = () => {}): PracticeCatalog {
  const catalog: PracticeCatalog = { vocab: [], grammar: [], kanji: [] };
  const ids = new Set<string>();
  const chars = new Set<string>();
  for (const { id, char } of baseline) {
    ids.add(id);
    if (char) chars.add(char);
  }
  for (const [path, file] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    if (!practiceLevelForPath(path)) continue;
    try {
      const { vocab, grammar, kanji } = readPracticeFile(path, file);
      const rows = [...vocab, ...grammar, ...kanji];
      const conflict = rows.find((item) => ids.has(item.id) || (item.type === 'kanji' && chars.has(item.char)));
      if (conflict) throw new Error(`${path}: 既存教材と重複する ${conflict.id}`);
      for (const item of rows) ids.add(item.id);
      for (const item of kanji) chars.add(item.char);
      catalog.vocab.push(...vocab);
      catalog.grammar.push(...grammar);
      catalog.kanji.push(...kanji);
    } catch (error) { onInvalid(error); }
  }
  return catalog;
}

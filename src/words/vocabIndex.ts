// 表記と読みが一致する対象の音声を使う。かなの種類だけが違う場合も同じ音声を使える。
// app語彙に無い漢字カード例語(根本/生ビール 等)は補助音声index(kx-*)で解決する。
import vocab from '../data/shared/vocab.json';
import kanjiExampleAudio from '../data/dict/kanjiExampleAudio.json';
import upper from '../data/dict/upperDictionary.json';
import { PRACTICE_ADDITIONS } from '../data/content/practiceCatalog';
import { normalizeKanaLookup } from './kana';

const INDEX = new Map<string, string>();
const KANA_INDEX = new Map<string, string>();
for (const v of [...vocab, ...kanjiExampleAudio, ...upper.vocab, ...PRACTICE_ADDITIONS.vocab]) {
  const key = `${v.word}|${v.reading}`;
  if (!INDEX.has(key)) INDEX.set(key, v.id);
  const kanaKey = `${v.word}|${normalizeKanaLookup(v.reading)}`;
  if (!KANA_INDEX.has(kanaKey)) KANA_INDEX.set(kanaKey, v.id);
}

export function vocabIdForWord(word: string, reading: string): string | null {
  return INDEX.get(`${word}|${reading}`) ?? KANA_INDEX.get(`${word}|${normalizeKanaLookup(reading)}`) ?? null;
}

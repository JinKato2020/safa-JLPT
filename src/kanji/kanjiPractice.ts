import { cardFaceReadings, formatKanjiReading, KANJI_RAW_READINGS, type KanjiCardLine } from '../data';
import { dictionaryKanjiByChar, dictionaryKanjiCard, KANJI_QUIZ_OTHER_READINGS } from '../data/dictView';
import flags from '../data/words/kanjiFacets.json';
import reps from '../data/words/kanjiDrillReps.json';
import joyo from '../data/dict/joyoReadings.json';

type PracticeReading = KanjiCardLine & { display: string };
type Representative = { bound: boolean; word: string; reading: string };
const legacyReps: Record<string, Representative> = reps;
const meaningFlags: Record<string, { meaningClear: boolean }> = flags;

export function kanjiMeaningAllowed(char: string, meaning: string): boolean {
  return Boolean(meaning.trim()) && (meaningFlags[char]?.meaningClear ?? true);
}

export function hiraganaReading(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
}

// 文化庁「常用漢字表の音訓索引」。参考辞書の表外読みは誤答判定用に別途使う。
const joyoReadings: Record<string, string[]> = joyo;
const upperPractice = (level: string) => level === 'N1' || level === 'N2';
export function kanjiPracticeEligible(char: string, level: string): boolean {
  return !upperPractice(level) || Boolean(joyoReadings[char]);
}

export function knownKanjiReadings(char: string): string[] {
  const raw = KANJI_RAW_READINGS[char] ?? dictionaryKanjiByChar(char);
  const readings = [...(joyoReadings[char] ?? []), ...(KANJI_QUIZ_OTHER_READINGS[char] ?? []),
    ...[raw?.on, raw?.kun].flatMap((part) => part?.split(/[、,]/) ?? [])];
  return [...new Set(readings.map((value) => hiraganaReading(value.trim()).replace(/[.\-]/g, '')).filter(Boolean))];
}

/** 練習にはその級で学ぶ、辞書カードと同じ読み・例語を使う。 */
export function kanjiPracticeReadings(char: string, level: string): PracticeReading[] {
  const legacy = cardFaceReadings(char, level);
  if (legacy.length) return legacy.map((row) => ({ ...row, display: formatKanjiReading(char, row.reading, row.type) }));

  const item = dictionaryKanjiByChar(char);
  if (!item?.level) return [];
  const kun = (item.kun ?? '').split(/[、,]/).map((raw) => hiraganaReading(raw.trim().replace(/-/g, '')));
  const common = new Set((joyoReadings[char] ?? []).map(hiraganaReading));
  return (dictionaryKanjiCard(char)?.readings ?? [])
    .filter((row) => row.reading !== 'めくら' && (!upperPractice(level) || common.has(row.reading))).map((row) => {
    let display = formatKanjiReading(char, row.reading, row.type);
    if (row.type === 'kun') {
      const marked = kun.find((raw) => raw.includes('.') && raw.replace(/\./g, '') === row.reading);
      if (marked) {
        const [stem, ...suffix] = marked.split('.');
        display = stem + '（' + suffix.join('') + '）';
      }
    }
    return { ...row, display };
  });
}

/** 既存音声を引き継ぎ、新しい字は自然に発音できる既存の例語を使う。 */
export function kanjiPracticeRepresentative(
  char: string,
  level: string,
  readings = kanjiPracticeReadings(char, level),
): Representative | undefined {
  const legacy = legacyReps[char];
  if (legacy) return legacy;
  const examples = readings.flatMap((row) => row.examples)
    .filter((example) => example.word.includes(char) && /^[ぁ-ゖー]+$/.test(hiraganaReading(example.reading)));
  // 単独で使える語を優先する。音読みしかない字は辞書の熟語を読む。
  const example = examples.find((row) => new RegExp('^' + char + '[ぁ-ゖー]*$').test(row.word)) ?? examples[0];
  return example ? { bound: false, word: example.word, reading: hiraganaReading(example.reading) } : undefined;
}

import { DICTIONARY_KANJI, DICTIONARY_VOCAB, KANJI_QUIZ_HOMOPHONES } from '../data/dictView';
import { hiraganaReading, kanjiPracticeEligible, kanjiPracticeReadings, kanjiPracticeRepresentative, knownKanjiReadings } from '../kanji/kanjiPractice';
import { foldKanaSpellingVariants } from '../words/kana';
import type { KanjiRep } from './listeningQuiz';

/** 同音語の表記や別の正しい読みを持つ字が、同じ設問の選択肢に並ばないようにする。 */
export function kanjiListeningPool(level: string): KanjiRep[] {
  const charactersByReading = new Map<string, Set<string>>();
  const addSpelling = (reading: string, word: string) => {
    const key = foldKanaSpellingVariants(hiraganaReading(reading));
    const characters = charactersByReading.get(key) ?? new Set<string>();
    for (const char of word) characters.add(char);
    charactersByReading.set(key, characters);
  };
  for (const word of DICTIONARY_VOCAB) {
    if (word.reading) addSpelling(word.reading, word.word);
  }
  for (const [reading, chars] of Object.entries(KANJI_QUIZ_HOMOPHONES)) addSpelling(reading, chars);
  const items = DICTIONARY_KANJI.flatMap(({ char, id, level: grade }) => {
    if (grade !== level || !kanjiPracticeEligible(char, level)) return [];
    const readings = kanjiPracticeReadings(char, level);
    for (const reading of knownKanjiReadings(char)) addSpelling(reading, char);
    for (const row of readings) {
      addSpelling(row.reading, char);
      for (const example of row.examples) addSpelling(example.reading, example.word);
    }
    const rep = kanjiPracticeRepresentative(char, level, readings);
    return rep ? [{ id, char, level, ...rep }] : [];
  });
  return items.map((item) => ({ ...item, sameSoundChars: charactersByReading.get(foldKanaSpellingVariants(hiraganaReading(item.reading))) }));
}

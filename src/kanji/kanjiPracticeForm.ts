import { meaningIn } from '../data';
import { PRACTICE_ADDITIONS } from '../data/content/practiceCatalog';
import similar from '../data/words/kanjiSimilar.json';
import { kanjiPracticeEligible, kanjiPracticeReadings, knownKanjiReadings } from './kanjiPractice';
import type { KFItem } from './kanjiForm';

const authored = new Map(PRACTICE_ADDITIONS.forms.map(({ char, similar }) => [char, similar]));
const legacy: Record<string, { formMakeable?: boolean; similar?: string[] }> = similar;

export function kanjiFormDistractors(char: string): string[] | undefined {
  const previous = legacy[char];
  return authored.get(char) ?? (previous?.formMakeable ? previous.similar : undefined);
}

export function kanjiPracticeForm(item: { char: string; level: string; meaning: string }, language: string): KFItem | null {
  if (!kanjiPracticeEligible(item.char, item.level)) return null;
  const readings = kanjiPracticeReadings(item.char, item.level);
  const kun = readings.filter((reading) => reading.type === 'kun').sort((a, b) => b.reading.length - a.reading.length);
  const reading = kun[0] ?? readings[0];
  const similar = kanjiFormDistractors(item.char)?.filter((char) => kanjiPracticeEligible(char, item.level)
    && (!reading || !knownKanjiReadings(char).includes(reading.reading)));
  if (!similar || similar.length < 3) return null;
  const meaning = meaningIn(item.char, language) ?? item.meaning;
  const hint = [meaning, reading?.display].filter(Boolean).join('　');
  return hint ? { char: item.char, hint, similar } : null;
}

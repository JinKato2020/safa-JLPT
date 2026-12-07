import { readPracticeFile } from './practiceContent';

export const DICTIONARY_CHANGES_PATH = 'lexicon/dictionaryChanges.json';

export type DictionaryExample = { ja: string; en: string; target: string; tr?: Record<string, string> };
type ExampleChanges = { add?: DictionaryExample[]; remove?: string[] };
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const sentences = (value: unknown): value is string[] => Array.isArray(value) && value.every(nonempty);
export const plainExample = (sentence: string) => sentence.replace(/([一-鿿々〆〇ヶ]+)[（(][ぁ-ゖァ-ヶー]+[）)]/g, '$1');

export function readDictionaryChanges(value: unknown) {
  if (!record(value) || value.schema !== 1 || !record(value.additions) || !sentences(value.hiddenIds)
    || !record(value.grammarExamples)) {
    throw new Error(`${DICTIONARY_CHANGES_PATH}: invalid schema, additions, hiddenIds or grammarExamples`);
  }
  const additions = Object.entries(value.additions).map(([level, items]) => {
    if (!record(items)) throw new Error(`${DICTIONARY_CHANGES_PATH}: invalid additions for ${level}`);
    return readPracticeFile(`practice/v1_${level}.json`, { ...items, schema: 1, level });
  });
  const grammarExamples = new Map<string, ExampleChanges>();
  for (const [id, entry] of Object.entries(value.grammarExamples)) {
    if (!/^n[1-5]-g-x?\d+$/.test(id) || !record(entry) || (entry.remove !== undefined && !sentences(entry.remove))
      || (entry.add !== undefined && (!Array.isArray(entry.add) || !entry.add.every(example => record(example)
        && nonempty(example.ja) && nonempty(example.en) && nonempty(example.target)
        && (example.tr === undefined || (record(example.tr) && Object.values(example.tr).every(nonempty))))))) {
      throw new Error(`${DICTIONARY_CHANGES_PATH}: invalid grammar examples for ${id}`);
    }
    grammarExamples.set(id, entry as ExampleChanges);
  }
  return { additions, hiddenIds: new Set(value.hiddenIds), grammarExamples };
}

export function applyGrammarExampleChanges(examples: readonly DictionaryExample[], changes?: ExampleChanges) {
  if (!changes) return examples;
  const removed = new Set(changes.remove?.map(plainExample));
  const shown = new Map(examples.filter(({ ja }) => !removed.has(plainExample(ja)))
    .map(example => [plainExample(example.ja), example]));
  for (const example of changes.add ?? []) shown.set(plainExample(example.ja), example);
  return [...shown.values()];
}

import { BASE_PRACTICE_GRAMMAR, BASE_PRACTICE_VOCAB, PRACTICE_BASELINE } from './practiceBaseline';
import { loadPracticeCatalog } from './practiceContent';
import { getContentFiles } from './source';

export const PRACTICE_ADDITIONS = loadPracticeCatalog(getContentFiles(), PRACTICE_BASELINE);
export const PRACTICE_VOCAB = [...BASE_PRACTICE_VOCAB, ...PRACTICE_ADDITIONS.vocab];
export const PRACTICE_GRAMMAR = [...BASE_PRACTICE_GRAMMAR, ...PRACTICE_ADDITIONS.grammar];
export const PRACTICE_VOCAB_EXAMPLES = Object.fromEntries(
  PRACTICE_ADDITIONS.vocab.flatMap(({ id, example }) => example ? [[id, example] as const] : []),
);

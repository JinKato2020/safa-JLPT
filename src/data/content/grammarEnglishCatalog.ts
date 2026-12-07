export const GRAMMAR_ENGLISH_PATH = 'lexicon/grammarEnglish.json';

type EnglishExample = { ja: string; sense: string; en: string };
type EnglishHeading = { source: string; en: string };
type EnglishEntry = { heading?: EnglishHeading; examples: readonly EnglishExample[] };
type GrammarEnglishFile = { schema: 1; items: Partial<Record<string, EnglishEntry>> };

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** Shared by the publishing check and the app's OTA cache. */
export function readGrammarEnglishFile(value: unknown): GrammarEnglishFile {
  if (!record(value) || value.schema !== 1 || !record(value.items)) {
    throw new Error(`${GRAMMAR_ENGLISH_PATH}: invalid schema or items`);
  }
  for (const [id, item] of Object.entries(value.items)) {
    if (!/^n[1-5]-g-x?\d+$/.test(id) || !record(item) || !Array.isArray(item.examples)) {
      throw new Error(`${GRAMMAR_ENGLISH_PATH}: invalid entry ${id}`);
    }
    const { heading, examples } = item;
    if (heading !== undefined && (!record(heading) || !nonempty(heading.source) || !nonempty(heading.en))) {
      throw new Error(`${GRAMMAR_ENGLISH_PATH}: invalid heading ${id}`);
    }
    const sentences = new Set<string>();
    for (const example of examples) {
      if (!record(example) || !nonempty(example.ja) || !nonempty(example.sense) || !nonempty(example.en)
        || sentences.has(example.ja)) {
        throw new Error(`${GRAMMAR_ENGLISH_PATH}: invalid or duplicate example ${id}`);
      }
      sentences.add(example.ja);
    }
  }
  return value as GrammarEnglishFile;
}

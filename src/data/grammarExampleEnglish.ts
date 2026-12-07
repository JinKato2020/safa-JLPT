import bundledReview from '../../content/lexicon/grammarEnglish.json';
import { GRAMMAR_ENGLISH_PATH, readGrammarEnglishFile } from './content/grammarEnglishCatalog';
import { getContentFiles } from './content/source';

type GrammarHeading = { id: string; meaning: string };

const bundled = readGrammarEnglishFile(bundledReview);
let lastFile: unknown = bundledReview;
let catalog = bundled.items;
const withoutRuby = (sentence: string) => sentence.replace(/([一-鿿々〆〇ヶ]+)[（(][ぁ-ゖー]+[）)]/g, '$1');

function englishReview(id: string) {
  const file = getContentFiles()[GRAMMAR_ENGLISH_PATH] ?? bundledReview;
  if (file !== lastFile) {
    lastFile = file;
    try {
      catalog = readGrammarEnglishFile(file).items;
    } catch {
      catalog = bundled.items;
    }
  }
  return catalog[id];
}

export function grammarDictionaryEnglishMeaning(heading: GrammarHeading): string {
  const review = englishReview(heading.id)?.heading;
  return review?.source === heading.meaning ? review.en : heading.meaning;
}

/** Each reviewed example uses one of its heading's meanings. Match the source sentence before applying it. */
export function grammarExampleEnglish(heading: GrammarHeading, ja: string, fallback: string): string {
  const review = englishReview(heading.id)?.examples.find((example) => example.ja === withoutRuby(ja));
  return review && grammarDictionaryEnglishMeaning(heading).includes(review.sense) ? review.en : fallback;
}

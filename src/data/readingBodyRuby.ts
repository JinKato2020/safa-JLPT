import baseline from '../../content/lexicon/readingRuby.json';
import { getContentFiles } from './content/source';

export type RubySpan = readonly [start: number, length: number, reading: string, level: number];
type RubyCatalog = { schema: 1; kind: 'readingRuby'; items: Record<string, unknown> };

const PATH = 'lexicon/readingRuby.json';
const INLINE = /([一-鿿㐀-䶿々〆〇ヶ]+)[（(][ぁ-ゖー]+[）)]|([ァ-ヴーヵヶ・]+)[（(][ぁ-んァ-ヴー]+[）)]/g;
const BASELINE: Record<string, unknown> = baseline.items;

export function readingBodyRuby(line: string, level: string): { text: string; rubySpans: readonly RubySpan[] } {
  const text = line.replace(INLINE, (_whole, kanji, katakana) => kanji ?? katakana);
  const cached = getContentFiles()[PATH] as Partial<RubyCatalog> | undefined;
  const source = cached?.schema === 1 && cached.kind === 'readingRuby' && cached.items && typeof cached.items === 'object'
    ? cached.items : BASELINE;
  const grade = /^N[1-5]$/.test(level) ? Number(level[1]) : 0;
  const rubySpans: RubySpan[] = [];
  let offset = 0;
  for (const part of text.split('\n')) {
    const spans = Object.hasOwn(source, part) ? source[part] : undefined;
    if (Array.isArray(spans)) {
      for (const span of spans) {
        if (isRubySpan(span, grade)) rubySpans.push([offset + span[0], span[1], span[2], span[3]]);
      }
    }
    offset += Array.from(part).length + 1;
  }
  return { text, rubySpans };
}

function isRubySpan(value: unknown, grade: number): value is RubySpan {
  return Array.isArray(value) && value.length === 4
    && Number.isInteger(value[0]) && value[0] >= 0 && Number.isInteger(value[1]) && value[1] > 0
    && typeof value[2] === 'string' && /^[ぁ-ゖー]+$/.test(value[2])
    && Number.isInteger(value[3]) && value[3] >= 1 && value[3] <= grade;
}

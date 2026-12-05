import vocab from '../shared/vocab.json';
import grammar from '../shared/grammar.json';
import kanji from '../dict/kanji.json';
import upper from '../dict/upperDictionary.json';
import dictionaryExtension from '../dict/dictExt.json';

// 参考辞書の既存IDを予約する。参考字は正本に掲載するとき同じ字で対応できる。
export const PRACTICE_BASELINE = [
  ...vocab, ...grammar, ...kanji, ...upper.vocab, ...upper.grammar, ...upper.kanji,
  ...upper.supplemental.vocab, ...upper.supplemental.grammar, ...upper.supplemental.kanji,
  ...dictionaryExtension.vocab.map(({ id }) => ({ id })), ...dictionaryExtension.kanji.map(({ id }) => ({ id })),
];

export const BASE_PRACTICE_VOCAB = [...vocab, ...upper.vocab];
export const BASE_PRACTICE_GRAMMAR = [...grammar, ...upper.grammar];

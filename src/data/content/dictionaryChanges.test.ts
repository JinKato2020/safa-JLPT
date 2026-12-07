import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DICTIONARY_CHANGES_PATH, readDictionaryChanges } from './dictionaryChanges';
import { setContentFiles } from './source';

const grammar = { id: 'n2-g-999999', point: '〜の折に', meaning: 'on the occasion of',
  exampleJa: '訪問の折に話した。', exampleEn: 'We talked on the occasion of the visit.' };
const vocabulary = { id: 'n2-v-999999', word: '校閲例', reading: 'こうえつれい', meaning: 'review sample',
  example: { ja: '校閲例を読む。', en: 'I read the review sample.' } };
const kanji = { id: 'n2-k-999999', char: '𠮷', on: 'キチ', kun: '', meaning: 'good luck', strokes: 6 };
const changes = { schema: 1,
  additions: { N2: { grammar: [grammar], vocab: [vocabulary], kanji: [kanji] } },
  hiddenIds: ['n2-g-2', vocabulary.id],
  grammarExamples: { [grammar.id]: { remove: ['訪問（ほうもん）の折に話した。'], add: [
    { ja: '出張の折に訪ねた。', en: 'I visited on the occasion of a business trip.', target: 'の折に', tr: { ne: 'नेपाली उदाहरण' } },
  ] } },
};

test('辞書の追加・非表示・例文の差し替えを起動時のOTAキャッシュから適用する', async () => {
  setContentFiles({ [DICTIONARY_CHANGES_PATH]: changes });
  try {
    const { DICTIONARY_GRAMMAR, DICTIONARY_VOCAB, DICTIONARY_KANJI, dictionaryItemById,
      dictionaryGrammarExamples, dictionaryVocabExample, isVisibleDictionaryItem } = await import('../dictView');
    const entry = DICTIONARY_GRAMMAR.find(item => item.id === grammar.id);
    assert.ok(entry);
    assert.ok(DICTIONARY_KANJI.some(item => item.id === kanji.id));
    assert.equal(dictionaryVocabExample(vocabulary.id)?.ja, vocabulary.example.ja);
    assert.ok(DICTIONARY_VOCAB.some(item => item.id === vocabulary.id));
    for (const id of changes.hiddenIds) {
      const saved = dictionaryItemById(id);
      assert.ok(saved);
      assert.equal(isVisibleDictionaryItem(saved), false);
    }
    assert.deepEqual(dictionaryGrammarExamples(entry, 'ne'), changes.grammarExamples[grammar.id].add);
    const { levelListFor } = await import('../../words/levelList');
    for (const kind of ['kanji', 'vocab', 'grammar'] as const) {
      assert.ok(!levelListFor(kind, 'N2').some(item => item.id.endsWith('999999')));
    }
  } finally {
    setContentFiles({});
  }
});

test('配信登録時に級とIDの不一致や不正な例文変更を検出する', () => {
  assert.throws(() => readDictionaryChanges({ ...changes, additions: { N1: { grammar: [grammar] } } }), /n2-g-999999/);
  assert.throws(() => readDictionaryChanges({ ...changes, grammarExamples: { [grammar.id]: { remove: [1] } } }), /invalid grammar examples/);
});

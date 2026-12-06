import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DICTIONARY_VOCAB, DICTIONARY_KANJI, DICTIONARY_GRAMMAR, UPPER_VOCAB_EXAMPLES, UPPER_GRAMMAR_EXAMPLES,
  dictionaryItemById, dictionaryKanjiCard, sharedVocabItems, sharedKanjiItems,
} from './dictView';
import { DICT_EXT_VOCAB, DICT_EXT_KANJI } from '.';
import { vocabIdForWord } from '../words/vocabIndex';
import { levelListFor } from '../words/levelList';

test('the upper dictionary and practice lists use the same master IDs', () => {
  for (const [level, vocab, kanji, grammar] of [['N2', 1907, 388, 195], ['N1', 2700, 1254, 251]] as const) {
    assert.equal(DICTIONARY_VOCAB.filter(item => item.level === level).length, vocab);
    assert.equal(DICTIONARY_KANJI.filter(item => item.level === level).length, kanji);
    assert.equal(DICTIONARY_GRAMMAR.filter(item => item.level === level).length, grammar);
    assert.equal(levelListFor('kanji', level).length, kanji);
  }
  for (const id of ['n2-v-465', 'n1-v-1335', 'n2-k-1', 'n2-g-38', 'n4-g-x1']) {
    assert.equal(dictionaryItemById(id)?.id, id);
  }
  assert.equal(dictionaryItemById(DICT_EXT_VOCAB[0].id)?.type, 'vocab');
  assert.equal(dictionaryItemById(DICT_EXT_KANJI[0].id)?.type, 'kanji');
  assert.equal(vocabIdForWord('官庁', 'かんちょう'), 'n2-v-465');
  assert.match(UPPER_VOCAB_EXAMPLES['n2-v-465'].ja, /官庁（かんちょう）/);
});

test('supplemental kanji resolve to their grade, stable ID, and common examples', () => {
  assert.equal(dictionaryItemById('n5-k-x2')?.level, 'N5');
  assert.deepEqual(dictionaryKanjiCard('誰')?.readings.map((line) => line.reading), ['だれ']);
  assert.equal(dictionaryKanjiCard('分')?.readings.find((line) => line.reading === 'ふん')?.examples[0]?.word, '五分');
  assert.equal(dictionaryKanjiCard('無')?.readings.find((line) => line.reading === 'ない')?.examples[0]?.word, '無い');
  assert.equal(dictionaryKanjiCard('丈')?.level, 'N5');
  assert.equal(dictionaryKanjiCard('頃')?.readings.find((line) => line.reading === 'ごろ')?.examples[0]?.word, 'この頃');
  assert.equal(dictionaryKanjiCard('椅')?.level || '', '');
});

test('advanced kanji cards display learning readings with one matching example each', () => {
  const rows = dictionaryKanjiCard('仰')!.readings;
  assert.equal(rows.filter(r => r.type === 'kun' && r.reading === 'おっしゃる').length, 1);
  assert.equal(rows.find(r => r.type === 'on' && r.reading === 'ぎょう')?.examples[0]?.word, '仰天');
  assert.equal(rows.find(r => r.type === 'on' && r.reading === 'こう')?.examples[0]?.word, '信仰');
  assert.ok(!dictionaryKanjiCard('承')!.readings.find(r => r.reading === 'うける')?.examples.some(ex => ex.word === '了承'));
  assert.ok(!dictionaryKanjiCard('滞')!.readings.find(r => r.reading === 'てい')?.examples.some(ex => ex.word === '停滞'));
  assert.equal(dictionaryKanjiCard('併')!.readings.find(r => r.reading === 'へい')?.examples[0]?.word, '併用');
  assert.deepEqual(dictionaryKanjiCard('県')!.readings.map(r => r.reading), ['けん']);
  assert.deepEqual(dictionaryKanjiCard('齢')!.readings.map(r => r.reading), ['れい']);
  assert.equal(DICTIONARY_KANJI.find(item => item.char === '齢')?.kun, '');
  for (const item of DICTIONARY_KANJI.filter(k => k.level === 'N1' || k.level === 'N2')) {
    const {readings} = dictionaryKanjiCard(item.char)!;
    assert.ok(readings.every(r => r.examples.length === 1), item.char);
  }
});

test('advanced kanji remain searchable when their only examples are rare', () => {
  assert.deepEqual(dictionaryKanjiCard('崚')!.readings, []);
  assert.ok(dictionaryKanjiCard('崚')!.glossShort);
  assert.ok(!dictionaryKanjiCard('肌')!.readings.some(r => r.reading === 'き'));
  assert.ok(!dictionaryKanjiCard('益')!.readings.some(r => r.reading === 'やく'));
  assert.ok(dictionaryKanjiCard('益')!.readings.some(r => r.reading === 'えき'));
  assert.equal(dictionaryKanjiCard('叫')!.readings.find(r => r.reading === 'きょう')?.examples[0]?.word, '絶叫');
});

test('every N1 and N2 vocabulary card has a Japanese example and its English translation', () => {
  for (const item of DICTIONARY_VOCAB) {
    if (item.level !== 'N1' && item.level !== 'N2') continue;
    const example = UPPER_VOCAB_EXAMPLES[item.id];
    assert.ok(example?.ja.trim() && example.en?.trim() && example.target?.trim(), item.id);
    const sentence = example.ja.replace(/（[ぁ-ゖァ-ヺー・]+）/g, '');
    assert.ok(sentence.includes(example.target), item.id);
  }
});

test('upgraded grammar cards give a base example and two additional uses under the same ID', () => {
  const entry = dictionaryItemById('n1-g-36');
  assert.ok(entry?.type === 'grammar');
  const {baseTarget, extra} = UPPER_GRAMMAR_EXAMPLES[entry.id];
  assert.match(entry.exampleJa, new RegExp(baseTarget));
  assert.ok(extra);
  assert.deepEqual(extra.map(ex => ex.target), ['いかんによらず', 'いかんを問わず']);
});

test('reference dictionary never replaces upper master IDs and preserves alternate senses', () => {
  const duplicate = DICTIONARY_VOCAB.find(item => item.level === 'N2' &&
    DICTIONARY_VOCAB.some(other => other.id !== item.id && other.word === item.word && other.reading === item.reading));
  assert.ok(duplicate);
  const matching = DICTIONARY_VOCAB.filter(item => item.word === duplicate.word && item.reading === duplicate.reading);
  const shared = {
    vocab: [{word: duplicate.word, reading: duplicate.reading, level:'N1', gloss:'reference'}],
    kanji: [{char:'了', on:['リョウ'], meanings:['reference']}],
    synonyms: {}, examples: {}, kanjiExamples: {},
  };
  assert.deepEqual(sharedVocabItems(shared).filter(item => matching.some(x => x.id === item.id)).map(x => x.id),
    matching.map(x => x.id));
  assert.equal(sharedVocabItems(shared).find(x => x.id === duplicate.id)?.meaning, duplicate.meaning);
  assert.equal(sharedKanjiItems(shared).find(x => x.char === '了')?.id, 'n2-k-1');
  assert.ok(dictionaryKanjiCard('了')?.readings.some(line => line.examples.some(ex => ex.word === '了承')));
});

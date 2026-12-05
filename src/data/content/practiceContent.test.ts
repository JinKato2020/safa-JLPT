import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffManifest } from './otaDiff';
import { loadPracticeCatalog, readPracticeFile } from './practiceContent';
import { setContentFiles } from './source';

const practicePath = 'practice/v1_N2.json';
const examPath = 'upper/released.json';
const vocab = { id: 'n2-v-999991', word: '模型棚', reading: 'もけいだな', meaning: 'shelf for models', example: { ja: '模型棚に船を置いた。' } };
const grammar = { id: 'n2-g-999991', point: '～すべく', meaning: 'in order to', exampleJa: '調査すべく現地に向かった。', blank: { target: 'すべく', reading: 'すべく' } };
const strokeData = { strokes: ['M 1 1 L 3 3 Z'], medians: [[[1, 1], [3, 3]]] };
const kanji = { id: 'n2-k-999991', char: '鱻', on: 'セン', kun: '', meaning: 'fresh', strokes: 1,
  examples: { on: { せん: { word: '鱻魚', reading: 'せんぎょ', gloss: 'fresh fish' } } }, strokeData };
const practice = { schema: 1, level: 'N2', vocab: [vocab], grammar: [grammar], kanji: [kanji] };

test('異なる級、重複ID、不整合の例語・筆順を検出する', () => {
  assert.throws(() => readPracticeFile('practice/v1_N3.json', practice), /級/);
  assert.throws(() => readPracticeFile(practicePath, { ...practice, vocab: [vocab, vocab] }), /重複/);
  assert.throws(() => readPracticeFile(practicePath, { ...practice, kanji: [{ ...kanji, on: 'サン' }] }), /n2-k-999991/);
  assert.throws(() => readPracticeFile(practicePath, { ...practice, kanji: [{ ...kanji, strokes: 2 }] }), /n2-k-999991/);
  const errors: unknown[] = [];
  const result = loadPracticeCatalog({ [practicePath]: practice }, [{ id: vocab.id }], (error) => errors.push(error));
  assert.equal(errors.length, 1);
  assert.deepEqual(result, { vocab: [], grammar: [], kanji: [], forms: [] });
});

test('似た漢字の対象級、誤答の重複と上位級の混入を検出する', () => {
  assert.throws(() => readPracticeFile(practicePath, { ...practice, forms: { 駐: ['住', '住', '柱'] } }), /似た漢字/);
  const files = { [practicePath]: { schema: 1, level: 'N2', forms: { 駐: ['住', '注', '柱'] } } };
  const entries = [
    { id: 'n2-k-1', level: 'N2', char: '駐' }, { id: 'n4-k-1', level: 'N4', char: '住' },
    { id: 'n4-k-2', level: 'N4', char: '注' }, { id: 'n1-k-1', level: 'N1', char: '柱' },
  ];
  assert.throws(() => loadPracticeCatalog(files, entries, (err) => { throw err; }), /柱/);
  assert.equal(loadPracticeCatalog(files, entries).forms.length, 0);
  entries[3].level = 'N2';
  assert.equal(loadPracticeCatalog(files, entries).forms.length, 1);
});

test('同じビルドにOTA差分を適用すると、試験と練習の出題元に追加される', async () => {
  const remoteFiles = { [practicePath]: { sha256: 'new-practice' }, [examPath]: { sha256: 'new-exam' } };
  assert.deepEqual(diffManifest({ files: remoteFiles }, { [examPath]: 'old-exam' }), [practicePath, examPath]);
  setContentFiles({
    [practicePath]: practice,
    [examPath]: { files: [{ level: 'N2', daimon: 'kanji_read', items: [{
      id: 'N2-ota-fixture', vocabId: vocab.id, sentence: '模型棚に船を置く。', underline: '模型棚',
      choices: ['もけいだな', 'もけいばこ', 'もけいたな', 'ぼけいだな'], answer: 'もけいだな',
    }] }] },
  });
  const [{ levelListFor }, { dictionaryItemById }, { VOCAB_EXAMPLE }, { buildDrill },
    { kanjiListFor }, { fetchCharData }, { kanjiListeningPool }, { kanjiPracticeReadings }, { daimonUnitIds, questionForUnit }]
    = await Promise.all([
      import('../../words/levelList'), import('../dictView'), import('../index'), import('../../ladder/wordDrill'),
      import('../../kakitori/list'), import('../../kakitori/charData'), import('../../listening/kanjiListening'),
      import('../../kanji/kanjiPractice'), import('../daimon'),
    ]);
  assert.ok(levelListFor('vocab', 'N2').some((item) => item.id === vocab.id));
  assert.ok(!levelListFor('vocab', 'N3').some((item) => item.id === vocab.id));
  assert.equal(dictionaryItemById(vocab.id)?.id, vocab.id);
  assert.equal(VOCAB_EXAMPLE[vocab.id]?.ja, vocab.example.ja);
  const priority = (id: string) => id.startsWith(vocab.id + '#') || id.startsWith(grammar.id + '#') ? 0 : 1;
  assert.equal(buildDrill('vMeaning', 'N2', 1, 1, priority)[0]?.itemId, `${vocab.id}#vrecog_mean`);
  assert.equal(buildDrill('vReading', 'N2', 1, 1, priority)[0]?.itemId, `${vocab.id}#vrecog_read`);
  assert.equal(buildDrill('gBuild', 'N2', 1, 1, priority)[0]?.itemId, `${grammar.id}#gbuild`);
  assert.ok(kanjiListFor('N2').includes(kanji.char));
  assert.deepEqual(JSON.parse(await fetchCharData(kanji.char)), strokeData);
  assert.equal(kanjiPracticeReadings(kanji.char, 'N2')[0]?.examples[0]?.reading, 'せんぎょ');
  assert.equal(kanjiListeningPool('N2').find((item) => item.char === kanji.char)?.reading, 'せんぎょ');
  assert.ok(daimonUnitIds('N2', 'kanji_read', 'learn').includes('N2-ota-fixture'));
  const q = questionForUnit('N2-ota-fixture', () => 0.5);
  assert.equal(q?.choices[q.answerIndex], 'もけいだな');
  assert.equal(q?.saveRef?.id, vocab.id);
});

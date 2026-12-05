import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelListFor, searchStudyList } from './levelList.ts';

test('漢字リストはN5〜N1の正本の全字を、重複なしで級別に返す', () => {
  const counts = { N5: 82, N4: 168, N3: 377, N2: 388, N1: 1254 };
  const ids = new Set<string>();
  const chars = new Set<string>();
  for (const [level, count] of Object.entries(counts)) {
    const rows = levelListFor('kanji', level);
    assert.equal(rows.length, count, level);
    for (const row of rows) {
      assert.ok(row.type === 'kanji' && row.level === level);
      assert.ok(!ids.has(row.id) && !chars.has(row.char), row.id);
      ids.add(row.id);
      chars.add(row.char);
    }
  }
  assert.deepEqual(levelListFor('kanji', 'N5').filter((row) => row.id.includes('-x')).map((row) => row.id),
    ['n5-k-x1', 'n5-k-x2', 'n5-k-x3']);
});

test('vocab N5 は当該レベルの語彙のみ', () => {
  const r = levelListFor('vocab', 'N5');
  assert.ok(r.length > 0);
  assert.ok(r.every((i) => i.level === 'N5' && i.type === 'vocab'));
});

test('grammar N4 は当該レベルの文法のみ', () => {
  const r = levelListFor('grammar', 'N4');
  assert.ok(r.every((i) => i.level === 'N4'));
});

test('存在しないレベルは空配列', () => {
  assert.deepEqual(levelListFor('kanji', 'N0'), []);
});

test('vocab: ～付きは素の基語があれば重複除外(前/～前)', () => {
  const r = levelListFor('vocab', 'N5');
  assert.ok(r.some((i) => i.word === '前'));
  assert.ok(!r.some((i) => i.word === '～前'));
});

test('設定級の語彙を表記、かな、意味、辞書IDから探せる', () => {
  const n1 = levelListFor('vocab', 'N1');
  for (const query of ['現像', 'げんぞう', 'ｹﾞﾝｿﾞｳ', 'developing (film)', 'N1-V-1']) {
    assert.ok(searchStudyList(n1, query, 'en').some(({ id }) => id === 'n1-v-1'), query);
  }
  assert.deepEqual(searchStudyList(n1, 'N1-V-1', 'en').map(({ id }) => id), ['n1-v-1']);
  assert.deepEqual(searchStudyList(levelListFor('vocab', 'N2'), 'げんぞう', 'en'), []);
});

test('設定級の文法をルビを除いた表記、ローマ字、意味、辞書IDで検索する', () => {
  const n1 = levelListFor('grammar', 'N1');
  for (const query of ['敢えて', 'aete', 'deliberately', 'N1-G-1']) {
    assert.ok(searchStudyList(n1, query, 'en').some(({ id }) => id === 'n1-g-1'), query);
  }
  assert.deepEqual(searchStudyList(n1, 'n1-g-1', 'en').map(({ id }) => id), ['n1-g-1']);
  assert.deepEqual(searchStudyList(levelListFor('grammar', 'N2'), 'n1-g-1', 'en'), []);
});

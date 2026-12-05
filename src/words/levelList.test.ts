import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelListFor } from './levelList.ts';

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

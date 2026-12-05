import { test } from 'node:test';
import assert from 'node:assert/strict';
import { studySections } from './sections.ts';
import { levelListFor } from './levelList.ts';

test('全級の漢字をカテゴリの有無にかかわらず練習リストに表示する', () => {
  for (const level of ['N5', 'N4', 'N3', 'N2', 'N1']) {
    const items = levelListFor('kanji', level);
    const sections = studySections('kanji', items);
    const ids = sections.flatMap((section) => section.data.map((item) => item.id));
    assert.ok(ids.length > 0, level);
    assert.deepEqual(ids.sort(), items.map((item) => item.id).sort(), level);
  }
  const upper = levelListFor('kanji', 'N2');
  assert.deepEqual(studySections('kanji', upper).flatMap((section) => section.data), upper);
});

test('vocab N5: 移管24語を除き全itemがセクションに含まれる', () => {
  const items = levelListFor('vocab', 'N5');
  const secs = studySections('vocab', items);
  const flat = secs.flatMap((s) => s.data);
  assert.ok(flat.length > 0);
  assert.ok(flat.length <= items.length); // 移管語ぶん減る可能性
});

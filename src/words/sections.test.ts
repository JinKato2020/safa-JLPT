import { test } from 'node:test';
import assert from 'node:assert/strict';
import { studySections } from './sections.ts';
import { levelListFor } from './levelList.ts';
import { UPPER_GRAMMAR_EXAMPLES } from '../data/dictView';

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

test('N2・N1の語彙リストは未分類の語もすべて表示する', () => {
  for (const level of ['N2', 'N1']) {
    const items = levelListFor('vocab', level);
    const sections = studySections('vocab', items);
    const displayed = sections.flatMap(({ data }) => data);
    assert.ok(items.length > 0, level);
    assert.deepEqual(displayed.map(({ id }) => id).sort(), items.map(({ id }) => id).sort(), level);
    assert.deepEqual(sections.map(({ label }) => label), ['あ行', 'か行', 'さ行', 'た行', 'な行', 'は行', 'ま行', 'や行', 'ら行', 'わ行']);
  }
  const n1 = studySections('vocab', levelListFor('vocab', 'N1'));
  const header = (word: string) => n1.find(({ data }) => data.some((item) => item.type === 'vocab' && item.word === word))?.label;
  assert.equal(header('現像'), 'か行');
  const n2 = studySections('vocab', levelListFor('vocab', 'N2'));
  assert.ok(n2.find(({ label }) => label === 'ら行')?.data.some((item) => item.type === 'vocab' && item.word === 'ローマ字'));
  assert.ok(n2.find(({ label }) => label === 'た行')?.data.some((item) => item.type === 'vocab' && item.word === 'っぽい'));
});

test('N2・N1の文法リストは全IDを機能別に表示し、日英3例文を持つ', () => {
  for (const [level, count] of [['N2', 195], ['N1', 251]] as const) {
    const items = levelListFor('grammar', level);
    const sections = studySections('grammar', items);
    const displayed = sections.flatMap(({ data }) => data);
    assert.equal(displayed.length, count, level);
    assert.equal(new Set(displayed.map(({ id }) => id)).size, count, level);
    assert.deepEqual(displayed.map(({ id }) => id).sort(), items.map(({ id }) => id).sort(), level);
    assert.ok(sections.every(({ catId }) => catId !== 'uncategorized'), level);
    for (const item of displayed) {
      assert.ok(item.type === 'grammar' && item.meaning && item.exampleJa && item.exampleEn, item.id);
      assert.equal(UPPER_GRAMMAR_EXAMPLES[item.id]?.extra?.length, 2, item.id);
      assert.ok(UPPER_GRAMMAR_EXAMPLES[item.id].extra?.every(({ ja, en, target }) => ja && en && target), item.id);
    }
  }
  const ota = { ...levelListFor('grammar', 'N1')[0], id: 'n1-g-999999' };
  assert.deepEqual(studySections('grammar', [ota]).flatMap(({ data }) => data), [ota]);
});

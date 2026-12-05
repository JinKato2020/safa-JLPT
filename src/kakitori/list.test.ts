// 級別漢字リストの単体テスト。実行: node --import tsx --test src/kakitori/list.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kanjiListFor, kanjiInfo } from './list.ts';
import { hasCharData } from './charData.ts';

test('級別件数(実測)', () => {
  assert.equal(kanjiListFor('N5').length, 82);
  assert.equal(kanjiListFor('N4').length, 168);
  assert.equal(kanjiListFor('N3').length, 377);
  assert.equal(kanjiListFor('N2').length, 388);
  assert.equal(kanjiListFor('N1').length, 1254);
});
test('全級で書き取りの出題字が一意で、同梱のお手本がある', () => {
  const chars = (['N5', 'N4', 'N3', 'N2', 'N1'] as const).flatMap(kanjiListFor);
  assert.equal(new Set(chars).size, chars.length);
  assert.deepEqual(chars.filter((char) => !hasCharData(char)), []);
});
test('既知字を含む', () => {
  assert.ok(kanjiListFor('N5').includes('日'));
  assert.ok(kanjiListFor('N5').includes('木'));
});
test('kanjiInfoは読み/意味を返す', () => {
  const info = kanjiInfo('一');
  assert.ok(info);
  assert.equal(info?.char, '一');
  assert.ok((info?.meaning ?? '').length > 0);
});

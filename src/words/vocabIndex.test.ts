import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vocabIdForWord } from './vocabIndex.ts';

test('同じ表記・同じ読みなら、ひらがなとカタカナで音源を共用する', () => {
  assert.ok(vocabIdForWord('会社', 'カイシャ'));
  assert.equal(vocabIdForWord('会社', 'カイシャ'), vocabIdForWord('会社', 'かいしゃ'));
  assert.equal(vocabIdForWord('会社', 'カイシュ'), null);
});

test('word|reading 完全一致で id を返す', () => {
  const id = vocabIdForWord('会社', 'かいしゃ');
  assert.equal(typeof id, 'string');
  assert.ok(id && id.length > 0);
});
test('存在しない語は null', () => {
  assert.equal(vocabIdForWord('存在しない架空語', 'そんざいしないかくうご'), null);
});
test('reading 違いは null', () => {
  assert.equal(vocabIdForWord('会社', 'まちがい'), null);
});

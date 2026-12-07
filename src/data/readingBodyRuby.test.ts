import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setContentFiles } from './content/source';
import { readingBodyRuby } from './readingBodyRuby';

test('読解本文では語彙級と漢字級の境界でルビを切り、対象級で表示する', () => {
  const text = '前の計器を確認した。';
  setContentFiles({ 'lexicon/readingRuby.json': { schema: 1, kind: 'readingRuby', items: {
    [text]: [[2, 1, 'けい', 4], [3, 1, 'き', 3]],
  } } });
  try {
    assert.deepEqual(readingBodyRuby('前（まえ）の計器（けいき）を確認した。', 'N3'),
      { text, rubySpans: [[3, 1, 'き', 3]] });
    assert.deepEqual(readingBodyRuby(text, 'N2'), { text, rubySpans: [] });
    assert.deepEqual(readingBodyRuby('未収録（みしゅうろく）です。', 'N5'),
      { text: '未収録です。', rubySpans: [] });
  } finally {
    setContentFiles({});
  }
});

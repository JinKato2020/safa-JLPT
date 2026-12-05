import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CAT_BY_ID } from './categories.ts';
import { grammarListFor } from '../words/levelList.ts';

const map = JSON.parse(
  fs.readFileSync(new URL('./dict/grammarCategory.json', import.meta.url), 'utf8'),
) as Record<string, string>;

test('全文法点がちょうど1機能(kind grammar)に属す', () => {
  for (const level of ['N5', 'N4', 'N3', 'N2', 'N1']) {
    const items = grammarListFor(level);
    assert.ok(items.length, level);
    for (const g of items) {
      const cid = map[g.id];
      assert.ok(cid, `未割当: ${g.id}`);
      assert.equal(CAT_BY_ID[cid]?.kind, 'grammar', `無効機能: ${g.id}=${cid}`);
    }
  }
});

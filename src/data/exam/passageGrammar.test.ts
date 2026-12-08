import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PASSAGE_GRAMMAR as sets, PASSAGE_TRANS, Q_TRANS } from '../index'; // 旧 passageGrammar.json 相当(rehydrate由来)
import { DICTIONARY_GRAMMAR } from '../dictView';
import { LANGS } from '../../../tools/content/schema';

const S = sets as any[];
const gids = new Set(DICTIONARY_GRAMMAR.map((g) => g.id));

test('210セット・N5 80/N4 60/N3 70', () => {
  const lower = S.filter((s) => ['N5', 'N4', 'N3'].includes(s.level));
  assert.equal(lower.length, 210); // 2026-08-23 N4 51-60(+10)・N3 51-70(+20)追加でカバー率100%化
  const by: Record<string, number> = {};
  for (const s of lower) by[s.level] = (by[s.level] || 0) + 1;
  assert.deepEqual(by, { N5: 80, N4: 60, N3: 70 });
});

test('セットid一意', () => {
  const ids = S.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('各セット: 設問5・空欄対応・pointId解決・4択・N5は2文', () => {
  for (const s of S) {
    assert.equal(s.kind, 'passage_grammar');
    assert.equal(s.questions.length, 5);
    if (s.level === 'N5') assert.equal(s.passages.length, 2);
    else assert.equal(s.passages.length, 1);
    const body = s.passages.map((p: any) => p.body).join('\n');
    const blanks = s.questions.map((q: any) => q.blankNo);
    assert.deepEqual(blanks, [1, 2, 3, 4, 5], `${s.id} 設問順`);
    const markers = [...body.matchAll(/【(\d+)】/g)].map((match: RegExpMatchArray) => Number(match[1]));
    assert.deepEqual(markers, blanks, `${s.id} 本文の空欄順`);
    for (const q of s.questions) {
      assert.ok(body.includes(`【${q.blankNo}】`), `${s.id} 本文に【${q.blankNo}】`);
      assert.equal(q.choices.length, 4, `${s.id}:${q.blankNo} 4択`);
      assert.equal(new Set(q.choices).size, q.choices.length, `${s.id}:${q.blankNo} 選択肢重複`);
      assert.ok(q.answerIndex >= 0 && q.answerIndex < q.choices.length);
      if (q.metricExcluded) {
        assert.equal(q.pointId, undefined, `${s.id}:${q.blankNo} 指標対象外の空欄`);
      } else {
        assert.ok(q.pointId && gids.has(q.pointId), `${s.id}:${q.blankNo} pointId`);
      }
    }
  }
});

test('文章の文法の対訳に、別の空欄番号や重複した番号が混ざらない', () => {
  for (const set of S) {
    const blanks = new Set(set.questions.map((question: { blankNo: number }) => question.blankNo));
    for (const [lang, body] of Object.entries(PASSAGE_TRANS[set.id] ?? {})) {
      const markers = [...body.join('\n').matchAll(/【(\d+)】/g)].map((match) => Number(match[1]));
      assert.ok(markers.every((marker) => blanks.has(marker)), `${set.id} ${lang} 空欄番号`);
      assert.equal(new Set(markers).size, markers.length, `${set.id} ${lang} 空欄番号重複`);
    }
  }
});

test('N3・N4の文章の文法は本文と全選択肢を全言語で取り込む', () => {
  for (const set of S.filter((item) => item.level === 'N3' || item.level === 'N4')) {
    for (const lang of LANGS.filter((lang) => lang !== 'ja')) {
      const body = PASSAGE_TRANS[set.id]?.[lang];
      assert.equal(body?.length, set.passages.length, `${set.id} ${lang} 本文訳`);
      assert.ok(body?.every((line) => line.trim()), `${set.id} ${lang} 本文訳`);
      for (const question of set.questions) {
        const choices = Q_TRANS[question.id]?.[lang]?.choices;
        assert.equal(choices?.length, question.choices.length, `${question.id} ${lang} 選択肢訳`);
        assert.ok(choices?.every((choice) => choice.trim()), `${question.id} ${lang} 選択肢訳`);
      }
    }
  }
});

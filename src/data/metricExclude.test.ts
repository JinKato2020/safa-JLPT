// 指標対象外の文法点(本文非依存の活用ドリル n5-g-92 等)は、出題はするが
// 学習指標(母数/カバー率/予想得点)から除外される。CLAUDE.md §1 の方針の番人。
// n2-g-194「そう（前の内容を受ける）」は、N2・N1 文章の文法の照応の空所（前の内容を指す語句を選ぶ）に付く。
// 文章の流れを読む問題で文法の習得ではないため、出題はするが指標から外す（2026-12-04 ユーザー決定）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daimonUnitIds, METRIC_EXCLUDED_POINTS } from './daimon.ts';
import { passageGrammarSetsFor } from './index.ts';
import { canonicalProblemId } from './content/problemIds';

test('照応の空所の点 n2-g-194 は指標対象外に登録されている', () => {
  assert.ok(METRIC_EXCLUDED_POINTS.has('n2-g-194'));
});

test('指標対象外の点は passage の母数(daimonUnitIds)から除外される', () => {
  assert.ok(METRIC_EXCLUDED_POINTS.size >= 1, '除外集合が空でない');
  for (const lv of ['N5', 'N4', 'N3', 'N2', 'N1'] as const) {
    const excluded = new Set(
      passageGrammarSetsFor(lv)
        .flatMap((s) => s.questions)
        .filter((q) => q.metricExcluded || METRIC_EXCLUDED_POINTS.has(q.pointId ?? ''))
        .map((q) => q.id),
    );
    const denom = new Set(daimonUnitIds(lv, 'passage_grammar', 'all'));
    for (const id of excluded) assert.ok(!denom.has(id), `${id} は指標母数から除外されるべき`);
  }
});

test('N2の「ことだ」に誤って結び付いた空所は、問う内容に合う文法指標を持つ', () => {
  const questions = new Map(passageGrammarSetsFor('N2')
    .flatMap((set) => set.questions.map((q) => [q.id, q] as const)));
  const denominator = new Set(daimonUnitIds('N2', 'passage_grammar'));
  for (const suffix of ['k', 'l', 'm', 'n', 'o', 's', 't', 'v', 'y', 'aa', 'ab']) {
    const id = canonicalProblemId(`N2-9${suffix}-q5`);
    const question = questions.get(id);
    assert.ok(question?.metricExcluded, `${id} は出題され、指標の対象外`);
    assert.equal(question.pointId, undefined, id);
    assert.ok(!denominator.has(id), id);
  }
  for (const [oldId, pointId] of [['N2-9x-q1', 'n4-g-38'], ['N2-9ab-q4', 'n5-g-78']]) {
    const id = canonicalProblemId(oldId);
    assert.equal(questions.get(id)?.pointId, pointId, id);
    assert.ok(denominator.has(id), id);
  }
  assert.ok(!METRIC_EXCLUDED_POINTS.has('n2-g-47'));
});

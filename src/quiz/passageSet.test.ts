import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READING as reading } from '../data'; // 旧 exam/reading.json 相当(rehydrate由来)
import { readingTableFigure, readingToSet, presentPassageSet, gradeSet, type SetQuestion } from './passageSet';
import { presentListeningQuestions, shuffleChoices } from './choiceOrder';
import { exactHighlightHits } from './highlight';

test('表示位置から正本の選択肢、正答、対訳を同じ順列で引ける', () => {
  const original = ['同じ表示', '同じ表示', '別の肢'];
  const shown = shuffleChoices(original, 1, () => 0);
  assert.deepEqual(shown.sourceIndices, [1, 2, 0]);
  assert.equal(shown.answerIndex, 0);
  assert.deepEqual(shown.choices, shown.sourceIndices.map((i) => original[i]));
});

test('読解の図表も出題時に並べ、同じセットで採点・見直しできる', () => {
  const q = { id: 'q', q: '問い', choices: ['甲', '乙', '丙'], answerIndex: 2,
    notes: ['誤答1：対象外', '誤答2：時期が違う', '正答：条件に合う'] };
  const set = readingToSet({ id: 'p', level: 'N3', figure: {}, questions: [q] });
  const exam = presentPassageSet(set);
  const shown = exam.questions[0];
  assert.equal(shown.choices[shown.answerIndex], '丙');
  assert.equal(shown.explain, '条件に合う');
  assert.equal(gradeSet([shown.answerIndex], exam.questions).correctCount, 1);
  assert.equal(shown.sourceIndices?.[shown.answerIndex], 2);
  assert.deepEqual(set.questions[0].choices, ['甲', '乙', '丙']);
});

test('情報検索の図表訳でも、案内と料金表の順序を保つ', () => {
  const body = 'Pay at check-in.\n|Category|Fee|\n|---|---|\n|Local|800 yen|\n|Other|1100 yen|\nBring your own bags.';
  assert.deepEqual(readingTableFigure(body)?.blocks, [
    { type: 'notice', lines: ['Pay at check-in.'] },
    { type: 'table', table: { columns: ['Category', 'Fee'], rows: [['Local', '800 yen'], ['Other', '1100 yen']] } },
    { type: 'notice', lines: ['Bring your own bags.'] },
  ]);
  assert.equal(readingTableFigure('Pay at check-in.'), undefined);
});

test('紙で読む肢は並べ替え、音声番号と統合理解の共通候補は維持する', () => {
  const q = { choices: ['甲', '乙', '丙', '丁'], answerIndex: 2 };
  const clip = { questions: [q] };
  const [shown] = presentListeningQuestions(clip, () => 0);
  assert.deepEqual(shown.choices, ['乙', '丙', '丁', '甲']);
  assert.equal(shown.answerIndex, 1);
  for (const fixed of [{ ...clip, audioChoices: true }, { questions: [q, q], subtype: 'tougou_choukai', choiceOrder: 'fixed' as const }]) {
    assert.deepEqual(presentListeningQuestions(fixed, () => 0), fixed.questions);
  }
  const second = { ...q, answerIndex: 3 };
  const common = presentListeningQuestions({ questions: [q, second], choiceOrder: 'shared' }, () => 0);
  assert.deepEqual(common[0].choices, ['乙', '丙', '丁', '甲']);
  assert.deepEqual(common[1].choices, common[0].choices);
  assert.deepEqual(common.map((question) => question.choices[question.answerIndex]), ['丙', '丁']);
});

test('readingToSet は passage+questions を保持', () => {
  const p = (reading as any[])[0];
  const set = readingToSet(p);
  assert.equal(set.kind, 'reading');
  assert.equal(set.passages.length, 1);
  assert.equal(set.passages[0].body, p.body);
  assert.equal(set.questions.length, p.questions.length);
  assert.equal(set.questions[0].id, p.questions[0].id);
  assert.equal(set.questions[0].answerIndex, p.questions[0].answerIndex);
});

test('読解の傍線は本文と完全に一致する指示表現だけに付く', () => {
  const line = 'その場合と、その条件の違い。';
  const q = { id: 'q', pointer: 'その条件', choices: ['甲', '乙'], answerIndex: 0 };
  const set = readingToSet({ id: 'p', level: 'N2', body: line, questions: [q] });
  const hits = exactHighlightHits(set.passages[0].body, [set.questions[0].pointer!, 'その時']);
  assert.equal(line.split('').filter((_, index) => hits[index]).join(''), 'その条件');
});

test('gradeSet: 未回答ありは allAnswered=false', () => {
  const qs: SetQuestion[] = [{ id: 'a', choices: ['x','y'], answerIndex: 0 }, { id: 'b', choices: ['x','y'], answerIndex: 1 }];
  const g = gradeSet([0, null], qs);
  assert.equal(g.allAnswered, false);
});

test('gradeSet: 全回答で採点', () => {
  const qs: SetQuestion[] = [{ id: 'a', choices: ['x','y'], answerIndex: 0 }, { id: 'b', choices: ['x','y'], answerIndex: 1 }];
  const g = gradeSet([0, 0], qs);
  assert.equal(g.allAnswered, true);
  assert.deepEqual(g.correct, [true, false]);
  assert.equal(g.correctCount, 1);
});

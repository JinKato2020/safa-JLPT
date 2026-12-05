import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextStudyRefs, distinctStudyRefs, mistakeStudyRefs, passageStudyAttempts } from './answerStudy';
import { dictionaryItemById, DICTIONARY_VOCAB } from './dictView';
import { presentPassageSet, readingToSet, type PassageSet } from '../quiz/passageSet';

const word = { type: 'vocab' as const, id: 'n1-v-1321' };
const grammar = { type: 'grammar' as const, id: 'n2-g-38' };

test('review includes each missed target once even when it was later answered correctly', () => {
  assert.deepEqual(mistakeStudyRefs([
    { studyRefs: [word, word], correct: false },
    { studyRefs: [grammar], correct: true },
    { studyRefs: [word], correct: true },
    { studyRefs: [grammar] },
  ]), [word]);
  assert.deepEqual(distinctStudyRefs([grammar, { ...word, type: 'kanji' }, word]), [grammar, word]);
});

test('explicit reading targets survive passage conversion and retain the actual selected answer', () => {
  const set = readingToSet({
    id: 'sample', level: 'N1', body: '測定値を照合した。',
    questions: [{ id: 'sample-q', q: 'どうしたか。', choices: ['照合した', '公開した'],
      answerIndex: 0, studyVocabIds: [word.id] }],
  });
  const [attempt] = passageStudyAttempts(set, [{ id: 'sample-q', correct: false, picked: 1 }]);
  assert.deepEqual(attempt.studyRefs, [word]);
  assert.equal(attempt.picked, 1);
  assert.equal(attempt.correct, false);
});

test('unannotated questions use terms from the passage, with correct-answer terms first', () => {
  const context = '学校の図書館で試験の準備をする。受付で予約ができる。';
  const question = { q: 'どこで準備をしますか。', choices: ['図書館', '空港'], answerIndex: 0 };
  const refs = contextStudyRefs(question, context, 'N3');
  assert.ok(refs.length >= 1 && refs.length <= 3);
  assert.equal(refs[0].id, DICTIONARY_VOCAB.find((item) => item.word === '図書館')?.id);
  assert.ok(refs.every((ref) => {
    const item = dictionaryItemById(ref.id);
    return item?.type === 'vocab' && context.includes(item.word);
  }));
  const otherContext = contextStudyRefs(question, '空港へ 行く。', 'N3');
  assert.ok(otherContext.some((ref) => dictionaryItemById(ref.id)?.id ===
    DICTIONARY_VOCAB.find((item) => item.word === '空港')?.id));
  assert.ok(otherContext.every((ref) => !refs.some((previous) => previous.id === ref.id)));
});

test('passage grammar studies the linked grammar point', () => {
  const set: PassageSet = {
    id: 'grammar', level: 'N3', kind: 'passage_grammar', passages: [{ body: '文章の文法。' }],
    questions: [{ id: 'grammar-q', pointId: grammar.id, choices: ['A', 'B'], answerIndex: 0 }],
  };
  assert.deepEqual(passageStudyAttempts(set, [{ id: 'grammar-q', correct: true, picked: 0 }])[0].studyRefs, [grammar]);
});

test('passage grammar review keeps the original blank number and the displayed correct choice', () => {
  const set = presentPassageSet({
    id: 'grammar', level: 'N3', kind: 'passage_grammar', passages: [{ body: '提出は【5】。会議は【6】。' }],
    questions: [
      { id: 'grammar-q5', blankNo: 5, choices: ['昨日まで', '今日まで'], answerIndex: 1 },
      { id: 'grammar-q6', blankNo: 6, choices: ['予定どおり', '延期'], answerIndex: 0 },
    ],
  });
  const review = passageStudyAttempts(set, set.questions.map((q) => ({ id: q.id, correct: true, picked: q.answerIndex })));
  assert.deepEqual(review.map((q) => q.blankNo), [5, 6]);
  assert.deepEqual(review.map((q) => q.choices[q.answerIndex]), ['今日まで', '予定どおり']);
});

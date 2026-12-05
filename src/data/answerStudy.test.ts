import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextStudyRefs, distinctStudyRefs, listeningVocabNotes, mistakeStudyRefs, passageStudyAttempts, passageVocabNotes } from './answerStudy';
import { dictionaryItemById, DICTIONARY_VOCAB } from './dictView';
import { LISTENING, LISTENING_MOCK } from '.';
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

test('unannotated questions use only terms linking the passage to the correct answer or evidence', () => {
  const context = '学校の図書館で試験の準備をする。受付で予約ができる。';
  const question = { q: 'どこで準備をしますか。', choices: ['図書館', '空港'], answerIndex: 0 };
  const refs = contextStudyRefs(question, context, 'N3');
  assert.deepEqual(refs.map(({ id }) => id), [DICTIONARY_VOCAB.find((item) => item.word === '図書館')?.id]);
  assert.deepEqual(contextStudyRefs(question, '空港へ 行く。', 'N3'), []);
  assert.deepEqual(contextStudyRefs({ ...question, evidence: ['受付で予約ができる。'] }, context, 'N3')
    .map(({ id }) => dictionaryItemById(id))
    .map((item) => item?.type === 'vocab' && item.word), ['受付', '予約', '図書館']);
});

test('N3-C-K-0039 studies the terms needed to understand the task, with their dictionary levels', () => {
  const clip = LISTENING.find(({ id }) => id === 'N3-C-K-0039');
  assert.ok(clip);
  const [question] = clip.questions;
  const refs = contextStudyRefs(question, clip.script, clip.level);
  const info = refs.map(({ id }) => dictionaryItemById(id));
  assert.deepEqual(info.map((item) => item?.type === 'vocab' && [item.word, item.level]), [
    ['通帳', 'N2'], ['申請', 'N2'],
  ]);
  const unannotated = { ...question, studyVocabIds: undefined };
  assert.deepEqual(contextStudyRefs(unannotated, clip.script, clip.level), [{ id: 'n2-v-1203', type: 'vocab' }]);
  const notes = listeningVocabNotes(clip, 'ja');
  assert.deepEqual(notes.map(({ word, level }) => [word, level]), [
    ['申請', 'N2'], ['通帳', 'N2'], ['手当', 'N1'], ['手数', 'N1'], ['登録', 'N1'],
  ]);
  assert.match(notes.find(({ word }) => word === '通帳')?.meaning ?? '', /銀行/);
  assert.match(notes.find(({ word }) => word === '手数')?.meaning ?? '', /手間/);
});

test('別の聴解問題でも正答に含まれた話者ラベルを除き、答えを理解する語を選ぶ', () => {
  for (const [id, expected] of [['N3-C-K-0726-q1', '印刷'], ['N3-C-P-0746-q1', '運転']]) {
    const clip = LISTENING_MOCK.find((item) => item.questions.some((q) => q.id === id));
    assert.ok(clip, id);
    const q = clip.questions.find((question) => question.id === id)!;
    const words = contextStudyRefs(q, clip.script, clip.level).map((ref) => {
      const entry = dictionaryItemById(ref.id);
      return entry?.type === 'vocab' ? entry.word : '';
    });
    assert.ok(words.includes(expected), `${id}: ${words.join(', ')}`);
    assert.ok(!words.includes('男の人'), id);
  }
});

test('本文と正答で同じ漢字が違う読みの場合は同じ語と見なさない', () => {
  const question = { choices: ['紅葉（こうよう）', '学校'], answerIndex: 0 };
  assert.deepEqual(contextStudyRefs(question, '紅葉（もみじ）の葉を見た。', 'N3'), []);
});

test('語注には本文・設問・誤答の上位語彙も載り、正解や選択肢の順番には左右されない', () => {
  const question = { id: 'q-note', q: '申請はどうしたか。', choices: ['学校へ行く', '手当を受ける'], answerIndex: 0, explain: '' };
  const clip = { level: 'N3' as const, script: '通帳（つうちょう）を持って出る。', questions: [question] };
  const notes = listeningVocabNotes(clip, 'en');
  assert.deepEqual(notes.map(({ word }) => word), ['申請', '通帳', '手当']);
  assert.deepEqual(listeningVocabNotes({ ...clip, questions: [{
    ...question, choices: [...question.choices].reverse(), answerIndex: 0,
  }] }, 'en'), notes);
  assert.deepEqual(listeningVocabNotes({ ...clip, level: 'N2' }, 'en').map(({ word }) => word), ['手当']);
  assert.deepEqual(passageVocabNotes({
    id: 'p-note', kind: 'reading', level: 'N3',
    passages: [{ body: clip.script }], questions: [question],
  }, 'en'), notes);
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

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reducer } from './reducer';
import { INITIAL_STATE } from './state';
import { SKILL_LEVEL_XP, studyLevel, studyXpChanges } from './studyXp';

test('graded study updates only its skill and reports the session gain independently', () => {
  const start = { ...INITIAL_STATE, studyXp: { grammar: 48, reading: 15 } };
  let state = reducer(start, { type: 'QUIZ_ANSWER', itemId: 'n3-g-1#gmeaning', correct: true, now: 10 });
  state = reducer(state, { type: 'QUIZ_ANSWER', skill: 'listening', itemId: 'test-listen', correct: false, now: 11 });
  state = reducer(state, { type: 'KAKITORI_PROGRESS', char: '書', step: 3, score: 80, now: 12 });
  state = reducer(state, { type: 'KAKITORI_PROGRESS', char: '字', step: 3, score: 0, skipped: true, now: 13 });
  const growth = studyXpChanges(start.studyXp, state.studyXp ?? {});
  assert.equal(growth.totalAfter - growth.totalBefore, 12);
  assert.deepEqual(growth.skills.map(change => change.skill), ['grammar', 'listening', 'writing']);
  assert.deepEqual(studyLevel(state.studyXp?.grammar ?? 0, SKILL_LEVEL_XP), { level: 2, fill: 3, xp: 53 });
});

test('lessons grant XP once and a slower trial cannot overwrite the personal best', () => {
  const lesson = { type: 'COMPLETE_XP_LESSON', key: 'radical:test', skill: 'kanji', now: 10 } as const;
  const xp = reducer(INITIAL_STATE, lesson);
  assert.equal(xp.studyXp?.kanji, 5);
  assert.equal(reducer(xp, lesson), xp);
  const record = { type: 'RECORD_TRIAL_BEST', key: 'examMix:jlpt:N3:6', record: { correct: 6, elapsedMs: 32_400 }, now: 12 } as const;
  const finished = reducer(xp, record);
  assert.equal(reducer(finished, { ...record, record: { correct: 6, elapsedMs: 33_400 }, now: 13 }), finished);
  assert.equal(finished.trialBests?.[record.key].elapsedMs, 32_400);
});

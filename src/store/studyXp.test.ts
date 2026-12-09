import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reducer } from './reducer';
import { INITIAL_STATE, type AppState } from './state';
import { currentStudyLevel, EX_PER_SESSION, exForNextStudyLevel, studyLevelAt } from './studyXp';

const finish = (state: AppState, n: number) =>
  reducer(state, { type: 'COMPLETE_STUDY', id: 'session-' + n, now: n });

test('ten session completions raise the migrated overall level once', () => {
  assert.equal(EX_PER_SESSION, 10);
  assert.equal(currentStudyLevel(INITIAL_STATE), 1);
  let state: AppState = { ...INITIAL_STATE, studyXp: { grammar: 280, reading: 64 } };
  assert.equal(currentStudyLevel(state), 4);
  for (let n = 1; n <= 10; n++) {
    const current = finish(state, n);
    assert.equal(finish(current, n), current);
    assert.equal(current.studyProgress?.baseLevel, 4);
    assert.equal(current.studyProgress?.completed, n);
    assert.equal(currentStudyLevel(current), n === 10 ? 5 : 4);
    state = current;
  }
});

test('next-level EX rises at ten-level boundaries and stays at 400 from level 100', () => {
  assert.deepEqual(
    [1, 9, 10, 20, 30, 40, 49, 50, 60, 70, 80, 90, 99, 100, 110].map(exForNextStudyLevel),
    [100, 100, 120, 140, 160, 180, 180, 200, 240, 280, 320, 360, 360, 400, 400],
  );
});

test('migration keeps the attained level, carried EX, and session history', () => {
  const recent = [{ id: 'session-28', session: 28 }];
  let state: AppState = { ...INITIAL_STATE, studyProgress: { baseLevel: 48, completed: 28, recent } };
  assert.equal(currentStudyLevel(state), 50);
  assert.equal(finish(state, 28), state);
  assert.deepEqual(studyLevelAt(state.studyProgress!), { level: 50, ex: 80, nextLevelEx: 200 });
  for (let n = 29; n <= 39; n++) state = finish(state, n);
  assert.deepEqual(studyLevelAt(state.studyProgress!), { level: 50, ex: 190, nextLevelEx: 200 });
  assert.deepEqual(studyLevelAt(state.studyProgress!, 27), { level: 50, ex: 70, nextLevelEx: 100 });
  state = finish(state, 40);
  assert.deepEqual(studyLevelAt(state.studyProgress!), { level: 51, ex: 0, nextLevelEx: 200 });
  assert.equal(state.studyProgress?.recent[0], recent[0]);
});

test('level 100 needs 40 sessions for the next level', () => {
  let state: AppState = { ...INITIAL_STATE, studyProgress: { baseLevel: 99, completed: 0, recent: [] } };
  for (let n = 1; n <= 36; n++) state = finish(state, n);
  assert.deepEqual(studyLevelAt(state.studyProgress!), { level: 100, ex: 0, nextLevelEx: 400 });
  for (let n = 37; n <= 75; n++) state = finish(state, n);
  assert.deepEqual(studyLevelAt(state.studyProgress!), { level: 100, ex: 390, nextLevelEx: 400 });
  assert.deepEqual(studyLevelAt(finish(state, 76).studyProgress!), { level: 101, ex: 0, nextLevelEx: 400 });
});

test('ten gained levels grant the smallest unowned dog without changing equipment', () => {
  let state: AppState = { ...INITIAL_STATE, owned: [...(INITIAL_STATE.owned ?? []), 'pet_kuro1'] };
  for (let n = 1; n <= 101; n++) state = finish(state, n);
  assert.equal(currentStudyLevel(state), 10);
  assert.equal(state.owned?.includes('pet_shiba2'), false);
  const gifted = finish(state, 102);
  assert.equal(currentStudyLevel(gifted), 11);
  assert.equal(gifted.studyProgress?.recent.at(-1)?.companionId, 'pet_shiba2');
  assert.ok(gifted.owned?.includes('pet_shiba2'));
  assert.equal(gifted.equipped, state.equipped);
  assert.equal(gifted.wallet, state.wallet);
  assert.equal(finish(gifted, 102), gifted);
  let second = gifted;
  for (let n = 103; n <= 223; n++) second = finish(second, n);
  assert.equal(second.owned?.includes('pet_kuro2'), false);
  second = finish(second, 224);
  assert.equal(second.studyProgress?.recent.at(-1)?.companionId, 'pet_kuro2');
});

test('individual answers, writing and reading a lesson leave completion progress alone', () => {
  const start = finish(INITIAL_STATE, 1);
  let state = reducer(start, { type: 'QUIZ_ANSWER', itemId: 'practice-test', correct: false, now: 10 });
  state = reducer(state, { type: 'MOCK_ANSWER', itemId: 'mock-test', correct: true, now: 11 });
  state = reducer(state, { type: 'KAKITORI_PROGRESS', char: '書', step: 3, score: 80, now: 12 });
  state = reducer(state, { type: 'MARK_LESSON_READ', key: 'grammar:test', now: 13 });
  assert.equal(state.studyProgress, start.studyProgress);
  assert.equal(state.completedXpLessons?.['grammar:test'], true);
});

test('a slower trial cannot overwrite the personal best', () => {
  const record = { type: 'RECORD_TRIAL_BEST', key: 'examMix:jlpt:N3:6', record: { correct: 6, elapsedMs: 32_400 }, now: 12 } as const;
  const finished = reducer(INITIAL_STATE, record);
  assert.equal(reducer(finished, { ...record, record: { correct: 6, elapsedMs: 33_400 }, now: 13 }), finished);
  assert.equal(finished.trialBests?.[record.key].elapsedMs, 32_400);
});

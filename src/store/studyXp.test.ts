import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reducer } from './reducer';
import { INITIAL_STATE, type AppState } from './state';
import { currentStudyLevel, EX_PER_SESSION } from './studyXp';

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

test('the hundredth completion grants the smallest unowned dog without changing equipment', () => {
  let state: AppState = { ...INITIAL_STATE, owned: [...(INITIAL_STATE.owned ?? []), 'pet_kuro1'] };
  for (let n = 1; n <= 99; n++) state = finish(state, n);
  assert.equal(state.owned?.includes('pet_shiba2'), false);
  const gifted = finish(state, 100);
  assert.equal(gifted.studyProgress?.recent.at(-1)?.companionId, 'pet_shiba2');
  assert.ok(gifted.owned?.includes('pet_shiba2'));
  assert.equal(gifted.equipped, state.equipped);
  assert.equal(gifted.wallet, state.wallet);
  assert.equal(finish(gifted, 100), gifted);
  let second = gifted;
  for (let n = 101; n <= 200; n++) second = finish(second, n);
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

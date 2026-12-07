import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTrialClock, formatTrialTime, isTrialBest, trialRecordKey } from './timeTrial';

test('only answering time is measured, including time between delayed updates', () => {
  const clock = createTrialClock(10_000);
  assert.equal(clock.remaining(50_000), 10_000);
  clock.resume(50_000);
  clock.resume(51_000);
  assert.equal(clock.pause(53_000), 7_000);
  assert.equal(clock.remaining(300_000), 7_000);
  clock.resume(300_000);
  assert.equal(clock.remaining(307_000), 0);
  assert.equal(clock.pause(310_000), 0);
  clock.resume(315_000);
  assert.equal(clock.remaining(320_000), 0);
  assert.equal(formatTrialTime(59_999), '1:00.0');
});

test('a record favors accuracy, then speed, and compares only similar sessions', () => {
  const current = { correct: 6, elapsedMs: 38_400 };
  assert.equal(isTrialBest({ correct: 5, elapsedMs: 25_000 }, current), false);
  assert.equal(isTrialBest({ correct: 7, elapsedMs: 89_900 }, current), true);
  assert.equal(isTrialBest({ correct: 6, elapsedMs: 38_300 }, current), true);
  assert.equal(isTrialBest(current, current), false);
  const keys = new Set([
    trialRecordKey('examMix', 'jlpt', 'N3', 7), trialRecordKey('practiceMix', 'jlpt', 'N3', 7),
    trialRecordKey('examMix', 'jlpt', 'N4', 7), trialRecordKey('examMix', 'jlpt', 'N3', 6),
  ]);
  assert.equal(keys.size, 4);
});

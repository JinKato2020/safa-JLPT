import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_STATE, type AppState } from '../../store/state';
import { reducer } from '../../store/reducer';
import { coverageCurve } from '../../store/selectors';
import { growthBars, weekGain, scoreGain, coverGain } from '../growthStats';

const withGrowth = (growth: { day: string; learned: number }[]): AppState => ({ ...INITIAL_STATE, growth });

test('growthBars: 空growthは長さnの0配列', () => {
  const bars = growthBars(withGrowth([]), '2026-07-15', 14);
  assert.equal(bars.length, 14);
  assert.ok(bars.every((v) => v === 0));
});

test('growthBars: キャリーフォワードで各日の累積を返す', () => {
  const s = withGrowth([{ day: '2026-07-10', learned: 5 }, { day: '2026-07-13', learned: 9 }]);
  const bars = growthBars(s, '2026-07-15', 7); // 07-09..07-15
  // 07-09=0, 07-10=5, 11=5, 12=5, 13=9, 14=9, 15=9
  assert.deepEqual(bars, [0, 5, 5, 5, 9, 9, 9]);
});

test('weekGain: 直近7日の増加分(負値は0)', () => {
  const s = withGrowth([{ day: '2026-07-08', learned: 3 }, { day: '2026-07-14', learned: 11 }]);
  // 8日点(今日〜7日前=07-08..07-15): 07-08=3 ... 07-15=11 → +8
  assert.equal(weekGain(s, '2026-07-15', 7), 8);
});

test('weekGain: 空growthは0', () => {
  assert.equal(weekGain(withGrowth([]), '2026-07-15', 7), 0);
});

test('scoreGain: 予想得点(pred)の直近7日の変化。データ不足は0', () => {
  const s: AppState = { ...INITIAL_STATE, growth: [
    { day: '2026-07-08', learned: 0, pred: 60 },
    { day: '2026-07-14', learned: 0, pred: 78 },
  ] };
  assert.equal(scoreGain(s, '2026-07-15', 7), 18); // 60→78
  assert.equal(scoreGain(withGrowth([]), '2026-07-15', 7), 0);
});

test('coverGain: カバー率(漢字+語彙+文法)の直近7日の増加。負値は0', () => {
  const s: AppState = { ...INITIAL_STATE, growth: [
    { day: '2026-07-08', learned: 0, covByScope: { N3: { kanji: 10, vocab: 20, grammar: 5 } } },
    { day: '2026-07-14', learned: 0, covByScope: { N3: { kanji: 14, vocab: 26, grammar: 7 } } },
  ], settings: { ...INITIAL_STATE.settings, level: 'N3' } };
  assert.equal(coverGain(s, '2026-07-15', 7), 12); // (14+26+7)-(10+20+5)=47-35
  assert.equal(coverGain(withGrowth([]), '2026-07-15', 7), 0);
});

test('coverageCurve only carries forward observations for the selected goal', () => {
  const zero = { kanji: 0, vocab: 0, grammar: 0 };
  const counts = { kanji: 27, vocab: 24, grammar: 6 };
  const state: AppState = {
    ...INITIAL_STATE,
    settings: { ...INITIAL_STATE.settings, level: 'N3' },
    growth: [
      { day: '2026-07-10', learned: 0, cov: counts },
      { day: '2026-07-12', learned: 0, covByScope: { N3: counts } },
      { day: '2026-07-13', learned: 0, covByScope: { N2: zero, jft: zero } },
      { day: '2026-07-15', learned: 0, covByScope: { N3: zero } },
    ],
  };
  assert.deepEqual(coverageCurve(state, '2026-07-15', 6).map((point) => point.counts), [null, null, counts, counts, counts, zero]);
  assert.equal(coverGain(state, '2026-07-14', 4), 0);
  const jft = { ...state, settings: { ...state.settings, targetExam: 'jft' as const } };
  assert.deepEqual(coverageCurve(jft, '2026-07-15', 4).map((point) => point.counts), [null, zero, zero, zero]);
});

test('answering after changing levels on the same day preserves both coverage snapshots', () => {
  const counts = { kanji: 27, vocab: 24, grammar: 6 };
  const state: AppState = {
    ...INITIAL_STATE,
    settings: { ...INITIAL_STATE.settings, level: 'N2' },
    growth: [{ day: '2026-07-15', learned: 0, covByScope: { N3: counts } }],
  };
  const now = new Date(2026, 6, 15, 12).getTime();
  const updated = reducer(state, { type: 'QUIZ_ANSWER', itemId: 'coverage-test', correct: true, now });
  assert.equal(updated.growth?.length, 1);
  assert.deepEqual(updated.growth?.[0].covByScope, { N3: counts, N2: { kanji: 0, vocab: 0, grammar: 0 } });
});

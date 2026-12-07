import type { Level } from '../engine/engine';
import type { TargetExam } from '../store/state';

export const TRIAL_LIMIT_MS = 90_000;
export type TrialKind = 'examMix' | 'practiceMix';
export type TrialRecord = { correct: number; elapsedMs: number };

export function trialRecordKey(kind: TrialKind, exam: TargetExam, level: Level, total: number) {
  return `${kind}:${exam}:${level}:${total}`;
}

export function isTrialBest(candidate: TrialRecord, previous?: TrialRecord) {
  return !previous || candidate.correct > previous.correct ||
    (candidate.correct === previous.correct && candidate.elapsedMs < previous.elapsedMs);
}

export function formatTrialTime(elapsedMs: number) {
  const tenths = Math.ceil(Math.max(0, elapsedMs) / 100);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

/** An answering interval runs until submitted, even if the app goes into the background. */
export function createTrialClock(limitMs = TRIAL_LIMIT_MS) {
  let left = limitMs;
  let startedAt: number | null = null;
  const remaining = (now: number) => startedAt === null ? left : Math.max(0, left - Math.max(0, now - startedAt));
  return {
    remaining,
    resume(now: number) { if (left > 0 && startedAt === null) startedAt = now; },
    pause(now: number) { left = remaining(now); startedAt = null; return left; },
  };
}

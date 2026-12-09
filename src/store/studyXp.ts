import { COMPANION_IDS, DEFAULT_COMPANION_ID, type AppState } from './state';

export type StudyXp = Partial<Record<'kanji' | 'vocab' | 'grammar' | 'reading' | 'listening' | 'writing', number>>;
export const EX_PER_SESSION = 10;
const LEGACY_LEVEL_EX = 100;
const LEVELS_PER_GIFT = 10;
const FLAT_EX_LEVEL = 100;
const RECENT_RESULTS = 64;

type StudyReward = { id: string; session: number; companionId?: string };
type LevelPosition = { level: number; ex: number };
export type StudyProgress = {
  baseLevel: number;
  completed: number;
  recent: StudyReward[];
  /** 旧ルールで達したレベルと残りのEXを、新ルールの開始時点として保存する。 */
  curveStart?: LevelPosition & { completed: number };
};

function initialProgress(state: AppState): StudyProgress {
  const oldTotal = Object.values(state.studyXp ?? {}).reduce((sum, xp) => sum + xp, 0);
  return { baseLevel: Math.floor(oldTotal / LEGACY_LEVEL_EX) + 1, completed: 0, recent: [] };
}

export function exForNextStudyLevel(level: number): number {
  const band = Math.floor(Math.min(level, FLAT_EX_LEVEL) / 10);
  return band <= 5 ? 100 + 20 * band : 200 + 40 * (band - 5);
}

function legacyPosition(baseLevel: number, completed: number): LevelPosition {
  const total = completed * EX_PER_SESSION;
  return { level: baseLevel + Math.floor(total / LEGACY_LEVEL_EX), ex: total % LEGACY_LEVEL_EX };
}

function curveStartFor(progress: StudyProgress) {
  return progress.curveStart ?? { ...legacyPosition(progress.baseLevel, progress.completed), completed: progress.completed };
}

export function studyLevelAt(progress: StudyProgress, completed = progress.completed) {
  const start = curveStartFor(progress);
  if (completed < start.completed) {
    return { ...legacyPosition(progress.baseLevel, completed), nextLevelEx: LEGACY_LEVEL_EX };
  }

  let level = start.level;
  let ex = start.ex + (completed - start.completed) * EX_PER_SESSION;
  let nextLevelEx = exForNextStudyLevel(level);
  while (level < FLAT_EX_LEVEL && ex >= nextLevelEx) {
    ex -= nextLevelEx;
    level += 1;
    nextLevelEx = exForNextStudyLevel(level);
  }
  return { level: level + Math.floor(ex / nextLevelEx), ex: ex % nextLevelEx, nextLevelEx };
}

export function currentStudyLevel(state: AppState) {
  return studyLevelAt(state.studyProgress ?? initialProgress(state)).level;
}

export function completeStudy(state: AppState, id: string): AppState {
  const progress = state.studyProgress ?? initialProgress(state);
  if (progress.recent.some(reward => reward.id === id)) return state;

  const curvedProgress = { ...progress, curveStart: curveStartFor(progress) };
  const session = progress.completed + 1;
  const before = studyLevelAt(curvedProgress).level - progress.baseLevel;
  const after = studyLevelAt(curvedProgress, session).level - progress.baseLevel;
  const owned = state.owned ?? [];
  const companionId = Math.floor(after / LEVELS_PER_GIFT) > Math.floor(before / LEVELS_PER_GIFT)
    ? COMPANION_IDS.find(candidate => candidate !== DEFAULT_COMPANION_ID && !owned.includes(candidate))
    : undefined;
  return {
    ...state,
    studyProgress: { ...curvedProgress, completed: session, recent: [...progress.recent, { id, session, companionId }].slice(-RECENT_RESULTS) },
    ...(companionId ? { owned: [...owned, companionId] } : {}),
  };
}

import { COMPANION_IDS, DEFAULT_COMPANION_ID, type AppState } from './state';

export type StudyXp = Partial<Record<'kanji' | 'vocab' | 'grammar' | 'reading' | 'listening' | 'writing', number>>;
export const EX_PER_SESSION = 10;
export const SESSIONS_PER_LEVEL = 10;
const SESSIONS_PER_GIFT = SESSIONS_PER_LEVEL * 10;
const RECENT_RESULTS = 64;

type StudyReward = { id: string; session: number; companionId?: string };
export type StudyProgress = { baseLevel: number; completed: number; recent: StudyReward[] };

function initialProgress(state: AppState): StudyProgress {
  const oldTotal = Object.values(state.studyXp ?? {}).reduce((sum, xp) => sum + xp, 0);
  return { baseLevel: Math.floor(oldTotal / 100) + 1, completed: 0, recent: [] };
}

export function studyLevel(baseLevel: number, completed: number) {
  return baseLevel + Math.floor(completed / SESSIONS_PER_LEVEL);
}

export function currentStudyLevel(state: AppState) {
  const { baseLevel, completed } = state.studyProgress ?? initialProgress(state);
  return studyLevel(baseLevel, completed);
}

export function completeStudy(state: AppState, id: string): AppState {
  const progress = state.studyProgress ?? initialProgress(state);
  if (progress.recent.some(reward => reward.id === id)) return state;

  const session = progress.completed + 1;
  const owned = state.owned ?? [];
  const companionId = session % SESSIONS_PER_GIFT === 0
    ? COMPANION_IDS.find(candidate => candidate !== DEFAULT_COMPANION_ID && !owned.includes(candidate))
    : undefined;
  return {
    ...state,
    studyProgress: { ...progress, completed: session, recent: [...progress.recent, { id, session, companionId }].slice(-RECENT_RESULTS) },
    ...(companionId ? { owned: [...owned, companionId] } : {}),
  };
}

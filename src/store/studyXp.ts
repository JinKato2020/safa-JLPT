import type { AppState } from './state';

export const STUDY_SKILLS = ['kanji', 'vocab', 'grammar', 'reading', 'listening', 'writing'] as const;
export type StudySkill = typeof STUDY_SKILLS[number];
export type StudyXp = Partial<Record<StudySkill, number>>;
export const EMPTY_STUDY_XP: StudyXp = {};
export const SKILL_LEVEL_XP = 50;
export const TOTAL_LEVEL_XP = 100;

export function addStudyXp(state: AppState, skill: StudySkill, xp: number): AppState {
  return { ...state, studyXp: { ...state.studyXp, [skill]: (state.studyXp?.[skill] ?? 0) + xp } };
}

export function studyLevel(xp: number, threshold: number) {
  return { level: Math.floor(xp / threshold) + 1, fill: xp % threshold, xp };
}

export function studyXpChanges(before: StudyXp, after: StudyXp) {
  const skills = STUDY_SKILLS.map(skill => ({ skill, before: before[skill] ?? 0, after: after[skill] ?? 0 }));
  return {
    totalBefore: skills.reduce((sum, skill) => sum + skill.before, 0),
    totalAfter: skills.reduce((sum, skill) => sum + skill.after, 0),
    skills: skills.filter(skill => skill.after > skill.before),
  };
}

import type { ItemState } from '../engine/engine';
import { canonicalProblemId, legacyProblemId } from '../data/content/problemIds';
import knowledgeIds from '../data/exam/kbIdMigration.json';
import readingIds from '../data/exam/readingIdMigration.json';
import type { AppState } from './state';

const historicIds = new Map([...Object.entries(knowledgeIds), ...Object.entries(readingIds)]);

function mapProgressKey(key: string, map: (id: string) => string): string {
  const hash = key.indexOf('#');
  const id = hash < 0 ? key : key.slice(0, hash);
  return map(id) + (hash < 0 ? '' : key.slice(hash));
}

const canonicalStoredId = (id: string) => canonicalProblemId(historicIds.get(id) ?? id);

function migrateKeys<T>(
  entries: Record<string, T>, map: (id: string) => string, reconcile: (current: T, previous: T) => T,
): Record<string, T> {
  let next: Record<string, T> | undefined;
  for (const [key, state] of Object.entries(entries)) {
    const mapped = mapProgressKey(key, map);
    if (mapped === key) continue;
    next ??= { ...entries };
    const current = next[mapped];
    next[mapped] = current === undefined ? state : reconcile(current, state);
    delete next[key];
  }
  return next ?? entries;
}

// Local storage and restored backups can both contain legacy and canonical entries.
const latest = (current: ItemState, previous: ItemState) =>
  previous.updatedAt > current.updatedAt ? previous : current;

export function migrateProblemItems(items: AppState['items']): AppState['items'] {
  return migrateKeys(items, canonicalStoredId, latest);
}

function mapProblemProgress(state: AppState, map: (id: string) => string): AppState {
  const items = migrateKeys(state.items, map, latest);
  const mastery = state.mastery && migrateKeys(state.mastery, map, (current, previous) => {
    const merged = { ...current };
    for (const facet of Object.keys(previous) as (keyof typeof previous)[]) {
      const older = previous[facet];
      if (!older) continue;
      const newer = merged[facet];
      merged[facet] = newer ? latest(newer, older) : older;
    }
    return merged;
  });
  const gFmt = state.gFmt && migrateKeys(state.gFmt, map, Math.max);
  if (items === state.items && mastery === state.mastery && gFmt === state.gFmt) return state;
  return { ...state, items, mastery, gFmt };
}

export const migrateProblemProgress = (state: AppState): AppState => mapProblemProgress(state, canonicalStoredId);
export const progressForOlderClients = (state: AppState): AppState => mapProblemProgress(state, legacyProblemId);

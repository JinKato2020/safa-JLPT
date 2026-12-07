import legacyIds from './legacyIds.json';

const currentIds = new Map(Object.entries(legacyIds));
const previousIds = new Map(Array.from(currentIds, ([old, current]) => [current, old]));

function mappedId(id: string, aliases: ReadonlyMap<string, string>): string {
  const match = /-q\d+$/.exec(id);
  if (!match) return aliases.get(id) ?? id;
  const clipId = id.slice(0, match.index);
  return (aliases.get(clipId) ?? clipId) + match[0];
}

export const canonicalListeningId = (id: string): string => mappedId(id, currentIds);
export const legacyListeningId = (id: string): string => mappedId(id, previousIds);
export const isUpperListeningId = (id: string): boolean => /^N[12]-C-[KPGST]-\d{4}$/.test(canonicalListeningId(id));

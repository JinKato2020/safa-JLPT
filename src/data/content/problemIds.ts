import codes from './problemIdCodes.json';
import { canonicalListeningId, legacyListeningId } from '../../listening/ids';

type IdSpec = { code: string; mockCode?: string; legacy?: Record<string, number> };
const specs: Readonly<Record<string, IdSpec>> = codes;
const legacyToCode = new Map<string, string>();
const codeToLegacy = new Map<string, number>();
for (const { code, legacy } of Object.values(specs)) {
  for (const [level, oldNumber] of Object.entries(legacy ?? {})) {
    legacyToCode.set(`${level}-${oldNumber}`, code);
    codeToLegacy.set(`${level}-${code}`, oldNumber);
  }
}

export function problemIdPrefix(level: string, daimon: string, pool?: string): string | undefined {
  const spec = specs[daimon];
  if (!spec) return undefined;
  return `${level}-${pool === 'mock' ? spec.mockCode ?? spec.code : spec.code}-`;
}

/** The first upper-level draft had no suffix. Later drafts used a, …, z, aa, … . */
export function canonicalProblemId(id: string): string {
  const match = /^(N[12]-\d+)([a-z]{0,3})(-q[1-9]\d*)?$/.exec(id);
  if (!match) return canonicalListeningId(id);
  const [, oldPrefix, letters, question = ''] = match;
  const code = legacyToCode.get(oldPrefix);
  if (!code) return id;
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 96;
  const serial = index + 1;
  if (serial > 9999) return id;
  return `${oldPrefix.slice(0, 2)}-${code}-${String(serial).padStart(4, '0')}${question}`;
}

/** The shared OTA URL also serves app versions that store the original upper-level IDs. */
export function legacyProblemId(id: string): string {
  const match = /^(N[12])-([VGD]-[A-Z])-(\d{4})(-q[1-9]\d*)?$/.exec(id);
  if (!match) return legacyListeningId(id);
  const [, level, code, serial, question = ''] = match;
  const oldNumber = codeToLegacy.get(`${level}-${code}`);
  if (!oldNumber || serial === '0000') return id;
  let index = Number(serial) - 1;
  let letters = '';
  while (index > 0) {
    index--;
    letters = String.fromCharCode(97 + (index % 26)) + letters;
    index = Math.floor(index / 26);
  }
  return `${level}-${oldNumber}${letters}${question}`;
}

/** Set and question IDs must use the same representation before indexing translations. */
export function mapProblemIds<T extends { id: string; questions?: { id: string }[] }>(
  problem: T, map: (id: string) => string,
): T {
  const id = map(problem.id);
  const questions = problem.questions?.map((q) => {
    const questionId = map(q.id);
    return questionId === q.id ? q : { ...q, id: questionId };
  });
  if (id === problem.id && !questions?.some((q, index) => q !== problem.questions?.[index])) return problem;
  return questions ? { ...problem, id, questions } : { ...problem, id };
}

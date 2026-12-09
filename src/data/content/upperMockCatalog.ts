import { CHOUKAI_BLUEPRINT, DAIMON_BLUEPRINT, DOKKAI_BLUEPRINT } from '../examBlueprint';
import type { Level } from '../../engine/engine';

export const UPPER_MOCK_PATH = 'upper/mock-v1.json';
export type UpperMockLevel = 'N1' | 'N2';

export function upperMockBlueprint(level: UpperMockLevel): Record<string, number> {
  return { ...DAIMON_BLUEPRINT[level], ...DOKKAI_BLUEPRINT[level], ...CHOUKAI_BLUEPRINT[level] };
}

export function upperMockLevel(level: Level | string): level is UpperMockLevel {
  return level === 'N1' || level === 'N2';
}

export interface UpperMockBank {
  level: UpperMockLevel;
  daimon: string;
  items: {
    id: string;
    audio?: boolean;
    audioRevision?: string;
    questions?: { id: string; choices: string[]; answerIndex: number }[];
    choices?: string[];
    answer?: string;
  }[];
}

export interface UpperMockForm {
  id: string;
  level: UpperMockLevel;
  files: UpperMockBank[];
}

export function validateUpperMockForm(form: UpperMockForm, requireAudio = true): void {
  if (!form || !upperMockLevel(form.level) || !new RegExp(`^${form.level}-mock-[0-9]+$`).test(form.id)) {
    throw new Error('Invalid upper mock ID or level');
  }
  const expected = upperMockBlueprint(form.level);
  const daimonSeen = new Set<string>();
  const itemIds = new Set<string>();
  const rememberId = (id: string) => {
    if (typeof id !== 'string' || !id.startsWith(`${form.level}-`) || itemIds.has(id)) {
      throw new Error(`${form.id}: invalid or duplicate problem ID ${id}`);
    }
    itemIds.add(id);
  };
  for (const file of form.files) {
    if (file.level !== form.level || !Object.hasOwn(expected, file.daimon) || daimonSeen.has(file.daimon)) {
      throw new Error(`${form.id}: unexpected or duplicate daimon ${file.daimon}`);
    }
    daimonSeen.add(file.daimon);
    const listening = Object.hasOwn(CHOUKAI_BLUEPRINT[form.level], file.daimon);
    const nested = listening || file.daimon === 'passage_grammar' || Object.hasOwn(DOKKAI_BLUEPRINT[form.level], file.daimon);
    let count = 0;
    for (const item of file.items) {
      rememberId(item.id);
      if (listening && requireAudio && (!item.audio || !/^[0-9a-f]{64}$/.test(item.audioRevision ?? ''))) {
        throw new Error(`${form.id}: listening audio missing for ${item.id}`);
      }
      if (nested) {
        if (!item.questions?.length) throw new Error(`${item.id}: missing questions`);
        for (const q of item.questions) {
          rememberId(q.id);
          if (q.choices.length !== (file.daimon === 'sokuji' ? 3 : 4) ||
              !Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= q.choices.length) {
            throw new Error(`${q.id}: invalid choices or answer`);
          }
          count++;
        }
      } else {
        if (!item.answer || !item.choices || new Set([item.answer, ...item.choices]).size !== 4) {
          throw new Error(`${item.id}: invalid choices or answer`);
        }
        count++;
      }
    }
    if (count !== expected[file.daimon]) throw new Error(`${form.id}: ${file.daimon} has ${count}, expected ${expected[file.daimon]}`);
  }
  if (daimonSeen.size !== Object.keys(expected).length) throw new Error(`${form.id}: missing daimon`);
}

export function readUpperMockForms(value: unknown): UpperMockForm[] {
  if (!value || typeof value !== 'object' || !('forms' in value) || !Array.isArray(value.forms)) return [];
  const forms = new Map<string, UpperMockForm>();
  for (const form of value.forms as UpperMockForm[]) {
    try {
      validateUpperMockForm(form);
      if (!forms.has(form.id)) forms.set(form.id, form);
    } catch { /* A partial or incompatible pack must never start a mock. */ }
  }
  return [...forms.values()];
}

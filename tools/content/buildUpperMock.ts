import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  UPPER_MOCK_PATH, upperMockBlueprint, upperMockLevel, validateUpperMockForm,
  type UpperMockBank, type UpperMockForm, type UpperMockLevel,
} from '../../src/data/content/upperMockCatalog';
import { CHOUKAI_BLUEPRINT } from '../../src/data/examBlueprint';
import releasedIds from './upperReleasedIds.json';

const RESERVATIONS = 'tools/content/upperMockReservations.json';
const CATEGORIES = ['moji_goi', 'bunpou', 'dokkai', 'choukai'];
interface Reservation {
  id: string;
  level: UpperMockLevel;
  published: boolean;
  groups: Record<string, string[]>;
}
type StockItem = UpperMockBank['items'][number] & { vocabId?: string; pointId?: string; ambiguous?: boolean };

function loadStock() {
  const banks = new Map<string, UpperMockBank & { items: StockItem[] }>();
  for (const category of CATEGORIES) {
    const dir = join('content', 'problems', category);
    for (const name of readdirSync(dir).filter((name) => /_N[12]\.json$/.test(name))) {
      const file = JSON.parse(readFileSync(join(dir, name), 'utf8')) as UpperMockBank;
      banks.set(`${file.level}:${file.daimon}`, file);
    }
  }
  return banks;
}

function readReservations(): Reservation[] {
  return existsSync(RESERVATIONS) ? JSON.parse(readFileSync(RESERVATIONS, 'utf8')) : [];
}

function sha(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function buildUpperMock(reservations = readReservations()) {
  const banks = loadStock();
  const reserved = new Set<string>();
  const formIds = new Set<string>();
  const forms: UpperMockForm[] = [];
  for (const entry of reservations) {
    if (formIds.has(entry.id) || typeof entry.published !== 'boolean') throw new Error(`Invalid mock reservation ${entry.id}`);
    formIds.add(entry.id);
    const files = Object.entries(entry.groups).map(([daimon, ids]) => {
      const bank = banks.get(`${entry.level}:${daimon}`);
      if (!bank) throw new Error(`${entry.id}: bank missing for ${daimon}`);
      const items = ids.map((id) => {
        const item = bank.items.find((item) => item.id === id);
        if (!item || item.ambiguous || reserved.has(id)) throw new Error(`${entry.id}: invalid or reused problem ${id}`);
        reserved.add(id);
        if (!entry.published || !Object.hasOwn(CHOUKAI_BLUEPRINT[entry.level], daimon)) return item;
        const path = join('assets', 'audio', `${id}.m4a`);
        if (!existsSync(path)) throw new Error(`${entry.id}: missing ${path}`);
        const bytes = readFileSync(path);
        if (bytes.length < 16 || bytes.toString('ascii', 4, 8) !== 'ftyp') throw new Error(`${path}: invalid M4A container`);
        const audioRevision = sha(bytes);
        const recordPath = join('assets', 'audio', `${id}.音声記録.json`);
        if (!existsSync(recordPath) || JSON.parse(readFileSync(recordPath, 'utf8'))['音声SHA256'] !== audioRevision) {
          throw new Error(`${entry.id}: audio does not match its generation record for ${id}`);
        }
        return { ...item, audio: true, audioRevision };
      });
      return { ...bank, items };
    });
    const form = { id: entry.id, level: entry.level, files };
    validateUpperMockForm(form, entry.published);
    if (entry.published) forms.push(form);
  }
  mkdirSync(join('content', 'upper'), { recursive: true });
  writeFileSync(join('content', UPPER_MOCK_PATH), JSON.stringify({ reserved: [...reserved], forms }) + '\n', 'utf8');
}

function chooseProblems(candidates: StockItem[], count: number, integrated: boolean) {
  // A one-question clip plus a two-question clip must remain whole.
  if (integrated && count === 4) {
    const singles = candidates.filter((x) => x.questions?.length === 1).slice(0, 2);
    const pair = candidates.find((x) => x.questions?.length === 2);
    if (singles.length === 2 && pair) return [...singles, pair];
    return undefined;
  }
  const combinations = new Map<number, StockItem[]>([[0, []]]);
  for (const item of candidates) {
    const size = item.questions?.length ?? 1;
    for (const [sum, items] of [...combinations]) {
      if (sum + size <= count && !combinations.has(sum + size)) combinations.set(sum + size, [...items, item]);
    }
    if (combinations.has(count)) return combinations.get(count);
  }
  return undefined;
}

function reserve(level: UpperMockLevel) {
  const reservations = readReservations();
  const banks = loadStock();
  const alreadyReserved = new Set(reservations.flatMap((entry) => Object.values(entry.groups).flat()));
  const normallyPublished = new Set<string>(Object.values(releasedIds).flat());
  const usedTargets = new Set<string>();
  const usedFormIds = new Set(reservations.map((entry) => entry.id));
  const next = 1 + Math.max(0, ...reservations.filter((r) => r.level === level).map((r) => Number(r.id.split('-').at(-1))));
  const id = `${level}-mock-${String(next).padStart(3, '0')}`;
  if (usedFormIds.has(id)) throw new Error(`${id}: duplicate reservation`);
  const selectedBanks: UpperMockBank[] = [];
  const groups = Object.fromEntries(Object.entries(upperMockBlueprint(level)).map(([daimon, count]) => {
    const bank = banks.get(`${level}:${daimon}`);
    if (!bank) throw new Error(`${daimon}: no bank for ${level}`);
    const target = (item: StockItem) => item.vocabId ?? item.pointId ?? item.id;
    const targets = new Set(usedTargets);
    const candidates = bank.items.filter((item) => !alreadyReserved.has(item.id) && !item.ambiguous && item.id !== 'N2-C-T-0014')
      .map((item) => ({ item, rank: sha(`${id}:${item.id}`) }))
      .sort((a, b) => Number(normallyPublished.has(a.item.id)) - Number(normallyPublished.has(b.item.id)) || a.rank.localeCompare(b.rank))
      .map(({ item }) => item)
      .filter((item) => {
        const key = target(item);
        if (targets.has(key)) return false;
        targets.add(key);
        return true;
      });
    const picked = chooseProblems(candidates, count, daimon === 'tougou_choukai');
    if (!picked) throw new Error(`${daimon}: not enough unused stock for ${count} questions`);
    for (const item of picked) usedTargets.add(target(item));
    selectedBanks.push({ ...bank, items: picked });
    return [daimon, picked.map((item) => item.id)];
  }));
  validateUpperMockForm({ id, level, files: selectedBanks }, false);
  reservations.push({ id, level, published: false, groups });
  writeFileSync(RESERVATIONS, JSON.stringify(reservations, null, 2) + '\n', 'utf8');
  console.log(`${id}: ${Object.values(groups).flat().length} materials reserved`);
}

if (process.argv[2] === 'reserve') {
  const level = process.argv[3];
  if (!upperMockLevel(level)) throw new Error('Usage: buildUpperMock.ts reserve N1|N2');
  reserve(level);
}

if (process.argv[2] === 'publish') {
  const id = process.argv[3];
  const reservations = readReservations();
  const entry = reservations.find((reservation) => reservation.id === id);
  if (!entry) throw new Error(`Unknown mock: ${id}`);
  entry.published = true;
  buildUpperMock(reservations);
  writeFileSync(RESERVATIONS, JSON.stringify(reservations, null, 2) + '\n', 'utf8');
  console.log(`${id}: ready for the next R2 content deployment`);
}

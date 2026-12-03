import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import releasedIds from './upperReleasedIds.json';

export function buildUpperRelease() {
  const released = new Set([...releasedIds.claudeReviewed, ...releasedIds.kanjiReading]);
  if (released.size !== releasedIds.claudeReviewed.length + releasedIds.kanjiReading.length) {
    throw new Error('N1/N2 release contains duplicate approved IDs');
  }
  const remaining = new Set(released);
  const files = [];
  for (const category of ['moji_goi', 'bunpou', 'dokkai', 'choukai']) {
    const dir = join('content', 'problems', category);
    for (const name of readdirSync(dir).filter((name) => /_N[12]\.json$/.test(name)).sort()) {
      const file = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      const items = file.items.filter((item: { id: string }) => {
        if (!released.has(item.id)) return false;
        if (!remaining.delete(item.id)) throw new Error('Duplicate bank ID: ' + item.id);
        if (!item.id.startsWith(file.level + '-')) throw new Error('Bank level does not match ID: ' + item.id);
        return true;
      });
      if (items.length) files.push({ ...file, items });
    }
  }
  if (remaining.size) throw new Error('N1/N2 release IDs missing from their banks: ' + [...remaining].join(', '));
  mkdirSync(join('content', 'upper'), { recursive: true });
  writeFileSync(join('content', 'upper', 'released.json'), JSON.stringify({ files }) + '\n', 'utf8');
}

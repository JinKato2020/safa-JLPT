// 単語タブ(study)用: 区分別に割当mappingを選びカテゴリ別セクションを返す。
import { groupByCategory, type CatSection } from './groupByCategory';
import type { StudyItem, VocabItem } from '../data';
import type { Kubun } from './levelList';
import { KANA_ROWS, normalizeKanaLookup } from './kana';
import kanjiCat from '../data/dict/kanjiCategory.json';
import vocabCat from '../data/dict/vocabCategory.json';
import grammarCat from '../data/dict/grammarCategory.json';

type StudySection = CatSection<StudyItem> & { kanaHeading?: true };

export function studySections(kubun: Kubun, items: StudyItem[]): StudySection[] {
  if (kubun === 'kanji') {
    const sections = groupByCategory(items, kanjiCat as Record<string, string>, (i) => i.type === 'kanji' ? i.char : i.id, 'kanji');
    const categorized = new Set(sections.flatMap((section) => section.data.map((item) => item.id)));
    const remaining = items.filter((item) => !categorized.has(item.id));
    if (remaining.length) sections.push({ catId: 'uncategorized', label: '', data: remaining });
    return sections;
  }
  if (kubun === 'grammar')
    return groupByCategory(items, grammarCat as Record<string, string>, (i) => i.id, 'grammar');
  const sections = groupByCategory(items, vocabCat as Record<string, string>, (i) => i.id, 'vocab');
  const categorized = new Set(sections.flatMap((section) => section.data.map((item) => item.id)));
  // 下位級のカテゴリ外には文法へ移管した語がある。上位級の未分類の正本語はリストに載せる。
  const upper = items.filter((item): item is VocabItem =>
    item.type === 'vocab' && (item.level === 'N2' || item.level === 'N1') && !categorized.has(item.id));
  if (!upper.length) return sections;
  const rows = KANA_ROWS.filter(({ label }) => 'あかさたなはまやらわ'.includes(label)).map(({ key, label, h }) => ({
    catId: 'kana-' + key, label: label + '行', kanaHeading: true as const, letters: h, data: [] as VocabItem[],
  }));
  const other = { catId: 'uncategorized', label: '', data: [] as VocabItem[] };
  const ordered = upper.map((item) => ({ item, reading: normalizeKanaLookup(item.reading).trim() }));
  ordered.sort((a, b) => a.reading.localeCompare(b.reading, 'ja') || a.item.word.localeCompare(b.item.word, 'ja'));
  for (const { item, reading } of ordered) {
    const initial = reading.normalize('NFD').replace(/^[ぁぃぅぇぉっゃゅょゎ]/, (kana) =>
      'あいうえおつやゆよわ'['ぁぃぅぇぉっゃゅょゎ'.indexOf(kana)])[0];
    const section = initial ? rows.find(({ letters }) => letters.includes(initial)) : undefined;
    (section ?? other).data.push(item);
  }
  return [...sections, ...rows.filter(({ data }) => data.length > 0), ...(other.data.length ? [other] : [])];
}

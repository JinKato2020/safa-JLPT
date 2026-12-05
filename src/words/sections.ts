// 単語タブ(study)用: 区分別に割当mappingを選びカテゴリ別セクションを返す。
import { groupByCategory, type CatSection } from './groupByCategory';
import type { StudyItem } from '../data';
import type { Kubun } from './levelList';
import kanjiCat from '../data/dict/kanjiCategory.json';
import vocabCat from '../data/dict/vocabCategory.json';
import grammarCat from '../data/dict/grammarCategory.json';

export function studySections(kubun: Kubun, items: StudyItem[]): CatSection<StudyItem>[] {
  if (kubun === 'kanji') {
    const sections = groupByCategory(items, kanjiCat as Record<string, string>, (i) => i.type === 'kanji' ? i.char : i.id, 'kanji');
    const categorized = new Set(sections.flatMap((section) => section.data.map((item) => item.id)));
    const remaining = items.filter((item) => !categorized.has(item.id));
    if (remaining.length) sections.push({ catId: 'uncategorized', label: '', data: remaining });
    return sections;
  }
  if (kubun === 'grammar')
    return groupByCategory(items, grammarCat as Record<string, string>, (i) => i.id, 'grammar');
  return groupByCategory(items, vocabCat as Record<string, string>, (i) => i.id, 'vocab');
}

// app/tools/content/validate.ts — 新コンテンツの整合チェック(id一意・訳完全性・manifest一致・孤児lexicon)。
import { DAIMON_SPEC, type ContentFile, type LexiconFile, type Manifest } from './schema.ts';
import { fileEntry } from './manifest.ts';
import { problemIdPrefix } from '../../src/data/content/problemIds.ts';
import { foldKanaSpellingVariants } from '../../src/words/kana.ts';

// item単位で必須の訳フィールド。現状は context/orthography/synonym の explain のみ(DAIMON_SPEC由来)。
// 読解/聴解の explain は設問単位なので item検査の対象外。用法/文法系は解説データ未整備。
const translateFieldsOf = (daimon: string): string[] =>
  DAIMON_SPEC.find((d) => d.daimon === daimon)?.translate ?? [];

export function checkIdsUnique(files: ContentFile[]): string[] {
  const seen = new Set<string>(); const dup = new Set<string>();
  for (const f of files) for (const it of f.items) { if (seen.has(it.id)) dup.add(it.id); seen.add(it.id); }
  return [...dup];
}

export function checkProblemIds(file: ContentFile & { pool?: string }): string[] {
  const prefix = problemIdPrefix(file.level, file.daimon, file.pool);
  if (!prefix || !/^N[1-5]$/.test(file.level)) return [`${file.level}/${file.daimon}: unknown problem bank`];
  const errors: string[] = [];
  for (const item of file.items) {
    if (typeof item.id !== 'string' || !item.id.startsWith(prefix) || !/^(?!0000)\d{4}$/.test(item.id.slice(prefix.length))) {
      errors.push(`${item.id}: expected ${prefix}####`);
    }
    if (Array.isArray(item.questions)) {
      item.questions.forEach((question, index) => {
        const expected = `${item.id}-q${index + 1}`;
        if (question.id !== expected) errors.push(`${question.id}: expected ${expected}`);
      });
    }
  }
  return errors;
}
export function checkLangCompleteness(file: ContentFile, requiredLangs: string[]): string[] {
  const fields = translateFieldsOf(file.daimon);
  if (!fields.length) return [];
  const miss: string[] = [];
  for (const it of file.items) for (const lang of requiredLangs) for (const fld of fields) {
    if (!it.i18n?.[lang]?.[fld]) miss.push(`${it.id}#${lang}#${fld}`);
  }
  return miss;
}

export function checkReadingChoiceVariants(file: ContentFile): string[] {
  if (file.daimon !== 'kanji_read' && file.daimon !== 'orthography') return [];
  const problems: string[] = [];
  for (const item of file.items) {
    if (typeof item.answer !== 'string' || !Array.isArray(item.choices)) continue;
    const seen = new Map<string, string>();
    for (const option of new Set<string>([item.answer, ...item.choices.filter((choice): choice is string => typeof choice === 'string')])) {
      const key = foldKanaSpellingVariants(option.trim());
      const previous = seen.get(key);
      if (previous !== undefined) {
        problems.push(`${item.id}: 四つ仮名だけで区別する選択肢 ${previous} / ${option}`);
      } else seen.set(key, option);
    }
  }
  return problems;
}
export function checkManifest(manifest: Manifest, actual: Record<string, { text: string; count: number }>): string[] {
  const errs: string[] = [];
  for (const [path, { text, count }] of Object.entries(actual)) {
    const want = manifest.files[path];
    const got = fileEntry(text, count);
    if (!want) { errs.push(`missing:${path}`); continue; }
    if (want.sha256 !== got.sha256) errs.push(`sha:${path}`);
    if (want.count !== got.count) errs.push(`count:${path}`);
  }
  return errs;
}
export function checkOrphanLexicon(lex: LexiconFile, validIds: Set<string>): string[] {
  return Object.keys(lex.items).filter((k) => !validIds.has(k));
}

const translationScripts: Record<string, RegExp> = {
  ne: /\p{Script=Devanagari}/u, hi: /\p{Script=Devanagari}/u, my: /\p{Script=Myanmar}/u,
  bn: /\p{Script=Bengali}/u, th: /\p{Script=Thai}/u, ko: /\p{Script=Hangul}/u,
  zh: /\p{Script=Han}/u, zh2: /\p{Script=Han}/u, id: /\p{Script=Latin}/u, vi: /\p{Script=Latin}/u,
};
const foreignScripts = ['ne', 'my', 'bn', 'th', 'ko'].map(lang => translationScripts[lang]);

export function checkLexiconTranslations(lex: LexiconFile): string[] {
  const problems: string[] = [];
  for (const [id, entry] of Object.entries(lex.items)) for (const [lang, value] of Object.entries(entry)) {
    const expected = translationScripts[lang];
    if (!value.trim() || /<\/?[a-z][^<>]*>/i.test(value)) {
      problems.push(`${id}#${lang}: blank or HTML tag`);
      continue;
    }
    if (!expected) continue;
    // 元の日本語表現を示す漢字・かなと、共有の句読点・ローマ字は判定から除く。
    const letters = value.match(/\p{L}/gu)?.join('') ?? '';
    const validMarker = lang === 'my' && value.trim() === '၏'; // ミャンマー語の所有・連体の標識
    if ((!expected.test(letters) && !validMarker) || foreignScripts.some(script => script.source !== expected.source && script.test(letters))
      || (lang === 'my' && /(?:^|[\s၊။(])\u1031/.test(value))) {
      problems.push(`${id}#${lang}: unexpected script or Myanmar vowel order`);
    }
  }
  return problems;
}

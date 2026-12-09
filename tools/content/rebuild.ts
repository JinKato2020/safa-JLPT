// tools/content/rebuild.ts — content/ を正本として _manifest.json と bundled.generated.ts を再生成する恒常ツール。
// 運用: content/**.json を編集 → tools/publish-content.ps1 で検証・push・R2配信。
// (build_content.ts は旧バンクから content/ を作る一度きりの移行ツール。旧バンク削除後は本ツールを使う。)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildManifest } from './manifest.ts';
import { buildUpperRelease } from './buildUpperRelease.ts';
import { buildUpperMock } from './buildUpperMock.ts';
import { checkIdsUnique, checkLexiconTranslations, checkProblemIds, checkReadingChoiceVariants } from './validate.ts';
import type { ContentFile } from './schema.ts';
import { GRAMMAR_ENGLISH_PATH, readGrammarEnglishFile } from '../../src/data/content/grammarEnglishCatalog.ts';
import { DICTIONARY_CHANGES_PATH, readDictionaryChanges } from '../../src/data/content/dictionaryChanges.ts';
import { loadPracticeCatalog, practiceLevelForPath, readPracticeFile } from '../../src/data/content/practiceContent.ts';
import { PRACTICE_BASELINE } from '../../src/data/content/practiceBaseline.ts';

const OUT = 'content';
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) { const p = join(dir, e); if (statSync(p).isDirectory()) out.push(...walk(p)); else out.push(p); }
  return out;
}
function main() {
  const banks = walk(join(OUT, 'problems')).filter((path) => path.endsWith('.json')).map((path) => {
    const bank = JSON.parse(readFileSync(path, 'utf8')) as ContentFile & { pool?: string };
    const issues = [...checkProblemIds(bank), ...checkReadingChoiceVariants(bank)];
    if (issues.length) throw new Error(`${path}: ${issues.join(', ')}`);
    return bank;
  });
  const duplicates = checkIdsUnique(banks);
  if (duplicates.length) throw new Error(`Duplicate problem IDs: ${duplicates.join(', ')}`);
  buildUpperRelease();
  buildUpperMock();
  const files: Record<string, { text: string; count: number }> = {};
  const practice: Record<string, unknown> = {};
  for (const abs of walk(OUT)) {
    const rel = abs.slice(OUT.length + 1).split('\\').join('/');
    if (rel === '_manifest.json') continue;
    const text = readFileSync(abs, 'utf8');
    let count = 0;
    if (rel.endsWith('.json')) {
      const j = JSON.parse(text);
      if (rel === GRAMMAR_ENGLISH_PATH) readGrammarEnglishFile(j);
      if (rel === DICTIONARY_CHANGES_PATH) readDictionaryChanges(j);
      if (/^lexicon\/(?:meaning|example|exampleGrammar|kanjigloss)_/.test(rel)) {
        const issues = checkLexiconTranslations(j);
        if (issues.length) throw new Error(`${rel}: ${issues.join(', ')}`);
      }
      // 上級の試作を含む正本はここで除外し、採用済みIDだけを upper/released.json に収録する。
      if (rel.startsWith('problems/') && ['N2', 'N1'].includes(j.level)) continue;
      if (rel.startsWith('practice/')) {
        if (!practiceLevelForPath(rel)) throw new Error(`${rel}: practice/v1_N1.json ～ v1_N5.json を使用してください`);
        practice[rel] = j;
        const { vocab, grammar, kanji, forms } = readPracticeFile(rel, j);
        count = vocab.length + grammar.length + kanji.length + forms.length;
      } else if (rel === 'upper/mock-v1.json') {
        count = j.forms.reduce((sum: number, form: { files: { items: unknown[] }[] }) =>
          sum + form.files.reduce((n, file) => n + file.items.length, 0), 0);
      } else count = rel === 'upper/released.json'
        ? j.files.reduce((n: number, f: { items: unknown[] }) => n + f.items.length, 0)
        : Array.isArray(j.items) ? j.items.length : (j.items ? Object.keys(j.items).length : 0);
    }
    files[rel] = { text, count };
  }
  loadPracticeCatalog(practice, PRACTICE_BASELINE, (error) => { throw error; });
  const jsonPaths = Object.keys(files).filter((p) => p.endsWith('.json')).sort();
  const barrel = '// 自動生成(rebuild.ts / build_content.ts)。手で編集しない。content/ の全JSONを静的importする。\n'
    + jsonPaths.map((p, i) => `import f${i} from '../../../content/${p}';`).join('\n')
    + '\nexport const BUNDLED: Record<string, unknown> = {\n'
    + jsonPaths.map((p, i) => `  '${p}': f${i},`).join('\n') + '\n};\n';
  mkdirSync('src/data/content', { recursive: true });
  writeFileSync('src/data/content/bundled.generated.ts', barrel, 'utf8');
  writeFileSync(join(OUT, '_manifest.json'), JSON.stringify(buildManifest(files, process.env.CONTENT_VERSION ?? 'unset')), 'utf8');
  console.log('REBUILT manifest + barrel from', OUT, '(', jsonPaths.length, 'files )');
}
main();

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LANGS } from '../../../tools/content/schema';
import { questionForUnit } from '../daimon';

// ── 解説・翻訳の方針 番人 ─────────────────────────────────────────────────
// ユーザー確定(2026-09-02):
//   (1) 解説は不要 … 文脈規定/漢字読み/表記/言い換え/用法 の5大問は item.i18n.<lang>.explain を持たない。
//       (これらは下線語・空所の解読/選択の課題で、解説文は出さない方針)
//   (2) 漢字読み/表記の対訳は、回答後に読める本文の意味(sentence)のみ。
// 各大問md(01〜05)にも同方針を明記。仕組みの正本はこのテスト。
// ──────────────────────────────────────────────────────────────────────────

// 解説不要の大問。naiyou_tan(読解内容理解 短)は設問(question)レベルの解説を持たない。
// ※文の組み立て(order)は explain=「回答後に見せる正しい並びの文＋母語訳」で解説ではないため対象外(維持)。
const NO_EXPLAIN = new Set(['context', 'kanji_read', 'orthography', 'synonym', 'usage', 'naiyou_tan']);
const SENTENCE_ONLY = new Set(['kanji_read', 'orthography']);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.json') && e !== '_manifest.json') out.push(p);
  }
  return out;
}

type I18n = Record<string, Record<string, unknown>>;
type Q = { id: string; i18n?: I18n };
type Doc = { daimon?: string; items?: Array<{ id: string; i18n?: I18n; questions?: Q[] }> };
const files = walk(join('content', 'problems')).map((f) => [f, JSON.parse(readFileSync(f, 'utf8')) as Doc] as const);

const hasExplain = (i18n: I18n | undefined): boolean =>
  Object.values(i18n ?? {}).some((obj) => obj && typeof obj === 'object' && 'explain' in obj);

test('解説不要: 文脈規定/漢字読み/表記/言い換え/用法/内容理解(短) に explain が無い', () => {
  const bad: string[] = [];
  for (const [f, doc] of files) {
    if (!doc.daimon || !NO_EXPLAIN.has(doc.daimon)) continue;
    for (const it of doc.items ?? []) {
      if (hasExplain(it.i18n)) bad.push(`${it.id} item.explain (${f})`); // item(語彙系)
      for (const q of it.questions ?? []) if (hasExplain(q.i18n)) bad.push(`${q.id} q.explain (${f})`); // 設問(読解)
    }
  }
  assert.equal(bad.length, 0, `解説(explain)が残っている箇所が ${bad.length} 件。対象6大問は解説不要(2026-09-02確定)。例: ${bad.slice(0, 8)}`);
});

test('漢字読み・表記の対訳は回答後に表示する本文の意味に限る', () => {
  const bad: string[] = [];
  for (const [f, doc] of files) {
    if (!doc.daimon || !SENTENCE_ONLY.has(doc.daimon)) continue;
    for (const it of doc.items ?? []) {
      for (const [lang, fields] of Object.entries(it.i18n ?? {})) {
        if (lang === 'ja') continue;
        if (Object.keys(fields).some((key) => key !== 'sentence')
          || typeof fields.sentence !== 'string' || !fields.sentence.trim()) bad.push(`${it.id}#${lang} (${f})`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('翻訳した漢字読み・表記は本文の意味を出題データへ渡す', () => {
  const languages = LANGS.filter((lang) => lang !== 'ja');
  for (const [unit, id] of [
    ['n3-v-1704#kanji_read', 'N3-V-K-0097'],
    ['n3-v-1971#orthography', 'N3-V-H-1877'],
  ]) {
    const question = questionForUnit(unit, () => 0, false, id);
    assert.ok(question?.promptTransTr, id);
    for (const lang of languages) assert.ok(question.promptTransTr[lang]?.trim(), `${id} ${lang}`);
  }
});

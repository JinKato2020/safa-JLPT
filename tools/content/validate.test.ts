// app/tools/content/validate.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkIdsUnique, checkLangCompleteness, checkLexiconTranslations, checkManifest, checkOrphanLexicon, checkProblemIds, checkReadingChoiceVariants } from './validate.ts';
import type { ContentFile, LexiconFile, Manifest } from './schema.ts';

const f = (daimon: string, level: string, items: any[]): ContentFile => ({ schema: 1, daimon, level, languages: ['ja', 'ne'], items });

test('checkIdsUnique: 重複を検出', () => {
  const a = f('context', 'N4', [{ id: 'x', i18n: {} }]);
  const b = f('context', 'N5', [{ id: 'x', i18n: {} }]);
  assert.deepEqual(checkIdsUnique([a, b]), ['x']);
  assert.deepEqual(checkIdsUnique([a]), []);
});

test('checkProblemIds: 級・大問・4桁連番と親ID付き小問を検証する', () => {
  assert.deepEqual(checkProblemIds(f('naiyou_tan', 'N1', [
    { id: 'N1-D-S-0001', questions: [{ id: 'N1-D-S-0001-q1' }] },
  ])), []);
  assert.deepEqual(checkProblemIds({ ...f('kanji_read', 'N4', [{ id: 'N4-V-KM-0001' }]), pool: 'mock' }), []);
  assert.equal(checkProblemIds(f('naiyou_tan', 'N1', [
    { id: 'N1-8a' }, { id: 'N1-D-M-0002' }, { id: 'N1-D-S-0000' },
    { id: 'N1-D-S-0002', questions: [{ id: 'N1-D-S-0003-q1' }] },
  ])).length, 4);
});
test('checkLangCompleteness: 解説/訳の必須は全大問で廃止(translate:[])ゆえ空', () => {
  // 2026-09-02: context/orthography/synonym の explain 必須を撤廃。translate が空なので欠落検出は起きない。
  // 解説・翻訳の不要方針は src/data/content/explainTransPolicy.test.ts が正本。
  const file = { ...f('context', 'N4', [{ id: 'x', i18n: { ja: { explain: 'a' } } }]), languages: ['ja', 'ne'] } as ContentFile;
  assert.deepEqual(checkLangCompleteness(file, ['ja', 'ne']), []);
});
test('漢字読みと表記で、四つ仮名だけが違う選択肢を検出する', () => {
  const readings = f('kanji_read', 'N3', [
    { id: 'kizuku', answer: 'きづく', choices: ['きずく', 'きつく', 'ぎづく'] },
    { id: 'chichi', answer: 'ちち', choices: ['ぢぢ', 'じじ', 'おじ'] },
    { id: 'hanaji', answer: 'はなぢ', choices: ['はなち', 'はなし', 'はなぢ'] },
  ]);
  const spellings = f('orthography', 'N5', [{ id: 'pants', answer: 'ズボン', choices: ['ヅボン', 'ズポン', 'ズボム'] }]);
  assert.deepEqual(checkReadingChoiceVariants(readings).map(issue => issue.split(':')[0]), ['kizuku', 'chichi']);
  assert.equal(checkReadingChoiceVariants(spellings).length, 1);
});
test('checkLangCompleteness: translate空の大問はスキップ', () => {
  const file = f('kanji_read', 'N5', [{ id: 'k', i18n: {} }]);
  assert.deepEqual(checkLangCompleteness(file, ['ja', 'ne']), []);
});
test('checkManifest: sha256不一致を検出', () => {
  const m: Manifest = { schema: 1, contentVersion: 't', languages: [], daimonLabels: {}, files: { 'a.json': { sha256: 'bad', bytes: 3, count: 1 } } };
  const errs = checkManifest(m, { 'a.json': { text: 'abc', count: 1 } });
  assert.equal(errs.length, 1);
});
test('checkOrphanLexicon: 対応idなしを検出', () => {
  const lex: LexiconFile = { schema: 1, kind: 'meaning', level: 'N4', languages: ['ne'], items: { 'n4-v-1': { ne: 'x' }, 'n4-v-999': { ne: 'y' } } };
  assert.deepEqual(checkOrphanLexicon(lex, new Set(['n4-v-1'])), ['n4-v-999']);
});

test('辞書訳は空欄、HTML、別の文字体系を検出し、和文引用とベンガル語の句点を受け入れる', () => {
  const lex: LexiconFile = { schema: 1, kind: 'example', level: 'N2', languages: ['my', 'hi', 'bn', 'ko'], items: {
    a: { my: '細かい လုပ်သည်။', bn: 'শেষ হয়েছে।', ko: '「次第」の 표현' },
    b: { my: 'နူးညံ့ละเอียด', hi: 'day before yesterday' },
    c: { bn: '', ko: '<strong>수정</strong>' },
    d: { my: 'ေဒသဝေးရွာ' },
  } };
  assert.deepEqual(checkLexiconTranslations(lex).map(value => value.split(':')[0]), ['b#my', 'b#hi', 'c#bn', 'c#ko', 'd#my']);
});

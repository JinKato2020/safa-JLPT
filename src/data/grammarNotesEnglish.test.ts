// 【番人】文法の英語は、辞書・文法教材・意味の問題で同じ見直し（content/lexicon/grammarEnglish.json）を使う。
//   ・文法教材（web/grammar-notes/en）の例文の英訳は、辞書に出る英訳と同じ
//   ・N1・N2 の教材の要約（＝見出しの意味）は、辞書の見出しと同じ
//   ・文法の意味の問題（N5〜N3）の答えは、辞書の見出しと同じ
// 見直しを更新したら `python tools/import_grammar_notes.py` で教材を作り直す。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DICTIONARY_GRAMMAR, dictionaryGrammarExamples } from './dictView';
import { grammarDictionaryEnglishMeaning } from './grammarExampleEnglish';
import { grammarPracticeMeaning } from '../ladder/wordTabProblems';

type Note = { summary: string; examples: { ja: string; tr?: string }[] };
const noteFor = (id: string): Note | undefined => {
  const path = new URL(`../../web/grammar-notes/en/${id}.json`, import.meta.url);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Note : undefined;
};

test('文法教材の英語の例文と要約は、辞書の英語と同じ', () => {
  const problems: string[] = [];
  let checked = 0;
  for (const item of DICTIONARY_GRAMMAR) {
    const note = noteFor(item.id);
    if (!note) continue;
    const english = new Map(dictionaryGrammarExamples(item, 'en').map((example) => [example.ja, example.en]));
    for (const example of note.examples) {
      const expected = english.get(example.ja);
      if (expected === undefined) continue;
      checked++;
      if (example.tr !== expected) problems.push(`${item.id}: ${example.ja}`);
    }
    if (/^n[12]-/.test(item.id) && note.summary !== grammarDictionaryEnglishMeaning(item)) problems.push(`${item.id}: 要約`);
  }
  assert.ok(checked > 2000, `照合できた例文が少なすぎます（${checked}）`);
  assert.deepEqual(problems.slice(0, 10), [], `${problems.length}件が辞書の英語と違います。教材を作り直してください`);
});

test('文法の意味の問題（N5〜N3）の答えは、辞書の見出しと同じ', () => {
  const lower = DICTIONARY_GRAMMAR.filter((item) => /^n[345]-g-/.test(item.id));
  const different = lower.filter((item) => {
    const clue = grammarPracticeMeaning(item.id);
    return clue !== undefined && clue !== grammarDictionaryEnglishMeaning(item);
  }).map((item) => item.id);
  assert.deepEqual(different, []);
});

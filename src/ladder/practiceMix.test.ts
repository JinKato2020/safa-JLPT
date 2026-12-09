import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newItemState } from '../engine/engine';
import { meaningIn } from '../data';
import { buildPracticeMix, practiceCandidates, practiceFormat, practicePriority } from './practiceMix';
import { grammarMeaningProblem, vocabMeaningProblem, vocabWritingProblem } from './wordTabProblems';

const NOW = 1_800_000_000_000;
function random() {
  let seed = 371;
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

test('each JLPT level has eleven formats, with the same kanji practiced from three angles', () => {
  for (const level of ['N5', 'N4', 'N3'] as const) {
    assert.equal(buildPracticeMix(level, 'en', {}, NOW, {}, random()).length, 7);
    const mix = practiceCandidates(level, 'en', {}, NOW, {}, random());
    assert.equal(mix.length, 11);
    const choices = mix.filter(q => q.kind === 'practiceChoice');
    assert.deepEqual(choices.map(q => q.instruction), [
      'krecog.prompt_mean', 'krecog.prompt_read', choices[2].audio?.audioWord ? 'listening2.prompt_kanji_word' : 'listening2.prompt_kanji',
      'listening2.prompt_vocab', 'kform.prompt',
    ]);
    assert.equal(choices[0].ref.id, choices[1].ref.id);
    assert.equal(choices[1].ref.id, choices[2].ref.id);
    for (const q of choices) {
      assert.equal(new Set(q.choices).size, 4);
      assert.ok(q.choices[q.answerIndex]);
    }
    assert.equal(new Set(mix.map(q => q.itemId)).size, mix.length);
  }
});

test('custom practice fills seven distinct questions using only selected formats', () => {
  const pool = practiceCandidates('N3', 'en', {}, NOW, {}, random());
  for (const format of pool.map(practiceFormat)) {
    const mix = buildPracticeMix('N3', 'en', {}, NOW, {}, random(), [format]);
    assert.equal(mix.length, 7, format);
    assert.equal(new Set(mix.map(p => p.itemId)).size, 7, format);
    assert.ok(mix.every(p => practiceFormat(p) === format), format);
  }
  assert.deepEqual(buildPracticeMix('N3', 'en', {}, NOW, {}, random(), []), []);
});

test('a due facet on another kanji takes priority over the paired kanji', () => {
  const initial = buildPracticeMix('N5', 'en', {}, NOW, {}, random());
  const baseline = initial.find(q => q.kind === 'practiceChoice' && q.instruction === 'krecog.prompt_read');
  const char = baseline?.kind === 'practiceChoice' && baseline.prompt === '水' ? '山' : '水';
  const due = { ...newItemState(NOW - 1000), dueAt: NOW - 1 };
  const scheduled = buildPracticeMix('N5', 'en', { [char]: { read: due } }, NOW, {}, random());
  assert.ok(scheduled.some(q => q.itemId === char + '#krecog_read'));
  assert.ok(practicePriority({}, '水#krecog_read', NOW, due) < practicePriority({}, '水#krecog_read', NOW));
  assert.ok(practicePriority({ 水: { read: { ...due, dueAt: NOW + 1000 } } }, '水#krecog_read', NOW) > 1);
});

test('practice uses the selected language for meaning questions and keeps Japanese spelling answers', () => {
  for (const lang of ['en', 'ne', 'bn', 'id', 'ko', 'my', 'th', 'vi', 'zh', 'zh2', 'hi']) {
    const vocab = vocabMeaningProblem('n5-v-2', 1, 3, lang);
    const grammar = grammarMeaningProblem('n5-g-1', 1, 3, lang);
    const writing = vocabWritingProblem('n5-v-2', 1, 3, lang);
    assert.ok(vocab && grammar && writing, lang);
    for (const problem of [vocab, grammar, writing]) {
      assert.equal(new Set(problem.choices).size, 4, lang);
    }
    assert.equal(vocab.choices[vocab.answerIndex], meaningIn('n5-v-2', lang) ?? 'to meet, to see', lang);
    if (lang !== 'en') {
      assert.equal(grammar.choices[grammar.answerIndex], meaningIn('n5-g-1', lang), lang);
      assert.equal(writing.prompt, meaningIn('n5-v-2', lang), lang);
    }
    assert.equal(writing.choices[writing.answerIndex], '会う', lang);
  }
  const chinese = vocabWritingProblem('n5-v-54', 1, 3, 'zh');
  assert.ok(chinese);
  assert.ok(!chinese.prompt.includes(chinese.choices[chinese.answerIndex]));
});

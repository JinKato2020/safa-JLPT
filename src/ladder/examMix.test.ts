import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VOCAB, GRAMMAR, KANJI, listeningItemsForSub, readingItemsForSub } from '../data';
import { BUNPOU_DAIMON, MOJI_DAIMON, daimonUnitIds } from '../data/daimon';
import { SIGNAL_WEIGHT, newItemState, type Level } from '../engine/engine';
import { buildExamMix, buildWeaknessMix, examMixFormats } from './examMix';

const NOW = 1_800_000_000_000;
const empty = { items: {}, mastery: {} };

function rng() {
  let seed = 731;
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

function examIds(level: Level) {
  return new Set( [...MOJI_DAIMON, ...BUNPOU_DAIMON.filter(d => d !== 'passage_grammar')]
    .flatMap(d => daimonUnitIds(level, d, 'learn')));
}

test('exam mix uses only short vocabulary and grammar formats in the selected level', () => {
  for (const level of ['N5', 'N4', 'N3', 'N2', 'N1'] as const) {
    const mix = buildExamMix(level, empty, NOW, rng());
    assert.equal(mix.length, 7);
    const allowed = new Set(examMixFormats(level).flatMap(format => daimonUnitIds(level, format, 'learn')));
    assert.ok(mix.every(p => allowed.has(p.itemId) && p.question.choices[p.question.answerIndex]));
    assert.equal(new Set(mix.map(p => p.format)).size, Math.min(7, examMixFormats(level).length));
  }
});

test('custom exam yields seven distinct questions from a selected format and no questions for an empty selection', () => {
  const mix = buildExamMix('N2', empty, NOW, rng(), ['word_formation']);
  assert.equal(mix.length, 7);
  assert.equal(new Set(mix.map(p => p.itemId)).size, 7);
  assert.ok(mix.every(p => p.format === 'word_formation'));
  assert.deepEqual(buildExamMix('N2', empty, NOW, rng(), []), []);
});

test('weakness mix balances both tabs and confines history to the selected exam level', () => {
  const due = { ...newItemState(NOW - 1000), dueAt: NOW - 1 };
  const oldGrammar = daimonUnitIds('N5', 'grammar_form', 'learn')[0];
  const currentGrammar = daimonUnitIds('N3', 'grammar_form', 'learn')[0];
  const progress = {
    mastery: { 'n5-v-1': { mean: due } },
    items: { [oldGrammar]: due, [currentGrammar]: due },
  };
  const mix = buildWeaknessMix('N3', 'en', progress, NOW, rng());
  assert.equal(mix.length, 7);
  const allowedExam = new Set([...examIds('N3'),
    ...[...readingItemsForSub('N3', 'naiyou_tan'), ...listeningItemsForSub('N3', 'sokuji')].flatMap(item => item.questions.map(q => q.id))]);
  const allowedPractice = new Set([...VOCAB, ...GRAMMAR, ...KANJI].filter(item => item.level === 'N3').map(item => item.id));
  const exam = mix.filter(p => p.kind === 'examChoice');
  assert.equal(exam.length, 4);
  assert.ok(exam.some(p => p.format === 'naiyou_tan' && p.question.prompt));
  assert.ok(exam.some(p => p.format === 'sokuji' && p.clip?.level === 'N3' && p.clip.questions[0].answerIndex === p.question.answerIndex));
  assert.ok(mix.some(p => p.itemId === currentGrammar));
  for (const p of mix) {
    if (p.kind === 'examChoice') assert.ok(allowedExam.has(p.itemId), p.itemId);
    else assert.ok(allowedPractice.has(p.kind === 'practiceChoice' ? p.ref.id : p.itemId.split('#')[0]), p.itemId);
  }
});

test('weakness follows the chosen tab ratio, excludes automatic review and other levels', () => {
  const exam = daimonUnitIds('N5', 'grammar_form', 'learn')[0];
  const vocab = VOCAB.find(v => v.level === 'N5')!.id;
  for (const n of [0, 2, 5, 8, 10]) {
    const history = { items: {
      [exam]: { ...newItemState(NOW), evidence: (n + 4) * SIGNAL_WEIGHT.practice, weaknessAnswers: 4 },
      [vocab + '#vrecog_read']: { ...newItemState(NOW), evidence: (10 - n) * SIGNAL_WEIGHT.practice },
      [daimonUnitIds('N3', 'order', 'learn')[0]]: { ...newItemState(NOW), evidence: 300 },
    }, mastery: {} };
    const mix = buildWeaknessMix('N5', 'en', history, NOW, rng());
    assert.equal(mix.length, 7);
    assert.equal(new Set(mix.map(p => p.itemId)).size, 7);
    assert.equal(mix.filter(p => p.kind === 'examChoice').length, Math.max(2, Math.round(n * 7 / 10)));
  }
});

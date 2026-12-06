import assert from 'node:assert/strict';
import { test } from 'node:test';
import releaseIds from '../../../tools/content/upperReleasedIds.json';
import release from '../../../content/upper/released.json';
import { JLPT_LEVELS, isUpperLevel } from '../../engine/engine';
import { DAIMON_BLUEPRINT, DOKKAI_BLUEPRINT, CHOUKAI_BLUEPRINT } from '../examBlueprint';
import { LISTENING_SUBTYPES, READING_SUBTYPES, listeningItemsForSub, passageGrammarSetsFor, readingItemsForSub, UPPER_CHOICE_BANK } from '..';
import { daimonUnitIds, daimonsWithUnits, questionForUnit } from '../daimon';
import { dictionaryItemById } from '../dictView';
import { listeningUtterances } from '../../listening/utterances';
import { presentListeningClip } from '../../listening/presentation';
import { gradeSet, presentPassageSet, readingToSet } from '../../quiz/passageSet';
import { buildExamMix } from '../../ladder/examMix';
import { INITIAL_STATE } from '../../store/state';
import { expectedScoreFor } from '../../store/selectors';
import { rehydrateBanks } from './rehydrate';

test('公開教材は採用した問題IDだけで、大問と級の区分を保持する', () => {
  const ids = release.files.flatMap((f) => f.items.map((q) => q.id));
  assert.deepEqual(ids.sort(), Object.values(releaseIds).flat().sort());
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['N2-13g', 'N2-14h', 'N2-L3i', 'N1-L4g', 'N1-L4h', 'N1-L5i', 'N2-L1g']) assert.ok(!ids.includes(id));
  const raw = { level: 'N1', daimon: 'naiyou_tan', items: [{ id: 'N1-unreviewed' }] };
  assert.deepEqual(rehydrateBanks({ 'problems/dokkai/naiyou_tan_N1.json': raw }).READING, []);
});

test('追加の文章の文法と語形成を級別に出題できる', () => {
  const added = new Set<string>(releaseIds.passageGrammarAndWordFormation);
  for (const level of ['N1', 'N2'] as const) {
    const sets = passageGrammarSetsFor(level).filter((set) => added.has(set.id));
    assert.equal(sets.length, 20);
    for (const set of sets) {
      assert.equal(set.questions.length, 5, set.id);
      for (const [index, question] of set.questions.entries()) {
        assert.equal(question.blankNo, index + 1, question.id);
        assert.ok(set.passages[0].body.includes('【' + question.blankNo + '】'), question.id);
        assert.equal(new Set(question.choices).size, 4, question.id);
        if (question.metricExcluded) {
          assert.equal(question.pointId, undefined, question.id);
        } else {
          assert.equal(dictionaryItemById(question.pointId ?? '')?.type, 'grammar', question.id);
        }
      }
      const answers = new Map(set.questions.map((q) => [q.id, q.choices[q.answerIndex]]));
      const presented = presentPassageSet(set);
      assert.deepEqual(presented.questions.map((q) => q.id), set.questions.map((q) => q.id));
      for (const question of presented.questions) {
        assert.equal(question.choices[question.answerIndex], answers.get(question.id), question.id);
      }
      const correctChoices = presented.questions.map((q) => q.answerIndex);
      assert.equal(gradeSet([...correctChoices.slice(0, -1), null], presented.questions).allAnswered, false);
      assert.equal(gradeSet(correctChoices, presented.questions).correctCount, 5);
    }
  }
  const formation = UPPER_CHOICE_BANK.filter((item) => item.daimon === 'word_formation' && added.has(item.id));
  assert.equal(formation.length, 100);
  for (const item of formation) {
    assert.equal(item.level, 'N2', item.id);
    const q = questionForUnit(item.id, () => 0.5);
    assert.ok(q, item.id);
    assert.equal(q.choices[q.answerIndex], item.answer, item.id);
    assert.equal(dictionaryItemById(q.saveRef?.id ?? '')?.type, 'vocab', item.id);
  }
});

test('N1・N2の文字・語彙と文法は全対象大問で100問以上を収録する', () => {
  for (const level of ['N1', 'N2'] as const) {
    for (const daimon of Object.keys(DAIMON_BLUEPRINT[level])) {
      const count = daimon === 'passage_grammar'
        ? passageGrammarSetsFor(level).reduce((total, set) => total + set.questions.length, 0)
        : daimonUnitIds(level, daimon as keyof typeof DAIMON_BLUEPRINT.N2, 'learn').length;
      assert.ok(count >= 100, `${level} ${daimon} は ${count} 問`);
    }
  }
});

test('N1/N2の設定から全37形式に到達し、語彙・文法の出題を正本辞書に結びつける', () => {
  for (const level of JLPT_LEVELS.filter(isUpperLevel)) {
    const groups = [...daimonsWithUnits(level, 'moji_goi'), ...daimonsWithUnits(level, 'bunpou')];
    assert.deepEqual(groups.map((g) => g.daimon).sort(), Object.keys(DAIMON_BLUEPRINT[level]).sort());
    const releasedReading = READING_SUBTYPES.filter((sub) => readingItemsForSub(level, sub.key).length);
    const releasedListening = LISTENING_SUBTYPES.filter((sub) => listeningItemsForSub(level, sub.key).length);
    assert.deepEqual(releasedReading.map((s) => s.key).sort(), Object.keys(DOKKAI_BLUEPRINT[level]).sort());
    assert.deepEqual(releasedListening.map((s) => s.key).sort(), Object.keys(CHOUKAI_BLUEPRINT[level]).sort());
    for (const { daimon } of groups.filter((g) => g.daimon !== 'passage_grammar')) {
      assert.equal(daimonUnitIds(level, daimon, 'exam').length, 0);
      for (const id of daimonUnitIds(level, daimon, 'learn')) {
        const q = questionForUnit(id, () => 0.5);
        assert.ok(q?.saveRef, id);
        assert.ok(dictionaryItemById(q.saveRef.id), id);
        assert.equal(new Set(q.choices).size, 4, id);
        const bank = UPPER_CHOICE_BANK.find((item) => item.id === id);
        assert.equal(q.choices[q.answerIndex], bank?.answer, id);
      }
    }
    const state = { ...INITIAL_STATE, settings: { ...INITIAL_STATE.settings, level } };
    assert.ok(buildExamMix(level, state, 0).length > 0);
    assert.ok(Number.isFinite(expectedScoreFor(state, 0).score));
  }
});

test('上級の四択は保存時の順番によらずシャッフルし、正答を追従させる', () => {
  const samples = [
    [0.75, 0.75, 0.75],
    [0.75, 0.75, 0],
    [0.75, 0, 0],
    [0, 0, 0],
  ];

  for (const bank of UPPER_CHOICE_BANK) {
    const expected = [...new Set([bank.answer, ...bank.choices])].sort();
    for (const useMock of [false, true]) {
      for (const [position, values] of samples.entries()) {
        const draws = values.values();
        const question = questionForUnit(bank.id, () => {
          const draw = draws.next();
          assert.ok(!draw.done, bank.id);
          return draw.value;
        }, useMock);
        assert.ok(question, bank.id);
        assert.equal(question.answerIndex, position, bank.id);
        assert.equal(question.choices[position], bank.answer, bank.id);
        assert.deepEqual([...question.choices].sort(), expected, bank.id);
      }
    }
  }
});

test('上級の読解は本文と図表を保持し、設問順のまま一括採点する', () => {
  const source = readingItemsForSub('N1', 'joho').find((item) => item.body.includes('|'));
  assert.ok(source);
  const set = presentPassageSet(readingToSet(source));
  assert.ok(set.figure?.blocks?.some((b) => b.type === 'table'));
  assert.equal(set.id, source.id);
  assert.equal(set.passages[0].body, source.body);
  assert.ok(set.questions.length > 1);
  assert.deepEqual(set.questions.map((q) => q.id), source.questions.map((q) => q.id));
  const answers = set.questions.map((q) => q.answerIndex);
  assert.equal(gradeSet([null, ...answers.slice(1)], set.questions).allAnswered, false);
  assert.equal(gradeSet(answers, set.questions).correctCount, source.questions.length);
});

test('N1・N2の新しい情報検索を各20回分読み込み、図表付きの二問を採点できる', () => {
  const ids = new Set(releaseIds.infoSearchSets);
  for (const level of ['N1', 'N2'] as const) {
    const materials = readingItemsForSub(level, 'joho').filter((item) => ids.has(item.id));
    assert.equal(materials.length, 20, level);
    const sets = materials.map((item) => presentPassageSet(readingToSet(item)));
    if (level === 'N2') {
      assert.equal(sets.filter((set) => set.figure?.blocks?.some((block) => block.type === 'flow')).length, 4);
    }
    for (const set of sets) {
      assert.ok(set.figure?.blocks?.length, set.id);
      assert.equal(set.questions.length, DOKKAI_BLUEPRINT[level].joho, set.id);
      assert.equal(gradeSet(set.questions.map((q) => q.answerIndex), set.questions).correctCount, 2, set.id);
      assert.ok(set.questions.every((q) => q.explain && q.evidence?.length), set.id);
    }
  }
});

test('聴解の読み上げで番号と選択肢がずれない', () => {
  const source = listeningItemsForSub('N2', 'sokuji')[0];
  const clip = presentListeningClip(source, () => 0);
  const options = clip.questions[0].choices;
  assert.deepEqual(options, source.questions[0].choices);
  const lines = listeningUtterances(clip);
  assert.deepEqual(lines.slice(-options.length).map((line) => line.text), options.map((choice, i) => `${i + 1}。 ${choice}`));
  assert.notEqual(lines[0].speaker, lines.at(-1)?.speaker);
  const grouped = listeningItemsForSub('N2', 'tougou_choukai').find((clip) => clip.choiceOrder === 'shared');
  assert.ok(grouped);
  const presented = presentListeningClip(grouped, () => 0);
  assert.equal(presented.id, grouped.id);
  assert.equal(presented.script, grouped.script);
  assert.equal(presented.questions.length, 2);
  assert.deepEqual(presented.questions.map((q) => q.id), grouped.questions.map((q) => q.id));
  assert.deepEqual(presented.questions[0].choices, presented.questions[1].choices);
  assert.deepEqual(presented.questions.map((q) => q.choices[q.answerIndex]), grouped.questions.map((q) => q.choices[q.answerIndex]));
  const answers = presented.questions.map((q) => q.answerIndex);
  assert.equal(gradeSet([null, answers[1]], presented.questions).allAnswered, false);
  assert.equal(gradeSet(answers, presented.questions).correctCount, 2);
  const spoken = listeningUtterances(presented).map((line) => line.text);
  assert.deepEqual(spoken.slice(-2), grouped.questions.map((q) => q.q));
  assert.equal(spoken.length, grouped.script.split('\n').filter(Boolean).length + 2);
});

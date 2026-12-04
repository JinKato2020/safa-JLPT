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
import { presentPassageQuestions, readingToSet, studyPassageKey } from '../../quiz/passageSet';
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
      for (const item of presentPassageQuestions(set)) {
        const question = item.questions[0];
        assert.equal(question.choices[question.answerIndex], answers.get(question.id), question.id);
      }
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

test('上級の読解・文章の文法は文章と表を保持し、小問ごとに出題する', () => {
  const source = readingItemsForSub('N1', 'joho').find((item) => item.body.includes('|'));
  assert.ok(source);
  const set = readingToSet(source);
  const single = presentPassageQuestions(set);
  assert.ok(set.figure?.blocks?.some((b) => b.type === 'table'));
  assert.deepEqual(single.map(studyPassageKey), source.questions.map((q) => q.id));
  for (const item of single) {
    assert.equal(item.questions.length, 1);
    assert.equal(item.passages[0].body, source.body);
  }
  for (const set of passageGrammarSetsFor('N2')) {
    assert.equal(presentPassageQuestions(set).length, set.questions.length);
  }
});

test('聴解の読み上げで番号と選択肢がずれない', () => {
  const clip = listeningItemsForSub('N2', 'sokuji')[0];
  const options = clip.questions[0].choices;
  const lines = listeningUtterances(clip);
  assert.deepEqual(lines.slice(-options.length).map((line) => line.text), options.map((choice, i) => `${i + 1}。 ${choice}`));
  assert.notEqual(lines[0].speaker, lines.at(-1)?.speaker);
  const grouped = listeningItemsForSub('N2', 'tougou_choukai').find((clip) => clip.choiceOrder === 'shared');
  assert.ok(grouped);
  assert.deepEqual(listeningUtterances(grouped).slice(-grouped.questions.length).map((item) => item.text), grouped.questions.map((q) => q.q));
});

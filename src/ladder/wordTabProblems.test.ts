import { test } from 'node:test';
import assert from 'node:assert/strict';
import vocab from '../data/shared/vocab.json';
import { vocabMeaningProblem, vocabReadingProblem, vocabWritingProblem, kanjiMeaningProblem, grammarMeaningProblem } from './wordTabProblems.ts';
import { vocabListFor } from '../words/levelList';

function checkMc(p: any, expectAnswer: string) {
  assert.ok(p, 'problem built');
  assert.equal(p.choices.length, 4);
  assert.equal(p.choices[p.answerIndex], expectAnswer);
  assert.equal(new Set(p.choices).size, 4, 'no duplicate choices');
}

test('vocab meaning problem: audio prompt, 4 unique choices, answer present', () => {
  const v = (vocab as any[]).find((x) => x.id === 'n5-v-634'); // 万年筆
  const p = vocabMeaningProblem('n5-v-634', 3)!;
  checkMc(p, v.meaning);
  assert.equal(p.promptKind, 'audio');
  assert.equal(p.prompt, v.reading);
  assert.equal(p.facet, 'meaning');
});

test('kanji meaning problem: 方針A(2026-08-28)で全字に意味問題(山も校も辞書glossあり)', () => {
  const p = kanjiMeaningProblem('山', 3)!;
  checkMc(p, '山' && p.choices[p.answerIndex]);
  assert.equal(p.prompt, '山');
  assert.equal(p.facet, 'kanji_meaning');
  // 旧: 音のみ字(校)はnull → 方針Aで辞書glossがあれば全字に意味問題を作る。
  const k = kanjiMeaningProblem('校', 3);
  assert.ok(k && k.prompt === '校' && k.choices.length === 4);
});

test('grammar meaning problem uses the point as prompt', () => {
  const p = grammarMeaningProblem('n5-g-68', 3)!; // たり～たり
  assert.equal(p.choices.length, 4);
  assert.equal(p.prompt, 'たり～たり');
  assert.equal(p.facet, 'g_meaning');
});

test('deterministic for a given seed', () => {
  assert.deepEqual(vocabMeaningProblem('n5-v-634', 9), vocabMeaningProblem('n5-v-634', 9));
});

test('同じ表記の別語義は誤答にせず、別の読みのある語は読み問題にしない', () => {
  const variants = vocabListFor('N2').filter(({ word }) => word === '紅葉');
  assert.ok(variants.length > 1);
  for (const v of variants) {
    const p = vocabMeaningProblem(v.id, 3);
    checkMc(p, v.meaning);
    assert.ok(p?.choices.every((choice, i) => i === p.answerIndex || variants.every(({ meaning }) => choice !== meaning)));
    assert.equal(vocabReadingProblem(v.id, 3), null);
  }
  const mixed = vocabListFor('N2').find(({ word }) => word === 'ローマ字');
  assert.ok(mixed);
  checkMc(vocabReadingProblem(mixed.id, 3), 'ろーまじ');
});

test('N2・N1の表記は語句の見えてしまう注記と同義の表記を除き、同音と他の誤答を組み合わせる', () => {
  const umbrella = vocabWritingProblem('n2-v-2', 4);
  checkMc(umbrella, '差す');
  assert.equal(umbrella?.prompt, 'to hold up or open an umbrella');
  for (const seed of [1, 14, 42]) {
    const p = vocabWritingProblem('n1-v-1624', seed);
    checkMc(p, '耐える');
    assert.ok(!p?.choices.includes('堪える'));
    const thought = vocabWritingProblem('n1-v-1162', seed);
    checkMc(thought, '思考');
    assert.equal(thought?.choices.filter((choice) => ['志向', '施行'].includes(choice)).length, 1);
    assert.equal(vocabWritingProblem('n1-v-1164', seed), null); // 「嗜」は常用外
  }
});

test('表記と文法の誤答に別表記・類義語・接続違いの別解を混ぜない', () => {
  for (let seed = 1; seed <= 24; seed++) {
    for (const [id, other] of [
      ['n2-v-1405', '乗り換え'], ['n2-v-1406', '乗換'], ['n3-v-1537', '出合い'],
      ['n3-v-1538', '出会い'], ['n1-v-1632', '巧妙'], ['n3-v-1009', '身体'], ['n5-v-333', '少し'],
    ]) {
      const p = vocabWritingProblem(id, seed);
      assert.ok(p, id);
      assert.ok(!p.choices.includes(other), `${id}/${seed}`);
    }
    const grammar = grammarMeaningProblem('n2-g-133', seed);
    assert.match(grammar?.prompt ?? '', /ます形/);
    assert.ok(grammar?.choices.every(choice => !/^depending on/i.test(choice)));
  }
});

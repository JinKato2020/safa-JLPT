// 番人: 漢字認識テストの出題(段階B①)。①答えは選択肢に一意 ②意味Qは meaningClear の字だけ
//  ③読みQの誤答に「答えと同音」「その字の他の読み」を入れない(特に音読みのみの字=校)。
import test from 'node:test';
import assert from 'node:assert/strict';
import { KANJI, cardFaceReadings } from '../data';
import kanjiFacetFlags from '../data/words/kanjiFacets.json';
import { buildKanjiRecognitionQuiz, makeRecognitionQuestion, pickAnswerReading, type KRItem } from './kanjiRecognition.ts';
import { kanjiMeaningAllowed, kanjiPracticeEligible, kanjiPracticeReadings } from './kanjiPractice.ts';
import { kanjiListFor } from '../kakitori/list.ts';
import { DICTIONARY_KANJI, KANJI_QUIZ_OTHER_READINGS } from '../data/dictView.ts';

test('練習リストの学習用の読みがある字で四択が成立する', () => {
  for (const level of ['N5', 'N4', 'N3', 'N2', 'N1'] as const) {
    const pool = kanjiListFor(level).map((char) => ({
      char, meaning: '', meaningClear: false, readings: kanjiPracticeReadings(char, level),
      otherReadings: [...(KANJI_QUIZ_OTHER_READINGS[char] ?? [])],
    }));
    const quiz = buildKanjiRecognitionQuiz(pool, pool.length, rng(32), 'read');
    assert.deepEqual(new Set(quiz.map((q) => q.char)),
      new Set(pool.filter((item) => item.readings.length).map((item) => item.char)), level);
    assert.ok(quiz.every((q) => q.kind === 'read' && new Set(q.choices).size === 4), level);
  }
  assert.ok(kanjiPracticeReadings('鮮', 'N1').some((row) => row.display === 'あざ（やか）'
    && row.examples.some((example) => example.word === '鮮やか')));
});

test('上級の常用漢字から四択の意味問題を出題できる', () => {
  for (const level of ['N2', 'N1']) {
    const pool = DICTIONARY_KANJI.filter((k) => k.level === level && kanjiPracticeEligible(k.char, level)).map((k) => ({
      char: k.char, meaning: k.meaning, meaningClear: kanjiMeaningAllowed(k.char, k.meaning), readings: [],
    }));
    const questions = buildKanjiRecognitionQuiz(pool, pool.length, rng(22), 'mean');
    assert.equal(questions.length, pool.length, level);
    const answers = new Map(pool.map(({ char, meaning }) => [char, meaning]));
    for (const q of questions) {
      assert.equal(new Set(q.choices).size, 4, q.char);
      assert.equal(q.choices[q.answerIndex], answers.get(q.char), q.char);
    }
  }
});

test('上級の練習は常用音訓を使い、人名用漢字と差別的な訓を出題しない', () => {
  assert.ok(!kanjiPracticeEligible('圭', 'N1'));
  assert.deepEqual(kanjiPracticeReadings('条', 'N1').map(r => r.reading), ['じょう']);
  assert.ok(!kanjiPracticeReadings('盲', 'N1').some(r => r.reading === 'めくら'));
  assert.ok(kanjiPracticeReadings('蹴', 'N1').some(r => r.reading === 'しゅう'));
});

test('意味の一部が重複する訳は誤答にしない', () => {
  const pool = ['to reject; refusal', 'refusal, decline', 'jump', 'wait', 'stamp'].map((meaning, index) => ({
    char: String(index), meaning, meaningClear: true, readings: [],
  }));
  const question = makeRecognitionQuestion(pool[0], pool, () => 0.99, 'mean');
  assert.ok(question);
  assert.deepEqual(question.choices, ['to reject; refusal', 'jump', 'wait', 'stamp']);
  assert.equal(makeRecognitionQuestion(pool[0], pool.slice(0, -1), () => 0.99, 'mean'), null);
});

test('補正漢字の読みでは、カードに出ない読みも誤答から除く', () => {
  const item: KRItem = {
    char: '繋', meaning: '', meaningClear: false, readings: kanjiPracticeReadings('繋', 'N3'),
    otherReadings: [...KANJI_QUIZ_OTHER_READINGS['繋']],
  };
  const alternatives: KRItem[] = [
    ['掛', 'かける', 'か（ける）'], ['休', 'やすむ'], ['歌', 'うたう'], ['歩', 'あるく'],
  ].map(([char, reading, display]) => ({
    char, meaning: '', meaningClear: false, readings: [{ type: 'kun', reading, display }],
  }));
  const question = makeRecognitionQuestion(item, [item, ...alternatives], () => 0.999, 'read');
  assert.ok(question);
  assert.deepEqual(question.choices, ['つな（ぐ）', 'やすむ', 'うたう', 'あるく']);
  assert.equal(makeRecognitionQuestion(item, [item, ...alternatives.slice(0, 3)], () => 0.999, 'read'), null);
});

const FLAGS = kanjiFacetFlags as Record<string, { meaningClear?: boolean }>;
// 決定的rng(mulberry32)。テストの再現性のため Math.random を使わない。
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hiraToKata = (s: string): string => s.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
const showR = (r: { type: 'on' | 'kun'; reading: string }) => (r.type === 'on' ? hiraToKata(r.reading) : r.reading);

function poolFor(level: string): KRItem[] {
  const pool: KRItem[] = [];
  for (const k of KANJI) {
    if (k.type !== 'kanji' || k.level !== level) continue;
    const readings = cardFaceReadings(k.char, level).map((r) => ({ type: r.type, reading: r.reading }));
    pool.push({ char: k.char, meaning: k.meaning ?? '', meaningClear: FLAGS[k.char]?.meaningClear ?? false, readings });
  }
  return pool;
}
const meaningClearOf = (ch: string) => FLAGS[ch]?.meaningClear ?? false;
const readingsSet = (ch: string, level: string) => new Set(cardFaceReadings(ch, level).map((r) => showR({ type: r.type, reading: r.reading })));

test('N5プールから十分な問題が作れる', () => {
  const qs = buildKanjiRecognitionQuiz(poolFor('N5'), 10, rng(1));
  assert.equal(qs.length, 10);
});

for (const seed of [1, 7, 42, 99]) {
  test(`不変条件(seed=${seed}): 答えは選択肢に一意・重複なし・意味QはmeaningClearのみ・読みQは同音/自字読み除外`, () => {
    const level = 'N5';
    // count=プール全数 → ほぼ全字が1問になり網羅的に検査できる。
    const pool = poolFor(level);
    const qs = buildKanjiRecognitionQuiz(pool, pool.length, rng(seed));
    for (const q of qs) {
      // 選択肢は重複なし、答えは1つだけ、answerIndex は答えを指す。
      assert.equal(new Set(q.choices).size, q.choices.length, `${q.char} 選択肢に重複`);
      assert.ok(q.answerIndex >= 0 && q.answerIndex < q.choices.length, `${q.char} answerIndex 範囲外`);
      if (q.kind === 'mean') {
        assert.ok(meaningClearOf(q.char), `${q.char} は meaningClear でないのに意味Qが出た`);
      } else {
        const ans = q.choices[q.answerIndex];
        const own = readingsSet(q.char, level); // その字の全読み(表示形)
        for (let i = 0; i < q.choices.length; i++) {
          if (i === q.answerIndex) continue;
          assert.notEqual(q.choices[i], ans, `${q.char} 誤答が答えと同音`);
          assert.ok(!own.has(q.choices[i]), `${q.char} 誤答がその字の別の読み(二重正解)`);
        }
      }
    }
  });
}

test('音読みのみの字(校)の読みQ＝答えコウ・同音の誤答なし', () => {
  // 方針A(2026-08-28)以降、辞書に意味がある字は全て意味面を持つ(校も meaningClear=true)。
  // ここでは読みQの不変条件(答え=音コウ・同音誤答なし)を確認するため only='read' で読みQを強制する。
  const level = 'N5';
  const pool = poolFor(level);
  const ans = pickAnswerReading(pool.find((p) => p.char === '校')!);
  assert.ok(ans && showR(ans) === 'コウ', '校の出題読みは音コウ');
  // 校の読みQ(only='read')を探し、コウが選択肢に1つだけであることを確認。
  const qs = buildKanjiRecognitionQuiz(pool, pool.length, rng(3), 'read');
  const kq = qs.find((q) => q.char === '校');
  assert.ok(kq && kq.kind === 'read', '校は読みQを作れる');
  assert.equal(kq!.choices.filter((ch) => ch === 'コウ').length, 1, 'コウは答えの1つだけ(同音誤答なし)');
});

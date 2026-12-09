import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickItems, nearDistractors, nearKanjiDistractors, buildVocabQuiz, buildKanjiQuiz, vocabListeningPool, type LQItem, type KanjiRep } from './listeningQuiz.ts';
import { facetsForUnit } from '../review/facetMap.ts';
import { kanjiListeningPool } from './kanjiListening.ts';
import { kanjiListFor } from '../kakitori/list.ts';
import { kanjiPracticeEligible, kanjiPracticeReadings, knownKanjiReadings } from '../kanji/kanjiPractice.ts';
import { vocabListFor } from '../words/levelList.ts';
import { normalizeKanaLookup } from '../words/kana.ts';

test('学習用の読みがある字から聞き取りを出題し、音声の語の別字や同音語を誤答にしない', () => {
  for (const level of ['N5', 'N4', 'N3', 'N2', 'N1'] as const) {
    const pool = kanjiListeningPool(level);
    const chars = kanjiListFor(level);
    const eligible = level === 'N1' || level === 'N2'
      ? chars.filter((char) => kanjiPracticeEligible(char, level) && kanjiPracticeReadings(char, level).length)
      : chars;
    assert.deepEqual(pool.map((item) => item.char), eligible, level);
    const quiz = buildKanjiQuiz(pool, pool, seq([0.1, 0.7, 0.4, 0.9]));
    assert.equal(quiz.length, pool.length, level);
    for (const [i, question] of quiz.entries()) {
      const item = pool[i];
      assert.equal(question.choices[question.answerIndex], item.char);
      assert.match(question.audioReading, /^[ぁ-ゖー]+$/);
      assert.equal(new Set(question.choices).size, 4);
      assert.ok(question.choices.every((char) => char === item.char
        || (!item.word.includes(char) && !item.sameSoundChars?.has(char))));
    }
  }
});

test('計・院・景の聞き取りで、別の読み方でも同音になる字を除く', () => {
  for (const [level, char, reading, other] of [['N4', '計', 'けい', '京'], ['N4', '院', 'いん', '飲'], ['N3', '景', 'けい', '掛']]) {
    assert.ok(knownKanjiReadings(other).includes(reading), other);
    const pool = kanjiListeningPool(level);
    const target = pool.find(item => item.char === char);
    assert.ok(target?.sameSoundChars?.has(other), char);
    for (let seed = 1; seed <= 24; seed++) {
      const [question] = buildKanjiQuiz([target], pool, seq([seed / 25, 0.4, 0.8, 0.3]));
      assert.ok(question && !question.choices.includes(other), `${char}/${seed}`);
    }
  }
});

const rng0 = () => 0;
const seq = (a: number[]) => { let i = 0; return () => a[i++ % a.length]; };
const VP: LQItem[] = [
  { id: 'a', word: '会社', reading: 'かいしゃ', meaning: 'company' },
  { id: 'b', word: '会話', reading: 'かいわ', meaning: 'conversation' },
  { id: 'c', word: '社会', reading: 'しゃかい', meaning: 'society' },
  { id: 'd', word: '電車', reading: 'でんしゃ', meaning: 'train' },
  { id: 'e', word: '天気', reading: 'てんき', meaning: 'weather' },
];

test('pickItems は count 件重複なし・pool超で頭打ち', () => {
  assert.equal(pickItems(VP, 3, seq([0.1, 0.5, 0.9])).length, 3);
  assert.equal(pickItems(VP, 99, rng0).length, VP.length);
});
test('nearDistractors: 正解除外・共通漢字優先(会社→会話/社会)', () => {
  const d = nearDistractors(VP[0], VP, 2, rng0);
  assert.equal(d.length, 2);
  assert.ok(d.every((x) => x.id !== 'a'));
  assert.ok(d.some((x) => x.id === 'b' || x.id === 'c'));
});
test('buildVocabQuiz: 4択・正解含む・label=単語(音声→書かれた単語を選ぶ)', () => {
  const qs = buildVocabQuiz([VP[0]], VP, seq([0.1, 0.3, 0.6, 0.9]));
  const q = qs[0];
  assert.equal(q.choices.length, 4);
  assert.equal(new Set(q.choices).size, 4);
  assert.equal(q.choices[q.answerIndex], '会社'); // 意味ではなく単語(書字)が選択肢
  assert.equal(q.audioReading, 'かいしゃ');
});
test('buildVocabQuiz: 同音語(橋/箸)は誤答に入らない=単語4択で音声とダブらせない', () => {
  const pool: LQItem[] = [
    { id: 'h1', word: '橋', reading: 'はし', meaning: 'bridge' },
    { id: 'h2', word: '箸', reading: 'はし', meaning: 'chopsticks' }, // 橋と同音
    { id: 'h3', word: '駅', reading: 'えき', meaning: 'station' },
    { id: 'h4', word: '道', reading: 'みち', meaning: 'road' },
    { id: 'h5', word: '町', reading: 'まち', meaning: 'town' },
  ];
  const q = buildVocabQuiz([pool[0]], pool, rng0)[0];
  assert.ok(!q.choices.includes('箸'), '同音の箸を誤答に入れない');
  assert.equal(q.choices[q.answerIndex], '橋');
});

test('nearDistractors: backfillでも意味重複を選ばない(小プールで強制backfill)', () => {
  // ck(会社)と共通漢字/読みが無いためscored=0件→全てbackfillに落ちる小プール。
  // b/eが同じmeaning('dup')を持つ→backfillが両方選ぶと正解含め意味重複が起きる典型ケース。
  const pool: LQItem[] = [
    { id: 'x1', word: '桜', reading: 'さくら', meaning: 'cherry' },
    { id: 'x2', word: '海', reading: 'うみ', meaning: 'dup' },
    { id: 'x3', word: '山', reading: 'やま', meaning: 'dup' },
    { id: 'x4', word: '空', reading: 'そら', meaning: 'sky' },
  ];
  const correct: LQItem = { id: 'c0', word: '会社', reading: 'かいしゃ', meaning: 'company' };
  const d = nearDistractors(correct, pool, 3, rng0);
  const meanings = d.map((x) => x.meaning);
  assert.equal(new Set(meanings).size, meanings.length); // 誤答同士も重複なし
  assert.ok(!meanings.includes('company')); // 正解の意味と重複しない
});
test('buildVocabQuiz: 誤答が3つ揃わない場合は出題を飛ばす', () => {
  const pool: LQItem[] = [
    { id: 'c0', word: '会社', reading: 'かいしゃ', meaning: 'company' },
    { id: 'x1', word: '桜', reading: 'さくら', meaning: 'cherry' },
    { id: 'x2', word: '海', reading: 'うみ', meaning: 'dup' },
    { id: 'x3', word: '山', reading: 'やま', meaning: 'dup' },
  ];
  assert.deepEqual(buildVocabQuiz([pool[0]], pool, rng0), []);
});

test('聞き取りは片仮名の同音語と、別の辞書項目で同じ音になる表記を除く', () => {
  const correct: LQItem = { id: 'correct', word: '更生', reading: 'こうせい', meaning: 'rehabilitation' };
  const pool: LQItem[] = [
    ...VP,
    { id: 'kana', word: 'コウセイ', reading: 'コウセイ', meaning: 'Kousei' },
    { id: 'other', word: '公正', reading: 'こうしょう', meaning: 'fairness', readingsForWord: new Set(['こうしょう', 'こうせい']) },
    { id: 'alt1', word: '後世', reading: 'こうせい', meaning: 'posterity' },
    { id: 'alt2', word: '後世', reading: 'ごせ', meaning: 'afterlife' },
  ];
  const [q] = buildVocabQuiz([correct], pool, rng0);
  assert.equal(q.choices.length, 4);
  for (const word of ['コウセイ', '公正', '後世']) assert.ok(!q.choices.includes(word), word);
});

test('気付くと築くは同じ音なので、聞き取りで同じ選択肢に並ばない', () => {
  const correct: LQItem = { id: 'notice', word: '気付く', reading: 'きづく', meaning: 'to notice' };
  const build: LQItem = { id: 'build', word: '築く', reading: 'きずく', meaning: 'to build' };
  const [q] = buildVocabQuiz([correct], [build, ...VP], rng0);
  assert.equal(q.choices.length, 4);
  assert.equal(q.choices[q.answerIndex], '気付く');
  assert.ok(!q.choices.includes('築く'));
});

test('N2・N1の聞き取りは同じ辞書の音声IDで、重複しない四択を10問作る', () => {
  for (const level of ['N2', 'N1'] as const) {
    const pool = vocabListeningPool(level);
    const byId = new Map(vocabListFor(level).map((v) => [v.id, v]));
    const byWord = new Map(pool.map((v) => [v.word, v]));
    const rng = seq([0.16, 0.73, 0.41, 0.56, 0.91, 0.32]);
    const batch = buildVocabQuiz([{ ...pool[0], reading: '' }, ...pickItems(pool, pool.length, rng)], pool, rng, 10);
    assert.equal(batch.length, 10, level);
    assert.equal(new Set(batch.map((q) => normalizeKanaLookup(q.audioReading))).size, 10);
    for (const q of batch) {
      const target = byId.get(q.answerId);
      assert.ok(target);
      assert.equal(q.audioVocabId, target.id);
      assert.equal(q.choices[q.answerIndex], target.word);
      assert.equal(new Set(q.choices).size, 4);
      for (const [index, word] of q.choices.entries()) {
        const item = byWord.get(word);
        assert.ok(item);
        if (index !== q.answerIndex) assert.ok(!item.readingsForWord?.has(normalizeKanaLookup(q.audioReading)));
      }
    }
  }
});

const KP: KanjiRep[] = [
  { id: 'k1', char: '火', level: 'N5', bound: false, word: '火', reading: 'ひ' },
  { id: 'k2', char: '水', level: 'N5', bound: false, word: '水', reading: 'みず' },
  { id: 'k3', char: '木', level: 'N5', bound: false, word: '木', reading: 'き' },
  { id: 'k4', char: '日', level: 'N5', bound: false, word: '日', reading: 'ひ' }, // 火と同音(ひ)
  { id: 'k5', char: '月', level: 'N5', bound: false, word: '月', reading: 'つき' },
  { id: 'k6', char: '校', level: 'N5', bound: true, word: '', reading: 'こう' },
];

test('buildKanjiQuiz: 選択肢=漢字1字・正解含む・同音字を誤答に入れない', () => {
  const qs = buildKanjiQuiz([KP[0]], KP, rng0); // 火(ひ)
  const q = qs[0];
  assert.equal(q.choices.length, 4);
  assert.ok(q.choices.includes('火'));
  assert.equal(q.choices[q.answerIndex], '火');
  assert.ok(!q.choices.includes('日')); // 日=ひ は同音なので除外
  assert.equal(q.audioReading, 'ひ');
  assert.equal(q.audioChar, '火');
});
test('buildKanjiQuiz: 拘束字は音読みが audioReading・audioVocabId は null', () => {
  const qs = buildKanjiQuiz([KP[5]], KP, rng0); // 校(こう)
  assert.equal(qs[0].audioReading, 'こう');
  assert.equal(qs[0].audioVocabId, null);
});
test('「じょうぶ」を聞く設問から同音語「上部」の字を除く', () => {
  const pool = kanjiListeningPool('N5');
  const target = pool.find((item) => item.char === '丈')!;
  assert.equal(target.reading, 'じょうぶ');
  assert.ok(pool.some((item) => item.char === '上'));
  assert.ok(target.sameSoundChars?.has('上'));
  const candidates = nearKanjiDistractors(target, pool, pool.length, rng0);
  assert.ok(!candidates.some((item) => item.char === '上'));
});
test('音声用の読みが空の字を飛ばしても、後続から予定の問題数を出す', () => {
  const unusable = { ...KP[0], reading: '' };
  const quiz = buildKanjiQuiz([unusable, KP[1]], KP, rng0, 1);
  assert.deepEqual(quiz.map((q) => q.answerId), ['水']);
});
// 段階B②の結線: answerId=char で listen 面(char キー)へ計上される。旧 it.id(n5-k-*)だと facet が空でカバー率に反映されなかった。
test('buildKanjiQuiz: answerId=char で listen 面へ計上(段階B②)', () => {
  const qs = buildKanjiQuiz([KP[1]], KP, rng0); // 水
  assert.equal(qs[0].answerId, '水');
  assert.deepEqual(facetsForUnit(qs[0].answerId), [{ itemId: '水', facet: 'listen', weight: 1 }]);
});
// 回帰: reading が null/欠損の語(かな見出し語 等)がプールに在っても throw しない。
// これを踏むと built useMemo が例外→ルート防波堤で全画面クラッシュしていた(N4語彙で実際に発生)。
test('nearDistractors/buildVocabQuiz: reading=null をプールに含んでも throw しない', () => {
  const withNull: LQItem[] = [
    ...VP,
    { id: 'z1', word: 'ごらんになる', reading: null as unknown as string, meaning: 'to see (hon.)' },
    { id: 'z2', word: 'かまう', reading: null as unknown as string, meaning: 'to mind' },
  ];
  assert.doesNotThrow(() => nearDistractors(withNull[withNull.length - 1], withNull, 3, rng0));
  assert.doesNotThrow(() => buildVocabQuiz(withNull, withNull, rng0));
});

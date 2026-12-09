import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDrill, produceEligible, buildEligible, meaningEligible, toMorae } from './wordDrill';
import { grammarListFor, vocabListFor } from '../words/levelList';
import { KANJI_READ_BANK, ORTHOGRAPHY_BANK } from '../data';
import { grammarPracticeMeaning, stripGrammarRuby, vocabReadingProblem } from './wordTabProblems';
import { foldKanaSpellingVariants, normalizeKanaLookup } from '../words/kana';

test('toMorae: 拗音/長音は結合・促音は独立', () => {
  assert.deepEqual(toMorae('きゃく'), ['きゃ', 'く']);
  assert.deepEqual(toMorae('がっこう'), ['が', 'っ', 'こ', 'う']);
  assert.deepEqual(toMorae('こーひー'), ['こー', 'ひー']);
  assert.deepEqual(toMorae('あう'), ['あ', 'う']);
});

test('vProduce: 答えモーラが全てタイルに含まれ、タイルは約8個', () => {
  const [p] = buildDrill('vProduce', 'N5', 1, 1);
  assert.equal(p.kind, 'vProduce');
  if (p.kind !== 'vProduce') return;
  for (const m of p.answer) assert.ok(p.tiles.includes(m), `tile欠落: ${m}`);
  assert.ok(p.tiles.length >= p.answer.length + 2, 'ダミータイルが足りない');
  assert.ok(p.tiles.length >= 6, 'タイルが少なすぎ(約8個の想定)');
  assert.equal(p.answer.join(''), p.reading);
  assert.ok(p.itemId.endsWith('#produce'));
});

test('N3の語彙パズルでは「弓なりに曲がる」の反るを「そる」と読む', () => {
  const id = 'n3-v-569';
  const item = vocabListFor('N3').find(entry => entry.id === id);
  assert.equal(item?.word, '反る');
  assert.equal(item?.reading, 'そる');
  const [problem] = buildDrill('vProduce', 'N3', 1, 1, candidate => candidate === id + '#produce' ? 0 : 1);
  assert.equal(problem?.kind, 'vProduce');
  if (problem?.kind !== 'vProduce') return;
  assert.equal(problem.itemId, id + '#produce');
  assert.equal(problem.answer.join(''), 'そる');
  assert.equal(problem.example, undefined);
});

test('気付くの読み問題とパズルは正しい表記を表示し、四つ仮名だけの誤答を除く', () => {
  const id = 'n3-v-716';
  for (let seed = 1; seed <= 12; seed++) {
    const reading = vocabReadingProblem(id, seed);
    assert.equal(reading?.choices[reading.answerIndex], 'きづく');
    assert.equal(new Set(reading?.choices.map(foldKanaSpellingVariants)).size, 4);
    const [puzzle] = buildDrill('vProduce', 'N3', 1, seed, candidate => candidate === id + '#produce' ? 0 : 1);
    assert.ok(puzzle?.kind === 'vProduce');
    assert.equal(puzzle.reading, 'きづく');
    assert.ok(puzzle.tiles.includes('づ'));
    assert.ok(!puzzle.tiles.includes('ず'));
  }
  assert.equal(foldKanaSpellingVariants('はなぢ'), foldKanaSpellingVariants('はなじ'));
  assert.notEqual(foldKanaSpellingVariants('はなぢ'), foldKanaSpellingVariants('はなち'));
});

test('語彙パズルは、見出しの読みとその意味を同じ辞書項目から出す', () => {
  for (const [level, id, reading, meaning] of [
    ['N2', 'n2-v-1752', 'めした', /younger or lower in rank/],
    ['N1', 'n1-v-2429', 'もっか', /at present/],
    ['N2', 'n2-v-1566', 'むす', /to steam/],
    ['N3', 'n3-v-726', 'ぎみ', /showing signs/],
    ['N3', 'n3-v-1414', 'たった', /only/],
  ] as const) {
    const [problem] = buildDrill('vProduce', level, 1, 1, unit => unit === id + '#produce' ? 0 : 1);
    assert.equal(problem?.itemId, id + '#produce');
    assert.equal(problem.kind, 'vProduce');
    if (problem.kind !== 'vProduce') continue;
    assert.equal(problem.answer.join(''), reading);
    assert.match(problem.prompt, meaning);
  }
});

test('固定問題の漢字読みと表記も、下線部に合う語形を採点する', () => {
  const reading = KANJI_READ_BANK.find(q => q.id === 'N3-V-K-0205');
  assert.equal(reading?.answer, 'ぎみ');
  assert.ok(!reading?.choices.includes('ぎみ'));
  for (const [id, kana, spelling] of [
    ['N4-V-H-0180', 'ひろって', '拾って'],
    ['N4-V-H-0181', 'くらべて', '比べて'],
  ]) {
    const item = ORTHOGRAPHY_BANK.find(q => q.id === id);
    assert.equal(item?.underline, kana);
    assert.equal(item?.answer, spelling);
    assert.ok(item?.sentence.includes(kana));
  }
});

test('gBuild: 答えの文法語モーラがタイルに含まれ、空所〔　　〕を含む例文、#gbuild を itemId に持つ', () => {
  const batch = buildDrill('gBuild', 'N5', 5, 1);
  assert.ok(batch.length > 0);
  for (const p of batch) {
    if (p.kind !== 'gBuild') continue;
    for (const m of p.answer) assert.ok(p.tiles.includes(m), `tile欠落: ${m}`);
    assert.equal(p.answer.join(''), p.reading);
    assert.ok(p.prompt.includes('〔'), '空所が無い');
    assert.ok(p.itemId.endsWith('#gbuild'));
  }
});

test('gMeaning: 4択で answerIndex が範囲内・itemId は #gmeaning', () => {
  const [p] = buildDrill('gMeaning', 'N5', 1, 1);
  assert.equal(p.kind, 'gMeaning');
  if (p.kind !== 'gMeaning') return;
  assert.equal(p.choices.length, 4);
  assert.ok(p.answerIndex >= 0 && p.answerIndex < 4);
  assert.ok(p.itemId.endsWith('#gmeaning'));
});

test('N2・N1の全文法点が正本IDと用例付きの意味4択に結びつく', () => {
  for (const [level, count] of [['N2', 195], ['N1', 251]] as const) {
    const list = grammarListFor(level);
    const byId = new Map(list.map((g) => [g.id, g]));
    const glosses = new Set(list.map(({ id }) => grammarPracticeMeaning(id)));
    const problems = buildDrill('gMeaning', level, list.length, 24);
    assert.equal(problems.length, count, level);
    assert.equal(new Set(problems.map(({ itemId }) => itemId)).size, count);
    for (const p of problems) {
      assert.equal(p.kind, 'gMeaning');
      if (p.kind !== 'gMeaning') continue;
      const id = p.itemId.split('#')[0];
      const g = byId.get(id);
      assert.ok(g);
      assert.equal(p.example, g.exampleJa);
      assert.ok(stripGrammarRuby(p.example).includes(p.hit ?? g.point), id);
      assert.equal(new Set(p.choices).size, 4);
      assert.ok(p.choices.every((choice) => glosses.has(choice) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(choice)));
      assert.equal(p.choices[p.answerIndex], grammarPracticeMeaning(id));
    }
  }
});

test('N2・N1の文法パズルで、活用形とルビ付きの対象を1か所だけ空所にする', () => {
  for (const [level, id, answer, remaining] of [
    ['N2', 'n2-g-36', 'かいがあって', '試合'],
    ['N2', 'n2-g-7', 'ちっとも', '覚（おぼ）えられない'],
    ['N1', 'n1-g-1', 'あえて', '難（むずか）しい'],
    ['N1', 'n1-g-108', 'にひきかえ', '無口（むくち）'],
  ]) {
    const [p] = buildDrill('gBuild', level, 1, 7, (idForSrs) => idForSrs === id + '#gbuild' ? 0 : 1);
    assert.equal(p.kind, 'gBuild');
    if (p.kind !== 'gBuild') continue;
    assert.equal(p.itemId, id + '#gbuild');
    assert.equal(p.prompt.split('〔　　〕').length, 2);
    assert.ok(p.prompt.includes(remaining), id);
    assert.ok(!p.prompt.includes(answer), id);
    assert.equal(p.answer.join(''), answer);
  }
});

test('eligible: N5〜N3 は問題があり、コンテンツ外レベルは空', () => {
  for (const lv of ['N5', 'N4', 'N3']) {
    assert.ok(produceEligible(lv).length > 0, `${lv} produce空`);
    assert.ok(buildEligible(lv).length > 0, `${lv} gBuild空`);
    assert.ok(meaningEligible(lv).length > 0, `${lv} meaning空`);
  }
});

test('buildDrill: itemsState を渡すと未習(state無し)が優先される', () => {
  // 1問だけ習得済みにして、それが後ろへ回ることを確認
  const all = produceEligible('N5');
  const masteredId = `${all[0].id}#produce`;
  const withState = buildDrill('vProduce', 'N5', 50, 1, { [masteredId]: { p: 0.9 } });
  const idx = withState.findIndex((p) => p.itemId === masteredId);
  // 習得済み(p=0.9)は未習(-1)より後。50問中に含まれるなら末尾寄り。
  if (idx >= 0) assert.ok(idx > 0, '習得済みが先頭に来た');
});

test('buildDrill vMeaning: 語→意味4択・全語対象・itemId=#vrecog_mean', () => {
  const ps = buildDrill('vMeaning', 'N5', 8, 42);
  assert.ok(ps.length > 0, 'vMeaning空');
  for (const p of ps) {
    assert.equal(p.kind, 'vMeaning');
    if (p.kind !== 'vMeaning') continue;
    assert.equal(p.choices.length, 4, '4択');
    assert.ok(p.answerIndex >= 0 && p.answerIndex < 4, '正解位置が範囲内');
    assert.ok(p.choices[p.answerIndex], '正解が選択肢に存在');
    assert.ok(p.itemId.endsWith('#vrecog_mean'), 'itemIdが#vrecog_mean');
    assert.ok(p.prompt.length > 0 && p.reading.length > 0, 'prompt(語)とreadingあり');
  }
});

test('buildDrill vReading: 語→読み4択・漢字語のみ・itemId=#vrecog_read・選択肢は純かな', () => {
  const ps = buildDrill('vReading', 'N5', 8, 42);
  assert.ok(ps.length > 0, 'vReading空');
  for (const p of ps) {
    assert.equal(p.kind, 'vReading');
    if (p.kind !== 'vReading') continue;
    assert.equal(p.choices.length, 4, '4択');
    assert.ok(p.answerIndex >= 0 && p.answerIndex < 4, '正解位置が範囲内');
    assert.ok(p.itemId.endsWith('#vrecog_read'), 'itemIdが#vrecog_read');
    // prompt(表記)は答えの読みと異なる=漢字を含む語(かな語はルビ=答えで出題不可)。
    assert.notEqual(p.prompt, p.choices[p.answerIndex], 'prompt(表記)≠正解の読み');
    assert.ok(p.meaning.length > 0, '意味(採点後表示)あり');
    // 全選択肢が純かな(読みの4択)。
    for (const ch of p.choices) assert.ok(/^[ぁ-ゖー]+$/.test(ch), `読み選択肢が純かな: ${ch}`);
  }
});

test('N2・N1は意味と読みの10問を同級のリストIDから作る', () => {
  for (const level of ['N2', 'N1']) {
    const list = vocabListFor(level);
    const byId = new Map(list.map((item) => [item.id, item]));
    for (const kind of ['vMeaning', 'vReading'] as const) {
      const batch = buildDrill(kind, level, 10, 2026, () => 0);
      assert.equal(batch.length, 10);
      assert.equal(new Set(batch.map((p) => p.prompt)).size, 10);
      for (const p of batch) {
        const item = byId.get(p.itemId.split('#')[0]);
        assert.ok(item, p.itemId);
        assert.ok(p.kind === 'vMeaning' || p.kind === 'vReading');
        assert.equal(p.prompt, item.word);
        assert.equal(new Set(p.choices).size, 4);
        const answer = p.kind === 'vMeaning' ? item.meaning : item.reading.replace(/[ァ-ヶ]/g, (char) =>
          String.fromCharCode(char.charCodeAt(0) - 0x60));
        assert.equal(p.choices[p.answerIndex], answer);
      }
    }
  }
});

test('複数の読みがある紅葉とかな語を飛ばしても、残りの語から10問そろえる', () => {
  const cannotAsk = vocabListFor('N2').filter(({ word }) => word === '紅葉' || word === 'ごと');
  assert.ok(cannotAsk.length > 0);
  const blocked = new Set(cannotAsk.map(({ id }) => `${id}#vrecog_read`));
  const result = buildDrill('vReading', 'N2', 10, 4, (id) => blocked.has(id) ? 0 : 1);
  assert.equal(result.length, 10);
  assert.ok(result.every(({ itemId }) => !blocked.has(itemId)));
});

test('buildDrill vWriting(かたち): 意味→漢字表記4択・漢字語のみ・itemId=#vrecog_write・選択肢は漢字語', () => {
  const ps = buildDrill('vWriting', 'N5', 8, 42);
  assert.ok(ps.length > 0, 'vWriting空');
  for (const p of ps) {
    assert.equal(p.kind, 'vWriting');
    if (p.kind !== 'vWriting') continue;
    assert.equal(p.choices.length, 4, '4択');
    assert.ok(p.answerIndex >= 0 && p.answerIndex < 4, '正解位置が範囲内');
    assert.ok(p.itemId.endsWith('#vrecog_write'), 'itemIdが#vrecog_write');
    assert.ok(p.prompt.length > 0 && p.reading.length > 0, 'prompt(意味)とreading(採点後表示)あり');
    // 全選択肢が漢字を含む語(表記の4択)。正解も漢字語。
    for (const ch of p.choices) assert.ok(/[一-龥々〆ヶ]/.test(ch), `表記選択肢が漢字語: ${ch}`);
  }
});

test('N2・N1の表記は同級の辞書IDから10問作り、かな語が優先されても補充する', () => {
  for (const level of ['N2', 'N1']) {
    const byId = new Map(vocabListFor(level).map((item) => [item.id, item]));
    const batch = buildDrill('vWriting', level, 10, 19, (id) => {
      const word = byId.get(id.split('#')[0])?.word ?? '';
      return /\p{Unified_Ideograph}/u.test(word) ? 1 : 0;
    });
    assert.equal(batch.length, 10, level);
    for (const p of batch) {
      assert.equal(p.kind, 'vWriting');
      if (p.kind !== 'vWriting') continue;
      assert.ok(p.itemId.endsWith('#vrecog_write'));
      const target = byId.get(p.itemId.split('#')[0]);
      assert.ok(target);
      assert.equal(new Set(p.choices).size, 4);
      assert.equal(p.choices[p.answerIndex], target.word);
      assert.ok(!p.prompt.includes(target.word));
    }
  }
});

test('語彙パズルの空欄は、語形とルビが答えに一致する場合だけ表示する', () => {
  for (const [level, id, word, reading, showExample] of [
    ['N2', 'n2-v-2', '差す', 'さす', false],
    ['N3', 'n3-v-569', '反る', 'そる', false],
    ['N5', 'n5-v-616', '毎月', 'まいげつ', false],
    ['N1', 'n1-v-1', '現像', 'げんぞう', true],
    ['N2', 'n2-v-1888', 'ローマ字', 'ローマじ', true],
    ['N4', 'n4-v-485', '～おわる', 'おわり', true],
  ]) {
    const [p] = buildDrill('vProduce', level, 1, 42, (unit) => unit === id + '#produce' ? 0 : 1);
    assert.equal(p.kind, 'vProduce');
    if (p.kind !== 'vProduce') continue;
    assert.equal(p.itemId, id + '#produce');
    assert.equal(p.reading, reading);
    assert.equal(p.answer.join(''), reading);
    if (showExample) assert.match(p.example ?? '', /〔　　〕/, id);
    else assert.equal(p.example, undefined, id);
    assert.ok(!p.example?.includes(word));
    assert.ok(!normalizeKanaLookup(p.example ?? '').includes(normalizeKanaLookup(reading)));
    assert.ok(!p.prompt.includes(word));
    const tiles = p.tiles.slice();
    for (const mora of p.answer) {
      const index = tiles.indexOf(mora);
      assert.ok(index >= 0, `${id}: ${mora}`);
      tiles.splice(index, 1);
    }
    assert.ok(tiles.length >= 2);
  }
});

test('練習レビューで指摘された文法の別解をタイルで組めない', () => {
  const cases = {
    N1: { 'n1-g-25': ['や'], 'n1-g-242': ['ようが'], 'n1-g-220': ['もなれば'] },
    N2: { 'n2-g-190': ['ようは'], 'n2-g-58': ['ままに'], 'n2-g-171': ['といって'] },
  };
  for (const [level, casesById] of Object.entries(cases)) {
    const review = new Map(Object.entries(casesById));
    for (let seed = 1; seed <= 24; seed++) {
      const questions = buildDrill('gBuild', level, review.size, seed, unit => review.has(unit.split('#')[0]) ? 0 : 1);
      for (const problem of questions) {
        assert.equal(problem.kind, 'gBuild');
        if (problem.kind !== 'gBuild') continue;
        const alternatives = review.get(problem.itemId.split('#')[0]);
        assert.ok(alternatives, problem.itemId);
        for (const variant of alternatives) {
          const available = [...problem.tiles];
          const assembled = toMorae(variant).every(tile => {
            const index = available.indexOf(tile);
            if (index < 0) return false;
            available.splice(index, 1);
            return true;
          });
          assert.ok(!assembled || toMorae(variant).length !== problem.answer.length, `${problem.itemId}/${seed}/${variant}`);
        }
      }
    }
  }
});

test('N2・N1のパズルは不適格な語が先に来ても10問を正本から出題する', () => {
  for (const level of ['N2', 'N1']) {
    const ids = new Set(produceEligible(level).map(({ id }) => id + '#produce'));
    const batch = buildDrill('vProduce', level, 10, 18, (id) => ids.has(id) ? 1 : 0);
    assert.equal(batch.length, 10, level);
    assert.ok(batch.every((q) => q.kind === 'vProduce' && ids.has(q.itemId)));
  }
});

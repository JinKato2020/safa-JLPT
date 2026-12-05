// エンジンHTMLに必要なAPI/要素が含まれるかの単体テスト。実行: node --import tsx --test src/kakitori/engineHtml.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { buildEngineHtml } from './engineHtml.ts';

test('必要なJS APIとグリッド種別を含む', () => {
  const h = buildEngineHtml();
  for (const api of ['KW.load', 'setStep', 'setGrid', 'setColors', 'setSpeed', 'animate', 'showAnswer', 'setFree', 'setFreeStep']) {
    assert.ok(h.includes(api), 'missing ' + api);
  }
  for (const g of ['ta', 'kome', 'none']) assert.ok(h.includes(g));
  assert.ok(h.includes('HanziWriter')); // 同梱ライブラリ
  assert.ok(h.includes('charDataLoader')); // 注入方式
});

test('採点となぞりは別のイベントを返し、切替前のイベントを識別できる', () => {
  const html = buildEngineHtml();
  const script = html.slice(html.lastIndexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));
  const messages: unknown[] = [];
  const quizzes: { onComplete: (event: { totalMistakes: number }) => void }[] = [];
  type Engine = {
    load(char: string, data: object): void;
    setStep(step: number, attempt: number): void;
    setFreeStep(step: number, attempt: number): void;
    clear(): void;
  };
  const window = Object.assign({ KW: undefined as Engine | undefined }, {
    innerWidth: 240, innerHeight: 240, addEventListener() {},
    ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) },
  });
  runInNewContext(script, {
    window,
    document: { getElementById: () => ({ innerHTML: '' }) },
    HanziWriter: { create: () => ({ quiz: (config: typeof quizzes[number]) => quizzes.push(config), animateCharacter() {}, cancelQuiz() {} }) },
  });
  assert.ok(window.KW);
  window.KW.load('丈', {});
  window.KW.setStep(2, 21);
  window.KW.setFreeStep(0, 22);
  quizzes[0].onComplete({ totalMistakes: 2 });
  quizzes[1].onComplete({ totalMistakes: 0 });
  window.KW.clear();
  quizzes[2].onComplete({ totalMistakes: 0 });
  assert.deepEqual(messages.slice(2), [
    { type: 'started', step: 2, attempt: 21 },
    { type: 'started', step: -1, attempt: 22 },
    { type: 'complete', mistakes: 2, attempt: 21 },
    { type: 'freeComplete', attempt: 22 },
    { type: 'started', step: -1, attempt: 22 },
    { type: 'freeComplete', attempt: 22 },
  ]);
});

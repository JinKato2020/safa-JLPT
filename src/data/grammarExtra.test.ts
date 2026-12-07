// 【番人】文法辞書の「追加例文」(grammarExtra.json)の健全性を保証する。
//   ・N3 の全文法点に、既存例文とは別バリエーションの追加例文が「ちょうど2つ」ある
//   ・各例文は ja(ルビ付き)・en・10言語訳(tr) がそろう / 既存 exampleJa や相互と重複しない
//   ・想定外(N3文法点でない)キーを混ぜない
// これで「一部の点だけ訳が抜けた」「焼き直し例文が紛れた」等をビルド時に検知する。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRAMMAR } from './index.ts';
import extra from './shared/grammarExtra.json';
import reviewedEnglish from '../../content/lexicon/grammarEnglish.json';
import { grammarDictionaryEnglishMeaning, grammarExampleEnglish } from './grammarExampleEnglish';
import { DICTIONARY_GRAMMAR, UPPER_GRAMMAR_EXAMPLES } from './dictView';
import { GRAMMAR_ENGLISH_PATH, readGrammarEnglishFile } from './content/grammarEnglishCatalog';
import { setContentFiles } from './content/source';

const TR_LANGS = ['ne', 'id', 'bn', 'ko', 'my', 'th', 'vi', 'zh', 'zh2', 'hi'] as const;
type Ex = { ja: string; en: string; tr: Record<string, string> };
const DATA = extra as Record<string, Ex[]>;
const stripFuri = (s: string) => s.replace(/（[^）]*）/g, '');
const hasRuby = (s: string) => /[一-龥][々〆ヶ]?（[ぁ-んァ-ヶー・]+）/.test(s);

// 対象=N5/N4/N3 の全文法点(辞書に載る級)。追加例文はこの3級すべてに2つずつ。
const pts = GRAMMAR.filter((g) => /^n[345]-g-/.test(g.id));
const primById = new Map(pts.map((g) => [g.id, g]));

test('N5/N4/N3の全文法点に追加例文がちょうど2つある', () => {
  const missing = pts.filter((g) => (DATA[g.id]?.length ?? 0) !== 2).map((g) => `${g.id}:${DATA[g.id]?.length ?? 0}`);
  assert.deepEqual(missing, [], '各文法点に追加例文2つが必要(不足/過剰を検知)');
});

test('想定外キー(N5/N4/N3文法点でない)を混ぜない', () => {
  const stray = Object.keys(DATA).filter((k) => !primById.has(k));
  assert.deepEqual(stray, [], 'grammarExtra は N5/N4/N3 文法点idのみ');
});

test('各追加例文は ja(ルビ)・en・10言語訳がそろい、既存/相互と重複しない', () => {
  const problems: string[] = [];
  for (const g of pts) {
    const arr = DATA[g.id] ?? [];
    const prim = stripFuri(g.exampleJa);
    const seen = new Set<string>();
    arr.forEach((ex, i) => {
      const tag = `${g.id}#${i}`;
      if (!ex.ja) problems.push(`${tag}: ja空`);
      else if (!hasRuby(ex.ja) && /[一-龥]/.test(ex.ja)) problems.push(`${tag}: 漢字にルビ無し`);
      if (!ex.en) problems.push(`${tag}: en空`);
      for (const l of TR_LANGS) if (!ex.tr?.[l]) problems.push(`${tag}: 訳欠落(${l})`);
      const sp = stripFuri(ex.ja);
      if (sp && sp === prim) problems.push(`${tag}: 既存例文と同一`);
      if (sp && seen.has(sp)) problems.push(`${tag}: 相互で重複`);
      seen.add(sp);
    });
  }
  assert.deepEqual(problems.slice(0, 30), [], `追加例文の不備 ${problems.length}件`);
});

test('校閲済みの英訳は見出しの語義と同じ日本語の例文にだけ適用される', () => {
  const heads = new Map(DICTIONARY_GRAMMAR.map((item) => [item.id, item]));
  const reviewsById = readGrammarEnglishFile(reviewedEnglish).items;
  for (const [id, row] of Object.entries(reviewsById)) {
    const heading = heads.get(id);
    assert.ok(heading && row, id);
    const examples = [{ ja: heading.exampleJa, en: heading.exampleEn }, ...(UPPER_GRAMMAR_EXAMPLES[id]?.extra ?? DATA[id] ?? [])];
    const meaning = grammarDictionaryEnglishMeaning(heading);
    if (row.heading) assert.equal(heading.meaning, row.heading.source, id);
    for (const review of row.examples) {
      assert.ok(review.sense && meaning.includes(review.sense), id);
      const example = examples.find((entry) => stripFuri(entry.ja) === review.ja);
      assert.ok(example, `${id}: ${review.ja}`);
      assert.equal(grammarExampleEnglish(heading, example.ja, 'fallback'), review.en, id);
      assert.equal(grammarExampleEnglish(heading, `${example.ja}変更`, example.en), example.en, id);
      assert.equal(grammarExampleEnglish({ ...heading, meaning: 'changed sense' }, example.ja, example.en), example.en, id);
    }
  }
});

test('キャッシュの英語見出しと例文を同時に反映し、不正データは同梱版に戻す', () => {
  const id = 'n2-g-2';
  const heading = DICTIONARY_GRAMMAR.find(item => item.id === id)!;
  const bundled = grammarExampleEnglish(heading, heading.exampleJa, heading.exampleEn);
  const ja = stripFuri(heading.exampleJa);
  const remote = { schema: 1, items: { [id]: {
    heading: { source: heading.meaning, en: 'either ~ or ~' },
    examples: [{ ja, sense: 'either ~ or ~', en: 'An OTA example.' }],
  } } };
  try {
    setContentFiles({ [GRAMMAR_ENGLISH_PATH]: remote });
    assert.equal(grammarDictionaryEnglishMeaning(heading), 'either ~ or ~');
    assert.equal(grammarExampleEnglish(heading, heading.exampleJa, heading.exampleEn), 'An OTA example.');
    setContentFiles({ [GRAMMAR_ENGLISH_PATH]: { ...remote, schema: 2 } });
    assert.equal(grammarExampleEnglish(heading, heading.exampleJa, heading.exampleEn), bundled);
  } finally {
    setContentFiles({});
  }
});

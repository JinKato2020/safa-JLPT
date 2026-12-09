// データローダー: 生成JSONを型付きで読み込み、JLPTエンジン用に「区分ごとの項目」を供給する。
// データ生成は ../data-build/build_data.py(再現可能ビルド)。
import kanji from './dict/kanji.json';
import vocab from './shared/vocab.json';
import grammar from './shared/grammar.json';
import grammarExtraJson from './shared/grammarExtra.json';
import vocabExamplesAi from './dict/vocabExamplesAi.json';
import metaJson from './settings/meta.json';
import grammarClozeOkJson from './exam/grammarClozeOk.json';
import vocabClozeOkJson from './exam/vocabClozeOk.json';
import vocabSynonymsJson from './dict/vocabSynonyms.json';
import dictExtJson from './dict/dictExt.json';
import vocabFreqJson from './dict/vocabFreq.json';
import jftBandsJson from './exam/jftBands.json';
import vocabFurigana from './dict/vocabFurigana.json';
import kanjiExamples from './dict/kanjiExamples.json';
import kanjiExamplesMulti from './dict/kanjiExamplesMulti.json';
import kanjiLevelReadings from './dict/kanjiLevelReadings.json';
import sentenceFuri from './dict/sentenceFuri.json';
import learnFuri from './dict/learnFuri.json';
import jftExpression from './exam/jftExpression.json';
import kanjiReadings from './dict/kanjiReadings.json';
import kanjiCardReadings from './words/kanjiCardReadings.json';
import kanjiCards from './words/kanjiCards.json';
// 問題バンク・読解聴解・語彙訳は新フォーマット(content/・大問×レベル・i18n inline)から再構成して供給する。
// ソースは source.getContentFiles()=baseline(bundled)にOTAキャッシュを上書き合成したもの。
// (起動時にエントリ index.ts が setContentFiles でキャッシュを注入してから本モジュールが読まれる。)
import { getContentFiles } from './content/source';
import { rehydrateBanks } from './content/rehydrate';
import { readUpperMockForms, UPPER_MOCK_PATH } from './content/upperMockCatalog';
import { PRACTICE_VOCAB_EXAMPLES } from './content/practiceCatalog';
const files = getContentFiles() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const _R = rehydrateBanks(files);
export const UPPER_MOCKS = readUpperMockForms(files[UPPER_MOCK_PATH]).map((form) => ({
  ...form,
  banks: rehydrateBanks({ 'upper/released.json': { files: form.files } }),
}));
import { isUpperLevel, type Category, type Level } from '../engine/engine';
import type { PassageSet, StudyTargets } from '../quiz/passageSet';

export interface KanjiItem {
  id: string; level: Level; category: 'moji_goi'; type: 'kanji';
  char: string; on: string; kun: string; meaning: string; strokes: number; grade: number;
}
export interface VocabItem {
  id: string; level: Level; category: 'moji_goi'; type: 'vocab';
  word: string; reading: string; meaning: string; tags: string[];
}
export interface GrammarItem {
  id: string; level: Level; category: 'bunpou'; type: 'grammar';
  point: string; romaji: string; meaning: string; exampleJa: string; exampleEn: string;
}
export type StudyItem = KanjiItem | VocabItem | GrammarItem;

export interface Meta {
  levels: Level[];
  ringCategories: Category[];
  ringLabels: Record<Category, string>;
  passMarks: Record<Level, {
    overall: number; maxTotal: number; timeMin: number;
    sections: Record<string, { max: number; min: number }>;
  }>;
  license: string;
}

// 辞書タブOTA上書き: 同梱データ(初期値)に content/lexicon の *fix (key→{field:値}) があれば表示フィールドだけ差し替える。
//   ＝辞書の意味/読み/例文等の文言をビルド無し(OTA=publish-content.ps1)で修正できる。id/構造は同梱のまま(壊さない)。
function overlayFix<T>(items: T[], fix: Record<string, Record<string, string>> | undefined, keyOf: (t: T) => string, fields: (keyof T)[]): T[] {
  if (!fix || Object.keys(fix).length === 0) return items;
  return items.map((it) => {
    const o = fix[keyOf(it)];
    if (!o) return it;
    const patch: Record<string, string> = {};
    for (const f of fields) { const v = o[f as string]; if (v != null) patch[f as string] = v; }
    return Object.keys(patch).length ? { ...it, ...patch } : it;
  });
}
const VOCAB_FIX = _R.VOCAB_FIX as Record<string, Record<string, string>>;
const KANJI_FIX = _R.KANJI_FIX as Record<string, Record<string, string>>;
const GRAMMAR_FIX = _R.GRAMMAR_FIX as Record<string, Record<string, string>>;

// 漢字の音/訓「表示」を整える(常用・頻出順・古語/稀を除外。kanjiReadings.json=並べ替え・取捨のみ・新造なし)。
// さらに kanjifix(OTA)で 意味/音/訓 の表示を上書き可能(char単位)。※ruby/レベル判定用の raw/level は同梱のまま(下の別export)。
export const KANJI = overlayFix((kanji as KanjiItem[]).map((k) => {
  const r = (kanjiReadings as Record<string, { on: string; kun: string }>)[k.char];
  return r ? { ...k, on: r.on, kun: r.kun } : k;
}), KANJI_FIX, (k) => k.char, ['meaning', 'on', 'kun']);
// 生の音訓(kanji.json由来。「-り」等の接尾特殊読みマーカーを保持)。表示整形前なので主要読み判定に使う。
export const KANJI_RAW_READINGS: Record<string, { on: string; kun: string }> =
  Object.fromEntries((kanji as KanjiItem[]).map((k) => [k.char, { on: k.on ?? '', kun: k.kun ?? '' }]));

// 漢字→JLPTレベル(kanji.json)。レベル適応ルビ(ユーザーのレベル以上の漢字にだけ読みを振る)の判定に使う。
export const KANJI_LEVEL: Record<string, string> = Object.fromEntries((kanji as KanjiItem[]).map((k) => [k.char, k.level]));
const LV_RANK: Record<string, number> = { N5: 0, N4: 1, N3: 2, N2: 3, N1: 4 };
const CJK = /[㐀-鿿々〆〇ヶ]/;
/** 漢字群 run に「ユーザーのレベル以上(=同レベル含む)の漢字」が含まれるか＝ルビを振るべきか。未収録漢字はN1相当(常にルビ)。 */
export function rubyNeeded(run: string, userLevel: string): boolean {
  const u = LV_RANK[userLevel] ?? 0;
  for (const ch of run) {
    if (CJK.test(ch) && (LV_RANK[KANJI_LEVEL[ch]] ?? 4) >= u) return true;
  }
  return false;
}
// 語彙の 語/読み/意味(ja) は同梱 vocab.json を初期値に、vocabfix(OTA)で表示上書き可能(id単位)。id/tags/level等の構造は不変。
export const VOCAB = overlayFix(vocab as VocabItem[], VOCAB_FIX, (v) => v.id, ['word', 'reading', 'meaning']);
// 文法の 見出し/ローマ字/意味/例文(ja・en) は同梱 grammar.json を初期値に、grammarfix(OTA)で表示上書き可能(id単位)。
export const GRAMMAR = overlayFix(grammar as GrammarItem[], GRAMMAR_FIX, (g) => g.id, ['point', 'romaji', 'meaning', 'exampleJa', 'exampleEn']);

// 文法辞書の「追加例文」(1文法点につき既存例文とは別バリエーションを2つ)。id → [{ja(ルビ付),en,tr:10言語訳}]。
// 辞書タブの文法詳細で本例文の下に並べて表示。tr は母語(l1)訳・無ければ en にフォールバック。翻訳は build 同梱(UI変更を伴う機能のため)。
export interface GrammarExtraExample { ja: string; en: string; tr: Record<string, string> }
const GRAMMAR_EXTRA = grammarExtraJson as Record<string, GrammarExtraExample[]>;
/** 文法点idの追加例文(0〜2件)。未登録は空配列。 */
export const grammarExtraFor = (id: string): GrammarExtraExample[] => GRAMMAR_EXTRA[id] ?? [];
/** 追加例文の訳: 母語(lang)優先・無ければ英訳にフォールバック。 */
export const grammarExtraTr = (ex: GrammarExtraExample, lang?: string): string =>
  (lang && lang !== 'en' ? ex.tr?.[lang] : undefined) || ex.en;

export const META = metaJson as Meta;

/** 穴埋め(cloze)が適切な文法ID集合(LLM判定・答えが一意にならない曖昧な文法は除外)。 */
export const GRAMMAR_CLOZE_OK = new Set(grammarClozeOkJson as string[]);

/** 穴埋め(cloze)が適切な語彙ID集合(LLM判定・答えが一意に決まる語のみ。彼/妻・青/赤等の曖昧語は除外)。 */
export const VOCAB_CLOZE_OK = new Set(vocabClozeOkJson as string[]);

/** 検証済みの類義語(言い換え類義)。vocabId → 意味が近い語。WordNet候補からLLM選別・検証(N5-N3)。 */
export const VOCAB_SYN = vocabSynonymsJson as Record<string, string>;

/** 知識バンク=実データから作れない大問(用法/文の組み立て/文章の文法)の生成問題。模試で本番比率に使う。 */
export interface KnowledgeBankItem { id: string; level: string; daimon: string; stem: string; question: string; choices: string[]; answer: string; ambiguous?: boolean; explain?: string; explainEn?: string; explainNe?: string; }
export const KNOWLEDGE_BANK = _R.KNOWLEDGE_BANK as KnowledgeBankItem[];
// 用法(⑤)の模試専用プール(初見・通常学習には出さない)。MockScreenが exam でのみ使う。KnowledgeBankItem と同形＋vocabId。
export const USAGE_MOCK = _R.USAGE_MOCK as KnowledgeBankItem[];
// 文法形式判断(⑥)の模試専用プール(初見・通常学習には出さない)。MockScreenが exam でのみ使う。KnowledgeBankItem と同形。
export const GRAMMAR_FORM_MOCK = _R.GRAMMAR_FORM_MOCK as KnowledgeBankItem[];
// 組み立て(⑦)の模試専用プール(初見・通常学習には出さない)。MockScreenが exam でのみ使う。KnowledgeBankItem と同形(stem/★/explain)。
export const ORDER_MOCK = _R.ORDER_MOCK as KnowledgeBankItem[];

/** 辞書Browse拡張(N2/N1・参考辞書・学習対象外)。JMdict/KANJIDIC由来。levelがN2/N1なのでcastで型を通す。 */
export const DICT_EXT_VOCAB = (dictExtJson.vocab as unknown) as VocabItem[];
export const DICT_EXT_KANJI = (dictExtJson.kanji as unknown) as KanjiItem[];

/** 語彙の難易度＝使用頻度スコア(小さいほど高頻度=易。JMdict頻度由来)。新出を易しい順に導入する材料。 */
export const VOCAB_FREQ = vocabFreqJson as Record<string, number>;
// 母語対応: 語彙id/漢字char → { 言語コード: 意味の訳 }。フラッシュカード等で母語(l1)の意味を表示。
export const MEANING_L10N = _R.MEANING_L10N as Record<string, Record<string, string>>;
/** その項目の母語(lang)の意味。無ければ undefined。 */
export const meaningIn = (key: string, lang: string): string | undefined => MEANING_L10N[key]?.[lang];
// 例文の母語訳: 語彙id → { 言語: 訳文 }。辞書/フラッシュカードで例文を母語表示。
export const EXAMPLE_L10N = _R.EXAMPLE_L10N as Record<string, Record<string, string>>;
/** その語の例文の母語(lang)訳。無ければ undefined。 */
export const exampleIn = (vid: string, lang: string): string | undefined => EXAMPLE_L10N[vid]?.[lang];
// 漢字カードの例語(会社 等)の母語グロス: 語 → { 言語: グロス }。辞書タブの漢字リストで例語を母語表示。
export const KANJIGLOSS_L10N = _R.KANJIGLOSS_L10N as Record<string, Record<string, string>>;
/** 漢字カード例語(word)の母語(lang)グロス。無ければ undefined(=英語glossへフォールバック)。 */
export const kanjiGlossIn = (word: string, lang: string, reading?: string): string | undefined =>
  (reading ? KANJIGLOSS_L10N[`${word}|${reading}`]?.[lang] : undefined) ?? KANJIGLOSS_L10N[word]?.[lang];

// 語彙の短い例文＝本アプリのオリジナル文(全内容語ぶん・文脈規定contextBankの穴を正解で埋めた自然文)。
// 旧・田中コーパス/Tatoeba由来の例文は同梱を廃止(第三者例文の全除去→謝辞をWaller+EDRDGの2件に集約)。
export interface VocabExample { ja: string; en?: string; }
// 辞書タブの例文(ja/en)は「同梱 vocabExamplesAi.json = 初期値」＋「OTA配信の content/lexicon/example_* に ja/en があれば上書き」。
//   ＝例文の日本語/英語はビルド無し(OTA=publish-content.ps1)で修正・配信できる。母語訳(ne等)は exampleIn を参照。
export const VOCAB_EXAMPLE: Record<string, VocabExample> = (() => {
  const base: Record<string, VocabExample> = { ...vocabExamplesAi, ...PRACTICE_VOCAB_EXAMPLES };
  const out: Record<string, VocabExample> = {};
  const ids = new Set<string>([...Object.keys(base), ..._R.EXAMPLE_L10N ? Object.keys(_R.EXAMPLE_L10N) : []]);
  for (const id of ids) {
    const b = base[id]; const o = (_R.EXAMPLE_L10N as Record<string, Record<string, string>>)[id];
    const ja = o?.ja ?? b?.ja; if (ja == null) continue; // ja必須(例文が無いidは載せない)
    const en = o?.en ?? b?.en;
    out[id] = en != null ? { ja, en } : { ja };
  }
  return out;
})();

/** 例文ふりがなのOTA上書き: vocabId → { ja: "ふりがな文" }。同梱を初期値に、あれば上書き。 */
export const FURIGANA_L10N = _R.FURIGANA_L10N as Record<string, Record<string, string>>;
/** 語彙例文のふりがな付き版(漢字(よみ)形式)。vocabId → ふりがな文。同梱 vocabFurigana=初期値＋OTA上書き(FURIGANA_L10N.ja)。無い語は素のjaを使う。 */
export const VOCAB_FURIGANA: Record<string, string> = (() => {
  const out: Record<string, string> = { ...(vocabFurigana as Record<string, string>) };
  for (const [id, m] of Object.entries(FURIGANA_L10N)) { if (m?.ja) out[id] = m.ja; }
  return out;
})();

// 各漢字の用例(無料・同梱JMdict由来): 音読み=熟語(漢字2字+)／訓読み=送り仮名 or 単漢字(主要訓を優先)。
// 読みが難しい字(止→止まる, 出→出口+出 等)も音訓2例を併記。
const KANJI_RE = /[㐀-鿿]/;
const ALL_HIRA = /^[ぁ-ゖー]+$/;
const MULTI_FORM = /[;；/／\s]/; // 「川; 河」のような多形は熟語ではない
const stripWave = (s: string | null | undefined) => (s || '').replace(/[～~]/g, '');
// 送り仮名「.」を含まない=名詞的な訓(漢字単独で読める)
const nounKunSet = (field: string | null | undefined) =>
  new Set((field || '').split('、').map((r) => r.replace(/-/g, '').trim()).filter((r) => r && !r.includes('.')));
// 主要訓(先頭エントリ)の語幹。例: 止「と.まる、…」→ と
const primaryKunStem = (field: string | null | undefined) =>
  ((field || '').split('、')[0] || '').replace(/-/g, '').split('.')[0].trim();
const kanjiCountOf = (w: string) => Array.from(w).filter((x) => KANJI_RE.test(x)).length;

export interface KanjiExample {
  word: string;
  reading: string;
  kun?: { word: string; reading: string };
}

// 漢字の音訓 例語(複数読み・頻度順)。char → { on:[{reading(カナ),word,wordReading}], kun:[{reading(かな),word,wordReading}] }。
// 生成: data-build/_build_kanji_multi.js(例語の読みが その音/訓を実際に含む検証済＝捏造ゼロ)。N5-N1対応。
export interface KanjiReadingExample { reading: string; word: string; wordReading: string; }
export interface KanjiExampleMulti { on?: KanjiReadingExample[]; kun?: KanjiReadingExample[]; }
export const KANJI_EXAMPLE_MULTI = kanjiExamplesMulti as Record<string, KanjiExampleMulti>;

// 級別・試験特化の漢字読み。char → [{reading(かな), type:'on'|'kun', examples:[[語,読み]], fallback?}]。
// その級の語彙で実際に使われる読みだけ(辞書全音訓ではない)。生成: 問題/tools/build_kanji_level_readings.py。
export interface KanjiLevelReading { reading: string; type: 'on' | 'kun'; examples: [string, string][]; fallback?: boolean; }
export const KANJI_LEVEL_READINGS = kanjiLevelReadings as unknown as Record<string, KanjiLevelReading[]>;

// 漢字カード用の音訓＋例語(本アプリ作成・KANJIDIC範囲内で検証済み)。char→{on,kun}。各読みに1例語。
// 音readingはカタカナ/訓readingはその漢字が担うひらがな読み。生成=問題/tools/build_kanjicard.py。
export interface KanjiCardReadingEntry { reading: string; word: string; wordReading: string; }
export interface KanjiCardReadings { on: KanjiCardReadingEntry[]; kun: KanjiCardReadingEntry[]; }
export const KANJI_CARD_READINGS = kanjiCardReadings as unknown as Record<string, KanjiCardReadings>;

// 漢字カード正データ(本アプリ作成・KANJIDIC読み＋app語彙例語で検証済み・表示はローカル優先)。
// char → { level, glossShort(既定意味・簡潔), glossFull(全義・詳細), readings:[{type,reading,level,gloss,examples:[{word,reading}]}] }。
// 生成=tools/build_kanji_packets.js→kanji-cards-gen workflow→tools/build_kanjiCards.js。読みごとに意味＋高頻度例語。
export interface KanjiCardExample { word: string; reading: string; gloss: string; }
export interface KanjiCardLine { type: 'on' | 'kun'; reading: string; level: string; gloss: string; examples: KanjiCardExample[]; }
export interface KanjiCard { level: string; glossShort: string; glossFull: string; readings: KanjiCardLine[]; }
export const KANJI_CARDS = kanjiCards as unknown as Record<string, KanjiCard>;

/** レベル文字列(N5..N1)のランク。N5=0(易)〜N1=4(難)。未知はN1相当(4)。 */
export function levelRank(level: string): number { return LV_RANK[level] ?? 4; }

/**
 * カード「表面」に出すべき読みだけを返す(辞書/単語タブのリスト用)。
 * ふりがな原則の読みリスト版: 自分のレベル以下の読みだけ表面に出し、レベル超えの読みは詳細でのみ見せる。
 * しきい値 = {ユーザーのレベル, その漢字のカードレベル} の高い方。
 *   → 自分のレベルより上の漢字を辞書で引いた時も、その漢字レベルまでの読みは出す(表面が空にならない安全弁)。
 * 例(N5): 外→ガイ/そと/ほか(N5)を表示、ゲ/はず(N3)は非表示。詳細では全読み表示。
 */
export function cardFaceReadings(char: string, userLevel: string): KanjiCardLine[] {
  const card = KANJI_CARDS[char];
  if (!card) return [];
  const threshold = Math.max(LV_RANK[userLevel] ?? 0, LV_RANK[card.level] ?? 0);
  const shown = card.readings.filter((r) => (LV_RANK[r.level] ?? 4) <= threshold);
  return shown.length ? shown : card.readings.slice(0, 1);
}

/** その読みがユーザーのレベルより上か(詳細画面のレベルバッジ表示判定)。 */
export function readingAboveUserLevel(readingLevel: string, userLevel: string): boolean {
  return (LV_RANK[readingLevel] ?? 4) > (LV_RANK[userLevel] ?? 0);
}

// 漢字1字の「読みstem(送り仮名なし)」→ 学習者に分かりやすい表示形。
//  訓=kanji.jsonのkun("つよ.い")から送り仮名を補い「つよ（い）」/ 音=カタカナ。
//  例: 強 つよ→つよ（い） ／ 手 て→て(送りなし) ／ 上 あ→あ（げる）。
const _okuriCache: Record<string, Map<string, string>> = {};
function _okuriMap(char: string): Map<string, string> {
  let m = _okuriCache[char];
  if (!m) {
    m = new Map<string, string>();
    for (const raw of (KANJI_RAW_READINGS[char]?.kun ?? '').split(/[、,]/)) {
      const e = raw.replace(/^-+|-+$/g, '').trim(); // 接頭/接尾の - を除去(例「-り」「て-」)
      const dot = e.indexOf('.');
      if (dot > 0) { const stem = e.slice(0, dot); if (!m.has(stem)) m.set(stem, e.slice(dot + 1)); }
    }
    _okuriCache[char] = m;
  }
  return m;
}
export function formatKanjiReading(char: string, stem: string, type: 'on' | 'kun'): string {
  if (type === 'on') return stem.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)); // 音=カタカナ
  const oku = _okuriMap(char).get(stem);
  return oku ? `${stem}（${oku}）` : stem; // 訓=送り仮名を（）で補う。送り仮名なし(て/うえ)はそのまま
}

// 漢字読み/表記の固定問題集(実行時自動生成でなく確定済み)。id=kr:<vocabId>/og:<vocabId>。
// choices[0]=正解(表示時にシャッフル)。生成=問題/tools/build_kanji_read_bank.py。
// 公式形式: 文中の対象語(漢字)を下線(underline=漢字span)→正しい読み(answer=ひらがな)を4択。
// choices=誤答読み3(紛らわしいひらがな/似た語の読み)。生成=問題/tools/build_kanjiread_bank.py。
export interface KanjiReadBankItem { id: string; level: string; daimon: 'kanji_read'; sentence: string; underline: string; answer: string; choices: string[]; sentenceTr?: Record<string, string>; }
export const KANJI_READ_BANK = _R.KANJI_READ_BANK as KanjiReadBankItem[];
// 模試専用プール(初見の別文・通常学習には出さない)。同じ語(vocabId)に別sentenceを持つ。MockScreenが exam でのみ使う。
export const KANJI_READ_MOCK = _R.KANJI_READ_MOCK as KanjiReadBankItem[];
// 文脈規定(大問3)の固定問題集。id=cx:<vocabId>、choices=誤答3(正解は実行時にanswerを先頭付与)。
export interface ContextBankItem { id: string; level: string; prompt: string; question: string; answer: string; choices: string[]; explain?: string; explainNe?: string; promptTr?: Record<string, string>; verified?: boolean; }
export const CONTEXT_BANK = _R.CONTEXT_BANK as ContextBankItem[];
export const CONTEXT_MOCK = _R.CONTEXT_MOCK as ContextBankItem[];
// 言い換え類義(大問4)の固定問題集。文＋下線部(underline=文中で下線を引くスパン)→意味が近い語を4択で。
// verified=誤答を作り直し、独立の反証で「第2の正解が無い」ことを確認済みの問題。
// ★出題ゲートは無い(edb076f・2026-07-17)。開発者しか触らないため未検証の旧問題も出す。
//   verified は「どこまで作り直したか」の進捗メタ。※以前の「未検証は出題しない」は事実と異なるため削除。
// stem=公式の文レベル形式(N4/N5)の出題文。stemがある問題は choices も文になる(語レベル=N3は sentence+underline)。
// pattern=作問の型。*_cross は build4Choices の動的3抽出でクロスが壊れるため誤答ちょうど3個(設計書 §4.3)。
// pattern=作問の型。adv=副詞・疑問詞(ちょうど/どう/なぜ/もう/大変…)。実データの一定数がこれで、
// 型に無いと生成役が adj へ寄せ、adj の「正解の対義語を1つ入れる」規則が副詞に適用されて非文になる。
export type SynonymPattern = 'noun' | 'adj' | 'adv' | 'verb' | 'hypernym' | 'negation_cross' | 'perspective_cross';
export interface SynonymBankItem { id: string; level: string; sentence: string; word: string; underline: string; answer: string; choices: string[]; reason?: string; reasonNe?: string; verified?: boolean; stem?: string; pattern?: SynonymPattern; sentenceTr?: Record<string, string>; answerTr?: Record<string, string>; choicesTr?: Record<string, string[]>; }
export const SYNONYM_BANK = _R.SYNONYM_BANK as SynonymBankItem[];
// 言い換え(④)の模試専用プール(初見・通常学習には出さない)。MockScreenが exam でのみ使う。
export const SYNONYM_MOCK = _R.SYNONYM_MOCK as SynonymBankItem[];
// 表記(大問2)の固定問題集(公式形式)。文中の対象語をかな(読み)で下線→正しい漢字/カタカナを4択。
// 誤答=形が似た字(部首/字形の似た別漢字・字形の似たカタカナ)。生成=問題/tools/build_orthography_bank.py。
export interface OrthographyBankItem { id: string; level: string; sentence: string; underline: string; answer: string; choices: string[]; explain?: string; explainNe?: string; sentenceTr?: Record<string, string>; }
export const ORTHOGRAPHY_BANK = _R.ORTHOGRAPHY_BANK as OrthographyBankItem[];
export const ORTHOGRAPHY_MOCK = _R.ORTHOGRAPHY_MOCK as OrthographyBankItem[];
// ①〜④問題文のふりがな(漢字（かな）)。bankId→ふりがな付き文。kuroshiro生成。レベル適応ルビの元データ。
export const SENTENCE_FURI = sentenceFuri as Record<string, string>;
// 学習カード用の追加ふりがな(⑤用法の例文/解説/対象語 等)。生文字列→ふりがな付き。kuroshiro生成＋文脈校正。
export const LEARN_FURI = learnFuri as Record<string, string>;
// JFT-Basic「会話と表現」= 場面に適切な表現を4択で選ぶ(JFT専用・A1/A2)。JLPTの文法とは別物。
export interface JftExpressionItem { id: string; level: string; situation: string; choices: string[]; answer: string; explain?: string; }
export const JFT_EXPRESSION = jftExpression as JftExpressionItem[];
export const KANJI_EXAMPLE: Record<string, KanjiExample> = (() => {
  const byChar: Record<string, VocabItem[]> = {};
  for (const v of VOCAB) {
    const word = stripWave(v.word);
    if (!word || !v.reading) continue;
    for (const ch of new Set(word.split(''))) {
      if (KANJI_RE.test(ch)) (byChar[ch] ||= []).push(v);
    }
  }
  const out: Record<string, KanjiExample> = {};
  for (const k of KANJI) {
    const ch = k.char;
    const cands = byChar[ch];
    if (!cands) continue;
    const nkun = nounKunSet(k.kun);
    const pk = primaryKunStem(k.kun);
    const byLen = [...cands].sort((a, b) => stripWave(a.word).length - stripWave(b.word).length);
    // 訓: 単漢字(名詞訓) or 漢字+送り仮名。主要訓で始まる読みを優先(止→止まる, 止むより優先)。
    const isKun = (v: VocabItem) => {
      const w = stripWave(v.word);
      const rd = v.reading || '';
      return (w === ch && nkun.has(rd)) || (w.length >= 2 && w[0] === ch && ALL_HIRA.test(w.slice(1)));
    };
    const kuns = byLen.filter(isKun);
    const kunEx = (pk && kuns.find((v) => (v.reading || '').startsWith(pk))) || kuns[0];
    // 音: 漢字2字以上の熟語(多形・送り仮名は除外)。無ければ訓以外の何か。
    const isCompound = (v: VocabItem) => {
      const w = stripWave(v.word);
      return !MULTI_FORM.test(w) && kanjiCountOf(w) >= 2;
    };
    const onEx = byLen.find(isCompound) || byLen.find((v) => v !== kunEx) || byLen[0];
    if (!onEx) continue;
    const ex: KanjiExample = { word: stripWave(onEx.word), reading: onEx.reading || '' };
    if (kunEx && kunEx !== onEx) ex.kun = { word: stripWave(kunEx.word), reading: kunEx.reading || '' };
    out[ch] = ex;
  }
  // キュレート版(LLM精選・読み検証済 kanjiExamples.json)で上書き=音/訓を適正化(上→以上いじょう/天→天の川/気→訓なし 等)。未カバー字は導出のまま。
  Object.assign(out, kanjiExamples as Record<string, KanjiExample>);
  return out;
})();

// --- 学習(study) / 模試専用(exam・初見) の分割 ---
// 模試は「学習で答えを覚えた問題」を避けるため、各区分の一部を模試専用に held-out(初見)。
//   語彙/文法: EXAM_EVERY 個に1つ。 読解/聴解: 各級 後ろ EXAM_* 本。
// 小リング(区分別)=学習集合のみ(学習だけで100%に届く)。 大リング(到達度/合格)=学習＋模試(allItemIds)で、模試が重みで反映。
const EXAM_EVERY = 7;
const EXAM_READING = 3;
const EXAM_LISTENING = 3;

function wordsOf(level: Level, category: Category): StudyItem[] {
  if (category === 'moji_goi') return [...KANJI, ...VOCAB].filter((i) => i.level === level);
  if (category === 'bunpou') return GRAMMAR.filter((i) => i.level === level);
  return [];
}
const isExamIndex = (i: number) => i % EXAM_EVERY === EXAM_EVERY - 1;

/** 学習で使う語(漢字+語彙 / 文法)。模試専用を除外。読解/聴解は readingItemsFor 等で。 */
export function itemsFor(level: Level, category: Category): StudyItem[] {
  return wordsOf(level, category).filter((_, i) => !isExamIndex(i));
}
/** 模試専用の語(初見・学習には出ない)。 */
export function examWordsFor(level: Level, category: Category): StudyItem[] {
  return wordsOf(level, category).filter((_, i) => isExamIndex(i));
}
/** 全語(学習＋模試)。誤答候補プールや弱点ドリルの照合に使う。 */
export function allWordsFor(level: Level, category: Category): StudyItem[] {
  return wordsOf(level, category);
}
export function totalItemsFor(level: Level, category: Category): number {
  return itemsFor(level, category).length;
}

// --- 読解/聴解(本セッション作成。設問単位でリング/採点に合流) ---
export interface PassageQuestion extends StudyTargets {
  id: string; q: string; choices: string[]; answerIndex: number; sourceIndices?: number[]; explain: string;
}
export interface ReadingItem {
  id: string; level: Level; category: 'dokkai'; type: 'reading';
  format: string; title: string; body: string; questions: PassageQuestion[];
  subtype?: ReadingSubtype; // 小区分の明示指定(データ正本)。無ければ format から推定。
}
export interface ListeningItem {
  choiceOrder?: 'fixed' | 'shared' | 'shuffle';
  id: string; level: Level; category: 'choukai'; type: 'listening';
  title: string; script: string; questions: PassageQuestion[];
  vocabNotes?: { id: string; gloss: Record<string, string> }[]; // 回答前に任意で確認する、場面に即した語注。
  qtype?: string; // 公式型ラベル: 課題理解/ポイント理解/概要理解/発話表現/即時応答 等(任意)
  subtype?: ListeningSubtype; // 小区分の明示指定(データ正本)。無ければ qtype→台本構造で推定。
  illust?: string; // 発話表現など: イラストのキー(listeningImage.illustSource でDL)。
  audio?: boolean; // 音声(mp3)あり=オンデマンドDLで再生(listeningSource)。無ければテキスト/イラスト表示。
  audioChoices?: boolean; // 発話/即時: 選択肢を音声で読む(本文＋番号→選択肢の連結mp3)。画面は番号のみ・シャッフル不可・回答後に本文/選択肢開示。
}

export const READING = _R.READING as ReadingItem[];
export const LISTENING = _R.LISTENING as ListeningItem[];
export const UPPER_CHOICE_BANK = _R.UPPER_CHOICE_BANK;
/** 読解/聴解/文章の文法の本文対訳。itemId→lang→行配列。lang は content の i18n にある言語すべて(言語追加はコード改修不要)。PassageSetPlayer 等で pickTr(l1, …) して表示。 */
export const PASSAGE_TRANS = Object.assign({}, _R.PASSAGE_TRANS, ...UPPER_MOCKS.map(({ banks }) => banks.PASSAGE_TRANS)) as Record<string, Record<string, string[]>>;
/** 設問・選択肢の対訳。設問id→lang→{ q, choices[] }。 */
export const Q_TRANS = Object.assign({}, _R.Q_TRANS, ...UPPER_MOCKS.map(({ banks }) => banks.Q_TRANS)) as Record<string, Record<string, { q: string; choices: string[] }>>;

// 文章の文法(大問⑧・セット形式=1文章＋5設問)。旧知識バンク(passage_grammar daimon)から本セットへ移行(BANKからは除外・daimon.ts)。
// 生成: 問題/tools(文章の文法量産パイプライン)。id=pg-<Level>-<3桁連番>、設問id=pg-<Level>-<3桁>-q5..q9。
export const PASSAGE_GRAMMAR = _R.PASSAGE_GRAMMAR as PassageSet[];
/** レベルの文章の文法セット(40本/級)。 */
export function passageGrammarSetsFor(level: string): PassageSet[] {
  return PASSAGE_GRAMMAR.filter((s) => s.level === level);
}
// 文章の文法(⑧)の模試専用プール(初見・通常学習には出さない)。MockScreenが exam でのみ使う(無ければ学習セットへフォールバック)。
export const PASSAGE_GRAMMAR_MOCK = _R.PASSAGE_GRAMMAR_MOCK as PassageSet[];
/** レベルの文章の文法 模試セット(10本/級)。空なら学習セットを使う側でフォールバック。 */
export function passageGrammarMockSetsFor(level: string): PassageSet[] {
  return PASSAGE_GRAMMAR_MOCK.filter((s) => s.level === level);
}

/** 学習用の読解(後ろ EXAM_READING 本は模試専用に除外)。 */
export function readingItemsFor(level: Level): ReadingItem[] {
  const all = READING.filter((i) => i.level === level);
  return !isUpperLevel(level) && all.length > EXAM_READING ? all.slice(0, all.length - EXAM_READING) : all;
}

/** 読解の小区分(JLPT大問型)。学習タブで区分の下にさらに分ける。長文=N3大問6。 */
export type ReadingSubtype = 'naiyou_tan' | 'naiyou_chu' | 'choubun' | 'tougou_dokkai' | 'shuchou' | 'joho';
const FORMAT_SUB: Record<string, ReadingSubtype> = {
  'お知らせ': 'naiyou_tan', 'メール': 'naiyou_tan', 'メモ': 'naiyou_tan', '掲示': 'naiyou_tan', '予定': 'naiyou_tan', '案内': 'naiyou_tan', '説明書': 'naiyou_tan', '紹介': 'naiyou_tan',
  '中文': 'naiyou_chu', '説明文': 'naiyou_chu', '意見文': 'naiyou_chu', '随筆': 'naiyou_chu', '手紙': 'naiyou_chu',
  '長文': 'choubun',
  '情報検索': 'joho',
};
/** 読解1本の小区分(明示 subtype を優先。無ければ format→本文長で推定)。 */
export function readingSubtype(it: ReadingItem): ReadingSubtype {
  if (it.subtype) return it.subtype;
  return FORMAT_SUB[it.format] ?? ((it.body?.replace(/\s/g, '').length ?? 0) > 200 ? 'naiyou_chu' : 'naiyou_tan');
}
/** レベル×小区分の読解(その級・区分の全本=学習で全コンテンツに到達できる)。 */
export function readingItemsForSub(level: Level, sub: ReadingSubtype): ReadingItem[] {
  return READING.filter((it) => it.level === level && readingSubtype(it) === sub);
}
// 読解4大問の模試専用プール(初見・通常学習には出さない)。MockScreenが exam でのみ使う(無ければ学習へフォールバック)。
export const READING_MOCK = _R.READING_MOCK as ReadingItem[];
/** レベル×小区分の読解 模試プール(初見)。空なら学習側へフォールバック(MockScreen)。 */
export function readingMockItemsForSub(level: Level, sub: ReadingSubtype): ReadingItem[] {
  return READING_MOCK.filter((it) => it.level === level && readingSubtype(it) === sub);
}
export const READING_SUBTYPES: { key: ReadingSubtype; labelKey: string }[] = [
  { key: 'naiyou_tan', labelKey: 'study.sub_naiyou_tan' },
  { key: 'naiyou_chu', labelKey: 'study.sub_naiyou_chu' },
  { key: 'choubun', labelKey: 'study.sub_choubun' },
  { key: 'tougou_dokkai', labelKey: 'study.sub_tougou_dokkai' },
  { key: 'shuchou', labelKey: 'study.sub_shuchou' },
  { key: 'joho', labelKey: 'study.sub_joho' },
];
export function examReadingFor(level: Level): ReadingItem[] {
  if (isUpperLevel(level)) return [];
  const all = READING.filter((i) => i.level === level);
  return all.length > EXAM_READING ? all.slice(all.length - EXAM_READING) : [];
}
export function listeningItemsFor(level: Level): ListeningItem[] {
  const all = LISTENING.filter((i) => i.level === level);
  return !isUpperLevel(level) && all.length > EXAM_LISTENING ? all.slice(0, all.length - EXAM_LISTENING) : all;
}

/** 聴解の小区分(JLPT聴解 大問型)。学習タブで聴解の下にさらに分ける。 */
export type ListeningSubtype = 'kadai' | 'point' | 'gaiyou' | 'hatsuwa' | 'sokuji' | 'tougou_choukai';
const QTYPE_SUB: Record<string, ListeningSubtype> = {
  '課題理解': 'kadai', '指示・アナウンス': 'kadai',
  'ポイント理解': 'point', '店・公共機関': 'point',
  '概要理解': 'gaiyou', '発話表現': 'hatsuwa', '即時応答': 'sokuji',
};
/** 聴解1本の小区分(明示 subtype 優先→qtype→台本構造で推定)。 */
export function listeningSubtype(it: ListeningItem): ListeningSubtype {
  if (it.subtype) return it.subtype;
  if (it.qtype && QTYPE_SUB[it.qtype]) return QTYPE_SUB[it.qtype];
  const turns = it.script ? it.script.split('　').map((s) => s.trim()).filter(Boolean).length : 0;
  const len = it.script ? it.script.replace(/\s/g, '').length : 0;
  if (turns <= 1 && len < 40) return 'sokuji'; // 短い1発話=即時応答
  if (turns <= 1) return 'gaiyou';             // 1話者の独話=概要理解
  return 'kadai';                              // 会話=課題理解(既定)
}
/** レベル×小区分の聴解(その級・区分の全本)。 */
export function listeningItemsForSub(level: Level, sub: ListeningSubtype): ListeningItem[] {
  return LISTENING.filter((it) => it.level === level && listeningSubtype(it) === sub);
}
// 聴解5大問の模試専用プール(初見・通常学習には出さない)。MockScreenが exam でのみ使う(無ければ学習へフォールバック)。音声は後日TTS。
export const LISTENING_MOCK = _R.LISTENING_MOCK as ListeningItem[];
/** レベル×小区分の聴解 模試プール(初見)。空なら学習側へフォールバック(MockScreen)。 */
export function listeningMockItemsForSub(level: Level, sub: ListeningSubtype): ListeningItem[] {
  return LISTENING_MOCK.filter((it) => it.level === level && listeningSubtype(it) === sub);
}
export const LISTENING_SUBTYPES: { key: ListeningSubtype; labelKey: string }[] = [
  { key: 'kadai', labelKey: 'study.lsub_kadai' },
  { key: 'point', labelKey: 'study.lsub_point' },
  { key: 'gaiyou', labelKey: 'study.lsub_gaiyou' },
  { key: 'hatsuwa', labelKey: 'study.lsub_hatsuwa' },
  { key: 'sokuji', labelKey: 'study.lsub_sokuji' },
  { key: 'tougou_choukai', labelKey: 'study.lsub_tougou' },
];
export function examListeningFor(level: Level): ListeningItem[] {
  if (isUpperLevel(level)) return [];
  const all = LISTENING.filter((i) => i.level === level);
  return all.length > EXAM_LISTENING ? all.slice(all.length - EXAM_LISTENING) : [];
}

/** そのレベルの全聴解音声id(学習＋模試)。レベル一括プリフェッチ用。音声(mp3)を持つ問題のみ(発話/即時も音声化済なので含む)。 */
export function listeningAudioIdsFor(level: Level): string[] {
  return LISTENING.filter((i) => i.level === level && i.audio).map((i) => i.id);
}

/** レベルの読解設問idを小区分別に(full=学習＋模試 / !full=学習集合)。評価の大問加重用。 */
export function readingIdsBySub(level: Level, full: boolean): Partial<Record<ReadingSubtype, string[]>> {
  const items = full ? READING.filter((i) => i.level === level) : readingItemsFor(level);
  const out: Partial<Record<ReadingSubtype, string[]>> = {};
  for (const it of items) { const s = readingSubtype(it); (out[s] ??= []).push(...it.questions.map((q) => q.id)); }
  return out;
}
/** レベルの聴解設問idを区分別に(full=学習＋模試 / !full=学習集合)。評価の大問加重用。 */
export function listeningIdsBySub(level: Level, full: boolean): Partial<Record<ListeningSubtype, string[]>> {
  const items = full ? LISTENING.filter((i) => i.level === level) : listeningItemsFor(level);
  const out: Partial<Record<ListeningSubtype, string[]>> = {};
  for (const it of items) { const s = listeningSubtype(it); (out[s] ??= []).push(...it.questions.map((q) => q.id)); }
  return out;
}

/** 小リング/学習カウントの分母 = 学習集合(模試専用を除外)。学習だけで100%に届く。 */
export function ringItemIdsFor(level: Level, category: Category): string[] {
  if (category === 'moji_goi' || category === 'bunpou') return itemsFor(level, category).map((i) => i.id);
  if (category === 'dokkai') return readingItemsFor(level).flatMap((r) => r.questions.map((q) => q.id));
  return listeningItemsFor(level).flatMap((l) => l.questions.map((q) => q.id));
}
/** 大リング(到達度/合格)の分母 = 学習＋模試(全項目)。模試を受けて初めて満ちる。 */
export function allItemIdsFor(level: Level, category: Category): string[] {
  if (category === 'moji_goi' || category === 'bunpou') return wordsOf(level, category).map((i) => i.id);
  if (category === 'dokkai') return READING.filter((i) => i.level === level).flatMap((r) => r.questions.map((q) => q.id));
  return LISTENING.filter((i) => i.level === level).flatMap((l) => l.questions.map((q) => q.id));
}

// --- JFT-Basic 知識スコープ = A1+A2 = N5+N4(統合・レベル選択なし)。N3は上積み(介護)で範囲外。 ---
const JFT_LEVELS: Level[] = ['N5', 'N4'];
// JFTの bunpou 区分は JLPT の「文法」ではなく「会話と表現」＝場面に適切な表現を選ぶ(JFT本番準拠)。
const JFT_EXPR_IDS = () => JFT_EXPRESSION.map((e) => e.id);
/** JFT学習集合(小リング分母)。文字語彙=N5+N4の語彙、会話表現(bunpou)=会話と表現バンク、読解聴解=N5+N4。 */
export function jftItemIdsFor(category: Category): string[] {
  if (category === 'bunpou') return JFT_EXPR_IDS();
  return JFT_LEVELS.flatMap((lv) => ringItemIdsFor(lv, category));
}
/** JFT到達度の分母。bunpou=会話と表現バンク、他=N5+N4の学習＋模試。 */
export function allJftItemIdsFor(category: Category): string[] {
  if (category === 'bunpou') return JFT_EXPR_IDS();
  return JFT_LEVELS.flatMap((lv) => allItemIdsFor(lv, category));
}

/** JFT難易度帯タグ(itemId → A1/A2.1/A2.2)。level＋頻度から自作(クリーン・いろどり非使用)。 */
export const JFT_BANDS = jftBandsJson as Record<string, 'A1' | 'A2.1' | 'A2.2'>;

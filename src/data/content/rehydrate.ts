// app/src/data/content/rehydrate.ts — 新フォーマット(content/)→旧shape(*BANK/READING/...)へ再構成する純関数。
// consumerを変えないため旧フィールド名(explain/explainNe/reason/reasonNe/subtype/level/daimon)を厳密に復元する。
import { canonicalProblemId, mapProblemIds } from './problemIds';
import { UPPER_MOCK_PATH } from './upperMockCatalog';

type Any = Record<string, any>;
// pool='mock'(模試専用プール=通常学習に出さない初見文)は wantMock で学習バンクと分離する。
const filesByDaimon = (files: Record<string, Any>, daimon: string, wantMock = false): Any[] =>
  Object.entries(files).filter(([path, file]) => path.startsWith('problems/') && file.daimon === daimon
    && ((file.pool === 'mock') === wantMock)
    && ((file.level !== 'N1' && file.level !== 'N2') || path.startsWith('problems/released/')))
    .map(([, file]) => file);
const stripI18n = (o: Any): Any => { const { i18n, ...rest } = o; return rest; };
// i18n の各言語(ja以外)から field を集めて {lang: value} を作る(汎用)。無い言語は入れない。
// これで大問対訳は「content に i18n.<lang> がある言語」を自動で全部拾う=言語追加はコード改修不要。
const byLang = (i18n: Any, field: string): Record<string, any> => {
  const o: Record<string, any> = {};
  for (const l of Object.keys(i18n ?? {})) { if (l === 'ja') continue; const v = i18n[l]?.[field]; if (v != null) o[l] = v; }
  return o;
};
const synonymTranslations = (i18n: Any) => ({
  sentenceTr: byLang(i18n, 'sentence'),
  answerTr: byLang(i18n, 'answer'),
  choicesTr: byLang(i18n, 'choices'),
});
function upperChoiceTranslations(daimon: string, i18n: Any) {
  switch (daimon) {
    case 'context':
    case 'grammar_form':
    case 'word_formation':
      return { promptTr: byLang(i18n, 'prompt') };
    case 'synonym':
      return synonymTranslations(i18n);
    case 'usage':
      return { answerTr: byLang(i18n, 'answer') };
    case 'order':
      return { orderSentence: i18n?.ja?.explain, explainTr: byLang(i18n, 'explain') };
    default:
      return {};
  }
}
function bankItems(files: Record<string, Any>, daimon: string, map: (it: Any, level: string) => Any, wantMock = false): Any[] {
  const out: Any[] = [];
  for (const f of filesByDaimon(files, daimon, wantMock)) {
    for (const it of f.items) out.push(map(mapProblemIds(it, canonicalProblemId), f.level));
  }
  return out;
}
// 設問: i18n.ja.explain を旧 explain(必須string)へ戻す。
const restoreQ = (q: Any): Any => { const { i18n, ...rest } = q; return { ...rest, explain: i18n?.ja?.explain ?? '' }; };

export function rehydrateBanks(files: Record<string, Any>) {
  const released = files['upper/released.json']?.files as Any[] | undefined;
  const reservations = files[UPPER_MOCK_PATH]?.reserved;
  const reserved = new Set<string>(Array.isArray(reservations) ? reservations : []);
  const upper = (released ?? []).filter((file) => file.level === 'N1' || file.level === 'N2')
    .map((file): Any => ({ ...file, items: (file.items as Any[]).filter((item) => !reserved.has(canonicalProblemId(item.id))) }));
  const UPPER_CHOICE_BANK = upper
    .filter((file) => ['kanji_read', 'orthography', 'word_formation', 'context', 'synonym', 'usage', 'grammar_form', 'order'].includes(file.daimon))
    .flatMap((file) => file.items.map((item: Any) => ({
      ...stripI18n(item), id: canonicalProblemId(item.id), level: file.level, daimon: file.daimon,
      ...upperChoiceTranslations(file.daimon, item.i18n),
    })));
  const withReleased = { ...files, ...Object.fromEntries(upper.map((file) =>
    [`problems/released/${file.daimon}_${file.level}.json`, file])) };
  // 学習後に表示する本文の意味。読み・字形そのものには翻訳を持たせない。
  const krMap = (it: Any, level: string) => ({ ...stripI18n(it), level, daimon: 'kanji_read', sentenceTr: it.i18n && byLang(it.i18n, 'sentence') });
  const KANJI_READ_BANK = bankItems(files, 'kanji_read', krMap);              // 学習(通常)
  const KANJI_READ_MOCK = bankItems(files, 'kanji_read', krMap, true);        // 模試専用プール(初見)
  const ogMap = (it: Any, level: string) => ({ ...stripI18n(it), level, sentenceTr: it.i18n && byLang(it.i18n, 'sentence') });
  const ORTHOGRAPHY_BANK = bankItems(files, 'orthography', ogMap);           // 学習(通常)
  const ORTHOGRAPHY_MOCK = bankItems(files, 'orthography', ogMap, true);     // 模試専用プール(初見)
  // 文脈規定は本文対訳(i18n.en/ne.prompt=空所を答えで埋めた完成文の訳)を回答後に表示。解説は廃止(2026-09-02)。
  const cxMap = (it: Any, level: string) => ({ ...stripI18n(it), level, promptTr: byLang(it.i18n, 'prompt') });
  const CONTEXT_BANK = bankItems(files, 'context', cxMap);
  const CONTEXT_MOCK = bankItems(files, 'context', cxMap, true); // 模試専用プール(初見)
  // 言い換え(synonym): 解説は廃止。回答後の復習用に本文/答え/選択肢の対訳(en/ne)を復元(2026-09)。choicesEn/Ne は content の choices と同順。
  const syMap = (it: Any, level: string) => ({ ...stripI18n(it), level, ...synonymTranslations(it.i18n) });
  const SYNONYM_BANK = bankItems(files, 'synonym', syMap);              // 学習(通常)
  const SYNONYM_MOCK = bankItems(files, 'synonym', syMap, true);        // 模試専用プール(初見)
  // 全大問が「大問×レベル=1ファイル」構成(content/problems/<section>/<daimon>_<level>.json)。
  // 分割ファイルの item は level/daimon を持たない(ファイルヘッダ側にある)ので、ここで復元して
  // BankUnit(data/daimon.ts)が要る shape に揃える。pointId/ambiguous は item 側に入っている。
  // 文脈規定は moji_goi/context_*.json のみ、文章の文法は passage_grammar_*.json のセット形式で持つ。
  const BANK_DAIMON = ['usage', 'grammar_form', 'order'] as const;
  const KNOWLEDGE_BANK = BANK_DAIMON.flatMap((daimon) =>
    // order(文の組み立て)=「正しい文(ja)＋母語の意味(en/ne)」を i18n.{lang}.explain から復元。
    // 用法(usage)=回答後に「正解の文の意味(en/ne)」を i18n.{lang}.answer から復元(誤答は訳さない=2026-09)。
    // 穴埋め(grammar_form)=回答後に「完成文の意味(en/ne)」を i18n.{lang}.prompt から復元(選択肢=文法パーツは訳さない=2026-09)。
    bankItems(files, daimon, (it, level) => ({ ...stripI18n(it), level, daimon, explain: it.i18n?.ja?.explain, explainTr: byLang(it.i18n, 'explain'), answerTr: byLang(it.i18n, 'answer'), promptTr: byLang(it.i18n, 'prompt') })));
  // 用法(⑤)の模試専用プール(初見)。学習の KNOWLEDGE_BANK からは pool='mock' が除外されるので別に取り出す。
  const USAGE_MOCK = bankItems(files, 'usage', (it, level) => ({ ...stripI18n(it), level, daimon: 'usage', explain: it.i18n?.ja?.explain, explainTr: byLang(it.i18n, 'explain'), answerTr: byLang(it.i18n, 'answer') }), true);
  // 文法形式判断(⑥)の模試専用プール(初見)。学習の KNOWLEDGE_BANK からは pool='mock' が除外されるので別に取り出す。
  const GRAMMAR_FORM_MOCK = bankItems(files, 'grammar_form', (it, level) => ({ ...stripI18n(it), level, daimon: 'grammar_form', explain: it.i18n?.ja?.explain, explainTr: byLang(it.i18n, 'explain') }), true);
  // 組み立て(⑦)の模試専用プール(初見)。学習の KNOWLEDGE_BANK からは pool='mock' が除外されるので別に取り出す。回答後表示の正しい文は i18n.ja.explain から復元(学習の order と同じ)。
  const ORDER_MOCK = bankItems(files, 'order', (it, level) => ({ ...stripI18n(it), level, daimon: 'order', explain: it.i18n?.ja?.explain, explainTr: byLang(it.i18n, 'explain') }), true);

  const READING_SUBTYPES = ['naiyou_tan', 'naiyou_chu', 'choubun', 'tougou_dokkai', 'shuchou', 'joho'];
  const LISTENING_SUBTYPES = ['kadai', 'point', 'gaiyou', 'hatsuwa', 'sokuji', 'tougou_choukai'];
  // 本文/設問の対訳は言語キー付きで持つ(id→lang→…)。content に i18n.<lang> がある言語を全部拾う=言語追加はコード改修不要。
  const PASSAGE_TRANS: Record<string, Record<string, string[]>> = {};
  // 設問・選択肢の訳(内容理解のみ)。key=設問id → lang → { q, choices[](元の順序) }。回答後に母語/英語で表示。
  const Q_TRANS: Record<string, Record<string, { q: string; choices: string[] }>> = {};
  const putPassage = (id: string, i18n: Any) => {
    for (const l of Object.keys(i18n ?? {})) { if (l === 'ja') continue; const b = i18n[l]?.body; if (b) (PASSAGE_TRANS[id] ??= {})[l] = b; }
  };
  // mode: 'q'=設問文が要る(内容理解)/'qOrC'=q か choices があれば(聴解・発話含む)/'cOnly'=選択肢だけ(文章の文法・q='')
  const putQ = (qid: string, qi18n: Any, mode: 'q' | 'qOrC' | 'cOnly') => {
    for (const l of Object.keys(qi18n ?? {})) {
      if (l === 'ja') continue; const e = qi18n[l]; if (!e) continue;
      const ok = mode === 'q' ? e.q != null : mode === 'cOnly' ? e.choices != null : (e.q != null || e.choices != null);
      if (ok) (Q_TRANS[qid] ??= {})[l] = { q: e.q ?? '', choices: e.choices ?? [] };
    }
  };
  const readingMap = (st: string) => (it: Any, level: string) => {
    const { i18n, questions, ...rest } = it;
    putPassage(it.id, i18n);
    for (const q of (questions ?? [])) putQ(q.id, q.i18n, 'q');
    return { ...rest, level, subtype: st, questions: (questions ?? []).map(restoreQ) };
  };
  const READING = READING_SUBTYPES.flatMap((st) => bankItems(withReleased, st, readingMap(st)));
  // 読解4大問(⑨〜⑫)の模試専用プール(初見)。翻訳/ルビは後日OTAバッチ。同じ readingMap を通すので将来の ne/en も自動捕捉。
  const READING_MOCK = READING_SUBTYPES.flatMap((st) => bankItems(files, st, readingMap(st), true));
  // 聴解も読解と同型: 台本訳=i18n.{lang}.body(行配列)→PASSAGE_TRANS / 設問訳=設問i18n.{lang}.{q,choices}→Q_TRANS。回答後に表示(課題理解2026-09-02)。
  const listeningMap = (st: string) => (it: Any, level: string) => {
    const { i18n, questions, ...rest } = it;
    putPassage(it.id, i18n);
    // 発話表現(hatsuwa)は設問文qが無く選択肢だけ訳す→q無しでも choices があれば載せる。
    const restored = (questions ?? []).map((q: Any) => {
      putQ(q.id, q.i18n, 'qOrC');
      return restoreQ(q);
    });
    return { ...rest, level, subtype: st, questions: restored };
  };
  const LISTENING = LISTENING_SUBTYPES.flatMap((st) => bankItems(withReleased, st, listeningMap(st)));
  // 聴解5大問の模試専用プール(初見)。学習と別に持ち、MockScreenが exam でのみ使う。音声(mp3)は後日TTSバッチ。
  const LISTENING_MOCK = LISTENING_SUBTYPES.flatMap((st) => bankItems(files, st, listeningMap(st), true));
  const pgMap = (it: Any, level: string) => {
    const { i18n, questions, ...rest } = it;
    putPassage(it.id, i18n); // pgセットの本文訳も PASSAGE_TRANS へ
    // 文章の文法は設問文が無い(空所【n】が設問)ので選択肢訳のみ。q='' で PassageSetPlayer の選択肢下に訳を出す。
    for (const q of (questions ?? [])) putQ(q.id, q.i18n, 'cOnly');
    const ordered = (questions ?? []).map(stripI18n)
      .sort((a: Any, b: Any) => (a.blankNo ?? Infinity) - (b.blankNo ?? Infinity));
    return { ...rest, level, questions: ordered };
  };
  const PASSAGE_GRAMMAR = bankItems(withReleased, 'passage_grammar', pgMap);
  // 文章の文法(⑧)の模試専用プール(初見)。学習セット(passageGrammarSetsFor)と別に持ち、MockScreenが exam でのみ使う。
  const PASSAGE_GRAMMAR_MOCK = bankItems(files, 'passage_grammar', pgMap, true);

  const mergeLex = (kind: string): Record<string, Any> => {
    const out: Record<string, Any> = {};
    for (const [p, f] of Object.entries(files)) if (p.startsWith('lexicon/') && (f as Any).kind === kind) Object.assign(out, (f as Any).items);
    return out;
  };
  return { UPPER_CHOICE_BANK, KANJI_READ_BANK, KANJI_READ_MOCK, ORTHOGRAPHY_BANK, ORTHOGRAPHY_MOCK, CONTEXT_BANK, CONTEXT_MOCK, SYNONYM_BANK, SYNONYM_MOCK, USAGE_MOCK, GRAMMAR_FORM_MOCK, ORDER_MOCK, KNOWLEDGE_BANK, READING, READING_MOCK, LISTENING, LISTENING_MOCK, PASSAGE_GRAMMAR, PASSAGE_GRAMMAR_MOCK, MEANING_L10N: mergeLex('meaning'), EXAMPLE_L10N: mergeLex('example'), KANJIGLOSS_L10N: mergeLex('kanjigloss'), FURIGANA_L10N: mergeLex('furigana'), VOCAB_FIX: mergeLex('vocabfix'), KANJI_FIX: mergeLex('kanjifix'), GRAMMAR_FIX: mergeLex('grammarfix'), PASSAGE_TRANS, Q_TRANS };
}

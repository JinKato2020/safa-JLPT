// 面別マスタリー統合復習 — ユニットid/大問/書き取り → 面(facet) 写像。
// 設計: docs/superpowers/specs/2026-08-01-unified-facet-review-design.md §3。
// 苦手度は単語×面(read/write/mean/listen/grammar)に一本化する。ここは「どのキーがどの面か」の唯一の正本。
import { KNOWLEDGE_BANK, GRAMMAR, VOCAB, UPPER_CHOICE_BANK, passageGrammarSetsFor } from '../data';
import { DICTIONARY_KANJI } from '../data/dictView';
import { JLPT_LEVELS } from '../engine/engine';

// facet(面): read=読み / write=表記(語彙)・書き取りは面に非計上(練習) / mean=意味 / listen=聞き取り /
//   grammar=文法 / form=漢字の形の弁別(似た字4択・漢字専用の面)。
export type Facet = 'read' | 'write' | 'mean' | 'listen' | 'grammar' | 'form';
export const FACETS: Facet[] = ['read', 'write', 'mean', 'listen', 'grammar', 'form'];

/** 面への反映対象。weight<1 = 補強(産出/書き取り等)＝正解時のみ控えめに底上げ・失敗で認識面を下げない。 */
export interface FacetTarget {
  itemId: string;
  facet: Facet;
  weight: number; // 1=認識(大問由来・失敗で減点), <1=補強(成功のみ)
}

// 大問(daimon) → 面。用法(usage)は「意味/用法」＝mean、組み立て(order)/文法形式/文章の文法＝grammar(設計§3.1)。
const DAIMON_FACET: Record<string, Facet> = {
  kanji_read: 'read',
  orthography: 'write',
  word_formation: 'mean',
  context: 'mean',
  synonym: 'mean',
  usage: 'mean',
  grammar_form: 'grammar',
  order: 'grammar',
  passage_grammar: 'grammar',
};

/** 大問キー → 面ターゲット(認識・weight1)。未知の大問は空。純関数(データ非依存)。 */
export function facetsForDaimon(itemId: string, daimon: string): FacetTarget[] {
  const facet = DAIMON_FACET[daimon];
  return facet ? [{ itemId, facet, weight: 1 }] : [];
}

// ── データ索引(bare id の逆引き用・モジュール読込時に一度だけ) ──
// 語の見出し → vocabId(用法の統合先)。ふりがな括弧は除いて突き合わせる。
const FURI_PAREN = /（[^）]*）/g;
const stripFuri = (s: string) => (s || '').replace(FURI_PAREN, '');
const WORD_TO_VID = new Map<string, string>();
for (const v of VOCAB) if (!WORD_TO_VID.has(v.word)) WORD_TO_VID.set(v.word, v.id);
const GRAMMAR_ID_SET = new Set<string>(GRAMMAR.map((g) => g.id));

// 知識バンク kb-NNNNNN → { daimon, itemId }。設計§3.1 の統合:
//  用法 → 語ID(stem→vocab・意味面を語に合流) / 文法形式・組み立て → 文法pointId(文法面を文法点に合流)。
//  解決できない分(用法で語が引けない/文法でpointId欠落)は kb-id のまま(問題単位)。
interface KbResolved { daimon: string; itemId: string }
const KB_RESOLVE = new Map<string, KbResolved>();
for (const b of UPPER_CHOICE_BANK as { id: string; daimon: string; vocabId?: string; pointId?: string }[]) {
  KB_RESOLVE.set(b.id, { daimon: b.daimon, itemId: b.pointId ?? b.vocabId ?? b.id });
}
for (const b of KNOWLEDGE_BANK as { id: string; daimon: string; stem?: string; pointId?: string }[]) {
  let itemId = b.id;
  if (b.daimon === 'usage') {
    const vid = WORD_TO_VID.get(stripFuri(b.stem ?? ''));
    if (vid) itemId = vid;
  } else if (b.daimon === 'grammar_form' || b.daimon === 'order') {
    if (b.pointId && GRAMMAR_ID_SET.has(b.pointId)) itemId = b.pointId;
  }
  KB_RESOLVE.set(b.id, { daimon: b.daimon, itemId });
}
// 文章の文法(passageGrammar)の全設問id(全級)→ grammar。
const PASSAGE_Q_IDS = new Set<string>(
  JLPT_LEVELS.flatMap((lv) => passageGrammarSetsFor(lv).flatMap((s) => s.questions.map((q) => q.id))),
);
// 素id(語彙/漢字/文法の生id)判定用。bare id がこれらなら「一度触れた学習項目」＝聞き取り/私の単語帳由来。
const VOCAB_IDS = new Set<string>(VOCAB.map((v) => v.id));
const KANJI_IDS = new Set(DICTIONARY_KANJI.map((k) => k.char));
const GRAMMAR_IDS = new Set<string>(GRAMMAR.map((g) => g.id));

/**
 * 状態キー(ユニットid) → 面ターゲット列。設計§9の移行と§3の日常記録の唯一の写像。
 * - `<id>#kanji_read/#orthography/#context/#synonym` → 認識面
 * - `<id>#produce/#gbuild/#gmeaning` → 補強面(weight<1)
 * - bare `kb-NNNNNN` → バンクの daimon から面(認識)
 * - bare passageGrammar設問id → grammar(認識)
 * - bare 素id(語彙/漢字/文法) → listen(聞き取り/私の単語帳の履歴・設計§9は素id→listen)
 * - それ以外(読解/聴解長文の設問id等・スコープ外) → []
 */
export function facetsForUnit(unit: string): FacetTarget[] {
  const hash = unit.lastIndexOf('#');
  if (hash >= 0) {
    const itemId = unit.slice(0, hash);
    const suffix = unit.slice(hash + 1);
    switch (suffix) {
      case 'produce':
        return [{ itemId, facet: 'mean', weight: 0.85 }, { itemId, facet: 'read', weight: 0.6 }];
      case 'gbuild':
      case 'gmeaning':
        return [{ itemId, facet: 'grammar', weight: 0.85 }];
      // 語彙認識(受容): 語を単独提示→意味を4択。文脈が無い純粋な意味認識。mean面(weight1)を語IDへ計上。
      case 'vrecog_mean':
        return [{ itemId, facet: 'mean', weight: 1 }];
      // 語彙読み認識(受容): 語を単独提示→読みを4択(ルビ無し)。純粋な読み認識。read面(weight1)を語IDへ計上。
      case 'vrecog_read':
        return [{ itemId, facet: 'read', weight: 1 }];
      // 語彙表記認識(受容・かたち): 意味→正しい漢字表記を4択。文脈なしの綴り弁別。write面(weight1)を語IDへ計上。
      case 'vrecog_write':
        return [{ itemId, facet: 'write', weight: 1 }];
      // 漢字認識テスト(段階B①): 字を単独提示→意味/読みを4択。認識面(weight1・失敗で減点)を char へ計上。
      case 'krecog_mean':
        return [{ itemId, facet: 'mean', weight: 1 }];
      case 'krecog_read':
        return [{ itemId, facet: 'read', weight: 1 }];
      // 漢字の形の弁別テスト: 似た字4択→正しい字を選ぶ。認識面(form・weight1・失敗で減点)を char へ計上。
      case 'kdiscrim_form':
        return [{ itemId, facet: 'form', weight: 1 }];
      default:
        return facetsForDaimon(itemId, suffix);
    }
  }
  // bare id
  const kb = KB_RESOLVE.get(unit);
  if (kb) return facetsForDaimon(kb.itemId, kb.daimon); // 用法→語 / 文法→文法point へ統合(§3.1)
  if (PASSAGE_Q_IDS.has(unit)) return [{ itemId: unit, facet: 'grammar', weight: 1 }];
  if (VOCAB_IDS.has(unit) || KANJI_IDS.has(unit) || GRAMMAR_IDS.has(unit)) return [{ itemId: unit, facet: 'listen', weight: 1 }];
  return [];
}

/** ソフトnovelty重みの強さ。1回の更新倍率 = 1 + λ/(1+その形式の回答数)。λ=1 なら初回≈2倍・以後1へ。 */
export const GRAMMAR_NOVELTY_LAMBDA = 1;

/** 文法の「出題形式(daimon)」を返す。文法面に統合される3形式のみ対象、それ以外は null。
 *  novelty重み(pointId×形式の回答数)の集計キー用。gbuild/gmeaning(補強)や listen 由来は対象外(null)。 */
export function grammarFormatOf(unit: string): string | null {
  const hash = unit.lastIndexOf('#');
  if (hash >= 0) {
    const suffix = unit.slice(hash + 1);
    return DAIMON_FACET[suffix] === 'grammar' ? suffix : null;
  }
  const kb = KB_RESOLVE.get(unit);
  if (kb && DAIMON_FACET[kb.daimon] === 'grammar') return kb.daimon;
  if (PASSAGE_Q_IDS.has(unit)) return 'passage_grammar';
  return null;
}

/** 書き取り(漢字1字)の合否 → write(副 read) を底上げ(補強・成功のみ)。設計§3.3/§6。 */
export function facetsForKakitori(char: string): FacetTarget[] {
  return [{ itemId: char, facet: 'write', weight: 0.85 }, { itemId: char, facet: 'read', weight: 0.6 }];
}

/** 語レベルの聞き取り出題の記録 → listen(認識)。呼び出し側が listen 文脈と分かる時に使う(bare素idの曖昧回避)。 */
export function facetsForListen(itemId: string): FacetTarget[] {
  return [{ itemId, facet: 'listen', weight: 1 }];
}

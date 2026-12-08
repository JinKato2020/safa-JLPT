// 1文章＝複数設問の共通モデルと純関数。読解(reading.json)と文章の文法(passageGrammar.json)を統一。
// 情報検索(joho)は figure(軽量な表データ＋注記)を持ち、InfoSearchFigure が描画する。
import { shuffleChoices } from './choiceOrder';
import { isUpperLevel, type Level } from '../engine/engine';

export interface FigureTable { caption?: string; columns: string[]; rows: string[][] }
export interface FigureBadge { label?: string; value: string }
export interface FigureField { label: string; value: string }
export type FigureFlowNode =
  | { prompt: string; branches: { label: string; next: FigureFlowNode }[] }
  | { outcome: string; detail?: string };
// 情報検索の1ブロック(縦カードで描画)。type ごとに使うフィールドだけ持つ(未使用は省略)。
// route=一本道の手順、flow=条件の分岐、card=案内、notice=注意書き、table=表。
export interface FigureBlock {
  type: 'route' | 'card' | 'notice' | 'table' | 'flow';
  title?: string;          // ルート名/オプション名/イベント名/お知らせ見出し
  source?: string;         // notice: ＜〜より＞ の出所
  badges?: FigureBadge[];  // 要点チップ(route の 時間/お金 など)
  steps?: string[];        // route: 経路の各地点(順番)。edges で連結表示
  edges?: string[];        // route: steps 間の移動(例「バス 45分」)。長さ = steps.length-1
  flow?: FigureFlowNode;   // flow: 条件と分岐先、または到達する候補
  fields?: FigureField[];  // card: 曜日/時間/料金/予約 等の key:value 行
  lines?: string[];        // notice: 本文の各行(プローズ)
  table?: FigureTable;     // table: グリッド1枚
  note?: string;           // ブロック個別の※
}
export interface Figure {
  kind?: 'route' | 'poster' | 'board' | 'table'; // 図版全体の型(見出し装飾用・任意)
  header?: string;   // 図版全体の見出し(掲示板名/大学名など)
  intro?: string;    // お知らせ文(段落)
  blocks?: FigureBlock[];  // 新モデル(縦カード)。これがあれば優先描画
  tables?: FigureTable[];  // 後方互換(旧 figure)。blocks が無い時に描画
  notes?: string[];  // 図版全体の※注記
  footer?: string;   // 連絡先など
}
export interface PassageBlock { title?: string; body: string; format?: string }
export interface StudyTargets { targetId?: string; vocabId?: string; studyVocabIds?: string[]; evidence?: string[] }
export interface SetQuestion extends StudyTargets { id: string; q?: string; blankNo?: number; sourceIndices?: number[]; choices: string[]; answerIndex: number; pointId?: string; metricExcluded?: boolean; pointer?: string; explain?: string; notes?: readonly string[] }
export interface PassageGrade { id: string; correct: boolean; picked: number }
export interface PassageSet {
  id: string;
  level: Level;
  kind: 'reading' | 'passage_grammar';
  subtype?: string;
  passages: PassageBlock[];
  questions: SetQuestion[];
  table?: Record<string, string | number>[]; // 旧・情報検索テーブル(後方互換。新規は figure を使う)
  figure?: Figure;                            // 情報検索の図表(表1枚以上＋注記)
}

interface ReadingRaw {
  id: string; level: string; subtype?: string; format?: string; title?: string; body?: string;
  questions: SetQuestion[];
  table?: Record<string, string | number>[];
  figure?: Figure;
}

export function readingTableFigure(body: string): Figure | undefined {
  const blocks: FigureBlock[] = [];
  let text: string[] = [];
  let table: string[][] = [];
  const flushText = () => { if (text.length) { blocks.push({ type: 'notice', lines: text }); text = []; } };
  const flushTable = () => {
    if (!table.length) return;
    const [columns, ...rows] = table;
    blocks.push({ type: 'table', table: { columns, rows } });
    table = [];
  };
  for (const line of body.split('\n')) {
    if (line.startsWith('|') && line.endsWith('|')) {
      flushText();
      const cells = line.slice(1, -1).split('|').map((cell) => cell.trim());
      if (!cells.every((cell) => /^:?-+:?$/.test(cell))) table.push(cells);
    } else {
      flushTable();
      if (line.trim()) text.push(line);
    }
  }
  flushTable();
  flushText();
  return blocks.some((block) => block.type === 'table') ? { blocks } : undefined;
}

/** reading.json の1エントリを PassageSet に写像（データ改変なし）。情報検索は figure/table と設問の解説も持ち越す。 */
export function readingToSet(p: ReadingRaw): PassageSet {
  const level = p.level as Level;
  const figure = p.figure ?? (isUpperLevel(level) && p.subtype === 'joho' ? readingTableFigure(p.body ?? '') : undefined);
  return {
    id: p.id,
    level,
    kind: 'reading',
    subtype: p.subtype,
    passages: [{ title: p.title, body: p.body ?? '', format: p.format }],
    questions: p.questions.map((q) => ({ ...q })),
    ...(figure ? { figure } : {}),
    ...(p.table ? { table: p.table } : {}),
  };
}

/** 出題時に一度だけ並べ替え、このセットを採点と見直しにも使う。 */
export function presentPassageSet(set: PassageSet): PassageSet {
  return {
    ...set,
    questions: set.questions.map((q) => {
      const note = q.notes?.[q.answerIndex];
      const explain = q.explain || (note?.startsWith('正答：') ? note.slice('正答：'.length).trim() : undefined);
      return { ...q, ...(explain ? { explain } : {}), ...shuffleChoices(q.choices, q.answerIndex) };
    }),
  };
}

/** 一括採点。answers[i]=選択index or null。全問回答済みで allAnswered。 */
export function gradeSet(answers: (number | null)[], questions: SetQuestion[]): { allAnswered: boolean; correct: boolean[]; correctCount: number } {
  const allAnswered = questions.length > 0 && answers.length === questions.length && answers.every((a) => a !== null);
  const correct = questions.map((q, i) => answers[i] === q.answerIndex);
  const correctCount = correct.filter(Boolean).length;
  return { allAnswered, correct, correctCount };
}

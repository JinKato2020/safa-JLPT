import StudyChoiceList from './StudyChoiceList';
import StudyPrompt from './StudyPrompt';
import { StudySceneBanner, useStudyColors, useStudyScroll } from './StudyPresentation';
// 1文章＋全設問を一括提示→各問回答(正誤は出さない)→全問回答で一括採点(色付け)＋quizAnswer記録→「次へ」待機。
// 読解・文章の文法・模試で共用。ルビは同級以上のみ(rubyNeeded)。解説なし。pointIdある問は＋my単語帳。
// テーブル型(情報検索)は別コンポーネントにルーティング。
import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';

import RubyText from './RubyText';
import { InfoSearchFigure } from './InfoSearchFigure';
import { rubyNeeded } from '../data';
import { useAppState, useAppActions } from '../store/store';
import { type PassageGrade, type PassageSet, type Figure } from '../quiz/passageSet';
import { distinctStudyRefs, passageStudyRefs } from '../data/answerStudy';
import AnswerStudyPanel from './AnswerStudyPanel';
import { PASSAGE_TRANS, Q_TRANS } from '../data';
import { useSimpleMode, spacing, radius, type as ty, type ThemeColors } from '../theme';
import { useT, meaningL1, pickTr } from '../i18n';
import AnswerFooter from './AnswerFooter';
import { isUpperLevel } from '../engine/engine';

// 旧・情報検索テーブル(Record<列,値>[])を figure(表1枚)へ変換する後方互換ヘルパ。新形式は figure を直接持つ。
function tableToFigure(rows: Record<string, string | number>[]): Figure {
  const columns = rows.length ? Object.keys(rows[0]) : [];
  return { tables: [{ columns, rows: rows.map((r) => columns.map((col) => String(r[col] ?? ''))) }] };
}

export default function PassageSetPlayer({ set, isLast, onNext, onGraded, mock }: { set: PassageSet; isLast: boolean; onNext: () => void; onGraded?: (results: PassageGrade[]) => void; mock?: boolean }) {
  const state = useAppState();
  const { quizAnswer } = useAppActions();
  const c = useStudyColors(!mock);
  const scrollRef = useStudyScroll(set.id);
  const simple = useSimpleMode();
  const showBanner = !mock && !simple;
  const s = useMemo(() => makeStyles(c), [c]);
  const t = useT();
  const rubyGate = (run: string) => rubyNeeded(run, state.settings.level);
  const [answers, setAnswers] = useState<(number | null)[]>(() => set.questions.map(() => null));
  const recorded = useRef(false);
  const [showTrans, setShowTrans] = useState(false);

  // 情報検索(図表主体)問題か判別。新形式は figure、旧形式は table を持つ。
  const isInfoSearch = !!set.figure || (!!set.table && set.table.length > 0);

  // 情報検索は全級 InfoSearchFigure へルーティング(N5/N4/N3 共通・画像なしの軽量図表描画)。
  if (isInfoSearch) {
    const q0 = set.questions[0];
    const fig: Figure = set.figure ?? tableToFigure(set.table!);
    return (
      <InfoSearchFigure
        level={set.level}
        title={set.passages[0]?.title ?? ''}
        situation={isUpperLevel(set.level) && set.figure?.blocks ? '' : (set.passages[0]?.body ?? '')}
        figure={fig}
        question={q0?.q ?? ''}
        choices={q0?.choices ?? []}
        answer={q0?.answerIndex ?? 0}
        explain={q0?.explain ?? ''}
        rubyGate={rubyGate}
        isLast={isLast}
        mock={mock}
        studyRefs={!mock && q0 ? passageStudyRefs(set, q0) : []}
        onGraded={(correct, picked) => { if (q0) { quizAnswer(q0.id, correct); onGraded?.([{ id: q0.id, correct, picked }]); } }}
        onNext={onNext}
      />
    );
  }

  // 全問回答したら答え合わせ(採点)。※模試中は自動採点せず「次へ」で確定する(それまで何度でも選び直せる)。
  const allAnswered = answers.length > 0 && answers.every((a) => a !== null);
  const revealed = allAnswered && !mock; // 練習=全問回答で採点表示＆ロック / 模試=「次へ」までロックしない(選び直し可)
  // 模試中は正誤・解説・訳を出さない(採点記録はする)。最後に「解答・解説」でまとめて表示。
  const showFeedback = revealed;
  const pointers = set.kind === 'reading' ? set.questions.flatMap((q) => q.pointer ? [q.pointer] : []) : [];
  const l1 = meaningL1(state.settings); // 母語コード。大問対訳を l1 でピック(無ければ英語)
  const trans = pickTr(l1, PASSAGE_TRANS[set.id]); // 本文ごとの訳(無ければundefined)
  const qtr = (qid: string) => pickTr(l1, Q_TRANS[qid]); // 設問・選択肢の訳(内容理解のみ・設問id→その言語の{q,choices})
  const hasTrans = !!trans || set.questions.some((q) => qtr(q.id)); // 訳トグルを出すか

  // 一括採点＝各設問の正誤を1回だけ記録（冪等）。呼び出し元(模試等)の集計も同時に1回だけ発火。
  const gradeAndRecord = () => {
    if (recorded.current) return;
    recorded.current = true;
    const results = set.questions.map((q, i) => answers[i] === q.answerIndex);
    set.questions.forEach((q, i) => quizAnswer(q.id, results[i]));
    onGraded?.(set.questions.map((q, i) => ({ id: q.id, correct: results[i], picked: answers[i]! })));
  };
  // 練習: 全問回答した瞬間に自動採点(採点後ロック・色付け)。模試は revealed=false ゆえ発火せず、確定は「次へ」で。
  useEffect(() => { if (revealed) gradeAndRecord(); }, [revealed]); // eslint-disable-line react-hooks/exhaustive-deps
  const handleNext = () => { gradeAndRecord(); onNext(); }; // 模試も練習も「次へ」で確実に採点(冪等)してから進む

  // 採点(全問回答)前はいつでも選び直せる（間違いに後から気付いた時のため／再タップで別の選択肢に変更）。採点後は変更不可。
  const pick = (qi: number, choiceIdx: number) => {
    if (revealed) return;
    setAnswers((a) => { const n = [...a]; n[qi] = choiceIdx; return n; });
  };

  return (
    <View style={{ flex: 1 }}>
    <ScrollView ref={scrollRef} contentContainerStyle={[s.body, showBanner && s.bodyWithBanner]}>
      {showBanner && <StudySceneBanner />}
      {set.passages.map((p, pi) => (
        <StudyPrompt key={pi} study={!mock}>
          {p.format ? <Text style={s.fmtTag}>{p.format}</Text> : null}
          {p.title ? <RubyText text={p.title} style={s.passageTitle} rubyStyle={s.rubyS} rubyGate={rubyGate} /> : null}
          <View style={s.passageBodyWrap}>
            {p.body.split('\n').map((line, i) => (line ? <RubyText key={i} text={line} style={s.passageBody} rubyStyle={s.rubyS} rubyGate={rubyGate} exactTargets={pointers} hitStyle={s.passageUnderline} /> : <View key={i} style={s.blankLine} />))}
          </View>
          {showFeedback && showTrans && trans?.[pi] ? <Text style={s.transTxt}>{trans[pi]}</Text> : null}
        </StudyPrompt>
      ))}

      {showFeedback && hasTrans ? (
        <Pressable style={s.transBtn} onPress={() => setShowTrans((v) => !v)}>
          <Text style={s.transBtnTxt}>{showTrans ? t('passage.hideTrans') : t('passage.showTrans')}</Text>
        </Pressable>
      ) : null}

      {set.questions.map((q, qi) => {
        const picked = answers[qi];
        return (
          <View key={q.id} style={s.qBlock}>
            <Text style={s.qLabel}>{q.blankNo != null ? t('passage.blankLabel', { n: q.blankNo }) : t('passage.qLabel', { n: qi + 1 })}</Text>
            {q.q ? <RubyText text={q.q} style={s.qText} rubyStyle={s.rubyS} rubyGate={rubyGate} /> : null}
            {showFeedback && showTrans && qtr(q.id)?.q ? <Text style={s.qTrans}>{qtr(q.id)!.q}</Text> : null}
            <StudyChoiceList study={!mock} choices={q.choices} selectedIndex={picked}
              answerIndex={q.answerIndex} revealed={revealed} onSelect={(ci) => pick(qi, ci)}
              renderChoice={(ch, ci, textStyle) => {
                const ctr = showFeedback && showTrans ? qtr(q.id)?.choices[q.sourceIndices?.[ci] ?? ci] : undefined;
                return <><RubyText text={ch} style={textStyle} rubyStyle={s.rubyS} rubyGate={rubyGate} />{ctr ? <Text style={s.choiceTrans}>{ctr}</Text> : null}</>;
              }} />
            {showFeedback && q.explain ? (
              <View style={s.explainBox}>
                <Text style={s.explainLabel}>{t('passage.explainLabel')}</Text>
                <Text style={s.explainTxt}>{q.explain}</Text>
              </View>
            ) : null}
            {/* 解説は難所(指示語・理由)のみ。それ以外は本文/設問/選択肢の母語・英語訳で理解を助ける。 */}
          </View>
        );
      })}

      {revealed && (
        <AnswerStudyPanel refs={distinctStudyRefs([
          ...set.questions.filter((q, i) => answers[i] !== q.answerIndex),
          ...set.questions,
        ].flatMap((q) => passageStudyRefs(set, q))).slice(0, set.kind === 'reading' ? 3 : undefined)}
          incorrect={set.questions.some((q, i) => answers[i] !== q.answerIndex)} />
      )}
      {!allAnswered && <Text style={s.hint}>{t('passage.hint')}</Text>}
    </ScrollView>
    {allAnswered && <AnswerFooter study={!mock} onNext={handleNext} nextKind={isLast ? 'result' : 'next'} />}
    </View>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  bodyWithBanner: { paddingTop: 0 },
  body: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.lg, gap: spacing.md },
  fmtTag: { fontSize: ty.tiny, fontWeight: '800', color: c.mute, letterSpacing: 1 },
  passageTitle: { fontSize: ty.h2, fontWeight: '800', color: c.ink },
  passageBodyWrap: { gap: 2 },
  passageBody: { fontSize: ty.body, color: c.ink2, lineHeight: 26 },
  passageUnderline: { textDecorationLine: 'underline' },
  blankLine: { height: spacing.sm },
  rubyS: { fontSize: 10, color: c.mute },
  transTxt: { fontSize: ty.small, color: c.ink2, lineHeight: 22, marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: c.line },
  qTrans: { fontSize: ty.small, color: c.ink2, lineHeight: 20, marginTop: 4 },
  choiceTrans: { fontSize: ty.small, color: c.ink2, marginTop: 3 },
  explainBox: { marginTop: spacing.sm, padding: spacing.sm, backgroundColor: c.bgSoft, borderRadius: radius.md, borderLeftWidth: 3, borderLeftColor: c.blue },
  explainLabel: { fontSize: ty.small, fontWeight: '700', color: c.blueDark, marginBottom: 2 },
  explainTxt: { fontSize: ty.small, color: c.ink, lineHeight: 21 },
  transBtn: { alignSelf: 'flex-start', backgroundColor: c.bgSoft, borderRadius: radius.md, borderWidth: 1, borderColor: c.line, paddingVertical: 6, paddingHorizontal: spacing.md, marginTop: -spacing.xs },
  transBtnTxt: { fontSize: ty.small, fontWeight: '700', color: c.blueDark },
  qBlock: { gap: spacing.sm },
  qLabel: { fontSize: ty.small, fontWeight: '800', color: c.blueDark },
  qText: { fontSize: ty.body, color: c.ink },
  hint: { fontSize: ty.tiny, color: c.faint, textAlign: 'center' },
});

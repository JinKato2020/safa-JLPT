import { passageStudyAttempts } from '../data/answerStudy';
import StudyLayout from '../components/StudyLayout';
import { useStudyColors } from '../components/StudyPresentation';
// 文章の文法(大問⑧・セット形式)。1文章＋5設問(空欄5〜9)を PassageSetPlayer に一括提示(本文+全設問→一括採点)。
// 旧知識バンク(passage_grammar daimon)から passageGrammar.json(セット形式)へ移行(Task 5・daimon.tsのBANKからは除外済)。
import { useEffect, useMemo, useState } from 'react';
import { Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { spacing, radius, type as ty, type ThemeColors } from '../theme';
import { useAppState } from '../store/store';
import { useT, meaningL1 } from '../i18n';
import { progressSnapshot } from '../store/selectors';
import AfterStudyReward from '../components/AfterStudyReward';
import { walletPoints } from '../store/wallet';
import { resolveStudiedWords, type StudiedQuestion } from '../data/studiedWords';

import DevIdPicker from '../components/DevIdPicker';
import type { RootStackParamList } from '../navigation/types';
import { passageGrammarSetsFor } from '../data';
import PassageSetPlayer from '../components/PassageSetPlayer';
import { presentPassageQuestions, studyPassageKey, type PassageSet } from '../quiz/passageSet';
import { sample } from '../quiz/quiz';
import { effectiveP } from '../engine/engine';
import { useSessionGate } from '../pro/useSessionGate';
import LimitReachedSheet from '../pro/LimitReachedSheet';

const SESSION_SETS = 3;

export default function PassageGrammarScreen() {
  const nav = useNavigation();
  // 1日の回数ゲート(共通)。GATING_ENABLED=false の間は素通りする。
  const gate = useSessionGate();
  const [gateAllowed, setGateAllowed] = useState<boolean | null>(null);
  useEffect(() => { setGateAllowed(gate.begin()); }, []); // 画面に入った時に1回だけ
  const route = useRoute<RouteProp<RootStackParamList, 'PassageGrammar'>>();
  const state = useAppState();
  const c = useStudyColors();
  const s = useMemo(() => makeStyles(c), [c]);
  const t = useT();

  const [sets, setSets] = useState<PassageSet[]>(() => {
    const now = Date.now();
    const all = passageGrammarSetsFor(state.settings.level);
    // 未習得(未回答 or p<0.6)の設問を含むセットを優先→カバー率が確実に進みリングが満ちる。
    const needy = all.filter((set) => set.questions.some((q) => { const st = state.items[q.id]; return !st || effectiveP(st, now) < 0.6; }));
    const rest = all.filter((set) => !needy.includes(set));
    const picked = [...sample(needy, SESSION_SETS), ...sample(rest, SESSION_SETS)].slice(0, SESSION_SETS);
    return picked.flatMap(presentPassageQuestions);
  });
  const [idx, setIdx] = useState(0);
  const [reviewList, setReviewList] = useState<StudiedQuestion[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false); // 開発用: 問題IDタップで同じ大問の全問へジャンプ
  const [before] = useState(() => progressSnapshot(state, Date.now()));
  const [walletStart] = useState(() => walletPoints(state));

  const set = sets[idx];

  // 【開発用】文章の文法の全問へジャンプ。開発ビルド or バージョン7回タップで解禁した端末のみ。
  const devTools = __DEV__ || state.settings.devToolsUnlocked === true;
  const devSets = useMemo(() => (devTools ? passageGrammarSetsFor(state.settings.level).flatMap(presentPassageQuestions) : []), [devTools, state.settings.level]);
  const devIds = useMemo(() => devSets.map(studyPassageKey), [devSets]);
  const jumpTo = (id: string) => {
    const pos = devSets.findIndex((st) => studyPassageKey(st) === id);
    if (pos < 0) return;
    setSets(devSets);
    setIdx(pos);
    setPickerOpen(false);
  };

  if (gateAllowed === null) return null;
  if (!gateAllowed) return <LimitReachedSheet onClose={() => nav.goBack()} />;

  if (!set) {
    const answered = reviewList.length;
    const correct = reviewList.filter((q) => q.correct).length;
    const after = progressSnapshot(state, Date.now());
    const studiedRefs = reviewList.flatMap((q) => (q.studyRefs ?? []).map((ref) => ({ ref, correct: q.correct, q })));
    return (
      <SafeAreaView style={s.c}>
        <ScrollView contentContainerStyle={s.doneBody}>
          <AfterStudyReward
            words={resolveStudiedWords(studiedRefs, meaningL1(state.settings))}
            reviewList={reviewList}
            shellsEarned={Math.max(0, walletPoints(state) - walletStart)}
            scored={after.touched - before.touched}
            accuracy={answered ? Math.round((correct / answered) * 100) : 0}
            correct={correct}
            total={answered}
            mode="passage_grammar"
          />
          <Pressable style={s.cta} onPress={() => nav.goBack()}>
            <Text style={s.ctaTxt}>{t('reading.backToHome')}</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <StudyLayout scrollable={false} current={idx + 1} total={sets.length} title={route.params?.title} id={studyPassageKey(set)} onClose={() => nav.goBack()} onPressId={devTools ? () => setPickerOpen(true) : undefined} onReport={() => (nav.navigate as (n: string, p?: Record<string, unknown>) => void)('BugReport', { itemId: studyPassageKey(set), level: state.settings.level, daimon: route.params?.title, screen: 'PassageGrammar' })} reportA11y={t('bug.report')} >
      {devTools ? <DevIdPicker visible={pickerOpen} ids={devIds} currentId={studyPassageKey(set)} onPick={jumpTo} onClose={() => setPickerOpen(false)} /> : null}
      <PassageSetPlayer key={studyPassageKey(set)} set={set} isLast={idx + 1 >= sets.length} onNext={() => setIdx((i) => i + 1)}
        onGraded={(results) => setReviewList((list) => [...list, ...passageStudyAttempts(set, results)])} />
    </StudyLayout>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  c: { flex: 1, backgroundColor: c.bg },
  doneBody: { padding: spacing.xl, gap: spacing.sm, alignItems: 'center', flexGrow: 1, justifyContent: 'center' },
  cta: { backgroundColor: c.blue, borderRadius: radius.lg, padding: spacing.md, alignItems: 'center', marginTop: spacing.xs },
  ctaTxt: { color: '#ffffff', fontSize: ty.body, fontWeight: '800' },
});

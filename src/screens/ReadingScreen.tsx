import { passageStudyAttempts } from '../data/answerStudy';
import StudyLayout from '../components/StudyLayout';
import { useStudyColors } from '../components/StudyPresentation';
// ミニ読解。お知らせ/メール/メモ等の本文を読み、4択で自動採点(重み3=mini)→読解リング点灯。
// 1パッセージ=1セットとして PassageSetPlayer に一括提示(本文+全設問→一括採点)。掲示板§4(読解)。
import { useEffect, useMemo, useState } from 'react';
import { Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { spacing, radius, type as ty, type ThemeColors } from '../theme';
import { useAppState } from '../store/store';
import { useT } from '../i18n';
import { progressSnapshot } from '../store/selectors';
import AfterStudyReward from '../components/AfterStudyReward';
import { useStudyXpStart } from '../components/StudyGrowthCard';
import { walletPoints } from '../store/wallet';
import type { StudiedQuestion } from '../data/studiedWords';

import DevIdPicker from '../components/DevIdPicker';
import { readingItemsFor, readingItemsForSub } from '../data';
import PassageSetPlayer from '../components/PassageSetPlayer';
import { presentPassageSet, readingToSet, type PassageSet } from '../quiz/passageSet';
import type { RootStackParamList } from '../navigation/types';
import { sample } from '../quiz/quiz';
import { effectiveP } from '../engine/engine';
import { useSessionGate } from '../pro/useSessionGate';
import LimitReachedSheet from '../pro/LimitReachedSheet';

const SESSION_PASSAGES = 3;

export default function ReadingScreen() {
  const nav = useNavigation();
  // 1日の回数ゲート(共通)。GATING_ENABLED=false の間は素通りする。
  const gate = useSessionGate();
  const [gateAllowed, setGateAllowed] = useState<boolean | null>(null);
  useEffect(() => { setGateAllowed(gate.begin()); }, []); // 画面に入った時に1回だけ
  const state = useAppState();
  const c = useStudyColors();
  const s = useMemo(() => makeStyles(c), [c]);
  const t = useT();

  const route = useRoute<RouteProp<RootStackParamList, 'Reading'>>();
  const sub = route.params?.subtype;

  const [sets, setSets] = useState<PassageSet[]>(() => {
    const now = Date.now();
    const all = sub ? readingItemsForSub(state.settings.level, sub) : readingItemsFor(state.settings.level);
    // 未習得(未回答 or p<0.6)の設問を含むパッセージを優先→カバー率が確実に進みリングが満ちる。
    const needy = all.filter((p) => p.questions.some((q) => { const st = state.items[q.id]; return !st || effectiveP(st, now) < 0.6; }));
    const rest = all.filter((p) => !needy.includes(p));
    const passages = [...sample(needy, SESSION_PASSAGES), ...sample(rest, SESSION_PASSAGES)].slice(0, SESSION_PASSAGES);
    return passages.map((p) => presentPassageSet(readingToSet(p)));
  });
  const [idx, setIdx] = useState(0);
  const [reviewList, setReviewList] = useState<StudiedQuestion[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false); // 開発用: 問題IDタップで同じ大問の全問へジャンプ
  const [before] = useState(() => progressSnapshot(state, Date.now()));
  const [walletStart] = useState(() => walletPoints(state));
  const xpStart = useStudyXpStart();

  const set = sets[idx];

  // 【開発用】同じ大問(小区分 sub。無い時=読解全体)の全問へジャンプ。開発ビルド or バージョン7回タップで解禁した端末のみ。
  const devTools = __DEV__ || state.settings.devToolsUnlocked === true;
  const devSets = useMemo(
    () => (devTools ? (sub ? readingItemsForSub(state.settings.level, sub) : readingItemsFor(state.settings.level)).map((p) => presentPassageSet(readingToSet(p))) : []),
    [devTools, sub, state.settings.level],
  );
  const devIds = useMemo(() => devSets.map((st) => st.id), [devSets]);
  const jumpTo = (id: string) => {
    const pos = devSets.findIndex((st) => st.id === id);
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
    return (
      <SafeAreaView style={s.c}>
        <ScrollView contentContainerStyle={s.doneBody}>
          <AfterStudyReward
            xpStart={xpStart}
            reviewList={reviewList}
            shellsEarned={Math.max(0, walletPoints(state) - walletStart)}
            scored={after.touched - before.touched}
            accuracy={answered ? Math.round((correct / answered) * 100) : 0}
            correct={correct}
            total={answered}
            mode="dokkai"
          />
          <Pressable style={s.cta} onPress={() => nav.goBack()}>
            <Text style={s.ctaTxt}>{t('reading.backToHome')}</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <StudyLayout scrollable={false} current={idx + 1} total={sets.length} title={route.params?.title} id={set.id} onClose={() => nav.goBack()} onPressId={devTools ? () => setPickerOpen(true) : undefined} onReport={() => (nav.navigate as (n: string, p?: Record<string, unknown>) => void)('BugReport', { itemId: set.id, level: state.settings.level, daimon: route.params?.title, screen: 'Reading' })} reportA11y={t('bug.report')} >
      {devTools ? <DevIdPicker visible={pickerOpen} ids={devIds} currentId={set.id} onPick={jumpTo} onClose={() => setPickerOpen(false)} /> : null}
      <PassageSetPlayer key={set.id} set={set} isLast={idx + 1 >= sets.length} onNext={() => setIdx((i) => i + 1)}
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

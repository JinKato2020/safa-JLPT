import StudyAudioButton from '../components/StudyAudioButton';
import { useStudyColors } from '../components/StudyPresentation';
import StudyLayout from '../components/StudyLayout';
import StudyChoiceList from '../components/StudyChoiceList';
import { StudyInstruction } from '../components/StudyPrompt';
// 聞き取りは音声四択から始め、解答後にその問題の語や例語を表示する。
import { useMemo, useState, useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { spacing, radius, type as ty, type ThemeColors } from '../theme';
import { useAppState, useAppActions } from '../store/store';
import { type SaveRef } from '../store/state';
import { progressSnapshot } from '../store/selectors';
import AfterStudyReward from '../components/AfterStudyReward';
import AnswerFooter from '../components/AnswerFooter';
import AnswerStudyPanel from '../components/AnswerStudyPanel';
import KanjiAnswerExample from '../components/KanjiAnswerExample';
import { walletPoints } from '../store/wallet';
import { resolveStudiedWords } from '../data/studiedWords';
import { levelListFor } from '../words/levelList';
import { meaningIn } from '../data';
import { useStudyAudio } from '../data/useStudyAudio';
import { pickItems, buildVocabQuiz, buildKanjiQuiz, type LQItem } from '../listening/listeningQuiz';
import { kanjiListeningPool } from '../listening/kanjiListening';
import type { RootStackParamList } from '../navigation/types';
import { useT, meaningL1 } from '../i18n';
import { useSessionGate } from '../pro/useSessionGate';
import LimitReachedSheet from '../pro/LimitReachedSheet';

type Nav = NativeStackNavigationProp<RootStackParamList>;
const COUNT = 10;

export default function ListeningQuizScreen() {
  const nav = useNavigation<Nav>();
  // 1日の回数ゲート(共通)。GATING_ENABLED=false の間は素通りする。
  const gate = useSessionGate();
  const [gateAllowed, setGateAllowed] = useState<boolean | null>(null);
  useEffect(() => { setGateAllowed(gate.begin()); }, []); // 画面に入った時に1回だけ
  const route = useRoute<RouteProp<RootStackParamList, 'ListeningQuiz'>>();
  const kind = route.params?.kind ?? 'vocab';
  const state = useAppState();
  const actions = useAppActions();
  const c = useStudyColors();
  const t = useT();
  const s = useMemo(() => makeStyles(c), [c]);
  const audio = useStudyAudio();
  const l1 = meaningL1(state.settings);
  const level = state.settings.level;

  const { questions, kanjiAnswers } = useMemo(() => {
    if (kind === 'vocab') {
      const pool: LQItem[] = (levelListFor('vocab', level) as { id: string; word: string; reading: string; meaning: string }[])
        .filter((v) => Boolean(v.reading?.trim()) && !/[～~]/.test(v.word) && v.word !== 'では')
        .map((v) => ({ id: v.id, word: v.word, reading: v.reading, meaning: (l1 && l1 !== 'en' ? meaningIn(v.id, l1) : undefined) ?? v.meaning }));
      const items = pickItems(pool, COUNT, Math.random);
      return { questions: buildVocabQuiz(items, pool, Math.random), kanjiAnswers: undefined };
    }
    const pool = kanjiListeningPool(level);
    const questions = buildKanjiQuiz(pickItems(pool, pool.length, Math.random), pool, Math.random, COUNT);
    return { questions, kanjiAnswers: new Map(pool.map((item) => [item.char, item])) };
  }, [kind, level, l1]);

  const [done, setDone] = useState(false);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [correct, setCorrect] = useState(0);
  const [before] = useState(() => progressSnapshot(state, Date.now()));
  const [walletStart] = useState(() => walletPoints(state));
  const [studiedRefs, setStudiedRefs] = useState<{ ref: SaveRef; correct: boolean }[]>([]); // この回の学習語＋正誤(終了時にまとめて私の単語帳へ)

  if (gateAllowed === null) return null;
  if (!gateAllowed) return <LimitReachedSheet onClose={() => nav.goBack()} />;

  if (questions.length === 0) {
    return (
      <SafeAreaView style={s.c} edges={['top']}>
        <View style={s.head}><Pressable onPress={() => nav.goBack()} hitSlop={12}><Text style={s.close}>×</Text></Pressable><View style={{ width: 30 }} /></View>
        <View style={s.center}><Text style={s.prompt}>{t('listening2.done_title')}</Text><Pressable style={s.cta} onPress={() => nav.goBack()}><Text style={s.ctaTxt}>{t('listening2.close')}</Text></Pressable></View>
      </SafeAreaView>
    );
  }

  if (done) {
    const after = progressSnapshot(state, Date.now());
    return (
      <SafeAreaView style={s.c} edges={['top']}>
        <View style={s.head}><View style={{ width: 30 }} /></View>
        <ScrollView contentContainerStyle={s.doneBody}>
          <AfterStudyReward
            words={resolveStudiedWords(studiedRefs, l1)}
            shellsEarned={Math.max(0, walletPoints(state) - walletStart)}
            scored={after.touched - before.touched}
            accuracy={questions.length ? Math.round((correct / questions.length) * 100) : 0}
            correct={correct}
            total={questions.length}
            mode="moji_goi"
          />
          <Pressable style={s.cta} onPress={() => nav.goBack()}><Text style={s.ctaTxt}>{t('listening2.close')}</Text></Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const q = questions[idx];
  const kanji = kanjiAnswers?.get(q.answerId);
  const ref: SaveRef | undefined = kanji ? { type: 'kanji', id: kanji.id }
    : kind === 'vocab' ? { type: 'vocab', id: q.answerId } : undefined;
  const onPick = (i: number) => {
    if (picked !== null) return;
    setPicked(i);
    const ok = i === q.answerIndex;
    if (ok) setCorrect((n) => n + 1);
    actions.quizAnswer(q.answerId, ok);
    if (ref) setStudiedRefs((prev) => [...prev, { ref, correct: ok }]);
  };
  const advance = () => {
    void audio.stop();
    if (idx + 1 >= questions.length) { setDone(true); return; }
    setIdx((i) => i + 1);
    setPicked(null);
  };

  return (
    <StudyLayout title={t('cards.listening')} current={idx + 1} total={questions.length} onClose={() => nav.goBack()}
      footer={picked !== null ? <AnswerFooter study correct={picked === q.answerIndex} onNext={advance} nextKind={idx + 1 >= questions.length ? 'finish' : 'next'} /> : null}>
        <StudyInstruction>{t(kind === 'vocab' ? 'listening2.prompt_vocab' : 'listening2.prompt_kanji')}</StudyInstruction>
        <StudyAudioButton label={t('listening.play')} onPress={() => { void audio.play(q.audioReading, q.audioVocabId, q.audioChar); }} />
        <StudyChoiceList choices={q.choices} selectedIndex={picked} answerIndex={q.answerIndex} revealed={picked !== null} onSelect={onPick} layout={kind === 'kanji' ? 'grid' : 'list'} />
        {picked !== null && kanji && (
          <KanjiAnswerExample word={kanji.bound ? kanji.char : kanji.word} reading={q.audioReading}
            onOpen={() => nav.navigate('KanjiDetail', { char: kanji.char })} />
        )}
        {picked !== null && ref?.type === 'vocab' && (
          <AnswerStudyPanel key={ref.id} refs={[ref]} incorrect={picked !== q.answerIndex} beforeAudio={audio.stop} />
        )}
    </StudyLayout>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    c: { flex: 1, backgroundColor: c.bg },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
    close: { fontSize: 30, color: c.mute, fontWeight: '700' },
    doneBody: { padding: spacing.xl, gap: spacing.sm, alignItems: 'center', flexGrow: 1, justifyContent: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
    prompt: { fontSize: ty.body, fontWeight: '700', color: c.ink, textAlign: 'center' },
    cta: { backgroundColor: c.blue, borderRadius: radius.lg, paddingVertical: spacing.md, alignItems: 'center', marginTop: spacing.sm, width: '100%' },
    ctaTxt: { color: '#fff', fontSize: ty.h2, fontWeight: '800' },
  });

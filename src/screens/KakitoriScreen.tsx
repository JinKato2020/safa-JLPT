// 級別の書き取りは問題から始め、字ごとに採点と任意のお手本を表示する。
import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Platform, ScrollView, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { spacing, radius, type as ty, type ThemeColors } from '../theme';
import { useStudyColors, studyPaper, StudySceneBanner } from '../components/StudyPresentation';
import StudyGrowthCard, { useStudyXpStart } from '../components/StudyGrowthCard';
import { useAppState, useAppActions } from '../store/store';
import { kanjiListFor, kanjiInfo } from '../kakitori/list';
import { kakitoriReadingLine } from '../kakitori/prompt';
import { kanjiPracticeReadings, kanjiPracticeRepresentative } from '../kanji/kanjiPractice';
import { kanjiGlossIn, meaningIn } from '../data';
import { dictionaryItemById } from '../data/dictView';
import { romajiOf, KANA_ROWS, kanaRowChars } from '../words/kana';
import { buildEngineHtml } from '../kakitori/engineHtml';
import { fetchCharData, hasCharData } from '../kakitori/charData';
import { scoreForMistakes } from '../kakitori/scoring';
import { kakitoriDueToday } from '../kakitori/srs';
import { kakitoriDrillQueue } from '../kakitori/queue';
import levelReadings from '../data/dict/kanjiLevelReadings.json';
import { useStudyAudio } from '../data/useStudyAudio';
import { vocabIdForWord } from '../words/vocabIndex';
import type { RootStackParamList } from '../navigation/types';
import type { Level } from '../engine/engine';
import { useT, meaningL1 } from '../i18n';
import { useSessionGate } from '../pro/useSessionGate';
import LimitReachedSheet from '../pro/LimitReachedSheet';
import { sendEvent } from '../telemetry/telemetry';

const STEP_KEYS = ['kakitori.step_trace', 'kakitori.step_guided', 'kakitori.step_recall'];
const SET_SIZE = 5;
const KOME_SIDE = 64; // お手本の米マスセルの一辺(px)。

function exampleWord(char: string, level: Level): string {
  const arr = (levelReadings as unknown as Record<string, Array<{ examples?: [string, string][] }>>)[char];
  const ex = arr?.find((r) => r.examples && r.examples.length)?.examples?.[0];
  if (!ex) {
    const rep = kanjiPracticeRepresentative(char, level);
    return rep?.word ? rep.word + '（' + rep.reading + '）' : '';
  }
  return ex[0] + '（' + ex[1] + '）';
}
function dayOf(now: number): string { const d = new Date(now); const m = String(d.getMonth() + 1).padStart(2, '0'); const day = String(d.getDate()).padStart(2, '0'); return `${d.getFullYear()}-${m}-${day}`; }

// お手本の文字を「米マス(格子＋枠)」の中に表示する小セル。書き取りキャンバスと同じ見た目でお手本を示す。
// 縦横の中心線＋2本の対角線(＝米)を薄く敷き、枠(border)で囲う。
function KomeCell({ ch, s }: { ch: string; s: ReturnType<typeof makeStyles> }) {
  return (
    <View style={s.komeCell}>
      <View style={s.komeLineV} />
      <View style={s.komeLineH} />
      <View style={[s.komeDiag, s.komeDiag1]} />
      <View style={[s.komeDiag, s.komeDiag2]} />
      <Text style={s.komeChar}>{ch}</Text>
    </View>
  );
}

export default function KakitoriScreen() {
  const nav = useNavigation();
  // 1日の回数ゲート(共通)。GATING_ENABLED=false の間は素通りする。
  const gate = useSessionGate();
  const [gateAllowed, setGateAllowed] = useState<boolean | null>(null);
  useEffect(() => { setGateAllowed(gate.begin()); }, []); // 画面に入った時に1回だけ
  const route = useRoute<RouteProp<RootStackParamList, 'Kakitori'>>();
  const state = useAppState();
  const { recordKakitori } = useAppActions();
  const xpStart = useStudyXpStart();
  const c = useStudyColors();
  const t = useT();
  const s = makeStyles(c);
  const { width } = useWindowDimensions();
  const canvasSize = Math.min(280, Math.max(160, width - spacing.lg * 2));
  const webRef = useRef<WebView>(null);
  const html = useMemo(() => buildEngineHtml(), []);

  const level = (route.params?.level ?? state.settings.level) as Level;
  const mode = route.params?.mode ?? 'drill';
  const script = route.params?.script ?? 'kanji'; // kanji / hiragana / katakana
  const isKana = script !== 'kanji';
  const singleChar = route.params?.char;
  // 仮名: 練習する行(あ〜ぱ)。漢字では未使用。chars useMemo より前に宣言する。
  const [rowKey, setRowKey] = useState('a');
  // 復習キューはセッション開始時のスナップショットで固定する。
  // mastering中に state.kakitori が変わっても due リストを揺らさない(idxズレ防止)。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const chars = useMemo(() => {
    if (singleChar) return [singleChar];
    // 仮名=選んだ行の文字だけ。漢字=級別リストをSRSキューで先頭5字ずつ。
    if (isKana) return kanaRowChars(script as 'hiragana' | 'katakana', rowKey);
    const source = kanjiListFor(level).filter(hasCharData);
    if (mode === 'review') {
      const inLevel = new Set(source);
      const due = kakitoriDueToday(state.kakitori, dayOf(Date.now())).filter((ch) => inLevel.has(ch));
      return (due.length ? due : source).slice(0, SET_SIZE);
    }
    return kakitoriDrillQueue(state.kakitori, source, dayOf(Date.now())).slice(0, SET_SIZE);
  }, [mode, level, script, rowKey]);

  const grid = 'kome' as const; // お手本/キャンバスとも米マスに固定(選択UIは廃止・ユーザー要望)。
  const speed = state.settings.kakitoriSpeed ?? 'normal';
  const audio = useStudyAudio();
  const free = Boolean(singleChar);
  const [freeStep, setFreeStepState] = useState(0);
  const readyRef = useRef(false);
  const canvasRef = useRef({ attempt: 0, canGrade: false });
  const completedCount = useRef(0);
  const ended = useRef(false);
  const [idx, setIdx] = useState(0);
  const [feedback, setFeedback] = useState<number | 'model' | null>(null);
  const [showingModel, setShowingModel] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const done = !free && idx >= chars.length;
  const char = idx < chars.length ? chars[idx] : '';
  const info = char ? kanjiInfo(char) : undefined;
  const rep = !isKana && !free && char ? kanjiPracticeRepresentative(char, level) : undefined;
  const maskedWord = rep?.word.includes(char) ? rep.word.split(char).join('□') : undefined;
  const reading = isKana ? romajiOf(char) :
    maskedWord && rep && feedback === null ? maskedWord + '（' + rep.reading + '）' : kakitoriReadingLine(char);
  const l1 = meaningL1(state.settings);
  const exampleId = rep?.word ? vocabIdForWord(rep.word, rep.reading) : null;
  const exampleGloss = maskedWord && rep && rep.word !== char
    ? kanjiGlossIn(rep.word, l1, rep.reading)
      || (exampleId ? meaningIn(exampleId, l1) || dictionaryItemById(exampleId)?.meaning : undefined)
      || kanjiPracticeReadings(char, level).flatMap((row) => row.examples)
        .find((row) => row.word === rep.word && row.reading === rep.reading)?.gloss
    : undefined;
  const meaning = isKana ? t(script === 'hiragana' ? 'common.hiragana' : 'common.katakana')
    : exampleGloss || meaningIn(char, l1) || info?.meaning || '';
  const effStep = free ? freeStep : showingModel ? 0 : 2;
  const practice = free || showingModel;
  const answerVisible = free ? effStep !== 2 : feedback !== null;
  const example = !isKana && answerVisible
    ? rep?.word ? rep.word + '（' + rep.reading + '）' : exampleWord(char, level)
    : '';
  const stars = char ? (state.kakitori?.[char]?.stars ?? 0) : 0;

  const inject = (code: string, attempt = canvasRef.current.attempt) => {
    webRef.current?.injectJavaScript(`try{${code}}catch(e){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify({type:'error',attempt:${attempt}}))}; true;`);
  };

  // 書き切ったら少し見せてから青線を自動クリア＝同じ段の練習を続けられる(自動前進はしない/ユーザー要望)。
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelReset = () => { if (resetTimer.current) { clearTimeout(resetTimer.current); resetTimer.current = null; } };
  const scheduleReset = () => { cancelReset(); resetTimer.current = setTimeout(() => { resetTimer.current = null; if (readyRef.current) inject('KW.clear()'); }, 700); };
  useEffect(() => () => {
    cancelReset();
    readyRef.current = false;
    canvasRef.current.attempt++;
  }, []);

  // 指定字をロード→現モードで開始。字形データはRNが取得しWebViewへ注入。
  const loadChar = async (ch: string, st: number, drawFreely: boolean) => {
    if (!ch || !readyRef.current) return;
    cancelReset(); // 別の字/段へ移る時は保留中の自動クリアを取り消す(次字を消さない)。
    const attempt = canvasRef.current.attempt + 1;
    canvasRef.current = { attempt, canGrade: !drawFreely && feedback === null };
    setLoading(true); setError(false);
    try {
      const data = await fetchCharData(ch);
      if (canvasRef.current.attempt !== attempt) return;
      const setup = `KW.setColors(${JSON.stringify({ stroke: c.ink, outline: c.line, grid: c.mute, highlight: c.green })}); KW.setGrid(${JSON.stringify(grid)}); KW.setSpeed(${JSON.stringify(speed)}); KW.load(${JSON.stringify(ch)}, ${JSON.stringify(data)});`;
      const start = drawFreely ? 'KW.setFreeStep' : 'KW.setStep';
      inject(`${setup}${start}(${st},${attempt});`, attempt);
    } catch {
      if (canvasRef.current.attempt !== attempt) return;
      setLoading(false);
      setError(true);
    }
  };

  useEffect(() => { if (readyRef.current && !done) void loadChar(char, effStep, practice); }, [char, effStep, practice, speed]);

  const speakReading = (ch: string): string => {
    const r = kakitoriReadingLine(ch);
    if (r) return r.split('・')[0].replace(/[（）]/g, '');
    const info = kanjiInfo(ch);            // 読み欠けは kanji.json の音/訓 先頭へフォールバック
    const on = (info?.on ?? '').split('、')[0].split('・')[0];
    const kun = (info?.kun ?? '').split('、')[0].split('.')[0];
    return on || kun || '';
  };
  // 音声は「漢字聞き取り」と同一: playVocab(配信mp3) → playKanjiRep(kanji/<字>.mp3) → TTSフォールバック(自然読み)。
  const speak = () => {
    if (isKana) { void audio.play(char); return; }
    const spokenExample = rep ?? kanjiPracticeRepresentative(char, level);
    const vocabId = spokenExample ? vocabIdForWord(spokenExample.word, spokenExample.reading) : null;
    void audio.play(spokenExample?.reading || speakReading(char), vocabId, char);
  };

  const leaveChar = () => {
    void audio.stop();
    cancelReset();
    canvasRef.current = { attempt: canvasRef.current.attempt + 1, canGrade: false };
    setFeedback(null);
    setShowingModel(false);
    setLoading(true);
  };
  const advance = () => {
    if (free || ended.current) return;
    leaveChar();
    setIdx(idx + 1);
    if (idx + 1 === chars.length) {
      ended.current = true;
      if (completedCount.current && state.settings.telemetry !== false) {
        void sendEvent('session_complete', { mode: 'kakitori', scored: completedCount.current, sessionId: route.key }, level);
      }
    }
  };
  const chooseKanaRow = (key: string) => {
    if (key === rowKey) return;
    leaveChar();
    completedCount.current = 0;
    setIdx(0);
    setRowKey(key);
  };
  const showModel = () => {
    if (loading || error || !readyRef.current) return;
    if (practice) { inject('KW.showAnswer()'); return; }
    canvasRef.current.canGrade = false;
    setFeedback((value) => value ?? 'model');
    setShowingModel(true);
  };

  const onMessage = (e: WebViewMessageEvent) => {
    let m: { type?: string; mistakes?: number; attempt?: number };
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === 'ready') { readyRef.current = true; if (!done) void loadChar(char, effStep, practice); return; }
    if (m.attempt !== canvasRef.current.attempt) return;
    if (m.type === 'started') { setLoading(false); return; }
    if (m.type === 'error') { setLoading(false); setError(true); return; }
    if (m.type === 'mistake') { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); return; }
    // 自由練習(なぞり/見て書く/見ないで)の完了: 記録も前進もせず、青線だけ自動リセット＝続けて練習可。
    if (m.type === 'freeComplete') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      scheduleReset();
      return;
    }
    if (m.type === 'complete') {
      if (!canvasRef.current.canGrade || !char) return;
      canvasRef.current.canGrade = false;
      const score = scoreForMistakes(m.mistakes ?? 0);
      completedCount.current++;
      setFeedback(score);
      recordKakitori(char, 3, score, { skipped: false, now: Date.now() });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
  };

  if (gateAllowed === null) return null;
  if (!gateAllowed) return <LimitReachedSheet onClose={() => nav.goBack()} />;

  if (Platform.OS === 'web') {
    return (
      <SafeAreaView style={s.c} edges={['top', 'bottom']}>
        <View style={s.center}><Text style={s.doneEmoji}>✍️</Text><Text style={s.doneTxt}>{t('kakitori.web_only')}</Text>
          <Pressable style={s.doneBtn} onPress={() => nav.goBack()}><Text style={s.doneBtnTxt}>{t('kakitori.clear')}</Text></Pressable></View>
      </SafeAreaView>
    );
  }
  if (done) {
    return (
      <SafeAreaView style={s.c} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={[s.center, s.doneContent]}>
          <Text style={s.doneEmoji}>🎉</Text><Text style={s.doneTxt}>{t('learntestsession.done_title')}</Text>
          <StudyGrowthCard start={xpStart} />
          <Pressable accessibilityRole="button" style={s.doneBtn} onPress={() => nav.goBack()}><Text style={s.doneBtnTxt}>{t('learntestsession.back_home')}</Text></Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.c} edges={['top', 'bottom']}>
      <View style={s.head}>
        <Pressable onPress={() => nav.goBack()} hitSlop={12}><Text style={s.close}>×</Text></Pressable>
        <Text style={s.count}>{idx + 1} / {chars.length}</Text>
        <Text style={s.stars}>{'★'.repeat(stars)}{'☆'.repeat(3 - stars)}</Text>
      </View>
      <ScrollView style={s.scroll} contentContainerStyle={s.body} stickyHeaderIndices={[isKana && !singleChar ? 2 : 1]}>
        <View><StudySceneBanner inset={0} /></View>
        {isKana && !singleChar && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.rowSel}>
            {KANA_ROWS.map((r) => (
              <Pressable key={r.key} onPress={() => chooseKanaRow(r.key)} style={[s.rowChip, rowKey === r.key && s.rowChipOn]}>
                <Text style={[s.rowChipTxt, rowKey === r.key && s.rowChipTxtOn]}>{r.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        <View style={s.infoSticky}>
          <View style={s.infoCard}>
            <View style={s.infoRow}>
              <View testID="kakitori-reading" style={s.infoReadings}>
                {reading.split('・').map((part, i) => <Text key={i} style={s.infoReading}>{i > 0 ? '・' : ''}{part}</Text>)}
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t('worddrill.listen')} style={s.audioButton} onPress={speak}>
                <Ionicons name="headset-outline" size={26} color={c.blue} />
              </Pressable>
            </View>
            <View style={s.infoRow}>
              <KomeCell ch={answerVisible ? char : '？'} s={s} />
              <Text testID="kakitori-meaning" style={s.infoMeaning}>{!answerVisible && char ? meaning.split(char).join('□') : meaning}</Text>
            </View>
            {example !== '' && <Text style={s.infoExample}>{example}</Text>}
            {typeof feedback === 'number' && <Text testID="kakitori-score" accessibilityLiveRegion="polite" style={s.score}>{t('kakitori.score', { n: feedback })}</Text>}
          </View>
        </View>

        {free && (
          <View style={s.dots}>
            {[0, 1, 2].map((i) => (
              <Pressable key={i} style={s.dotWrap} onPress={() => setFreeStepState(i)} hitSlop={6}>
                <View style={[s.dot, i === effStep && s.dotOn]} />
                <Text style={[s.dotLabel, i === effStep && s.dotLabelOn]}>{t(STEP_KEYS[i])}</Text>
              </Pressable>
            ))}
          </View>
        )}

        <View testID="kakitori-canvas" style={[s.canvas, { width: canvasSize, height: canvasSize }]}>
          <WebView ref={webRef} originWhitelist={['*']} source={{ html }} onMessage={onMessage}
            style={s.web} scrollEnabled={false} javaScriptEnabled domStorageEnabled />
          {loading && <View style={s.loader}><ActivityIndicator color={c.blue} /><Text style={s.loaderTxt}>{t('kakitori.loading_char')}</Text></View>}
          {error && <View style={s.loader}><Text style={s.loaderTxt}>{t('kakitori.load_error')}</Text>
            <Pressable style={s.doneBtn} onPress={() => { void loadChar(char, effStep, practice); }}><Text style={s.doneBtnTxt}>{t('kakitori.retry')}</Text></Pressable></View>}
        </View>

        {(practice || feedback === null) && (
          <View style={s.toolbar}>
            {free && effStep !== 2 && (
              <Pressable accessibilityRole="button" onPress={showModel} style={s.tool}><Text style={s.toolTxt}>{t('kakitori.show_model')}</Text></Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={() => { void loadChar(char, effStep, practice); }} style={s.tool}><Text style={s.toolTxt}>{t('kakitori.clear')}</Text></Pressable>
          </View>
        )}

      </ScrollView>
      {!free && (
        <View style={s.actions}>
          {feedback === null && <Pressable accessibilityRole="button" style={[s.actBtn, s.actGhost]} onPress={advance}>
            <Text style={s.actGhostTxt}>{t('kakitori.skip')}</Text>
          </Pressable>}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: loading || error }} disabled={loading || error}
            style={[s.actBtn, s.actGhost, (loading || error) && s.actDisabled]} onPress={showModel}>
            <Text style={s.actGhostTxt}>{t('kakitori.show_model')}</Text>
          </Pressable>
          <Pressable testID="kakitori-next-fixed" accessibilityRole="button" accessibilityState={{ disabled: feedback === null }}
            disabled={feedback === null} style={[s.actBtn, s.actPrimary, feedback === null && s.actDisabled]} onPress={advance}>
            <Text style={s.actPrimaryTxt}>{t(idx + 1 === chars.length ? 'answer.finish' : 'kakitori.next')}</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  c: { flex: 1, backgroundColor: c.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  doneContent: { flex: undefined, flexGrow: 1, padding: spacing.lg },
  doneEmoji: { fontSize: 56 }, doneTxt: { fontSize: ty.h2, fontWeight: '800', color: c.ink, textAlign: 'center' },
  doneBtn: { marginTop: spacing.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.xl, borderRadius: radius.md, backgroundColor: c.blue },
  doneBtnTxt: { color: '#fff', fontWeight: '800', fontSize: ty.body },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  close: { fontSize: 30, color: c.mute, fontWeight: '700' }, count: { fontSize: ty.small, fontWeight: '700', color: c.mute },
  stars: { fontSize: ty.h2, color: c.amber, letterSpacing: 2 },
  scroll: { flex: 1 },
  body: { paddingBottom: spacing.md },
  rowSel: { paddingVertical: spacing.xs, paddingHorizontal: spacing.lg },
  rowChip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, marginRight: 6 },
  rowChipOn: { borderColor: c.blue, backgroundColor: c.blueLight },
  rowChipTxt: { fontSize: ty.body, fontWeight: '800', color: c.ink2 },
  rowChipTxtOn: { color: c.blueDark },
  infoSticky: { backgroundColor: c.bg, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  infoCard: { ...studyPaper(c), padding: spacing.sm + 4, gap: spacing.sm },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  infoReadings: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  audioButton: { width: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  // お手本の米マスセル(枠＋縦横中心線＋2本の対角線)。文字はセル中央に重ねる。
  komeCell: { width: KOME_SIDE, height: KOME_SIDE, borderRadius: 6, borderWidth: 1.5, borderColor: c.line, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  komeLineV: { position: 'absolute', left: KOME_SIDE / 2 - 0.5, top: 0, bottom: 0, width: 1, backgroundColor: c.mute, opacity: 0.4 },
  komeLineH: { position: 'absolute', top: KOME_SIDE / 2 - 0.5, left: 0, right: 0, height: 1, backgroundColor: c.mute, opacity: 0.4 },
  komeDiag: { position: 'absolute', left: KOME_SIDE / 2 - 0.5, top: (KOME_SIDE - 91) / 2, width: 1, height: 91, backgroundColor: c.mute, opacity: 0.28 },
  komeDiag1: { transform: [{ rotate: '45deg' }] },
  komeDiag2: { transform: [{ rotate: '-45deg' }] },
  komeChar: { fontSize: 38, fontWeight: '800', color: c.ink },
  infoReading: { fontSize: 20, lineHeight: 29, fontWeight: '800', color: c.blueDark },
  infoMeaning: { flex: 1, fontSize: 17, lineHeight: 25, fontWeight: '700', color: c.ink },
  infoExample: { fontSize: ty.small, lineHeight: 18, color: c.mute },
  score: { fontSize: ty.body, fontWeight: '800', color: c.green },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xl, marginTop: spacing.md },
  dotWrap: { alignItems: 'center', gap: 4 }, dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: c.line },
  dotOn: { backgroundColor: c.blue }, dotLabel: { fontSize: ty.small, color: c.mute }, dotLabelOn: { color: c.blue, fontWeight: '800' },
  canvas: { alignSelf: 'center', borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, overflow: 'hidden', marginTop: spacing.md },
  web: { flex: 1, backgroundColor: 'transparent' },
  loader: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, backgroundColor: c.surface },
  loaderTxt: { fontSize: ty.small, color: c.mute },
  toolbar: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md, paddingHorizontal: spacing.lg },
  tool: { paddingVertical: spacing.xs, paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: c.bgSoft, borderWidth: 1, borderColor: c.line },
  toolTxt: { fontSize: ty.small, fontWeight: '700', color: c.ink },
  actions: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.surface },
  actBtn: { flex: 1, minHeight: 48, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  actGhost: { backgroundColor: c.bgSoft, borderWidth: 1, borderColor: c.line }, actGhostTxt: { textAlign: 'center', fontSize: ty.body, fontWeight: '800', color: c.mute },
  actPrimary: { flex: 2, backgroundColor: c.blue }, actPrimaryTxt: { textAlign: 'center', fontSize: ty.body, fontWeight: '800', color: '#fff' },
  actDisabled: { opacity: 0.5 },
});

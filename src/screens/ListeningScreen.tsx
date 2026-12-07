import StudyAudioButton from '../components/StudyAudioButton';
import { useStudyColors } from '../components/StudyPresentation';
import StudyLayout from '../components/StudyLayout';
import StudyChoiceList from '../components/StudyChoiceList';
import StudyPrompt from '../components/StudyPrompt';
// ミニ聴解。会話/独話の音声(Google TTS生成)を聞いて4択で自動採点(重み3)→聴解リング点灯。
// スクリプトは既定で隠す(本物の聴解)。解答後に表示＋解説。採点は quizAnswer(設問id) 流用。掲示板§4(聴解)。
import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, ActivityIndicator, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { Audio, type AVPlaybackStatus } from 'expo-av';
import * as Speech from 'expo-speech';
import { spacing, radius, type as ty, type ThemeColors } from '../theme';
import { useAppState, useAppActions } from '../store/store';
import { useT, meaningL1, pickTr, useUiLang } from '../i18n';
import { progressSnapshot } from '../store/selectors';
import AfterStudyReward from '../components/AfterStudyReward';
import { useStudyXpStart } from '../components/StudyGrowthCard';
import type { StudiedQuestion } from '../data/studiedWords';
import AnswerFooter from '../components/AnswerFooter';
import AnswerStudyPanel, { VocabularyNotesPanel } from '../components/AnswerStudyPanel';
import { contextStudyRefs, distinctStudyRefs, listeningVocabNotes } from '../data/answerStudy';
import { walletPoints } from '../store/wallet';

import DevIdPicker from '../components/DevIdPicker';
import RubyText from '../components/RubyText';
import Slider from '../components/Slider';
import { listeningItemsFor, listeningItemsForSub, listeningSubtype, rubyNeeded, PASSAGE_TRANS, Q_TRANS, type ListeningItem } from '../data';
import { practicePool } from '../listening/pool';
import { formatListeningScript, listeningUtterances } from '../listening/utterances';
import { presentListeningClip } from '../listening/presentation';
import type { RootStackParamList } from '../navigation/types';
import { listeningSource } from '../data/listeningAudio';
import { illustSource } from '../data/listeningImage';
import { sample, reinsertForRelearn } from '../quiz/quiz';
import { gradeSet } from '../quiz/passageSet';
import { effectiveP, isUpperLevel } from '../engine/engine';

const SESSION_CLIPS = 3;
const RELEARN_GAP = 2;
const MAX_STEPS = 24;

export default function ListeningScreen() {
  const nav = useNavigation();
  const state = useAppState();
  const { quizAnswer, setSettings } = useAppActions();
  const c = useStudyColors();
  const s = useMemo(() => makeStyles(c), [c]);
  const t = useT();
  // ルビ(ふりがな)は自レベル以上の漢字だけに出す(読解・単語と同じレベルゲート)。共通仕様§3。
  const rubyGate = (run: string) => rubyNeeded(run, state.settings.level);
  const route = useRoute<RouteProp<RootStackParamList, 'Listening'>>();
  const subtype = route.params?.subtype; // 学習タブの小区分から来た場合はその区分だけ出題

  const [steps, setSteps] = useState<ListeningItem[]>(() => {
    const now = Date.now();
    const rawAll = subtype ? listeningItemsForSub(state.settings.level, subtype) : listeningItemsFor(state.settings.level);
    // ID帯で出題プールを制御: 模試帯(0701-)除外／予備帯(0501-)は一般帯を一巡したら解放。§src/listening/pool.ts
    const all = practicePool(rawAll, (qid) => !!state.items[qid]);
    // 未習得(未回答 or p<0.6)の設問を含むクリップを優先→カバー率が確実に進みリングが満ちる。
    const needy = all.filter((cl) => cl.questions.some((q) => { const st = state.items[q.id]; return !st || effectiveP(st, now) < 0.6; }));
    const rest = all.filter((cl) => !needy.includes(cl));
    const clips = [...sample(needy, SESSION_CLIPS), ...sample(rest, SESSION_CLIPS)].slice(0, SESSION_CLIPS);
    // 1クリップ＝1ページ。その音声の全設問をまとめて持つ。
    // 通常はテキスト4択をシャッフル。発話/即時(audioChoices)は選択肢が音声で順番に流れるため、番号と一致させるべくシャッフルしない。
    return clips.map((clip) => presentListeningClip(clip));
  });
  const [idx, setIdx] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false); // 開発用: 問題IDタップで同じ大問の全問へジャンプ
  const [picked, setPicked] = useState<(number | null)[]>([]); // 現クリップの設問ごとの選択(qIndex→choiceIndex)
  const [checked, setChecked] = useState(false);
  const recorded = useRef(false);
  const advancing = useRef(false);
  const [showTrans, setShowTrans] = useState(false); // 回答後の対訳(台本/設問/選択肢)トグル。区分によっては訳が無い(hasTrans=false)。
  const [answered, setAnswered] = useState(0);
  const [studyAttempts, setStudyAttempts] = useState<StudiedQuestion[]>([]);
  const [correct, setCorrect] = useState(0);
  const [before] = useState(() => progressSnapshot(state, Date.now()));
  const [walletStart] = useState(() => walletPoints(state));
  const xpStart = useStudyXpStart();
  const [showScript, setShowScript] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speechError, setSpeechError] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const speaking = useRef(false);
  const playGen = useRef(0); // 再生の世代。新しいタップ/停止で+1し、進行中の古い再生を無効化(2度押しの音重なり防止)。

  useEffect(() => {
    Audio.setAudioModeAsync({ playsInSilentModeIOS: true }).catch(() => undefined);
    return () => {
      playGen.current++;
      soundRef.current?.unloadAsync().catch(() => undefined);
      if (speaking.current) void Speech.stop().catch(() => undefined);
    };
  }, []);

  // 聴解音声の取得方式: 配信(都度ストリーミング)/一括DL(オフライン)。未設定→download(従来挙動)。
  const stream = state.settings.listeningAudioMode === 'stream';

  // 音声は「問題ごとに再生時オンデマンドDL＋キャッシュ」。事前一括DLゲートは出さない。

  // 発話表現イラスト: 問題表示時にオンデマンドDL→キャッシュ(同梱しない)。
  const [imgUri, setImgUri] = useState<string | null>(null);
  useEffect(() => {
    const clip = steps[idx];
    if (!clip?.illust) { setImgUri(null); return; }
    let alive = true;
    setImgUri(null);
    illustSource(clip.illust).then((u) => { if (alive) setImgUri(u); }).catch(() => undefined);
    return () => { alive = false; };
  }, [idx, steps]);

  const step = steps[idx];
  const uiLang = useUiLang();
  const notesLang = uiLang === 'ja' ? 'ja' : meaningL1(state.settings);
  const vocabNotes = useMemo(() => step ? listeningVocabNotes(step, notesLang) : [], [step, notesLang]);

  const stopSound = async () => {
    playGen.current++; // 進行中の再生(まだsoundRefに入っていない読込中のものも含む)を無効化
    const sound = soundRef.current;
    soundRef.current = null;
    if (speaking.current) {
      speaking.current = false;
      await Speech.stop().catch(() => undefined);
    }
    if (sound) await sound.unloadAsync().catch(() => undefined);
    setPlaying(false);
  };

  // 【開発用】同じ大問(小区分)の全問リストと、任意IDへのジャンプ。開発ビルド or バージョン7回タップで解禁した端末のみ。
  const devTools = __DEV__ || state.settings.devToolsUnlocked === true;
  const devSub = subtype ?? (step ? listeningSubtype(step) : undefined);
  const devList = useMemo(
    () => (devTools ? (devSub ? listeningItemsForSub(state.settings.level, devSub) : listeningItemsFor(state.settings.level)) : []),
    [devTools, devSub, state.settings.level],
  );
  const devSteps = useMemo(() => devList.map((clip) => presentListeningClip(clip)), [devList]);
  const devIds = useMemo(() => devSteps.map((clip) => clip.id), [devSteps]);
  const resetAnswers = () => {
    recorded.current = false;
    setPicked([]);
    setChecked(false);
    setShowScript(false);
    setSpeechError(false);
    setShowTrans(false);
  };
  const jumpTo = (id: string) => {
    const pos = devSteps.findIndex((candidate) => candidate.id === id);
    if (pos < 0) return;
    stopSound();
    // 一巡できるよう大問の全問を steps に載せ替え、選んだ問題へ移動(即時/発話は選択肢音声順のためシャッフルしない)。
    setSteps(devSteps);
    setIdx(pos);
    resetAnswers();
    setPickerOpen(false);
  };

  // 2度押し対策: タップの度に世代(playGen)を進め、直前の音を止めてから読み込む。読込/生成の途中で
  // 新しいタップ(または停止)が来たら、この再生は「古い」と判断して破棄する=最後に押したタップだけが鳴る。
  const play = async () => {
    if (!step) return;
    const myGen = playGen.current + 1;
    await stopSound();                 // 直前の音を停止(+世代を進めて進行中の再生を無効化)
    if (myGen !== playGen.current) return;
    setSpeechError(false);
    if (isUpperLevel(step.level) && !step.audio) {
      const voices = (await Speech.getAvailableVoicesAsync().catch(() => []))
        .filter((voice) => /^ja\b/i.test(voice.language));
      if (myGen !== playGen.current) return;
      const utterances = listeningUtterances(step);
      const rate = state.settings.listeningRate ?? 1;
      const voiceIndex = new Map<string, number>();
      const speakLine = (index: number) => {
        if (myGen !== playGen.current) return;
        const line = utterances[index];
        if (!line) { speaking.current = false; setPlaying(false); return; }
        if (!voiceIndex.has(line.speaker)) voiceIndex.set(line.speaker, voiceIndex.size);
        const voice = voices.length ? voices[(voiceIndex.get(line.speaker) ?? 0) % voices.length] : undefined;
        const fail = () => {
          if (myGen !== playGen.current) return;
          speaking.current = false;
          setPlaying(false);
          setSpeechError(true);
        };
        try {
          Speech.speak(line.text, { language: 'ja-JP', voice: voice?.identifier, rate,
            onDone: () => speakLine(index + 1), onError: fail, onStopped: fail });
        } catch { fail(); }
      };
      speaking.current = true;
      setPlaying(true);
      speakLine(0);
      return;
    }
    const src = await listeningSource(step.id, { stream });
    if (!src || myGen !== playGen.current) return; // 読込中に新しいタップ/停止→破棄
    try {
      const rate = state.settings.listeningRate ?? 1;
      // shouldCorrectPitch=速度を変えても声の高さを保つ / High=iOSのSpectralアルゴリズム(声を最も自然に引き伸ばす。0.5倍でも人声の質感を維持)
      const { sound } = await Audio.Sound.createAsync(src, { shouldPlay: true, rate, shouldCorrectPitch: true, pitchCorrectionQuality: Audio.PitchCorrectionQuality.High });
      if (myGen !== playGen.current) { sound.unloadAsync().catch(() => undefined); return; } // 生成中に新タップ→即停止して捨てる
      soundRef.current = sound;
      setPlaying(true);
      sound.setOnPlaybackStatusUpdate((st: AVPlaybackStatus) => {
        if (st.isLoaded && st.didJustFinish) setPlaying(false);
      });
    } catch {
      setPlaying(false);
    }
  };

  if (!step) {
    const after = progressSnapshot(state, Date.now());
    const reviewList = [...new Map(studyAttempts.map((attempt) => [attempt.itemId, attempt])).values()];
    return (
      <SafeAreaView style={s.c}>
        <ScrollView contentContainerStyle={s.doneBody}>
          <AfterStudyReward
            xpStart={xpStart}
            reviewList={reviewList}
            studyAttempts={studyAttempts}
            shellsEarned={Math.max(0, walletPoints(state) - walletStart)}
            scored={after.touched - before.touched}
            accuracy={answered ? Math.round((correct / answered) * 100) : 0}
            correct={correct}
            total={answered}
            mode="choukai"
          />
          <Pressable style={s.cta} onPress={() => nav.goBack()}>
            <Text style={s.ctaTxt}>{t('listening.go_home')}</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const checkTogether = step.questions.length > 1;
  const answers = step.questions.map((_, i) => picked[i] ?? null);
  const answeredCount = answers.filter((answer) => answer !== null).length;
  const allDone = answers.length > 0 && answeredCount === answers.length;
  const revealed = checkTogether ? checked : allDone;

  const recordAnswers = (selections: (number | null)[]) => {
    const result = gradeSet(selections, step.questions);
    if (recorded.current || !result.allAnswered) return;
    recorded.current = true;
    const attempts = step.questions.map((q, i): StudiedQuestion => ({
      itemId: q.id, clipTitle: step.title, script: step.script, question: q.q ?? '',
      choices: q.choices, answerIndex: q.answerIndex, explain: q.explain, picked: selections[i]!,
      correct: result.correct[i], label: q.q || step.title, studyRefs: contextStudyRefs(q, step.script, step.level),
    }));
    step.questions.forEach((q, i) => quizAnswer(q.id, result.correct[i], false, 'listening'));
    setStudyAttempts((list) => [...list, ...attempts]);
    setAnswered((n) => n + attempts.length);
    setCorrect((n) => n + result.correctCount);
  };

  const onPick = (qi: number, ci: number) => {
    if (recorded.current) return;
    setPicked((previous) => { const next = [...previous]; next[qi] = ci; return next; });
    if (!checkTogether) recordAnswers([ci]);
  };
  const checkAnswers = () => {
    if (!allDone) return;
    recordAnswers(answers);
    setChecked(true);
  };

  // クリップの全設問に答え終えたら「次へ」ボタンで手動前進(自動前進しない)。誤答があれば再挿入。
  const advance = async () => {
    if (advancing.current || !revealed) return;
    advancing.current = true;
    try {
      await stopSound();
      const anyWrong = step.questions.some((q, qi) => answers[qi] !== q.answerIndex);
      if (anyWrong && steps.length < MAX_STEPS) {
        setSteps((arr) => [...arr.slice(0, idx + 1), ...reinsertForRelearn(arr.slice(idx + 1), step, RELEARN_GAP)]);
      }
      resetAnswers();
      setIdx(idx + 1);
    } finally {
      advancing.current = false;
    }
  };

  const isAudioChoices = !!step.audioChoices; // 発話/即時=本文＋選択肢を音声で再生、画面は番号で選ぶ
  const usesDeviceVoice = isUpperLevel(step.level) && !step.audio;
  const isHatsuwa = !isAudioChoices && !!step.illust; // (旧)発話表現=イラスト＋場面文、音声なし
  const isGaiyou = listeningSubtype(step) === 'gaiyou';
  // 回答後の対訳(課題理解ほか): 台本訳=PASSAGE_TRANS[clip.id](行配列)／設問・選択肢訳=Q_TRANS[設問id]。ne母語=ネパール語訳・他=英語訳。
  const l1 = meaningL1(state.settings); // 母語コード。大問対訳を l1 でピック(無ければ英語)
  const scriptTrans = pickTr(l1, PASSAGE_TRANS[step.id]);
  const qtr = (qid: string) => pickTr(l1, Q_TRANS[qid]); // 設問id→その言語の{q,choices}(無ければen)
  const hasTrans = !!scriptTrans || step.questions.some((q) => qtr(q.id)); // 訳が1つでもあればトグルを出す

  // スクリプトを行ごとにルビ付きで描画(空行は間隔)。話者ラベル「女1：」等もそのまま。
  const renderScript = (raw: string) =>
    formatListeningScript(raw)
      .split('\n')
      .map((line, i) => (line ? <RubyText key={i} text={line} style={s.script} rubyStyle={s.scriptRuby} rubyGate={rubyGate} /> : <View key={i} style={s.scriptGap} />));
  // 「スクリプトを見る／隠す」トグル。課題/ポイント/概要/発話/即時で共通に使う(確認用)。
  const scriptBlock = showScript ? (
    <>
      <View style={s.scriptBox}>{renderScript(step.script)}</View>
      {revealed && showTrans && scriptTrans?.length ? (
        <View style={s.scriptTransBox}>{scriptTrans.map((ln, i) => <Text key={i} style={s.scriptTransTxt}>{ln}</Text>)}</View>
      ) : null}
      <Pressable onPress={() => setShowScript(false)} hitSlop={8}><Text style={s.scriptToggle}>{t('listening.script_hide')}</Text></Pressable>
    </>
  ) : (
    <Pressable onPress={() => setShowScript(true)} hitSlop={8}><Text style={s.scriptToggle}>{t('listening.script_show')}</Text></Pressable>
  );
  // 音声スピード(設定と同じ0.5〜1.5倍・0.1刻み)。スクリプトトグルの下に置く。変更は次の再生から反映。
  const speedBar = (
    <View style={s.speedRow}>
      <Text style={s.speedLbl}>{t('listening.speed')}</Text>
      <Slider
        value={state.settings.listeningRate ?? 1}
        min={0.5}
        max={1.5}
        step={0.1}
        onChange={(v) => setSettings({ listeningRate: v })}
        trackColor={c.line}
        fillColor={c.blue}
        formatValue={(v) => `${v.toFixed(1)}×`}
      />
    </View>
  );
  const audioControls = (<>{scriptBlock}{speedBar}</>); // 音声のある区分=スクリプトトグル＋スピードバー
  const footer = checkTogether && !revealed ? (
    <AnswerFooter study onNext={checkAnswers} label={t('passage.grade')} disabled={!allDone}
      progressLabel={t('passage.answered_progress', { done: answeredCount, total: answers.length })} />
  ) : revealed ? (
    <AnswerFooter study onNext={advance} nextKind={idx + 1 >= steps.length ? 'result' : 'next'} />
  ) : null;

  return (
    <StudyLayout current={idx + 1} total={steps.length} title={route.params?.title} id={step.id} onClose={async () => { await stopSound(); nav.goBack(); }} onPressId={devTools ? () => setPickerOpen(true) : undefined} onReport={async () => { await stopSound(); (nav.navigate as (n: string, p?: Record<string, unknown>) => void)('BugReport', { itemId: step.id, level: state.settings.level, daimon: route.params?.title, screen: 'Listening' }); }} reportA11y={t('bug.report')} footer={footer}>
        {devTools ? <DevIdPicker visible={pickerOpen} ids={devIds} currentId={step.id} onPick={jumpTo} onClose={() => setPickerOpen(false)} /> : null}

        <StudyPrompt>
          <Text style={s.clipTitle}>{step.title}</Text>
          {isAudioChoices ? (
            <>
              {step.illust ? (
                imgUri ? (
                  <Image source={{ uri: imgUri }} style={s.hatsuwaImg} resizeMode="contain" />
                ) : (
                  <View style={s.hatsuwaImgPh}><ActivityIndicator color={c.blue} /></View>
                )
              ) : null}
              <StudyAudioButton playing={playing} label={playing ? t('listening.playing') : t('listening.play')} onPress={play} />
              {audioControls}
            </>
          ) : isHatsuwa ? (
            <>
              {imgUri ? (
                <Image source={{ uri: imgUri }} style={s.hatsuwaImg} resizeMode="contain" />
              ) : (
                <View style={s.hatsuwaImgPh}><ActivityIndicator color={c.blue} /></View>
              )}
              <RubyText text={step.script} style={s.hatsuwaScene} rubyStyle={s.scriptRuby} rubyGate={rubyGate} />
            </>
          ) : (step.audio || isGaiyou || usesDeviceVoice) ? (
            <>
              <StudyAudioButton playing={playing} label={playing ? t('listening.playing') : t('listening.play')} onPress={play} />
              {audioControls}
            </>
          ) : (
            <>
              <Text style={s.devNote}>{t('listening.dev_text')}</Text>
              {scriptBlock}
            </>
          )}
        </StudyPrompt>

        {!revealed && <VocabularyNotesPanel key={step.id + ':' + idx} notes={vocabNotes} />}

        {usesDeviceVoice && <Text style={s.hint}>{t(speechError ? 'listening.device_voice_error' : 'listening.device_voice')}</Text>}
        {answeredCount === 0 ? <Text style={s.hint}>{t(isHatsuwa ? 'listening.hint_hatsuwa' : step.audio || usesDeviceVoice ? 'listening.hint' : 'listening.dev_text')}</Text> : null}
        {step.questions.map((q, qi) => {
          return (
            <View key={q.id} style={s.qBlock}>
              {checkTogether ? <Text style={s.qLabel}>{t('listening.q_label', { n: qi + 1, m: step.questions.length })}</Text> : null}
              {q.q ? <RubyText text={q.q} style={s.qText} rubyStyle={s.scriptRuby} rubyGate={rubyGate} /> : null}
              {revealed && showTrans && qtr(q.id)?.q ? <Text style={s.qTransTxt}>{qtr(q.id)!.q}</Text> : null}
              <StudyChoiceList choices={q.choices} selectedIndex={answers[qi]} answerIndex={q.answerIndex}
                revealed={revealed} onSelect={(ci) => onPick(qi, ci)} numbersOnly={isAudioChoices && !revealed && !speechError}
                renderChoice={(ch, ci, textStyle) => {
                  const ctr = revealed && showTrans ? qtr(q.id)?.choices[q.sourceIndices?.[ci] ?? ci] : undefined;
                  return <><RubyText text={ch} style={textStyle} rubyStyle={s.scriptRuby} rubyGate={rubyGate} />{ctr ? <Text style={s.choiceTransTxt}>{ctr}</Text> : null}</>;
                }} />
            </View>
          );
        })}

        {revealed && (
          <AnswerStudyPanel key={idx} beforeAudio={stopSound}
            refs={distinctStudyRefs(step.questions.flatMap((q) =>
              contextStudyRefs(q, step.script, step.level))).slice(0, 3)}
            incorrect={step.questions.some((q, qi) => answers[qi] !== q.answerIndex)} />
        )}

        {/* 回答後の対訳トグル(台本/設問/選択肢)。訳がある区分(現状=課題理解)でのみ表示。 */}
        {revealed && hasTrans ? (
          <Pressable style={s.transBtn} onPress={() => setShowTrans((v) => !v)}>
            <Text style={s.transBtnTxt}>{showTrans ? t('passage.hideTrans') : t('passage.showTrans')}</Text>
          </Pressable>
        ) : null}

    </StudyLayout>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  c: { flex: 1, backgroundColor: c.bg },
  doneBody: { padding: spacing.xl, gap: spacing.sm, alignItems: 'center', flexGrow: 1, justifyContent: 'center' },
  clipTitle: { fontSize: ty.tiny, fontWeight: '800', color: c.choukai, letterSpacing: 1 },
  script: { fontSize: ty.body, color: c.ink2, lineHeight: 26 },
  scriptBox: { gap: 2, marginTop: spacing.xs },
  scriptGap: { height: spacing.sm, width: '100%' },
  scriptRuby: { fontSize: 10, color: c.mute },
  devNote: { fontSize: ty.tiny, color: c.faint, marginTop: spacing.xs, fontStyle: 'italic' },
  hatsuwaImg: { width: '100%', maxWidth: 260, aspectRatio: 1, alignSelf: 'center', borderRadius: radius.md, backgroundColor: '#ffffff', marginTop: spacing.xs },
  hatsuwaImgPh: { width: '100%', maxWidth: 260, aspectRatio: 1, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginTop: spacing.xs },
  hatsuwaScene: { fontSize: ty.body, color: c.ink, lineHeight: 24, marginTop: spacing.sm },
  scriptToggle: { fontSize: ty.small, color: c.blue, fontWeight: '700' },
  scriptTransBox: { gap: 2, marginTop: spacing.xs, paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  scriptTransTxt: { fontSize: ty.small, color: c.mute, lineHeight: 22 },
  qTransTxt: { fontSize: ty.small, color: c.ink2, marginTop: 2 },
  choiceTransTxt: { fontSize: ty.small, color: c.mute, marginTop: 2 },
  transBtn: { alignSelf: 'center', marginTop: spacing.sm, paddingVertical: spacing.xs, paddingHorizontal: spacing.md },
  transBtnTxt: { fontSize: ty.small, color: c.blue, fontWeight: '700' },
  speedRow: { marginTop: spacing.sm, gap: 4 },
  speedLbl: { fontSize: ty.small, color: c.mute, fontWeight: '700' },
  qBlock: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  qLabel: { fontSize: ty.tiny, fontWeight: '700', color: c.mute, letterSpacing: 1 },
  qText: { fontSize: ty.h2, fontWeight: '700', color: c.ink },
  cta: { backgroundColor: c.blue, borderRadius: radius.lg, padding: spacing.md, alignItems: 'center', marginTop: spacing.xs },
  ctaTxt: { color: '#ffffff', fontSize: ty.body, fontWeight: '800' },
  hint: { fontSize: ty.tiny, color: c.faint, textAlign: 'center' },
});

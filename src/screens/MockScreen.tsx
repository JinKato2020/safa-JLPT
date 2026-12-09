import AnswerStudyPanel, { MistakeStudyPanel } from '../components/AnswerStudyPanel';
import { contextStudyRefs, distinctStudyRefs, passageStudyRefs } from '../data/answerStudy';
import StudyChoiceList from '../components/StudyChoiceList';
import StudyPrompt from '../components/StudyPrompt';
import StudyAudioButton from '../components/StudyAudioButton';
import StudyLayout from '../components/StudyLayout';
import { useStudyScroll } from '../components/StudyPresentation';

import ReviewFeedbackCard from '../home/ReviewFeedbackCard';
import { useProStatus } from '../pro/useProStatus';
// ミニ模試(言語知識20問) / フル模試(全区分=漢字語彙＋文法＋読解＋聴解)。本番形式・客観採点(重み5)。
// 採点後: 区分別の弱点ヒートマップ → 語彙/文法の弱点だけ復習(Quiz)へ。掲示板§5(UWorld閉ループ)。
import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, FlatList, Image, Animated, useWindowDimensions, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Audio, type AVPlaybackStatus } from 'expo-av';
import { meaningL1, pickTr, useT } from '../i18n';
import { spacing, radius, type as ty, useColors, type ThemeColors } from '../theme';
import { useAppState, useAppActions } from '../store/store';

import { guessCorrect, jftMockScore, mockScoreEstimate } from '../store/selectors';
import { dayStr, type SaveRef } from '../store/state';
import type { PassageGrade } from '../quiz/passageSet';
import { rubyNeeded, READING_SUBTYPES, PASSAGE_TRANS, Q_TRANS } from '../data';
import RubyText from '../components/RubyText';
import { formatListeningScript } from '../listening/utterances';

import PassageSetPlayer from '../components/PassageSetPlayer';
import StudyGrowthCard from '../components/StudyGrowthCard';
import AnswerFooter from '../components/AnswerFooter';

import { listeningSource } from '../data/listeningAudio';
import { mockTicketCount } from '../store/tickets';
import { sendMock } from '../telemetry/telemetry';
import { DAIMON_LABEL, type Daimon } from '../data/examBlueprint';
import { buildExam, mockAvailableFor, type MockItem, type Sec } from '../mock/buildExam';
import { type Level } from '../engine/engine';
import type { RootStackParamList } from '../navigation/types';

const IMG_BREAK = require('../../assets/mock/mock_break.jpg');
const IMG_END = require('../../assets/mock/mock_end.jpg');
// 合否証明書は「レベル(N5/N4/N3)を画像に焼き込んだ」6枚から選ぶ。端末ごとのフォント差でレベル文字がズレないよう、
// 文字レイヤ重ねをやめ画像の一部にした(tools/bake_cert_levels.py で mock_cert_{pass,fail}.jpg の隙間へ焼き込み生成)。
const IMG_CERT: Record<'pass' | 'fail', Partial<Record<Level, number>>> = {
  pass: {
    N5: require('../../assets/mock/mock_cert_pass_n5.jpg'),
    N4: require('../../assets/mock/mock_cert_pass_n4.jpg'),
    N3: require('../../assets/mock/mock_cert_pass_n3.jpg'),
  },
  fail: {
    N5: require('../../assets/mock/mock_cert_fail_n5.jpg'),
    N4: require('../../assets/mock/mock_cert_fail_n4.jpg'),
    N3: require('../../assets/mock/mock_cert_fail_n3.jpg'),
  },
};

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Styles = ReturnType<typeof makeStyles>;

const SEC_ORDER: Sec[] = ['moji_goi', 'bunpou', 'dokkai', 'choukai'];
const SEC_LABEL: Record<Sec, string> = { moji_goi: 'mock.sec_moji_goi', bunpou: 'mock.sec_bunpou', dokkai: 'mock.sec_dokkai', choukai: 'mock.sec_choukai' };
// JFTのセクション名(①文字と語彙②会話と表現③聴解④読解)。
const JFT_SEC_LABEL: Record<Sec, string> = { moji_goi: 'exam.jft_cat_moji', bunpou: 'exam.jft_cat_hyougen', dokkai: 'mock.sec_dokkai', choukai: 'mock.sec_choukai' };
// 1問あたりの持ち時間(秒)。JFT/ミニのタイマー算出に使用(JLPTフルは科目別ブロック時間=BLOCK_MINで計る)。
const SEC_SECONDS: Record<Sec, number> = { moji_goi: 40, bunpou: 40, dokkai: 110, choukai: 90 };

// 本番の「試験科目(時間の区切り)」= 模試の休憩ブロック。イントロの足切りカードと同じ束ね方・同じ制限時間で一致させる。
//  N5/N4=2ブロック(言語知識・読解 / 聴解) ・ N3=3ブロック(文字語彙 / 文法・読解 / 聴解)。合計= N5:90 N4:115 N3:140。
const MOCK_TIME_SECTIONS: Record<string, { label: string; secs: Sec[]; min: number }[]> = {
  N5: [{ label: 'mock.block_gengo_dokkai', secs: ['moji_goi', 'bunpou', 'dokkai'], min: 60 }, { label: 'mock.block_choukai', secs: ['choukai'], min: 30 }],
  N4: [{ label: 'mock.block_gengo_dokkai', secs: ['moji_goi', 'bunpou', 'dokkai'], min: 80 }, { label: 'mock.block_choukai', secs: ['choukai'], min: 35 }],
  N3: [{ label: 'mock.block_moji_goi', secs: ['moji_goi'], min: 30 }, { label: 'mock.block_bunpou_dokkai', secs: ['bunpou', 'dokkai'], min: 70 }, { label: 'mock.block_choukai', secs: ['choukai'], min: 40 }],
  N2: [{ label: 'mock.block_gengo_dokkai', secs: ['moji_goi', 'bunpou', 'dokkai'], min: 105 }, { label: 'mock.block_choukai', secs: ['choukai'], min: 50 }],
  N1: [{ label: 'mock.block_gengo_dokkai', secs: ['moji_goi', 'bunpou', 'dokkai'], min: 110 }, { label: 'mock.block_choukai', secs: ['choukai'], min: 55 }],
};
// 小区分キー→i18nラベルキー(大問分野の見出し用)。
const READING_SUB_LABEL: Record<string, string> = Object.fromEntries(READING_SUBTYPES.map((x) => [x.key, x.labelKey]));
interface ExamBlock { label: string; from: number; to: number; ms: number }
function buildBlocks(exam: MockItem[], isJft: boolean, level: Level): ExamBlock[] {
  // JFT = 休憩なしの1ブロック(通しタイマー)。JLPTは試験科目に分割。
  if (isJft) {
    const ms = exam.reduce((a, it) => a + stepSeconds(it) * 1000, 0);
    return [{ label: 'mock.block_jft', from: 0, to: exam.length, ms }];
  }
  const specs = MOCK_TIME_SECTIONS[level] ?? MOCK_TIME_SECTIONS.N4;
  const blocks: ExamBlock[] = [];
  for (const sp of specs) {
    const from = exam.findIndex((it) => sp.secs.includes(it.section));
    if (from < 0) continue;
    let to = from;
    while (to < exam.length && sp.secs.includes(exam[to].section)) to++;
    blocks.push({ label: sp.label, from, to, ms: sp.min * 60_000 });
  }
  return blocks.length ? blocks : [{ label: '', from: 0, to: exam.length, ms: specs.reduce((a, x) => a + x.min, 0) * 60_000 }];
}

// 合格判定(近似)。本番は尺度得点だが、模試は正答率で近似: 総合(合格点/180)と各得点区分の足切り(基準点/満点)を両方満たせば合格。
//  得点区分の束ね方は本番どおり(N4/N5=言語知識・読解＋聴解の2区分 / N3=言語知識＋読解＋聴解の3区分)。
const PASS_RULE: Record<string, { overall: number; sections: { secs: Sec[]; min: number }[] }> = {
  N5: { overall: 80 / 180, sections: [{ secs: ['moji_goi', 'bunpou', 'dokkai'], min: 38 / 120 }, { secs: ['choukai'], min: 19 / 60 }] },
  N4: { overall: 90 / 180, sections: [{ secs: ['moji_goi', 'bunpou', 'dokkai'], min: 38 / 120 }, { secs: ['choukai'], min: 19 / 60 }] },
  N3: { overall: 95 / 180, sections: [{ secs: ['moji_goi', 'bunpou'], min: 19 / 60 }, { secs: ['dokkai'], min: 19 / 60 }, { secs: ['choukai'], min: 19 / 60 }] },
  N2: { overall: 90 / 180, sections: [{ secs: ['moji_goi', 'bunpou'], min: 19 / 60 }, { secs: ['dokkai'], min: 19 / 60 }, { secs: ['choukai'], min: 19 / 60 }] },
  N1: { overall: 100 / 180, sections: [{ secs: ['moji_goi', 'bunpou'], min: 19 / 60 }, { secs: ['dokkai'], min: 19 / 60 }, { secs: ['choukai'], min: 19 / 60 }] },
};
function passJlpt(answers: { section: Sec; correct: boolean }[], level: Level): boolean {
  const rule = PASS_RULE[level];
  if (!rule || answers.length === 0) return false;
  const overallOk = answers.filter((a) => a.correct).length / answers.length >= rule.overall;
  const secOk = rule.sections.every((g) => {
    const items = answers.filter((a) => g.secs.includes(a.section));
    if (items.length === 0) return true; // その区分が無ければスキップ
    return items.filter((a) => a.correct).length / items.length >= g.min;
  });
  return overallOk && secOk;
}

interface Answer { id: string; section: Sec; correct: boolean; picked?: number; label: string; drillable: boolean; daimon?: Daimon; }

// 区分別の実測正誤を集計。moji_goi は大問で漢字(①②)/語彙(③④⑤)へ分割した追加キーも持つ(成績表レーダー用)。
//  moji_goi 自体は得点計算(mockScoreEstimate)のため従来どおり残す。結果画面と履歴保存で同じ集計を使う。
const KANJI_DAIMON_SET = new Set<Daimon>(['kanji_read', 'orthography']);
function tallyByCat(answers: { section: Sec; correct: boolean; daimon?: Daimon }[]): Record<string, { c: number; t: number }> {
  const out: Record<string, { c: number; t: number }> = {};
  const bump = (k: string, correct: boolean) => { (out[k] ||= { c: 0, t: 0 }).t++; if (correct) out[k].c++; };
  for (const a of answers) {
    bump(a.section, a.correct);
    if (a.section === 'moji_goi' && a.daimon) bump(KANJI_DAIMON_SET.has(a.daimon) ? 'kanji' : 'vocab', a.correct);
  }
  return out;
}


function mmss(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
// 1ステップの持ち時間。passage-setは内包する設問数ぶん(=1問=SEC_SECONDS[section])を合算(本番の1文章複数設問の持ち時間相当)。
function stepSeconds(it: MockItem): number {
  const base = SEC_SECONDS[it.section] ?? 60;
  return it.kind === 'passageSet' && it.set ? base * Math.max(1, it.set.questions.length) : base;
}
// 1ステップが内包する「設問」の一覧(タイムオーバー時の未回答判定用)。word/listening=自身1問、passageSet=セット内の全設問。
function stepQuestionIds(it: MockItem): { id: string; section: Sec; label: string }[] {
  if (it.kind === 'passageSet' && it.set) {
    const label = it.set.passages[0]?.title ?? '';
    return it.set.questions.map((q) => ({ id: q.id, section: it.section, label }));
  }
  return [{ id: it.id, section: it.section, label: it.prompt ?? it.title ?? '' }];
}

function mockStudyRefs(item: MockItem, level: Level): SaveRef[] {
  if (item.saveRef) return distinctStudyRefs([item.saveRef]);
  if (item.kind !== 'listening') return [];
  return contextStudyRefs({ ...item.studyTargets,
    choices: item.choices, answerIndex: item.answerIndex }, item.script ?? '', level);
}

function mockMistakeRefs(exam: MockItem[], answers: Answer[], level: Level) {
  const wrongIds = new Set(answers.filter((answer) => !answer.correct && answer.picked != null).map((answer) => answer.id));
  return distinctStudyRefs(exam.flatMap((item) => {
    const set = item.set;
    return set ? set.questions.filter((q) => wrongIds.has(q.id)).flatMap((q) => passageStudyRefs(set, q))
      : wrongIds.has(item.id) ? mockStudyRefs(item, level) : [];
  }));
}

export default function MockScreen() {
  const state = useAppState();
  const nav = useNavigation();
  const t = useT();
  if (!mockAvailableFor(state.settings.level, state.settings.targetExam === 'jft')) {
    return <StudyLayout current={0} total={0} showProgress={false} countLabel="" title={t('mock.upper_unavailable')} onClose={() => nav.goBack()}>{null}</StudyLayout>;
  }
  return <MockPlayer />;
}

function MockPlayer() {
  const nav = useNavigation<Nav>();
  const route = useRoute<RouteProp<RootStackParamList, 'Mock'>>();
  const full = route.params?.full ?? true; // ミニ模試は廃止。既定はフル(全区分)。
  const preview = route.params?.preview; // 開発者確認用: 'pass'/'fail' で終了→合否画面を直接表示
  const state = useAppState();
  const { mockAnswer, recordMockResult, addToMyList, spendMockTicket, completeStudy } = useAppActions();
  const c = useColors();
  const t = useT();
  const { width: winW, height: winH } = useWindowDimensions();
  const s = useMemo(() => makeStyles(c), [c]);
  // レベル適応ルビ: ユーザーのレベル以上(同レベル含む)の漢字群にだけ読みを振る。
  const rubyGate = (run: string) => rubyNeeded(run, state.settings.level);

  const isJft = (state.settings.targetExam ?? 'jlpt') === 'jft';
  const level = (state.settings.level as Level) ?? 'N4';
  const [exam] = useState<MockItem[]>(() => buildExam(isJft ? ['N5', 'N4'] : [state.settings.level], full, isJft, state.items));
  // 本番の試験科目=時間の区切り(JLPTフルは3ブロック＋間に休憩 / JFT・ミニは1ブロック通し)。
  const blocks = useMemo(() => buildBlocks(exam, isJft, level), [exam, isJft, level]);
  const [blockIdx, setBlockIdx] = useState(0);
  const [blockStartedAt, setBlockStartedAt] = useState(() => Date.now());
  const curBlock = blocks[blockIdx] ?? blocks[0];
  const multiBlock = blocks.length > 1;
  const [idx, setIdx] = useState(0);
  const questionScrollRef = useStudyScroll(idx);
  const [picked, setPicked] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [startedAt] = useState(() => Date.now());
  const [endedAt, setEndedAt] = useState<number | null>(null);
  // フロー: break(各科目の前=模試休憩画面) → exam(出題) →(科目終わり)→ 次の科目の break … 最後の科目後 → end(模試終了) → calc(計算演出) → result(合否)
  const [phase, setPhase] = useState<'exam' | 'break' | 'end' | 'calc' | 'result' | 'review'>(preview ? 'end' : 'break');
  const [openMistakes, setOpenMistakes] = useState(false);
  const ticketSpentRef = useRef(false); // チケットは最初の科目スタートで1回だけ消費
  const calcProg = useRef(new Animated.Value(0)).current; // 結果計算バー(0→1で約5秒)
  const [calcPct, setCalcPct] = useState(0);
  const [showBubble, setShowBubble] = useState(false);   // 合否証明書の表示後、少し遅れて桜の吹き出しを出す
  const bubbleOp = useRef(new Animated.Value(0)).current; // 桜吹き出しのフェードイン
  const [playing, setPlaying] = useState(false);
  const [playCount, setPlayCount] = useState(0); // 現在の聴解問題の再生回数(JFTは2回まで)
  const soundRef = useRef<Audio.Sound | null>(null);
  const recordedRef = useRef(false);
  const pendingRef = useRef<Answer | null>(null); // 選択済み・未確定の回答(word/listening)。「次へ」で確定・時間切れ時もこの正誤で記録。
  const [prevMock] = useState(() => {
    const h = (state.mockHistory ?? []).filter((m) => m.full === full);
    return h.length ? h[h.length - 1] : null;
  });

  useEffect(() => {
    Audio.setAudioModeAsync({ playsInSilentModeIOS: true }).catch(() => undefined);
    return () => { soundRef.current?.unloadAsync().catch(() => undefined); };
  }, []);

  // 結果到達時に採点を1回だけ記録(成長可視化用)。
  useEffect(() => {
    if (phase !== 'result' || recordedRef.current || answers.length === 0) return;
    recordedRef.current = true;
    if (!preview && answers.length === exam.reduce((n, item) => n + stepQuestionIds(item).length, 0)
      && answers.every((answer) => answer.picked != null)) completeStudy(route.key);
    const correctN = answers.filter((a) => a.correct).length;
    const now = Date.now();
    const byc = tallyByCat(answers);
    // 予想得点(客観)も履歴に保存=AIコーチ「模試の記録」で最新値・推移・区分別を可視化。JLPTのみ。
    const estRec = isJft ? null : mockScoreEstimate(state.settings.level as Level, byc);
    // 成績表(MockResultScreen)を過去分から再描画できるよう、区分別実測(byc)と所要時間も保存。フル模試のみ。
    recordMockResult({ ts: now, day: dayStr(now), pct: Math.round((100 * correctN) / answers.length), correct: correctN, total: answers.length, full,
      level: state.settings.level, predScore: estRec?.score, predMax: estRec?.max, passTotal: estRec?.passTotal,
      sections: estRec?.sections.map((sc) => ({ key: sc.key, score: sc.score, max: sc.max, min: sc.min, below: sc.below })),
      byCat: full && !isJft ? byc : undefined, elapsedMs: (endedAt ?? now) - startedAt });
    // 匿名計測: 模試結果(区分別%・タイムオーバー・所要)を送信。
    const sections: Record<string, number | null> = {};
    for (const k of ['moji_goi', 'bunpou', 'dokkai', 'choukai']) sections[k] = byc[k] ? Math.round((100 * byc[k].c) / byc[k].t) : null;
    void sendMock({ level: state.settings.level, full, pct: Math.round((100 * correctN) / answers.length), sections, timedOut, elapsedSec: Math.round(((endedAt ?? now) - startedAt) / 1000) });
  }, [phase]);

  const cur = exam[idx];
  const playbackKey = cur?.audioRevision ? cur.clipId : idx;
  useEffect(() => { setPlayCount(0); }, [playbackKey]);
  // 合否画面へ入ったら、証明書を見せてから約2秒後に桜の吹き出し(合否に合わせた一言)をふわっと出す。
  useEffect(() => {
    if (phase !== 'result') { setShowBubble(false); bubbleOp.setValue(0); return; }
    const id = setTimeout(() => {
      setShowBubble(true);
      Animated.timing(bubbleOp, { toValue: 1, duration: 450, useNativeDriver: true }).start();
    }, 2000);
    return () => clearTimeout(id);
  }, [phase, bubbleOp]);
  const byCat = useMemo(() => tallyByCat(answers), [answers]);

  const stopSound = async () => {
    if (soundRef.current) { await soundRef.current.unloadAsync().catch(() => undefined); soundRef.current = null; }
    setPlaying(false);
  };
  const LISTEN_MAX = isJft ? 2 : 1; // 本番の再生回数=JFT 2回・JLPT 1回(繰り返し不可)
  const play = async () => {
    if (!cur || !cur.clipId) return;
    if (cur.kind === 'listening' && playCount >= LISTEN_MAX) return; // 再生回数の上限(本番仕様)
    const src = await listeningSource(cur.clipId, { revision: cur.audioRevision });
    if (!src) return;
    await stopSound();
    try {
      const rate = state.settings.listeningRate ?? 1;
      // shouldCorrectPitch=速度を変えても声の高さを保つ / High=iOSのSpectralアルゴリズム(声を最も自然に引き伸ばす。0.5倍でも人声の質感を維持)
      const { sound } = await Audio.Sound.createAsync(src, { shouldPlay: true, rate, shouldCorrectPitch: true, pitchCorrectionQuality: Audio.PitchCorrectionQuality.High });
      soundRef.current = sound;
      setPlaying(true);
      setPlayCount((n) => n + 1);
      sound.setOnPlaybackStatusUpdate((st: AVPlaybackStatus) => { if (st.isLoaded && st.didJustFinish) setPlaying(false); });
    } catch { setPlaying(false); }
  };

  // 制限時間: 本番の試験科目ごと(=ブロック)に計る。JLPTフル=科目別(BLOCK_MIN)・間に休憩 / JFT・ミニ=1ブロック通し。
  //  ブロックの時間が切れたら、そのブロックの未回答を不正解にして次の科目(休憩)へ。最後の科目なら結果へ。
  const [remainingMs, setRemainingMs] = useState(() => blocks[0]?.ms ?? 0);
  const [timedOut, setTimedOut] = useState(false);
  // 現ブロック(科目)を終える(時間切れ or 最終問題の回答後)。最後の科目なら模試終了へ、そうでなければ次の科目を進めて休憩へ。
  const sectionDone = () => {
    void stopSound();
    if (blockIdx + 1 >= blocks.length) { setEndedAt(Date.now()); setPhase('end'); }
    else { setBlockIdx((b) => b + 1); setPhase('break'); }
  };
  useEffect(() => {
    if (phase !== 'exam' || !curBlock) return;
    const deadline = blockStartedAt + curBlock.ms;
    const tick = () => {
      const r = deadline - Date.now();
      if (r > 0) { setRemainingMs(r); return; }
      setRemainingMs(0);
      setTimedOut(true);
      void stopSound();
      const pend = pendingRef.current; // 選択済み・未確定は、その正誤で記録(空欄=不正解にしない)。
      setAnswers((prev) => {
        const done = new Set(prev.map((a) => a.id));
        // このブロック(科目)の未回答だけを不正解に(まだ到達していない後続科目は対象外)。passage-setは設問ごとに判定。
        const miss = exam.slice(curBlock.from, curBlock.to).flatMap((it) =>
          stepQuestionIds(it)
            .filter((q) => !done.has(q.id))
            .map((q) => (pend && q.id === pend.id ? pend : { id: q.id, section: q.section, correct: false, label: q.label, drillable: it.kind === 'word', daimon: it.daimon })),
        );
        return [...prev, ...miss];
      });
      if (pend) { mockAnswer(pend.id, pend.correct); pendingRef.current = null; }
      sectionDone(); // ★制限時間に達したら休憩画面へ強制移動(最後の科目なら模試終了へ)
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, [phase, blockIdx, blockStartedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // これから始める科目(=現ブロック)を開始する。最初の科目スタートでチケットを1回だけ消費。
  //  開発用の無制限モード(devUnlimitedMock)はチケット不要・消費なし。通常はチケット0なら開始不可。
  const unlimitedMock = state.settings.devUnlimitedMock === true;
  const isPro = useProStatus().isPro;
  const startSection = async () => {
    if (!unlimitedMock && !isPro) { nav.navigate('Paywall'); return; }
    if (!ticketSpentRef.current && !unlimitedMock && mockTicketCount(state) <= 0) {
      Alert.alert(t('mock.no_ticket_title'), t('mock.no_ticket_body'));
      return;
    }
    await stopSound();
    if (!ticketSpentRef.current) { ticketSpentRef.current = true; if (!unlimitedMock) spendMockTicket(); }
    setIdx(curBlock.from);
    setPicked(null);
    setRemainingMs(curBlock.ms);
    setBlockStartedAt(Date.now());
    setPhase('exam');
  };
  // 「結果を計算する」→ 約5秒でバーを0→100%に(実際の計算は一瞬だが、ドキドキ感の演出)→ 合否画面へ。
  const startCalc = () => {
    setPhase('calc');
    setCalcPct(0);
    calcProg.setValue(0);
    const lid = calcProg.addListener(({ value }) => setCalcPct(Math.round(value * 100)));
    Animated.timing(calcProg, { toValue: 1, duration: 5000, useNativeDriver: false }).start(() => {
      calcProg.removeListener(lid);
      setCalcPct(100);
      setPhase('result');
    });
  };

  // 休憩画面(各科目の前・科目と科目の間)。休憩画像＋分野/制限時間＋「(分野)をスタート」。開始まで待てる。
  if (phase === 'break') {
    const bLabel = curBlock?.label ? t(curBlock.label) : '';
    const bMin = Math.round((curBlock?.ms ?? 0) / 60_000);
    const bN = (curBlock?.to ?? 0) - (curBlock?.from ?? 0);
    // 1回目(blockIdx 0)=休憩不要=開始の一言のみ。2回目以降=前の科目終わり→桜が ①ねぎらい ②休憩 ③準備できたら開始。
    const isFirst = blockIdx === 0;
    return (
      <View style={s.fullImgWrap}>
        <Image source={IMG_BREAK} style={{ width: winW, height: winH }} resizeMode="cover" />
        <SafeAreaView edges={['top', 'bottom']} style={StyleSheet.absoluteFill}>
          <View style={s.breakOverlay}>
            {/* 桜の顔にかぶらないよう、戻る＋吹き出しは画面上部にまとめる(中央=桜の顔を空ける)。 */}
            <View style={s.breakTopGroup}>
              <View style={s.breakTop}>
                <Pressable onPress={async () => { await stopSound(); nav.goBack(); }} hitSlop={12} style={s.breakBack}>
                  <Text style={s.breakBackT}>← {t('mock.break_back')}</Text>
                </Pressable>
              </View>
              {/* 桜の吹き出し(前の科目後=ねぎらい→休憩→準備 / 1回目=開始の一言のみ)。 */}
              <View style={s.restBubble}>
                {isFirst ? (
                  <Text style={s.restLine}>{t('mock.start_first')}</Text>
                ) : (
                  <>
                    <Text style={s.restLine}>{t('mock.rest_greet')}</Text>
                    <Text style={s.restLine}>{t('mock.rest_relax')}</Text>
                    <Text style={s.restLine}>{t('mock.rest_ready')}</Text>
                  </>
                )}
              </View>
            </View>
            <View style={s.breakPanel}>
              <Text style={s.breakNextLbl}>{multiBlock ? `${blockIdx + 1} / ${blocks.length}　${t('mock.break_next')}` : t('mock.break_next')}</Text>
              <Text style={s.breakNext}>{bLabel}</Text>
              <Text style={s.breakMeta}>{t('mock.break_meta', { n: bN, m: bMin })}</Text>
              <Text style={s.breakWarn}>{t('mock.break_warn')}</Text>
              <Pressable style={s.breakBtn} onPress={startSection}><Text style={s.breakBtnT}>{t('mock.break_start_named', { s: bLabel })}</Text></Pressable>
            </View>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  // 模試終了画面(最後の科目のあと)。桜のねぎらい(上部=空)＋「結果を計算する」(下部)。桜の絵(下部中央)にかぶらない。
  if (phase === 'end') {
    return (
      <View style={s.fullImgWrap}>
        <Image source={IMG_END} style={{ width: winW, height: winH }} resizeMode="cover" />
        <SafeAreaView edges={['top', 'bottom']} style={StyleSheet.absoluteFill}>
          {/* 桜のねぎらいは画面の中ほど(空〜社の辺り)に。桜の絵(下部)にはかぶらない。 */}
          <View style={s.endMid}>
            <View style={s.endBubble}>
              {t('mock.end_sakura').split('\n').map((ln, i) => (<Text key={i} style={s.endBubbleT}>{ln}</Text>))}
            </View>
          </View>
          <View style={s.endBtnBar}>
            <Pressable style={s.breakBtn} onPress={startCalc}><Text style={s.breakBtnT}>{t('mock.end_calc')}</Text></Pressable>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  // 結果計算の演出(約5秒でバー100%)。背景は模試終了画面のまま。
  if (phase === 'calc') {
    return (
      <View style={s.fullImgWrap}>
        <Image source={IMG_END} style={{ width: winW, height: winH }} resizeMode="cover" />
        <SafeAreaView edges={['top', 'bottom']} style={StyleSheet.absoluteFill}>
          <View style={s.calcOverlay}>
            <View style={s.calcPanel}>
              <Text style={s.calcH}>{t('mock.calc_title')}</Text>
              <View style={s.calcTrack}>
                <Animated.View style={[s.calcFill, { width: calcProg.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
              </View>
              <Text style={s.calcPct}>{calcPct}%</Text>
            </View>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  // 解答・スクリプト・解説のまとめ画面(模試終了後)。全問の正解＋(聴解)スクリプト＋解説を体裁よく一覧。
  if (phase === 'review') {
    const answerById = new Map(answers.map((answer) => [answer.id, answer]));
    // 大問ラベル(グループ見出し用)。exam順に並べ、ラベルが変わったら見出しを挟む。
    const groupLabel = (it: MockItem): string => {
      const key = it.kind === 'listening' ? it.grpKey
        : it.daimon ? DAIMON_LABEL[it.daimon]
          : it.kind === 'passageSet' ? (it.section === 'bunpou' ? DAIMON_LABEL.passage_grammar : READING_SUB_LABEL[it.set?.subtype ?? ''])
            : (isJft ? JFT_SEC_LABEL : SEC_LABEL)[it.section];
      return key ? t(key) : '';
    };
    // 1設問カード。正解=緑(✓)、自分の誤答=赤。pickedはword/listeningのみ(passageは未追跡=正解と○×のみ)。
    const l1 = meaningL1(state.settings);
    const renderQuestionCard = ({ ck, qNo, sentence, script, question, choices, answerIndex, pickedIndex, explain, ok, studyRefs, studyIncorrect, sourceIndices, scriptId, meaning }: {
      ck: string; qNo?: string; sentence?: string; script?: string; question?: string;
      choices: string[]; answerIndex: number; pickedIndex?: number; explain?: string; ok?: boolean; studyRefs?: SaveRef[]; studyIncorrect?: boolean;
      sourceIndices?: number[]; scriptId?: string; meaning?: Record<string, string>;
    }) => {
      const translation = pickTr(l1, Q_TRANS[ck]);
      const bodyTranslation = scriptId ? pickTr(l1, PASSAGE_TRANS[scriptId])?.join('\n') : undefined;
      const translatedMeaning = pickTr(l1, meaning);
      return (
      <View key={ck} style={s.rvCard}>
        <View style={s.rvHead}>
          {ok === undefined ? null : <Text style={[s.rvBadge, ok ? s.rvOk : s.rvNg]}>{ok ? t('mock.review_ok') : t('mock.review_ng')}</Text>}
          {qNo ? <Text style={s.rvQno}>{qNo}</Text> : null}
        </View>
        {sentence ? <RubyText text={sentence} style={s.rvSentence} rubyStyle={s.mockRuby} rubyGate={rubyGate} /> : null}
        {script ? (
          <View style={s.rvScriptBox}>
            <Text style={s.rvScriptLbl}>{t('mock.review_script')}</Text>
            {script.split('\n').map((line, index) => line
              ? <RubyText key={index} text={line} style={s.rvScript} rubyStyle={s.mockRuby} rubyGate={rubyGate} />
              : <View key={index} style={{ height: spacing.xs }} />)}
          </View>
        ) : null}
        {bodyTranslation ? <Text style={s.rvExplainTxt}>{bodyTranslation}</Text> : null}
        {question ? <RubyText text={question} style={s.rvQ} rubyStyle={s.mockRuby} rubyGate={rubyGate} /> : null}
        {translation?.q ? <Text style={s.rvExplainTxt}>{translation.q}</Text> : null}
        <View style={s.rvChoices}>
          {choices.map((ch, i) => {
            const isAns = i === answerIndex;
            const isMine = pickedIndex != null && i === pickedIndex;
            return (
              <View key={i} style={[s.rvChoice, isAns && s.rvChoiceOk, isMine && !isAns && s.rvChoiceMine]}>
                <View style={s.choiceTxtWrap}>
                  <RubyText text={ch} style={s.rvChoiceTxt} rubyStyle={s.mockRuby} rubyGate={rubyGate} />
                  {translation?.choices[sourceIndices?.[i] ?? i] ? <Text style={s.rvExplainTxt}>{translation.choices[sourceIndices?.[i] ?? i]}</Text> : null}
                </View>
                {isAns ? <Text style={s.rvCorrectTag}>{t('mock.review_correct')}</Text> : isMine ? <Text style={s.rvMineTag}>{t('mock.review_your')}</Text> : null}
              </View>
            );
          })}
        </View>
        {studyRefs ? <AnswerStudyPanel refs={studyRefs} incorrect={studyIncorrect ?? ok === false} study={false} /> : null}
        {explain ? (<View style={s.rvExplain}><Text style={s.rvExplainLbl}>{t('passage.explainLabel')}</Text><Text style={s.rvExplainTxt}>{explain}</Text></View>) : null}
        {translatedMeaning ? <Text style={s.rvExplainTxt}>{translatedMeaning}</Text> : null}
      </View>
      );
    };
    // 1文章(読解/文章の文法)ブロックの描画。FlatListの1行として遅延描画する(全問一括mountの重さ回避)。
    const renderPassage = (it: MockItem) => (
      <View style={s.rvPassage}>
        {it.set!.passages.map((p, pi) => (
          <View key={pi} style={s.rvPassageInner}>
            {p.title ? <RubyText text={p.title} style={s.rvPassageTitle} rubyStyle={s.mockRuby} rubyGate={rubyGate} /> : null}
            {pickTr(l1, PASSAGE_TRANS[it.id])?.[pi] ? <Text style={s.rvExplainTxt}>{pickTr(l1, PASSAGE_TRANS[it.id])?.[pi]}</Text> : null}
            {p.body ? p.body.split('\n').map((ln, li) => (ln ? <RubyText key={li} text={ln} style={s.rvPassageBody} rubyStyle={s.mockRuby} rubyGate={rubyGate} /> : <View key={li} style={{ height: spacing.xs }} />)) : null}
          </View>
        ))}
        {it.set!.questions.map((q, qi) => renderQuestionCard({
          ck: q.id, qNo: q.blankNo != null ? t('passage.blankLabel', { n: q.blankNo }) : t('passage.qLabel', { n: qi + 1 }),
          question: q.q, choices: q.choices, answerIndex: q.answerIndex, explain: q.explain, sourceIndices: q.sourceIndices,
          ok: answerById.get(q.id)?.correct, pickedIndex: answerById.get(q.id)?.picked,
          studyRefs: it.set!.kind === 'passage_grammar' ? passageStudyRefs(it.set!, q) : undefined,
        }))}
        {it.set!.kind === 'reading' ? (
          <AnswerStudyPanel study={false} incorrect={it.set!.questions.some((q) => answerById.get(q.id)?.correct === false)}
            refs={distinctStudyRefs(it.set!.questions.flatMap((q) => passageStudyRefs(it.set!, q))).slice(0, 3)} />
        ) : null}
      </View>
    );
    // 復習は全問を縦に並べると重い(数十〜百問＋ルビ解析)。FlatListで可視域だけ描画する“行データ”に変換。
    type RvRow =
      | { kind: 'group'; key: string; label: string }
      | { kind: 'passage'; key: string; it: MockItem }
      | { kind: 'q'; key: string; props: Parameters<typeof renderQuestionCard>[0] };
    const rows: RvRow[] = [];
    let lastG = '';
    const shownClips = new Set<string>();
    exam.forEach((it, ii) => {
      const g = groupLabel(it);
      if (g && g !== lastG) { lastG = g; rows.push({ kind: 'group', key: `g${ii}`, label: g }); }
      if (it.kind === 'passageSet' && it.set) {
        rows.push({ kind: 'passage', key: `p${ii}`, it });
      } else {
        const sentence = it.furi || it.prompt || it.reading || (it.example ? it.example.map((sg) => sg.text).join('') : '');
        let studyRefs = mockStudyRefs(it, level);
        let studyIncorrect = answerById.get(it.id)?.correct === false;
        if (it.kind === 'listening' && it.clipId) {
          if (shownClips.has(it.clipId)) studyRefs = [];
          else {
            shownClips.add(it.clipId);
            const clipItems = exam.filter((entry) => entry.clipId === it.clipId);
            studyIncorrect = clipItems.some((entry) => answerById.get(entry.id)?.correct === false);
            studyRefs = distinctStudyRefs(clipItems.flatMap((entry) => mockStudyRefs(entry, level))).slice(0, 3);
          }
        }
        rows.push({ kind: 'q', key: it.id, props: {
          ck: it.id, qNo: it.title || undefined, sentence: sentence || undefined,
          script: it.kind === 'listening' && it.script ? formatListeningScript(it.script) : undefined,
          question: it.question, choices: it.choices, answerIndex: it.answerIndex, pickedIndex: answerById.get(it.id)?.picked,
          explain: it.explain, ok: answerById.get(it.id)?.correct, studyRefs, studyIncorrect,
          sourceIndices: it.sourceIndices, scriptId: it.clipId, meaning: it.meaning,
        } });
      }
    });
    return (
      <SafeAreaView style={s.c} edges={['top']}>
        <View style={s.rvTop}>
          <Pressable onPress={() => setPhase('result')} hitSlop={12}><Text style={s.close}>✕</Text></Pressable>
          <Text style={s.rvTitle}>{t('mock.review_title')}</Text>
          <View style={{ width: 24 }} />
        </View>
        <FlatList
          style={{ flex: 1 }}
          data={rows}
          keyExtractor={(r) => r.key}
          renderItem={({ item }) => {
            if (item.kind === 'group') return <Text style={s.rvGroup}>{item.label}</Text>;
            if (item.kind === 'passage') return renderPassage(item.it);
            return renderQuestionCard(item.props);
          }}
          contentContainerStyle={s.rvBody}
          ListHeaderComponent={<MistakeStudyPanel refs={mockMistakeRefs(exam, answers, level)} study={false} initiallyOpen={openMistakes} />}
          initialNumToRender={5}
          maxToRenderPerBatch={5}
          windowSize={7}
          updateCellsBatchingPeriod={40}
          ListFooterComponent={<Pressable style={s.reviewBtn} onPress={() => setPhase('result')}><Text style={s.reviewBtnT}>{t('mock.close')}</Text></Pressable>}
        />
      </SafeAreaView>
    );
  }

  if (phase === 'result' || !cur) {
    const correct = answers.filter((a) => a.correct).length;
    const pct = Math.round((100 * correct) / (answers.length || 1));
    const pctTrue = Math.round(100 * guessCorrect(pct / 100)); // 当て推量補正後の実力(4択偶然25%を除去)
    const jftSc = isJft ? jftMockScore(answers.map((a) => ({ id: a.id, section: a.section, correct: a.correct }))) : null;
    // 予想得点(客観): この模試の区分別正答→得点区分の点(得点/満点・足切り)。JLPTのみ。
    const est = isJft ? null : mockScoreEstimate(level, byCat);
    const wrongDrill = answers.filter((a) => !a.correct && a.drillable);
    const mistakeRefs = preview ? [] : mockMistakeRefs(exam, answers, level);
    const elapsed = (endedAt ?? Date.now()) - startedAt;
    // 合否: 開発者プレビューは指定どおり / 本番はJFT=jftScore・JLPT=passJlpt(総合＋各区分の足切り)。
    const passed = preview ? preview === 'pass' : (isJft ? !!jftSc?.pass : passJlpt(answers, level));
    // 証明書サイズは画面の縦横の両方で必ず収める(はみ出し防止)。証明書=縦長(0.738=738/1000)。
    //  高さは画面の34%以内、かつ横幅からも制限(縦横どちらでもはみ出さない)。空の辺り(上部)へ置く。
    const certH = Math.round(Math.min(winH * 0.34, (winW - spacing.lg * 4) / 0.738)); // 程よい大きさ
    const certW = Math.round(certH * 0.738);                   // 証明書画像の実アスペクト(余白統一後 738/1000)
    const certTop = Math.round(winH * 0.02);                   // 上部バーのすぐ下(空の辺り)
    const certSrc = IMG_CERT[passed ? 'pass' : 'fail'][level];  // レベルは画像に焼き込み済(端末フォント差でズレない)
    return (
      <View style={s.fullImgWrap}>
        <ReviewFeedbackCard completed={phase === 'result' && !preview && answers.length > 0} floating />
        <ScrollView showsVerticalScrollIndicator={!preview}>
          {/* 第1レイヤ: 模試終了(空〜桜)の全画面。画面遷移はさせず、この上に合否証明書を「空の辺り」へ別レイヤで重ねる。 */}
          <View style={{ width: winW, height: winH }}>
            {/* 背景の空。※absoluteFillだけだと新アーキで画像の実寸(intrinsic)に化ける端末があるため、必ず明示のwidth/heightで固定する。 */}
            <Image source={IMG_END} style={{ position: 'absolute', left: 0, top: 0, width: winW, height: winH }} resizeMode="cover" />
            <SafeAreaView edges={['top', 'bottom']} style={StyleSheet.absoluteFill}>
              <View style={s.topOnImg}>
                <Pressable onPress={async () => { await stopSound(); nav.goBack(); }} hitSlop={12}>
                  <Text style={s.closeOnImg}>✕</Text>
                </Pressable>
              </View>
              {/* 証明書は上部(空の辺り)へ。縦横とも画面内に必ず収まる確定サイズ。レベル(N5/N4/N3)は画像に焼き込み済。 */}
              <View style={{ alignItems: 'center', marginTop: certTop }}>
                {/* ⚠️巨大化の真因対策: Imageは必ず明示の width/height(=certW×certH)で固定する(absoluteFill+containだと端末により実寸738×1000に化ける)。 */}
                <Image source={certSrc} style={{ width: certW, height: certH }} resizeMode="contain" />
              </View>
              <View style={{ flex: 1 }} />
              {preview ? (
                <View style={s.previewFooter}>
                  <Text style={s.previewNote}>{t('mock.preview_note')}</Text>
                  <Pressable style={s.imgCloseBtn} onPress={() => nav.goBack()}><Text style={s.imgCloseT}>{t('mock.close')}</Text></Pressable>
                </View>
              ) : est ? (
                // JLPT: 合否画面は「詳細結果を見る」ボタンのみ。結果の数字・グラフは模試成績表(MockResultScreen)に一元化。
                //  区分別実測(byCat)を渡し、遷移先で得点/相対位置/偏差値を算出する。
                <View style={s.detailBtnWrap}>
                  <Pressable
                    style={s.detailBtn}
                    onPress={() => nav.navigate('MockResultDetail', { level, byCat, passed, elapsedMs: elapsed, studySessionId: route.key })}
                  >
                    <Text style={s.detailBtnT}>{t('mock.see_details_btn')}</Text>
                  </Pressable>
                  <Pressable style={s.reviewBtn} onPress={() => { setOpenMistakes(false); setPhase('review'); }}>
                    <Text style={s.reviewBtnT}>{t('mock.review_btn')}</Text>
                  </Pressable>
                  {mistakeRefs.length > 0 ? (
                    <Pressable style={s.reviewBtn} onPress={() => { setOpenMistakes(true); setPhase('review'); }}>
                      <Text style={s.reviewBtnT}>{t('quiz.review_mistakes')}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                // JFT: 成績表画面が無いので従来どおり下スクロールの要約を残す。
                <View style={s.scrollHint}><Text style={s.scrollHintT}>{t('mock.see_details')}</Text></View>
              )}
            </SafeAreaView>
            {/* 桜の吹き出し(証明書表示の少し後にふわっと出る)。合否に合わせた一言。桜の頭上・下向きの尻尾で「桜が話す」感じに。 */}
            {showBubble && (
              <Animated.View pointerEvents="none" style={[s.sakuraSpeech, { top: Math.round(winH * 0.5), opacity: bubbleOp }]}>
                <View style={s.sakuraBubble}>
                  <Text style={s.sakuraBubbleT}>{t(passed ? 'mock.sakura_pass' : 'mock.sakura_fail')}</Text>
                </View>
                <View style={s.sakuraTail} />
              </Animated.View>
            )}
          </View>

          {/* 要約シートはJFTのみ(成績表画面が無いため)。JLPTは合否画面=ボタンのみ→模試成績表へ一元化。 */}
          {!preview && isJft && (
          <View style={s.statsSheet}>
          <StudyGrowthCard sessionId={route.key} />
          <View style={s.resultHero}>
            {isJft && jftSc ? (
              <>
                <Text style={s.resultPct}>{jftSc.total}<Text style={s.resultMax}> / 250</Text></Text>
                <Text style={[s.resultTrue, jftSc.pass && { color: c.green }]}>{t(jftSc.bandKey)}{jftSc.pass ? '' : ` ・ ${t('mock.jft_pass_at')}`}</Text>
              </>
            ) : est ? (
              <>
                {/* 予想得点を客観提示(得点/満点)＋合格ライン＋合否。実力%は補足で下に小さく。 */}
                <Text style={s.predLbl}>{t('mock.pred_label')}</Text>
                <Text style={s.resultPct}>{est.score}<Text style={s.resultMax}> / {est.max}</Text></Text>
                <Text style={[s.resultTrue, passed && { color: c.green }]}>
                  {t('mock.pred_passline', { n: est.passTotal })}　・　{t(passed ? 'mock.judge_pass' : 'mock.judge_fail')}
                </Text>
                <Text style={s.predSub}>{t('mock.result_true', { n: pctTrue })}</Text>
              </>
            ) : (
              <>
                <Text style={s.resultPct}>{pct}%</Text>
                <Text style={s.resultTrue}>{t('mock.result_true', { n: pctTrue })}</Text>
              </>
            )}
            <Text style={s.resultFrac}>{t('mock.result_frac', { n: correct, m: answers.length, t: mmss(elapsed) })}</Text>
            <Text style={s.resultCap}>{t('mock.full_exam')}</Text>
            {timedOut ? <Text style={s.timeup}>{t('mock.timeup')}</Text> : null}
            {prevMock ? (
              <Text style={[s.resultDelta, { color: pct - prevMock.pct > 0 ? c.green : pct - prevMock.pct < 0 ? c.red : c.mute }]}>
                {t('mock.result_delta_base', { n: prevMock.pct, m: pct })}
                {pct - prevMock.pct > 0
                  ? t('mock.result_delta_up', { n: pct - prevMock.pct })
                  : pct - prevMock.pct < 0
                    ? t('mock.result_delta_down', { n: prevMock.pct - pct })
                    : t('mock.result_delta_same')}
              </Text>
            ) : null}
          </View>

          {est ? (
            <>
              <Text style={s.sectionH}>{t('mock.pred_sections')}</Text>
              <View style={s.heatCard}>
                {est.sections.map((sec) => (
                  <PointBar key={sec.key} label={t('mock.block_' + sec.key)} sec={sec} tc={c} s={s} />
                ))}
                <Text style={s.predNote}>{t('mock.pred_note')}</Text>
              </View>
              {/* 参考: 大問カテゴリ別の正答率(どの分野が弱いかの詳細)。 */}
              <Text style={s.sectionH}>{t('mock.section_accuracy')}</Text>
              <View style={s.heatCard}>
                {SEC_ORDER.filter((k) => byCat[k]).map((k) => (
                  <Bar key={k} label={SEC_LABEL[k]} correct={byCat[k].c} total={byCat[k].t} tc={c} s={s} />
                ))}
              </View>
            </>
          ) : (
            <>
              <Text style={s.sectionH}>{t('mock.section_weakness')}</Text>
              <View style={s.heatCard}>
                {SEC_ORDER.filter((k) => byCat[k]).map((k) => (
                  <Bar key={k} label={SEC_LABEL[k]} correct={byCat[k].c} total={byCat[k].t} tc={c} s={s} />
                ))}
              </View>
            </>
          )}

          {wrongDrill.length > 0 ? (
            <Pressable
              style={s.cta}
              onPress={() => nav.replace('Quiz', { itemIds: wrongDrill.map((w) => w.id), title: t('mock.weak_drill') })}
            >
              <Text style={s.ctaTxt}>{t('mock.drill_cta', { n: wrongDrill.length })}</Text>
            </Pressable>
          ) : (
            <Text style={s.allOk}>{t('mock.all_ok')}</Text>
          )}
          <MistakeStudyPanel refs={mistakeRefs} study={false} />
          <Pressable style={s.reviewBtn} onPress={() => setPhase('review')}>
            <Text style={s.reviewBtnT}>{t('mock.review_btn')}</Text>
          </Pressable>
          <Pressable style={s.ghost} onPress={() => nav.goBack()}>
            <Text style={s.ghostTxt}>{t('mock.close')}</Text>
          </Pressable>
          </View>
          )}
        </ScrollView>
      </View>
    );
  }

  // 選択はハイライトのみ(確定は「次へ」)。何度でも選び直せる。確定用に選択内容を pendingRef に控える。
  const onPick = (choiceIdx: number) => {
    setPicked(choiceIdx);
    pendingRef.current = {
      id: cur.id, section: cur.section, correct: choiceIdx === cur.answerIndex, picked: choiceIdx,
      label: cur.prompt ?? cur.title ?? '', drillable: cur.kind === 'word', daimon: cur.daimon,
    };
  };
  const next = async () => {
    await stopSound();
    // 「次へ」で回答を確定(選び直し可・ここで採点/記録)。passage-setはPassageSetPlayer側で採点済み。
    const pend = pendingRef.current;
    if (pend && !answers.some((a) => a.id === pend.id)) {
      mockAnswer(pend.id, pend.correct);
      setAnswers((a) => [...a, pend]);
    }
    pendingRef.current = null;
    setPicked(null);
    // ブロック(科目)内はまだ次の問題へ。科目の最後まで解いたら休憩(または結果)へ。
    if (idx + 1 < curBlock.to) setIdx((i) => i + 1);
    else sectionDone();
  };
  // passage-setステップ(読解/文章の文法)が全問回答された時にPassageSetPlayerから1回だけ呼ばれる。設問ごとにmock集計へ加算(採点は
  // PassageSetPlayer内のquizAnswerが既に記録済み=ここではMockScreenローカルの正誤集計(結果画面/区分ヒートマップ/JFT得点)のみ行う)。
  const accumulateScore = (results: PassageGrade[]) => {
    const section = cur.section;
    const label = cur.set?.passages[0]?.title ?? '';
    setAnswers((a) => [...a, ...results.map((r) => ({ id: r.id, section, correct: r.correct, picked: r.picked, label, drillable: false }))]);
  };

  const reveal = picked !== null;

  // 大問分野(ヘッダ表示)と、その大問内での現在位置。知識=大問ラベル/読解=小区分/文章の文法/聴解=区分。
  const sigOf = (it: MockItem): string =>
    it.kind === 'listening' ? 'L:' + (it.grpKey ?? '')
      : it.daimon ? 'K:' + it.daimon
        : it.kind === 'passageSet' ? (it.section === 'bunpou' ? 'PG' : 'R:' + (it.set?.subtype ?? ''))
          : 'S:' + it.section;
  const grpKeyOf = (it: MockItem): string | undefined =>
    it.kind === 'listening' ? it.grpKey
      : it.daimon ? DAIMON_LABEL[it.daimon]
        : it.kind === 'passageSet' ? (it.section === 'bunpou' ? DAIMON_LABEL.passage_grammar : READING_SUB_LABEL[it.set?.subtype ?? ''])
          : (isJft ? JFT_SEC_LABEL : SEC_LABEL)[it.section];
  const curSig = sigOf(cur);
  let gStart = idx; while (gStart > curBlock.from && sigOf(exam[gStart - 1]) === curSig) gStart--;
  let gEnd = idx; while (gEnd + 1 < curBlock.to && sigOf(exam[gEnd + 1]) === curSig) gEnd++;
  const grpLabelKey = grpKeyOf(cur);
  const grpLabel = grpLabelKey ? t(grpLabelKey) : (multiBlock ? t(curBlock.label) : '');

  return (
    <SafeAreaView style={s.c}>
      <View style={s.topWrap}>
        <View style={s.topRow}>
          <Pressable onPress={async () => { await stopSound(); nav.goBack(); }} hitSlop={12}>
            <Text style={s.close}>✕</Text>
          </Pressable>
          {multiBlock ? <Text style={s.blockTag}>{t(curBlock.label)}</Text> : <View />}
          {/* 【開発用】現ブロックの設問を全カットして次の休憩(最終ブロックなら模試終了)へワープ。 */}
          {state.settings.devMockSkip === true
            ? <Pressable onPress={sectionDone} hitSlop={8} style={s.devSkip}><Text style={s.devSkipT}>{t('mock.dev_next_break')}</Text></Pressable>
            : <View style={{ width: 20 }} />}
        </View>
        {/* ★制限時間を最上部に大きく目立たせる */}
        <View style={[s.timerBox, remainingMs <= 60000 ? s.timerBoxLow : null]}>
          <Text style={s.timerBoxLbl}>{t('mock.time_left')}</Text>
          <Text style={[s.timerBig, remainingMs <= 60000 ? s.timerLow : null]}>{mmss(remainingMs)}</Text>
        </View>
        {/* 大問分野（大問内の 現在/総数）＋ 問題IDを小さく */}
        <View style={s.daimonRow}>
          <Text style={s.secTag} numberOfLines={1}>{grpLabel}　{idx - gStart + 1} / {gEnd - gStart + 1}</Text>
          <Text style={s.qidText}>ID: {cur.idLabel ?? cur.id}</Text>
        </View>
      </View>

      {cur.kind === 'passageSet' && cur.set ? (
        // 読解/文章の文法=1文章＋全設問を一括提示。採点は設問単位(PassageSetPlayerのonGraded)。「次へ」もPassageSetPlayer側で統一。
        <PassageSetPlayer key={cur.set.id} set={cur.set} mock isLast={idx + 1 >= curBlock.to && blockIdx + 1 >= blocks.length} onNext={next} onGraded={accumulateScore} />
      ) : (
        <View style={{ flex: 1 }}>
        <ScrollView ref={questionScrollRef} contentContainerStyle={s.body}>
          {cur.kind === 'word' ? (
            <StudyPrompt study={false} style={s.promptCard}>
              {cur.furi ? (
                // ふりがな付き問題文=レベル適応ルビ(同レベル以上の漢字のみ)。①漢字読みは対象語のルビを抑止。
                <RubyText text={cur.furi} target={cur.furiTarget} style={s.mockSentence} hitStyle={s.exHit} rubyStyle={s.mockRuby} rubyGate={rubyGate} noRubyOnHit={cur.noTargetRuby} center />
              ) : (
                <>
                  {cur.prompt ? <Text style={s.prompt}>{cur.prompt}</Text> : null}
                  {cur.example ? (
                    <Text style={s.readingHint}>
                      {cur.example.map((sg, i) => (
                        <Text key={i} style={sg.hit ? s.exHit : undefined}>{sg.text}</Text>
                      ))}
                    </Text>
                  ) : cur.reading ? (
                    <Text style={s.readingHint}>{cur.reading}</Text>
                  ) : null}
                </>
              )}
              <Text style={s.qtext}>{cur.question}</Text>
            </StudyPrompt>
          ) : (
            <StudyPrompt study={false}>
              <Text style={s.passTitle}>{cur.title}</Text>
              {(() => {
                const remaining = LISTEN_MAX - playCount;
                const used = remaining <= 0; // 上限に達したら再生不可(本番=JLPT 1回/JFT 2回)
                return (
                  <StudyAudioButton study={false} playing={playing} onPress={play} disabled={used && !playing}
                    label={playing ? t('mock.playing') : used ? t('mock.play_used', { n: LISTEN_MAX }) : isJft ? t('mock.play_jft', { n: remaining }) : t('mock.play_audio')} />
                );
              })()}
              {/* 模試中はスクリプトを出さない(最後の「解答・解説」でまとめて表示)。 */}
            </StudyPrompt>
          )}

          {cur.kind !== 'word' ? <RubyText text={cur.question ?? ''} style={s.qtextBig} rubyStyle={s.mockRuby} rubyGate={rubyGate} /> : null}

          <StudyChoiceList study={false} choices={cur.choices} selectedIndex={picked} onSelect={onPick}
            numbersOnly={!!cur.audioChoices}
            renderChoice={(ch, _index, textStyle) => <RubyText text={ch} style={textStyle} rubyStyle={s.mockRuby} rubyGate={rubyGate} />} />

          {!reveal && <Text style={s.hint}>{t('mock.hint')}</Text>}
        </ScrollView>
        {reveal && <AnswerFooter onNext={next} nextKind={idx + 1 >= curBlock.to && blockIdx + 1 >= blocks.length ? 'result' : 'next'} />}
        </View>
      )}
    </SafeAreaView>
  );
}

function Bar({ label, correct, total, tc, s }: { label: string; correct: number; total: number; tc: ThemeColors; s: Styles }) {
  const t = useT();
  const pct = total ? Math.round((100 * correct) / total) : 0;
  const color = pct >= 80 ? tc.green : pct >= 50 ? tc.amber : tc.red;
  return (
    <View style={s.barRow}>
      <Text style={s.barLabel}>{t(label)}</Text>
      <View style={s.barTrack}><View style={[s.barFill, { width: `${pct}%`, backgroundColor: color }]} /></View>
      <Text style={[s.barPct, { color }]}>{pct}%</Text>
      <Text style={s.barFrac}>{correct}/{total}</Text>
    </View>
  );
}

// 得点区分の予想得点バー: 得点/満点＋足切りライン(｜)。足切り未満は赤＋⚠。
function PointBar({ label, sec, tc, s }: { label: string; sec: { score: number; max: number; min: number; below: boolean }; tc: ThemeColors; s: Styles }) {
  const frac = sec.max > 0 ? sec.score / sec.max : 0;
  const minFrac = sec.max > 0 ? sec.min / sec.max : 0;
  const color = sec.below ? tc.red : frac >= minFrac * 1.3 ? tc.green : tc.amber;
  return (
    <View style={s.barRow}>
      <Text style={s.pbLabel} numberOfLines={1}>{label}</Text>
      <View style={s.barTrack}>
        <View style={[s.barFill, { width: `${Math.round(frac * 100)}%`, backgroundColor: color }]} />
        <View style={[s.pbCut, { left: `${Math.round(minFrac * 100)}%` }]} />
      </View>
      <Text style={[s.pbPts, sec.below && { color: tc.red }]}>{sec.score}/{sec.max}{sec.below ? ' ⚠' : ''}</Text>
    </View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    c: { flex: 1, backgroundColor: c.bg },
    body: { padding: spacing.lg, gap: spacing.md },
    // 出題中(exam)画面の上部バー(閉じる/タイマー/進捗+区分タグ)。passage-setはPassageSetPlayer(自前ScrollView)を
    // ネストさせない為、ScrollViewの外に出して常設表示する(word/listening/passageSet共通)。
    topWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.sm, gap: spacing.sm },
    close: { fontSize: ty.h2, color: c.mute },
    timerLow: { color: c.red },
    timeup: { fontSize: ty.small, color: c.red, fontWeight: '800', marginTop: spacing.xs },
    secTag: { fontSize: ty.tiny, fontWeight: '800', color: c.blue, letterSpacing: 1, flexShrink: 1 },
    topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    blockTag: { fontSize: ty.tiny, color: c.mute, fontWeight: '800', flex: 1, textAlign: 'center' },
    devSkip: { backgroundColor: c.amber, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
    devSkipT: { fontSize: ty.tiny, color: '#fff', fontWeight: '900' },
    timerBox: { alignSelf: 'center', alignItems: 'center', backgroundColor: c.bgSoft, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingVertical: spacing.xs, paddingHorizontal: spacing.xl, marginTop: spacing.xs },
    timerBoxLow: { backgroundColor: c.ngBg, borderColor: c.red },
    timerBoxLbl: { fontSize: ty.tiny, color: c.mute, fontWeight: '800', letterSpacing: 1 },
    timerBig: { fontSize: 30, fontWeight: '900', color: c.ink, fontVariant: ['tabular-nums'], lineHeight: 34 },
    daimonRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm, gap: spacing.sm },
    qidText: { fontSize: ty.tiny, color: c.faint, fontWeight: '700' },
    // 休憩/開始画面・模試終了画面(全画面イラスト＋半透明パネル)
    fullImgWrap: { flex: 1, backgroundColor: '#000' },
    breakOverlay: { flex: 1, justifyContent: 'space-between', padding: spacing.lg },
    breakTopGroup: { gap: spacing.md },
    breakTop: { flexDirection: 'row' },
    breakBack: { backgroundColor: 'rgba(20,16,10,0.55)', borderRadius: 999, paddingVertical: 6, paddingHorizontal: 14 },
    breakBackT: { color: '#fff', fontSize: ty.small, fontWeight: '800' },
    // 桜の吹き出し(休憩画面の中ほど=桜の上あたり)。ねぎらい/休憩/準備の台詞。
    restBubble: { alignSelf: 'center', maxWidth: 460, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, gap: 6, alignItems: 'center' },
    restLine: { fontSize: ty.body, color: '#3a2e1f', fontWeight: '800', textAlign: 'center', lineHeight: 24 },
    breakPanel: { backgroundColor: 'rgba(255,255,255,0.94)', borderRadius: radius.lg, padding: spacing.lg, alignItems: 'center', gap: 4 },
    breakNextLbl: { fontSize: ty.tiny, color: '#6b5b45', fontWeight: '800', letterSpacing: 1 },
    breakNext: { fontSize: ty.h2, color: '#241a10', fontWeight: '900', textAlign: 'center' },
    breakMeta: { fontSize: ty.small, color: '#3a2f20', fontWeight: '800', fontVariant: ['tabular-nums'], marginTop: 2 },
    breakWarn: { fontSize: ty.small, color: '#b4531f', fontWeight: '800', textAlign: 'center', marginTop: spacing.sm, lineHeight: 22 },
    breakBtn: { width: '100%', backgroundColor: c.blue, borderRadius: radius.lg, paddingVertical: spacing.md, alignItems: 'center', marginTop: spacing.sm },
    breakBtnT: { color: '#fff', fontSize: ty.body, fontWeight: '900', letterSpacing: 1, textAlign: 'center' },
    // 模試終了(桜のねぎらい吹き出しは中ほどへ / 計算ボタンは下部)
    endMid: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing.lg },
    endBtnBar: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
    endBubble: { backgroundColor: 'rgba(255,255,255,0.93)', borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, gap: 3, alignSelf: 'center', maxWidth: 360 },
    endBubbleT: { fontSize: ty.body, color: '#241a10', fontWeight: '700', lineHeight: 25, textAlign: 'center' },
    // 結果計算バー(模試終了画面の上に半透明パネル)
    calcOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
    calcPanel: { width: '90%', backgroundColor: 'rgba(255,255,255,0.94)', borderRadius: radius.lg, padding: spacing.lg, alignItems: 'center', gap: spacing.md },
    calcH: { fontSize: ty.h2, fontWeight: '900', color: '#241a10' },
    calcTrack: { width: '100%', height: 9, borderRadius: 999, backgroundColor: '#e9e1d3', overflow: 'hidden' },
    calcFill: { height: '100%', backgroundColor: c.blue, borderRadius: 999 },
    calcPct: { fontSize: ty.h1, fontWeight: '900', color: c.blue, fontVariant: ['tabular-nums'] },
    // 証明書に重ねるレベル文字(元N3の位置・濃紺のセリフ体で証明書に馴染ませる)
    // レベル文字。数字が下がらない字形(ライニング数字)のセリフ体にする=NとN以外の数字が同じ高さ・同じベースラインで揃う(Georgiaは旧字体数字でズレる)。
    previewNote: { fontSize: ty.small, color: '#fff', fontWeight: '800', textAlign: 'center', textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
    // 結果画面(模試終了の全画面＋証明書オーバーレイ)。上部バー・スクロール誘導は空の上に載るので白＋影で視認性確保。
    topOnImg: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
    closeOnImg: { fontSize: ty.h2, color: '#fff', fontWeight: '800', textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
    previewFooter: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, alignItems: 'center', gap: spacing.sm },
    imgCloseBtn: { alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.94)', borderRadius: radius.lg, paddingVertical: spacing.md, alignItems: 'center' },
    imgCloseT: { color: '#241a10', fontSize: ty.body, fontWeight: '900', letterSpacing: 1, textAlign: 'center' },
    detailBtnWrap: { alignItems: 'center', paddingBottom: spacing.sm },
    detailBtn: { backgroundColor: c.pink, borderRadius: radius.pill, paddingVertical: 13, paddingHorizontal: 32, marginBottom: spacing.sm, shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
    detailBtnT: { color: '#fff', fontWeight: '900', fontSize: ty.body, textAlign: 'center' },
    scrollHint: { paddingBottom: spacing.md, alignItems: 'center' },
    scrollHintT: { fontSize: ty.small, color: '#fff', fontWeight: '800', textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
    statsSheet: { backgroundColor: c.bg, padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },
    // 桜の吹き出し(合否コメント)。桜の頭上に浮かせ、下向きの尻尾で発話者=桜を示す。
    sakuraSpeech: { position: 'absolute', left: spacing.lg, right: spacing.lg, alignItems: 'center' },
    sakuraBubble: { backgroundColor: 'rgba(255,255,255,0.96)', borderRadius: radius.lg, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, maxWidth: 340, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
    sakuraBubbleT: { fontSize: ty.body, color: '#241a10', fontWeight: '700', lineHeight: 23, textAlign: 'center' },
    sakuraTail: { width: 0, height: 0, borderLeftWidth: 9, borderRightWidth: 9, borderTopWidth: 12, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: 'rgba(255,255,255,0.96)', marginTop: -1 },
    promptCard: {
      paddingVertical: spacing.xl, alignItems: 'center', gap: spacing.xs, minHeight: 130, justifyContent: 'center',
    },
    prompt: { fontSize: 30, fontWeight: '800', color: c.ink, textAlign: 'center' },
    readingHint: { fontSize: ty.small, color: c.mute },
    mockSentence: { fontSize: ty.h2, lineHeight: 32, color: c.ink },
    mockRuby: { fontSize: 10, lineHeight: 12, color: c.mute, textAlign: 'center' },
    exHit: { color: c.ink, textDecorationLine: 'underline' },
    qtext: { fontSize: ty.small, color: c.faint, marginTop: spacing.sm },
    passTitle: { fontSize: ty.tiny, fontWeight: '800', color: c.mute, letterSpacing: 1 },
    choiceTxtWrap: { flex: 1 },
    qtextBig: { fontSize: ty.h2, fontWeight: '700', color: c.ink },
    // 解答・解説まとめ画面(review)
    reviewBtn: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.blue, borderRadius: radius.pill, paddingVertical: 12, paddingHorizontal: 28, alignItems: 'center', alignSelf: 'center', marginTop: spacing.xs },
    reviewBtnT: { color: c.blueDark, fontWeight: '800', fontSize: ty.body, textAlign: 'center' },
    rvTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: c.line },
    rvTitle: { fontSize: ty.h2, fontWeight: '800', color: c.ink },
    rvBody: { padding: spacing.lg, gap: spacing.md },
    rvGroup: { fontSize: ty.small, fontWeight: '800', color: c.blueDark, letterSpacing: 0.5, marginTop: spacing.sm },
    rvPassage: { gap: spacing.sm },
    rvPassageInner: { backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1, borderColor: c.line, padding: spacing.md, gap: 2 },
    rvPassageTitle: { fontSize: ty.body, fontWeight: '800', color: c.ink },
    rvPassageBody: { fontSize: ty.small, color: c.ink2, lineHeight: 24 },
    rvCard: { backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1, borderColor: c.line, padding: spacing.md, gap: spacing.xs },
    rvHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    rvBadge: { fontSize: ty.small, fontWeight: '900', paddingHorizontal: 8, paddingVertical: 1, borderRadius: radius.sm, overflow: 'hidden' },
    rvOk: { color: '#fff', backgroundColor: c.green },
    rvNg: { color: '#fff', backgroundColor: c.red },
    rvQno: { fontSize: ty.small, fontWeight: '800', color: c.mute, flex: 1 },
    rvSentence: { fontSize: ty.body, color: c.ink, lineHeight: 24 },
    rvScriptBox: { backgroundColor: c.bgSoft, borderRadius: radius.sm, padding: spacing.sm, gap: 2 },
    rvScriptLbl: { fontSize: ty.tiny, fontWeight: '800', color: c.mute },
    rvScript: { fontSize: ty.small, color: c.ink2, lineHeight: 22 },
    rvQ: { fontSize: ty.body, color: c.ink, fontWeight: '600' },
    rvChoices: { gap: 6, marginTop: 2 },
    rvChoice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: c.line, borderRadius: radius.sm, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
    rvChoiceOk: { borderColor: c.green, backgroundColor: c.okBg },
    rvChoiceMine: { borderColor: c.red, backgroundColor: c.ngBg },
    rvChoiceTxt: { fontSize: ty.small, color: c.ink2 },
    rvCorrectTag: { fontSize: ty.tiny, fontWeight: '800', color: c.green },
    rvMineTag: { fontSize: ty.tiny, fontWeight: '800', color: c.red },
    rvExplain: { backgroundColor: c.bgSoft, borderRadius: radius.sm, borderLeftWidth: 3, borderLeftColor: c.blue, padding: spacing.sm, marginTop: 2 },
    rvExplainLbl: { fontSize: ty.tiny, fontWeight: '800', color: c.blueDark, marginBottom: 2 },
    rvExplainTxt: { fontSize: ty.small, color: c.ink, lineHeight: 21 },
    cta: { backgroundColor: c.blue, borderRadius: radius.lg, padding: spacing.md, alignItems: 'center', marginTop: spacing.xs },
    ctaTxt: { color: '#ffffff', fontSize: ty.body, fontWeight: '800', textAlign: 'center' },
    hint: { fontSize: ty.tiny, color: c.faint, textAlign: 'center' },
    // result
    resultHero: { backgroundColor: c.surface, borderRadius: radius.xl, borderWidth: 1, borderColor: c.line, paddingVertical: spacing.xl, alignItems: 'center' },
    resultPct: { fontSize: 64, fontWeight: '800', color: c.ink, lineHeight: 70 },
    resultTrue: { fontSize: ty.body, fontWeight: '800', color: c.blue, marginTop: 2 },
    resultMax: { fontSize: ty.h2, fontWeight: '800', color: c.faint },
    predLbl: { fontSize: ty.small, fontWeight: '800', color: c.mute, letterSpacing: 1, marginBottom: 2 },
    predSub: { fontSize: ty.small, color: c.faint, fontWeight: '700', marginTop: 2 },
    predNote: { fontSize: ty.tiny, color: c.faint, marginTop: spacing.xs, lineHeight: 15 },
    pbLabel: { fontSize: ty.small, color: c.ink2, width: 92 },
    pbCut: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: c.ink2, opacity: 0.55 },
    pbPts: { fontSize: ty.small, fontWeight: '800', color: c.ink2, width: 66, textAlign: 'right', fontVariant: ['tabular-nums'] },
    resultFrac: { fontSize: ty.body, color: c.mute, marginTop: spacing.xs },
    resultCap: { fontSize: ty.tiny, color: c.faint, marginTop: spacing.xs, letterSpacing: 1 },
    resultDelta: { fontSize: ty.small, color: c.mute, fontWeight: '700', marginTop: spacing.sm },
    sectionH: { fontSize: ty.small, fontWeight: '800', color: c.ink2, marginTop: spacing.sm },
    heatCard: { backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, padding: spacing.md, gap: spacing.sm },
    barRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    barLabel: { fontSize: ty.small, color: c.ink2, width: 76 },
    barTrack: { flex: 1, height: 10, borderRadius: radius.pill, backgroundColor: c.bgSoft, overflow: 'hidden' },
    barFill: { height: 10, borderRadius: radius.pill },
    barPct: { fontSize: ty.small, fontWeight: '800', width: 38, textAlign: 'right' },
    barFrac: { fontSize: ty.tiny, color: c.faint, width: 34, textAlign: 'right' },
    allOk: { fontSize: ty.body, fontWeight: '700', color: c.green, textAlign: 'center', marginTop: spacing.sm },
    ghost: { padding: spacing.md, alignItems: 'center', marginTop: spacing.xs },
    ghostTxt: { color: c.mute, fontSize: ty.body, fontWeight: '700', textAlign: 'center' },
  });

import StudyLayout from '../components/StudyLayout';
import StudyChoiceList from '../components/StudyChoiceList';
import StudyPrompt, { StudyInstruction } from '../components/StudyPrompt';
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { spacing, type as ty, type ThemeColors } from '../theme';
import { useStudyColors } from '../components/StudyPresentation';
import AppButton from '../components/AppButton';
import { useAppState, useAppActions } from '../store/store';
import { type SaveRef } from '../store/state';
import { progressSnapshot } from '../store/selectors';
import { useT, meaningL1, pickTr } from '../i18n';
import AfterStudyReward from '../components/AfterStudyReward';
import { useStudyXpStart } from '../components/StudyGrowthCard';
import AnswerFooter from '../components/AnswerFooter';
import AnswerStudyPanel from '../components/AnswerStudyPanel';
import { distinctStudyRefs } from '../data/answerStudy';
import { walletPoints } from '../store/wallet';
import { resolveStudiedWords, type StudiedQuestion } from '../data/studiedWords';

import DevIdPicker from '../components/DevIdPicker';
import { allWordsFor, rubyNeeded } from '../data';
import { buildUnitQueue, makeQuestion, EXAM_FORMATS } from '../quiz/quiz';
import { daimonUnitIds, problemPickerEntries, questionForUnit, mojiDaimons, BUNPOU_DAIMON } from '../data/daimon';
import type { StudyItem } from '../data';
import type { RootStackParamList } from '../navigation/types';
import RubyText from '../components/RubyText';
import { useSessionGate } from '../pro/useSessionGate';
import LimitReachedSheet from '../pro/LimitReachedSheet';

const SESSION_SIZE = 10;
// 文法ミックス出題用の大問(passage_grammarはセット形式=questionForUnitで単問化できないため除外。専用画面PassageGrammarScreenへ)。
const MIX_BUNPOU_DAIMON = BUNPOU_DAIMON.filter((d) => d !== 'passage_grammar');

export default function QuizScreen() {
  const nav = useNavigation();
  // 1日の回数ゲート(共通)。GATING_ENABLED=false の間は素通りする。
  const gate = useSessionGate();
  const [gateAllowed, setGateAllowed] = useState<boolean | null>(null);
  useEffect(() => { setGateAllowed(gate.begin()); }, []); // 画面に入った時に1回だけ
  const route = useRoute<RouteProp<RootStackParamList, 'Quiz'>>();
  const category = route.params?.category ?? 'all';
  const itemIds = route.params?.itemIds;
  const title = route.params?.title;
  const daimon = route.params?.daimon; // 大問学習(本番の大問を固定形式で連続出題・状態は「項目#大問」キー)
  const state = useAppState();
  const { settings, items } = state;
  const { quizAnswer } = useAppActions();
  const c = useStudyColors();
  const s = useMemo(() => makeStyles(c), [c]);
  const t = useT();
  // レベル適応ルビ: ユーザーのレベル以上(同レベル含む)の漢字群にだけ読みを振る。
  const rubyGate = (run: string) => rubyNeeded(run, settings.level);

  // 誤答プール＆弱点ドリルの照合は全語(学習＋模試専用)。
  const pool = useMemo(() => [...allWordsFor(settings.level, 'moji_goi'), ...allWordsFor(settings.level, 'bunpou')], [settings.level]);
  // 大問モードはユニットid(string)、それ以外はStudyItemのキュー。
  const [queue, setQueue] = useState<(StudyItem | string)[]>(() => {
    if (daimon) return buildUnitQueue(daimonUnitIds(settings.level, daimon, 'learn'), items, Date.now(), SESSION_SIZE);
    if (itemIds && itemIds.length) {
      // 模試の弱点ドリルも復習/学習と同じ検証済みバンクから出す。idは模試が daimonUnitIds→questionForUnit で
      // 出した検証済みユニット＝文字列のまま questionForUnit で描く(makeQuestionの自動生成＝文法2正解バグ源を通さない)。
      return itemIds.filter((id) => !!questionForUnit(id));
    }
    // 学習(バランス/カテゴリ)も検証済の大問バンクから出題(makeQuestionの曖昧な意味当てクイズを廃止＝一意性確保)。
    // 文章の文法(passage_grammar)は questionForUnit で解決できないセット形式なので、ミックス出題からは除外(専用のPassageGrammarScreenへ)。
    const vocabFormats = mojiDaimons(settings.level);
    const daimons = category === 'moji_goi' ? vocabFormats : category === 'bunpou' ? MIX_BUNPOU_DAIMON : [...vocabFormats, ...MIX_BUNPOU_DAIMON];
    return buildUnitQueue(daimons.flatMap((d) => daimonUnitIds(settings.level, d, 'learn')), items, Date.now(), SESSION_SIZE);
  });
  const [idx, setIdx] = useState(0);
  const [exactProblemId, setExactProblemId] = useState<string>();
  const [pickerOpen, setPickerOpen] = useState(false); // 開発用: 問題IDタップで同じ大問の全問へジャンプ
  const [picked, setPicked] = useState<number | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [before] = useState(() => progressSnapshot(state, Date.now()));
  const [walletStart] = useState(() => walletPoints(state));
  const xpStart = useStudyXpStart();
  const [studiedRefs, setStudiedRefs] = useState<{ ref?: SaveRef; correct: boolean; q?: StudiedQuestion }[]>([]); // この回に学習した語(終了時にまとめて私の単語帳へ・正誤も)＋問題スナップショット(正誤表の振り返り用)。refが無い(辞書に無い)問題も記録する

  // 【開発用】同じ大問の全問へジャンプ(問題IDタップ)。開発ビルド or 7回タップで解禁した端末のみ。大問モードのみ有効。
  const devTools = __DEV__ || state.settings.devToolsUnlocked === true;
  const canDevPick = devTools && !!daimon;
  const devEntries = useMemo(
    () => (canDevPick && daimon ? problemPickerEntries(settings.level, daimon) : new Map<string, string>()),
    [canDevPick, daimon, settings.level],
  );
  const devIds = useMemo(() => [...devEntries.keys()], [devEntries]);
  const jumpTo = (problemId: string) => {
    if (!daimon) return;
    const unit = devEntries.get(problemId);
    if (!unit) return;
    const all = daimonUnitIds(settings.level, daimon, 'all');
    const pos = all.indexOf(unit);
    if (pos < 0) return;
    setQueue(all);
    setIdx(pos);
    setExactProblemId(problemId);
    setPicked(null);
    setPickerOpen(false);
  };

  const item = queue[idx];
  const answerId = typeof item === 'string' ? item : item?.id; // quizAnswer/SRSのキー(大問=項目#大問)
  const question = useMemo(
    () => (!item ? null : typeof item === 'string' ? questionForUnit(item, Math.random, false, exactProblemId) : makeQuestion(item, pool, Math.random, EXAM_FORMATS)),
    [answerId, idx, exactProblemId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 解答後は自動で進めず、解説を確認してから「次へ」で進む(ユーザー要望: 回答後に解説を読める)。
  const advance = () => {
    setExactProblemId(undefined);
    setPicked(null);
    setIdx((i) => i + 1);
  };

  if (gateAllowed === null) return null;
  if (!gateAllowed) return <LimitReachedSheet onClose={() => nav.goBack()} />;

  if (!item || !question) {
    const after = progressSnapshot(state, Date.now());
    return (
      <SafeAreaView style={s.c}>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, alignItems: 'center', flexGrow: 1, justifyContent: 'center' }}>
          <AfterStudyReward
            xpStart={xpStart}
            words={resolveStudiedWords(studiedRefs, meaningL1(settings))}
            studyAttempts={studiedRefs.flatMap((attempt) => attempt.q ? [attempt.q] : [])}
            reviewByRef={Object.fromEntries(studiedRefs.filter((r) => r.q && r.ref).map((r) => [r.ref!.type + ':' + r.ref!.id, r.q!]))}
            shellsEarned={Math.max(0, walletPoints(state) - walletStart)}
            scored={after.touched - before.touched}
            accuracy={answered ? Math.round((correctCount / answered) * 100) : 0}
            correct={correctCount}
            total={answered}
            mode="quiz"
          />
          {/* 既に結果表示中。ボタンは「結果を見る」ではなくホームへ戻る(他ドリル画面と統一)。 */}
          <AppButton label={t('reading.backToHome')} onPress={() => nav.goBack()} full={false} style={{ marginTop: spacing.sm }} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const studyRefs = distinctStudyRefs(question.saveRef ? [question.saveRef] : []);
  const onPick = (choiceIdx: number) => {
    if (picked !== null) return;
    const isCorrect = choiceIdx === question.answerIndex;
    setPicked(choiceIdx);
    setStudiedRefs((r) => [...r, { ref: question.saveRef, correct: isCorrect, q: {
      itemId: question.itemId, prompt: question.prompt, example: question.example, furi: question.furi, furiTarget: question.furiTarget,
      noTargetRuby: question.noTargetRuby, question: question.question, choices: question.choices, answerIndex: question.answerIndex,
      studyRefs, picked: choiceIdx, explain: question.explain ?? question.orderSentence, correct: isCorrect,
    } }]); // 全問=正誤＋問題スナップショットを蓄積(辞書に無い問題も残す=学習後リストに意味空欄で出す)
    if (answerId) quizAnswer(answerId, isCorrect);
    setAnswered((a) => a + 1);
    if (isCorrect) setCorrectCount((c) => c + 1);
    // 不正解でも同じ問題をこの回に再出題しない(＝多くは10問固定)。苦手は次回以降にSRSで自然に戻る。
  };

  const total = queue.length;

  return (
    <StudyLayout current={idx + 1} total={total} title={title} id={question.idLabel ?? question.problemId ?? question.itemId ?? answerId} onClose={() => nav.goBack()} onPressId={canDevPick ? () => setPickerOpen(true) : undefined} onReport={() => (nav.navigate as (n: string, p?: Record<string, unknown>) => void)('BugReport', { itemId: question.problemId ?? question.itemId ?? answerId, level: settings.level, daimon: title, screen: 'Quiz' })} reportA11y={t('bug.report')}  footer={picked !== null ? <AnswerFooter study correct={picked === question.answerIndex} onNext={advance} nextKind={idx + 1 >= total ? 'result' : 'next'} /> : null}>
        {canDevPick ? <DevIdPicker visible={pickerOpen} ids={devIds} currentId={question.problemId ?? question.itemId} onPick={jumpTo} onClose={() => setPickerOpen(false)} /> : null}

        {!!question.question && <StudyInstruction>{question.question}</StudyInstruction>}
        <StudyPrompt>
          {question.furi ? (
            // ふりがな付き問題文=レベル適応ルビ(同レベル以上の漢字のみ)。①漢字読みは対象語のルビを抑止。
            <RubyText text={question.furi} target={question.furiTarget} style={s.sentence} hitStyle={s.exHit} rubyStyle={s.qRuby} rubyGate={rubyGate} noRubyOnHit={question.noTargetRuby} center />
          ) : (
            <>
              {question.prompt ? (
                /[（(][^）)]*[）)]/.test(question.prompt) ? (
                  // ふりがな付き提示文(JFT表現の場面文など)は素のTextだと括弧のまま出るのでルビ化する。
                  <RubyText text={question.prompt} target={question.furiTarget} style={[s.prompt, question.prompt.length > 10 && s.promptLong]} hitStyle={s.exHit} rubyStyle={s.qRuby} rubyGate={rubyGate} center />
                ) : (
                  <Text style={[s.prompt, question.prompt.length > 10 && s.promptLong]}>{question.prompt}</Text>
                )
              ) : null}
              {question.example ? (
                <Text style={question.prompt ? s.reading : s.sentence}>
                  {question.example.map((sg, i) => (
                    <Text key={i} style={sg.hit ? s.exHit : undefined}>{sg.text}</Text>
                  ))}
                </Text>
              ) : question.reading ? (
                <Text style={s.reading}>{question.reading}</Text>
              ) : null}
            </>
          )}
        </StudyPrompt>

        <StudyChoiceList choices={question.choices} selectedIndex={picked} answerIndex={question.answerIndex}
          revealed={picked !== null} onSelect={onPick}
          renderChoice={(ch, _index, textStyle) => /[（(]/.test(ch)
            ? <RubyText text={ch} style={textStyle} rubyStyle={s.cRuby} rubyGate={rubyGate} />
            : <Text style={textStyle}>{ch}</Text>} />

        {picked !== null ? (
          <AnswerStudyPanel key={idx} refs={studyRefs} incorrect={picked !== question.answerIndex} />
        ) : null}

        {/* 文の組み立て: 回答後に「正しい文(日本語順)＋母語の意味」を表示(データのある問題のみ)。 */}
        {picked !== null && question.orderSentence ? (
          <View style={{ marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: c.surface, borderWidth: 1, borderColor: c.blueLight, gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: '800', color: c.blue, textAlign: 'center', letterSpacing: 1 }}>{t('quiz.correct_sentence')}</Text>
            <RubyText text={question.orderSentence} style={{ fontSize: 18, fontWeight: '700', color: c.ink, textAlign: 'center' }} rubyStyle={s.qRuby} rubyGate={rubyGate} center />
            {pickTr(meaningL1(settings), question.orderMeaningTr) ? (
              <Text style={{ fontSize: 14, color: c.ink2, textAlign: 'center' }}>{pickTr(meaningL1(settings), question.orderMeaningTr)}</Text>
            ) : null}
          </View>
        ) : null}
        {/* 本文対訳: 回答後に問題文の下へ母語(en/ne)の意味を表示(データのある問題のみ)。 */}
        {picked !== null && pickTr(meaningL1(settings), question.promptTransTr) ? (
          <View style={{ marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: c.surface, borderWidth: 1, borderColor: c.blueLight, gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: '800', color: c.blue, textAlign: 'center', letterSpacing: 1 }}>{t('quiz.sentence_meaning')}</Text>
            <Text style={{ fontSize: 15, color: c.ink2, textAlign: 'center' }}>{pickTr(meaningL1(settings), question.promptTransTr)}</Text>
          </View>
        ) : null}
        {/* 用法: 回答後に「正解の文の意味」を表示(誤答は訳さない=わざと不自然な日本語のため)。 */}
        {picked !== null && pickTr(meaningL1(settings), question.answerTransTr) ? (
          <View style={{ marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: c.surface, borderWidth: 1, borderColor: c.blueLight, gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: '800', color: c.blue, textAlign: 'center', letterSpacing: 1 }}>{t('quiz.answer_meaning')}</Text>
            <Text style={{ fontSize: 15, color: c.ink2, textAlign: 'center' }}>{pickTr(meaningL1(settings), question.answerTransTr)}</Text>
          </View>
        ) : null}
        {/* 言い換え: 回答後に「本文の意味＋各選択肢の意味」を表示(誤答も正当な日本語語ゆえ訳あり)。番号は選択肢と同じ。 */}
        {picked !== null && question.choiceTransTr ? (
          <View style={{ marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: c.surface, borderWidth: 1, borderColor: c.blueLight, gap: 4 }}>
            {pickTr(meaningL1(settings), question.synonymSentenceTr) ? (
              <Text style={{ fontSize: 14, color: c.ink2, textAlign: 'center', marginBottom: 4 }}>{pickTr(meaningL1(settings), question.synonymSentenceTr)}</Text>
            ) : null}
            <Text style={{ fontSize: 12, fontWeight: '800', color: c.blue, textAlign: 'center', letterSpacing: 1 }}>{t('quiz.choice_meanings')}</Text>
            {question.choices.map((_, i) => {
              const m = pickTr(meaningL1(settings), question.choiceTransTr)?.[i];
              if (!m) return null;
              const isAns = i === question.answerIndex;
              return (
                <Text key={i} style={{ fontSize: 13, color: isAns ? c.green : c.ink2 }}>{`${i + 1}. ${m}${isAns ? ' ✓' : ''}`}</Text>
              );
            })}
          </View>
        ) : null}
        {picked === null && <Text style={s.hint}>{t('quiz.hint')}</Text>}
    </StudyLayout>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  c: { flex: 1, backgroundColor: c.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
  prompt: { fontSize: 34, fontWeight: '800', color: c.ink },
  promptLong: { fontSize: ty.h2, lineHeight: 30, textAlign: 'left', alignSelf: 'stretch' }, // 穴埋め/バンク=長文プロンプト

  reading: { fontSize: ty.small, color: c.mute },
  sentence: { fontSize: ty.h2, lineHeight: 32, color: c.ink, textAlign: 'left', alignSelf: 'stretch' }, // 言い換え=文＋下線を主表示

  exHit: { color: c.blueDark, textDecorationLine: 'underline' },
  qRuby: { fontSize: 10, lineHeight: 12, color: c.mute, textAlign: 'center' },
  cRuby: { fontSize: 9, lineHeight: 11, color: c.faint, textAlign: 'center' },
  hint: { fontSize: ty.tiny, color: c.faint, textAlign: 'center', marginTop: spacing.sm },
  bigEmoji: { fontSize: 56 },
  doneTitle: { fontSize: ty.h1, fontWeight: '800', color: c.ink },
  doneSub: { fontSize: ty.body, color: c.mute },
});

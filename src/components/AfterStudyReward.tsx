import ReviewFeedbackCard from '../home/ReviewFeedbackCard';
// 学習後の共通テンプレ(全ドリル=試験/単語/辞書タブ共通)。画面は上から:
//  ①イラスト(毎回)＝マンネリ防止で学習ごとに1枚ずつ順送り(afterStudyArt の pickAfterStudyImage)。桜のねぎらい一言を添える。
//  ②貝の取得情報(毎回)=「◯問正解 ＋◯貝」。全問正解=20貝(問題数に依らず。10問ない大問は 20÷問題数/問)。＋今日はじめての学習は30貝ボーナス。
//  ③単語帳の登録チェック＋正誤リスト(毎回)。※復習(私の単語帳)モードでは、記憶した(正解した)単語だけ
//    チェックを外して単語帳から除外できる(外す前に確認ダイアログ)。通常は☑で「私の単語帳」へ追加。
//  ・AIコーチ(成長分析)は最下部に添える。※付与ロジックは②の貝(全問正解=20)を正規化する所だけ触る(表示＋不足分の上乗せ)。
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { View, Text, Image, Pressable, StyleSheet, useWindowDimensions, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { spacing, radius, type as ty, useColors, type ThemeColors } from '../theme';
import { useAppState, useAppActions } from '../store/store';
import { isInMyList, dayStr } from '../store/state';
import { recordQualifyingDay, isTriggerMet } from '../referral/trigger';
import { reportQualified, getDeviceRef } from '../referral/referralClient';
import { composeVoice, pickFlavor, renderVoice } from '../story/voice';
import { pickAfterStudyImage } from '../data/afterStudyArt';
import { mistakeStudyRefs } from '../data/answerStudy';
import { MistakeStudyPanel } from './AnswerStudyPanel';
import { useDaylight } from '../data/tabArt';
import { cachedAfterStudyImage } from '../data/afterStudyRemote';
import { homeStatus } from '../home/homeStatus';
import RubyText from './RubyText';
import { useT } from '../i18n';
import { sendEvent, sendFirstSessionOnce } from '../telemetry/telemetry';
import type { StudiedWord, StudiedQuestion } from '../data/studiedWords';
import StudyGrowthCard from './StudyGrowthCard';

export type { StudiedWord } from '../data/studiedWords';

const SHELLS_PER_SESSION = 20; // 1学習=満点20貝。問題数に依らず「正解数/問題数×20」を切り上げ・上限20(10問=1問2貝, 4問=1問5貝)

// 学習後の桜コメントの締め(ねぎらい)。多言語化: 台詞は i18n キー voice.close_end.1..8(ja正本)。renderVoice で解決。
const AFTER_CLOSER_COUNT = 8;

export default function AfterStudyReward({ words = [], reviewByRef, reviewList, studyAttempts, followUp, shellsEarned = 0, scored = 0, accuracy, correct, total, completed = true, mode, seed, review = false }: {
  words?: StudiedWord[];
  reviewByRef?: Record<string, StudiedQuestion>; // 語ごとの正誤表(単語帳)行→問題の見直しへ(文字語彙・文法)。ref(type:id)→スナップショット
  reviewList?: StudiedQuestion[]; // 語に紐づかない問題(読解・聴解)の見直し一覧。順番どおり。
  studyAttempts?: readonly StudiedQuestion[];
  followUp?: ReactNode;
  shellsEarned?: number;
  scored?: number;      // 計測用(session_complete)。画面には出さない。
  accuracy?: number;    // 正解率%(◯問正解 と 貝 の正規化に使う)
  correct?: number;     // 正解数(◯問正解の表示。無ければ accuracy×total から概算)
  total?: number;       // 出題数(◯問中。無ければ scored)
  completed?: boolean;
  mode: string;
  seed?: number;
  review?: boolean;     // 私の単語帳の「復習する」= true。記憶した(正解)語だけ確認の上で外せる。
}) {
  const state = useAppState();
  const { addToMyList, setSettings, awardOnce, addPoints, markStudyDay, completeStudy } = useAppActions();
  const t = useT();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute();
  const c = useColors();
  const s = useMemo(() => makeStyles(c), [c]);
  const { width, height } = useWindowDimensions();
  const [fallbackSeed] = useState(() => (Date.now() & 0xffff) | 1);
  const seedV = seed ?? fallbackSeed;

  // 今日はじめての学習=30貝。この学習が今日の最初か(=まだ未付与か)をマウント時に固定。
  const dailyKey = 'dailyFirst-' + dayStr(Date.now());
  const [grantedDaily] = useState(() => completed && !(state.claimedMilestones ?? []).includes(dailyKey));

  // ②貝: 1学習=満点20貝。正解数/問題数×20を最後に切り上げ・上限20(全問正解ならどの大問でも20貝。10問なら1問2貝, 4問なら1問5貝)。
  const acc = accuracy ?? 0;
  const totalN = total ?? scored ?? 0;
  const correctN = correct ?? Math.round((totalN * acc) / 100);
  const targetShells = completed ? (totalN > 0 ? Math.min(SHELLS_PER_SESSION, Math.ceil((correctN * SHELLS_PER_SESSION) / totalN)) : 0) : shellsEarned;
  // 毎問付与ぶん(shellsEarned)との差だけを上乗せ=最終的にこの学習の貝が targetShells になる(不足時のみ加算)。
  const topUp = Math.max(0, targetShells - shellsEarned);

  // 匿名計測＋ご褒美カウンタ+1(毎回=イラスト順送りの種)＋貝の不足分＋今日はじめてなら30貝を1回だけ。
  useEffect(() => {
    if (!completed) return;
    if (totalN > 0) completeStudy(route.key);
    if (totalN > 0 && state.settings.telemetry !== false) {
      void sendEvent('session_complete', { mode, scored, total: totalN, sessionId: route.key }, state.settings.level);
    }
    void sendFirstSessionOnce(state);
    setSettings({ afterStudyCount: (state.settings.afterStudyCount ?? 0) + 1 });
    if (topUp > 0) addPoints(topUp, { cap: true }); // 全問正解=20貝へ正規化(不足分だけ上乗せ)
    if (grantedDaily) awardOnce(dailyKey, 30);

    // 紹介の継続トリガー: この画面(ご褒美＋正誤リスト)に到達=1回の学習を完了した日。
    // AfterStudyReward はセッション完了時のみ描画されるので、問題数に依らず「到達=その日アクティブ」として
    // 適格学習日に記録する(同日は recordQualifyingDay が distinct 化。1日1回だけ数える)。
    const now = Date.now();
    const qualifying = true;
    markStudyDay(qualifying);
    // 新規(=コード入力済み)の人だけ、「今回で成立した」瞬間に1回だけサーバーへ報告(冪等・失敗は握る)。
    const code = state.referral?.enteredCode;
    if (code) {
      const before = state.referral?.qualifyingDays ?? [];
      const after = qualifying ? recordQualifyingDay(before, dayStr(now)) : before;
      const installAt = state.installedAt ?? now;
      if (!isTriggerMet(installAt, before, now) && isTriggerMet(installAt, after, now)) {
        void (async () => {
          const ref = await getDeviceRef();
          await reportQualified(code, ref, after, installAt); // 成立でサーバーが両者のpro_untilを延長→次回同期で反映
        })();
      }
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ①イラスト(毎回)=学習ごとに1枚ずつ順送り(afterStudyCount が種)。マンネリ防止(気分転換)。
  const daylight = useDaylight();
  const bundledImage = useMemo(() => pickAfterStudyImage(state.settings.afterStudyCount ?? 0, Date.now(), daylight), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [img, setImg] = useState(() => cachedAfterStudyImage(state.settings.afterStudyCount ?? 0, daylight) ?? bundledImage);
  const dims = img ? Image.resolveAssetSource(img) : null;
  const aspect = dims && dims.width && dims.height ? dims.width / dims.height : 3 / 2;
  const frameW = width - spacing.lg * 2;
  const frameH = Math.min(frameW / aspect, Math.round(height * 0.46));

  // ①桜のねぎらい(session_end)。台詞はstory/voice.tsが正本。従来の約2倍の長さ:
  //   基本(core+flavor)＋別のflavor＋温かい締め、を重ねる。seedVは整数フォールバックもあるので0..1へ正規化して変化を出す。
  const lineIds = useMemo(() => {
    const now = Date.now();
    const frac = (x: number) => { const v = Math.abs(x) * 0.618033988749895; return v - Math.floor(v); };
    const res = composeVoice({ occasion: { kind: 'session_end' }, variant: 'full', now, seed: frac(seedV), seedFlavor: frac(seedV + 11) });
    const extra = pickFlavor(now, frac(seedV + 23), res.ids); // もう1つ別の季節/時間flavor(重複回避)
    const closerId = `close_end.${1 + Math.floor(frac(seedV + 41) * AFTER_CLOSER_COUNT)}`;
    return [...res.ids, extra?.id, closerId];
  }, [seedV]);
  const line = renderVoice(lineIds, t) || t('voice.fallback_end'); // 現在言語で解決(未訳はjaへフォールバック)

  // ③AIコーチ=成長データ中心の励まし＋弱点の冷静分析。到達度%＋一番伸びてる分野＋一番の課題。
  const coach = useMemo(() => {
    const st = homeStatus(state, Date.now());
    const withData = st.subjects.filter((x) => x.pct > 0);
    const strong = withData.length ? withData.reduce((a, b) => (b.pct > a.pct ? b : a)) : null;
    const weak = st.subjects.reduce((a, b) => (b.pct < a.pct ? b : a));
    return { predScore: st.predScore, predMax: st.predMax, passTotal: st.passTotal, strong, weak, hasData: withData.length > 0 };
  }, [state]);

  return (
    <View style={s.wrap}>
      {completed && <StudyGrowthCard sessionId={route.key} />}

      {/* ① イラスト(毎回・順送り)＋桜のねぎらい */}
      {img && (
        <View style={[s.imgFrame, { width: frameW, height: frameH }]}>
          <Image source={img} style={s.img} resizeMode="cover" onError={() => setImg(bundledImage)} />
        </View>
      )}
      {!!line && (
        <View style={s.rewardBlock}>
          <Text style={s.voice}>{line}</Text>
        </View>
      )}

      <ReviewFeedbackCard completed={completed && totalN > 0} />

      {/* ② 獲得した貝(毎回)。合計を主役に大きく→正解内訳/ボーナスは小さな数字の小計で下に添える。 */}
      <View style={s.shellCard}>
        <Text style={s.shellHeroIco}>🐚</Text>
        {/* 合計(=正解ぶん＋ボーナス)を大きく主役に */}
        <View style={s.shellHeroRow}>
          <Text style={s.shellPlus}>＋</Text>
          <Text style={s.shellHeroN}>{targetShells + (grantedDaily ? 30 : 0)}</Text>
          <Text style={s.shellHeroUnit}>{t('reward.shell')}</Text>
        </View>
        <Text style={s.shellSub}>
          {total != null ? t('reward.correct_frac', { correct: correctN, total }) : t('reward.correct_n', { correct: correctN })}
          {acc > 0 ? t('reward.acc_paren', { n: acc }) : ''}
        </Text>
        {grantedDaily ? (
          /* 小計=小さな数字。正解ぶんと今日はじめてのボーナスの内訳。 */
          <View style={s.shellBreak}>
            <View style={s.shellBonusRow}>
              <Text style={s.shellBonusLbl}>{t('reward.bonus_correct', { n: correctN })}</Text>
              <Text style={s.shellBonusVal}>＋{targetShells}</Text>
            </View>
            <View style={s.shellBonusRow}>
              <Text style={s.shellBonusLbl}>{t('reward.bonus_first')}</Text>
              <Text style={s.shellBonusVal}>＋30</Text>
            </View>
          </View>
        ) : completed ? (
          <Text style={s.shellNote}>{t('reward.note_rate')}</Text>
        ) : null}
      </View>

      {followUp}
      <MistakeStudyPanel refs={mistakeStudyRefs(studyAttempts ?? [
        ...words.flatMap((word) => word.q ? [word.q] : []),
        ...Object.values(reviewByRef ?? {}),
        ...(reviewList ?? []),
      ])} />

      {/* ③ 単語ごとの登録チェック＋正誤(毎回)。復習モードは記憶した(正解)語だけ確認の上で外せる。 */}
      {words.length > 0 ? (
        <View style={s.listCard}>
          <View style={s.listHead}>
            <Text style={s.listH}>{review ? t('reward.list_review') : t('reward.list_add')}</Text>
            {reviewByRef && Object.keys(reviewByRef).length > 0 ? (
              // 「›」(U+203A)は端末フォントで欠字になり消える不具合があった。行末と同じ実アイコンに置換(全言語共通・›の位置で分割)。
              <View style={s.listHintRow}>
                {t('reward.list_hint_review').split(/[›>»]/).map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 ? <Ionicons name="chevron-forward" size={11} color={c.blue} /> : null}
                    {part ? <Text style={s.listHint}>{part}</Text> : null}
                  </Fragment>
                ))}
              </View>
            ) : null}
          </View>
          {words.map((w) => {
            const saved = !w.noSave && isInMyList(state.myList ?? [], w.ref);
            const memorized = review && w.correct === true; // 復習で正解=記憶したと判定
            const rq = w.q ?? reviewByRef?.[w.ref.type + ':' + w.ref.id];
            const onRow = () => {
              if (w.noSave) { if (rq) nav.navigate('QuestionReview', { q: rq }); return; } // 意味を持たない問題=保存不可。行タップで見直しへ。
              if (review) {
                if (memorized) {
                  Alert.alert(t('reward.alert_memorized_title'), t('reward.alert_memorized_msg'), [
                    { text: t('reward.alert_keep'), style: 'cancel' },
                    { text: t('reward.alert_remove'), style: 'destructive', onPress: () => addToMyList(w.ref) }, // toggleで外れる
                  ]);
                }
                // 復習でまだ(未正解)の語は外せない=何もしない
              } else {
                addToMyList(w.ref); // 通常: ☑トグルで私の単語帳へ
              }
            };
            return (
              <Pressable key={w.ref.type + w.ref.id} style={s.wrow} onPress={onRow} hitSlop={4} disabled={!w.noSave && review && !memorized}>
                {w.noSave ? (
                  // 意味を持たない問題=単語帳に保存できない。チェックの代わりに問題アイコン(見直し用)。
                  <Ionicons name="document-text-outline" size={20} color={c.mute} />
                ) : (
                  <Ionicons name={saved ? 'checkbox' : 'square-outline'} size={22} color={!saved ? c.mute : review && !memorized ? c.mute : c.blue} />
                )}
                <View style={s.wtextWrap}>
                  {w.noSave ? (
                    // ラベル=問題文(長い)。ルビ括弧を外して1行に省略(「問題は何だったか」が分かればよい)。
                    <Text style={[s.wword, s.wwordSub]} numberOfLines={1}>{w.word.replace(/[（(][ぁ-ゖァ-ヶー]+[）)]/g, '')}</Text>
                  ) : (
                    <RubyText text={w.word} style={s.wword} rubyStyle={s.wruby} />
                  )}
                  {!!w.meaning && <Text style={s.wmean} numberOfLines={1}>{w.meaning}</Text>}
                </View>
                {w.correct != null && (
                  <Ionicons name={w.correct ? 'checkmark-circle' : 'close-circle'} size={18} color={w.correct ? c.green : c.red} />
                )}
                {/* 出題時スナップショットがあれば「問題の見直し」全画面へ(行の登録操作とは別の押下先) */}
                {rq ? (
                  <Pressable onPress={() => nav.navigate('QuestionReview', { q: rq })} hitSlop={8} style={s.wexpand} accessibilityLabel={t('reward.a11y_review_q')}>
                    <Ionicons name="chevron-forward" size={18} color={c.blue} />
                  </Pressable>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* 問題の見直し(読解・聴解=語に紐づかない問題の一覧。タップで全画面=本文/台本つき) */}
      {reviewList && reviewList.length > 0 ? (
        <View style={s.listCard}>
          <View style={s.listHead}>
            <Text style={s.listH}>{t('reward.review_title')}</Text>
            <Text style={s.listHint}>{t('reward.review_hint')}</Text>
          </View>
          {reviewList.map((rq, i) => (
            <Pressable key={i} style={s.qrow} onPress={() => nav.navigate('QuestionReview', { q: rq })}>
              <Ionicons
                name={rq.correct === false ? 'close-circle' : rq.correct === true ? 'checkmark-circle' : 'ellipse-outline'}
                size={18}
                color={rq.correct === false ? c.red : rq.correct === true ? c.green : c.mute}
              />
              <Text style={s.qrowLabel} numberOfLines={1}>
                {rq.blankNo != null
                  ? [t('reward.q_n', { n: rq.blankNo }), rq.label].filter(Boolean).join(' · ')
                  : rq.label || rq.question || rq.prompt || t('reward.q_n', { n: i + 1 })}
              </Text>
              <Ionicons name="chevron-forward" size={18} color={c.faint} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* AIコーチ=成長データ中心の励まし＋弱点分析(毎回・最下部) */}
      <View style={s.coachCard}>
        <View style={s.coachHead}>
          <View style={s.coachDot}><Text style={s.coachDotTxt}>◇</Text></View>
          <Text style={s.coachTitle}>{t('afterstudy.coach')}</Text>
        </View>
        {coach.hasData ? (
          <View style={s.coachLines}>
            <Text style={s.coachLine}>{t('afterstudy.coach_reach', { score: coach.predScore, max: coach.predMax, r: Math.max(0, coach.passTotal - coach.predScore) })}</Text>
            {coach.strong && coach.strong.pct >= 40 && (
              <Text style={s.coachLine}>{t('afterstudy.coach_strong', { s: t(coach.strong.labelKey), p: coach.strong.pct })}</Text>
            )}
            <Text style={s.coachGap}>{t('afterstudy.coach_gap', { s: t(coach.weak.labelKey), p: coach.weak.pct })}</Text>
          </View>
        ) : (
          <Text style={s.coachLine}>{t('afterstudy.coach_early')}</Text>
        )}
      </View>
    </View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    wrap: { width: '100%', gap: spacing.md, alignItems: 'center' },
    imgFrame: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: c.bgSoft, borderWidth: 1, borderColor: c.line },
    img: { width: '100%', height: '100%' },
    rewardBlock: { width: '100%', alignItems: 'center', gap: spacing.xs },
    // 貝カード=毎回表示。獲得桜貝を主役(大)に→正解内訳→(今日はじめてなら)ボーナス＋合計。
    shellCard: { width: '100%', alignItems: 'center', gap: 3, backgroundColor: c.bgSoft, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, paddingVertical: spacing.md, paddingHorizontal: spacing.md },
    shellHeroIco: { fontSize: 30, lineHeight: 34 },
    shellHeroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
    shellPlus: { fontSize: ty.h2, fontWeight: '900', color: c.blue, marginBottom: 5 },
    shellHeroN: { fontSize: 44, lineHeight: 48, fontWeight: '900', color: c.blue, fontVariant: ['tabular-nums'] },
    shellHeroUnit: { fontSize: ty.body, fontWeight: '800', color: c.blue, marginBottom: 6, marginLeft: 2 },
    shellSub: { fontSize: ty.small, color: c.ink2, fontWeight: '800' },
    shellNote: { fontSize: ty.tiny, color: c.mute, fontWeight: '700', marginTop: 2 },
    shellBreak: { width: '100%', borderTopWidth: 1, borderTopColor: c.line, marginTop: spacing.xs, paddingTop: spacing.sm, gap: 5 },
    shellBonusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    shellBonusLbl: { fontSize: ty.small, color: c.ink2, fontWeight: '700' },
    shellBonusVal: { fontSize: ty.small, color: c.blue, fontWeight: '900', fontVariant: ['tabular-nums'] },
    voice: { fontSize: ty.body, fontWeight: '700', color: c.ink, lineHeight: 24, textAlign: 'center', paddingHorizontal: spacing.md },
    listCard: { width: '100%', backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, padding: spacing.md, gap: 2 },
    listHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: spacing.xs },
    listH: { fontSize: ty.small, fontWeight: '800', color: c.ink2 },
    wrow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 7 },
    wtextWrap: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
    wword: { fontSize: ty.body, fontWeight: '800', color: c.ink },
    wwordSub: { flex: 1, fontWeight: '700', color: c.ink2 }, // 意味を持たない問題のラベル(問題文)。やや控えめ・1行省略。
    wruby: { color: c.mute },
    wmean: { flex: 1, fontSize: ty.small, color: c.mute },
    wexpand: { padding: 4, marginLeft: 2 },
    listHint: { fontSize: ty.tiny, color: c.blue, fontWeight: '800' },
    listHintRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
    // 問題の見直し一覧(読解・聴解)の行
    qrow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
    qrowLabel: { flex: 1, fontSize: ty.small, color: c.ink2, fontWeight: '700' },
    // ③AIコーチ枠=無機質(桜の温かさと視覚的に分ける)。左に細い青帯＋◇バッジ。淡々。
    coachCard: { width: '100%', backgroundColor: c.bgSoft, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, borderLeftWidth: 3, borderLeftColor: c.blue, padding: spacing.md, gap: spacing.xs },
    coachHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
    coachDot: { width: 24, height: 24, borderRadius: 7, backgroundColor: c.blue, alignItems: 'center', justifyContent: 'center' },
    coachDotTxt: { color: '#fff', fontSize: 13, fontWeight: '900' },
    coachTitle: { fontSize: ty.small, fontWeight: '800', letterSpacing: 1, color: c.mute },
    coachLines: { gap: 3 },
    coachLine: { fontSize: ty.small, color: c.ink2, lineHeight: 20, fontWeight: '600' },
    coachGap: { fontSize: ty.small, color: c.ink, lineHeight: 20, fontWeight: '700' },
  });

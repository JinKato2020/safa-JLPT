import { useMemo, useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, Platform, StyleSheet, useWindowDimensions, Pressable, Modal } from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';
import { useT } from '../i18n';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useAppState, useAppActions } from '../store/store';
import { learnedNow } from '../store/selectors';
import { currentStudyLevel } from '../store/studyXp';
import { TabBackground } from '../components/TabScene';
import { useHomeScene } from '../data/tabArt';
import { homeStatus } from '../home/homeStatus';
import HomeCoach from '../home/HomeCoach';
import SakuraSpeech from '../home/SakuraSpeech';
import WeeklyLetter from '../home/WeeklyLetter';
import SafeBoundary from '../components/SafeBoundary';
import GradientButton from '../components/GradientButton';
import { useColors, useSimpleMode } from '../theme';
import { SHOP_BY_ID } from '../data/shop';

const SCORE_PALETTE = {
  day: { ink: '#1b1c1a', shadow: '#fff6e4ac', scrim: '#fff9ee', surface: '#faf2e2ed', border: '#6d5c4659' },
  night: { ink: '#fff6df', shadow: '#0b0e1fdb', scrim: '#0b142b', surface: '#162038ed', border: '#f0f0cf80' },
};

export default function HomeScreen() {
  const state = useAppState();
  const now = Date.now();
  const { width, height } = useWindowDimensions();
  const { top: safeTop } = useSafeAreaInsets();
  const { period, source: homeBg } = useHomeScene();
  const simple = useSimpleMode();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const t = useT();
  const c = useColors(); // 配布モーダルの模試チケット券をショップと同じ色(bgSoft)で描くため
  const levelLabel = (state.settings.targetExam ?? 'jlpt') === 'jft' ? 'JFT' : state.settings.level;

  const status = useMemo(() => homeStatus(state, now), [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const { awardOnce, clearTicketNotice } = useAppActions();
  const ticketNotice = state.ticketNotice ?? 0; // 模試チケット配布(歓迎/月次)で増えた枚数。>0 なら祝いモーダルを出す。
  // 継続・上達の桜貝付与(awardOnce が二重付与を防ぐので毎マウント呼んで安全)。
  useEffect(() => {
    // 毎日はじめての学習=30貝は「今日の最初の学習の直後(AfterStudyReward)」で付与・表示する。ホームでは付与しない。
    if (state.streak.current >= 7) awardOnce('streak7', 50);
    if (state.streak.current >= 30) awardOnce('streak30', 200);
    const p = status.reachPct; // 合格ライン到達度(予想得点ベース・0%起点)。旧・合格率は廃止。
    // 10%きざみの基本ラダー(tier1..9=10..90%・各+100)。
    for (let i = 1; i <= Math.min(9, Math.floor(p / 10)); i++) awardOnce('tier' + i, 100);
    // 合格ライン到達(到達度100%=予想得点≥合格ライン)で一度だけの特別ボーナス。旧pass50/70/80の上乗せは廃止(tierに一本化)。
    if (p >= 100) awardOnce('passLine', 150);
    const learned = learnedNow(state, now);
    for (let k = 1; k <= Math.floor(learned / 100); k++) awardOnce('learned' + (k * 100), 30);
  }, [state, status.reachPct]); // eslint-disable-line react-hooks/exhaustive-deps

  // ホームで静止(無操作)10秒ごとに桜の一言を出すための合図。画面のどこかに触れると10秒を測り直す。
  const [idleTick, setIdleTick] = useState(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armIdle = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdleTick((x) => x + 1), 10000);
  }, []);
  // ホームが見えている間だけ計測(他タブへ行ったら止める)。
  useFocusEffect(useCallback(() => {
    armIdle();
    return () => { if (idleTimer.current) clearTimeout(idleTimer.current); };
  }, [armIdle]));

  const palette = SCORE_PALETTE[period];
  const scoreTop = Math.max(safeTop + 54, Math.round(height * (height < 700 ? 0.145 : 0.17)));
  const scoreSize = Math.round(Math.min(width * 0.175, height * 0.095, 76));
  const scoreLabel = t('coach.pred_score');
  const studyLevelLabel = t('home.study_level', { n: currentStudyLevel(state) });
  const coachLabel = t('home.coach_btn');
  const scoreInk = { color: simple ? c.ink : palette.ink, textShadowColor: simple ? 'transparent' : palette.shadow };

  return (
    <View style={styles.c} onStartShouldSetResponderCapture={() => { armIdle(); return false; }}>
      <TabBackground source={homeBg}>
        <SafeBoundary tag="homescore" fallback={null}>
          {!simple && (
            <Svg style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
              <Defs>
                <RadialGradient id="homeScoreScrim" cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor={palette.scrim} stopOpacity={0.86} />
                  <Stop offset="49%" stopColor={palette.scrim} stopOpacity={0.57} />
                  <Stop offset="74%" stopColor={palette.scrim} stopOpacity={0.22} />
                  <Stop offset="100%" stopColor={palette.scrim} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Ellipse cx="50%" cy={scoreTop + scoreSize} rx="52%" ry={scoreSize * 1.75} fill="url(#homeScoreScrim)" />
            </Svg>
          )}
          <View style={[styles.scoreArea, { top: scoreTop }]} pointerEvents="box-none">
            <Pressable
              style={({ pressed }) => [styles.scoreLink, pressed && styles.pressed]}
              onPress={() => nav.navigate('AICoach')}
              accessibilityRole="button"
              accessibilityLabel={[scoreLabel, `${status.predScore} / ${status.predMax}`, levelLabel, studyLevelLabel, coachLabel].join(', ')}
              accessibilityHint={t('home.a11y_open_coach')}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.scoreLabel, scoreInk]}>{scoreLabel}</Text>
              <View style={styles.scoreLine}>
                <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.score, scoreInk, { fontSize: scoreSize }]}>{status.predScore}</Text>
                <Text numberOfLines={1} style={[styles.scoreMax, scoreInk, { fontSize: Math.round(scoreSize * 0.31) }]}>/ {status.predMax}</Text>
              </View>
              <View style={styles.levels}>
                <Text style={[styles.scoreLevel, scoreInk]}>{levelLabel}</Text>
                <Text style={[styles.studyLevel, scoreInk]}>{studyLevelLabel}</Text>
              </View>
              <View style={[styles.coachButton, { backgroundColor: simple ? c.surface : palette.surface, borderColor: simple ? c.line : palette.border }]}>
                <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.coachLabel, { color: scoreInk.color }]}>{coachLabel}</Text>
              </View>
            </Pressable>
          </View>
        </SafeBoundary>
        {!simple && (
        <SafeBoundary tag="homecoach" fallback={null}>
          <HomeCoach status={status} learned={learnedNow(state, now)} />
        </SafeBoundary>
        )}
        {/* 桜の今日の一言(受験日 > 出迎え)。1日1回・タップで消える。シンプルモードでは非表示。 */}
        {!simple && (
        <SafeBoundary tag="sakuraspeech" fallback={null}>
          <SakuraSpeech idleTick={idleTick} />
        </SafeBoundary>
        )}
        {/* 週次のおたより。評価・要望案内は学習完了画面に表示。 */}
        <SafeBoundary tag="weeklyletter" fallback={null}>
          <WeeklyLetter />
        </SafeBoundary>
        {/* 苦手な分野の統合復習。桜/柴犬の下・ボトムナビの上に常設。
            見た目は試験タブ「試験に挑戦する」と統一(GradientButton=斜めグラデ＋光沢の高級ピル)。 */}
        <GradientButton style={styles.reco} label={t('cards.reco')}
          onPress={() => nav.navigate('WordDrill', { kind: 'weaknessMix' })} />
        {/* 模試チケットの配布(歓迎/月次)を目立つ祝いモーダルで通知。ショップ購入時と同じ「手に入れた!」の見せ方。 */}
        <Modal visible={ticketNotice > 0} transparent animationType="fade" onRequestClose={clearTicketNotice}>
          <Pressable style={styles.noticeBackdrop} onPress={clearTicketNotice}>
            <View style={styles.noticeCard}>
              {/* ショップの模試チケットと同じ見た目に統一(角丸タイル＋同じ絵文字)。絵文字はshop定義から引く=ズレ防止。 */}
              <View style={[styles.noticeTicket, { backgroundColor: c.bgSoft }]}>
                <Text style={styles.noticeTicketEmoji}>{SHOP_BY_ID['tool_mock_ticket']?.emoji ?? '📝'}</Text>
              </View>
              <Text style={styles.noticeTitle}>{t('ticket.granted_title')}</Text>
              <Text style={styles.noticeBody}>{t('ticket.granted_body', { n: ticketNotice })}</Text>
              <Pressable style={styles.noticeBtn} onPress={clearTicketNotice} accessibilityLabel={t('ticket.granted_cta')}>
                <Text style={styles.noticeBtnTxt}>{t('ticket.granted_cta')}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>
      </TabBackground>
    </View>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1 },
  scoreArea: { position: 'absolute', left: 20, right: 20, alignItems: 'center' },
  scoreLink: { maxWidth: '100%', alignItems: 'center' },
  pressed: { opacity: 0.85 },
  scoreLabel: { maxWidth: '100%', fontSize: 17, fontWeight: '800', letterSpacing: 1.3, textAlign: 'center', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
  scoreLine: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', columnGap: 7, maxWidth: '100%' },
  score: { flexShrink: 1, fontWeight: '700', fontFamily: Platform.select({ ios: 'Baskerville', android: 'serif', web: 'Georgia, serif' }), fontVariant: ['lining-nums', 'tabular-nums'], letterSpacing: -2, textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 }, includeFontPadding: false },
  scoreMax: { fontWeight: '700', fontVariant: ['tabular-nums'], textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 }, includeFontPadding: false },
  levels: { maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'center', columnGap: 12, rowGap: 2 },
  scoreLevel: { fontSize: 16, fontWeight: '800', letterSpacing: 2, textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
  studyLevel: { maxWidth: '100%', fontSize: 13, fontWeight: '800', textAlign: 'center', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
  coachButton: { minHeight: 44, maxWidth: '100%', justifyContent: 'center', marginTop: 9, paddingVertical: 5, paddingHorizontal: 15, borderWidth: 1, borderRadius: 9 },
  coachLabel: { fontSize: 14, fontWeight: '800', textAlign: 'center' },
  // 今日のおすすめボタン(画面最下部・ボトムナビの上)の配置のみ(見た目は GradientButton 側)。
  reco: { position: 'absolute', left: 32, right: 32, bottom: 14 },
  // 模試チケット配布の祝いモーダル(中央・カード)。
  noticeBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 32 },
  noticeCard: { width: '100%', maxWidth: 360, backgroundColor: '#fffdf8', borderRadius: 22, alignItems: 'center', paddingVertical: 26, paddingHorizontal: 22, borderWidth: 1, borderColor: 'rgba(184,146,74,0.5)', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  // 模試チケット券(ショップの prev+prevEmoji と同じ=角丸の正方形タイルに絵文字)。
  noticeTicket: { width: 96, height: 96, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  noticeTicketEmoji: { fontSize: 44 },
  noticeTitle: { fontSize: 19, fontWeight: '900', color: '#3a2f22', textAlign: 'center' },
  noticeBody: { fontSize: 14, color: '#6b5c44', textAlign: 'center', lineHeight: 21, marginTop: 8 },
  noticeBtn: { marginTop: 18, backgroundColor: '#2f62d8', borderRadius: 999, paddingVertical: 12, paddingHorizontal: 40 },
  noticeBtnTxt: { color: '#ffffff', fontSize: 16, fontWeight: '900', letterSpacing: 0.5 },
});

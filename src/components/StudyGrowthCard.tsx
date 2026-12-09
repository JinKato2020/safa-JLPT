import { Image, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SHOP_BY_ID } from '../data/shop';
import { useT } from '../i18n';
import { useAppState } from '../store/store';
import { EX_PER_SESSION, studyLevelAt } from '../store/studyXp';
import { radius, spacing, type as ty } from '../theme';
import { studyPaper, useStudyColors } from './StudyPresentation';

export default function StudyGrowthCard({ sessionId }: { sessionId: string }) {
  const { studyProgress } = useAppState();
  const c = useStudyColors();
  const t = useT();
  const reward = studyProgress?.recent.find(result => result.id === sessionId);
  if (!studyProgress || !reward) return null;

  const before = studyLevelAt(studyProgress, reward.session - 1).level;
  const { level, ex, nextLevelEx } = studyLevelAt(studyProgress, reward.session);
  const sessionsLeft = Math.ceil((nextLevelEx - ex) / EX_PER_SESSION);
  const companion = reward.companionId ? SHOP_BY_ID[reward.companionId] : undefined;

  return (
    <View style={[studyPaper(c), styles.card]} testID="study-growth">
      <View style={styles.heading}>
        <Ionicons name="sparkles" size={19} color={c.blueDark} />
        <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>{t('growth.session')}</Text>
        <Text style={[styles.gain, { color: c.green }]}>{t('growth.xp_gain', { n: EX_PER_SESSION })}</Text>
      </View>
      <Text style={[styles.level, { color: c.ink }]}>
        {before < level ? `${t('growth.level', { n: before })} → ` : ''}{t('growth.level', { n: level })}
      </Text>
      <View accessible accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: nextLevelEx, now: ex }}
        style={[styles.track, { backgroundColor: c.bgSoft }]}>
        <View style={[styles.fill, { width: `${100 * ex / nextLevelEx}%`, backgroundColor: c.blue }]} />
      </View>
      <View style={styles.detailRow}>
        <Text style={[styles.detail, { color: c.mute }]}>{ex} / {nextLevelEx} EX</Text>
        <Text style={[styles.detail, { color: c.mute }]}>{t('growth.sessions_to_level', { n: sessionsLeft })}</Text>
      </View>
      {companion && (
        <View style={[styles.gift, { backgroundColor: c.bgSoft }]}>
          {companion.asset && <Image source={companion.asset} style={styles.dog} resizeMode="contain" />}
          <Text style={[styles.giftText, { color: c.ink }]}>
            {t('growth.companion_gift', { name: t('shop.name_' + companion.id) })}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', padding: spacing.md, gap: spacing.xs },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  title: { flexGrow: 1, flexShrink: 1, fontSize: ty.h2, fontWeight: '800' },
  gain: { fontSize: ty.body, fontWeight: '800' },
  level: { fontSize: ty.body, fontWeight: '700', marginTop: spacing.xs },
  track: { height: 6, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  detailRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.xs },
  detail: { fontSize: ty.small },
  gift: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.md, padding: spacing.sm },
  giftText: { flex: 1, fontSize: ty.body, fontWeight: '800' },
  dog: { width: 56, height: 56 },
});

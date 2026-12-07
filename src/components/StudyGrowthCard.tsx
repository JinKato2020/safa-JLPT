import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '../i18n';
import { useAppState } from '../store/store';
import { EMPTY_STUDY_XP, SKILL_LEVEL_XP, TOTAL_LEVEL_XP, studyLevel, studyXpChanges, type StudyXp } from '../store/studyXp';
import { radius, spacing, type as ty } from '../theme';
import { studyPaper, useStudyColors } from './StudyPresentation';

const skillLabels = {
  kanji: 'cards.kanji', vocab: 'cards.vocab', grammar: 'cards.grammar',
  reading: 'study.cat_dokkai', listening: 'study.cat_choukai', writing: 'kakitori.title',
};

export function useStudyXpStart() {
  const { studyXp } = useAppState();
  const [start] = useState(() => studyXp ?? EMPTY_STUDY_XP);
  return start;
}

export default function StudyGrowthCard({ start }: { start: StudyXp }) {
  const { studyXp } = useAppState();
  const c = useStudyColors();
  const t = useT();
  const { totalBefore, totalAfter, skills } = studyXpChanges(start, studyXp ?? EMPTY_STUDY_XP);
  if (!skills.length) return null;
  return (
    <View style={[studyPaper(c), styles.card]} testID="study-growth">
      <View style={styles.heading}>
        <Ionicons name="sparkles" size={19} color={c.blueDark} />
        <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>{t('growth.session')}</Text>
      </View>
      <GrowthMeter label={t('growth.overall')} before={totalBefore} after={totalAfter} threshold={TOTAL_LEVEL_XP} />
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line }} />
      {skills.map(({ skill, before, after }) => (
        <GrowthMeter key={skill} label={t(skillLabels[skill])} before={before} after={after} threshold={SKILL_LEVEL_XP} />
      ))}
    </View>
  );
}

function GrowthMeter({ label, before, after, threshold }: { label: string; before: number; after: number; threshold: number }) {
  const c = useStudyColors();
  const t = useT();
  const oldLevel = studyLevel(before, threshold);
  const current = studyLevel(after, threshold);
  const leveledUp = current.level > oldLevel.level;
  const origin = leveledUp ? 0 : oldLevel.fill / threshold;
  const target = current.fill / threshold;
  const fill = useRef(new Animated.Value(origin)).current;

  useEffect(() => {
    let active = true;
    fill.setValue(origin);
    const animation = Animated.timing(fill, { toValue: target, duration: 530, useNativeDriver: false });
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (!active) return;
      if (reduced) fill.setValue(target);
      else animation.start();
    }).catch(() => { if (active) fill.setValue(target); });
    return () => { active = false; animation.stop(); };
  }, [fill, origin, target]);

  const width = fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return (
    <View style={styles.stat}>
      <View style={styles.statLine}>
        <Text style={[styles.label, { color: c.ink }]}>{label}</Text>
        <Text style={[styles.level, { color: c.mute }]}>
          {leveledUp ? `${t('growth.level', { n: oldLevel.level })} → ${t('growth.level', { n: current.level })}` : t('growth.level', { n: current.level })}
        </Text>
        <Text style={[styles.gain, { color: c.green }]}>{t('growth.xp_gain', { n: after - before })}</Text>
      </View>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: threshold, now: current.fill }} style={[styles.track, { backgroundColor: c.bgSoft }]}>
        <Animated.View style={[styles.fill, { width, backgroundColor: leveledUp ? c.green : c.blue }]} />
      </View>
      <Text style={[styles.progress, { color: c.mute }]}>{t('growth.xp_progress', { current: current.fill, total: threshold })}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', padding: spacing.md, gap: spacing.sm },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flexShrink: 1, fontSize: ty.h2, fontWeight: '800' },
  stat: { gap: spacing.xs },
  statLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  label: { flexGrow: 1, fontSize: ty.body, fontWeight: '700' },
  level: { fontSize: ty.small, fontWeight: '700' },
  gain: { fontSize: ty.small, fontWeight: '800' },
  track: { height: 7, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  progress: { alignSelf: 'flex-end', fontSize: ty.tiny, fontVariant: ['tabular-nums'] },
});

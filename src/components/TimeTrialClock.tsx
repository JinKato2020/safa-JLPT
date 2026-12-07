import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatTrialTime, TRIAL_LIMIT_MS, type createTrialClock } from '../ladder/timeTrial';
import { useT } from '../i18n';
import { spacing, type as ty } from '../theme';
import { useStudyColors } from './StudyPresentation';

export default function TimeTrialClock({ clock, paused, onExpire }: {
  clock: ReturnType<typeof createTrialClock>;
  paused: boolean;
  onExpire: () => void;
}) {
  const c = useStudyColors();
  const t = useT();
  const [left, setLeft] = useState(() => clock.remaining(performance.now()));
  useEffect(() => {
    const tick = () => {
      const remaining = clock.remaining(performance.now());
      setLeft(remaining);
      if (remaining <= 0) onExpire();
    };
    tick();
    if (paused) return;
    const interval = setInterval(tick, 100);
    return () => clearInterval(interval);
  }, [clock, paused, onExpire]);

  const color = left > 10_000 ? c.blue : c.red;
  return (
    <View style={[styles.clock, { backgroundColor: c.surface }]} testID="time-trial-clock">
      <View style={styles.line}>
        <Ionicons name={paused ? 'pause-circle-outline' : 'timer-outline'} size={17} color={color} />
        <Text style={[styles.label, { color: c.ink }]}>{t(paused ? 'trial.paused' : 'trial.remaining')}</Text>
        <Text style={[styles.time, { color }]}>{formatTrialTime(left)}</Text>
      </View>
      <View style={{ height: 3, backgroundColor: c.line }} accessible={false}>
        <View style={{ height: 3, width: `${100 * left / TRIAL_LIMIT_MS}%`, backgroundColor: color }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  clock: { paddingTop: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  label: { flex: 1, fontSize: ty.small, fontWeight: '700' },
  time: { fontSize: ty.body, fontWeight: '800', fontVariant: ['tabular-nums'] },
});

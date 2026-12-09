import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { meaningL1, useT } from '../i18n';
import { useAppState } from '../store/store';
import { examMixFormats } from '../ladder/examMix';
import { practiceCandidates, practiceFormat } from '../ladder/practiceMix';
import { mixFormatLabel, type MixFormat } from '../ladder/mixFormats';
import type { RootStackParamList } from '../navigation/types';
import { radius, spacing, useColors } from '../theme';
import GradientButton from './GradientButton';
import SwipeSheet from './SwipeSheet';

const modes = [
  { label: 'trial.mode_untimed', icon: 'book-outline', mode: 'untimed' },
  { label: 'trial.mode_timed', icon: 'timer-outline', mode: 'timed' },
  { label: 'trial.mode_custom', icon: 'options-outline', mode: 'custom' },
] as const;

export default function MixedQuizButton({ kind, style }: {
  kind: 'examMix' | 'practiceMix';
  style?: StyleProp<ViewStyle>;
}) {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const t = useT();
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const state = useAppState();
  const level = state.settings.level;
  const [open, setOpen] = useState(false);
  const [formats, setFormats] = useState<MixFormat[] | null>(null);
  const [selected, setSelected] = useState<MixFormat[]>([]);
  const close = () => setOpen(false);
  const chooseMode = (mode: typeof modes[number]['mode']) => {
    if (mode === 'custom') {
      const available = kind === 'examMix' ? examMixFormats(level) :
        practiceCandidates(level, meaningL1(state.settings), state.mastery ?? {}, Date.now(), state.items).map(practiceFormat);
      setFormats(available);
      setSelected(available);
      return;
    }
    close();
    nav.navigate('WordDrill', { kind, level, timeTrial: mode === 'timed' });
  };

  return (
    <>
      <GradientButton style={style} label={t('cards.practice_mix')} badge={t('cards.new_feature')}
        onPress={() => { setFormats(null); setOpen(true); }} />
      <SwipeSheet visible={open} onClose={close}>
        <ScrollView key={formats ? 'custom' : 'modes'} contentContainerStyle={[styles.content, { paddingBottom: bottom }]}>
          {formats ? <>
            <Pressable accessibilityRole="button" accessibilityLabel={t('trial.choose_mode')} onPress={() => setFormats(null)} style={styles.back}>
              <Ionicons name="chevron-back" size={22} color={c.blueDark} />
              <Text style={[styles.title, { color: c.ink }]}>{t('trial.mode_custom')}</Text>
            </Pressable>
            {formats.map(format => {
              const checked = selected.includes(format);
              return <Pressable key={format} accessibilityRole="checkbox" accessibilityState={{ checked }}
                onPress={() => setSelected(current => current.includes(format) ? current.filter(value => value !== format) : [...current, format])}
                style={[styles.mode, { backgroundColor: checked ? c.blueLight : c.bgSoft, borderColor: c.line }]}>
                <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={c.blueDark} />
                <Text style={[styles.label, { color: c.ink }]}>{t(mixFormatLabel(format))}</Text>
              </Pressable>;
            })}
            {selected.length === 0 && <Text accessibilityLiveRegion="polite" style={{ color: c.mute }}>{t('trial.custom_empty')}</Text>}
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: !selected.length }} disabled={!selected.length}
              style={[styles.start, { backgroundColor: selected.length ? c.blue : c.mute }]} onPress={() => {
                close();
                nav.navigate('WordDrill', { kind, level, formats: selected });
              }}>
              <Text style={styles.startLabel}>{t('trial.start')}</Text>
            </Pressable>
          </> : <>
          <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>{t('trial.choose_mode')}</Text>
          {modes.map(({ label, icon, mode }) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={t(label)}
              onPress={() => chooseMode(mode)}
              style={({ pressed }) => [styles.mode, { backgroundColor: pressed ? c.blueLight : c.bgSoft, borderColor: c.line }]}
            >
              <Ionicons name={icon} size={22} color={c.blueDark} />
              <Text style={[styles.label, { color: c.ink }]}>{t(label)}</Text>
              <Ionicons name="chevron-forward" size={18} color={c.mute} />
            </Pressable>
          ))}
          </>}
        </ScrollView>
      </SwipeSheet>
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, gap: spacing.sm },
  title: { fontSize: 18, fontWeight: '800', paddingRight: spacing.lg, marginBottom: spacing.xs },
  mode: {
    minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1, borderRadius: radius.md,
  },
  label: { flex: 1, fontSize: 16, fontWeight: '700' },
  back: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  start: { minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  startLabel: { color: '#fff', fontSize: 16, fontWeight: '700' },
});

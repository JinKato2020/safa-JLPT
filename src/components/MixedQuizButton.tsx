import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import { radius, spacing, useColors } from '../theme';
import GradientButton from './GradientButton';
import SwipeSheet from './SwipeSheet';

const modes = [
  { label: 'trial.mode_untimed', icon: 'book-outline', timeTrial: false },
  { label: 'trial.mode_timed', icon: 'timer-outline', timeTrial: true },
] as const;

export default function MixedQuizButton({ kind, style }: {
  kind: 'examMix' | 'practiceMix';
  style?: StyleProp<ViewStyle>;
}) {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const t = useT();
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const [open, setOpen] = useState(false);

  return (
    <>
      <GradientButton style={style} label={t('cards.practice_mix')} badge={t('cards.new_feature')}
        onPress={() => setOpen(true)} />
      <SwipeSheet visible={open} onClose={() => setOpen(false)}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottom }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>{t('trial.choose_mode')}</Text>
          {modes.map(({ label, icon, timeTrial }) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={t(label)}
              onPress={() => {
                setOpen(false);
                nav.navigate('WordDrill', { kind, timeTrial });
              }}
              style={({ pressed }) => [styles.mode, { backgroundColor: pressed ? c.blueLight : c.bgSoft, borderColor: c.line }]}
            >
              <Ionicons name={icon} size={22} color={c.blueDark} />
              <Text style={[styles.label, { color: c.ink }]}>{t(label)}</Text>
              <Ionicons name="chevron-forward" size={18} color={c.mute} />
            </Pressable>
          ))}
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
});

import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useStudyColors, studyPaper } from './StudyPresentation';
import { spacing, type as ty } from '../theme';
import { useT } from '../i18n';

export default function KanjiAnswerExample({ word, reading, onOpen, onPlay }: {
  word: string;
  reading: string;
  onOpen: () => void;
  onPlay?: () => void;
}) {
  const c = useStudyColors();
  const t = useT();
  return (
    <View style={[studyPaper(c), styles.card]}>
      <Pressable accessibilityRole="button" onPress={onOpen} style={styles.details}>
        <Text style={[styles.word, { color: c.ink }]}>{word}{reading && reading !== word ? '（' + reading + '）' : ''}</Text>
        <Ionicons name="chevron-forward" size={17} color={c.mute} />
      </Pressable>
      {onPlay && (
        <Pressable accessibilityRole="button" accessibilityLabel={t('worddrill.listen')} onPress={onPlay} style={styles.speaker}>
          <Ionicons name="volume-medium-outline" size={22} color={c.blue} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm },
  details: { flex: 1, minHeight: 44, minWidth: 0, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  word: { flexShrink: 1, fontSize: ty.body, fontWeight: '700' },
  speaker: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});

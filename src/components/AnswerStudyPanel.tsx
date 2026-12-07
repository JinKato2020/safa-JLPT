import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';
import { meaningIn, VOCAB_EXAMPLE, VOCAB_FURIGANA } from '../data';
import { dictionaryItemById, UPPER_GRAMMAR_EXAMPLES, UPPER_VOCAB_EXAMPLES } from '../data/dictView';
import { grammarDictionaryEnglishMeaning } from '../data/grammarExampleEnglish';
import { playVocab, stopVocab } from '../data/vocabAudio';
import { meaningL1, useT } from '../i18n';
import { isInMyList, type SaveRef } from '../store/state';
import type { VocabNote } from '../data/answerStudy';
import { useAppActions, useAppState } from '../store/store';
import { spacing } from '../theme';
import RubyText from './RubyText';
import { studyPaper, useStudyColors } from './StudyPresentation';

let audioRequest = 0;

function StudyEntry({ itemRef, openExample, beforeAudio, study }: {
  itemRef: SaveRef; openExample: boolean; beforeAudio?: () => Promise<unknown>; study: boolean;
}) {
  const [expanded, setExpanded] = useState(openExample);
  const { myList, settings } = useAppState();
  const { addToMyList } = useAppActions();
  const c = useStudyColors(study);
  const t = useT();
  const ownRequest = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (ownRequest.current === audioRequest) {
      audioRequest++;
      void stopVocab();
      void Speech.stop();
    }
  }, []);
  const item = dictionaryItemById(itemRef.id);
  if (!item || item.type !== itemRef.type) return null;

  const word = item.type === 'vocab' ? item.word : item.type === 'grammar' ? item.point : item.char;
  const reading = item.type === 'vocab' ? item.reading : item.type === 'kanji' ? item.kun || item.on : undefined;
  const meaning = meaningIn(item.type === 'kanji' ? item.char : item.id, meaningL1(settings))
    ?? (item.type === 'grammar' ? grammarDictionaryEnglishMeaning(item) : item.meaning);
  const example = item.type === 'vocab'
    ? UPPER_VOCAB_EXAMPLES[item.id]?.ja ?? VOCAB_FURIGANA[item.id] ?? VOCAB_EXAMPLE[item.id]?.ja
    : item.type === 'grammar' ? item.exampleJa || UPPER_GRAMMAR_EXAMPLES[item.id]?.extra?.[0]?.ja : undefined;
  const saved = isInMyList(myList ?? [], itemRef);
  const speak = async () => {
    if (!reading) return;
    const request = ++audioRequest;
    ownRequest.current = request;
    await beforeAudio?.();
    if (request !== audioRequest) return;
    await Promise.all([Speech.stop(), stopVocab()]);
    if (request !== audioRequest) return;
    const played = item.type === 'vocab' && await playVocab(item.id);
    if (!played && request === audioRequest) Speech.speak(reading, { language: 'ja-JP' });
  };

  return (
    <View style={[styles.entry, { borderColor: c.bgSoft }]}>
      <View style={styles.row}>
        <View style={styles.text}>
          <View style={styles.term}>
            <RubyText text={word} style={[styles.word, { color: c.ink }]} />
            {item.type === 'vocab' && item.level
              ? <Text style={[styles.level, { color: c.mute }]}>{item.level}</Text>
              : null}
          </View>
          {reading ? <Text style={{ color: c.mute }}>{reading}</Text> : null}
          <Text style={{ color: c.ink2 }}>{meaning}</Text>
        </View>
        {reading ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('worddrill.listen')}
            onPress={() => { void speak().catch(() => {}); }} style={styles.icon}>
            <Ionicons name="volume-medium-outline" size={22} color={c.blue} />
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityState={{ selected: saved }}
          accessibilityLabel={t(saved ? 'mywords.added' : 'mywords.add')}
          onPress={() => addToMyList(itemRef)} style={styles.icon}>
          <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={21} color={c.blue} />
        </Pressable>
      </View>
      {example && (
        <View>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
            onPress={() => setExpanded((value) => !value)} style={styles.exampleToggle}>
            <Text style={{ color: c.blue, fontWeight: '600' }}>{t('grammarscreen.example_label')}</Text>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={c.blue} />
          </Pressable>
          {expanded ? <RubyText text={example} style={[styles.example, { color: c.ink }]} /> : null}
        </View>
      )}
    </View>
  );
}

export default function AnswerStudyPanel({ refs, incorrect = false, beforeAudio, study = true }: {
  refs: readonly SaveRef[]; incorrect?: boolean; beforeAudio?: () => Promise<unknown>; study?: boolean;
}) {
  const t = useT();
  const c = useStudyColors(study);
  if (!refs.length) return null;
  return (
    <View style={[studyPaper(c), styles.panel]}>
      <Text style={[styles.heading, { color: c.ink }]}>{t('quiz.study_targets')}</Text>
      {refs.map((ref) => <StudyEntry key={ref.type + ':' + ref.id} itemRef={ref}
        openExample={incorrect} beforeAudio={beforeAudio} study={study} />)}
    </View>
  );
}

export function VocabularyNotesPanel({ notes }: { notes: readonly VocabNote[] }) {
  const [expanded, setExpanded] = useState(false);
  const t = useT();
  const c = useStudyColors();
  if (!notes.length) return null;
  return (
    <View style={[studyPaper(c), styles.panel]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)} style={styles.exampleToggle}>
        <Text style={[styles.heading, styles.text, { color: c.blue }]}>{t('study.vocab_notes')}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={c.blue} />
      </Pressable>
      {expanded && notes.map(({ id, word, reading, level, meaning }) => (
        <View key={id} style={[styles.entry, { borderColor: c.bgSoft }]}>
          <Text style={[styles.heading, { color: c.ink }]}>{word}（{reading}） · {level}</Text>
          <Text style={{ color: c.ink2 }}>{meaning}</Text>
        </View>
      ))}
    </View>
  );
}

export function MistakeStudyPanel({ refs, study = true, initiallyOpen = false }: {
  refs: readonly SaveRef[]; study?: boolean; initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const t = useT();
  const c = useStudyColors(study);
  if (!refs.length) return null;
  return (
    <View style={[studyPaper(c), styles.panel]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={styles.exampleToggle} onPress={() => setOpen((value) => !value)}>
        <Text style={[styles.heading, styles.text, { color: c.blue }]}>{t('quiz.review_mistakes')}</Text>
        <Text style={{ color: c.mute }}>{refs.length}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={c.blue} />
      </Pressable>
      {open && refs.map((ref) => <StudyEntry key={ref.type + ':' + ref.id} itemRef={ref}
        openExample={true} study={study} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs, alignSelf: 'stretch' },
  heading: { fontSize: 14, fontWeight: '700' },
  entry: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  text: { flex: 1, gap: 2 },
  term: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: spacing.sm },
  word: { fontSize: 19, fontWeight: '700' },
  level: { fontSize: 12, fontWeight: '700' },
  icon: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  exampleToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44 },
  example: { fontSize: 15, lineHeight: 24, marginBottom: spacing.xs },
});

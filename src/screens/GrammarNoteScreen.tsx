// 文法の「くわしい解説」(モーダル)。文法リスト(単語タブ)・文法辞書(辞書タブ)の文法カードから開く(同じ BrowseScreen)。
// 級別の教材を表示言語で取得する。配信用データの生成は tools/import_grammar_notes.py。
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { spacing, type as ty, type ThemeColors } from '../theme';
import { useStudyColors, studyPaper, StudySceneBanner } from '../components/StudyPresentation';
import { useT, useUiLang } from '../i18n';
import RubyText from '../components/RubyText';
import { loadGrammarNote, type GrammarNote } from '../data/grammarNotes';
import AppButton from '../components/AppButton';
import StudyGrowthCard, { useStudyXpStart } from '../components/StudyGrowthCard';
import { useAppActions, useAppState } from '../store/store';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export default function GrammarNoteScreen() {
  const nav = useNavigation<Nav>();
  const route = useRoute<RouteProp<RootStackParamList, 'GrammarNote'>>();
  const id = route.params?.id ?? '';
  const xpStart = useStudyXpStart();
  const lessonKey = `grammar:${id}`;
  const isRead = useAppState().completedXpLessons?.[lessonKey];
  const { completeXpLesson } = useAppActions();
  const t = useT();
  const lang = useUiLang();
  const c = useStudyColors();
  const s = useMemo(() => makeStyles(c), [c]);
  const [note, setNote] = useState<GrammarNote | null | undefined>(undefined); // undefined=読込中 / null=失敗

  useEffect(() => {
    let alive = true;
    setNote(undefined);
    loadGrammarNote(id, lang).then((n) => { if (alive) setNote(n); });
    return () => { alive = false; };
  }, [id, lang]);

  const section = (label: string) => <Text style={s.section}>{label}</Text>;

  return (
    <SafeAreaView style={s.c} edges={['top', 'bottom']}>
      <View style={s.head}>
        <Pressable onPress={() => nav.goBack()} hitSlop={12}><Text style={s.close}>×</Text></Pressable>
      </View>
      {note === undefined ? (
        <View style={s.center}><ActivityIndicator color={c.blue} /></View>
      ) : note === null ? (
        <View style={s.center}><Text style={s.noData}>{t('grammarNote.loadFailed')}</Text></View>
      ) : (
        <ScrollView contentContainerStyle={s.body}>
          <StudySceneBanner />
          <Text style={s.title}>{note.title}</Text>
          {!!note.summary && <Text style={s.summary}>{note.summary}</Text>}

          {note.patterns.length > 0 && (
            <View style={s.box}>
              {section(t('grammarNote.patterns'))}
              {note.patterns.map((p, i) => (
                <View key={i} style={s.item}>
                  <Text style={s.form}>{p.form}</Text>
                  {!!p.gloss && <Text style={s.sub}>{p.gloss}</Text>}
                </View>
              ))}
            </View>
          )}

          {note.body.map((b, i) => (
            <View key={i} style={s.para}>
              {!!b.h && <Text style={s.h}>{b.h}</Text>}
              <Text style={s.p}>{b.p}</Text>
            </View>
          ))}

          {note.examples.length > 0 && (
            <View style={s.box}>
              {section(t('grammarNote.examples'))}
              {note.examples.map((e, i) => (
                <View key={i} style={s.item}>
                  <RubyText text={e.ja} exactTargets={e.target ? [e.target] : undefined}
                    style={s.exJa} hitStyle={s.target} rubyStyle={s.exRuby} />
                  {!!e.romaji && <Text style={s.romaji}>{e.romaji}</Text>}
                  {!!e.tr && <Text style={s.sub}>{e.tr}</Text>}
                  {!!e.note && <Text style={s.exNote}>{e.note}</Text>}
                </View>
              ))}
            </View>
          )}

          {note.pitfalls.length > 0 && (
            <View style={s.box}>
              {section(t('grammarNote.pitfalls'))}
              {note.pitfalls.map((p, i) => (
                <Text key={i} style={s.pitfall}>・{p}</Text>
              ))}
            </View>
          )}
          {isRead ? <StudyGrowthCard start={xpStart} /> :
            <AppButton label={t('growth.mark_read')} onPress={() => completeXpLesson(lessonKey, 'grammar')} />}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  c: { flex: 1, backgroundColor: c.bg },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  close: { fontSize: 30, color: c.mute, fontWeight: '700' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  noData: { fontSize: ty.small, color: c.faint, textAlign: 'center' },
  body: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.md },
  title: { fontSize: ty.h2, fontWeight: '800', color: c.ink, marginTop: spacing.sm },
  summary: { fontSize: ty.body, color: c.ink2, lineHeight: 24 },
  box: { ...studyPaper(c), padding: spacing.md, gap: spacing.sm },
  section: { fontSize: ty.small, fontWeight: '800', color: c.mute },
  item: { gap: 2 },
  form: { fontSize: ty.body, fontWeight: '800', color: c.ink },
  sub: { fontSize: ty.small, color: c.mute, lineHeight: 20 },
  para: { ...studyPaper(c), padding: spacing.md, gap: spacing.sm },
  h: { fontSize: ty.body, fontWeight: '800', color: c.ink },
  p: { fontSize: ty.body, color: c.ink2, lineHeight: 24 },
  exJa: { fontSize: ty.body, color: c.ink },
  target: { textDecorationLine: 'underline', fontWeight: '700' },
  exRuby: { fontSize: 10, lineHeight: 12, color: c.faint, textAlign: 'center' },
  romaji: { fontSize: ty.small, color: c.faint },
  exNote: { fontSize: ty.small, color: c.faint, fontStyle: 'italic' },
  pitfall: { fontSize: ty.small, color: c.ink2, lineHeight: 20 },
});

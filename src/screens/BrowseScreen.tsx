// 一覧・検索(辞書/単語帳)。漢字/語彙/文法を検索＆一覧。各項目に習得状態を表示。出題のランダムと逆に「目的の語を探す」用。
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { View, Text, Pressable, StyleSheet, TextInput, FlatList, SectionList } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useStudyAudio } from '../data/useStudyAudio';
import type { DictStackParamList, RootStackParamList, WordsStackParamList } from '../navigation/types';
import { spacing, radius, type as ty, shadow, type ThemeColors } from '../theme';
import { useStudyColors, studyPaper, StudySceneBanner } from '../components/StudyPresentation';
import { useAppState, useAppActions } from '../store/store';
import { isInMyList, type SaveRef } from '../store/state';
import { VOCAB_EXAMPLE, VOCAB_FURIGANA, meaningIn, exampleIn, kanjiGlossIn, cardFaceReadings, grammarExtraFor, grammarExtraTr } from '../data';
import { effectiveP } from '../engine/engine';
import { loadSharedDict, syncDictCache, type SharedDict } from '../data/dict/dictRemote';
import {
  OFFLINE_DICTIONARY_VOCAB, OFFLINE_DICTIONARY_KANJI, DICTIONARY_GRAMMAR, UPPER_VOCAB_EXAMPLES, UPPER_GRAMMAR_EXAMPLES,
  dictionaryItemById, dictionaryKanjiByChar, dictionaryKanjiCard, sharedVocabItems, sharedKanjiItems,
  type DictionaryItem, type DictionaryVocab,
} from '../data/dictView';
import { useT, meaningL1 } from '../i18n';
import { highlightSegments } from '../quiz/highlight';
import RubyText from '../components/RubyText';
import { rubyForWord } from '../kakitori/furigana';
import Dropdown from '../components/Dropdown';
import { levelListFor, searchStudyList } from '../words/levelList';
import { hasGrammarNote } from '../data/grammarNotes';
import { studySections } from '../words/sections';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type Kubun = 'vocab' | 'kanji' | 'grammar';
const KUBUN: { key: Kubun; labelKey: string; glyph: string }[] = [
  { key: 'vocab', labelKey: 'browse.vocab', glyph: '語' },
  { key: 'kanji', labelKey: 'browse.kanji', glyph: '漢' },
  { key: 'grammar', labelKey: 'browse.grammar', glyph: '文' },
];
// 辞書のレベル並び(易→難)。「全」表示時はこの順でソート。
const LEVEL_ORDER = ['N5', 'N4', 'N3', 'N2', 'N1'];
function haystack(it: DictionaryItem): string {
  if (it.type === 'vocab') return `${it.word} ${it.reading} ${it.meaning}`.toLowerCase();
  if (it.type === 'kanji') return `${it.char} ${it.on} ${it.kun} ${it.meaning}`.toLowerCase();
  return `${it.point} ${it.romaji} ${it.meaning} ${it.exampleJa} ${it.exampleEn}`.toLowerCase();
}

const hiraToKata = (s: string): string => s.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));

// 漢字カードの音訓＋例語(KANJI_CARDS=正データ・読みごとに高頻度例語)。表示はローカル優先(リモート辞書の羅列を使わない)。
// 1読み=1行: [音/訓][読み][先頭例語(語全体ルビ)][例語の英訳gloss]。詳細カードと同じ情報を辞書/単語タブにも。
interface CardLine { tag: string; label: string; furiWord: string; word: string; reading?: string; gloss: string; }
// カード表面はレベル適応: 自分のレベル(またはその漢字のレベル)以下の読みだけ。上の読みは詳細でのみ。
function cardReadingLines(char: string, userLevel: string): CardLine[] {
  const face = cardFaceReadings(char, userLevel);
  return (face.length ? face : dictionaryKanjiCard(char)?.readings ?? []).map((r) => {
    const ex = r.examples[0];
    return {
      tag: r.type, // 'on'|'kun'。表示は i18n(browse.tag_on/kun)でレンダリング時に解決。
      label: r.type === 'on' ? hiraToKata(r.reading) : r.reading,
      furiWord: ex ? rubyForWord(ex.word, ex.reading) : '',
      word: ex?.word ?? '', // 例語そのもの(母語グロスの引き当てキー)
      reading: ex?.reading,
      gloss: ex?.gloss ?? '', // 英語の簡潔gloss(母語訳が無い時のフォールバック)
    };
  });
}

export default function BrowseScreen() {
  const t = useT();
  const { settings, items, myList } = useAppState();
  const { addToMyList } = useAppActions();
  // 辞書は常にルビ表示(引くためのツールなので、レベル適応ゲートを免除して全漢字にルビ)。
  const rubyGate = (_run?: string) => true;
  const nav = useNavigation<Nav>();
  const audio = useStudyAudio();
  const c = useStudyColors();
  const s = useMemo(() => makeStyles(c), [c]);
  const now = Date.now();
  const l1 = meaningL1(settings); // 母語コード(日本語UIは英語)
  // 母語(l1)の意味。無ければ undefined(=英語表示)。
  const nm = (key: string): string | undefined => (l1 && l1 !== 'en' ? meaningIn(key, l1) : undefined);
  // 漢字カード例語(会社 等)の母語グロス。無ければ undefined(=英語glossへフォールバック)。
  const kg = (word: string, reading?: string): string | undefined =>
    l1 !== 'en' ? kanjiGlossIn(word, l1, reading) : undefined;

  const route = useRoute();
  const params = (route.params ?? {}) as Partial<DictStackParamList['DictList'] & WordsStackParamList['WordList']>;
  const study = params.mode === 'study';
  const { entryId } = params;
  const [kubun] = useState<Kubun>(params.view ?? 'vocab');
  const searchableStudy = study && kubun !== 'kanji';
  const studyTitle = kubun === 'vocab' ? 'cards.vocab_list' : 'cards.grammar_list';
  const [level, setLevel] = useState<string>(settings.level); // 'all' または N5..N1
  const [query, setQuery] = useState('');

  // 共有辞書(単一ソース=Pages配信)を取得＋キャッシュ。読めるまでは同梱データで表示(オフラインfallback)。
  const [shared, setShared] = useState<SharedDict | null>(null);
  useEffect(() => {
    if (study || kubun === 'grammar') return;
    let alive = true;
    (async () => {
      try { await syncDictCache(); const d = await loadSharedDict(); if (alive) setShared(d); }
      catch { /* オフライン等は同梱データのまま */ }
    })();
    return () => { alive = false; };
  }, [study, kubun]);

  const sVocab = useMemo(() => (!study && kubun === 'vocab' && shared ? sharedVocabItems(shared) : null), [shared, study, kubun]);
  const sKanji = useMemo(() => (!study && kubun === 'kanji' && shared ? sharedKanjiItems(shared) : null), [shared, study, kubun]);
  const studyResults = useMemo(() => study ? levelListFor(kubun, settings.level) : [], [study, kubun, settings.level]);
  const filteredStudy = useMemo(() => searchableStudy ? searchStudyList(studyResults, query, l1) : studyResults,
    [searchableStudy, studyResults, query, l1]);
  const src = useMemo<DictionaryItem[]>(
    () =>
      study
        ? studyResults
        : kubun === 'vocab' ? (sVocab ?? OFFLINE_DICTIONARY_VOCAB)
        : kubun === 'kanji' ? (sKanji ?? OFFLINE_DICTIONARY_KANJI)
        : DICTIONARY_GRAMMAR,
    [kubun, sVocab, sKanji, study, studyResults],
  );
  // 例文: 共有辞書があれば共有(語|読み / char)を、無ければ同梱を使う。
  // 同梱学習語は辞書タブでも「ローカル例文」を優先する(リモート共有辞書の不適合＝いくら→幾ら/あっち→彼方 を避ける)。
  // 同梱に無い辞書専用語(sv:…)のみリモートを使う。
  const vocabExOf = (it: DictionaryVocab) =>
    VOCAB_EXAMPLE[it.id] ?? (shared && it.level !== 'N1' && it.level !== 'N2' ? shared.examples[`${it.word}|${it.reading}`] : undefined);
  // この区分に存在するレベルだけをN5→N1順で(プルダウン用)。
  const availLevels = useMemo(() => LEVEL_ORDER.filter((l) => src.some((i) => i.level === l)), [src]);
  // 選択レベルがこの区分に無ければ「全」扱い(例: 文法でN1選択→全表示)。
  const effLevel = level === 'all' || availLevels.includes(level) ? level : 'all';

  const results = useMemo(() => {
    if (study) return filteredStudy;
    if (entryId) {
      const entry = src.find((item) => item.id === entryId)
        ?? dictionaryItemById(entryId);
      return entry?.type === kubun ? [entry] : [];
    }
    const byLevel =
      effLevel === 'all'
        ? [...src].sort((a, b) => (LEVEL_ORDER.indexOf(a.level)+1 || 6) - (LEVEL_ORDER.indexOf(b.level)+1 || 6))
        : src.filter((i) => i.level === effLevel);
    const q = query.trim().toLowerCase();
    return q ? byLevel.filter((i) => haystack(i).includes(q)) : byLevel;
  }, [src, effLevel, query, study, filteredStudy, entryId, kubun]);
  const browseList = !study && !entryId;
  const sections = useMemo(() => study
    ? studySections(kubun, filteredStudy).map((sec) => ({ ...sec, key: sec.catId })) : [],
  [study, kubun, filteredStudy]);
  const resultCount = study ? sections.reduce((count, section) => count + section.data.length, 0) : results.length;
  const searchField = (
    <TextInput style={s.search} value={query} onChangeText={setQuery}
      placeholder={t('browse.searchPlaceholder')} placeholderTextColor={c.faint}
      accessibilityLabel={t('browse.searchPlaceholder')} autoCorrect={false} />
  );

  const statusMark = (item: DictionaryItem) => {
    const st = items[item.id];
    const status = !st ? 'new' : effectiveP(st, now) >= 0.6 ? 'learned' : 'seen';
    return (
      <Text style={[s.status, status === 'learned' && s.stLearned, status === 'seen' && s.stSeen]}>
        {status === 'learned' ? '✓' : status === 'seen' ? '・' : ''}
      </Text>
    );
  };

  const renderSentence = (ja: string, target: string, en?: string) => {
    if (!ja) return null;
    // ふりがな「漢字（かな）」を含む例文(＝文法)は、括弧併記でなく本物のルビ(漢字の上に小さくかな)で表示。
    if (/（[^）]*）/.test(ja)) {
      return (
        <>
          <View style={s.exampleRubyWrap}>
            <RubyText text={ja} target={target} style={s.exampleRubyBase} hitStyle={s.exampleHit} rubyStyle={s.exampleRuby} rubyGate={rubyGate} />
          </View>
          {en ? <Text style={s.exampleEn}>{en}</Text> : null}
        </>
      );
    }
    const segs = highlightSegments(ja, target);
    return (
      <>
        <Text style={s.example}>
          {segs.map((sg, i) => (
            <Text key={i} style={sg.hit ? s.exampleHit : undefined}>{sg.text}</Text>
          ))}
        </Text>
        {en ? <Text style={s.exampleEn}>{en}</Text> : null}
      </>
    );
  };

  // 単語帳(my単語帳)へ追加/解除するトグルボタン。語彙・文法の各行に置く。
  const SaveButton = ({ refItem }: { refItem: SaveRef }) => {
    const saved = isInMyList(myList ?? [], refItem);
    return (
      <Pressable
        style={s.saveBtn}
        hitSlop={10}
        onPress={() => addToMyList(refItem)}
        accessibilityLabel={t(saved ? 'mywords.added' : 'mywords.add')}
      >
        <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={20} color={saved ? c.blue : c.mute} />
      </Pressable>
    );
  };

  const renderItem = ({ item }: { item: DictionaryItem }) => {
    // 参考表示の単語ID(漢字は詳細/保存と同じ kanji.json id に統一)。長い時は末尾省略・コピー可。
    const refId = item.type === 'kanji' ? (dictionaryKanjiByChar(item.char)?.id ?? item.id) : item.id;
    const idNode = <Text style={s.idText} selectable numberOfLines={1}>ID: {refId}</Text>;

    // 右上の操作列(レベル・習得マーク・(再生)・単語帳登録)。見出し行の右に置き、例文の折り返しは邪魔しない。
    // vocab/grammar は見出しの右に in-flow、kanji は本体Pressableの外にカード右上へ絶対配置。
    const corner = (saveRef: SaveRef, opts?: { play?: ReactNode; absolute?: boolean }) => (
      <View style={[s.corner, opts?.absolute && s.cornerAbs]}>
        <Text style={s.levelBadge}>{item.level}</Text>
        {statusMark(item)}
        {opts?.play}
        <SaveButton refItem={saveRef} />
      </View>
    );

    if (item.type === 'vocab') {
      const authored = UPPER_VOCAB_EXAMPLES[item.id];
      const ex = authored ?? vocabExOf(item);
      // ふりがな付きの正データ(VOCAB_FURIGANA=vocabExamplesAi由来)を優先=ルビ表示。無ければ素の例文。
      const furi = VOCAB_FURIGANA[item.id];
      const ja = authored?.ja ?? furi ?? ex?.ja;
      const norm = (str?: string) => (str ? str.replace(/[（(][^）)]*[）)]/g, '').replace(/\s|　/g, '') : '');
      // 訳は母語(l1)優先。無い時だけ英訳(表示JAと同一文の時のみ)にフォールバック。二言語は併記しない。
      const en = ex?.en && ja && norm(ex.ja) === norm(ja) ? ex.en : undefined;
      const nex = l1 !== 'en' ? authored?.tr?.[l1] ?? exampleIn(item.id, l1) : undefined;
      return (
        <View style={s.row}>
          <View style={s.headRow}>
            <View style={s.headText}>
              {/* 見出し語: 読みを漢字の上にルビ表示(レベル適応=ユーザーのレベル以上の漢字を含む時だけ)。 */}
              <View style={s.termRubyWrap}>
                <Text style={s.termRuby} numberOfLines={1}>{rubyGate(item.word) ? item.reading : ' '}</Text>
                <Text style={s.term}>{item.word}</Text>
              </View>
              {/* 意味は母語(l1)のみ。英語は母語訳が無い時のフォールバックとしてだけ表示(二言語併記はしない)。 */}
              <Text style={s.meaning}>{nm(item.id) ?? item.meaning}</Text>
            </View>
            {corner({ type: 'vocab', id: item.id }, {
              play: (
                <Pressable
                  style={s.cornerBtn}
                  hitSlop={10}
                  onPress={() => { void audio.play(item.reading, item.id); }}
                  accessibilityLabel={t('browse.play_a11y', { word: item.word })}
                >
                  <Ionicons name="play" size={20} color={c.mute} />
                </Pressable>
              ),
            })}
          </View>
          {/* 例文はカード幅いっぱい(見出し行の下)。右上の操作列に幅を削られない。 */}
          {ja ? renderSentence(ja, authored?.target ?? item.word, nex ?? en) : null}
          {idNode}
        </View>
      );
    }

    if (item.type === 'kanji') {
      // 簡易カードから直接 my単語帳 登録できるよう★ボタンを配置(詳細を開かずに保存可)。
      // 本体タップは従来通り詳細へ。保存idは詳細カードと同じ kanji.json id で統一。
      const kanjiId = refId;
      const lines = cardReadingLines(item.char, settings.level);
      return (
        <View style={s.row}>
          <Pressable style={s.kanjiMain} onPress={() => nav.navigate('KanjiDetail', { char: item.char, scope: study ? 'level' : 'all' })}>
            <Text style={s.term}>{item.char}</Text>
            {/* 意味は母語(l1)のみ。母語訳が無い時だけ簡潔意味(英語)にフォールバック。二言語併記はしない。 */}
            <Text style={s.meaning}>{nm(item.char) ?? dictionaryKanjiCard(item.char)?.glossShort ?? item.meaning}</Text>
            {/* 音訓の例語(カード幅いっぱい)。 */}
            <View style={s.readBox}>
              {lines.map((e, i) => (
                <View key={i} style={s.readLine}>
                  <Text style={s.readTag}>{t(e.tag === 'on' ? 'browse.tag_on' : 'browse.tag_kun')}</Text>
                  <Text style={s.readLabel}>{e.label}</Text>
                  <View style={s.rubyWord}>
                    <RubyText text={e.furiWord} style={s.readWord} rubyStyle={s.exampleRuby} rubyGate={rubyGate} />
                  </View>
                  {/* 例語の意味は母語(l1)優先・無ければ英語gloss。二言語併記はしない。 */}
                  {(() => { const g = kg(e.word, e.reading) ?? e.gloss; return g ? <Text style={s.readGloss} numberOfLines={1}>{g}</Text> : null; })()}
                </View>
              ))}
            </View>
            {idNode}
          </Pressable>
          {corner({ type: 'kanji', id: kanjiId }, { absolute: true })}
        </View>
      );
    }

    // 文法
    // 文法点を例文で下線。ふりがな除去・〜分割・活用語尾の前方一致は RubyText(highlightHits)側が担う。
    // ①変種(/・)を解いて「例文に実在する変種」を選ぶ(A〜B型は〜を保持)②どの変種も前方一致しない
    // (先頭活用差: た→だ/て→で/よう→こう 等)時は最長の後方一致片を代表下線にフォールバックする。
    const stripFuri = (x: string) => x.replace(/[（(][^）)]*[）)]/g, '');
    const plainEx = stripFuri(item.exampleJa);
    const variants = stripFuri(item.point).split(/[/・･／]/).map((v) => v.trim()).filter(Boolean);
    const prefixHit = (seg: string) => { for (let L = seg.length; L >= Math.min(2, seg.length); L--) if (plainEx.includes(seg.slice(0, L))) return true; return false; };
    const variantOk = (v: string) => v.split(/[〜～]/).map((x) => x.trim()).filter(Boolean).every(prefixHit);
    let tgt = variants.find(variantOk);
    if (!tgt) {
      const flat = (variants[0] ?? stripFuri(item.point)).replace(/[〜～]/g, '');
      for (let i = 0; i < flat.length - 1 && !tgt; i++) { const suf = flat.slice(i); if (suf.length >= 2 && plainEx.includes(suf)) tgt = suf; }
    }
    // 例文の訳は母語(l1)優先・無ければ英訳(exampleEn)。二言語併記はしない。
    const upperExamples = UPPER_GRAMMAR_EXAMPLES[item.id];
    const target = upperExamples?.baseTarget ?? tgt ?? item.point;
    const gex = (l1 && l1 !== 'en' ? upperExamples?.baseTr?.[l1] ?? exampleIn(item.id, l1) : undefined) ?? item.exampleEn;
    const extras = upperExamples?.extra;
    return (
      <View style={s.row}>
        <View style={s.headRow}>
          <View style={s.headText}>
            {/（[^）]*）/.test(item.point) ? (
              <View style={s.termRubyWrap}>
                <RubyText text={item.point} style={s.term} rubyStyle={s.termRuby} rubyGate={rubyGate} />
              </View>
            ) : (
              <Text style={s.term}>{item.point}</Text>
            )}
            <Text style={s.meaning}>{nm(item.id) ?? item.meaning}</Text>
          </View>
          {corner({ type: 'grammar', id: item.id })}
        </View>
        {renderSentence(item.exampleJa, target, gex)}
        {extras ? extras.map((ex, i) => (
          <View key={i} style={s.extraExample}>
            {renderSentence(ex.ja, ex.target, ex.tr?.[l1] ?? exampleIn(`${item.id}:${i + 1}`, l1) ?? ex.en)}
          </View>
        )) : grammarExtraFor(item.id).map((ex, i) => (
          <View key={i} style={s.extraExample}>
            {renderSentence(ex.ja, tgt ?? item.point, grammarExtraTr(ex, l1))}
          </View>
        ))}
        {hasGrammarNote(item.id) && (
          <Pressable style={s.noteBtn} hitSlop={6} onPress={() => nav.navigate('GrammarNote', { id: item.id })}>
            <Text style={s.noteBtnTxt}>{t('grammarNote.open')} ›</Text>
          </Pressable>
        )}
        {idNode}
      </View>
    );
  };

  return (
    <SafeAreaView style={s.c} edges={['top']}>
      {/* 上部の操作: 戻る＋検索窓。辞書タブ(dictモード)はここに「レベルのプルダウン」だけを添える。 */}
      <View style={s.top}>
        {study || route.params ? (
          <Pressable onPress={() => nav.goBack()} hitSlop={12}>
            <Text style={s.close}>{study ? '←' : '×'}</Text>
          </Pressable>
        ) : <View style={{ width: 30 }} />}
        {browseList && searchField}
        {!browseList && <Text style={s.title}>{t(searchableStudy ? studyTitle : KUBUN.find((k) => k.key === kubun)!.labelKey)}</Text>}
        {!browseList && <View style={{ width: 30 }} />}
      </View>
      {searchableStudy && <View style={s.studySearch}>{searchField}</View>}

      {/* レベル変更のプルダウン(全＝N5→N1ソート / 各級＝その級のみ)＋ 右に「今どの区分の一覧か」を明示。 */}
      {browseList && (
        <View style={[s.filters, s.filters2, s.filtersRow]}>
          <View style={s.filterSide}>
            <Dropdown
              value={effLevel}
              options={['all', ...availLevels]}
              labelFor={(l) => (l === 'all' ? t('browse.allLevels') : l)}
              onSelect={setLevel}
            />
          </View>
          <Text style={s.listTitle}>{t(KUBUN.find((k) => k.key === kubun)!.labelKey)}</Text>
          <View style={s.filterSide} />
        </View>
      )}

      {!entryId && <Text style={s.count}>{t('browse.count', { n: resultCount })}</Text>}

      {study ? (
        <SectionList
          key={`sec-${kubun}-${settings.level}`}
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => section.label ? (
            <View style={s.catHeaderWrap}>
              {section.umbrella ? <Text style={s.catUmbrella}>{t('cat.' + section.umbrella)}</Text> : null}
              <Text style={s.catHeader}>{section.kanaHeading ? section.label : t('cat.' + section.catId)}</Text>
            </View>
          ) : null}
          ListHeaderComponent={<StudySceneBanner inset={spacing.md} />}
          stickySectionHeadersEnabled={false}
          initialNumToRender={20}
          contentContainerStyle={s.listBody}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={s.empty}>{t('browse.empty')}</Text>}
        />
      ) : (
        <FlatList
          key={`${kubun}-${effLevel}`}
          data={results}
          keyExtractor={(i) => i.id}
          renderItem={renderItem}
          initialNumToRender={20}
          contentContainerStyle={s.listBody}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={s.empty}>{t('browse.empty')}</Text>}
        />
      )}
    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  c: { flex: 1, backgroundColor: c.bg },
  catHeaderWrap: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm, backgroundColor: c.bg },
  catUmbrella: { fontSize: ty.small, fontWeight: '700', color: c.mute, letterSpacing: 1, marginBottom: 2 },
  catHeader: { fontSize: ty.h2, fontWeight: '800', color: c.ink },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md },
  close: { fontSize: 30, color: c.mute, fontWeight: '700' },
  tab: { fontSize: ty.small, fontWeight: '700', letterSpacing: 1, color: c.mute },
  title: { flex: 1, textAlign: 'center', fontSize: ty.h2, fontWeight: '800', color: c.ink },
  search: {
    flex: 1,
    backgroundColor: c.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.line,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: ty.body,
    color: c.ink,
  },
  studySearch: { flexDirection: 'row', paddingHorizontal: spacing.md },
  filters: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, flexWrap: 'wrap' },
  filters2: { marginTop: spacing.sm },
  filtersRow: { alignItems: 'center', flexWrap: 'nowrap' },
  filterSide: { flex: 1, alignItems: 'flex-start' }, // 左=プルダウン / 右=空スペーサ。両側flex:1で区分名を中央に。
  listTitle: { fontSize: ty.h2, fontWeight: '800', color: c.ink, textAlign: 'center' },
  count: { fontSize: ty.tiny, color: c.faint, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  listBody: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl },
  // カード=縦積み。見出し行(見出し語＋右上の操作列)の下に、例文/例語をカード幅いっぱいで表示。
  row: {
    flexDirection: 'column',
    ...studyPaper(c),
    padding: spacing.md,
    marginTop: spacing.sm,
    gap: 2,
  },
  // 見出し行: 左=見出し語＋意味(flex:1) / 右=操作列。例文はこの行の外(全幅)。
  headRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  headText: { flex: 1, gap: 2 },
  // 漢字行: 本体(詳細へ遷移)はカード幅いっぱい。操作列は絶対配置で本体の外(カード右上)。
  kanjiMain: { flex: 1, gap: 2 },
  // 右上の操作列(レベル・習得・再生・登録)。in-flow(vocab/grammar)＝見出しの右、absolute(kanji)＝カード右上。
  corner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cornerAbs: { position: 'absolute', top: spacing.md, right: spacing.md },
  cornerBtn: { paddingVertical: 4, paddingHorizontal: 4 },
  saveBtn: { paddingVertical: 4, paddingHorizontal: 4 },
  // App Bのリスト見出しに合わせ、見出し語は明朝(Shippori Mincho)で上質に。
  term: { fontSize: ty.h2, fontWeight: '800', color: c.ink, letterSpacing: 0.3 },
  reading: { fontSize: ty.small, fontWeight: '600', color: c.mute },
  // 見出し語の読みルビ(語の上に小さく・中央寄せ)。
  termRubyWrap: { alignSelf: 'flex-start', alignItems: 'center' },
  termRuby: { fontSize: 11, lineHeight: 13, fontWeight: '600', color: c.mute, textAlign: 'center' },
  meaning: { fontSize: ty.small, color: c.ink2 },
  meaningEn: { fontSize: ty.tiny, color: c.faint, marginTop: 1 },
  example: { fontSize: ty.body, color: c.ink, lineHeight: 24, marginTop: spacing.xs },
  exampleRubyWrap: { marginTop: spacing.xs },
  extraExample: { marginTop: spacing.sm },
  // 文法カード下の「くわしい解説 ›」(GrammarNoteScreen へ)。
  noteBtn: { alignSelf: 'flex-start', marginTop: spacing.sm, paddingVertical: 4 },
  noteBtnTxt: { fontSize: ty.small, fontWeight: '800', color: c.blue },
  exampleRubyBase: { fontSize: ty.body, color: c.ink },
  exampleRuby: { fontSize: 9, lineHeight: 11, color: c.faint, textAlign: 'center' },
  exampleHit: { color: c.ink, textDecorationLine: 'underline' },
  // 漢字カードの音訓行(例語はグループルビ=語の上に読み)。
  // 1読み=1行(音/訓・読み・例語・英訳)。詳細カードと同じ情報を辞書/単語タブのカードにも。
  readBox: { marginTop: spacing.xs, gap: spacing.xs, alignSelf: 'stretch' },
  readLine: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, flexWrap: 'wrap' },
  readTag: { fontSize: ty.small, fontWeight: '800', color: c.mute },
  readPair: { flexDirection: 'row', alignItems: 'flex-end', marginRight: spacing.md },
  readLabel: { fontSize: ty.body, color: c.ink2, fontWeight: '700' },
  rubyWord: { alignItems: 'center' },
  readWord: { fontSize: ty.body, color: c.ink },
  readGloss: { fontSize: ty.small, color: c.mute, flexShrink: 1, marginBottom: 1 },
  exampleEn: { fontSize: ty.tiny, color: c.faint, fontStyle: 'italic', marginTop: 2 },
  exampleNe: { fontSize: ty.tiny, color: c.mute, marginTop: 1 },
  levelBadge: { fontSize: 10, fontWeight: '800', color: c.mute },
  // 参考の単語ID(漢字/語彙/文法)。控えめ・カード最下部・コピー可。
  idText: { fontSize: 9, color: c.faint, marginTop: spacing.xs },
  status: { fontSize: ty.h2, fontWeight: '800', color: c.trace, width: 20, textAlign: 'center' },
  stLearned: { color: c.green },
  stSeen: { color: c.faint },
  empty: { fontSize: ty.body, color: c.faint, textAlign: 'center', marginTop: spacing.xl },
});

import { DICTIONARY_VOCAB, dictionaryItemById } from './dictView';
import { meaningIn, type ListeningItem } from '.';
import type { SaveRef } from '../store/state';
import type { PassageGrade, PassageSet, SetQuestion } from '../quiz/passageSet';
import type { StudiedQuestion } from './studiedWords';

const KANJI = /[\u3400-\u9fff々]/;
const KATAKANA = /[ァ-ヺー]/;
const HIRAGANA = /[ぁ-ゖ]/;
const plain = (value: string) => value.replace(/[（(][ぁ-ゖァ-ヺー・]+[）)]/g, '');
const refKey = (ref: SaveRef) => ref.type + ':' + ref.id;

export function distinctStudyRefs(refs: readonly SaveRef[]): SaveRef[] {
  const found = new Map<string, SaveRef>();
  for (const ref of refs) {
    if (dictionaryItemById(ref.id)?.type === ref.type) found.set(refKey(ref), ref);
  }
  return [...found.values()];
}

export function mistakeStudyRefs(attempts: readonly { studyRefs?: readonly SaveRef[]; correct?: boolean }[]) {
  return distinctStudyRefs(attempts.flatMap((attempt) => attempt.correct === false ? attempt.studyRefs ?? [] : []));
}

type Vocabulary = (typeof DICTIONARY_VOCAB)[number];
const vocabularyByInitial = new Map<string, Vocabulary[]>();
const readingsByWord = new Map<string, Set<string>>();
function sameScript(a: string, b: string) {
  return [KANJI, KATAKANA, HIRAGANA].some((script) => script.test(a) && script.test(b));
}

function* vocabularyHits(text: string) {
  if (!vocabularyByInitial.size) {
    for (const item of DICTIONARY_VOCAB) {
      if (item.word.length < 2 || !/^[\u3400-\u9fff々ぁ-ゖァ-ヺー]+$/.test(item.word)) continue;
      if (item.word.length < 3 && !KANJI.test(item.word) && !KATAKANA.test(item.word)) continue;
      const initial = item.word[0];
      const group = vocabularyByInitial.get(initial);
      if (group) group.push(item);
      else vocabularyByInitial.set(initial, [item]);
      const readings = readingsByWord.get(item.word);
      if (readings) readings.add(item.reading);
      else readingsByWord.set(item.word, new Set([item.reading]));
    }
  }
  const normalized = plain(text);
  for (let index = 0; index < normalized.length; index++) {
    const left = normalized[index - 1] ?? '';
    const hits = (vocabularyByInitial.get(normalized[index]) ?? []).filter((item) => {
      if (!normalized.startsWith(item.word, index)) return false;
      const right = normalized[index + item.word.length] ?? '';
      return !sameScript(item.word[0], left) && !sameScript(item.word[item.word.length - 1], right);
    });
    if (hits.length) yield hits;
  }
}

const vocabKey = ({ word, reading }: Vocabulary) => word + '|' + reading;

function vocabularyFromText(text: string) {
  const ruby = new Map<string, Set<string>>();
  for (const [, word, reading] of text.matchAll(/([\u3400-\u9fff々]+)[（(]([ぁ-ゖー]+)[）)]/g)) {
    const values = ruby.get(word) ?? new Set<string>();
    values.add(reading);
    ruby.set(word, values);
  }
  const results: Vocabulary[] = [];
  for (const hits of vocabularyHits(text)) {
    const longest = Math.max(...hits.map(({ word }) => word.length));
    const byReading = new Map<string, Vocabulary>();
    for (const item of hits) {
      if (!item.level || item.word.length !== longest) continue;
      const knownRuby = ruby.get(item.word);
      if (knownRuby ? !knownRuby.has(item.reading) : readingsByWord.get(item.word)?.size !== 1) continue;
      const prior = byReading.get(item.reading);
      if (!prior || Number(item.level[1]) > Number(prior.level[1])) byReading.set(item.reading, item);
    }
    results.push(...byReading.values());
  }
  return results;
}

export type VocabNote = { id: string; word: string; reading: string; level: string; meaning: string };
type NoteQuestion = { q?: string; choices: readonly string[] };
type AuthoredNotes = NonNullable<ListeningItem['vocabNotes']>;

function aboveLevelVocabNotes(level: string, texts: readonly string[], lang: string, authored: AuthoredNotes = []): VocabNote[] {
  if (!/^N[2-5]$/.test(level)) return [];
  const overrides = new Map(authored.map(({ id, gloss }) => [id, gloss]));
  const notes = new Map<string, VocabNote>();
  const add = (item: Vocabulary) => {
    if (!item.level || Number(item.level[1]) >= Number(level[1])) return;
    const gloss = overrides.get(item.id);
    const meaning = gloss?.[lang] || meaningIn(item.id, lang) || gloss?.en || item.meaning;
    if (!meaning) return;
    notes.set(vocabKey(item), { id: item.id, word: item.word, reading: item.reading, level: item.level, meaning });
  };
  for (const text of texts) for (const item of vocabularyFromText(text)) add(item);
  for (const id of overrides.keys()) {
    const item = dictionaryItemById(id);
    if (item?.type === 'vocab') add(item);
  }
  return [...notes.values()].sort((a, b) => a.reading.localeCompare(b.reading, 'ja') || a.word.localeCompare(b.word, 'ja'));
}

function questionTexts(questions: readonly NoteQuestion[]): string[] {
  return questions.flatMap(({ q, choices }) => [q ?? '', ...choices]);
}

export function listeningVocabNotes(clip: Pick<ListeningItem, 'level' | 'script' | 'questions' | 'vocabNotes'>, lang: string) {
  return aboveLevelVocabNotes(clip.level, [clip.script, ...questionTexts(clip.questions)], lang, clip.vocabNotes);
}

export function passageVocabNotes(set: PassageSet, lang: string) {
  return aboveLevelVocabNotes(set.level, [
    ...set.passages.flatMap(({ title, body }) => [title ?? '', body]),
    JSON.stringify(set.figure ?? set.table ?? ''),
    ...questionTexts(set.questions),
  ], lang);
}

const speakerLabels = new Set(['男の人', '女の人', '男性', '女性', '話し手', '聞き手', '話者']);

export function contextStudyRefs(question: {
  pointId?: string; targetId?: string; vocabId?: string; studyVocabIds?: readonly string[];
  choices: readonly string[]; answerIndex: number; evidence?: readonly string[];
}, context: string, level: string): SaveRef[] {
  const target = question.pointId ?? question.vocabId ?? question.targetId;
  const explicit: SaveRef[] = [...(question.studyVocabIds ?? [])].map((id) => ({ type: 'vocab', id }));
  const entry = target && dictionaryItemById(target);
  if (entry) explicit.unshift({ id: entry.id, type: entry.type });
  const resolved = distinctStudyRefs(explicit);
  if (resolved.length) return resolved.slice(0, 3);

  // 設問の話者ラベルや本文中の周辺語で埋めず、正答・根拠と本文の双方で使われる語だけを選ぶ。
  const inBody = new Set(vocabularyFromText(context).map(vocabKey));
  const words = new Map<string, Vocabulary>();
  for (const text of [...(question.evidence ?? []), question.choices[question.answerIndex] ?? '']) {
    for (const item of vocabularyFromText(text)) {
      const key = vocabKey(item);
      if (inBody.has(key) && !speakerLabels.has(item.word) && !words.has(key)) words.set(key, item);
    }
  }
  const belowLevel = (item: Vocabulary) => Number(item.level[1]) > Number(level[1]);
  return [...words.values()].sort((a, b) => Number(belowLevel(a)) - Number(belowLevel(b))).slice(0, 3)
    .map((item) => ({ type: 'vocab', id: item.id }));
}

export function passageStudyRefs(set: PassageSet, question: SetQuestion) {
  if (set.kind === 'passage_grammar') {
    return question.pointId ? distinctStudyRefs([{ type: 'grammar', id: question.pointId }]) : [];
  }
  const context = [...set.passages.flatMap((part) => [part.title, part.body]),
    set.figure && JSON.stringify(set.figure), set.table && JSON.stringify(set.table)].filter(Boolean).join('。');
  return contextStudyRefs(question, context, set.level);
}

export function passageStudyAttempts(set: PassageSet, graded: readonly PassageGrade[]): StudiedQuestion[] {
  const passage = set.passages.map((part) => [part.title, part.body].filter(Boolean).join('\n')).join('\n\n');
  return graded.flatMap((result) => {
    const question = set.questions.find((item) => item.id === result.id);
    if (!question) return [];
    return [{
      itemId: question.id, passage, passageKind: set.kind, question: question.q ?? '', choices: question.choices,
        ...(question.blankNo != null ? { blankNo: question.blankNo } : {}),
      answerIndex: question.answerIndex, explain: question.explain, label: question.q || set.passages[0]?.title,
      correct: result.correct, picked: result.picked, studyRefs: passageStudyRefs(set, question),
    }];
  });
}

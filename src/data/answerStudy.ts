import { DICTIONARY_VOCAB, dictionaryItemById } from './dictView';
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

function contextualVocabulary(text: string, level: string) {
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
  const results: Vocabulary[] = [];
  for (let index = 0; index < normalized.length; index++) {
    const left = normalized[index - 1] ?? '';
    const hits = (vocabularyByInitial.get(normalized[index]) ?? []).filter((item) => {
      if (!/^N[1-5]$/.test(item.level) || Number(item.level[1]) < Number(level[1])) return false;
      if (!normalized.startsWith(item.word, index)) return false;
      if (readingsByWord.get(item.word)?.size !== 1) return false;
      const right = normalized[index + item.word.length] ?? '';
      return !sameScript(item.word[0], left) && !sameScript(item.word[item.word.length - 1], right);
    });
    hits.sort((a, b) => b.word.length - a.word.length || Number(a.level[1]) - Number(b.level[1]));
    if (hits.length) results.push(hits[0]);
  }
  return results;
}

export function contextStudyRefs(question: {
  pointId?: string; targetId?: string; vocabId?: string; studyVocabIds?: readonly string[];
  q?: string; choices: readonly string[]; answerIndex: number; evidence?: readonly string[];
}, context: string, level: string): SaveRef[] {
  const target = question.pointId ?? question.vocabId ?? question.targetId;
  const explicit: SaveRef[] = [...(question.studyVocabIds ?? [])].map((id) => ({ type: 'vocab', id }));
  const entry = target && dictionaryItemById(target);
  if (entry) explicit.unshift({ id: entry.id, type: entry.type });
  const resolved = distinctStudyRefs(explicit);
  if (resolved.length) return resolved.slice(0, 3);

  const bodyWords = contextualVocabulary(context, level);
  const inBody = new Set(bodyWords.map((item) => item.word));
  const cues = contextualVocabulary(
    [...(question.evidence ?? []), question.choices[question.answerIndex], question.q].filter(Boolean).join('。'), level,
  );
  const words = new Map<string, Vocabulary>();
  bodyWords.sort((a, b) => Number(a.level[1]) - Number(b.level[1]) || b.word.length - a.word.length);
  for (const item of [...cues.filter((word) => inBody.has(word.word)), ...bodyWords]) {
    if (!words.has(item.word)) words.set(item.word, item);
    if (words.size === 3) break;
  }
  return [...words.values()].map((item) => ({ type: 'vocab', id: item.id }));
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
      itemId: question.id, passage, question: question.q ?? '', choices: question.choices,
        ...(question.blankNo != null ? { blankNo: question.blankNo } : {}),
      answerIndex: question.answerIndex, explain: question.explain, label: question.q || set.passages[0]?.title,
      correct: result.correct, picked: result.picked, studyRefs: passageStudyRefs(set, question),
    }];
  });
}

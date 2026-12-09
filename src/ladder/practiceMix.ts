import { KANJI_RAW_READINGS, meaningIn } from '../data';
import { KANJI_QUIZ_OTHER_READINGS } from '../data/dictView';
import { effectiveP, type ItemState, type Level } from '../engine/engine';
import { makeFormQuestion } from '../kanji/kanjiForm';
import { kanjiPracticeForm } from '../kanji/kanjiPracticeForm';
import { makeRecognitionQuestion } from '../kanji/kanjiRecognition';
import { kanjiMeaningAllowed, kanjiPracticeEligible, kanjiPracticeReadings } from '../kanji/kanjiPractice';
import { buildKanjiQuiz, buildVocabQuiz, vocabListeningPool, type LQQuestion } from '../listening/listeningQuiz';
import { kanjiListeningPool } from '../listening/kanjiListening';
import { facetsForUnit } from '../review/facetMap';
import type { MasterySlice } from '../review/facetMastery';
import type { SaveRef } from '../store/state';
import { levelListFor } from '../words/levelList';
import type { KanjiItem } from '../data';
import { buildDrill, type DrillKind, type DrillProblem } from './wordDrill';
import { MIX_QUESTION_COUNT, type PracticeFormat } from './mixFormats';

export type PracticeChoice = {
  kind: 'practiceChoice';
  format: PracticeFormat;
  itemId: string;
  instruction: string;
  choices: string[];
  answerIndex: number;
  ref: SaveRef;
  prompt?: string;
  feedback?: string;
  audio?: LQQuestion;
};

export type PracticeProblem = DrillProblem | PracticeChoice;

export function practiceFormat(problem: PracticeProblem): PracticeFormat {
  return problem.kind === 'practiceChoice' ? problem.format : problem.kind;
}

export function practicePriority(mastery: MasterySlice, unit: string, now: number, itemProgress?: ItemState): number {
  const score = (progress?: ItemState) => progress
    ? effectiveP(progress, now) + (progress.dueAt <= now ? 0 : 2)
    : 1;
  const facets = facetsForUnit(unit).map(({ itemId, facet }) => score(mastery[itemId]?.[facet]));
  return facets.length ? Math.min(itemProgress ? score(itemProgress) : 3, ...facets) : score(itemProgress);
}

export function practiceCandidates(
  level: Level, l1: Parameters<typeof meaningIn>[1],
  mastery: MasterySlice, now: number, items: Record<string, ItemState>, rng = Math.random,
  formats?: readonly PracticeFormat[], excluded: ReadonlySet<string> = new Set(),
): PracticeProblem[] {
  const enabled = (format: PracticeFormat) => !formats || formats.includes(format);
  const priority = (id: string) => practicePriority(mastery, id, now, items[id]);
  const word = (kind: Exclude<DrillKind, 'mixed'>) =>
    enabled(kind) ? buildDrill(kind, level, excluded.size + 1,
      Math.floor(rng() * 0xffff) + 1, priority, l1).find(q => !excluded.has(q.itemId)) : undefined;

  const kanjiItems = (levelListFor('kanji', level) as KanjiItem[]).filter(k => kanjiPracticeEligible(k.char, level));
  const kanji = kanjiItems.map(k => {
    const meaning = meaningIn(k.char, l1) ?? k.meaning ?? '';
    return {
      id: k.id, char: k.char,
      meaning,
      meaningClear: kanjiMeaningAllowed(k.char, meaning),
      readings: kanjiPracticeReadings(k.char, level),
      otherReadings: [
        ...[KANJI_RAW_READINGS[k.char]?.on ?? k.on, KANJI_RAW_READINGS[k.char]?.kun ?? k.kun].flatMap(value => value.split(/[、,]/)),
        ...(KANJI_QUIZ_OTHER_READINGS[k.char] ?? []),
      ],
    };
  });
  const kanjiAudio = kanjiListeningPool(level);
  const vocabAudio = vocabListeningPool(level);
  const refFor = (id: string): SaveRef => ({ type: 'kanji', id });
  let focusChar: string | undefined;

  function choose<T extends { id: string; char?: string }>(
    pool: T[], unit: (item: T) => string, question: (item: T) => PracticeChoice | null,
    preferred?: (item: T) => boolean,
  ): PracticeChoice | undefined {
    const ranked = pool.filter(item => !excluded.has(unit(item))).map(item => ({
      item, score: priority(unit(item)), tie: rng(), preferred: preferred?.(item) ?? false,
    }));
    ranked.sort((a, b) => a.score - b.score || Number(b.preferred) - Number(a.preferred) || a.tie - b.tie);
    for (const { item } of ranked) {
      const q = question(item);
      if (q && !excluded.has(q.itemId) && q.choices.length === 4 && new Set(q.choices).size === 4 && q.answerIndex >= 0) return q;
    }
  }

  const recognize = (kind: 'mean' | 'read') => choose(kanji, k => `${k.char}#krecog_${kind}`, k => {
    const q = makeRecognitionQuestion(k, kanji, rng, kind);
    return q && {
      ...q, kind: 'practiceChoice', format: kind === 'mean' ? 'kMeaning' : 'kReading', itemId: q.answerId, instruction: `krecog.prompt_${kind}`,
      prompt: k.char, ref: refFor(k.id),
    };
  }, k => kind === 'mean' ? kanjiAudio.some(a => a.char === k.char) && k.readings.length > 0 : k.char === focusChar);
  const mean = enabled('kMeaning') ? recognize('mean') : undefined;
  focusChar = mean?.prompt;

  const listen = (kind: 'kanji' | 'vocab') => {
    const wrap = (audio: LQQuestion | undefined, ref: SaveRef): PracticeChoice | null => audio ? ({
      ...audio, kind: 'practiceChoice', format: kind === 'kanji' ? 'kListening' : 'vListening', itemId: audio.answerId,
      instruction: audio.audioWord ? 'listening2.prompt_kanji_word' : `listening2.prompt_${kind}`,
      audio, ref, feedback: audio.audioWord ? `${audio.audioWord}（${audio.audioReading}）` : audio.audioReading,
    }) : null;
    return kind === 'kanji'
      ? choose(kanjiAudio, k => k.char, k => wrap(buildKanjiQuiz([k], kanjiAudio, rng)[0], refFor(k.id)), k => k.char === focusChar)
      : choose(vocabAudio, v => v.id, v => wrap(buildVocabQuiz([v], vocabAudio, rng)[0], { type: 'vocab', id: v.id }));
  };
  const form = () => choose(kanjiItems, k => `${k.char}#kdiscrim_form`, k => {
    const candidate = kanjiPracticeForm(k, l1);
    const q = candidate && makeFormQuestion(candidate, rng);
    return q && { ...q, kind: 'practiceChoice', format: 'kForm', itemId: q.answerId, instruction: 'kform.prompt', prompt: q.hint, ref: refFor(k.id) };
  });

  return [
    mean, word('vMeaning'), word('gMeaning'),
    enabled('kReading') ? recognize('read') : undefined, word('vReading'), word('gBuild'),
    enabled('kListening') ? listen('kanji') : undefined, enabled('vListening') ? listen('vocab') : undefined,
    enabled('kForm') ? form() : undefined, word('vWriting'), word('vProduce'),
  ].filter((q): q is PracticeProblem => q !== undefined);
}

export function practiceFamily(p: PracticeProblem) {
  if (p.kind === 'practiceChoice') return p.ref.type;
  return p.kind.startsWith('g') ? 'grammar' : 'vocab';
}

export function buildPracticeMix(
  level: Level, l1: Parameters<typeof meaningIn>[1], mastery: MasterySlice, now: number,
  items: Record<string, ItemState>, rng = Math.random, formats?: readonly PracticeFormat[],
): PracticeProblem[] {
  const first = practiceCandidates(level, l1, mastery, now, items, rng, formats);
  const ranked = first.map(problem => ({
    problem, score: practicePriority(mastery, problem.itemId, now, items[problem.itemId]), tie: rng(),
  })).sort((a, b) => a.score - b.score || a.tie - b.tie);
  const result: PracticeProblem[] = [];
  const counts = new Map<string, number>();
  while (ranked.length && result.length < MIX_QUESTION_COUNT) {
    const count = (p: PracticeProblem) => counts.get(practiceFamily(p)) ?? 0;
    const min = Math.min(...ranked.map(r => count(r.problem)));
    const index = ranked.findIndex(r => count(r.problem) === min);
    const { problem } = ranked.splice(index, 1)[0];
    counts.set(practiceFamily(problem), count(problem) + 1);
    result.push(problem);
  }
  const used = new Set(result.map(problem => problem.itemId));
  while (result.length < MIX_QUESTION_COUNT && used.size) {
    const next = practiceCandidates(level, l1, mastery, now, items, rng, formats, used)
      .slice(0, MIX_QUESTION_COUNT - result.length);
    if (!next.length) break;
    for (const problem of next) if (!used.has(problem.itemId)) {
      used.add(problem.itemId);
      result.push(problem);
    }
  }
  return result;
}

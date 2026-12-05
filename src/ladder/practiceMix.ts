import { KANJI_RAW_READINGS, meaningIn } from '../data';
import { KANJI_QUIZ_OTHER_READINGS } from '../data/dictView';
import flags from '../data/words/kanjiFacets.json';
import similar from '../data/words/kanjiSimilar.json';
import { effectiveP, type ItemState, type Level } from '../engine/engine';
import { makeFormQuestion } from '../kanji/kanjiForm';
import { makeRecognitionQuestion } from '../kanji/kanjiRecognition';
import { kanjiPracticeReadings } from '../kanji/kanjiPractice';
import { buildKanjiQuiz, buildVocabQuiz, type LQItem, type LQQuestion } from '../listening/listeningQuiz';
import { kanjiListeningPool } from '../listening/kanjiListening';
import { facetsForUnit } from '../review/facetMap';
import type { MasterySlice } from '../review/facetMastery';
import type { SaveRef } from '../store/state';
import { levelListFor } from '../words/levelList';
import type { KanjiItem } from '../data';
import { buildDrill, type DrillKind, type DrillProblem } from './wordDrill';

export type PracticeChoice = {
  kind: 'practiceChoice';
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
): PracticeProblem[] {
  const priority = (id: string) => practicePriority(mastery, id, now, items[id]);
  const word = (kind: Exclude<DrillKind, 'mixed'>) =>
    buildDrill(kind, level, 5, Math.floor(rng() * 0xffff) + 1, priority)[0];

  const kanji = (levelListFor('kanji', level) as KanjiItem[]).map(k => ({
    id: k.id, char: k.char,
    meaning: meaningIn(k.char, l1) ?? k.meaning ?? '',
    meaningClear: (flags as Record<string, { meaningClear?: boolean }>)[k.char]?.meaningClear ?? false,
    readings: kanjiPracticeReadings(k.char, level),
    otherReadings: [
      ...[KANJI_RAW_READINGS[k.char]?.on ?? k.on, KANJI_RAW_READINGS[k.char]?.kun ?? k.kun].flatMap(value => value.split(/[、,]/)),
      ...(KANJI_QUIZ_OTHER_READINGS[k.char] ?? []),
    ],
  }));
  const kanjiAudio = kanjiListeningPool(level);
  const vocabAudio = (levelListFor('vocab', level) as LQItem[])
    .filter(v => v.reading && v.word !== 'では' && !/[～~]/.test(v.word));
  const refFor = (id: string): SaveRef => ({ type: 'kanji', id });
  let focusChar: string | undefined;

  function choose<T extends { id: string; char?: string }>(
    pool: T[], unit: (item: T) => string, question: (item: T) => PracticeChoice | null,
    preferred?: (item: T) => boolean,
  ): PracticeChoice | undefined {
    const ranked = pool.map(item => ({
      item, score: priority(unit(item)), tie: rng(), preferred: preferred?.(item) ?? false,
    }));
    ranked.sort((a, b) => a.score - b.score || Number(b.preferred) - Number(a.preferred) || a.tie - b.tie);
    for (const { item } of ranked) {
      const q = question(item);
      if (q && q.choices.length === 4 && new Set(q.choices).size === 4 && q.answerIndex >= 0) return q;
    }
  }

  const recognize = (kind: 'mean' | 'read') => choose(kanji, k => `${k.char}#krecog_${kind}`, k => {
    const q = makeRecognitionQuestion(k, kanji, rng, kind);
    return q && {
      ...q, kind: 'practiceChoice', itemId: q.answerId, instruction: `krecog.prompt_${kind}`,
      prompt: k.char, ref: refFor(k.id),
    };
  }, k => kind === 'mean' ? kanjiAudio.some(a => a.char === k.char) && k.readings.length > 0 : k.char === focusChar);
  const mean = recognize('mean');
  focusChar = mean?.prompt;

  const listen = (kind: 'kanji' | 'vocab') => {
    const wrap = (audio: LQQuestion | undefined, ref: SaveRef): PracticeChoice | null => audio ? ({
      ...audio, kind: 'practiceChoice', itemId: audio.answerId, instruction: `listening2.prompt_${kind}`,
      audio, ref, feedback: audio.audioReading,
    }) : null;
    return kind === 'kanji'
      ? choose(kanjiAudio, k => k.char, k => wrap(buildKanjiQuiz([k], kanjiAudio, rng)[0], refFor(k.id)), k => k.char === focusChar)
      : choose(vocabAudio, v => v.id, v => wrap(buildVocabQuiz([v], vocabAudio, rng)[0], { type: 'vocab', id: v.id }));
  };
  const form = () => choose(kanji, k => `${k.char}#kdiscrim_form`, k => {
    const entry = (similar as Record<string, { formMakeable?: boolean; similar?: string[] }>)[k.char];
    if (!entry?.formMakeable || !entry.similar) return null;
    const reading = k.readings.find(r => r.type === 'kun') ?? k.readings[0];
    const hint = [k.meaning, reading?.display].filter(Boolean).join('　');
    const q = makeFormQuestion({ char: k.char, hint, similar: entry.similar }, rng);
    return q && { ...q, kind: 'practiceChoice', itemId: q.answerId, instruction: 'kform.prompt', prompt: hint, ref: refFor(k.id) };
  });

  return [
    mean, word('vMeaning'), word('gMeaning'),
    recognize('read'), word('vReading'), word('gBuild'),
    listen('kanji'), listen('vocab'), form(), word('vWriting'), word('vProduce'),
  ].filter((q): q is PracticeProblem => q !== undefined);
}

export function practiceFamily(p: PracticeProblem) {
  if (p.kind === 'practiceChoice') return p.ref.type;
  return p.kind.startsWith('g') ? 'grammar' : 'vocab';
}

export function buildPracticeMix(...args: Parameters<typeof practiceCandidates>): PracticeProblem[] {
  const [level, , mastery, now, items, rng = Math.random] = args;
  const ranked = practiceCandidates(...args).map(problem => ({
    problem, score: practicePriority(mastery, problem.itemId, now, items[problem.itemId]), tie: rng(),
  })).sort((a, b) => a.score - b.score || a.tie - b.tie);
  const result: PracticeProblem[] = [];
  const counts = new Map<string, number>();
  while (ranked.length && result.length < (level === 'N5' ? 6 : 7)) {
    const count = (p: PracticeProblem) => counts.get(practiceFamily(p)) ?? 0;
    const min = Math.min(...ranked.map(r => count(r.problem)));
    const index = ranked.findIndex(r => count(r.problem) === min);
    const { problem } = ranked.splice(index, 1)[0];
    counts.set(practiceFamily(problem), count(problem) + 1);
    result.push(problem);
  }
  return result;
}

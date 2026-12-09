import { allItemIdsFor, READING_MOCK, LISTENING_MOCK, readingItemsForSub, listeningItemsForSub, type ListeningItem, type meaningIn } from '../data';
import { SIGNAL_WEIGHT } from '../engine/engine';
import { daimonUnitIds, questionForUnit, mockUnitIds, mojiDaimons, BUNPOU_DAIMON } from '../data/daimon';
import type { Level } from '../engine/engine';
import { sample, shuffleChoices, type Question, type Rng } from '../quiz/quiz';
import { levelListFor } from '../words/levelList';
import type { AppState } from '../store/state';
import { practicePriority, practiceCandidates, practiceFamily, type PracticeProblem } from './practiceMix';
import { MIX_QUESTION_COUNT, type ExamMixFormat, type WeaknessFormat } from './mixFormats';

type Progress = Pick<AppState, 'items' | 'mastery'>;
export type ExamProblem = {
  kind: 'examChoice';
  itemId: string;
  family: 'vocab' | 'grammar' | 'dokkai' | 'choukai';
  format: ExamMixFormat | WeaknessFormat;
  question: Question;
  clip?: ListeningItem;
};

type Candidate = { id: string; make: () => ExamProblem | null };

export function examMixFormats(level: Level): ExamMixFormat[] {
  return [...mojiDaimons(level), ...BUNPOU_DAIMON].filter((daimon): daimon is ExamMixFormat =>
    daimon !== 'passage_grammar' && daimonUnitIds(level, daimon, 'learn').length > 0);
}

function examFormats(level: Level, rng: Rng, selected?: readonly ExamMixFormat[]): Candidate[][] {
  const vocabFormats = mojiDaimons(level);
  return examMixFormats(level).filter(daimon => !selected || selected.includes(daimon)).map(daimon =>
    daimonUnitIds(level, daimon, 'learn').map(id => ({
      id,
      make: (): ExamProblem | null => {
        const question = questionForUnit(id, rng);
        return question && { kind: 'examChoice', itemId: id, format: daimon, family: vocabFormats.includes(daimon) ? 'vocab' : 'grammar', question };
      },
    })),
  );

}

function unitPriority(progress: Progress, id: string, now: number) {
  return practicePriority(progress.mastery ?? {}, id, now, progress.items[id]);
}

function examCandidates(level: Level, progress: Progress, now: number, rng: Rng, perFormat: number, selected?: readonly ExamMixFormat[]): ExamProblem[] {
  const buckets = examFormats(level, rng, selected).map(format => {
    const problems: ExamProblem[] = [];
    const ranked = format.map(candidate => ({ candidate, score: unitPriority(progress, candidate.id, now), tie: rng() }));
    ranked.sort((a, b) => a.score - b.score || a.tie - b.tie);
    for (const { candidate } of ranked) {
      const problem = candidate.make();
      if (problem && problem.question.choices[problem.question.answerIndex]) {
        problems.push(problem);
        if (problems.length === perFormat) break;
      }
    }
    return problems;
  });
  const ordered = sample(buckets, buckets.length, rng);
  return Array.from({ length: perFormat }, (_, rank) => ordered.flatMap(bucket => bucket[rank] ? [bucket[rank]] : [])).flat();
}

function shuffleFamilies<T>(problems: T[], family: (p: T) => string, rng: Rng): T[] {
  const remaining = sample(problems, problems.length, rng);
  const result: T[] = [];
  while (remaining.length) {
    const previous = result.at(-1);
    const counts = new Map<string, number>();
    for (const problem of remaining) {
      const key = family(problem);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const mustAlternate = [...counts].find(([, count]) => count > remaining.length / 2)?.[0];
    const different = (p: T) => !previous || family(p) !== family(previous);
    const next = remaining.findIndex(p => different(p) && (!mustAlternate || family(p) === mustAlternate));
    const fallback = next < 0 ? remaining.findIndex(different) : next;
    result.push(remaining.splice(Math.max(fallback, 0), 1)[0]);
  }
  return result;
}

export function buildExamMix(level: Level, progress: Progress, now: number, rng = Math.random, formats?: readonly ExamMixFormat[]): ExamProblem[] {
  const count = (formats ?? examMixFormats(level)).length;
  const perFormat = count ? Math.ceil(MIX_QUESTION_COUNT / count) : 1;
  const candidates = examCandidates(level, progress, now, rng, perFormat, formats);
  return shuffleFamilies(candidates.slice(0, MIX_QUESTION_COUNT), p => p.family, rng);
}

export type MixedProblem = PracticeProblem | ExamProblem;

function shortExamCandidates(level: Level, progress: Progress, now: number, rng: Rng): ExamProblem[] {
  const ranked = <T extends { questions: { id: string }[] }>(pool: T[]) => sample(pool, pool.length, rng)
    .filter(item => item.questions.length === 1)
    .sort((a, b) => unitPriority(progress, a.questions[0].id, now) - unitPriority(progress, b.questions[0].id, now));
  const reading = ranked(readingItemsForSub(level, 'naiyou_tan'))[0];
  const audio = ranked(listeningItemsForSub(level, 'sokuji').filter(item => item.audio || item.script.trim()))[0];
  const result: ExamProblem[] = [];
  if (reading) {
    const q = reading.questions[0];
    result.push({ kind: 'examChoice', itemId: q.id, family: 'dokkai', format: 'naiyou_tan', question: {
      itemId: q.id, prompt: reading.body, question: q.q, format: 'reading', explain: q.explain,
      ...shuffleChoices(q.choices, q.answerIndex, rng),
    } });
  }
  if (audio) {
    const q = audio.questions[0];
    result.push({ kind: 'examChoice', itemId: q.id, family: 'choukai', format: 'sokuji', clip: audio, question: {
      itemId: q.id, prompt: '', question: q.q, format: 'reading', explain: q.explain, choices: q.choices, answerIndex: q.answerIndex,
    } });
  }
  return result;
}

// Infer past tab usage from graded units in this level, including repeated answers.
function examShare(level: Level, items: Progress['items']) {
  const examIds = new Set([
    ...[...mojiDaimons(level), ...BUNPOU_DAIMON].flatMap(d => [...daimonUnitIds(level, d), ...mockUnitIds(level, d)]),
    ...[...READING_MOCK, ...LISTENING_MOCK].filter(i => i.level === level).flatMap(i => i.questions.map(q => q.id)),
    ...allItemIdsFor(level, 'dokkai'), ...allItemIdsFor(level, 'choukai'),
  ]);
  const practiceIds = new Set((['vocab', 'grammar', 'kanji'] as const).flatMap(kind => levelListFor(kind, level))
    .flatMap(i => i.type === 'kanji' ? [i.id, i.char] : [i.id]));
  let exam = 0;
  let practice = 0;
  for (const [id, item] of Object.entries(items)) {
    // Mock grading records only the first encounter, so at most one mock weight is present.
    const mock = item.evidence >= SIGNAL_WEIGHT.mock && item.evidence % SIGNAL_WEIGHT.practice === SIGNAL_WEIGHT.mock % SIGNAL_WEIGHT.practice;
    const total = mock ? 1 + (item.evidence - SIGNAL_WEIGHT.mock) / SIGNAL_WEIGHT.practice : item.evidence / SIGNAL_WEIGHT.practice;
    const attempts = Math.max(0, Math.round(total) - (item.weaknessAnswers ?? 0));
    if (examIds.has(id)) exam += attempts;
    else {
      const [base, facet] = id.split('#');
      if (practiceIds.has(base) && (!facet || /^(krecog_mean|krecog_read|kdiscrim_form|produce|gbuild|gmeaning|vrecog_mean|vrecog_read|vrecog_write)$/.test(facet))) practice += attempts;
    }
  }
  return exam + practice ? exam / (exam + practice) : 0.5;
}

export function buildWeaknessMix(
  level: Level, l1: Parameters<typeof meaningIn>[1], progress: Progress, now: number, rng = Math.random,
): MixedProblem[] {
  const short = shortExamCandidates(level, progress, now, rng);
  const examCount = Math.max(short.length, Math.round(MIX_QUESTION_COUNT * examShare(level, progress.items)));
  const byPriority = (a: MixedProblem, b: MixedProblem) =>
    unitPriority(progress, a.itemId, now) - unitPriority(progress, b.itemId, now);
  const take = <T extends MixedProblem>(pool: T[], count: number, family: (p: T) => string) => {
    const ranked = sample(pool, pool.length, rng).sort(byPriority);
    const seen = new Set<string>();
    const first = ranked.filter(p => {
      if (seen.has(family(p))) return false;
      seen.add(family(p));
      return true;
    });
    return [...first, ...ranked.filter(p => !first.includes(p))].slice(0, count);
  };
  const exam = examCount > short.length ? examCandidates(level, progress, now, rng, 2) : [];
  const practice = practiceCandidates(level, l1, progress.mastery ?? {}, now, progress.items, rng);
  const selectedExam = [...short, ...take(exam, Math.max(examCount, MIX_QUESTION_COUNT - practice.length) - short.length, p => p.family)];
  const picked: MixedProblem[] = [...selectedExam, ...take(practice, MIX_QUESTION_COUNT - selectedExam.length, practiceFamily)];
  return sample(picked, picked.length, rng);
}

export function shuffle<T>(values: T[], rng: () => number): T[] {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function shuffleChoices(choices: string[], answerIndex: number, rng = Math.random) {
  const sourceIndices = shuffle(choices.map((_, i) => i), rng);
  return orderChoices(choices, answerIndex, sourceIndices);
}

function orderChoices(choices: string[], answerIndex: number, sourceIndices: number[]) {
  return { choices: sourceIndices.map((i) => choices[i]), answerIndex: sourceIndices.indexOf(answerIndex), sourceIndices };
}

export function presentListeningQuestions<Q extends { choices: string[]; answerIndex: number }>(
  clip: { questions: Q[]; audioChoices?: boolean; choiceOrder?: 'fixed' | 'shared' | 'shuffle'; subtype?: string }, rng = Math.random,
) {
  // 音声に番号がある素材と、番号の有無を記録していない旧版の統合理解は元の順序。
  if (clip.audioChoices || clip.choiceOrder === 'fixed' || (!clip.choiceOrder && clip.subtype === 'tougou_choukai')) return clip.questions;
  const [first, second] = clip.questions;
  const sameOptions = clip.subtype === 'tougou_choukai' && clip.questions.length === 2 &&
    first.choices.length === second.choices.length && first.choices.every((choice, index) => choice === second.choices[index]);
  if (first && (clip.choiceOrder === 'shared' || sameOptions)) {
    const order = shuffle(first.choices.map((_, i) => i), rng);
    return clip.questions.map((q) => ({ ...q, ...orderChoices(q.choices, q.answerIndex, order) }));
  }
  return clip.questions.map((q) => ({ ...q, ...shuffleChoices(q.choices, q.answerIndex, rng) }));
}

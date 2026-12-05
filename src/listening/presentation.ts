import type { ListeningItem } from '../data';
import { presentListeningQuestions } from '../quiz/choiceOrder';

/** Use the same clip and option order for playback, answering, and review. */
export function presentListeningClip(clip: ListeningItem, rng?: () => number): ListeningItem {
  return { ...clip, questions: presentListeningQuestions(clip, rng) };
}

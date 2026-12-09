import { DAIMON_LABEL, type Daimon } from '../data/examBlueprint';

export type ExamMixFormat = Exclude<Daimon, 'passage_grammar'>;
export type WeaknessFormat = 'naiyou_tan' | 'sokuji';

export const PRACTICE_FORMAT_LABELS = {
  kMeaning: 'cards.kanji_mean',
  vMeaning: 'worddrill.title_vMeaning',
  gMeaning: 'cards.gmeaning',
  kReading: 'cards.kanji_read',
  vReading: 'worddrill.title_vReading',
  gBuild: 'worddrill.title_gBuild',
  kListening: 'listening2.kanji_title',
  vListening: 'listening2.vocab_title',
  kForm: 'cards.kanji_form',
  vWriting: 'worddrill.title_vWriting',
  vProduce: 'worddrill.title_vProduce',
} as const;

export type PracticeFormat = keyof typeof PRACTICE_FORMAT_LABELS;
export type MixFormat = ExamMixFormat | PracticeFormat | WeaknessFormat;
export const MIX_QUESTION_COUNT = 7;

export function mixFormatLabel(format: MixFormat): string {
  if (format === 'naiyou_tan') return 'study.sub_naiyou_tan';
  if (format === 'sokuji') return 'study.lsub_sokuji';
  if (format in PRACTICE_FORMAT_LABELS) return PRACTICE_FORMAT_LABELS[format as PracticeFormat];
  return DAIMON_LABEL[format as ExamMixFormat];
}

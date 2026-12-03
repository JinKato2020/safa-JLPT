type Question = { q?: string; choices: string[] };
type Clip = { script: string; questions: Question[]; audioChoices?: boolean; subtype?: string };

export function listeningUtterances(clip: Clip): { speaker: string; text: string }[] {
  const lines = clip.script.split('\n').filter(Boolean).map((line) => {
    const separator = line.indexOf('：');
    return separator < 0 ? { speaker: '案内', text: line }
      : { speaker: line.slice(0, separator), text: line.slice(separator + 1) };
  });
  for (const q of clip.questions) {
    if (q.q) lines.push({ speaker: '案内', text: q.q });
    if (clip.audioChoices) {
      const speaker = clip.subtype === 'sokuji' ? (lines[0]?.speaker === '女' ? '男' : '女') : '案内';
      lines.push(...q.choices.map((choice, index) => ({ speaker, text: `${index + 1}。 ${choice}` })));
    }
  }
  return lines;
}

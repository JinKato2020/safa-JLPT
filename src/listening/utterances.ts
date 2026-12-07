import upperSpokenRuby from './upperSpokenRuby.json';
import { isUpperListeningId } from './ids';

type Question = { q?: string; choices: string[] };
type Clip = { id?: string; script: string; questions: Question[]; audioChoices?: boolean; subtype?: string };

const formattedSpeaker = /^([男女])（(?:おんな|おとこ)）([12])：/gm;
const forcedReadings = new Set(upperSpokenRuby);

export function spokenListeningText(text: string) {
  return text.replace(/([一-鿿々〆〇ヶ]+)[（(]([ぁ-ゖゝゞァ-ヶー・]+)[）)]/g,
    (_, word: string, reading: string) => forcedReadings.has(word) ? reading : word);
}

export function formatListeningScript(script: string) {
  return script.split('　').map((part) => part.trim()).filter(Boolean).join('\n');
}

export function listeningUtterances(clip: Clip): { speaker: string; text: string }[] {
  const upper = isUpperListeningId(clip.id ?? '');
  const speak = upper ? spokenListeningText : (value: string) => value;
  const script = upper ? clip.script.replace(formattedSpeaker, '$1$2：') : clip.script;
  const rows = script.split('\n');
  const lines = rows.filter(Boolean).map((line) => {
      if (upper && !/^(?:[男女][12]|放送)：/.test(line)) return { speaker: '案内', text: speak(line) };
      const separator = line.indexOf('：');
      return separator < 0 ? { speaker: '案内', text: speak(line) }
        : { speaker: line.slice(0, separator), text: speak(line.slice(separator + 1)) };
    });
  for (const [index, q] of clip.questions.entries()) {
    if (q.q && !(upper && clip.subtype === 'sokuji')) {
      const label = upper && clip.subtype === 'tougou_choukai' && clip.questions.length === 2 ? `質問${index + 1}。` : '';
      lines.push({ speaker: '案内', text: label + speak(q.q) });
    }
    if (clip.audioChoices) {
      const speaker = clip.subtype === 'sokuji' ? (lines[0]?.speaker.startsWith('女') ? '男' : '女') : '案内';
      lines.push(...q.choices.map((choice, index) => ({ speaker, text: `${index + 1}。 ${speak(choice)}` })));
    }
  }
  return lines;
}

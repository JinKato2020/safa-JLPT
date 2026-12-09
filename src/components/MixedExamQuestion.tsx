import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Audio } from 'expo-av';
import * as Speech from 'expo-speech';
import { rubyNeeded, type ListeningItem } from '../data';
import { listeningSource } from '../data/listeningAudio';
import type { Level } from '../engine/engine';
import { useT } from '../i18n';
import type { ExamProblem } from '../ladder/examMix';
import { formatListeningScript, listeningUtterances } from '../listening/utterances';
import { useAppState } from '../store/store';
import RubyText from './RubyText';
import StudyAudioButton from './StudyAudioButton';
import StudyChoiceList from './StudyChoiceList';
import { useStudyColors } from './StudyPresentation';
import StudyPrompt, { StudyInstruction } from './StudyPrompt';

export default function MixedExamQuestion({ problem, level, selected, onSelect, showExplanation }: {
  problem: ExamProblem; level: Level;
  selected: number | null; onSelect: (index: number) => void; showExplanation: boolean;
}) {
  const c = useStudyColors();
  const { question: q, clip } = problem;
  const revealed = selected !== null;
  const rubyGate = (run: string) => rubyNeeded(run, level);
  const sentence = [styles.sentence, { color: c.ink }];
  return <>
    {q.question && (!clip?.audioChoices || revealed) && <StudyInstruction>{q.question}</StudyInstruction>}
    {clip ? <ClipAudio clip={clip} /> : <StudyPrompt>
      {q.furi ? (
        <RubyText text={q.furi} target={q.furiTarget} style={sentence} hitStyle={styles.underline}
          rubyGate={rubyGate} noRubyOnHit={q.noTargetRuby} />
      ) : (
        <>
          {q.prompt && <RubyText text={q.prompt} style={sentence} rubyGate={rubyGate} />}
          {q.example && <Text style={sentence}>{q.example.map((part, i) => (
            <Text key={i} style={part.hit ? styles.underline : undefined}>{part.text}</Text>
          ))}</Text>}
        </>
      )}
    </StudyPrompt>}
    <StudyChoiceList choices={q.choices} numbersOnly={!!clip?.audioChoices && (!revealed || !showExplanation)}
      selectedIndex={selected} answerIndex={q.answerIndex}
      revealed={revealed} onSelect={onSelect}
      renderChoice={(choice, _index, textStyle) => <RubyText text={choice} style={textStyle} rubyGate={rubyGate} />} />
    {revealed && showExplanation && (q.orderSentence || q.explain) ? (
      <StudyPrompt><RubyText text={q.orderSentence ?? q.explain!} style={sentence} rubyGate={rubyGate} /></StudyPrompt>
    ) : null}
    {clip && revealed && showExplanation && <StudyPrompt>
      <RubyText text={formatListeningScript(clip.script)} style={sentence} rubyGate={rubyGate} />
    </StudyPrompt>}
  </>;
}

function ClipAudio({ clip }: { clip: ListeningItem }) {
  const t = useT();
  const colors = useStudyColors();
  const { settings } = useAppState();
  const sound = useRef<Audio.Sound | null>(null);
  const generation = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  const stop = async () => {
    const current = sound.current;
    sound.current = null;
    await Promise.allSettled([Speech.stop(), current?.unloadAsync()]);
  };
  useEffect(() => () => {
    generation.current++;
    void stop();
  }, []);

  const play = async () => {
    const token = ++generation.current;
    const active = () => token === generation.current;
    await stop();
    if (!active()) return;
    setFailed(false);
    setPlaying(true);
    const rate = settings.listeningRate ?? 1;
    if (clip.audio) {
      try {
        await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
        const source = await listeningSource(clip.id, { stream: settings.listeningAudioMode === 'stream' });
        if (!active()) return;
        if (source) {
          const result = await Audio.Sound.createAsync(source, { shouldPlay: false, rate, shouldCorrectPitch: true });
          if (!active()) { await result.sound.unloadAsync(); return; }
          sound.current = result.sound;
          result.sound.setOnPlaybackStatusUpdate(status => {
            if (active() && status.isLoaded && status.didJustFinish) setPlaying(false);
          });
          await result.sound.playAsync();
          return;
        }
      } catch {
        if (!active()) return;
        await stop();
      }
    }
    if (!active()) return;
    const script = clip.audio ? formatListeningScript(clip.script) : clip.script;
    const lines = listeningUtterances({ ...clip, script });
    const fail = () => { if (active()) { setPlaying(false); setFailed(true); } };
    const speak = (i: number) => {
      if (!active()) return;
      if (!lines[i]) { setPlaying(false); return; }
      try {
        Speech.speak(lines[i].text, { language: 'ja-JP', rate, onDone: () => speak(i + 1), onError: fail, onStopped: fail });
      } catch { fail(); }
    };
    if (lines.length) speak(0);
    else fail();
  };

  return <>
    <StudyAudioButton label={t(playing ? 'listening.playing' : 'listening.play')} playing={playing} onPress={() => void play()} />
    {failed && <Text accessibilityLiveRegion="polite" style={{ color: colors.mute }}>{t('trial.audio_error')}</Text>}
  </>;
}

const styles = StyleSheet.create({
  sentence: { fontSize: 17, lineHeight: 27 },
  underline: { textDecorationLine: 'underline', fontWeight: '800' },
});

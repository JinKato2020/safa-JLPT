import { useCallback, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Audio } from 'expo-av';
import * as Speech from 'expo-speech';
import { playKanjiRep, playVocab, stopVocab } from './vocabAudio';

function stopAudio() {
  return Promise.allSettled([Speech.stop(), stopVocab()]);
}

export function useStudyAudio() {
  const generation = useRef(0);
  const stop = useCallback(() => {
    generation.current++;
    return stopAudio();
  }, []);

  useFocusEffect(useCallback(() => {
    void Audio.setAudioModeAsync({ playsInSilentModeIOS: true }).catch(() => {});
    return () => { void stop(); };
  }, [stop]));

  const play = useCallback(async (reading: string, vocabId?: string | null, char?: string) => {
    const request = ++generation.current;
    await stopAudio();
    if (!reading || generation.current !== request) return;
    const played = vocabId ? await playVocab(vocabId) : char ? await playKanjiRep(char) : false;
    if (!played && generation.current === request) {
      try { Speech.speak(reading, { language: 'ja-JP' }); } catch { /* 端末に読み上げ機能がない場合 */ }
    }
  }, []);

  return { play, stop };
}

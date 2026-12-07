"""音声合成なしで、無音処理と発話だけの再生成経路を検査する。"""

from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import audio_plan as plan
import gen_upper_audio as generator
from audio_quality import AudioQualityReview, number_in_japanese, reading_issues, waveform_issues
from audio_timing import RATE_HZ, join_with_gaps, quiet_edges, shorten_pauses, trim_edges


def tone(seconds, amplitude):
    return struct.pack("<h", amplitude) * round(seconds * RATE_HZ)


class AudioTimingTest(unittest.TestCase):
    def test_trim_retains_weak_speech_close_to_edges(self):
        weak = tone(.03, 85)
        strong = tone(.3, 2000)
        pcm = tone(.4, 0) + weak + strong + weak + tone(.5, 0)
        cleaned = trim_edges(pcm)
        self.assertEqual(cleaned, tone(.02, 0) + weak + strong + weak + tone(.02, 0))
        self.assertEqual(quiet_edges(cleaned), (1200, 1200))

    def test_shortens_only_long_internal_silence(self):
        phrase = tone(.1, 2000)
        base = phrase + tone(.9, 0) + phrase + tone(1.2, 0) + phrase
        self.assertEqual(shorten_pauses(base), phrase + tone(.9, 0) + phrase + tone(.8, 0) + phrase)

    def test_join_includes_padding_in_requested_gap(self):
        previous = tone(.2, 2000) + tone(.05, 0)
        number = tone(.22, 0) + tone(.2, 1500) + tone(.13, 0)
        result = join_with_gaps([previous, number], [0, 1.7])
        self.assertEqual(result, tone(.2, 2000) + tone(1.7, 0) + tone(.2, 1500) + tone(.13, 0))

    def test_only_monologue_body_pauses_are_shortened(self):
        parts = [tone(.1, 1600) + tone(1.1, 0) + tone(.1, 1800)] * 3
        segments = [plan.Segment('intro', '案内', 'Aoede'), plan.Segment('turn', '本編', 'Leda'),
                    plan.Segment('question', '設問', 'Aoede')]
        prepared = generator.prepared_clips({'subtype': 'gaiyou'}, segments, parts)
        self.assertEqual([len(clip) // 2 for clip in prepared], [31200, 24000, 31200])
        dialogue = [segments[0], segments[1], plan.Segment('turn', '別の話者', 'Orus')]
        self.assertEqual([len(clip) // 2 for clip in generator.prepared_clips({'subtype': 'point'}, dialogue, parts)],
                         [31200, 31200, 31200])

    def test_task_calibration_uses_trimmed_turns_and_keeps_outer_gaps(self):
        segments = [plan.Segment('intro', '案内', 'Aoede'), plan.Segment('turn', '話１', 'Orus', 1.4),
                    plan.Segment('turn', '話２', 'Leda', .45), plan.Segment('question', '設問', 'Aoede', 1.6)]
        data = tone(.4, 0) + tone(.2, 2000) + tone(.4, 0)
        calibration = Mock()
        calibration.mora.return_value = 8

        def calibrated(parts, gap, count, rates, join, *, gap_bounds):
            self.assertEqual([quiet_edges(clip) for clip in parts], [(1200, 1200), (1200, 1200)])
            self.assertEqual((gap, count, rates, gap_bounds), (.45, 16, plan.TASK_RATE['N1'], (.4, .5)))
            return join(parts, .5), .5, 1.0

        calibration.calibrate.side_effect = calibrated
        result = generator.assemble_pcm({'subtype': 'kadai', 'level': 'N1'}, segments, [data] * 4, calibration)
        self.assertEqual(len(result) // 2, round((.05 + 4 * .2 + 1.4 + .5 + 1.6 + .05) * RATE_HZ))
        calibration.calibrate.assert_called_once()

    def test_retake_requires_matching_clips_and_calls_only_requested_turn(self):
        item = {'id': 'N2-C-P-0022'}
        segments = [plan.Segment('intro', '案内', 'Aoede'), plan.Segment('turn', '本文', 'Orus')]
        with TemporaryDirectory() as temp, patch.object(generator, 'request_pcm') as request:
            root = Path(temp)
            with self.assertRaises(ValueError):
                generator.raw_clips(item, segments, 'mock', {}, root, 2)
            request.assert_not_called()
            first = generator.clip_cache_path(root, item['id'], 1, segments[0])
            cached = tone(.25, 500)
            generator.store_pcm(first, cached)
            request.return_value = tone(.4, 1900)
            parts, replacement = generator.raw_clips(item, segments, 'mock', {}, root, 2)
            self.assertEqual(parts, [cached, request.return_value])
            request.assert_called_once_with(segments[1], 'mock')
            self.assertFalse(replacement[0].exists())

    def test_retake_does_not_retry_a_failed_call(self):
        item = {'id': 'N2-C-P-0022'}
        turn = plan.Segment('turn', '本文', 'Orus')
        with TemporaryDirectory() as temp, patch.object(generator, 'request_pcm', side_effect=OSError) as request:
            with self.assertRaises(OSError):
                generator.raw_clips(item, [turn], 'mock', {}, Path(temp), 1)
            request.assert_called_once()


class ReadingsTest(unittest.TestCase):
    def test_audio_only_fixed_readings_work_with_or_without_ruby(self):
        self.assertEqual(plan.spoken('小道具と止（と）め方（かた）、入（い）れ替（か）えたら'),
                         'こどうぐととめかた、いれかえたら')
        self.assertEqual(plan.spoken('器具を取り替える。'), '器具を取り替える。')

    def test_clear_read_profile_keeps_trial_cache_separate(self):
        segment = plan.Segment('turn', '本文だけです。', 'Orus')
        prompt = generator.speech_prompt(segment, clear_read=True)
        self.assertTrue(prompt.endswith('【本文】\n本文だけです。'))
        self.assertNotEqual(generator.clip_cache_path(Path('.'), 'N2-C-S-0028', 1, segment),
                            generator.clip_cache_path(Path('.'), 'N2-C-S-0028', 1, segment, clear_read=True))

    def test_pilot_wav_preserves_pcm_format(self):
        import wave

        signal = tone(.3, 1000)
        with TemporaryDirectory() as temp:
            out = Path(temp) / 'trial.wav'
            generator.render_wav(signal, out)
            with wave.open(str(out), 'rb') as audio:
                self.assertEqual((audio.getnchannels(), audio.getsampwidth(), audio.getframerate()), (1, 2, RATE_HZ))
                self.assertEqual(audio.readframes(audio.getnframes()), signal)


class AudioQualityTest(unittest.TestCase):
    def test_inflected_endings_and_reviewed_words_are_checked(self):
        self.assertEqual(number_in_japanese('101'), '百一')
        self.assertIn('語尾との差', reading_issues('みておきます', 'みておてます', {}))
        issues = reading_issues('でんちをいれかえたらひょうじがもどりました',
                                'でんちをいれかれたらひょうじがもどりました', {'入れ替えたら': 'いれかえたら'})
        self.assertEqual(issues, {'要確認語': ['入れ替えたら']})

    def test_checks_remaining_internal_pause_but_not_leading_pad(self):
        word = tone(.2, 2000)
        clip = tone(1.2, 0) + word + tone(1.1, 0) + word + tone(.03, 0)
        flags = waveform_issues(clip, clip)
        self.assertEqual(flags, [{'種類': '発話内の長い間', '開始秒': 1.4, '秒数': 1.1}])
        self.assertEqual(waveform_issues(clip, shorten_pauses(clip)), [])

    def test_timing_check_survives_missing_local_model(self):
        seg = plan.Segment('turn', '文面', 'Leda')
        pcm = tone(.3, 1500) + tone(1.1, 0) + tone(.3, 1600)
        with patch('audio_quality.local_recognizer', return_value=(None, None)):
            result = AudioQualityReview().inspect([seg], [pcm], [pcm])
        self.assertIn('未実施', result['文字起こし'])
        self.assertTrue(result['発話'][0]['波形'])

    def test_repeats_recognition_only_when_first_pass_differs(self):
        segments = [plan.Segment('turn', s, 'Orus') for s in ('いれかえたら', 'みておきます')]
        pcm = tone(.3, 1000) + tone(.1, 0)
        recognize = Mock(side_effect=['いれかえたら', 'みておてます', 'みておきます'])
        with patch('audio_quality.local_recognizer', return_value=(recognize, lambda s:s)):
            result = AudioQualityReview().inspect(segments, [pcm, pcm], [pcm, pcm])
        self.assertEqual([c.args[1] for c in recognize.call_args_list], [2, 2, 5])
        self.assertEqual(result['発話'][1]['2回共通の確認候補'], {})
        self.assertIn('語尾との差', result['発話'][1]['1回のみの候補'])


if __name__ == '__main__':
    unittest.main()

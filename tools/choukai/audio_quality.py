"""生成時に、整音後の間と、ローカル文字起こしで要確認の発話を記録する。"""

from difflib import SequenceMatcher
import re
import unicodedata

from audio_plan import FORCE_KANA, spoken
from audio_timing import PAUSE_LIMIT, RATE_HZ, internal_quiet_ranges, quiet_edges, samples_from

MODEL = 'small'
WATCHED = (*FORCE_KANA.values(), '見ておきます')
DIGITS = '〇一二三四五六七八九'
KANA = str.maketrans({code: code - 0x60 for code in range(ord('ァ'), ord('ヶ') + 1)})


def number_in_japanese(value):
    if int(value) == 0 or value.startswith('0'):
        return ''.join(DIGITS[int(char)] for char in value)
    return ''.join((DIGITS[int(char)] if char != '1' or unit == '' else '') + unit
                   for char, unit in zip(value, ('千', '百', '十', '')[-len(value):], strict=True) if char != '0')


def kana(text, tagger):
    text = re.sub(r'(?<!\d)\d{1,4}(?!\d)', lambda m: number_in_japanese(m[0]),
                  unicodedata.normalize('NFKC', spoken(text)))
    letters = ''.join(getattr(word.feature, 'kana', None) or word.surface for word in tagger(text)).translate(KANA)
    return re.sub(r'[^ぁ-ゖー]+', '', letters)


def reading_issues(expected, heard, watched):
    """表記の違いを除き、聞き直す理由と該当する読みを返す。"""
    if not heard:
        return {'文字起こし空欄': True}
    if not expected:
        return {}
    alignment = SequenceMatcher(None, expected, heard, autojunk=False)
    issues = {}
    if alignment.ratio() < .86:
        issues['台本との差'] = round(alignment.ratio(), 3)
    if missing := [label for label, reading in watched.items() if reading in expected and reading not in heard]:
        issues['要確認語'] = missing
    # 語尾が欠けても、長い台詞全体の一致率への影響は小さい。
    tail = min(8, len(expected))
    edits = alignment.get_opcodes()
    if tail >= 4 and any(op != 'equal' and (end > len(expected) - tail or start == len(expected))
                         for op, start, end, _, _ in edits):
        issues['語尾との差'] = {'台本': expected[-tail:], '認識': heard[-tail:]}
    return issues


def waveform_issues(raw, prepared):
    issues = []
    for start, end in internal_quiet_ranges(prepared):
        if (end - start) / RATE_HZ > PAUSE_LIMIT:
            issues.append({'種類': '発話内の長い間', '開始秒': round(start / RATE_HZ, 2),
                           '秒数': round((end - start) / RATE_HZ, 2)})
    # 無音処理前の素材が有声音の途中で終わった可能性を調べる。
    _, trailing = quiet_edges(raw)
    if trailing < .01 * RATE_HZ:
        tail = samples_from(raw)[-round(.02 * RATE_HZ):]
        if sum(sample * sample for sample in tail) / len(tail) > (32768 * .03) ** 2:
            issues.append({'種類': '素材の末端まで音が大きい'})
    return issues


def local_recognizer():
    """手元のモデルと辞書を利用する。セットアップの有無で波形点検は変えない。"""
    try:
        from faster_whisper import WhisperModel
        from fugashi import Tagger
        import numpy as np

        tag = Tagger()
        if not kana('確認', tag):
            return None, None
        model = WhisperModel(MODEL, device='cpu', compute_type='int8', cpu_threads=4, local_files_only=True)
    except (ImportError, OSError, RuntimeError, ValueError):
        return None, None

    def recognize(pcm, beam):
        samples = np.frombuffer(pcm, dtype='<i2').astype(np.float32) / 32768
        # 24 kHzの検査元を、文字起こし入力用の16 kHzに変換する。
        signal = np.interp(np.arange(0, len(samples), 1.5), np.arange(len(samples)), samples).astype(np.float32)
        result, _ = model.transcribe(signal, language='ja', beam_size=beam, condition_on_previous_text=False)
        return ''.join(part.text for part in result).strip()

    return recognize, lambda text: kana(text, tag)


class AudioQualityReview:
    def __init__(self):
        self.engine = None

    def inspect(self, segments, raw_parts, prepared_parts):
        if self.engine is None:
            self.engine = local_recognizer()
        recognize, to_kana = self.engine
        watched = {word: to_kana(word) for word in WATCHED} if to_kana else {}
        results = []
        for pos, (segment, raw, prepared) in enumerate(zip(segments, raw_parts, prepared_parts, strict=True), 1):
            if segment.kind == 'number':
                continue
            info = {'発話位置': pos, '種別': segment.kind, '本文': segment.text,
                    '波形': waveform_issues(raw, prepared)}
            if segment.kind == 'choice':
                info['選択肢番号'] = segment.number
            if recognize:
                try:
                    expected = to_kana(segment.text)
                    first = recognize(prepared, 2)
                    info['認識'] = first
                    if suspected := reading_issues(expected, to_kana(first), watched):
                        second = recognize(prepared, 5)
                        confirmed = reading_issues(expected, to_kana(second), watched)
                        info['再認識'] = second
                        repeated = {key: confirmed[key] for key in suspected if key in confirmed}
                        if '要確認語' in repeated:
                            common = [word for word in repeated.pop('要確認語') if word in suspected['要確認語']]
                            if common:
                                repeated['要確認語'] = common
                        info['2回共通の確認候補'] = repeated
                        info['1回のみの候補'] = sorted(suspected.keys() ^ confirmed.keys())
                except (RuntimeError, ValueError, OSError):
                    info['文字起こし'] = 'この発話は検査できませんでした'
            results.append(info)
        return {'文字起こし': f'ローカル Whisper {MODEL}' if recognize else '未実施（ローカルモデルまたは辞書なし）',
                '発話': results}

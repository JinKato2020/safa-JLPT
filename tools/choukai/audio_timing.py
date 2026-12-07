"""上位級の24 kHz・16 bit・モノラルPCMの無音と連結間隔を扱う。"""

from array import array
import sys

RATE_HZ = 24_000
QUIET_PEAK = int(32768 * 10 ** (-45 / 20))
EDGE_PAD = .05
PAUSE_LIMIT = .9
SHORTENED_PAUSE = .8


def samples_from(pcm):
    if not pcm or len(pcm) % 2:
        raise ValueError("16 bit PCMの長さが不正です")
    samples = array("h")
    samples.frombytes(pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    return samples


def quiet_edges(pcm):
    samples = samples_from(pcm)
    start = next((i for i, value in enumerate(samples) if abs(value) > QUIET_PEAK), None)
    if start is None:
        raise ValueError("発話を検出できないPCMです")
    end = next(i for i, value in enumerate(reversed(samples)) if abs(value) > QUIET_PEAK)
    return start, end


def trim_edges(pcm):
    start, end = quiet_edges(pcm)
    pad = round(EDGE_PAD * RATE_HZ)
    return pcm[2 * max(0, start - pad):len(pcm) - 2 * max(0, end - pad)]


def internal_quiet_ranges(pcm):
    """10 ms単位でPCMを調べ、両側に音がある無音区間を返す。"""
    samples = samples_from(pcm)
    frame = RATE_HZ // 100
    quiet_since = None
    for start in range(0, len(samples), frame):
        quiet = all(abs(sample) <= QUIET_PEAK for sample in samples[start:start + frame])
        if quiet:
            if quiet_since is None:
                quiet_since = start
            continue
        if quiet_since:
            yield quiet_since, start
        quiet_since = None


def shorten_pauses(pcm):
    """独話の内部の長い無音は、語の前後を残して中央だけを詰める。"""
    minimum = round(PAUSE_LIMIT * RATE_HZ)
    remaining = round(SHORTENED_PAUSE * RATE_HZ)
    previous = 0
    chunks = []
    for start, end in internal_quiet_ranges(pcm):
        if end - start > minimum:
            cut = start + remaining // 2
            chunks.append(pcm[2 * previous:2 * cut])
            previous = cut + (end - start - remaining)
    chunks.append(pcm[2 * previous:])
    return b"".join(chunks)


def join_with_gaps(clips, gaps):
    """指定間隔には各クリップ内に残した無音を含める。番号素材自体も保持する。"""
    output = []
    previous_tail = 0
    for clip, gap in zip(clips, gaps, strict=True):
        head, tail = quiet_edges(clip)
        if output:
            frames = max(0, round(gap * RATE_HZ) - previous_tail - head)
            output.append(b"\0\0" * frames)
        output.append(clip)
        previous_tail = tail
    return b"".join(output)

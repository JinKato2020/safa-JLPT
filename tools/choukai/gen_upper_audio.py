"""承認済みのN1・N2聴解音声を正本の放送計画から生成する。"""
import argparse
from array import array
import base64
from hashlib import sha256
import json
from math import sqrt
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.request import Request, urlopen
import wave

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "choukai"))
import audio_plan as broadcast
from audio_quality import AudioQualityReview
from audio_timing import RATE_HZ, join_with_gaps, samples_from, shorten_pauses, trim_edges

MODEL = "gemini-2.5-flash-preview-tts"
AUDIO = ROOT / "問題" / "聴解"
FOLDERS = dict(zip(broadcast.UPPER_TYPES,
                   ("1_課題理解", "2_ポイント理解", "3_概要理解", "4_即時応答", "5_統合理解"), strict=True))
STYLE = {
    "intro": "日本語能力試験の案内。明瞭で自然に。",
    "turn": "日本語の自然な話速で、会話の文脈に合う抑揚で。",
    "broadcast": "館内放送・番組などの放送口調で、会話の声と明瞭に区別して。",
    "question": "日本語能力試験の設問。明瞭で自然に。",
    "choice": "試験の選択肢を公平に読む。正誤を示す強調を付けない。",
}


def speech_prompt(segment, *, clear_read=False):
    if clear_read:
        return ("下の本文だけを、日本語の共通語で、書いてある順に一度だけ読んでください。"
                "自然な話速で、意味のまとまりごとに読み、単語の途中で息継ぎをしないでください。"
                "文末の助詞や『です・ます』も最後の音まで明瞭に発音してください。"
                "本文にない言葉を足したり、言い換えたりしないでください。"
                f"\n\n【本文】\n{segment.text}")
    return (f"次の本文だけを一度読み上げる。説明や復唱はしない。{STYLE[segment.kind]}"
            "共通語のアクセントで語尾まで明瞭に。ひらがなで指定された語は、その読みを変えずに文の中で自然に発音する。"
            f"\n\n本文：\n{segment.text}")


def request_pcm(segment, key, *, clear_read=False):
    payload = {
        "contents": [{"parts": [{"text": speech_prompt(segment, clear_read=clear_read)}]}],
        "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {
            "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": segment.voice}}}},
    }
    request = Request(f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent",
                      data=json.dumps(payload).encode(),
                      headers={"Content-Type": "application/json", "x-goog-api-key": key})
    with urlopen(request, timeout=240) as response:
        body = json.load(response)
    data = next(part["inlineData"] for part in body["candidates"][0]["content"]["parts"] if "inlineData" in part)
    pcm = base64.b64decode(data["data"], validate=True)
    if len(pcm) < 2 * RATE_HZ * .20 or len(pcm) % 2 or (
            "rate=" in data.get("mimeType", "") and "rate=24000" not in data["mimeType"]):
        raise ValueError(f"PCMの長さまたは形式が不正です（{segment.kind}）")
    return pcm


def number_pcm(segment):
    path = AUDIO / "_numbers" / segment.voice / f"{segment.number}.wav"
    with wave.open(str(path), "rb") as source:
        if (source.getframerate(), source.getnchannels(), source.getsampwidth()) != (RATE_HZ, 1, 2):
            raise ValueError(f"番号音声の形式が不正です {path}")
        return source.readframes(source.getnframes())


def normalized(pcm):
    samples = samples_from(pcm)
    peak = max(map(abs, samples))
    if not peak:
        raise ValueError("無音のクリップです")
    rms = sqrt(sum(sample * sample for sample in samples) / len(samples))
    scale = min(32768 * .1 / rms, 32768 * 10 ** (-1 / 20) / peak)
    result = array("h", (int(sample * scale) for sample in samples))
    if sys.byteorder != "little":
        result.byteswap()
    return result.tobytes()


def clip_cache_path(root, identifier, index, segment, *, clear_read=False):
    digest = sha256(json.dumps([MODEL, RATE_HZ, segment.voice, speech_prompt(segment, clear_read=clear_read)],
                               ensure_ascii=False).encode("utf-8")).hexdigest()
    return root / "_clips" / identifier / f"{index:02d}-{digest}.pcm"


def store_pcm(path, pcm):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        draft = Path(handle.name)
        handle.write(pcm)
    try:
        draft.replace(path)
    finally:
        draft.unlink(missing_ok=True)


def raw_clips(item, segments, key, numbers, cache_root, retake, *, force=False, clear_read=False):
    paths = {i: clip_cache_path(cache_root, item["id"], i, s, clear_read=clear_read)
             for i, s in enumerate(segments, 1) if s.kind != "number"}
    if retake is not None and (retake not in paths or any(not path.is_file() for i, path in paths.items() if i != retake)):
        raise ValueError("発話だけを差し替えるには、指定位置が発話で、ほかの全発話に同じ台本のPCMが必要です")
    # 差し替え時は、先に残りのPCMを読んでから対象の1コールだけを実行する。
    cached = {i: path.read_bytes() for i, path in paths.items()
              if not force and i != retake and path.is_file()}
    if retake is not None:
        for pcm in cached.values():
            trim_edges(pcm)
    parts = []
    replacement = None
    for i, segment in enumerate(segments, 1):
        if segment.kind == "number":
            pcm = numbers[segment.voice, segment.number]
        elif i in cached:
            pcm = cached[i]
        else:
            pcm = request_pcm(segment, key, **({"clear_read": True} if clear_read else {}))
            trim_edges(pcm)
            if i == retake:
                replacement = (paths[i], pcm)
            else:
                store_pcm(paths[i], pcm)
        parts.append(pcm)
    return parts, replacement


def prepared_clips(item, segments, raw_parts):
    body = [i for i, segment in enumerate(segments) if segment.kind in ("turn", "broadcast")]
    mono = body[0] if len(body) == 1 and item["subtype"] != "sokuji" else None
    parts = []
    for i, (segment, pcm) in enumerate(zip(segments, raw_parts, strict=True)):
        if segment.kind != "number":
            pcm = trim_edges(pcm)
            if i == mono:
                pcm = shorten_pauses(pcm)
        parts.append(normalized(pcm))
    return parts


def assemble_pcm(item, segments, raw_parts, calibration=None):
    return assemble_prepared(item, segments, prepared_clips(item, segments, raw_parts), calibration)


def assemble_prepared(item, segments, parts, calibration):
    gaps = [segment.gap_before for segment in segments]
    if calibration and item["subtype"] == "kadai":
        body = [i for i, segment in enumerate(segments) if segment.kind in ("turn", "broadcast")]
        if len(body) < 2:
            raise ValueError("課題理解の速度調整には本編が2発話以上必要です")
        start, end = body[0], body[-1]+1
        count = sum(calibration.mora(segment.text) for segment in segments[start:end])
        pcm, _, _ = calibration.calibrate(
            parts[start:end], broadcast.TURN_GAP, count, broadcast.TASK_RATE[item["level"]],
            lambda clips, gap: join_with_gaps(clips, [0] + [gap] * (len(clips) - 1)),
            gap_bounds=broadcast.TASK_TURN_GAP_BOUNDS,
        )
        parts = parts[:start] + [pcm] + parts[end:]
        gaps = gaps[:start + 1] + gaps[end:]
    return join_with_gaps(parts, gaps)


def render(data, out):
    subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "s16le", "-ar", str(RATE_HZ),
                    "-ac", "1", "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "128k", str(out)],
                   input=data, check=True)


def render_wav(data, out):
    with wave.open(str(out), "wb") as audio:
        audio.setparams((1, 2, RATE_HZ, 0, "NONE", "not compressed"))
        audio.writeframes(data)


def render_identity(item, segments, path, clear_read):
    identity = broadcast.audio_identity(item, path)
    if clear_read:
        prompts = [speech_prompt(s, clear_read=True) for s in segments if s.kind != "number"]
        data = json.dumps([MODEL, prompts], ensure_ascii=False).encode("utf-8")
        identity["試聴指示SHA256"] = sha256(data).hexdigest()
    if path.suffix == ".wav":
        identity["試聴形式"] = "WAV（課題理解の話速補正なし）"
    return identity


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--approve-audio", action="store_true", required=True)
    ids = parser.add_mutually_exclusive_group(required=True)
    ids.add_argument("--ids")
    ids.add_argument("--ids-file", type=Path)
    parser.add_argument("--pilot", type=Path, help="指定時は試聴先だけに出力する")
    parser.add_argument("--pilot-wav", action="store_true", help="試聴先にWAVを出す。FFmpegによる話速補正はしない")
    parser.add_argument("--clear-read", action="store_true", help="試聴用の明瞭な読み上げ指示を使う")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--retake-segment", type=int, help="試聴素材1本の指定位置だけを再合成する（番号音声を含む1始まり）")
    args = parser.parse_args(argv)
    values = args.ids.split(",") if args.ids else args.ids_file.read_text(encoding="utf-8-sig").splitlines()
    requested = list(dict.fromkeys(broadcast.canonical_id(value.strip()) for value in values if value.strip()))
    if not requested or any(not broadcast.UPPER_ID.fullmatch(value) for value in requested):
        parser.error("対象はN1・N2の素材IDです。下位級は従来のコマンドで実行してください")
    if (args.pilot_wav or args.clear_read) and not args.pilot:
        parser.error("--pilot-wav と --clear-read は --pilot を指定した試聴先専用です")
    if args.retake_segment is not None and (not args.pilot or len(requested) != 1 or args.force):
        parser.error("--retake-segment には単一素材と --pilot が必要です。--force は併用できません")
    items = [broadcast.read_item(value) for value in requested]
    plans = [broadcast.plan(item) for item in items]
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        parser.error("GEMINI_API_KEY が必要です")
    if not args.pilot_wav:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            parser.error("ffmpeg が必要です")
        try:
            subprocess.run([ffmpeg, "-version"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=True, timeout=15)
        except (OSError, subprocess.SubprocessError) as error:
            parser.error(f"ffmpegを実行できません。音声合成の呼び出しは行いません（{error}）")
    number_segments = {(segment.voice, segment.number): segment for segments in plans
                       for segment in segments if segment.kind == "number"}
    numbers = {identity: number_pcm(segment) for identity, segment in number_segments.items()}
    calibration = None
    if not args.pilot_wav and any(item["subtype"] == "kadai" for item in items):
        sys.path.insert(0, str(ROOT / "問題" / "N2N1作問"))
        import Gemini試聴 as calibration
    review = AudioQualityReview()
    for item, segments in zip(items, plans, strict=True):
        filename = item["id"] + (".wav" if args.pilot_wav else ".mp3")
        target_dir = args.pilot or ROOT / "assets" / "audio"
        archive = args.pilot or AUDIO / item["level"] / FOLDERS[item["subtype"]]
        target = target_dir / filename
        sidecar = target.with_suffix(".音声記録.json")
        playable = None if args.pilot_wav else target.with_suffix(".m4a")
        legacy = broadcast.OLD_IDS.get(item["id"]) if not args.pilot else None
        legacy_playable = target_dir / (legacy + ".m4a") if legacy else None
        if (not args.force and args.retake_segment is None and target.exists() and sidecar.exists()
                and (playable is None or playable.exists())
                and (legacy_playable is None or legacy_playable.exists())
                and json.loads(sidecar.read_text(encoding="utf-8")) == render_identity(item, segments, target, args.clear_read)):
            print(f"{item['id']} 同じ放送計画の音声あり")
            continue
        target_dir.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=target_dir) as directory:
            draft = Path(directory) / filename
            raw, replacement = raw_clips(item, segments, key, numbers, archive, args.retake_segment,
                                         force=args.force, clear_read=args.clear_read)
            parts = prepared_clips(item, segments, raw)
            quality = review.inspect(segments, raw, parts)
            pcm = assemble_prepared(item, segments, parts, calibration)
            playable_draft = None
            if args.pilot_wav:
                render_wav(pcm, draft)
            else:
                render(pcm, draft)
                playable_draft = draft.with_suffix(".m4a")
                subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(draft),
                                "-c:a", "aac", "-b:a", "40k", "-ac", "1", "-movflags", "+faststart",
                                str(playable_draft)], check=True)
            identity = render_identity(item, segments, draft, args.clear_read)
            draft_record = draft.with_suffix(".音声記録.json")
            draft_record.write_text(json.dumps(identity, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            draft_quality = draft.with_suffix(".音声点検.json")
            quality.update({"素材ID": item["id"], **identity})
            draft_quality.write_text(json.dumps(quality, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            if not args.pilot:
                archive.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(draft, archive / filename)
                shutil.copyfile(draft_record, archive / draft_record.name)
            if legacy_playable is not None:
                alias = Path(directory) / legacy_playable.name
                shutil.copyfile(playable_draft, alias)
                alias.replace(legacy_playable)
            draft.replace(target)
            if playable_draft is not None:
                playable_draft.replace(playable)
            draft_record.replace(sidecar)
            if replacement is not None:
                store_pcm(*replacement)
            quality_record = archive / draft_quality.name
            draft_quality.replace(quality_record)
            alerts = [row["発話位置"] for row in quality["発話"]
                      if row["波形"] or row.get("2回共通の確認候補") or row.get("文字起こし")]
            if alerts:
                print(f"{item['id']} 音声を確認する発話 {', '.join(map(str, alerts))} → {quality_record}")
            if review.engine[0] is None:
                print(f"{item['id']} 波形のみ点検（ローカル文字起こし未実施）")
        print(f"{item['id']} {target}")


if __name__ == "__main__":
    main(sys.argv[1:])

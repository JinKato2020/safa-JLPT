"""N1・N2の正本から読み上げ順と話者を確定する。音声合成は行わない。"""

import argparse
from dataclasses import asdict, dataclass
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
SPOKEN_RUBY = frozenset(json.loads((ROOT / "src" / "listening" / "upperSpokenRuby.json").read_text(encoding="utf-8")))
RUBY = re.compile(r"([一-鿿々〆〇ヶ]+)[（(]([ぁ-ゖゝゞァ-ヶー・]+)[）)]")
# 表示側のふりがなが付かない語も、実音声の校閲で確定した読みを使う。
FORCE_KANA = {"入れ替えたら": "いれかえたら", "小道具": "こどうぐ", "止め方": "とめかた"}
OPTIONAL_RUBY = r"(?:[（(][ぁ-ゖゝゞァ-ヶー・]+[）)])?"
FIXED_READING_WORD = re.compile("|".join(
    "".join(re.escape(char) + (OPTIONAL_RUBY if re.fullmatch(r"[一-鿿々〆〇ヶ]", char) else "")
            for char in word) for word in FORCE_KANA
))
FIXED_RUBY = re.compile(r"(?<=[一-鿿々〆〇ヶ])[（(][ぁ-ゖゝゞァ-ヶー・]+[）)]")

LISTENING_ID = re.compile(r"(N[1-5])-C-([KPGHST])-(\d{4})$")
UPPER_ID = re.compile(r"(N[12])-C-([KPGST])-([0-9]{4})$")
AUTHOR_ID = re.compile(r"(N[12])-L([1-5])([a-z]*)$")
UPPER_TYPES = ("kadai", "point", "gaiyou", "sokuji", "tougou_choukai")
TYPES = dict(zip("KPGHST", ("kadai", "point", "gaiyou", "hatsuwa", "sokuji", "tougou_choukai"), strict=True))
LEGACY_IDS = json.loads((ROOT / "src" / "listening" / "legacyIds.json").read_text(encoding="utf-8"))
OLD_IDS = {current: previous for previous, current in LEGACY_IDS.items()}
RATE = {"N1": 1.0, "N2": 1.0}
TASK_RATE = {"N1": (6.736, 7.816), "N2": (6.707, 7.739)}
TURN_GAP = .45
TASK_TURN_GAP_BOUNDS = (.4, .5)
CHOICE_GAPS = (1.7, 1.0, 2.0)  # 設問→最初の番号、番号→肢、肢→次番号
INTEGRATED_CHOICE_GAPS = (2.0, 1.0, 3.0)  # 公式第二集の両級の問題5・1番
AUDIO_PROCESSING_VERSION = 2
LABEL = re.compile(r"^([男女])（([ぁ-ゖ]+)）([12])：(.+)$")
NARRATOR = "Aoede"
BROADCAST = "Iapetus"
VOICES = {("男", "1"): "Orus", ("男", "2"): "Fenrir", ("女", "1"): "Leda", ("女", "2"): "Kore"}


@dataclass(frozen=True)
class Segment:
    kind: str
    text: str
    voice: str
    gap_before: float = 0
    number: int | None = None


def spoken(text):
    text = FIXED_READING_WORD.sub(lambda match: FORCE_KANA[FIXED_RUBY.sub("", match[0])], text)
    return " ".join(RUBY.sub(lambda match: match[2] if match[1] in SPOKEN_RUBY else match[1], text).split())


def plain(text):
    return RUBY.sub(r"\1", text)


def canonical_id(identifier):
    return LEGACY_IDS.get(identifier, identifier)


def published_id_for_author(identifier):
    """台帳の既存割付を保持し、正本への新規登録だけ共通IDを割り当てる。"""
    known = canonical_id(identifier)
    if known != identifier or UPPER_ID.fullmatch(identifier):
        return known
    match = AUTHOR_ID.fullmatch(identifier)
    if not match:
        raise ValueError(f"聴解の作問用IDを確認してください {identifier}")
    level, category, suffix = match.groups()
    number = 0
    for letter in suffix:
        number = number * 26 + ord(letter) - ord("a") + 1
    return f"{level}-C-{'KPGST'[int(category)-1]}-{number+1:04d}"


def script_for_audio(identifier, script, question):
    """作問台帳のラベルを受け取り、正本の台本形式に整える。"""
    rows = [line.strip() for line in script.splitlines() if line.strip()]
    lines = [re.sub(r"^([男女])([12]?)：",
                    lambda m: f"{m[1]}（{'おとこ' if m[1] == '男' else 'おんな'}）{m[2] or '1'}：", line)
             for line in rows]
    match = UPPER_ID.fullmatch(published_id_for_author(identifier))
    category = match[2]
    if category != "S":
        opening = lines[0].removeprefix("案内：")
        # 既存の導入は既に同じ設問を含む。新規原稿では音読順に補う。
        if category in ("K", "P") and plain(question) not in plain(opening):
            opening += question
        return f"{opening}\n\n" + "\n".join(lines[1:])
    return "\n".join(lines)


def bank_path(identifier):
    bank = ROOT / "content" / "problems" / "choukai"
    if match := LISTENING_ID.fullmatch(canonical_id(identifier)):
        level, code, number = match.groups()
        folder = bank / "mock" if int(number) >= 701 else bank
        return folder / f"{TYPES[code]}_{level}.json"
    raise ValueError(f"聴解の素材IDを確認してください {identifier}")


def read_item(identifier):
    key = canonical_id(identifier)
    bank = json.loads(bank_path(key).read_text(encoding="utf-8-sig"))
    return next(item for item in bank["items"] if item["id"] == key)


def plan(item):
    identifier, level, kind = item["id"], item["level"], item["subtype"]
    match = UPPER_ID.fullmatch(canonical_id(identifier))
    if not match or (level, kind) != (match[1], TYPES[match[2]]):
        raise ValueError(f"級・大問・IDが一致しません {identifier}")
    first, separator, body = item["script"].partition("\n\n")
    if kind == "sokuji":
        if separator or "\n" in first:
            raise ValueError(f"即時応答の冒頭は一発話です {identifier}")
        intro, body = "", first
    else:
        if not separator or not first or "\n" in first or first.startswith("案内："):
            raise ValueError(f"冒頭はラベルなしの導入一行と空行です {identifier}")
        intro = spoken(first)
    # 統合理解も本編の前に場面を案内する。設問は本編の後で読む。
    segments = [Segment("intro", intro, NARRATOR)] if intro else []
    first_turn = len(segments)
    for line in body.splitlines():
        gap = (1.4 if segments else 0) if len(segments) == first_turn else TURN_GAP
        if line.startswith("放送："):
            segments.append(Segment("broadcast", spoken(line.removeprefix("放送：")), BROADCAST, gap))
        elif label := LABEL.fullmatch(line):
            gender, reading, number, utterance = label.groups()
            if reading != {"男": "おとこ", "女": "おんな"}[gender]:
                raise ValueError(f"話者の読みを確認してください {identifier}: {line[:14]}")
            segments.append(Segment("turn", spoken(utterance), VOICES[gender, number], gap))
        else:
            raise ValueError(f"不明な話者ラベル {identifier}: {line[:24]}")
    if len(segments) == first_turn:
        raise ValueError(f"本編の発話がありません {identifier}")

    questions = item["questions"]
    voiced = kind in ("gaiyou", "sokuji") or (kind == "tougou_choukai" and len(questions) == 1)
    if bool(item["audioChoices"]) != voiced:
        raise ValueError(f"選択肢を読む形式と audioChoices が一致しません {identifier}")
    if kind == "tougou_choukai" and len(questions) == 2 and questions[0]["choices"] != questions[1]["choices"]:
        raise ValueError(f"二問型は共通の四択です {identifier}")
    if len(questions) not in ((1, 2) if kind == "tougou_choukai" else (1,)):
        raise ValueError(f"設問数を確認してください {identifier}")

    for index, question in enumerate(questions):
        if kind != "sokuji":
            if not question["q"].strip():
                raise ValueError(f"設問が空です {identifier}")
            shown = spoken(question["q"])
            if len(questions) == 2:
                shown = f"質問{index + 1}。{shown}"
            segments.append(Segment("question", shown, NARRATOR, 1.6 if index == 0 else 2.0))
        if voiced:
            option_voice = "Orus" if kind == "sokuji" and segments[0].voice in ("Leda", "Kore") else "Leda"
            expected = 3 if kind == "sokuji" else 4
            if len(question["choices"]) != expected:
                raise ValueError(f"読み上げる選択肢数を確認してください {identifier}")
            first_number, number_to_choice, next_number = (
                INTEGRATED_CHOICE_GAPS if kind == "tougou_choukai" else CHOICE_GAPS
            )
            for pos, choice in enumerate(question["choices"], 1):
                segments.append(Segment("number", str(pos), option_voice,
                                        first_number if pos == 1 else next_number, pos))
                segments.append(Segment("choice", spoken(choice), option_voice, number_to_choice, pos))
    return segments


def audio_identity(item, path):
    segments = [asdict(segment) for segment in plan(item)]
    serialized = json.dumps([AUDIO_PROCESSING_VERSION, RATE[item["level"]],
                             TASK_RATE.get(item["level"]) if item["subtype"] == "kadai" else None,
                             segments], ensure_ascii=False, separators=(",", ":"))
    return {"放送計画SHA256": sha256(serialized.encode("utf-8")).hexdigest(),
            "音声SHA256": sha256(path.read_bytes()).hexdigest()}


def cli(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ids", help="コンマ区切りの素材ID")
    parser.add_argument("--ids-file", type=Path, help="一行につき素材ID一つ")
    parser.add_argument("--level", choices=("N1", "N2"), help="級の全大問")
    args = parser.parse_args(argv)
    ids = args.ids.split(",") if args.ids else []
    if args.ids_file:
        ids.extend(line.strip() for line in args.ids_file.read_text(encoding="utf-8-sig").splitlines() if line.strip())
    if args.level:
        for kind in UPPER_TYPES:
            path = ROOT / "content" / "problems" / "choukai" / f"{kind}_{args.level}.json"
            ids.extend(item["id"] for item in json.loads(path.read_text(encoding="utf-8"))["items"])
    if not ids:
        parser.error("--ids / --ids-file / --level を指定してください")
    for identifier in dict.fromkeys(map(canonical_id, ids)):
        item = read_item(identifier)
        print(json.dumps({"id": identifier, "rate": RATE[item["level"]],
                          "taskMoraPerSecond": TASK_RATE[item["level"]] if item["subtype"] == "kadai" else None,
                          "segments": [asdict(s) for s in plan(item)]}, ensure_ascii=False))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cli()

"""青空文庫の明示ルビから、未収録の上級漢字例語を校閲候補にする。"""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from build_upper_dictionary import CORE, DATA, MASTER, OUTPUT, kana, kanji_examples, read
from find_upper_kanji_examples import reading_parts, unambiguous_pairs

RUBY = re.compile(r"(?:[｜|]([㐀-鿿ぁ-ゖァ-ヺー]{1,12})|([㐀-鿿]{1,8}))《([ぁ-ゖァ-ヺー]{1,24})》")
GODAN_ENDINGS = {
    "う": ("わ", "い", "え", "お", "った", "って"),
    "く": ("か", "き", "け", "こ", "いた", "いて"),
    "ぐ": ("が", "ぎ", "げ", "ご", "いだ", "いで"),
    "す": ("さ", "し", "せ", "そ"),
    "つ": ("た", "ち", "て", "と", "った", "って"),
    "ぬ": ("な", "に", "ね", "の", "んだ", "んで"),
    "ぶ": ("ば", "び", "べ", "ぼ", "んだ", "んで"),
    "む": ("ま", "み", "め", "も", "んだ", "んで"),
    "る": ("ら", "り", "れ", "ろ", "った", "って"),
}


def inflection_matches(ending, following):
    if not ending or ending[-1] not in GODAN_ENDINGS:
        return False
    root = ending[:-1]
    if not following.startswith(root):
        return False
    tail = following[len(root):]
    for suffix in GODAN_ENDINGS[ending[-1]]:
        if tail.startswith(suffix) and (len(suffix) > 1 or tail[1:2] in ("、", "。", " ", "）", "」")
                                       or tail[1:].startswith(("て", "た", "に", "の", "たい", "ます", "ない",
                                                               "ず", "ながら", "ける", "きる"))):
            return True
    # 一段動詞は二文字以上の送り仮名があり、活用語尾が続く場合だけ拾う。
    return (len(ending) >= 2 and ending[-1] == "る"
            and tail.startswith(("て", "た", "ます", "ない", "ず", "よ", "られ")))


def find_candidates(archive):
    upper = read(OUTPUT)
    rows = read(MASTER / "漢字_N5-N1.json")
    upper_kanji = [row for row in rows if row["level"] in ("N2", "N1")]
    existing = kanji_examples(upper_kanji, read(DATA / CORE["vocab"]) + upper["vocab"])
    parts = reading_parts(rows)
    pending = {}
    single = defaultdict(list)
    for row in upper_kanji:
        char, target = row["char"], row["id"]
        for (stem, ending), keys in parts[char].items():
            for kind, rd in keys:
                if rd not in existing.get(target, {}).get(kind, {}):
                    pending[char, kind, rd] = target
                    single[char, stem].append((ending, kind, rd))
    chars = {key[0] for key in pending}
    examples = defaultdict(Counter)
    sources = {}

    inflected_forms = Counter()

    def observe(key, word, reading, source, *, inflected=False):
        target = (*key, word, reading)
        examples[key][word, reading] += 1
        sources.setdefault(target, source)
        if inflected:
            inflected_forms[target] += 1

    with ZipFile(archive) as files:
        for item in files.infolist():
            if not item.filename.endswith(".txt") or "/cards/" not in item.filename:
                continue
            source = item.filename.split("/cards/", 1)[1]
            content = files.read(item).decode("cp932", errors="replace")
            # 青空文庫の作業注記・底本情報と本文を分離する。
            content = re.sub(r"^.*?-{20,}.*?-{20,}", "", content, count=1, flags=re.S)
            content = content.split("\n底本：", 1)[0]
            for match in RUBY.finditer(content):
                word = match[1] or match[2]
                if chars.isdisjoint(word):
                    continue
                rd = kana(match[3])
                if len(word) == 1:
                    following = content[match.end():match.end() + 12]
                    for ending, kind, full in single.get((word, rd), ()):
                        if not ending or following.startswith(ending):
                            observe((word, kind, full), word + ending, rd + ending, source)
                        elif kind == "kun" and inflection_matches(ending, following):
                            observe((word, kind, full), word + ending, rd + ending, source, inflected=True)
                    continue
                for key in pending.keys() & unambiguous_pairs(word, rd, parts, allow_sound_change=True).keys():
                    observe(key, word, rd, source)
    out = defaultdict(list)
    for key, entries in sorted(examples.items()):
        target = pending[key]
        for (word, reading), count in entries.most_common(4):
            out[target].append({"type": key[1], "reading": key[2], "word": word,
                                "wordReading": reading, "count": count,
                                "inflectedCount": inflected_forms[*key, word, reading],
                                "source": sources[*key, word, reading]})
    return out, len(examples)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data, count = find_candidates(args.archive)
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"本文ルビの有無を確認した候補 {count}の読み")

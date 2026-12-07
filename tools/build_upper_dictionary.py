"""作問正本からアプリのN1・N2辞書を生成し、問題からの参照を検査する。"""

import argparse
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path
import re
import unicodedata
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / "問題" / "正本リスト"
DATA = ROOT / "src" / "data"
OUTPUT = DATA / "dict" / "upperDictionary.json"
SOURCES = {"vocab": "語彙", "kanji": "漢字", "grammar": "文法"}
CORE = {"vocab": "shared/vocab.json", "kanji": "dict/kanji.json", "grammar": "shared/grammar.json"}
REF_TYPES = {"vocabId": "vocab", "kanjiId": "kanji", "pointId": "grammar", "targetId": None}
EDITORIAL = ROOT / "tools" / "dictionary"
RUBY = re.compile(r"（[ぁ-ゖァ-ヺー・]+）")
SUPPLEMENTAL_KANJI_EXAMPLES = {
    "n5-k-x1": [{"type": "on", "reading": "ふん", "word": "五分", "wordReading": "ごふん", "gloss": "five minutes"}],
    "n4-k-x1": [{"type": "kun", "reading": "ない", "word": "無い", "wordReading": "ない", "gloss": "to be absent"}],
    "n3-k-x3": [{"type": "kun", "reading": "まと", "word": "的", "wordReading": "まと", "gloss": "target"}],
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def references(node):
    if isinstance(node, list):
        for child in node:
            yield from references(child)
    elif isinstance(node, dict):
        for key, value in node.items():
            if key in REF_TYPES and value:
                yield key, value
            else:
                yield from references(value)


def plain(text):
    return RUBY.sub("", text)


def kana(text):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c
                   for c in text.strip() if c not in ".-")


def on_in_word(char, reading, word, word_reading, *, attested_voicing=False):
    variants = [reading]
    # 湿気（しっき）のように音読みの末尾が促音に変わる例も受け入れる。
    if len(reading) > 1 and reading[-1] in "きくちつ":
        variants.append(reading[:-1] + "っ")
    if attested_voicing and reading and char in word[1:]:
        voiced = unicodedata.normalize("NFC", reading[0] + "\u3099")
        if len(voiced) == 1:
            variants.append(voiced + reading[1:])
    if word == char:
        return word_reading in variants
    if word.startswith(char) and any(word_reading.startswith(variant) for variant in variants):
        return True
    if word.endswith(char) and any(word_reading.endswith(variant) for variant in variants):
        return True
    # 他の字の読みを拾わないよう、中央の字は読みの両端を除外する。
    return char in word[1:-1] and any(variant in word_reading[1:-1] for variant in variants)


def kanji_examples(rows, vocab, *, use_jmdict=True):
    source = read(DATA / "dict" / "kanjiExamplesMulti.json")
    manual = read(EDITORIAL / "upper_kanji_examples.json")
    jmdict_path = EDITORIAL / "upper_kanji_jmdict_examples.json"
    jmdict = read(jmdict_path) if use_jmdict and jmdict_path.is_file() else {}
    vocabulary = {}
    for word in vocab:
        vocabulary.setdefault((word["word"], kana(word["reading"])), word)
    known = {row["id"] for row in rows}
    if set(manual) - known:
        raise ValueError(f"漢字例語の正本IDがありません {sorted(set(manual) - known)}")
    for target, examples in SUPPLEMENTAL_KANJI_EXAMPLES.items():
        if target in known:
            manual[target] = [*manual.get(target, []), *examples]
    result, totals, paired = {}, Counter(), Counter()
    for row in rows:
        target, char = row["id"], row["char"]
        level = row["level"]
        overrides = {}
        dictionary_matches = {(ex["type"], kana(ex["reading"])): ex for ex in jmdict.get(target, [])}
        for example in manual.get(target, []):
            key = (example["type"], kana(example["reading"]))
            if key in overrides:
                raise ValueError(f"一つの読みの例語が重複しています {target} {key}")
            overrides[key] = example
        exemplars = {}
        for kind in ("on", "kun"):
            for raw in dict.fromkeys(split for split in re.split("[、,]", row[kind]) if split.strip()):
                rd = kana(raw)
                key = (kind, rd)
                if key in exemplars:
                    continue
                totals[level] += 1
                _, dot, ending = raw.strip().strip("-").partition(".")
                spell = char + ending if dot else char
                vocab_example = vocabulary.get((spell, rd))
                # 上級用に再利用する訓読みは、字と送り仮名の対応が明確な単独の表記に限定する。
                def acceptable(example):
                    wr = kana(example["wordReading"])
                    return (char in example["word"] and
                            (on_in_word(char, rd, example["word"], wr) if kind == "on"
                             else example["word"] == spell and rd == wr))
                example = overrides.pop(key, None)
                if example:
                    if not (char in example["word"] and
                            (on_in_word(char, rd, example["word"], kana(example["wordReading"]),
                                        attested_voicing=bool(example.get("source"))) if kind == "on"
                             else rd in kana(example["wordReading"])) and example.get("gloss")):
                        raise ValueError(f"校閲用の漢字例語の読みを確認してください {target} {key}")
                else:
                    example = next((candidate for candidate in source.get(char, {}).get(kind, [])
                                    if kana(candidate["reading"]) == rd and acceptable(candidate)), None)
                    if not example and kind == "kun" and vocab_example:
                        example = {"word": spell, "wordReading": rd, "gloss": vocab_example["meaning"]}
                    if not example:
                        example = dictionary_matches.get(key)
                exemplars[key] = example
                if example:
                    matched = vocabulary.get((example["word"], kana(example["wordReading"])))
                    paired[level] += 1
                    result.setdefault(target, {}).setdefault(kind, {})[rd] = {
                        "word": example["word"], "reading": example["wordReading"],
                        "gloss": example.get("gloss", matched["meaning"] if matched else ""),
                        **({"referenceOnly": True} if example.get("referenceOnly") else {}),
                    }
        if overrides:
            raise ValueError(f"漢字正本に無い読みの例語があります {target} {sorted(overrides)}")
    for level in ("N2", "N1"):
        print(f"{level} 漢字の読みごとの例語 {paired[level]}/{totals[level]}件")
    return result


def study_kanji(rows, examples):
    """上級の学習カードには、例語を学習用に採用できる読みだけを載せる。"""
    excluded = set(read(EDITORIAL / "upper_kanji_excluded_examples.json"))
    published_rows, published_examples = [], {}
    for row in rows:
        target = row["id"]
        pairs = [(kind, rd, ex) for kind in ("on", "kun")
                 for rd, ex in examples.get(target, {}).get(kind, {}).items()]
        study_pairs = [(kind, rd, ex) for kind, rd, ex in pairs if not ex.get("referenceOnly")]
        if row["level"] in ("N1", "N2"):
            study_pairs = [(kind, rd, ex) for kind, rd, ex in study_pairs
                           if f'{ex["word"]}|{kana(ex["reading"])}' not in excluded]
        else:
            study_pairs = study_pairs or pairs[:1]
        for kind, rd, ex in study_pairs:
            published_examples.setdefault(target, {}).setdefault(kind, {})[rd] = {
                k: ex[k] for k in ("word", "reading", "gloss")
            }
        published_rows.append({
            **row, **{kind: "、".join(dict.fromkeys(raw.strip() for raw in re.split("[、,]", row[kind])
                                                   if kana(raw) in published_examples.get(target, {}).get(kind, {})))
                      for kind in ("on", "kun")},
        })
    for level in ("N2", "N1"):
        displayed_readings = sum(len(ex) for row in published_rows if row["level"] == level
                                 for ex in published_examples.get(row["id"], {}).values())
        print(f"{level} 学習カードに載せる読み {displayed_readings}件")
    return published_rows, published_examples


def kanji_quiz_constraints(rows, examples):
    """掲載外でも正しい読みや同音語を、上級・補正漢字の誤答から除く。"""
    curated = {row["char"]: row["id"] for row in rows
               if row["level"] in ("N1", "N2") or "-k-x" in row["id"]}
    reference = read(ROOT / "dict" / "ja-kanji.json")
    other_readings = {
        row["char"]: sorted({kana(reading) for reading in row["on"] + row["kun"]})
        for row in reference if row["char"] in curated
    }
    audio_readings = {
        kana(example["reading"])
        for target in curated.values()
        for group in examples.get(target, {}).values()
        for example in group.values()
    }
    chars = {row["char"] for row in rows}
    chars.update(row["char"] for row in read(DATA / CORE["kanji"]))
    homophone_chars = defaultdict(set)
    with gzip.open(ROOT / "data-build" / "dict" / "JMdict_e.gz") as dictionary:
        for _, entry in ElementTree.iterparse(dictionary, events=["end"]):
            if entry.tag != "entry":
                continue
            spellings = {element.text for element in entry.findall("k_ele/keb") if element.text}
            for reading in entry.findall("r_ele"):
                value = kana(reading.findtext("reb", ""))
                if value not in audio_readings or reading.find("re_nokanji") is not None:
                    continue
                restricted = {element.text for element in reading.findall("re_restr")}
                for spelling in spellings & restricted if restricted else spellings:
                    homophone_chars[value].update(set(spelling) & chars)
            entry.clear()
    return {
        "otherReadings": other_readings,
        "homophoneChars": {key: "".join(sorted(value)) for key, value in sorted(homophone_chars.items())},
    }


def grammar_examples(rows):
    source = read(EDITORIAL / "upper_grammar_examples.json")
    by_id = {row["id"]: row for row in rows}
    for target, group in source.items():
        base = by_id.get(target)
        if not base or ("baseJa" in group) != ("baseEn" in group):
            raise ValueError(f"辞書の文法正本と基本例文の対訳を確認してください {target}")
        if "baseJa" in group:
            base.update(exampleJa=group["baseJa"], exampleEn=group["baseEn"])
    sentence_owner = {plain(row["exampleJa"]).strip(): row["id"] for row in rows}
    for target, group in source.items():
        base = by_id.get(target)
        extras = group.get("extra", [])
        if not base or len(extras) not in (0, 2):
            raise ValueError(f"文法正本と基本1文＋追加2文を確認してください {target}")
        entries = [{"ja": base["exampleJa"], "en": base["exampleEn"],
                    "target": group["baseTarget"], "pattern": group["basePattern"],
                    **({"sense": group["baseSense"]} if "baseSense" in group else {})}, *extras]
        if (len({plain(ex["ja"]) for ex in entries}) != len(entries)
                or len({ex["pattern"] for ex in entries}) != len(entries)
                or any(not all(ex[k].strip() for k in ("ja", "en", "target", "pattern"))
                       or ex["target"] not in plain(ex["ja"]) for ex in entries)):
            raise ValueError(f"異なるパターンの3例文と対象表現を確認してください {target}")
        for example in entries:
            if "sense" in example:
                sense = example["sense"]
                if not isinstance(sense, str) or not sense.strip() or sense not in plain(base["meaning"]):
                    raise ValueError(f"例文の英訳が参照する語義を文法正本で確認してください {target}")
        for example in extras:
            sentence = plain(example["ja"]).strip()
            if sentence in sentence_owner:
                raise ValueError(f"文法例文が別の例文と重複しています {target} / {sentence_owner[sentence]}")
            sentence_owner[sentence] = target
    return source


def build():
    upper, core, all_ids = {}, {}, {}
    supplemental = {kind: {} for kind in SOURCES}
    for kind, name in SOURCES.items():
        core[kind] = read(DATA / CORE[kind])
        rows = read(MASTER / f"{name}_N5-N1.json")
        for row in rows:
            target = row["id"]
            if target in all_ids or row["type"] != kind:
                raise ValueError(f"正本のIDまたは区分が不正です {target} {kind}")
            all_ids[target] = row
        upper[kind] = [row for row in rows if row["level"] in ("N2", "N1")]
        lower_ids = {row["id"] for row in core[kind]}
        if kind == "kanji":
            supplemental[kind] = {row["id"]: row for row in rows
                                  if row["level"] in ("N5", "N4", "N3") and row["id"] not in lower_ids}
        required = {"vocab": ("word", "reading", "meaning"), "kanji": ("char", "meaning", "strokes"),
                    "grammar": ("point", "meaning", "exampleJa", "exampleEn")}[kind]
        for row in upper[kind]:
            number = r"(?:x[1-9]\d*|\d+)" if kind == "kanji" else r"\d+"
            if (row["id"] in lower_ids or
                    not re.fullmatch(fr'{row["level"].lower()}-{kind[0]}-{number}', row["id"]) or
                    not all(row.get(field) for field in required)):
                raise ValueError(f"辞書項目に不備があります {row['id']}")

    extra_kanji = list(supplemental["kanji"].values())
    chars = [row["char"] for row in core["kanji"] + upper["kanji"] + extra_kanji]
    if len(chars) != len(set(chars)):
        raise ValueError("漢字正本と既存アプリに同じ字の重複があります")
    app_ids = {row["id"] for kind in SOURCES for row in core[kind] + upper[kind]}
    count, unique, missing = 0, set(), set()
    for path in sorted((ROOT / "content" / "problems").rglob("*N[12].json")):
        for field, target in references(read(path)):
            count += 1
            unique.add(target)
            master = all_ids.get(target)
            if not master or (REF_TYPES[field] and master["type"] != REF_TYPES[field]):
                missing.add(f"{path.name} {field}={target}")
            elif target not in app_ids:
                supplemental[master["type"]][target] = master
    if not count or missing:
        raise ValueError("問題から参照できないIDがあります\n" + "\n".join(sorted(missing)))

    examples = read(EDITORIAL / "upper_vocab_examples.json")
    vocab = {row["id"]: row for row in upper["vocab"]}
    for target, example in examples.items():
        if (target not in vocab or not example["en"].strip() or not example["target"].strip()
                or example["target"] not in plain(example["ja"])):
            raise ValueError(f"語彙例文または対象表現を確認してください {target}")
    upper["examples"] = examples
    study_rows = upper["kanji"] + list(supplemental["kanji"].values())
    kanji_with_examples = kanji_examples(study_rows, core["vocab"] + upper["vocab"])
    published_kanji, upper["kanjiExamples"] = study_kanji(study_rows, kanji_with_examples)
    upper["kanjiQuizConstraints"] = kanji_quiz_constraints(published_kanji, upper["kanjiExamples"])
    upper["kanji"] = [row for row in published_kanji if row["level"] in ("N2", "N1")]
    supplemental["kanji"] = {row["id"]: row for row in published_kanji if row["level"] in ("N5", "N4", "N3")}
    upper["grammarExamples"] = grammar_examples(upper["grammar"])
    upper["supplemental"] = {kind: list(rows.values()) for kind, rows in supplemental.items()}
    for kind in SOURCES:
        print(kind, dict(Counter(row["level"] for row in upper[kind])))
    print(f"N1・N2の問題参照 {count}箇所・{len(unique)}種類を照合。語彙例文 {len(examples)}件。"
          f"下位級の補正・参照項目 {sum(map(len, supplemental.values()))}件")
    grammar_complete = {target for target, group in upper["grammarExamples"].items() if group.get("extra")}
    print(f"文法3例文 {len(grammar_complete)}項目")
    for level in ("N2", "N1"):
        for kind, complete in (("vocab", examples), ("grammar", grammar_complete)):
            referenced = {row["id"] for row in upper[kind] if row["level"] == level and row["id"] in unique}
            print(f"{level} 出題済みの{SOURCES[kind]}で例文がそろった項目 {len(referenced.intersection(complete))}/{len(referenced)}")
    return upper


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="生成ファイルの照合のみ")
    args = parser.parse_args()
    data = build()
    result = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    if args.check:
        if OUTPUT.read_text(encoding="utf-8") != result:
            raise SystemExit("辞書の生成ファイルを更新してください")
    else:
        OUTPUT.write_text(result, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()

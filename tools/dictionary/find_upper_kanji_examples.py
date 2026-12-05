"""JMdict で表記・読みを確認できる上級漢字の例語を抽出する。"""

from collections import defaultdict
import gzip
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from build_upper_dictionary import CORE, DATA, MASTER, OUTPUT, ROOT, kana, kanji_examples, read

KANJI = re.compile(r"[㐀-鿿]")
KANA = re.compile(r"[ぁ-ゖァ-ヺー]+")
KANJI_WITH_OKURIGANA = re.compile(r"([㐀-鿿])([ぁ-ゖァ-ヺー]*)")
RENDAKU = dict(zip("かきくけこさしすせそたちつてとはひふへほ",
                   "がぎぐげござじずぜぞだぢづでどばびぶべぼ"))
REFERENCE_USAGE = {
    "archaic", "obsolete", "historical term", "formal or literary term",
    "out-dated or obsolete kana usage", "out-dated kanji or kanji usage",
    "rarely used kanji form", "rarely used kana form",
}


def reading_parts(rows):
    parts = defaultdict(lambda: defaultdict(set))
    for row in rows:
        for kind in ("on", "kun"):
            for raw in re.split("[、,]", row.get(kind) or ""):
                if not raw.strip():
                    continue
                stem, _, ending = raw.strip().strip("-").partition(".")
                parts[row["char"]][(kana(stem), kana(ending))].add((kind, kana(raw)))
    return parts


def unambiguous_pairs(word, reading, parts, *, allow_sound_change=False):
    prefix = KANA.match(word)
    if prefix:
        spoken_prefix = kana(prefix[0])
        if not reading.startswith(spoken_prefix):
            return {}
        word = word[prefix.end():]
        reading = reading[len(spoken_prefix):]
    segments = KANJI_WITH_OKURIGANA.findall(word)
    if not 1 <= len(segments) <= 4 or "".join(char + ending for char, ending in segments) != word:
        return {}
    paths = [(reading, ())]
    for index, (char, written_ending) in enumerate(segments):
        matches = parts.get(char)
        if not matches:
            return {}
        written_ending = kana(written_ending)
        pronunciations = defaultdict(set)
        for (stem, ending), kinds in matches.items():
            if not stem or ending != written_ending:
                continue
            pronunciations[stem + ending].update(kinds)
            if allow_sound_change and index and stem[0] in RENDAKU:
                pronunciations[RENDAKU[stem[0]] + stem[1:] + ending].update(kinds)
            if (allow_sound_change and index < len(segments) - 1 and not ending
                    and len(stem) > 1 and stem[-1] in "きくちつ"):
                pronunciations[stem[:-1] + "っ"].update(kinds)
        paths = [(tail[len(spoken):], keys + (frozenset(kinds),))
                 for tail, keys in paths for spoken, kinds in pronunciations.items()
                 if tail.startswith(spoken)]
        if not paths:
            return {}
    full = [keys for tail, keys in paths if not tail]
    if len(full) != 1:
        return {}
    # 送り仮名を含む各字の読みが、語全体の読みと一通りに一致するときだけ採用。
    return {(char, *next(iter(keys))): allow_sound_change or any(ending for _, ending in segments)
            for (char, _), keys in zip(segments, full[0]) if len(keys) == 1}


def dictionary_pairs(entry):
    for reading in entry.findall("r_ele"):
        kana_text = reading.findtext("reb")
        allowed = {e.text for e in reading.findall("re_restr")}
        for form in entry.findall("k_ele"):
            word = form.findtext("keb")
            if not word or not KANJI.search(word) or (allowed and word not in allowed):
                continue
            for sense in entry.findall("sense"):
                spellings = {e.text for e in sense.findall("stagk")}
                readings = {e.text for e in sense.findall("stagr")}
                if (spellings and word not in spellings) or (readings and kana_text not in readings):
                    continue
                gloss = sense.findtext("gloss")
                if not gloss:
                    continue
                tags = [tag.text for tag in form.findall("ke_pri") + reading.findall("re_pri")]
                frequency = min((int(tag[2:]) for tag in tags if re.fullmatch(r"nf\d+", tag)), default=60)
                usage = [tag.text for tag in form.findall("ke_inf") + reading.findall("re_inf")
                         + sense.findall("misc")]
                reference_only = bool(REFERENCE_USAGE.intersection(usage))
                yield word, kana_text, gloss, (bool(usage), frequency, len(word), word, kana_text), reference_only
                break


def main():
    upper = read(OUTPUT)
    rows = read(MASTER / "漢字_N5-N1.json")
    upper_kanji = [row for row in rows if row["level"] in ("N2", "N1")]
    existing = kanji_examples(upper_kanji, read(DATA / CORE["vocab"]) + upper["vocab"],
                              use_jmdict=False)
    parts = reading_parts(rows)
    reference = read(ROOT / "問題/tools/_kanjidic_readings.json")
    reference_parts = reading_parts(
        {"char": char, "on": "、".join(item.get("readings_on") or ()),
         "kun": "、".join(item.get("readings_kun") or ())}
        for char, item in reference.items() if char not in parts
    )
    full_parts = {**parts, **reference_parts}
    missing = {}
    direct = defaultdict(set)
    for row in upper_kanji:
        char, target = row["char"], row["id"]
        for (stem, ending), keys in parts[char].items():
            for kind, rd in keys:
                if rd in existing.get(target, {}).get(kind, {}):
                    continue
                missing[char, kind, rd] = target
                direct[char + ending, stem + ending].add((char, kind, rd))
    best = {}
    with gzip.open(ROOT / "data-build/dict/JMdict_e.gz", "rb") as xml:
        for _, entry in ET.iterparse(xml, events=("end",)):
            if entry.tag != "entry":
                continue
            for word, reading, gloss, priority, reference_only in dictionary_pairs(entry):
                rd = kana(reading)
                keys = unambiguous_pairs(word, rd, full_parts) if len(word) > 1 else {}
                keys.update(dict.fromkeys(direct.get((word, rd), ()), False))
                if len(word) > 1 and any((char, kind, target) in missing
                                         for char in word if char in parts
                                         for kinds in parts[char].values()
                                         for kind, target in kinds):
                    for key, derived in unambiguous_pairs(word, rd, full_parts, allow_sound_change=True).items():
                        keys.setdefault(key, derived)
                # 表記が漢字一字と送り仮名だけなら、送り仮名の切れ目が正本と異なる
                # 「肯んじる」のような例も、語全体の読みを照合して採用できる。
                singular = KANJI_WITH_OKURIGANA.fullmatch(word)
                if singular and singular[2] and rd.endswith(kana(singular[2])):
                    key = (singular[1], "kun", rd)
                    if key in missing:
                        keys.setdefault(key, True)
                for key in keys.keys() & missing.keys():
                    ranked = (reference_only, keys[key], *priority)
                    if key not in best or ranked < best[key][0]:
                        best[key] = ranked, {
                            "type": key[1], "reading": key[2], "word": word,
                            "wordReading": reading, "gloss": gloss,
                            **({"referenceOnly": True} if reference_only else {}),
                        }
            entry.clear()
    out = defaultdict(list)
    for key, (_, candidate) in sorted(best.items()):
        out[missing[key]].append(candidate)
    output = HERE / "upper_kanji_jmdict_examples.json"
    output.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"JMdict例語 {len(best)}/{len(missing)}件")


if __name__ == "__main__":
    main()

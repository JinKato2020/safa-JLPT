"""N2辞書の例文に含まれるN1専用語を語彙正本で検査する。"""

import json
from pathlib import Path
import re
import sys

import fugashi

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from build_upper_dictionary import EDITORIAL, MASTER, kana, plain, read

GRAMMAR_FORMS = {
    "に伴って": "伴う",
    "おまけに": "おまけ",
    "恐れがある": "恐れ",
}


class VocabularyLevels:
    def __init__(self):
        self.tagger = fugashi.Tagger()
        rows = read(MASTER / "語彙_N5-N1.json")
        lower = {(row["word"], kana(row["reading"])) for row in rows if row["level"] != "N1"}
        self.upper = {(row["word"], kana(row["reading"])) for row in rows
                      if row["level"] == "N1"} - lower
        self.known = lower | self.upper
        self.max_word = max(len(word) for word, _ in self.known)

    def n1_terms(self, sentence, *, target=""):
        tokens = list(self.tagger(plain(sentence)))
        flagged = set()
        start = 0
        while start < len(tokens):
            token = tokens[start]
            feature = token.feature
            match = None
            if feature.kanaBase and feature.orthBase:
                base = feature.orthBase, kana(feature.kanaBase)
                if base in self.known:
                    match = start, base
            surface, reading = "", ""
            for end in range(start, len(tokens)):
                part = tokens[end]
                if not part.feature.kana:
                    break
                surface += part.surface
                if len(surface) > self.max_word:
                    break
                reading += kana(part.feature.kana)
                if end == start and match:
                    continue  # 「調べた」を名詞「調べ」として集計しない。
                if (surface, reading) in self.known:
                    match = end, (surface, reading)
            if match:
                end, key = match
                if key in self.upper and key[0] not in (target, GRAMMAR_FORMS.get(target)):
                    flagged.add(key[0])
                start = end + 1
            else:
                start += 1
        return sorted(flagged)


def main():
    levels = VocabularyLevels()
    groups = read(EDITORIAL / "upper_grammar_examples.json")
    vocab = read(EDITORIAL / "upper_vocab_examples.json")
    grammar = read(MASTER / "文法_N5-N1.json")
    checked = {}
    for row in grammar:
        if row["level"] != "N2":
            continue
        group = groups.get(row["id"], {})
        sentence = group.get("baseJa", row["exampleJa"])
        forms = re.split(r"\s*[/／]\s*", plain(row["point"]))
        target = group.get("baseTarget") or next((form for form in forms if form in plain(sentence)), "")
        checked[row["id"]] = [(sentence, target)]
    for target, group in groups.items():
        if target in checked:
            checked[target] += [(ex["ja"], ex["target"]) for ex in group.get("extra", ())]
    checked.update({target: [(ex["ja"], ex["target"])] for target, ex in vocab.items()
                    if target.startswith("n2-")})
    issues = [{"id": target, "example": n, "ja": plain(sentence), "n1_terms": terms}
              for target, sentences in checked.items()
              for n, (sentence, target_term) in enumerate(sentences)
              if (terms := levels.n1_terms(sentence, target=target_term))]
    print(json.dumps(issues, ensure_ascii=False, indent=2))
    return int(bool(issues))


if __name__ == "__main__":
    raise SystemExit(main())

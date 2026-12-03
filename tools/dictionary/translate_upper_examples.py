"""N5〜N3と同じGemini翻訳で、校閲済みの上級例文に母語訳を追加する。"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


EDITORIAL = Path(__file__).resolve().parent
sys.path.insert(0, str(EDITORIAL.parent))
from build_upper_dictionary import plain, read
from trans_grammar_extra import LANG_NAME, MODEL

LANGUAGES = {**LANG_NAME, "zh2": "Traditional Chinese (Taiwan)"}
SOURCE = EDITORIAL.parents[1] / "src/data/dict/upperDictionary.json"
CACHE = EDITORIAL.parents[1] / "scratchpad/upper-dictionary-translations"
PATTERNS = {
    "ne": r"[\u0900-\u097f]", "hi": r"[\u0900-\u097f]", "bn": r"[\u0980-\u09ff]",
    "ko": r"[\uac00-\ud7af]", "my": r"[\u1000-\u109f]", "th": r"[\u0e00-\u0e7f]",
    "zh": r"[\u3400-\u9fff]", "zh2": r"[\u3400-\u9fff]",
}


def translate(language, batch, key):
    body = json.dumps({
        "contents": [{"parts": [{"text": (
            f"Translate the Japanese learning examples into faithful, natural {LANGUAGES[language]}. "
            "Use the English as a sense hint only. Preserve who did what, modality, scope, and time. "
            "Keep proper names and numbers, and do not add glosses or romanization. "
            "Return a JSON object using exactly the input keys, each value a single translated example.\n"
            + json.dumps(batch, ensure_ascii=False))}]}],
        "generationConfig": {"temperature": 0.2, "thinkingConfig": {"thinkingBudget": 0},
                             "responseMimeType": "application/json", "maxOutputTokens": 8192},
    }, ensure_ascii=False).encode()
    request = Request(f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent",
                      data=body, headers={"Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=45) as response:
                raw = json.load(response)
            break
        except HTTPError as error:
            if attempt == 2 or error.code not in (429, 500, 503):
                raise
            time.sleep(2 ** (attempt + 1))
    data = json.loads(raw["candidates"][0]["content"]["parts"][0]["text"])
    if set(data) != set(batch):
        raise ValueError(f"{language}: 応答と入力のIDが一致しません")
    for target, value in data.items():
        if (not isinstance(value, str) or not value.strip() or value.strip() in batch[target].values()
                or (language in PATTERNS and not re.search(PATTERNS[language], value))):
            raise ValueError(f"{language}: {target} の訳文を確認してください")
    return {target: value.strip() for target, value in data.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    vocab_path = EDITORIAL / "upper_vocab_examples.json"
    grammar_path = EDITORIAL / "upper_grammar_examples.json"
    vocab, grammar = read(vocab_path), read(grammar_path)
    masters = {entry["id"]: entry for entry in read(SOURCE)["grammar"]}
    targets = {target: (ex, "tr", ex["ja"], ex["en"]) for target, ex in vocab.items()}
    for target, group in grammar.items():
        master = masters[target]
        targets[f"{target}:0"] = group, "baseTr", master["exampleJa"], master["exampleEn"]
        for index, ex in enumerate(group.get("extra", ()), 1):
            targets[f"{target}:{index}"] = ex, "tr", ex["ja"], ex["en"]
    needed = {language: {target: {"ja": plain(ja), "en": en}
                         for target, (record, field, ja, en) in targets.items() if not record.get(field, {}).get(language)}
              for language in LANGUAGES}
    missing = sum(map(len, needed.values()))
    print(f"日本語例文 {len(targets)}件、追加翻訳 {missing}件")
    if not args.apply or not missing:
        return
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit("GEMINI_API_KEY が設定されていません")
    CACHE.mkdir(parents=True, exist_ok=True)

    def one_language(entry):
        language, rows = entry
        results = {}
        pairs = list(rows.items())
        for start in range(0, len(pairs), 30):
            batch = dict(pairs[start:start+30])
            digest = hashlib.sha256(json.dumps(batch, ensure_ascii=False).encode()).hexdigest()
            file = CACHE / f"{language}-{digest}.json"
            if not file.exists():
                file.write_text(json.dumps(translate(language, batch, api_key), ensure_ascii=False), encoding="utf-8")
            results.update(read(file))
        return language, results

    with ThreadPoolExecutor(max_workers=3) as workers:
        for language, data in workers.map(one_language, needed.items()):
            for target, value in data.items():
                record, field, _, _ = targets[target]
                record.setdefault(field, {})[language] = value
            print(f"{language} {len(data)}件")
    for file, entries in ((vocab_path, vocab), (grammar_path, grammar)):
        temporary = file.with_suffix(".json.pending")
        temporary.write_text(json.dumps(entries, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        temporary.replace(file)


if __name__ == "__main__":
    main()

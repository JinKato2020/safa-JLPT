"""上級辞書の日英短文の下書きを作る。10言語訳は扱わない。"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from build_upper_dictionary import MASTER, ROOT, plain, read
from check_upper_example_vocabulary import VocabularyLevels

# Google の料金表で入力・出力が無料、有料枠がないモデルに固定。
MODEL = "gemma-4-31b-it"
URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
CACHE = ROOT / "scratchpad" / "upper-dictionary-short-examples"
STYLE = """日本語教材の編集者として、自然で独自の短い日本語と忠実な英訳を作る。
日本語はふりがななし。英訳は文の主語・時制・丁寧さに合わせる。文脈から意味が分かる
一文にし、辞書の定義の言い換え、同じ場面・構文の連発、語を引用しただけの文を避ける。
12〜21字前後が目安。文型の対比や条件を示す場合は必要なぶん長くてよい。
例文の見出し・文型以外の語は指定級以下の基本語を使う。N2ではN1専用語を避ける。
JSON配列だけを返す。各行の n は入力の番号。英語は ASCII ダブルクォートで囲むJSON文字列。
target は日本語文に実在する見出しの活用部分・文型を正確に抜き出す。"""
INSTRUCTIONS = {
    "vocab": """指定の読み・語義（特に接辞・同形異義語）に限り、実用的な用例を1つ。
表記は見出しに合わせる。各行の形式は {"n":1,"ja":"…","en":"…","target":"…"}。""",
    "grammar": """各文型につき3文。原例は意味を理解する参考とし、短く書き直してもよい。
同じ構文に単語を入れ替えただけの3文にしない。接続、話者の意図、場面を変え、
類似文型を混ぜない。「が早いか」のような文型では前後の動作を省略しない。
例文ごとに見出しの meaning から文脈に合う英語の意味を選び、その部分を sense にそのまま記す。
en はその意味が伝わる自然な全文訳にし、別の語義を混ぜない。
各行 {"n":1,"examples":[{"ja":"…","en":"…","target":"…","sense":"…","pattern":"用法・場面を数語で"},…]}。""",
}


def grammar_sense_exists(example, meaning):
    sense = example.get("sense")
    return isinstance(sense, str) and bool(sense.strip()) and sense in plain(meaning)


def request_json(prompt, key):
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.35, "maxOutputTokens": 14000}}
    req = Request(URL, data=json.dumps(body).encode(), headers={
        "Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(3):
        try:
            with urlopen(req, timeout=100) as res:
                parts = json.load(res)["candidates"][0]["content"]["parts"]
            s = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
            return json.loads(s.removeprefix("```json").removeprefix("```").removesuffix("```").strip())
        except HTTPError as error:
            if error.code not in (500, 503) or attempt == 2:
                raise
            time.sleep(5 * (attempt + 1))
        except TimeoutError:
            if attempt == 2:
                raise


def create(kind, size, level, workers, max_batches):
    key = os.environ["GEMINI_API_KEY"]
    entries = read(MASTER / ({"vocab": "語彙", "grammar": "文法"}[kind] + "_N5-N1.json"))
    curated = read(HERE / f"upper_{kind}_examples.json")
    if kind == "grammar":
        entries = [{**row, "exampleJa": group.get("baseJa", row["exampleJa"])}
                   for row in entries if not (group := curated.get(row["id"], {})).get("extra")]
        curated = {}
    fields = ("word", "reading", "meaning") if kind == "vocab" else ("point", "meaning", "exampleJa")
    meanings = {row["id"]: row["meaning"] for row in entries}
    levels = VocabularyLevels()
    CACHE.mkdir(exist_ok=True, parents=True)
    previous = {target for path in CACHE.glob(f"{kind}-*.json")
                for target, examples in read(path).items()
                if target in meanings and all(e["target"] in e["ja"] and
                       (kind != "grammar" or grammar_sense_exists(e, meanings[target])) and
                       (target.startswith("n1-") or not levels.n1_terms(e["ja"], target=e["target"]))
                       for e in examples)}
    rows = [row for row in entries if row["level"] == level and row["id"] not in curated
            and row["id"] not in previous]

    def one_batch(batch):
        inputs = [{"n": i, "level": level, **{f: plain(row[f]) for f in fields}}
                  for i, row in enumerate(batch)]
        prompt = STYLE + INSTRUCTIONS[kind] + "\n" + json.dumps(inputs, ensure_ascii=False)
        digest = hashlib.sha256((MODEL + prompt).encode()).hexdigest()[:20]
        output = CACHE / f"{kind}-{digest}.json"
        if output.is_file():
            return
        result = request_json(prompt, key)
        if not isinstance(result, list) or sorted(r["n"] for r in result) != list(range(len(batch))):
            raise ValueError("入力IDと生成結果が一致しません")
        records = {}
        for item in result:
            source = batch[item["n"]]
            target = source["id"]
            examples = [item] if kind == "vocab" else item["examples"]
            if len(examples) != (1 if kind == "vocab" else 3):
                raise ValueError(f"例文の件数が不正です {target}")
            if kind == "grammar" and any(not grammar_sense_exists(ex, source["meaning"]) for ex in examples):
                raise ValueError(f"選んだ英語の語義が文法正本にありません {target}")
            records[target] = [{k: v for k, v in ex.items() if k in ("ja", "en", "target", "pattern", "sense")}
                               for ex in examples]
        pending = output.with_suffix(".tmp")
        pending.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
        pending.replace(output)
        print(f"{kind} {level} 下書き保存 {len(records)}件", flush=True)

    batches = [rows[start:start + size] for start in range(0, len(rows), size)][:max_batches]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for start in range(0, len(batches), workers):
            futures = [pool.submit(one_batch, batch) for batch in batches[start:start + workers]]
            for future in futures:
                try:
                    future.result()
                except ValueError as error:
                    print(f"要再生成 {error}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=INSTRUCTIONS)
    parser.add_argument("--batch-size", type=int)
    parser.add_argument("--level", required=True, choices=("N2", "N1"))
    parser.add_argument("--workers", type=int, choices=(1, 2, 3), default=1)
    parser.add_argument("--max-batches", type=int)
    args = parser.parse_args()
    create(args.kind, args.batch_size or (12 if args.kind == "grammar" else 36),
           args.level, args.workers, args.max_batches)

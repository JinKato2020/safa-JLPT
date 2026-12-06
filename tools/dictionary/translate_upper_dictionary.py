"""N1・N2の辞書を英語から確認し、言語ごとに下位級と同じ手順で翻訳する。"""

import argparse
from collections import Counter, defaultdict, deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from threading import Lock
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_upper_dictionary import EDITORIAL, OUTPUT, ROOT, kana, plain, read
from trans_dict_lang import INSTR as LOWER_INSTRUCTIONS
from trans_grammar_extra import LANG_NAME

LANGUAGES = {"en": "English", **LANG_NAME, "zh2": "Traditional Chinese as used in Taiwan"}
LANGUAGE_ORDER = ("en", "ne", "id", "vi", "my", "ko", "zh", "zh2", "bn", "th", "hi")
LEXICON = ROOT / "content" / "lexicon"
CACHE = ROOT / "scratchpad" / "upper-dictionary-gemma4.sqlite3"
MODELS = ("gemma-4-26b-a4b-it", "gemma-4-31b-it")
GEMINI_MODEL = "gemini-3.5-flash-lite"
FREE_KEY_NAME = "GEMINI_DICTIONARY_FREE_API_KEY"
LOWER_CORPUS = {
    "vocab": "meaning", "kanji": "meaning", "grammar": "meaning", "kanji example": "kanjigloss",
    "vocab example": "vocab_ex", "grammar example": "grammar_ex",
}
SCRIPTS = {
    "ne": r"[\u0900-\u097f]", "hi": r"[\u0900-\u097f]", "bn": r"[\u0980-\u09ff]",
    "ko": r"[\uac00-\ud7af]", "my": r"[\u1000-\u109f]", "th": r"[\u0e00-\u0e7f]",
    "zh": r"[\u3400-\u9fff]", "zh2": r"[\u3400-\u9fff]",
}
NEPALI_FOREIGN_SCRIPT = re.compile(
    r"(?<=[\u0900-\u097f])[a-z]|[a-z](?=[\u0900-\u097f])"
    r"|[\u0370-\u052f\u0980-\u11ff\uac00-\ud7a3\ufffd]"
)
SCRIPT_GROUPS = re.compile(
    r"(?P<greek>[\u0370-\u03ff]+)|(?P<cyrillic>[\u0400-\u052f]+)"
    r"|(?P<hebrew>[\u0590-\u05ff]+)|(?P<arabic>[\u0600-\u06ff]+)"
    r"|(?P<devanagari>[\u0900-\u0963\u0966-\u097f]+)|(?P<bengali>[\u0980-\u09ff]+)"
    r"|(?P<indic>[\u0a00-\u0dff]+)|(?P<thai>[\u0e00-\u0e7f]+)|(?P<lao>[\u0e80-\u0eff]+)"
    r"|(?P<burmese>[\u1000-\u109f]+)|(?P<korean>[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]+)"
)
LANGUAGE_SCRIPT = {
    "ne": "devanagari", "hi": "devanagari", "bn": "bengali",
    "th": "thai", "my": "burmese", "ko": "korean",
}
RULES = {
    "vocab": "Translate the English senses for the Japanese headword and its reading. Keep each sense. "
             "Do not add unrelated senses or repeat the headword as an extra definition.",
    "vocab example": "Translate the Japanese sentences. Use the English sentence only to clarify the sense.",
    "kanji": "Translate the character's core English meanings. Use glosses fit for a concise learner dictionary.",
    "kanji example": "Translate the English gloss for this Japanese example word and reading.",
    "grammar": "Translate the meaning and nuance. Preserve the Japanese grammar expression and any Japanese examples.",
    "grammar example": "Translate the Japanese sentences faithfully. Preserve the nuance expressed by the grammar.",
    "lesson": "Translate the Japanese usage explanation. Keep quoted Japanese patterns intact. "
              "Use the English only as a sense hint. Do not add the English explanation as another sentence.",
}


@dataclass(frozen=True)
class Entry:
    level: str
    kind: str
    key: str
    path: Path
    ja: str
    en: str


class RateLimit:
    def __init__(self, models, paid=False):
        self.lock = Lock()
        self.recent = {model: deque() for model in models}
        self.pause_until = 0
        self.paid = paid
        if paid:
            self.rpm, self.tpm = 180, 900000
        else:
            self.rpm, self.tpm = (13, 200000) if models == (GEMINI_MODEL,) else (26, 13000)
        self.input_tokens = self.output_tokens = 0

    def record_usage(self, usage):
        if self.paid:
            with self.lock:
                self.input_tokens += usage.get("promptTokenCount", 0)
                self.output_tokens += usage.get("candidatesTokenCount", 0) + usage.get("thoughtsTokenCount", 0)

    def acquire(self, prompt):
        # GeminiのTPMは入力が対象。数字・日本語を含むため、文字数から余裕を持って見積もる。
        ascii_count = sum(char.isascii() for char in prompt)
        tokens = 32 + ascii_count // 3 + (len(prompt) - ascii_count) * 5 // 4
        if tokens > min(self.tpm, 16000):
            raise ValueError("1回の入力が無料枠の上限を超えます")
        while True:
            with self.lock:
                now = time.monotonic()
                if now >= self.pause_until:
                    for model, history in self.recent.items():
                        while history and now - history[0][0] >= 61:
                            history.popleft()
                        if len(history) < self.rpm and tokens + sum(cost for _, cost in history) <= self.tpm:
                            history.append((now, tokens))
                            return model
                wait = max(1, min(30, self.pause_until - now))
            time.sleep(wait)

    def pause_for_daily_reset(self):
        local = datetime.now(ZoneInfo("America/Los_Angeles"))
        tomorrow = local.date() + timedelta(days=1)
        reset = datetime.combine(tomorrow, datetime.min.time(), local.tzinfo) + timedelta(minutes=2)
        delay = (reset.astimezone(timezone.utc) - local.astimezone(timezone.utc)).total_seconds()
        with self.lock:
            now = time.monotonic()
            if self.pause_until <= now:
                self.pause_until = now + delay
                print(f"無料枠の1日分を使用済み。日本時間 {reset.astimezone(ZoneInfo('Asia/Tokyo')):%m/%d %H:%M} から続行します。",
                      flush=True)


def lexicon_path(kind, level):
    return LEXICON / f"{kind}_{level}.json"


def entries():
    data = read(OUTPUT)
    lessons = read(EDITORIAL / "upper_grammar_lessons.json")
    items = []
    seen_glosses = set()
    for level in ("N2", "N1"):
        meaning = lexicon_path("meaning", level)
        examples = lexicon_path("example", level)
        glosses = lexicon_path("kanjigloss", level)
        usage = EDITORIAL / f"upper_grammar_usage_{level}.json"
        for item in data["vocab"]:
            if item["level"] != level:
                continue
            key = item["id"]
            source = data["examples"][key]
            items.append(Entry(level, "vocab", key, meaning, f'{item["word"]}（{item["reading"]}）', item["meaning"]))
            items.append(Entry(level, "vocab example", key, examples, plain(source["ja"]), source["en"]))
        for item in data["kanji"]:
            if item["level"] != level:
                continue
            char = item["char"]
            items.append(Entry(level, "kanji", char, meaning, char, item["meaning"]))
            for readings in data["kanjiExamples"].get(item["id"], {}).values():
                for ex in readings.values():
                    key = f'{ex["word"]}|{ex["reading"]}'
                    if key not in seen_glosses and ex.get("gloss"):
                        items.append(Entry(level, "kanji example", key, glosses, key, ex["gloss"]))
                        seen_glosses.add(key)
        for item in data["grammar"]:
            if item["level"] != level:
                continue
            key = item["id"]
            source = data["grammarExamples"][key]
            lesson = lessons[key]
            items.append(Entry(level, "grammar", key, meaning, item["point"], item["meaning"]))
            items.append(Entry(level, "grammar example", key, examples, plain(item["exampleJa"]), item["exampleEn"]))
            for index, ex in enumerate(source["extra"], 1):
                items.append(Entry(level, "grammar example", f"{key}:{index}", examples, plain(ex["ja"]), ex["en"]))
            items.append(Entry(level, "lesson", key, usage, lesson["usage"], lesson["usageEn"]))
    return data, items


def load_sources(targets):
    return {path: read(path) if path.exists() else {"kind": "kanjigloss", "level": path.stem[-2:],
              "schema": 1, "items": {}} for path in {entry.path for entry in targets}}


def translations(entry, files):
    data = files[entry.path]
    return data.get("items", data).get(entry.key, {})


def embedded_examples(data):
    entries = {key: item.get("tr", {}) for key, item in data["examples"].items()}
    for key, item in data["grammarExamples"].items():
        entries[key] = item.get("baseTr", {})
        for index, ex in enumerate(item["extra"], 1):
            entries[f"{key}:{index}"] = ex.get("tr", {})
    return entries


def available(entry, language, files, embedded):
    if language == "en":
        return entry.en.strip()
    return translations(entry, files).get(language) or (
        entry.path.stem.startswith("example") and embedded.get(entry.key, {}).get(language)
    )


def counts(targets, files, embedded, languages):
    total = Counter((entry.level, entry.kind) for entry in targets)
    for (level, kind), size in sorted(total.items()):
        group = [entry for entry in targets if (entry.level, entry.kind) == (level, kind)]
        complete = sum(all(available(entry, lang, files, embedded) for lang in languages) for entry in group)
        missing = sum(not available(entry, lang, files, embedded) for entry in group for lang in languages)
        print(f"{level} {kind:16} {complete:5}/{size:<5} 完了　未訳 {missing}", flush=True)


def reuse_kanji_glosses(entries, files):
    # 読みが同じでも語義が異なることがあるため、表記・読み・英語語義がそろう既存の訳だけを使う。
    lower = {}
    for level in ("N3", "N4", "N5"):
        lower.update(read(lexicon_path("meaning", level))["items"])
    vocabulary = read(ROOT / "src/data/shared/vocab.json")

    def normalized(word, reading, gloss):
        return word, kana(reading), " ".join(gloss.lower().strip(" .").split())

    candidates = defaultdict(list)
    for row in vocabulary:
        if row["id"] in lower:
            key = normalized(row["word"], row["reading"], row["meaning"])
            candidates[key].append(lower[row["id"]])
    translated = {}
    for entry in entries:
        if entry.kind != "kanji example":
            continue
        word, reading = entry.key.split("|")
        matches = candidates[normalized(word, reading, entry.en)]
        if len(matches) == 1:
            translated.update({cache_key(lang, entry): value for lang, value in matches[0].items() if lang in LANGUAGES})
    write_translations(entries, LANGUAGES, files, {}, translated)


def write_translations(entries, languages, files, embedded, drafts, model=MODELS[0]):
    changed = set()
    written = 0
    for entry in entries:
        for lang in languages:
            draft = drafts.get(cache_key(lang, entry, model))
            if available(entry, lang, files, embedded) or not check(lang, entry, draft):
                continue
            document = files[entry.path]
            document.get("items", document).setdefault(entry.key, {})[lang] = draft
            changed.add(entry.path)
            written += 1
    for path in sorted(changed):
        document = files[path]
        if "items" in document:
            document["languages"] = sorted({lang for item in document["items"].values() for lang in item})
        save(path, document)
    print(f"{written}件を辞書に登録", flush=True)


def lesson_quotes(text):
    return re.findall(r"「[^」]+」|『[^』]+』", text)


def translation_prompt(lang, kind, rows, model, protect_quotes):
    numbered = {str(index): [entry.ja, entry.en] for index, entry in enumerate(rows, 1)}
    if model == GEMINI_MODEL:
        source = LOWER_CORPUS.get(kind)
        language = LANGUAGES[lang]
        instruction = LOWER_INSTRUCTIONS[source].replace("{L}", language) if source else (
            f"Write each Japanese teaching note in fluent, natural {language}. Translate every explanatory "
            f"clause into {language}, including the clauses surrounding any quoted examples. "
            "Only the Japanese example expressions inside Japanese quotation marks should stay in Japanese. "
            "Use the English only to resolve ambiguities. Do not return the Japanese source sentence."
        )
        if kind == "grammar":
            instruction += " Keep the Japanese patterns if they are necessary to explain the grammar."
        if lang == "ne":
            instruction += " Write Nepali words fully in Devanagari. Keep intentional Japanese examples and acronyms."
        if lang in LANGUAGE_SCRIPT:
            instruction += (
                f" Write words in the standard script for {language}. Use no other scripts in the translated text."
                " Keep exact quoted Japanese examples, and use Latin only for proper names, codes, or acronyms when needed."
            )
        if lang in ("id", "vi") and kind in ("vocab", "kanji", "kanji example"):
            instruction += " If a loanword has the same spelling as in English, add a short explanatory gloss in the target language."
        if protect_quotes:
            instruction += " Copy each [JP1], [JP2], etc. unchanged at its corresponding position."
            for value in numbered.values():
                ids = iter(range(1, len(lesson_quotes(value[0])) + 1))
                value[0] = re.sub(r"「[^」]+」|『[^』]+』", lambda _: f"[JP{next(ids)}]", value[0])
        lines = (f"{index}. {ja}  (EN: {en})" for index, (ja, en) in numbered.items())
        return (
            instruction + " Preserve meaning, negation, agency, modality and quantities. "
            "Return only a JSON object mapping each item number to one translated string.\n\n"
            + "\n".join(lines), numbered
        )
    prompt = (
        f"Translate this Japanese learning dictionary into natural {LANGUAGES[lang]}. {RULES[kind]} "
        "Preserve negation, agency, modality, quantities, and all distinctions between senses. "
        "Each entry is [Japanese, English]. No transliterations, citations or extra explanation. "
        "Return a JSON object mapping every input number to exactly one nonempty translated string. "
        "Keep the input numbers in order.\n" + json.dumps(numbered, ensure_ascii=False)
    )
    return prompt, numbered


def request_translations(lang, kind, rows, key, limits, model, protect_quotes=False):
    prompt, numbered = translation_prompt(lang, kind, rows, model, protect_quotes)
    body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {
        "temperature": 0.2 if model == GEMINI_MODEL else 0.1,
        "thinkingConfig": {"thinkingLevel": "minimal"}, "maxOutputTokens": 8192,
    }}
    if model == GEMINI_MODEL:
        body["generationConfig"]["responseMimeType"] = "application/json"
    attempt = 0
    while True:
        provider_model = limits.acquire(prompt)
        request = Request(f"https://generativelanguage.googleapis.com/v1beta/models/{provider_model}:generateContent",
                          data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                          headers={"Content-Type": "application/json", "x-goog-api-key": key})
        try:
            with urlopen(request, timeout=120) as response:
                result = json.load(response)
            limits.record_usage(result.get("usageMetadata", {}))
            break
        except HTTPError as error:
            if error.code == 429 and model == GEMINI_MODEL and not limits.paid:
                payload = error.read().decode("utf-8", errors="replace")
                if re.search(r"per.?day|requests/day", payload, re.IGNORECASE):
                    limits.pause_for_daily_reset()
                    continue
            if attempt == 3 or error.code not in (429, 500, 502, 503, 504):
                raise RuntimeError(f"{provider_model} HTTP {error.code}") from None
            retry = error.headers.get("Retry-After", "")
            time.sleep(max(int(retry) if retry.isdigit() else 0, (4 if error.code == 429 else 2) ** (attempt + 1)))
        except (TimeoutError, URLError):
            if attempt == 3:
                raise RuntimeError(f"{provider_model}への接続がタイムアウトしました") from None
            time.sleep(2 ** attempt)
        attempt += 1
    candidate = (result.get("candidates") or [{}])[0]
    raw = "".join(part.get("text", "") for part in candidate.get("content", {}).get("parts", [])
                  if not part.get("thought")).strip()
    raw = re.sub(r"^\x60{3}(?:json)?\s*|\s*\x60{3}$", "", raw)
    if candidate.get("finishReason") != "STOP":
        raise ValueError("応答が途中で終了しました")
    parsed = json.loads(raw)
    if not isinstance(parsed, dict) or parsed.keys() != numbered.keys():
        raise ValueError("応答の番号が一致しません")
    values = [parsed[index] for index in numbered]
    if protect_quotes:
        for index, (entry, value) in enumerate(zip(rows, values, strict=True)):
            quotes = lesson_quotes(entry.ja)
            tags = [f"[JP{number}]" for number in range(1, len(quotes) + 1)]
            if not isinstance(value, str) or any(value.count(tag) != 1 for tag in tags):
                values[index] = None
                continue
            for tag, quote in zip(tags, quotes, strict=True):
                value = value.replace(tag, quote)
            values[index] = value
    return values


def unexpected_script(lang, entry, value):
    if re.search(r"\ufffd|\[JP\d+\]|</?[a-z][^<>]*>", value, re.IGNORECASE):
        return True
    if lang == "my" and re.search(r"(?:^|[\s၊။(])\u1031", value):
        return True
    expected = LANGUAGE_SCRIPT.get(lang)
    return any(
        match.lastgroup != expected and match[0] not in entry.ja and match[0] not in entry.en
        for match in SCRIPT_GROUPS.finditer(value)
    )


def missing_japanese_quotes(entry, value):
    return entry.kind == "lesson" and any(quote[1:-1] not in value for quote in lesson_quotes(entry.ja))


def check(lang, entry, value):
    return (
        isinstance(value, str) and bool(value.strip()) and value.strip() != entry.en.strip()
        and (lang not in SCRIPTS or re.search(SCRIPTS[lang], value))
        and (lang != "ne" or not NEPALI_FOREIGN_SCRIPT.search(value))
        and not unexpected_script(lang, entry, value)
        and not missing_japanese_quotes(entry, value)
        and not re.search(r"[\r\n]", value)
    )


def cache_key(lang, entry, model=MODELS[0]):
    # 原文・英語の語義・訳先を含め、同じ字でも原文が変われば以前の訳は再利用しない。
    source = [model, lang, RULES[entry.kind], entry.key, entry.ja, entry.en]
    if model == GEMINI_MODEL and entry.kind == "lesson":
        source.append("translate-explanatory-clauses")
    return hashlib.sha256(json.dumps(source, ensure_ascii=False).encode("utf-8")).hexdigest()


def cache_store(values):
    with sqlite3.connect(CACHE, timeout=45) as database:
        database.executemany("INSERT OR REPLACE INTO drafts VALUES (?, ?)", values)


def cache_load(create):
    if not create and not CACHE.is_file():
        return {}
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(CACHE, timeout=45) as database:
        database.execute("CREATE TABLE IF NOT EXISTS drafts (key TEXT PRIMARY KEY, text TEXT NOT NULL)")
        return dict(database.execute("SELECT key, text FROM drafts"))


def save(path, data):
    stage = path.with_suffix(".pending")
    stage.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    stage.replace(path)


def translate_batch(lang, kind, rows, key, limits, model):
    protect_quotes = kind == "lesson" and model == GEMINI_MODEL
    try:
        values = request_translations(lang, kind, rows, key, limits, model, protect_quotes=protect_quotes)
        unresolved = []
        accepted = []
        for entry, value in zip(rows, values, strict=True):
            if check(lang, entry, value):
                accepted.append((cache_key(lang, entry, model), value.strip()))
            else:
                unresolved.append(entry)
        cache_store(accepted)
    except ValueError:
        unresolved = rows
    if len(rows) == 1:
        if unresolved and protect_quotes and lesson_quotes(rows[0].ja):
            entry = rows[0]
            try:
                [value] = request_translations(lang, kind, rows, key, limits, model)
                if check(lang, entry, value):
                    cache_store([(cache_key(lang, entry, model), value.strip())])
                    return 0
            except ValueError:
                pass
        return len(unresolved)
    if unresolved == rows:
        middle = len(rows) // 2
        return (translate_batch(lang, kind, rows[:middle], key, limits, model)
                + translate_batch(lang, kind, rows[middle:], key, limits, model))
    return sum(translate_batch(lang, kind, [entry], key, limits, model) for entry in unresolved)


def traditional_text(entry, simplified, converter):
    # 引用符が訳文で変わっていても、日本語の用例そのものは中国語に変換しない。
    quotes = {quote[1:-1] for quote in lesson_quotes(entry.ja)}
    if not quotes:
        return converter.convert(simplified)
    pattern = "|".join(re.escape(quote) for quote in sorted(quotes, key=lambda quote: (-len(quote), quote)))
    parts = re.split(f"({pattern})", simplified)
    return "".join(part if index % 2 else converter.convert(part) for index, part in enumerate(parts))


def traditional_drafts(targets, files, embedded, drafts, model):
    from opencc import OpenCC

    converter = OpenCC("s2twp")
    result = {}
    for entry in targets:
        if available(entry, "zh2", files, embedded):
            continue
        simplified = available(entry, "zh", files, embedded) or drafts.get(cache_key("zh", entry, model))
        if simplified:
            result[cache_key("zh2", entry, model)] = traditional_text(entry, simplified, converter)
    return result


def fetch_language(lang, targets, files, embedded, drafts, args, key, limits, model):
    pending = defaultdict(list)
    for entry in targets:
        if not available(entry, lang, files, embedded) and not check(
            lang, entry, drafts.get(cache_key(lang, entry, model))
        ):
            pending[entry.kind].append(entry)
    batches = []
    for kind, rows in pending.items():
        selected = rows[:args.sample] if args.sample else rows
        size = min(args.batch_size, 72) if kind == "lesson" else args.batch_size
        batches.extend((kind, selected[start:start + size]) for start in range(0, len(selected), size))
    print(f"{lang} {sum(len(rows) for _, rows in batches)}件を取得", flush=True)
    rows_done = unresolved = 0
    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        jobs = {executor.submit(translate_batch, lang, kind, rows, key, limits, model): (kind, len(rows))
                for kind, rows in batches}
        for done, job in enumerate(as_completed(jobs), 1):
            kind, size = jobs[job]
            try:
                rejected = job.result()
            except RuntimeError as error:
                print(f"{lang} {kind}: {error}", flush=True)
                rejected = size
            rows_done += size - rejected
            unresolved += rejected
            if done % 10 == 0 or done == len(jobs):
                print(f"{lang} {done}/{len(jobs)} 回、下訳 {rows_done}、未取得 {unresolved}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true", help="言語ごとに下訳を取得。既定は無料枠")
    parser.add_argument("--paid", action="store_true", help="指定した言語の未取得分を有料枠で取得")
    parser.add_argument("--paid-nepali", action="store_true", help="有料枠でネパール語のみ取得")
    parser.add_argument("--engine", choices=("gemini", "gemma"), default="gemini")
    parser.add_argument("--sample", type=int, default=0)
    parser.add_argument("--lang", choices=LANGUAGES, action="append")
    parser.add_argument("--kind", choices=RULES, action="append")
    parser.add_argument("--level", choices=("N1", "N2"), action="append")
    parser.add_argument("--id", action="append", help="語彙・文法ID、漢字、または例語|読み")
    parser.add_argument("--inspect", action="store_true", help="指定した項目の原文と下訳を表示")
    parser.add_argument("--write", action="store_true", help="確認した範囲の下訳をアプリの辞書に登録")
    parser.add_argument("--reuse-kanji-glosses", action="store_true", help="読みと語義が一致する既存の訳を再利用")
    parser.add_argument("--batch-size", type=int, default=40)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    if args.batch_size < 1 or args.workers < 1 or args.sample < 0:
        parser.error("バッチサイズ・並行数・サンプル数を確認してください")
    if args.paid_nepali and (not args.fetch or args.lang != ["ne"] or args.engine != "gemini"):
        parser.error("--paid-nepali は --fetch --lang ne と一緒に使用してください")
    if args.paid and (not args.fetch or not args.lang or args.engine != "gemini"):
        parser.error("--paid は --fetch --lang <言語> と一緒に使用してください")
    paid = args.paid or args.paid_nepali
    data, targets = entries()
    files = load_sources(targets)
    embedded = embedded_examples(data)
    languages = [lang for lang in LANGUAGE_ORDER if not args.lang or lang in args.lang]
    targets = [entry for entry in targets if (not args.kind or entry.kind in args.kind)
               and (not args.level or entry.level in args.level)
               and (not args.id or entry.key in args.id)]
    if args.reuse_kanji_glosses:
        reuse_kanji_glosses(targets, files)
    counts(targets, files, embedded, languages)
    english_missing = [entry for entry in targets if not entry.en.strip()]
    print(f"英語の登録 {len(targets) - len(english_missing)}/{len(targets)}件", flush=True)
    if english_missing and args.fetch:
        raise SystemExit("先に英訳を確認してください: " + ", ".join(entry.key for entry in english_missing))
    extra = [lang for lang in languages if lang != "en"]
    model = GEMINI_MODEL if args.engine == "gemini" else MODELS[0]
    drafts = cache_load(args.fetch and bool(extra)) if extra else {}
    missing = [(lang, entry) for lang in extra for entry in targets if not available(entry, lang, files, embedded)]
    cached = sum(bool(check(lang, entry, drafts.get(cache_key(lang, entry, model)))) for lang, entry in missing)
    if extra:
        print(f"下訳済み {cached}　下訳待ち {len(missing) - cached}", flush=True)
    if args.inspect:
        for entry in targets:
            print(json.dumps({
                "kind": entry.kind, "id": entry.key, "ja": entry.ja, "en": entry.en,
                "drafts": {lang: drafts[cache_key(lang, entry, model)] for lang in extra
                           if cache_key(lang, entry, model) in drafts},
            }, ensure_ascii=False))
    if not args.fetch:
        if args.write:
            if "zh2" in extra and model == GEMINI_MODEL:
                drafts.update(traditional_drafts(targets, files, embedded, drafts, model))
            write_translations(targets, extra, files, embedded, drafts, model)
        return
    key_name = FREE_KEY_NAME if model == GEMINI_MODEL and not paid else "GEMINI_API_KEY"
    key = os.environ.get(key_name)
    limits = RateLimit((GEMINI_MODEL,) if model == GEMINI_MODEL else MODELS, paid=paid)
    for lang in extra:
        if lang == "zh2" and model == GEMINI_MODEL:
            converted = traditional_drafts(targets, files, embedded, drafts, model)
            cache_store(converted.items())
        elif any(target_lang == lang and not check(lang, entry, drafts.get(cache_key(lang, entry, model)))
                 for target_lang, entry in missing):
            if not key:
                raise SystemExit(f"{key_name} が設定されていません")
            previous = limits.input_tokens, limits.output_tokens
            try:
                fetch_language(lang, targets, files, embedded, drafts, args, key, limits, model)
            finally:
                if paid:
                    input_tokens = limits.input_tokens - previous[0]
                    output_tokens = limits.output_tokens - previous[1]
                    cost = (input_tokens * 0.30 + output_tokens * 2.50) / 1_000_000
                    print(f"{lang} 有料枠の実測 入力 {input_tokens} tokens / 出力 {output_tokens} tokens"
                          f" / 概算 USD {cost:.4f}", flush=True)
        # 長時間の取得中に編集された既存訳を登録直前に読み直す。
        files = load_sources(targets)
        drafts = cache_load(False)
        remaining = sum(
            not available(entry, lang, files, embedded)
            and not check(lang, entry, drafts.get(cache_key(lang, entry, model)))
            for entry in targets
        )
        if args.sample:
            print(f"{lang} 試訳後の残り {remaining}件", flush=True)
        elif remaining:
            raise SystemExit(f"{lang}: 未取得の訳 {remaining}件。取得済みの訳から再開できます。")
        elif args.write:
            write_translations(targets, (lang,), files, embedded, drafts, model)
            counts(targets, files, embedded, (lang,))


if __name__ == "__main__":
    main()

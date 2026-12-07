"""読解本文に、語彙と漢字の級を両方満たすふりがなを生成する。"""
import argparse
from collections import Counter
from functools import lru_cache
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'data-build'))
from gen_furigana import kata2hira, tagger

MASTER = ROOT / '問題' / '正本リスト'
OUTPUT = ROOT / 'content' / 'lexicon' / 'readingRuby.json'
KANJI = re.compile(r'[一-鿿㐀-䶿々〆〇ヶ]')
KANA = re.compile(r'[ぁ-ゖー]+')
INLINE = re.compile(r'([一-鿿㐀-䶿々〆〇ヶ]+)[（(]([ぁ-ゖー]+)[）)]|([ァ-ヴーヵヶ・]+)[（(][ぁ-んァ-ヴー]+[）)]')
VOICE = dict(zip('かきくけこさしすせそたちつてとはひふへほ', 'がぎぐげござじずぜぞだぢづでどばびぶべぼ'))
SEMI_VOICE = dict(zip('はひふへほ', 'ぱぴぷぺぽ'))
COMPOUND_SPLITS = {
    ('融通', 'ゆうずう'): ('ゆう', 'ずう'),
    ('締切', 'しめきり'): ('しめ', 'きり'),
    ('乗換', 'のりかえ'): ('のり', 'かえ'),
    ('控室', 'ひかえしつ'): ('ひかえ', 'しつ'),
    ('目盛', 'めもり'): ('め', 'もり'),
    ('取扱', 'とりあつかい'): ('とり', 'あつかい'),
    ('植木', 'うえき'): ('うえ', 'き'),
    ('宛名', 'あてな'): ('あて', 'な'),
    ('物置', 'ものおき'): ('もの', 'おき'),
    ('手当', 'てあて'): ('て', 'あて'),
    ('芝生', 'しばふ'): ('しば', 'ふ'),
}
INFLECTED_READINGS = {
    '開い': {'あい': ('開く', 'あく'), 'ひらい': ('開く', 'ひらく')},
    '開き': {'あき': ('開く', 'あく'), 'ひらき': ('開く', 'ひらく')},
    '入れ': {'はいれ': ('入る', 'はいる'), 'いれ': ('入れる', 'いれる')},
    '入れる': {'はいれる': ('入る', 'はいる'), 'いれる': ('入れる', 'いれる')},
    '入っ': {'はいっ': ('入る', 'はいる')},
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def separate_inline_ruby(text):
    bare, hints = [], {}
    end = offset = 0
    for match in INLINE.finditer(text):
        prefix = text[end:match.start()]
        word = match[1] or match[3]
        start = offset + len(prefix)
        offset = start + len(word)
        bare.extend((prefix, word))
        if match[1]:
            hints[(start, offset)] = match[2]
        end = match.end()
    return ''.join(bare) + text[end:], hints


def variants(reading):
    yield reading
    for table in (VOICE, SEMI_VOICE):
        if reading[0] in table:
            yield table[reading[0]] + reading[1:]
    if len(reading) > 1 and reading[-1] in 'くきつち':
        yield reading[:-1] + 'っ'
        if reading[0] in VOICE:
            yield VOICE[reading[0]] + reading[1:-1] + 'っ'


def authored_reading(word, hints):
    """元のルビをすべての漢字について確かめられる場合だけ、語の読みを組み立てる。"""
    by_start = {start: (end, reading) for (start, end), reading in hints.items()}
    offset, parts = 0, []
    while offset < len(word):
        if offset in by_start:
            offset, reading = by_start[offset]
            parts.append(reading)
        elif KANJI.fullmatch(word[offset]):
            return ''
        else:
            parts.append(kata2hira(word[offset]))
            offset += 1
    return ''.join(parts)


class ReadingRuby:
    def __init__(self):
        self.words, self.variants, self.kanji, self.readings = {}, {}, {}, {}
        for row in read(MASTER / '語彙_N5-N1.json'):
            pair = row['word'], kata2hira(row['reading'])
            grade = int(row['level'][1])
            self.words[pair] = max(self.words.get(pair, 0), grade)
            glyphs = ''.join(KANJI.findall(pair[0]))
            if glyphs:
                variant = glyphs, pair[1]
                self.variants[variant] = max(self.variants.get(variant, 0), grade)
            if re.fullmatch(r'[月火水木金土日]曜日', pair[0]) and pair[1].endswith('び'):
                self.words[pair[0][:-1], pair[1][:-1]] = grade
        for row in read(MASTER / '漢字_N5-N1.json'):
            char = row['char']
            self.kanji[char] = max(self.kanji.get(char, 0), int(row['level'][1]))
            readings = self.readings.setdefault(char, set())
            for raw in re.split(r'[、,／/ ]+', (row['on'] or '') + '、' + (row['kun'] or '')):
                reading = kata2hira(raw.strip('-〜～').split('.', 1)[0])
                if KANA.fullmatch(reading):
                    readings.update(variants(reading))
        self.longest = max(len(surface) for surface, _ in self.words)

    def level(self, word, reading):
        if not word or not reading:
            return None
        return self.words.get((word, reading)) or self.variants.get((''.join(KANJI.findall(word)), reading))

    def tokens(self, bare, hints):
        parts, start = [], 0
        for token in tagger(bare):
            offset = bare.index(token.surface, start)
            start = offset + len(token.surface)
            kana = kata2hira(token.feature.kana or '')
            base_reading = kata2hira(token.feature.kanaBase or '')
            base = token.feature.orthBase, base_reading
            if not self.level(*base) and self.level(token.feature.lemma, base_reading):
                base = token.feature.lemma, base_reading
            authored = hints.get((offset, start))
            if authored and (token.surface, authored) in self.words:
                kana = authored
            parts.append((offset, start, token.surface, kana if KANA.fullmatch(kana) else '', base))
        return parts

    def words_in(self, bare, hints):
        parts = self.tokens(bare, hints)
        index = 0
        while index < len(parts):
            begin, end, surface, reading, base = parts[index]
            level = self.level(*base) or self.level(surface, reading)
            last = index
            if whole := hints.get((begin, end)):
                if exact_level := self.level(surface, whole):
                    level, reading = exact_level, whole
            joined_reading = reading
            for next_index in range(index + 1, len(parts)):
                left, right, _, kana, _ = parts[next_index]
                if left != parts[next_index - 1][1] or right - begin > self.longest or not kana or not joined_reading:
                    break
                joined_reading += kana
                joined = bare[begin:right]
                candidate = hints.get((begin, right), joined_reading)
                if found := self.level(joined, candidate):
                    last, end, level, reading = next_index, right, found, candidate
            yield begin, bare[begin:end], reading, level
            index = last + 1

    def glosses(self, word, reading, word_level, grade, hints):
        # 連続した漢字をまとめて読める場合は、熟字訓もその読みのまま使う。
        effective = []
        previous = ''
        for char in word:
            actual = previous if char == '々' else char
            char_level = self.kanji.get(actual)
            effective.append(max(word_level, char_level) if char_level and KANJI.fullmatch(char) else 0)
            previous = actual

        runs = [(m.start(), m.end()) for m in re.finditer(r'[一-鿿㐀-䶿々〆〇ヶ]+', word)]
        eligible = [any(0 < threshold <= grade for threshold in effective[start:end]) for start, end in runs]
        if not any(eligible):
            return ()
        if split := COMPOUND_SPLITS.get((word, reading)):
            return tuple((n, n + 1, hint, threshold)
                         for n, (hint, threshold) in enumerate(zip(split, effective, strict=True)) if 0 < threshold <= grade)
        ranges = []
        for start, end in runs:
            group = []
            run_start = start
            for pos in range(start + 1, end + 1):
                threshold = effective[run_start]
                if pos == end or effective[pos] != threshold:
                    group.append((run_start, pos, threshold))
                    run_start = pos
            ranges.append(group)

        @lru_cache(maxsize=None)
        def match(pos, consumed):
            if pos == len(word):
                return {()} if consumed == len(reading) else set()
            if not KANJI.fullmatch(word[pos]):
                literal = kata2hira(word[pos])
                return match(pos + 1, consumed + len(literal)) if reading.startswith(literal, consumed) else set()
            run = next(run for run in ranges if run[0][0] <= pos < run[-1][1])
            start, end, threshold = next(group for group in run if group[0] <= pos < group[1])
            results = set()
            max_width = len(reading) - consumed
            learned = 0 < threshold <= grade
            actual = (word[pos - 1] if pos > 0 else '') if word[pos] == '々' else word[pos]
            options = []
            if pos == start and (hint := hints.get((start, end))):
                options.append((end, (hint,)))
            if len(run) != 1 or end == pos + 1:
                options.append((pos + 1, self.readings.get(actual, ())))
            if pos == start and len(run) == 1:
                # 熟字訓を含む同じ級の漢字列は、語の読みに沿ってまとめて載せる。
                options.append((end, (reading[consumed:consumed + width] for width in range(1, max_width + 1))))
            for new_end, candidates in options:
                for candidate in candidates:
                    if not reading.startswith(candidate, consumed):
                        continue
                    for tail in match(new_end, consumed + len(candidate)):
                        if not learned:
                            results.add(tail)
                        elif tail and tail[0][0] == new_end and tail[0][3] == threshold and new_end < end:
                            _, last_end, rest, _ = tail[0]
                            results.add(((pos, last_end, candidate + rest, threshold), *tail[1:]))
                        else:
                            results.add(((pos, new_end, candidate, threshold), *tail))
                        if len(results) > 1:
                            return results
                if results:
                    break
            return results

        result = match(0, 0) if reading else set()
        return next(iter(result)) if len(result) == 1 else None

    def ruby_for(self, line, grade, unresolved):
        bare, original = separate_inline_ruby(line)
        spans = []
        for begin, word, reading, level in self.words_in(bare, original):
            if not any(0 < self.kanji.get(char, 0) <= grade for char in word):
                continue
            hints = {(start - begin, end - begin): hint for (start, end), hint in original.items()
                     if begin <= start < end <= begin + len(word)}
            if hinted := authored_reading(word, hints):
                # 活用語と同形異音語のうち、見出しで照合できる出典の読みを優先する。
                key = INFLECTED_READINGS.get(word, {}).get(hinted, (word, hinted))
                if hinted_level := self.level(*key):
                    reading, level = hinted, hinted_level
            if not level:
                unresolved['no_level', word] += 1
                continue
            if level > grade:
                continue
            groups = self.glosses(word, reading, level, grade, hints)
            if groups is None:
                unresolved['uncertain_reading', f'{word}（{reading}）'] += 1
                continue
            spans.extend((begin + start, end - start, hint, threshold) for start, end, hint, threshold in groups)
        return bare, spans


def prose(item):
    yield from item['body'].splitlines()
    figure = item.get('figure') or {}
    yield from (figure.get('intro') or '').splitlines()
    for block in figure.get('blocks', ()):
        for line in block.get('lines', ()):
            yield from line.splitlines()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--apply', action='store_true')
    mode.add_argument('--check', action='store_true')
    args = parser.parse_args()
    annotator = ReadingRuby()
    originals, levels, count = {}, Counter(), Counter()
    for file in sorted((ROOT / 'content' / 'problems' / 'dokkai').rglob('*.json')):
        bank = read(file)
        grade = int(bank['level'][1])
        for item in bank['items']:
            count[grade] += 1
            for line in prose(item):
                if not line or line.lstrip().startswith('|'):
                    continue  # Markdown の表は本文の文章とは別の描画。
                bare, hints = separate_inline_ruby(line)
                if bare not in originals or len(hints) > len(separate_inline_ruby(originals[bare])[1]):
                    originals[bare] = line
                levels[bare] = max(levels[bare], grade)
    ruby, unresolved = {}, Counter()
    for bare, line in originals.items():
        same_text, spans = annotator.ruby_for(line, levels[bare], unresolved)
        assert bare == same_text
        if spans:
            ruby[bare] = spans
    print(json.dumps({'passages': dict(sorted(count.items())), 'lines': len(originals), 'linesWithRuby': len(ruby),
                      'rubySpans': sum(map(len, ruby.values())),
                      'notClassified': sum(n for (reason, _), n in unresolved.items() if reason == 'no_level'),
                      'ambiguous': sum(n for (reason, _), n in unresolved.items() if reason == 'uncertain_reading'),
                      'examples': [(reason, surface, n) for (reason, surface), n in unresolved.most_common(28)]},
                     ensure_ascii=False))
    if args.apply or args.check:
        serialized = '{"schema":1,"kind":"readingRuby","items":{\n' + ',\n'.join(
            f'{json.dumps(line, ensure_ascii=False)}:{json.dumps(ruby[line], ensure_ascii=False, separators=(",", ":"))}'
            for line in sorted(ruby)) + '\n}}\n'
        if args.apply:
            OUTPUT.write_text(serialized, encoding='utf-8', newline='\n')
        elif not OUTPUT.exists() or OUTPUT.read_text(encoding='utf-8') != serialized:
            parser.error('読解本文のルビ目録が古いため、--apply で再生成してください')


if __name__ == '__main__':
    main()

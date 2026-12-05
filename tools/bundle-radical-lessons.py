"""Package the scroll-based radical lessons and their existing artwork for offline use."""
import base64
import io
import json
import re
import hashlib
import runpy
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PREVIEW = ROOT / 'docs' / 'previews'
OUTPUT = ROOT / 'assets' / 'radical-lessons'
UPPER = json.loads((ROOT / 'src/data/dict/upperDictionary.json').read_text(encoding='utf-8'))
LEVELS = ('N5', 'N4', 'N3', 'N2', 'N1')


def read(name):
    return (PREVIEW / name).read_text(encoding='utf-8-sig')


def image_uri(name):
    encoded = io.BytesIO()
    with Image.open(PREVIEW / 'assets' / name) as image:
        image.thumbnail((650, 540), Image.Resampling.LANCZOS)
        image.convert('RGB').save(encoded, 'WEBP', quality=68, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(encoded.getvalue()).decode('ascii')


def write_audio_index(lessons):
    # Match src/words/vocabIndex.ts: first exact word|reading match wins.
    index = {}
    for name in ['src/data/shared/vocab.json', 'src/data/dict/kanjiExampleAudio.json']:
        for entry in json.loads((ROOT / name).read_text(encoding='utf-8')):
            index.setdefault(entry['word'] + '|' + entry['reading'], entry['id'])
    # Same spelling alias used by RadicalLessonsScreen for the dictionary recording.
    if '終る|おわる' in index:
        index.setdefault('終わる|おわる', index['終る|おわる'])
    for entry in UPPER['vocab']:
        index.setdefault(entry['word'] + '|' + entry['reading'], entry['id'])
    words = {word[0] + '|' + word[1] for lesson in lessons for word in lesson['words']}
    available = {key: index[key] for key in sorted(words) if key in index}
    source = 'const RADICAL_AUDIO_BASE="https://jlpt.safa-lang.com/assets/audio/vocab/";\nconst RADICAL_AUDIO_IDS=' + json.dumps(available, ensure_ascii=False, indent=2) + ';\n'
    (PREVIEW / 'radicals-audio.js').write_bytes(source.encode('utf-8'))


def radical_family(title):
    label = title.split('＝', 1)[0]
    return '心' if label == '忄' else label


def addition_words(lessons, additions, levels, upper_levels):
    base = json.loads((ROOT / 'src/data/dict/kanji.json').read_text(encoding='utf-8'))
    legacy_examples = json.loads((ROOT / 'src/data/dict/kanjiLevelReadings.json').read_text(encoding='utf-8'))
    dictionary = {row['char']: row for row in base + UPPER['kanji'] + UPPER['supplemental']['kanji']}
    known = {}
    words = []
    if set(additions).difference(LEVELS):
        raise ValueError('Unknown level in radical additions')
    for level in LEVELS:
        for lesson in lessons:
            if lesson['level'] == level:
                known.setdefault(radical_family(lesson['title']), set()).update(card['char'] for card in lesson['cards'])
        for family, rows in additions.get(level, {}).items():
            if family not in known:
                raise ValueError(f'{level}: missing radical lesson for {family}')
            for char, reading, word, kana, ja, en in rows:
                item = dictionary.get(char)
                if not item or item['level'] != level or char in known[family] or char not in word or not all((reading, ja, en)):
                    raise ValueError(f'{level}: invalid new {family} card for {char}')
                upper = UPPER['kanjiExamples'].get(item['id'], {})
                recorded = {(example['word'], example['reading']) for group in upper.values() for example in group.values()}
                recorded.update(tuple(example) for group in legacy_examples.get(char, []) for example in group.get('examples', []))
                if (word, kana) not in recorded:
                    raise ValueError(f'{level}: {word} / {kana} is missing from the kanji dictionary')
                lookup = upper_levels if level in ('N1', 'N2') else levels
                for glyph in word:
                    if '\u4e00' <= glyph <= '\u9fff':
                        rank = lookup.get(glyph, '')
                        if rank not in LEVELS or LEVELS.index(rank) > LEVELS.index(level):
                            raise ValueError(f'{level}: out-of-level character {glyph} in {word}')
                known[family].add(char)
                words.append((word, kana, en))
    return words


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    data = read('radicals-lessons.js')
    lessons = json.loads(data.split('const RADICAL_LESSONS =', 1)[1].strip().removesuffix(';'))
    localization = runpy.run_path(str(ROOT / 'tools' / 'translate-radical-lessons.py'))
    locales = json.loads(read('radicals-locales.js').split('const RADICAL_LOCALES =', 1)[1].strip().removesuffix(';'))
    required = set(localization['course_strings']())
    for language in localization['LOCALES']:
        entries = locales.get(language, {})
        missing = required - {key for key, value in entries.items() if isinstance(value, str) and value.strip()}
        if missing:
            raise ValueError(f'{language}: {len(missing)} missing translations')
    glyphs = json.loads(read('radicals-glyphs.js').split('const RADICAL_GLYPHS =', 1)[1].strip().removesuffix(';'))
    missing = sorted({c for c in data + read('radicals-additions.js') if 0x20000 <= ord(c) <= 0x323AF and not glyphs.get(c, {}).get('path')})
    if missing:
        raise ValueError(f'Rare components need SVG outlines: {missing}. Run build-radical-glyphs.py.')
    levels = json.loads((ROOT / 'src/data/dict/kanjiJlptLevel.json').read_text(encoding='utf-8'))['items']
    upper_levels = {**levels, **{row['char']: row['level'] for row in UPPER['kanji'] + UPPER['supplemental']['kanji']}}
    supplemental_words = addition_words(lessons, localization['course_additions'](), levels, upper_levels)
    for lesson in lessons:
        lesson_levels = upper_levels if lesson['level'] in ('N1', 'N2') else levels
        for card in lesson['cards']:
            if card.get('word') and (card['word'] not in lesson['words'] or card['char'] not in card['word'][0]):
                raise ValueError(f"{lesson['id']}: invalid card word for {card['char']}")
        targets = [card['char'] for card in lesson['cards']] + [word[0] for word in lesson['words']]
        for target in targets:
            for char in target:
                if '\u4e00' <= char <= '\u9fff':
                    rank = lesson_levels.get(char, '')
                    if rank not in ('N5', 'N4', 'N3', 'N2', 'N1') or int(rank[1]) < int(lesson['level'][1]):
                        raise ValueError(f"{lesson['id']}: out-of-level character {char}")
    names = {lesson['image'] for lesson in lessons}
    if not names:
        raise ValueError('No lesson illustrations found')
    for name in names:
        if not re.fullmatch(r'[a-z0-9][a-z0-9-]*\.png', name):
            raise ValueError(f'Invalid lesson illustration filename: {name}')
    art = {name: image_uri(name) for name in sorted(names)}
    write_audio_index([*lessons, {'words': supplemental_words}])
    bridge = '<script>window.APP_RADICAL_CONFIG = /*APP_LESSON_CONFIG*/ {};window.RADICAL_ART = ' + json.dumps(art) + ';</script>'
    template = re.sub(r'<!--.*?-->', '', read('radicals-n5.html'), flags=re.S)
    template = template.replace('<head>', '<head>' + bridge)
    template = template.replace('<link rel="stylesheet" href="radicals-n5.css">', '<style>' + read('radicals-n5.css') + '</style>')
    for name in ['radicals-glyphs.js', 'radicals-lessons.js', 'radicals-additions.js', 'radicals-audio.js', 'radicals-locales.js', 'radicals-n5.js']:
        template = template.replace(f'<script src="{name}"></script>', '<script>' + read(name) + '</script>')
    if re.search(r'<script\s+src=|<link\s+rel="stylesheet"', template):
        raise ValueError('Unbundled JS or CSS remains')
    payload = template.encode('utf-8')
    (OUTPUT / 'course.html').write_bytes(payload)
    digest = hashlib.md5(payload).hexdigest()
    remote = ROOT / 'web' / 'radical-lessons'
    remote.mkdir(parents=True, exist_ok=True)
    for old in remote.glob('course-*.html'):
        old.unlink()
    name = f'course-{digest}.html'
    (remote / name).write_bytes(payload)
    (remote / 'manifest.json').write_text(json.dumps({'schema': 1, 'file': name, 'md5': digest}), encoding='utf-8')
    print(f'Bundled course: {len(payload):,} bytes; OTA {name}')


if __name__ == '__main__':
    main()

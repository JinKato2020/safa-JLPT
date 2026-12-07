# サイト(app_website)の文法解説をアプリの「くわしい解説」用に取り込む(無料・ローカル)。
#  入力 = ../app_website/src/data/grammar/<id>.json(12言語訳済)。アプリ grammar.json と同じIDの点だけ採用。
#  出力 = web/grammar-notes/<lang>/<id>.json(日本語の形・例文＋その言語の解説だけ)
#        + src/data/grammarNoteIds.json(解説がある点のID一覧＝ボタン表示判定・同梱)
#  配信 = deploy-pages が web/grammar-notes を _site/grammar-notes へコピー(R2/github.io)。端末は開いた時だけ取得。
#  サイトの解説を更新したら再実行→コミット→push(配信はビルド不要)。
#  N2・N1 は tools/dictionary/upper_grammar_lessons.json の個別解説とアプリ辞書の正本例文から生成。
#  使い方: python tools/import_grammar_notes.py [--site ../app_website] [--upper-only] [--languages bn,hi,...]
import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LANGS = ['ja', 'en', 'ne', 'bn', 'id', 'ko', 'my', 'th', 'vi', 'zh', 'zh2', 'hi']
UPPER_EXERCISE_TITLE = {
    'ja': '例文1の空所に入る形は？',
    'en': 'Complete the sentence, then check example 1.',
    'ne': 'खाली ठाउँ भर्नुहोस्, त्यसपछि उदाहरण १ हेर्नुहोस्।',
    'bn': 'শূন্যস্থান পূরণ করে ১ নম্বর উদাহরণটি দেখুন।',
    'id': 'Isi bagian yang kosong, lalu periksa contoh 1.',
    'ko': '빈칸을 채운 뒤 예문 1을 확인하세요.',
    'my': 'ကွက်လပ်ကို ဖြည့်ပြီး ဥပမာ ၁ ကို ကြည့်ပါ။',
    'th': 'เติมคำในช่องว่าง แล้วดูตัวอย่างที่ 1',
    'vi': 'Điền vào chỗ trống rồi xem ví dụ 1.',
    'zh': '先填空，再查看例句1。',
    'zh2': '先填空，再查看例句 1。',
    'hi': 'खाली जगह भरें, फिर उदाहरण 1 देखें।',
}


# 英語の見出しと例文は、辞書と同じ見直し（content/lexicon/grammarEnglish.json）を使う。
# 例文ごとに見出しのどの語義を示すか（sense）が決まっており、見出しにその語義がある時だけ英訳を差し替える
# （アプリの src/data/grammarExampleEnglish.ts と同じ条件）。
ENGLISH_REVIEW = json.loads((ROOT / 'content/lexicon/grammarEnglish.json').read_text(encoding='utf-8'))['items']
RUBY = re.compile(r'([一-鿿々〆〇ヶ]+)[（(][ぁ-ゖー]+[）)]')


def english_heading(gid, meaning):
    heading = ENGLISH_REVIEW.get(gid, {}).get('heading')
    return heading['en'] if heading and heading['source'] == meaning else meaning


def english_example(gid, meaning, ja, fallback):
    plain = RUBY.sub(lambda m: m.group(1), ja)
    review = next((e for e in ENGLISH_REVIEW.get(gid, {}).get('examples', []) if e['ja'] == plain), None)
    return review['en'] if review and review['sense'] in english_heading(gid, meaning) else fallback


def optional_items(path):
    if not path.is_file():
        return {}
    content = json.loads(path.read_text(encoding='utf-8'))
    return content.get('items', content)


def lower_example_translations(grammar, extras, examples):
    """辞書と同じ元データを使い、日本語の文が一致する場合だけ訳を共有する。"""
    by_sentence = {}
    for item in grammar:
        gid = item['id']
        base = {'ja': item['exampleJa'], 'tr': examples.get(gid, {})}
        by_sentence[gid] = {
            RUBY.sub(r'\1', e['ja']): e.get('tr', {}) for e in [base, *extras.get(gid, [])]
        }
    return by_sentence


def pick(d, lang):
    """言語別の値。無ければ en → ja の順に代用。"""
    if not isinstance(d, dict):
        return d
    for k in (lang, 'en', 'ja'):
        if d.get(k):
            return d[k]
    return None


# サイトの中国語(簡体)版は、解説中の日本語の語まで簡体字に化けている(例「书く」=正しくは「書く」)。
# 「漢字の並び＋かな」の日本語の語だけを日本の字体に戻す。戻した語が日本語版の文章に実在する時だけ採用(誤変換を防ぐ)。
JA_TEXT = ''
S2JA = {}


def build_zh_fix(srcs):
    global JA_TEXT
    import opencc
    t2s = opencc.OpenCC('t2s')
    JA_TEXT = '\n'.join(json.dumps([d.get('title', {}).get('ja'), d.get('summary', {}).get('ja'), d.get('body', {}).get('ja'),
                                     d.get('pitfalls', {}).get('ja'), d.get('patterns'), [e.get('ja') for e in d.get('examples', [])]],
                                    ensure_ascii=False) for d in srcs)
    cands = {}
    for ch in set(re.findall(r'[一-鿿]', JA_TEXT)):
        sc = t2s.convert(ch)
        if sc != ch:
            cands.setdefault(sc, []).append(ch)
    S2JA.update(cands)


def fix_zh(t):
    if not isinstance(t, str):
        return t

    def rep(m):
        run, kana = m.group(1), m.group(2)
        opts = ['']
        for ch in run:
            opts = [o + j for o in opts for j in S2JA.get(ch, [ch])][:16]
        for o in opts:
            if o != run and (o + kana[:1]) in JA_TEXT:
                return o + kana
        return m.group(0)
    return re.sub(r'([一-鿿]+)([぀-ヿ]+)', rep, t)


def zh_deep(v):
    if isinstance(v, str):
        return fix_zh(v)
    if isinstance(v, list):
        return [zh_deep(x) for x in v]
    if isinstance(v, dict):
        return {k: (x if k == 'ja' else zh_deep(x)) for k, x in v.items()}  # 例文の日本語(ja)は元から正しいので触らない
    return v


def note_for(src, lang, meaning, localized_heading, localized_examples, patch):
    out = {
        'id': src['slug'],
        'title': pick(src.get('title'), lang),
        'summary': pick(src.get('summary'), lang),
        'patterns': [{'form': p.get('form', ''), 'gloss': pick(p.get('gloss'), lang)} for p in src.get('patterns', [])],
        'body': [{'h': b.get('h', ''), 'p': b.get('p', '')} for b in (pick(src.get('body'), lang) or [])],
        'examples': [],
        'pitfalls': pick(src.get('pitfalls'), lang) or [],
    }
    for e in src.get('examples', []):
        ex = {'ja': e.get('ja', ''), 'romaji': e.get('romaji', '')}
        if lang != 'ja':
            tr = e.get(lang) or e.get('en')
            if lang == 'en':
                tr = english_example(src['slug'], meaning, e.get('ja', ''), tr)
            if tr:
                ex['tr'] = tr
        note = pick(e.get('note'), lang)
        if note:
            ex['note'] = note
        out['examples'].append(ex)
    if patch:
        for key in ('title', 'summary'):
            if key in patch:
                out[key] = patch[key]
        out['body'] += patch.get('addBody', [])
        out['pitfalls'] = [*out['pitfalls'], *patch.get('addPitfalls', [])]
    original_summary = out['summary']
    if localized_heading and original_summary and localized_heading != original_summary:
        out['body'].insert(0, {'h': '', 'p': original_summary})
    if lang == 'zh':
        out = zh_deep(out)
    if lang not in ('ja', 'en'):
        # サイト原稿の字体補正後に、辞書と一致する例文訳を反映する。
        for example in out['examples']:
            translation = localized_examples.get(RUBY.sub(r'\1', example['ja']), {}).get(lang)
            if translation:
                example['tr'] = translation
    if localized_heading:
        out['summary'] = localized_heading
    return out


def upper_notes(languages):
    dictionary = json.loads((ROOT / 'src/data/dict/upperDictionary.json').read_text(encoding='utf-8'))
    lessons = json.loads((ROOT / 'tools/dictionary/upper_grammar_lessons.json').read_text(encoding='utf-8'))
    grammar = dictionary['grammar']
    lexicon = ROOT / 'content' / 'lexicon'
    translations = {
        level: (
            optional_items(lexicon / f'meaning_{level}.json'),
            optional_items(lexicon / f'example_{level}.json'),
            optional_items(ROOT / 'tools' / 'dictionary' / f'upper_grammar_usage_{level}.json'),
        )
        for level in ('N1', 'N2')
    }
    app_ids = {g['id'] for g in grammar}
    if app_ids != lessons.keys() or len(grammar) != len(app_ids):
        raise ValueError(f'上位級の文法IDを確認してください: {app_ids ^ lessons.keys()}')
    notes = {}
    for g in grammar:
        gid = g['id']
        lesson = lessons[gid]
        if not all(lesson[field].strip() for field in ('form', 'summary', 'usage', 'usageEn')):
            raise ValueError(f'{gid}: 接続・意味・日英の使い分けを確認してください')
        detail = dictionary['grammarExamples'][gid]
        examples = [dict(ja=g['exampleJa'], en=g['exampleEn'], target=detail['baseTarget']), *detail['extra']]
        if len(examples) != 3 or len({ex['ja'] for ex in examples}) != 3:
            raise ValueError(f'{gid}: 異なる例文が3つ必要です')
        for ex in examples:
            plain = re.sub(r'（[ぁ-ゖァ-ヶー]+）', '', ex['ja'])
            if not ex['en'].strip() or not ex['target'] or ex['target'] not in plain:
                raise ValueError(f'{gid}: 例文と学習箇所を確認してください: {plain}')
        # 一文全体が対象の反復構文では、前半を手がかりとして残す。
        first = re.sub(r'（[ぁ-ゖァ-ヶー]+）', '', examples[0]['ja'])
        target = examples[0]['target']
        if not re.search(r'[一-龯ぁ-んァ-ヶ]', first.replace(target, '', 1)):
            target = target.rsplit('、', 1)[-1]
        cloze = first.replace(target, '（　）', 1)
        if not re.search(r'[一-龯ぁ-んァ-ヶ]', cloze):
            raise ValueError(f'{gid}: 空所の手がかりを確認してください')
        meanings, localized_examples, usages = translations[g['level']]
        for lang in languages:
            ja = lang == 'ja'
            if lang in ('ja', 'en'):
                summary = lesson['summary'] if ja else english_heading(gid, g['meaning'])
                usage = lesson['usage'] if ja else lesson['usageEn']
                translated = ['' if ja else english_example(gid, g['meaning'], ex['ja'], ex['en']) for ex in examples]
            else:
                summary = meanings.get(gid, {}).get(lang)
                usage = usages.get(gid, {}).get(lang)
                translated = [
                    (detail.get('baseTr', {}) if index == 0 else ex.get('tr', {})).get(lang)
                    or localized_examples.get(gid if index == 0 else f'{gid}:{index}', {}).get(lang)
                    for index, ex in enumerate(examples)
                ]
                if not (summary and usage and all(translated)):
                    continue
                if any(re.search(r'</?[a-z][^<>]*>', value, re.I) for value in (summary, usage, *translated)):
                    raise ValueError(f'{gid}/{lang}: 文法教材の訳にHTMLタグが残っています')
            notes[lang, gid] = {
                'id': gid,
                'title': re.sub(r'(?<=[一-龯々])（[ぁ-ゖァ-ヶー]+）', '', g['point']),
                'summary': summary,
                'patterns': [{'form': lesson['form']}],
                'body': [{'h': UPPER_EXERCISE_TITLE[lang], 'p': cloze}],
                'examples': [{'ja': ex['ja'], 'target': ex['target'], **({'tr': tr} if tr else {})}
                             for ex, tr in zip(examples, translated, strict=True)],
                'pitfalls': [usage],
            }
    return notes


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--site', type=Path, default=ROOT.parent / 'app_website')
    parser.add_argument('--upper-only', action='store_true')
    parser.add_argument('--languages', default=','.join(LANGS))
    args = parser.parse_args()
    languages = list(dict.fromkeys(args.languages.split(',')))
    unknown = set(languages) - set(LANGS)
    if unknown:
        parser.error(f'未対応の言語: {", ".join(sorted(unknown))}')
    src_dir = args.site / 'src' / 'data' / 'grammar'
    app_grammar = json.loads((ROOT / 'src/data/shared/grammar.json').read_text(encoding='utf-8'))
    app_ids = {g['id'] for g in app_grammar}
    app_meaning = {g['id']: g.get('meaning', '') for g in app_grammar}
    out_dir = ROOT / 'web' / 'grammar-notes'
    notes = upper_notes(languages)
    if not args.upper_only:
        srcs = [json.loads(f.read_text(encoding='utf-8')) for f in sorted(src_dir.glob('*.json'))]
        srcs = [d for d in srcs if d.get('slug') in app_ids]
        if not srcs:
            raise SystemExit(f'下位級の教材が見つかりません: {src_dir}')
        if 'zh' in languages:
            build_zh_fix(srcs)
        lower_meanings = {}
        lower_examples = {}
        for level in ('N5', 'N4', 'N3'):
            lower_meanings.update(optional_items(ROOT / f'content/lexicon/meaning_{level}.json'))
            lower_examples.update(optional_items(ROOT / f'content/lexicon/exampleGrammar_{level}.json'))
        extras = optional_items(ROOT / 'src/data/shared/grammarExtra.json')
        examples_by_ja = lower_example_translations(app_grammar, extras, lower_examples)
        overrides = {
            lang: optional_items(ROOT / f'tools/dictionary/lower_grammar_notes_{lang}.json')
            for lang in languages if lang != 'ja'
        }
        for src in srcs:
            gid = src['slug']
            for lang in languages:
                heading = lower_meanings.get(gid, {}).get(lang) if lang not in ('ja', 'en') else None
                notes[lang, gid] = note_for(
                    src, lang, app_meaning[gid], heading, examples_by_ja.get(gid, {}),
                    overrides.get(lang, {}).get(gid),
                )
    for (lang, gid), note in notes.items():
        p = out_dir / lang / f'{gid}.json'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(note, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    for p in out_dir.glob('*/*.json'):
        if p.parent.name not in languages:
            continue
        if args.upper_only and not p.stem.startswith(('n1-g-', 'n2-g-')):
            continue
        if (p.parent.name, p.stem) not in notes:
            p.unlink()
    ids = sorted(p.stem for p in (out_dir / 'ja').glob('*.json'))
    if 'ja' in languages:
        (ROOT / 'src/data/grammarNoteIds.json').write_bytes((json.dumps(ids, ensure_ascii=False) + '\n').encode('utf-8'))
    print(f'教材ID {len(ids)}点 / 今回の生成 {len(notes)}ファイル')


if __name__ == '__main__':
    main()

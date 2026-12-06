# サイト(app_website)の文法解説をアプリの「くわしい解説」用に取り込む(無料・ローカル)。
#  入力 = ../app_website/src/data/grammar/<id>.json(12言語訳済)。アプリ grammar.json と同じIDの点だけ採用。
#  出力 = web/grammar-notes/<lang>/<id>.json(日本語の形・例文＋その言語の解説だけ)
#        + src/data/grammarNoteIds.json(解説がある点のID一覧＝ボタン表示判定・同梱)
#  配信 = deploy-pages が web/grammar-notes を _site/grammar-notes へコピー(R2/github.io)。端末は開いた時だけ取得。
#  サイトの解説を更新したら再実行→コミット→push(配信はビルド不要)。
#  N2・N1 は tools/dictionary/upper_grammar_lessons.json の個別解説とアプリ辞書の正本例文から生成。
#  使い方: python tools/import_grammar_notes.py [--site ../app_website] [--upper-only]
import json, re, sys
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


def optional_items(path):
    if not path.is_file():
        return {}
    content = json.loads(path.read_text(encoding='utf-8'))
    return content.get('items', content)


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


def note_for(src, lang):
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
            if tr:
                ex['tr'] = tr
        note = pick(e.get('note'), lang)
        if note:
            ex['note'] = note
        out['examples'].append(ex)
    return zh_deep(out) if lang == 'zh' else out


def upper_notes():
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
        for lang in LANGS:
            ja = lang == 'ja'
            if lang in ('ja', 'en'):
                summary = lesson['summary'] if ja else g['meaning']
                usage = lesson['usage'] if ja else lesson['usageEn']
                translated = ['' if ja else ex['en'] for ex in examples]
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
    site = ROOT.parent / 'app_website'
    if '--site' in sys.argv:
        site = Path(sys.argv[sys.argv.index('--site') + 1])
    src_dir = site / 'src' / 'data' / 'grammar'
    app_ids = {g['id'] for g in json.loads((ROOT / 'src/data/shared/grammar.json').read_text(encoding='utf-8'))}
    out_dir = ROOT / 'web' / 'grammar-notes'
    notes = upper_notes()
    upper_only = '--upper-only' in sys.argv
    if not upper_only:
        srcs = [json.loads(f.read_text(encoding='utf-8')) for f in sorted(src_dir.glob('*.json'))]
        srcs = [d for d in srcs if d.get('slug') in app_ids]
        if not srcs:
            raise SystemExit(f'下位級の教材が見つかりません: {src_dir}')
        build_zh_fix(srcs)
        for src in srcs:
            for lang in LANGS:
                notes[lang, src['slug']] = note_for(src, lang)
    for (lang, gid), note in notes.items():
        p = out_dir / lang / f'{gid}.json'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(note, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    for p in out_dir.glob('*/*.json'):
        if upper_only and not p.stem.startswith(('n1-g-', 'n2-g-')):
            continue
        if (p.parent.name, p.stem) not in notes:
            p.unlink()
    ids = sorted(p.stem for p in (out_dir / 'ja').glob('*.json'))
    (ROOT / 'src/data/grammarNoteIds.json').write_bytes((json.dumps(ids, ensure_ascii=False) + '\n').encode('utf-8'))
    print(f'教材ID {len(ids)}点 / 今回の生成 {len(notes)}ファイル')


if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""音声化テキストの誤読チェック（2026-08-13 追加）。音声生成の“前”に回す。

原理：`tts_script.FORCE_KANA`＝Flashが漢字から読めない/外す語（日付の熟字訓・助数詞・異読・係）。
これらは「ルビの読み」を音声に使う設計なので、**to_tts の出力に生の漢字のまま残っていたら誤読になる**
（＝ルビ欠落 or 熟字訓＋接尾語のユニットルビで surface 不一致。例：三日後(みっかご)→FORCE不一致→生「三日後」→さんにち誤読）。
このツールは to_tts を通した音声テキストに FORCE_KANA 語が“生”で残っていないか走査して警告する。

使い方:
  python tools/choukai/tts_lint.py            # 正本 kadai_*.json を点検
  python tools/choukai/tts_lint.py --new <DIR># <DIR>/new_kadai.json(簡易レコード配列)を点検
出力: id ごとに、生で残った FORCE_KANA 語（＝要ルビ修正 or 言い換え）。0件なら OK。
※直し方：日付は熟字訓部分だけを FORCE_KANA の単位でルビ（三日(みっか)後(ご)）か、言い換え（三日(みっか)で）。
"""
import os, sys, re, json, glob, argparse
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, '問題', 'tools'))
sys.path.insert(0, HERE)
import tts_script as TS                 # to_tts / FORCE_KANA
from merge_and_gate import strip_furi   # 素化（比較用ではなく行分割の補助）
from audio_plan import FORCE_KANA as UPPER_FIXED_READINGS, plan, UPPER_ID
try: sys.stdout.reconfigure(encoding='utf-8')
except Exception: pass

LEVELS = ['N5', 'N4', 'N3']
LAB = re.compile(r'^\s*[男女][^：:\n]*[：:]')   # 音声側 turns_of と同じ：男/女始まりの話者ラベルを剥がす
CHSP = {'gaiyou', 'hatsuwa', 'sokuji'}          # 選択肢も音声化される大問
# アクセント崩れ語＝AI(Gemini TTS)がアクセントを外す語→言い換え必須（係は tts_script/norm で自動変換・全大問共通2026-08-16）。
ACCENT_AVOID = {'留守': '出かけている間／出かけていた間 等'}

def audio_text(cat, script, question, choices):
    """gen が読み上げる素材（導入＋本文＋設問〔＋選択肢〕）を to_tts 済みで返す。"""
    parts = []
    for ln in str(script).split('\n'):
        s = ln.strip()
        if not s:
            continue
        parts.append(TS.to_tts(LAB.sub('', s)))   # ラベルを剥がしてから音声化
    parts.append(TS.to_tts(str(question or '')))
    if cat in CHSP:
        parts += [TS.to_tts(str(c)) for c in (choices or [])]
    return ' '.join(parts)

# 先頭の熟字訓をそのまま読むと、語全体の読みを誤る複合語。
JOINED_READINGS = {('大人', '数'): 'おおにんずう', ('一日', '千秋'): 'いちじつせんしゅう'}
RUBY_READING = r'[（(]([ぁ-ゖゝゞァ-ヶー・]+)[）)]'
UPPER_REVIEW_WORDS = {'一月', '今日中', '九十', '十分', '二十分', '三十分', '四十分'} | UPPER_FIXED_READINGS.keys() | {
    prefix + suffix for prefix, suffix in JOINED_READINGS
}


def invalid_joined_readings(text):
    """先頭の語だけに付いたルビ、ルビ欠落、語全体の読み違いを検出する。"""
    for (prefix, suffix), expected in JOINED_READINGS.items():
        pattern = rf'{re.escape(prefix)}(?:{RUBY_READING})?{re.escape(suffix)}(?:{RUBY_READING})?'
        for partial, whole in re.findall(pattern, text):
            if partial or whole != expected:
                yield f'{prefix}{suffix}（{expected}）'


def raw_force_kana(text, *, upper=False):
    """to_tts 出力に残った FORCE_KANA 語（＝force-kana 不発＝誤読源）を返す。
    漢数字直前は除外（二十一日 の中の『一日』等の部分一致を弾く）。"""
    hits = []
    words = TS.FORCE_KANA | UPPER_REVIEW_WORDS if upper else TS.FORCE_KANA
    for w in words:
        for m in re.finditer(re.escape(w), text):
            i = m.start()
            if i > 0 and text[i - 1] in '一二三四五六七八九十':
                continue   # より大きな数の一部＝別語（正規の読みでOK）
            if w == '係':  # 関係/連係(かんけい)・係数/係長/係わり(けい/かかりちょう/かかわり)は誤検出
                prev = text[i - 1] if i > 0 else ''
                nxt = text[m.end()] if m.end() < len(text) else ''
                if prev in '関連' or nxt in '数長わ':
                    continue
            hits.append(w)
    return sorted(set(hits))

def load_bank(level=None):
    out = []
    base = os.path.join(ROOT, 'content', 'problems', 'choukai')
    for f in sorted(glob.glob(os.path.join(base, '*.json'))):   # 全大問（2026-08-16 kadai限定→全体へ）
        if level and not f.endswith(f'_{level}.json'):
            continue
        d = json.load(open(f, encoding='utf-8'))
        for it in d.get('items', []):
            cat = it.get('subtype') or 'kadai'
            q = (it.get('questions') or [{}])[0]
            out.append((cat, it['id'], it.get('script', ''), q.get('q', ''), q.get('choices', []), it))
    return out

def load_new(dirpath):
    out = []
    p = os.path.join(dirpath, 'new_kadai.json')
    if not os.path.exists(p):   # per-level にも対応
        recs = []
        for lv in LEVELS:
            pl = os.path.join(dirpath, f'new_kadai_{lv}.json')
            if os.path.exists(pl):
                recs += json.load(open(pl, encoding='utf-8'))
    else:
        recs = json.load(open(p, encoding='utf-8'))
    for r in recs:
        out.append((r.get('daimon', 'kadai'), r.get('id'), r.get('script', ''), r.get('question', ''), r.get('choices', []), None))
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--new', help='new_kadai.json のあるディレクトリ')
    ap.add_argument('--level', choices=('N1', 'N2', *LEVELS), help='指定級の全大問を点検')
    a = ap.parse_args()
    recs = load_new(a.new) if a.new else load_bank(a.level)
    if a.new and a.level:
        recs = [record for record in recs if (record[1] or '').startswith(a.level + '-')]
    src = f'新規 {a.new}' if a.new else '正本'
    flagged = 0
    print(f'=== TTS誤読リント [{src}] n={len(recs)} ===')
    for cat, rid, script, q, ch, item in recs:
        joined = []
        if item and UPPER_ID.fullmatch(rid):
            try:
                raw = sorted({hit for segment in plan(item) for hit in raw_force_kana(segment.text, upper=True)})
            except ValueError as error:
                flagged += 1
                print(f'  ⚠{rid}: {error}')
                continue
            ch = [choice for question in item['questions'] for choice in question['choices']]
            q = ''.join(question['q'] for question in item['questions'])
            spoken_fields = [script, *(question['q'] for question in item['questions'])]
            if item['audioChoices']:
                spoken_fields.extend(ch)
            joined = sorted({hit for field in spoken_fields for hit in invalid_joined_readings(field)})
        else:
            raw = raw_force_kana(audio_text(cat, script, q, ch))
        bare = strip_furi(str(script)) + strip_furi(str(q)) + ''.join(strip_furi(str(c)) for c in (ch or []))
        acc = [w for w in ACCENT_AVOID if w in bare]
        if item and UPPER_ID.fullmatch(rid) and re.search(r'(?<![関連])係(?!数)', bare):
            acc.append('係')
        if raw or acc or joined:
            flagged += 1
            msgs = []
            if raw: msgs.append(f'生FORCE_KANA {raw}→ルビ欠落/言い換え')
            if joined: msgs.append(f'複合語の読み {joined}→語全体に指定のルビ')
            if acc: msgs.append('アクセント崩れ語' + str(acc) + '→言い換え必須')
            print(f'  ⚠{rid}: ' + ' / '.join(msgs))
    print(f'--- 要修正 {flagged}/{len(recs)} 件 ---' + ('' if flagged else '  ✅誤読源・アクセント崩れ語なし'))
    return int(bool(flagged) and a.level in ('N1', 'N2'))

if __name__ == '__main__':
    sys.exit(main())

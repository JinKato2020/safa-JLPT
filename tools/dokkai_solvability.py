# -*- coding: utf-8 -*-
"""読解(内容理解 短/中/長・統合理解・主張理解・情報検索)の攻略耐性・品質を機械集計する恒久ツール。
聴解の daimon_solvability.py に相当する読解版。作問データは content/problems/dokkai/*.json。

測るパラメータ(本文を読まずに解けてしまう=攻略される穴を機械で検出):
  ① 字数        : ルビ・空白を除いた本文字数。公式目標帯と比較(短すぎ/長すぎ=難度が本番とズレる)。
  ② 最長=正解%   : 正解が最長選択肢である率。基準25%(4択)。高い=「長い方を選ぶ」で解ける。
  ③ verbatim答% : 正解の核(6字+)が本文にそのまま出る率。高い=本文コピペ=読解でなく一致探し。
  ④ 語彙マッチ答%: 4択のうち正解が本文と最も表層一致(内容bigram)する率。高い=キーワード照合で解ける。
  ⑤ 選択肢重複   : 設問内で同一選択肢。 passage/設問重複: バンク内の近重複(=在庫の水増し)。
  ⑥ 設問型分布   : 指示語/理由/主張主旨/内容一致/条件照合/行動。大問ごとの狙いに合うか(偏り=技能が測れない)。
  ⑦ i18n欠落    : 選択肢の en/ne 翻訳欠落(非日本語話者が解けない)。
  ⑧ 在庫/回     : 設問数 ÷ 公式出題数 = 本番何回分の非重複ストックか。

公式基準(09_読解.md 冒頭表):
  字数目標 / 出題数(1回) を SPEC に格納。字数帯は通常目標の60〜150%。N1・N2短文・中文・統合理解・主張理解は85〜115%。
使い方: python tools/dokkai_solvability.py [--examples]
"""
import json, os, re, sys, glob, statistics
from collections import Counter, defaultdict

try: sys.stdout.reconfigure(encoding='utf-8')
except Exception: pass

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DDIR = os.path.join(BASE, 'content', 'problems', 'dokkai')

# 大問キー -> (表示名, 公式字数目標, 公式出題数/回)  ※字数目標は級別
# ファイル名: naiyou_tan_{Lv} / naiyou_chu_{Lv} / choubun_{Lv} / shuchou_{Lv} / joho_{Lv}
SPEC = {
    # 公式参考/JLPT出題傾向_N5N4N3.xlsx の N2!E15・H15 と N1!E13・H13。
    'naiyou_tan': ('内容理解短', {'N5': 80, 'N4': 150, 'N3': 175, 'N2': 200, 'N1': 200},
                   {'N5': 3, 'N4': 4, 'N3': 4, 'N2': 5, 'N1': 4}),
    # 同じ出題傾向表の N2!E16・H16 と N1!E14・H14。
    'naiyou_chu': ('内容理解中', {'N5': 250, 'N4': 450, 'N3': 350, 'N2': 500, 'N1': 500},
                   {'N5': 2, 'N4': 4, 'N3': 6, 'N2': 9, 'N1': 9}),
    # N1!E15・H15。N3の既存基準は従来どおり。
    'choubun':    ('内容理解長', {'N3': 550, 'N1': 1000}, {'N3': 4, 'N1': 4}),
    'tougou_dokkai': ('統合理解', {'N2': 600, 'N1': 600}, {'N2': 2, 'N1': 3}),
    # 同じ出題傾向表の N2!E18・H18 と N1!E17・H17。
    'shuchou':    ('主張理解長', {'N2': 900, 'N1': 1000}, {'N2': 3, 'N1': 4}),
    'joho':       ('情報検索',   {'N5': 250, 'N4': 400, 'N3': 600}, {'N5': 1, 'N4': 2, 'N3': 2}),
}

# 1本文あたりの設問数(公式固定・09_読解.md)。番人=設問数がこれと不一致なら fail。
SPEC_QN = {'naiyou_tan': {'N5': 1, 'N4': 1, 'N3': 1, 'N2': 1, 'N1': 1},
           'naiyou_chu': {'N5': 2, 'N4': 4, 'N3': 3, 'N2': 3, 'N1': 3},
           'choubun':    {'N3': 4, 'N1': 4}, 'shuchou': {'N2': 3, 'N1': 4}}
# 指示語同定が公式仕様に含まれる大問(中文=全級 N5/N4/N3・長文N3)。必須ゲート(全本文に指示語問題1問以上)。
# ※中N5も公式もんだい5の指示内容問に相当するため必須(2026-08-20 追加・従来はWARN扱いだった)。短文は指示語を要件としない。
SHIJI_REQ = {'naiyou_chu': ('N5', 'N4', 'N3'), 'choubun': ('N3',)}
NAME2DAIMON = {definition[0]: daimon for daimon, definition in SPEC.items()}
UPPER_READING_LENGTHS = {'naiyou_tan', 'naiyou_chu', 'choubun', 'tougou_dokkai', 'shuchou'}

def strip_ruby(s):
    return re.sub(r'（[^）]*）', '', s or '')

def body_len(s):
    return len(re.sub(r'\s', '', strip_ruby(s)))

# 内容bigram: 漢字/カタカナを含む2gram(助詞かぶりを避け、内容語の表層一致を近似)
KANJI = r'[一-鿿々〆ヶ]'
KATA = r'[ァ-ヶー]'
def content_bigrams(s):
    s = strip_ruby(s)
    s = re.sub(r'[^0-9A-Za-zぁ-ゖァ-ヶー一-鿿々〆]', '', s)
    grams = set()
    for i in range(len(s) - 1):
        g = s[i:i+2]
        if re.search(KANJI, g) or re.search(KATA, g):
            grams.add(g)
    return grams

def classify(q):
    q = strip_ruby(q)
    # 指示語同定を最優先(引用符内の指示詞＋何/どんな…／指す・指し／下線)。引用文の「当てはまる」等に条件照合が先取りされるのを防ぐ。
    if re.search(r'指す|指し|指して|下線|＿＿|___', q): return '指示語'
    if re.search(r'[「『](?:それ|これ|その|この|そう|こう|あれ|あの)[^」』]*[」』][^。]*(?:何|どんな|どういう|どのような|指|表す|意味)', q): return '指示語'
    if re.search(r'いくら|何時|何曜|どれ|どちら|条件|料金|いつ|申し?込|予約|参加できる|当てはまる', q): return '条件照合'
    if re.search(r'なぜ|どうして|理由|わけ', q): return '理由'
    if re.search(r'筆者|言いたい|考え|主張|一番|もっとも|なぜかというと|どんなこと.*言', q): return '主張主旨'
    if re.search(r'合って|正し|本文の内容|内容と', q): return '内容一致'
    if re.search(r'次に|まず|何をす|どうす|しなければ', q): return '行動'
    return 'その他'

def norm_body(s):
    return re.sub(r'\s', '', strip_ruby(s))[:120]

def main():
    show_ex = '--examples' in sys.argv
    check = '--check' in sys.argv   # 番人: 最長%>35 or 語彙マッチ%>45 の大問があれば exit 1
    seen_bodies = defaultdict(list)   # norm_body -> ids (bank-wide dup)
    rows = []
    shape_errors = []
    for daimon, (name, chars, counts) in SPEC.items():
        for lv in chars:
            f = os.path.join(DDIR, f'{daimon}_{lv}.json')
            if not os.path.exists(f): continue
            d = json.load(open(f, encoding='utf-8'))
            items = d if isinstance(d, list) else d['items']
            nq = 0; longest = 0; verbat = 0; lexmatch = 0; dupchoice = 0
            lens = []; qtypes = Counter(); i18n_miss = 0; body_dup = 0
            for it in items:
                body = it.get('body', '')
                bl = body_len(re.sub(r'^[AB]　','',body,flags=re.M)) if daimon == 'tougou_dokkai' else body_len(body)
                bg_body = content_bigrams(it.get('body', ''))
                nb = norm_body(it.get('body', ''))
                seen_bodies[nb].append(it['id'])
                questions = it.get('questions') or []
                if (daimon == 'shuchou' or (daimon == 'choubun' and lv == 'N1')) and len(questions) != SPEC_QN[daimon][lv]:
                    shape_errors.append(f"{it['id']}: 設問数 {len(questions)}≠{SPEC_QN[daimon][lv]}")
                if daimon == 'tougou_dokkai':
                    # 旧N1の公式例準拠の二問セットも練習バンクに残す。
                    accepted = {2, 3} if lv == 'N1' else {2}
                    if len(questions) not in accepted or not all(re.search(rf'^{mark}　\S',body,re.M) for mark in 'AB'):
                        shape_errors.append(f"{it['id']}: 統合理解のA・B見出しまたは設問数を確認")
                for q in questions:
                    nq += 1
                    lens.append(bl)
                    ch = q.get('choices') or []
                    ai = q.get('answerIndex', 0)
                    if not ch or ai >= len(ch): continue
                    L = [len(strip_ruby(c)) for c in ch]
                    if L[ai] == max(L) and L.count(max(L)) == 1: longest += 1
                    ans = strip_ruby(ch[ai])
                    core = ans[:max(6, len(ans)//2)]
                    if len(core) >= 6 and core in strip_ruby(it.get('body', '')): verbat += 1
                    ov = [len(content_bigrams(c) & bg_body) for c in ch]
                    if ov[ai] == max(ov) and ov.count(max(ov)) == 1: lexmatch += 1
                    if len(set(strip_ruby(c) for c in ch)) < len(ch): dupchoice += 1
                    qtypes[classify(q.get('q', ''))] += 1
                    i = q.get('i18n') or {}
                    ci = (i.get('en') or {}) if isinstance(i, dict) else {}
                    # 選択肢翻訳の有無(en) : i18n.en.choices が無ければ欠落とみなす
                    if not (isinstance(i, dict) and i.get('en')): i18n_miss += 1
            tgt = chars.get(lv)
            if daimon in UPPER_READING_LENGTHS and lv in ('N2', 'N1'):
                lo, hi = (85*tgt+99)//100, 115*tgt//100
            else:
                lo, hi = (60*tgt//100, 150*tgt//100) if tgt else (0, 0)
            out_short = sum(1 for x in lens if tgt and x < lo)
            out_long = sum(1 for x in lens if tgt and x > hi)
            per = counts.get(lv)
            stock = f'{nq/per:.0f}回分' if per else '—'
            if daimon == 'tougou_dokkai':
                sets = sum(len(it.get('questions', ())) == per for it in items)
                stock = f'{sets}回分'
            med = int(statistics.median(lens)) if lens else 0
            mn = min(lens) if lens else 0; mx = max(lens) if lens else 0
            qt = ' '.join(f'{k}{v}' for k, v in qtypes.most_common())
            rows.append((name, lv, len(items), nq, med, mn, mx, tgt, lo, hi, out_short, out_long,
                         longest, verbat, lexmatch, dupchoice, i18n_miss, stock, qt))
    # bank-wide passage dup
    dupsets = {k: v for k, v in seen_bodies.items() if len(v) > 1 and k}
    if check:
        # 情報検索(joho)は本文=図版で bigram一致が構造的に高いため攻略耐性は対象外(joho_figure_check.py側)
        LONG_MAX, LEX_MAX = 35, 45
        viol = shape_errors; warn = []
        for (name, lv, npass, nq, med, mn, mx, tgt, lo, hi, os_, ol, lng, vb, lx, dc, i18n, stock, qt) in rows:
            if not nq: continue
            daimon = NAME2DAIMON.get(name)
            m = re.search(r'指示語(\d+)', qt); shiji = int(m.group(1)) if m else 0
            if name != '情報検索':
                lp = 100 * lng // nq; xp = 100 * lx // nq
                if lp > LONG_MAX: viol.append(f'{name}{lv}: 最長={lp}%>{LONG_MAX}')
                if xp > LEX_MAX: viol.append(f'{name}{lv}: 語彙マッチ={xp}%>{LEX_MAX}')
                if (os_ + ol) > 0:
                    issues = viol if daimon in UPPER_READING_LENGTHS and lv in ('N2', 'N1') else warn
                    issues.append(f'{name}{lv}: 字数帯外 短{os_}/長{ol}')
            # 設問数/本文 固定(全大問)
            spec = SPEC_QN.get(daimon, {}).get(lv)
            if spec and nq != npass * spec:
                viol.append(f'{name}{lv}: 設問数/本文不一致 (総設問{nq}≠本文{npass}×{spec})')
            # 指示語必須(中文全級 N5/N4/N3・長文N3)
            if lv in SHIJI_REQ.get(daimon, ()):
                if shiji < 1: viol.append(f'{name}{lv}: 指示語0(必須)')
        if warn:
            print('⚠ 読解 参考(非致命):')
            for w in warn: print('  -', w)
        if viol:
            print('NG 読解 番人:')
            for v in viol: print('  -', v)
            sys.exit(1)
        print(f'OK 読解 番人: 最長≤{LONG_MAX}% 語彙≤{LEX_MAX}% 設問数固定 指示語必須(中文全級/長文N3) (情報検索は字数/図版のみ別ツール)')
        return
    print('=== 読解 攻略耐性・品質 (content/problems/dokkai) ===')
    print('大問       Lv  設問 字数med(min/max) 目標[許容]  帯外(短/長) 最長%(基25) verbatim% 語彙マッチ% 選択肢重複 en訳欠落 在庫/回')
    for (name, lv, npass, nq, med, mn, mx, tgt, lo, hi, os_, ol, lng, vb, lx, dc, i18n, stock, qt) in rows:
        p = lambda x: f'{100*x//nq}%' if nq else '0%'
        print(f'{name:8} {lv}  {nq:4} {med:4}({mn:3}/{mx:4})  {tgt or "-":>4}[{lo}-{hi}]  {os_:2}/{ol:2}  '
              f'{p(lng):>4} {p(vb):>5} {p(lx):>5}  {dc:3} {i18n:4}  {stock}')
        print(f'            └ 設問型: {qt}')
    print(f'\n=== バンク内 本文近重複: {len(dupsets)} 群 ===')
    for k, v in list(dupsets.items())[:10]:
        print(f'  {len(v)}本: {v}')
    if show_ex:
        print('\n(--examples: 個票は別途)')

if __name__ == '__main__':
    main()

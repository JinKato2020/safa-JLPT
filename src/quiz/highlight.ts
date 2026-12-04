// 例文中の対象(語彙語/漢字/文法点)を下線ハイライト用セグメントに分割する共通ロジック。
// 辞書・クイズ・模試などの画面で共通使用。
// 対応: ふりがな「基（ふり）」保持 ・ 変化系(活用語尾の連続かな) ・ A〜B型(離れた複数部分) ・ 1文字対象。
export interface Segment { text: string; hit: boolean; }

/** 読解の傍線部は、本文にそのまま存在する文字列だけを下線にする。 */
export function exactHighlightHits(text: string, targets: readonly string[]): boolean[] {
  const hits = Array<boolean>(text.length).fill(false);
  for (const target of targets) {
    if (!target) continue;
    for (let start = text.indexOf(target); start >= 0; start = text.indexOf(target, start + target.length)) {
      hits.fill(true, start, start + target.length);
    }
  }
  return hits;
}

export function highlightSegments(exampleJa: string, point: string): Segment[] {
  const units: { base: string; disp: string }[] = [];
  const re = /(.)（[^）]*）|([\s\S])/gu; // 「基（ふり）」1組 または 1文字
  let m: RegExpExecArray | null;
  while ((m = re.exec(exampleJa))) units.push({ base: m[1] ?? m[2] ?? '', disp: m[0] });
  const bases = units.map((u) => u.base).join('');
  const flags = new Array<boolean>(units.length).fill(false);
  const KANA = /[぀-ゟ]/;
  // 文法点/語を 〜/～ で分割(A〜B型対応)。各部分を順に探す。
  const parts = point
    .replace(/（[^）]*）/g, '')
    .split(/[〜～]/)
    .map((p) => p.replace(/\s/g, '').trim())
    .filter(Boolean);
  let from = 0;
  for (const part of parts) {
    let at = -1;
    let len = 0;
    // 活用差に強い最長前方一致。1文字対象(区/公 等)も拾えるよう下限は min(2, 長さ)。
    for (let L = part.length; L >= Math.min(2, part.length); L--) {
      const i = bases.indexOf(part.slice(0, L), from);
      if (i >= 0) { at = i; len = L; break; }
    }
    if (at < 0) continue;
    let end = at + len;
    if (len < part.length) while (end < units.length && KANA.test(units[end].base)) end++; // 変化系も下線
    for (let j = at; j < end; j++) flags[j] = true;
    from = end;
  }
  const segs: Segment[] = [];
  for (let i = 0; i < units.length; i++) {
    const last = segs[segs.length - 1];
    if (last && last.hit === flags[i]) last.text += units[i].disp;
    else segs.push({ text: units[i].disp, hit: flags[i] });
  }
  return segs;
}

/** ヒットが1つでもあるか(無ければ下線表示しない判断に使う)。 */
export function hasHit(segs: Segment[]): boolean { return segs.some((s) => s.hit); }

/**
 * ふりがな除去済みの plain 文字列に対し、対象(語/文法点)がヒットする各文字の真偽を返す。
 * ロジックは highlightSegments と同一(〜でA〜B分割・活用差に強い前方一致・変化系も下線)。
 * ルビ描画(RubyText)がセル単位で下線可否を判定するために使う。
 */
export function highlightHits(plain: string, point: string): boolean[] {
  const flags = new Array<boolean>(plain.length).fill(false);
  const KANA = /[぀-ゟ]/;
  const parts = point
    .replace(/（[^）]*）/g, '')
    .split(/[〜～]/)
    .map((p) => p.replace(/\s/g, '').trim())
    .filter(Boolean);
  let from = 0;
  for (const part of parts) {
    let at = -1;
    let len = 0;
    for (let L = part.length; L >= Math.min(2, part.length); L--) {
      const i = plain.indexOf(part.slice(0, L), from);
      if (i >= 0) { at = i; len = L; break; }
    }
    if (at < 0) continue;
    let end = at + len;
    if (len < part.length) while (end < plain.length && KANA.test(plain[end])) end++;
    for (let j = at; j < end; j++) flags[j] = true;
    from = end;
  }
  return flags;
}

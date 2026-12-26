const number = String.raw`\d{1,4}(?:\.\d{1,3})?[a-z]?`;
const reference = new RegExp(
  String.raw`(?:公式|方程式?|(?<![模格方形样范仪款算])式|\b(?:eq(?:uation)?s?\.?))\s*(?:[（(]\s*(${number})\s*[)）]|(${number})(?!\w|\.\d|\s*[%％]))`,
  'gi',
);
export function equationParts(text) {
  const out = [];
  let start = 0;
  for (const hit of text.matchAll(reference)) {
    if (hit.index > start) out.push(text.slice(start, hit.index));
    out.push({ label: hit[0], number: (hit[1] || hit[2]).toLowerCase() });
    start = hit.index + hit[0].length;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}
export function taggedEquations(parsed) {
  const map = new Map();
  function visit(items, depth = 0) {
    if (!items || depth > 20) return;
    for (const [i, t] of items.entries()) {
      if (t.type === 'formula') {
        const tag = t.text.match(/\\tag\*?\{\s*(\d{1,4}(?:\.\d{1,3})?[a-z]?)\s*\}/i);
        const suffix =
          t.block &&
          items[i + 1]?.type === 'text' &&
          items[i + 1].text.match(/^\s*[（(](\d{1,4}(?:\.\d{1,3})?[a-z]?)[)）]/i);
        const id = (tag?.[1] || suffix?.[1])?.toLowerCase();
        if (id)
          map.set(
            id,
            map.has(id) ? null : { ...t, block: true, text: tag ? t.text.replace(tag[0], '') : t.text },
          );
      } else visit(t.tokens || t.items, depth + 1);
    }
  }
  visit(parsed);
  return map;
}
// A label at the right of an equation is not the prose "see Eq. (2)".
export function equationBoxes({ chars, viewBox }, id) {
  const glyphs = Array.from(chars || []).filter((c) => c.c?.trim() && !c.ignorable && c.rect);
  const found = [],
    want = `(${id})`,
    width = viewBox[2] - viewBox[0];
  for (let i = 0; i < glyphs.length; i++) {
    const c = glyphs[i];
    if (!/^[（(]/.test(c.c)) continue;
    let value = '',
      j = i;
    while (value.length < want.length && j < glyphs.length) value += glyphs[j++].c;
    if (value.normalize('NFKC').toLowerCase() !== want) continue;
    const x = (c.rect[0] - viewBox[0]) / width;
    if (x < 0.34 || (x > 0.52 && x < 0.67)) continue;
    const same = (g) => g && Math.abs(g.rect[1] - c.rect[1]) < Math.max(4, c.fontSize * 0.5);
    const before = glyphs[i - 1],
      after = glyphs[j];
    if (same(after) && after.rect[0] - glyphs[j - 1].rect[2] < 18 && after.rect[0] > c.rect[0]) continue;
    const left = glyphs
      .slice(Math.max(0, i - 45), i)
      .filter(same)
      .map((g) => g.c)
      .join('');
    if (/(?:eq(?:uation)?s?\.?|式|see|fig\.?)$/i.test(left)) continue;
    if (!left || (!/[=∑±≈≥≤∫∏∝→≠×+∂∇∞∈−≡√]/u.test(left) && !/[α-ωΑ-Ω]/u.test(left))) continue;
    if (same(before) && c.rect[0] - before.rect[2] < 12 && !/[=∑±≈≥≤∫∏∝]/u.test(left)) continue;
    found.push({ x: c.rect[0], y: (c.rect[1] + c.rect[3]) / 2 });
  }
  return found;
}

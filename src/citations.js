// Interpret the plugin's own reference syntax, never arbitrary model URLs.
const bracket = /[\[【［]([0-9\s:：,，、;；\-‐‑‒–—−~～至#＃]{1,160})[\]】］]/gu;
function parseGroup(raw) {
  const normalized = raw
    .normalize('NFKC')
    .replace(/[‐‑‒–—−~至]/g, '-')
    .replace(/\s*([:#-])\s*/g, '$1');
  const chunks = normalized.trim().split(/\s*[,、;]\s*/);
  if (chunks.length === 1 && /^\d{1,3}$/.test(chunks[0])) return [{ doc: +chunks[0], page: null }];
  let doc;
  const hits = [];
  for (const part of chunks) {
    const m = part.match(/^(?:(\d{1,3}):)?(\d{1,5})(?:-(\d{1,5})|#(\d{1,12}))?$/);
    if (!m) return null;
    if (m[1]) doc = +m[1];
    const first = +m[2],
      last = +(m[3] || m[2]);
    if (!doc || !first || last < first || last - first + hits.length >= 40 || m[4] === '0') return null;
    for (let page = first; page <= last; page++) hits.push({ doc, page, fragment: +m[4] || null });
  }
  return hits;
}
export function citationParts(text) {
  const out = [];
  let cursor = 0;
  for (const m of text.matchAll(bracket)) {
    const hits = parseGroup(m[1]);
    if (!hits) continue;
    if (cursor < m.index) out.push(text.slice(cursor, m.index));
    out.push(...hits.map((hit) => ({ ...hit, raw: m[0] })));
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}
export function citationLabel(hit, multi = false) {
  if (!hit.page) return `文献 ${hit.doc}`;
  return `${multi ? '文献 ' + hit.doc + ' · ' : ''}第 ${hit.page} 页${hit.fragment >= 1000000 ? ' · 选文 ' + (hit.fragment % 1000 || 1000) : hit.fragment ? ' · 片段 ' + hit.fragment : ''}`;
}
export function marker(p) {
  return `[${p.i}${p.n ? ':' + p.n : ''}${p.n && p.fragment ? '#' + p.fragment : ''}]`;
}

// These are bounded text spans, not a guess about printed paragraph or section numbers.
export function spans(text) {
  const parts = [];
  let rest = text.trim();
  while (rest.length > 340) {
    const head = rest.slice(0, 320);
    const sentences = [...head.matchAll(/(?:[.?!。？！](?=\s|[\u3400-\u9fff])|\n\n+)/gu)];
    const stop = sentences.at(-1)?.index;
    let cut = stop >= 95 ? stop + 1 : Math.max(head.lastIndexOf(' '), head.lastIndexOf('\n'));
    if (cut < 100) cut = 300;
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts.flatMap((part) => {
    const sentences = part.split(/(?<=[。！？])\s*|(?<=[.!?])\s+(?=[A-Z\u3400-\u9fff])/u);
    return sentences.length > 1 && sentences.every((x) => x.length >= 16) ? sentences : [part];
  });
}
export function indexedPages(pages) {
  const counts = new Map();
  return pages.flatMap((p) => {
    if (p.fragment) return [p];
    if (!p.n) return [p];
    const key = p.i + ':' + p.n;
    return spans(p.text).map((text) => {
      const fragment = (counts.get(key) || 0) + 1;
      counts.set(key, fragment);
      return {
        ...p,
        text,
        fragment: p.selectionOffset == null ? fragment : 1000000 + p.selectionOffset * 1000 + fragment,
      };
    });
  });
}
export function indexSent(refs, pages) {
  for (const ref of refs) if (ref.pdf) ref.fragments = {};
  for (const p of pages) {
    const ref = refs[p.i - 1];
    if (ref?.pdf && p.n && p.fragment && p.text) ref.fragments[`${p.n}#${p.fragment}`] = p.text;
  }
}
// A history record keeps cited spans only, not an extra copy of the entire PDF.
export function citedRefs(refs, answer) {
  const used = citationParts(answer).filter((h) => h.fragment);
  return refs.map((ref, i) => {
    if (!ref.fragments) return ref;
    const fragments = {};
    for (const h of used) {
      const k = `${h.page}#${h.fragment}`;
      if (h.doc === i + 1 && ref.fragments[k]) fragments[k] = ref.fragments[k];
    }
    return { ...ref, fragments };
  });
}
export function givenSource(ref, hit) {
  if (!hit.fragment) return null;
  return ref?.fragments?.[`${hit.page}#${hit.fragment}`] || null;
}

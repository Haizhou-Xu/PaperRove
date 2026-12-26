// Ranges leave the Markdown DOM intact, including links and copy controls.
export function findRanges(root, query, limit = 1000) {
  const matches = [];
  if (!root || !query.trim()) return matches;
  const literal = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(literal, 'giu');
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4);
  let group = null,
    chars = '',
    nodes = [];
  function flush() {
    let start = 0;
    for (const hit of chars.matchAll(pattern)) {
      const end = hit.index + hit[0].length;
      while (nodes[start].end <= hit.index) start++;
      let last = start;
      while (nodes[last].end < end) last++;
      const range = doc.createRange();
      range.setStart(nodes[start].node, hit.index - nodes[start].start);
      range.setEnd(nodes[last].node, end - nodes[last].start);
      matches.push(range);
      if (matches.length >= limit) break;
    }
    chars = '';
    nodes = [];
  }
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.data || !el) continue;
    const block = el.closest('p,li,h1,h2,h3,h4,td,th,pre,blockquote') || el;
    const skip = el.closest('button,math,.block-actions,.symbol-search,[hidden]');
    if (skip || block !== group) {
      flush();
      if (matches.length >= limit) return matches;
      group = block;
    }
    if (skip) continue;
    nodes.push({ node, start: chars.length, end: chars.length + node.data.length });
    chars += node.data;
  }
  flush();
  return matches;
}

// The blocks and headings in the reader are in vertical document order.
export function firstAfter(nodes, edge, y) {
  let left = 0,
    right = nodes.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (nodes[middle].getBoundingClientRect()[edge] > y) right = middle;
    else left = middle + 1;
  }
  return left;
}

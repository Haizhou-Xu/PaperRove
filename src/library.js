import { retrieve } from './retrieval.js';
import { indexSent } from './citations.js';
import { pack } from './core.js';

const file = () => PathUtils.join(Zotero.Profile.dir, 'paper-lens-library.json');
let catalog,
  queue = Promise.resolve();
export const bookId = (ref) => `${ref.library}:${ref.pdf}`;
export async function books() {
  if (catalog) return catalog;
  const entries = (await IOUtils.exists(file())) ? await IOUtils.readJSON(file()) : [];
  if (!Array.isArray(entries) || entries.some((b) => !b.ref?.pdf || !Array.isArray(b.pages)))
    throw Error('本地知识库格式异常，未覆盖原文件。');
  return (catalog ||= entries);
}
export function updateBooks(add = [], remove = []) {
  const write = queue
    .catch(() => {})
    .then(async () => {
      const ids = new Set([...remove, ...add.map((b) => bookId(b.ref))]);
      const old = await books();
      const next = [...add, ...old.filter((b) => !ids.has(bookId(b.ref)))];
      if (next.length > 200 || next.reduce((s, b) => s + b.size, 0) > 12000000)
        throw Error('本地索引超过 200 篇或 1,200 万字符，请先移除不再需要的文献。');
      if (next.length) await IOUtils.writeJSON(file(), next, { tmpPath: file() + '.tmp' });
      else await IOUtils.remove(file(), { ignoreAbsent: true });
      catalog = next;
      return next;
    });
  queue = write;
  return write;
}
export const flushBooks = () => queue.catch(() => {});

export function searchBooks(entries, question, limit = 12) {
  const pages = entries.flatMap((book, i) => book.pages.map((p) => ({ ...p, i: i + 1 })));
  const hits = retrieve(pages, question, limit, true);
  return hits.pages.map((p) => ({ ...p, ref: entries[p.i - 1].ref }));
}
export function libraryMaterial(entries, question, budget) {
  const hits = searchBooks(entries, question);
  if (!hits.length) throw Error('本地知识库没有匹配的片段，请换关键词或先加入文献。');
  const refs = [],
    ids = new Map(),
    pages = [];
  let title = '',
    length = 0;
  for (const { ref, ...page } of hits) {
    const id = bookId(ref);
    const header = ids.has(id) ? '' : `文献 ${refs.length + 1}：${ref.title.slice(0, 80)}\n`;
    const size = header.length + page.text.length + 32;
    if (length + size > budget) continue;
    length += size;
    if (!ids.has(id)) {
      refs.push({ ...ref });
      ids.set(id, refs.length);
      title += header;
    }
    pages.push({ ...page, i: ids.get(id) });
  }
  if (!pages.length) throw Error('片段超过材料字符上限，请提高上限。');
  const sent = [];
  const result = pack(pages, budget - title.length, question, false, sent);
  indexSent(refs, sent);
  return {
    refs,
    text: title + result.text,
    shortened: true,
    coverage: `${refs.length} 篇 · ${sent.length} 个片段`,
  };
}

import {
  defaults,
  endpoint,
  matchQuote,
  pack,
  parseRange,
  semanticRank,
  upgradeCommands,
  withNewCommands,
  fullAnalysisParts,
} from './core.js';
import { escapeHTML, noteHTML, noteBody } from './notes.js';
import { clearJobs } from './checkpoints.js';
import { productName, readingTitle, readingTitles } from './brand.js';
import { books, updateBooks, libraryMaterial, bookId } from './library.js';
import { indexedPages, indexSent, givenSource } from './citations.js';
import { equationBoxes } from './equations.js';
import { mediaIndex, symbolMatches } from './research.js';
import {
  activeReader,
  selectedItems,
  selectedCollection,
  isLibrary,
  libraryView,
  mainWindow,
  selectLibraryItem,
  openNote,
  initPicker,
  fileName,
} from './host-compat.js';
const pref = 'paperLens.settings',
  keys = new Map();
export const uid = () => Zotero.Utilities.generateObjectKey() + Date.now().toString(36);
export function config() {
  const saved = JSON.parse(Zotero.Prefs.get(pref) || '{}');
  const c = { ...defaults(), ...saved };
  c.commands = withNewCommands(upgradeCommands(c.commands, saved.analysisScopeVersion));
  return c;
}
export function saveConfig(c) {
  const changed = config().saveHistory !== c.saveHistory;
  Zotero.Prefs.set(pref, JSON.stringify(c));
  if (changed) {
    clearJobs();
    data = [];
    for (const reset of historyResets) reset();
  }
}
export const active = (c) => c.profiles.find((p) => p.id === c.active) || c.profiles[0];
function realm(p) {
  // Do not rename: Zotero's existing saved credentials are keyed by this realm.
  return 'Paper Lens ' + p.id + ' ' + endpoint(p.url);
}
function saved(p) {
  return Services.logins.findLogins('chrome://paperlens', null, realm(p))[0];
}
export function secret(p) {
  if (!p.url) return '';
  return keys.get(realm(p)) || (p.remember ? saved(p)?.password : '') || '';
}
export async function storeKey(p, key) {
  const id = realm(p);
  keys.delete(id);
  if (p.remember) {
    const old = saved(p);
    if (old) Services.logins.removeLogin(old);
    if (key) {
      const login = Components.classes['@mozilla.org/login-manager/loginInfo;1'].createInstance(
        Components.interfaces.nsILoginInfo,
      );
      login.init('chrome://paperlens', null, id, p.id, key, '', '');
      await Services.logins.addLoginAsync(login);
    }
  } else if (key) keys.set(id, key);
}
export function forget(p) {
  if (!p.url) return;
  keys.delete(realm(p));
  if (p.remember) {
    const entry = saved(p);
    if (entry) Services.logins.removeLogin(entry);
  }
}
let data = [],
  writes = Promise.resolve();
const historyResets = new Set();
export function onHistoryReset(reset) {
  historyResets.add(reset);
  return () => historyResets.delete(reset);
}
const path = () => PathUtils.join(Zotero.Profile.dir, 'paper-lens-history.json');
export async function loadHistory() {
  if (!config().saveHistory) return clearHistory();
  if (await IOUtils.exists(path())) {
    const a = await IOUtils.readJSON(path());
    if (Array.isArray(a) && config().saveHistory) data = a;
  }
}
export const history = () => data;
export function put(row, remove = false) {
  // Capture the decision at enqueue time. A later opt-in must never flush a private turn.
  const enabled = config().saveHistory;
  data = enabled ? data.filter((d) => d.id !== row.id) : [];
  if (enabled && !remove && row.messages.length) data.unshift({ ...row, updated: Date.now() });
  const snapshot = data;
  writes = writes
    .catch(() => {})
    .then(async () => {
      if (!enabled || !config().saveHistory) {
        await IOUtils.remove(path(), { ignoreAbsent: true });
        return;
      }
      await IOUtils.writeJSON(path(), snapshot, { tmpPath: path() + '.tmp' });
    });
  return writes;
}
export function flush() {
  return writes;
}
export async function clearHistory() {
  data = [];
  await put({ id: '' }, true);
}
const titleOf = (item) =>
  item?.isNote() ? item.getNoteTitle() : item?.getField('title') || '未命名文献';
const parentOf = (item) => (item?.isRegularItem() ? item : item?.parentItem);
const refOf = (item) => ({
  library: item.libraryID,
  key: item.key,
  title: titleOf(parentOf(item) || item),
  note: item.isNote() ? item.key : null,
});
const lookup = (ref) => Zotero.Items.getByLibraryAndKey(ref.library, ref.key);
function itemOf(ref) {
  const item = lookup(ref);
  if (!item || item.deleted) throw Error('原条目不存在或已移到回收站。');
  return item;
}
export function editor(win) {
  const view = libraryView(win);
  if (isLibrary(win) && win.ZoteroPane?.getLibraryView && !view) return;
  return [...(view || win.document).querySelectorAll('note-editor')].find(
    (el) =>
      el.getBoundingClientRect().width &&
      el.getBoundingClientRect().height &&
      el._editorInstance?._item?.id,
  )?._editorInstance;
}
export function current(win) {
  const tabs = win.Zotero_Tabs,
    reader = activeReader(win),
    lib = isLibrary(win);
  const editing = editor(win);
  let selected = reader ? [Zotero.Items.get(reader.itemID)] : selectedItems(win);
  if (!reader && editing && (!tabs || !lib || !selected.length)) selected = [editing._item];
  const refs = selected.filter(Boolean).map(refOf),
    title = refs.length > 1 ? `已选 ${refs.length} 篇文献` : refs[0]?.title || '新对话';
  const key =
    refs
      .map((r) => r.library + '_' + r.key)
      .sort()
      .join(',') || 'blank';
  return { win, reader, refs, title, key, editing, tabID: tabs?.selectedID };
}
function info(item) {
  const paper = parentOf(item) || item;
  return [
    titleOf(paper),
    paper.getField('firstCreator'),
    paper.getField('date'),
    paper.getField('publicationTitle'),
    paper.getField('DOI'),
    paper.getField('abstractNote'),
    paper
      .getTags()
      .map((t) => t.tag)
      .join(', '),
  ]
    .filter(Boolean)
    .join('\n');
}
function pdfView(reader) {
  return reader?._internalReader?._primaryView;
}
function appOf(reader) {
  return pdfView(reader)?._iframeWindow?.PDFViewerApplication;
}
export function pageNow(reader) {
  return appOf(reader)?.pdfViewer?.currentPageNumber || 1;
}
function capturePage(ctx) {
  const n = pageNow(ctx.reader);
  const view = appOf(ctx.reader)?.pdfViewer?.getPageView(n - 1);
  const canvas = view?.canvas || view?.div?.querySelector('canvas');
  if (!canvas?.width || !canvas?.height) throw Error('请打开 PDF，等待当前页加载完成。');
  const tmp = ctx.win.document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
  const scale = Math.min(1, 1800 / Math.max(canvas.width, canvas.height));
  tmp.width = canvas.width * scale;
  tmp.height = canvas.height * scale;
  const context = tmp.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, tmp.width, tmp.height);
  context.drawImage(canvas, 0, 0, tmp.width, tmp.height);
  return { n, image: tmp.toDataURL('image/jpeg', 0.9) };
}
async function pdfFor(item) {
  if (item.isPDFAttachment()) return item;
  const paper = parentOf(item);
  if (!paper?.isRegularItem()) return null;
  const best = await paper.getBestAttachment();
  if (best?.isPDFAttachment()) return best;
  return paper
    .getAttachments()
    .map((id) => Zotero.Items.get(id))
    .find((a) => a.isPDFAttachment());
}
function liveReader(id, owner) {
  const rows =
    Zotero.Reader?._readers?.filter(
      (r) => r.itemID === id && appOf(r)?.pdfDocument && !r._window?.closed,
    ) || [];
  return (
    rows.find((r) => r._window === owner && r.tabID === owner?.Zotero_Tabs?.selectedID) ||
    rows.find((r) => r._window === owner) ||
    (owner?.ZoteroPane?.getLibraryView ? null : rows[0])
  );
}
const labelCache = new WeakMap();
const figures = new WeakMap();
function openPDF(ref) {
  const pdf = ref?.pdf && Zotero.Items.getByLibraryAndKey(ref.library, ref.pdf);
  const reader = pdf && !pdf.deleted && liveReader(pdf.id),
    inside = pdfView(reader)?._iframeWindow,
    doc = appOf(reader)?.pdfDocument;
  if (!doc?.getPageData) throw Error('请先打开对应 PDF。');
  return { pdf, inside, doc };
}
export async function mediaRows(ref, term) {
  const { pdf, doc } = openPDF(ref);
  if (term) return symbolMatches(await pdfPages(pdf, null, {}), term);
  if (!figures.has(doc))
    figures.set(
      doc,
      pdfPages(pdf, null, {})
        .then(mediaIndex)
        .catch((e) => {
          figures.delete(doc);
          throw e;
        }),
    );
  return figures.get(doc);
}
export async function previewFigure(ref, hit, signal) {
  const { doc, inside } = openPDF(ref),
    cu = Components.utils;
  const hits = (await mediaRows(ref)).filter((r) => r.kind === hit.kind && r.number === hit.number);
  if (!hits.length) throw Error('未发现对应图注。');
  if (hits.length !== 1) return { candidates: hits };
  const found = hits[0];
  if (signal.aborted) return;
  const page = cu.waiveXrays(await doc.getPage(found.page));
  const base = page.getViewport(cu.cloneInto({ scale: 1 }, inside));
  const scale = Math.min(2.4, 1450 / base.width, 1900 / base.height);
  if (!(scale > 0 && Number.isFinite(scale))) throw Error('无法预览此页面。');
  const viewport = page.getViewport(cu.cloneInto({ scale }, inside)),
    canvas = inside.document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const opts = cu.cloneInto({}, inside);
  opts.viewport = viewport;
  opts.canvasContext = canvas.getContext('2d');
  if (signal.aborted) return;
  const task = page.render(opts),
    cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await task.promise;
    return { ...found, image: canvas.toDataURL('image/png') };
  } finally {
    signal.removeEventListener('abort', cancel);
    canvas.width = 0;
  }
}
export async function previewEquation(ref, id, signal) {
  const pdf = ref?.pdf && Zotero.Items.getByLibraryAndKey(ref.library, ref.pdf);
  const reader = pdf && !pdf.deleted && liveReader(pdf.id),
    inside = pdfView(reader)?._iframeWindow;
  const doc = appOf(reader)?.pdfDocument;
  if (!doc?.getPageData) throw Error('请先打开对应 PDF。');
  const cu = Components.utils;
  let labels = labelCache.get(doc);
  if (!labels) {
    labels = pdfPages(pdf, null, {})
      .then((pages) => {
        const index = new Map();
        for (const { n, text } of pages) {
          if (!n) continue;
          for (const hit of text.matchAll(/[（(]\s*(\d{1,4}(?:\.\d{1,3})?[a-z]?)\s*[）)]/gi)) {
            const key = hit[1].toLowerCase();
            if (!index.has(key)) index.set(key, new Set());
            index.get(key).add(n);
          }
        }
        return index;
      })
      .catch((e) => {
        labelCache.delete(doc);
        throw e;
      });
    labelCache.set(doc, labels);
  }
  const candidates = (await labels).get(id) || new Set();
  if (candidates.size > 24) throw Error('同号候选过多，无法唯一定位。');
  let found;
  for (const n of candidates) {
    if (signal.aborted) return;
    const data = await doc.getPageData(cu.cloneInto({ pageIndex: n - 1 }, inside));
    for (const point of equationBoxes(data, id)) {
      if (found) throw Error('存在多个同号公式，请核对原文。');
      found = { ...point, n };
    }
  }
  if (!found) throw Error('未能在 PDF 中定位此编号。');
  if (signal.aborted) return;
  // Render only a strip on a detached canvas in Zotero's own PDF.js frame.
  const page = cu.waiveXrays(await doc.getPage(found.n));
  const base = page.getViewport(cu.cloneInto({ scale: 1 }, inside));
  const scale = Math.min(2.5, 1600 / base.width);
  if (!Number.isFinite(scale) || scale <= 0 || base.rotation % 180)
    throw Error('此页面方向不支持预览。');
  const vp = page.getViewport(cu.cloneInto({ scale }, inside));
  const [, y] = vp.convertToViewportPoint(found.x, found.y);
  const top = Math.max(0, Math.round(y - 46 * scale)),
    canvas = inside.document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(Math.min(92 * scale, vp.height - top));
  const opts = cu.cloneInto({ transform: [1, 0, 0, 1, 0, -top] }, inside);
  opts.canvasContext = canvas.getContext('2d');
  opts.viewport = vp;
  if (signal.aborted) return;
  const task = page.render(opts),
    cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await task.promise;
    return { page: found.n, image: canvas.toDataURL('image/png') };
  } finally {
    signal.removeEventListener('abort', cancel);
    canvas.width = 0;
  }
}
// Zotero 10 reader page proxies don't expose PDF.js getTextContent().
// Extract through the worker, then filter locally before constructing a model request.
const indexCache = new Map();
export function clearIndex() {
  indexCache.clear();
}
export async function indexBooks(ctx, signal, report) {
  if (!ctx.refs.length || ctx.refs.length > 24) throw Error('请选择 1 至 24 篇文献。');
  const added = new Map();
  let missing = 0;
  for (const [index, r] of ctx.refs.entries()) {
    if (signal.aborted) throw Error('已取消索引');
    report(index + 1, ctx.refs.length);
    try {
      const pdf = await pdfFor(itemOf(r));
      if (!pdf) throw Error();
      const stats = { read: 0, total: 0, unknown: false };
      const file = await IOUtils.stat(await pdf.getFilePathAsync());
      const rows = await fullPages(pdf, signal, stats);
      const pages = indexedPages(rows.map((p) => ({ ...p, i: 1 })))
        .filter((p) => p.n && p.text)
        .map(({ n, fragment, text }) => ({ n, fragment, text }));
      if (!pages.length) throw Error();
      const ref = { ...r, pdf: pdf.key, totalPages: stats.total };
      added.set(bookId(ref), {
        ref,
        pages,
        stamp: [file.size, file.lastModified],
        size: pages.reduce((n, p) => n + p.text.length, 0),
        updated: Date.now(),
      });
    } catch {
      missing++;
    }
  }
  if (signal.aborted) throw Error('已取消索引');
  if (!added.size) throw Error('未找到可按页索引的 PDF 文字层。');
  await updateBooks([...added.values()]);
  return `已索引 ${added.size} 篇${missing ? `，跳过 ${missing} 篇` : ''}`;
}
async function checkedLibrary(question, budget) {
  const entries = await books();
  const material = libraryMaterial(entries, question, budget);
  for (const ref of material.refs) {
    const book = entries.find((b) => bookId(b.ref) === bookId(ref));
    const pdf = itemOf({ library: ref.library, key: ref.pdf });
    const stat = await IOUtils.stat(await pdf.getFilePathAsync());
    if (stat.size !== book.stamp[0] || stat.lastModified !== book.stamp[1])
      throw Error('本地 PDF 已更改，请更新索引后再提问。');
  }
  return material;
}
async function fullPages(attachment, signal, stats) {
  const path = await attachment.getFilePathAsync();
  if (!path) return pdfPages(attachment, null, signal, stats);
  const file = await IOUtils.stat(path),
    stamp = [path, file.size, file.lastModified].join(':');
  let record = indexCache.get(attachment.id);
  if (!record || record.stamp !== stamp) {
    const counts = { total: 0, read: 0, unknown: false };
    const pages = await pdfPages(attachment, null, signal, counts);
    record = {
      stamp,
      counts,
      pages,
      index: indexedPages(pages.filter((p) => p.text).map((p) => ({ ...p, i: 1 }))),
    };
    if (file.size <= 80000000) {
      if (indexCache.size >= 4) indexCache.delete(indexCache.keys().next().value);
      indexCache.set(attachment.id, record);
    }
  }
  stats.total += record.counts.total;
  stats.read += record.counts.read;
  stats.unknown ||= record.counts.unknown;
  return record.index;
}
export async function pdfPages(attachment, nums, signal, stats) {
  if (signal.aborted) throw Error('已停止');
  const max = nums ? Math.max(...nums) : null;
  let result;
  try {
    result = await Zotero.PDFWorker.getFullText(attachment.id, max, true);
  } catch {
    if (!nums) throw Error('无法读取 PDF，请检查附件是否已下载或受密码保护。');
  }
  if (signal.aborted) throw Error('已停止');
  const pages = (result?.text || '').split('\f').map((text, i) => ({ n: i + 1, text: text.trim() }));
  const boundariesMissing = Number(result?.extractedPages) > pages.length;
  if (stats && !nums) {
    stats.total += Number(result?.totalPages) || Number(result?.extractedPages) || pages.length;
    if (boundariesMissing) stats.unknown = true;
    else stats.read += pages.filter((p) => p.text).length;
  }
  if (!nums) return boundariesMissing ? [{ text: result.text.trim(), n: null }] : pages;
  const wanted = boundariesMissing ? [] : pages.filter((p) => nums.includes(p.n));
  const byPage = new Map(wanted.map((page) => [page.n, page]));
  const gaps = nums.filter((n) => !byPage.get(n)?.text);
  if (!gaps.length) return wanted;
  const reader = liveReader(attachment.id),
    doc = appOf(reader)?.pdfDocument;
  if (!doc?.getPageData) {
    if (boundariesMissing || !result) throw Error('当前无法按页取字，请打开 PDF 后重试。');
    return wanted;
  }
  for (const n of gaps) {
    if (signal.aborted) throw Error('已停止');
    if (n > doc.numPages) continue;
    try {
      const page = await doc.getPageData(
        Components.utils.cloneInto({ pageIndex: n - 1 }, pdfView(reader)._iframeWindow),
      );
      const text = Array.from(page.chars || [], (c) =>
        c.ignorable ? '' : (c.c || '') + (c.lineBreakAfter ? '\n' : c.spaceAfter ? ' ' : ''),
      )
        .join('')
        .trim();
      if (text) byPage.set(n, { n, text });
    } catch {
      // Leave this page in the missing list, but keep the rest of the requested range.
    }
  }
  if (signal.aborted) throw Error('已停止');
  return nums.map((n) => byPage.get(n)).filter(Boolean);
}

function pageRanges(pages) {
  const ranges = [];
  for (const n of pages) {
    const last = ranges.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else ranges.push([n, n]);
  }
  return ranges.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join('、');
}
function noteText(note) {
  return (
    Zotero.Utilities.Internal?.extractTextFromHTML?.(note.getNote()) ||
    new DOMParser().parseFromString(note.getNote(), 'text/html').body.textContent
  );
}
export function selectedNoteText(ed) {
  return ed?._iframeWindow?.getSelection()?.toString()?.trim() || '';
}
export async function collect(
  ctx,
  mode,
  question,
  cfg,
  selection,
  pagesInput,
  signal,
  fullAnalysis = false,
) {
  const stats = { read: 0, total: 0, unknown: false };
  const gaps = [];
  let refs = ctx.refs.map((r) => ({ ...r })),
    pages = [],
    image,
    missing = [];
  if (mode === 'chat') return { refs: refs.map((r) => ({ ...r, sentPages: [] })), text: '' };
  if (mode === 'library') return checkedLibrary(question, cfg.budget);
  if (mode === 'collection') {
    const c = selectedCollection(ctx.win);
    if (!c) throw Error('请先在文献库中选择一个分类。');
    refs = c
      .getChildItems()
      .filter((x) => x.isRegularItem())
      .map(refOf);
    if (refs.length > 500) throw Error('分类超过 500 篇，请选择更小的分类。');
  }
  if (mode === 'note') {
    const ed = ctx.editing,
      notes = ed ? [ed._item] : refs.map(itemOf).filter((i) => i.isNote());
    if (!notes.length) throw Error('请打开笔记或选中一条笔记。');
    refs = notes.map(refOf);
    pages = notes.map((n, j) => ({ i: j + 1, text: selectedNoteText(ed) || noteText(n) }));
  } else if (mode === 'selection') {
    if (!selection?.text || selection.id !== ctx.reader?.itemID)
      throw Error('请在 PDF 中选中文字，从选文菜单发起提问。');
    pages.push({
      i: 1,
      n: selection.position?.pageIndex + 1,
      text: selection.text,
      selectionOffset: Number(selection.sortIndex?.split('|')[1]) || 0,
    });
    refs[0].pdf = refs[0].key;
  } else if (mode === 'image') {
    const capture = capturePage(ctx);
    const n = capture.n;
    image = capture.image;
    pages.push({ i: 1, n, text: '随附本页截图' });
    refs[0].pdf = refs[0].key;
  } else {
    if (!refs.length) throw Error('请先选择文献或打开 PDF。');
    const nums =
      mode === 'first'
        ? [1, 2]
        : mode === 'page'
          ? [pageNow(ctx.reader)]
          : mode === 'range'
            ? parseRange(pagesInput)
            : null;
    if (mode === 'page' && !ctx.reader) throw Error('请先打开要阅读的 PDF。');
    if (!['collection', 'items'].includes(mode) && refs.length > 24)
      throw Error('一次最多读取 24 篇 PDF。');
    for (const [j, r] of refs.entries()) {
      if (signal.aborted) throw Error('已停止');
      const i = j + 1,
        item = itemOf(r);
      if (mode === 'items' || mode === 'collection') {
        pages.push({ i, text: info(item) });
        continue;
      }
      const pdf = await pdfFor(item);
      if (!pdf) {
        missing.push(i);
        if (nums) stats.total += nums.length;
        continue;
      }
      r.pdf = pdf.key;
      if (mode === 'annotations') {
        for (const a of pdf.getAnnotations()) {
          let n = JSON.parse(a.annotationPosition).pageIndex + 1;
          pages.push({
            i,
            n,
            text: [a.annotationText, a.annotationComment].filter(Boolean).join(' · '),
          });
        }
      } else {
        const priorTotal = stats.total;
        const parts = (
          nums ? await pdfPages(pdf, nums, signal, stats) : await fullPages(pdf, signal, stats)
        ).filter((x) => x.text);
        if (nums) {
          const read = new Set(parts.map((x) => x.n));
          const absent = nums.filter((n) => !read.has(n));
          stats.total += nums.length;
          stats.read += read.size;
          if (absent.length)
            gaps.push(`${refs.length > 1 ? `文献 ${i} ` : ''}第 ${pageRanges(absent)} 页`);
        }
        if (!nums && stats.total > priorTotal) r.totalPages = stats.total - priorTotal;
        if (!parts.length) {
          missing.push(i);
          continue;
        }
        pages.push(...parts.map((p) => ({ ...p, i })));
      }
    }
  }
  if (!pages.some((p) => p.text.trim()))
    throw Error(
      mode === 'annotations'
        ? '未找到文字标注或评论。'
        : gaps.length
          ? `未取到文字：${gaps.join('；')}。请检查页码或 PDF 文字层。`
          : '没读到文字，请检查页码、附件下载状态或 PDF 文字层。',
    );
  const anchorText = ['full', 'first', 'page', 'range', 'selection', 'search'].includes(mode);
  if (anchorText) pages = indexedPages(pages);
  if (fullAnalysis && mode === 'full') {
    const header = refs.map((r, i) => `文献 ${i + 1}：${r.title.slice(0, 200)}`).join('\n') + '\n';
    const budget = cfg.budget - header.length;
    if (budget < 500) throw Error('文献数量过多，请提高材料字符上限或减少所选文献。');
    const parts = fullAnalysisParts(pages, budget).map((text) => header + text);
    indexSent(refs, pages);
    const incomplete = !!missing.length || (!stats.unknown && stats.read < stats.total);
    return {
      refs,
      missing,
      incomplete,
      text: parts.length === 1 ? parts[0] : '',
      parts: parts.length > 1 ? parts : null,
      coverage: stats.unknown ? '页码无法区分' : `已取字 ${stats.read}/${stats.total} 页`,
    };
  }
  const p = active(cfg),
    useVector = mode === 'search' && p.embedding?.trim();
  if (useVector) pages = await semanticRank(pages, question, p, secret(p), signal);
  const sent = [];
  const result = pack(
    pages,
    cfg.budget,
    question,
    !useVector && (mode === 'search' || mode === 'collection'),
    sent,
  );
  indexSent(refs, sent);
  if (['range', 'first', 'page'].includes(mode)) {
    result.incomplete = gaps.length > 0 || missing.length > 0;
    result.coverage = `已取字 ${stats.read}/${stats.total} 页`;
    if (gaps.length) {
      result.unread = gaps.join('；');
      result.coverage += ` · 未取字：${result.unread}`;
    }
  }
  if (useVector) result.shortened = true;
  const included = new Set(sent.map((p) => p.i));
  if (mode !== 'selection' && mode !== 'note')
    result.text =
      refs
        .map((r, j) => (included.has(j + 1) ? `文献 ${j + 1}：${r.title}` : ''))
        .filter(Boolean)
        .join('\n') +
      '\n' +
      result.text;
  return {
    ...result,
    refs,
    image,
    page: image ? pages[0].n : null,
    missing,
    selection: mode === 'selection' ? selection : null,
  };
}
export async function locateCitation(ref, hit, active = () => true, owner) {
  const pdf = ref.pdf
    ? Zotero.Items.getByLibraryAndKey(ref.library, ref.pdf)
    : await pdfFor(itemOf(ref));
  if (!pdf?.isPDFAttachment() || pdf.deleted) throw Error('找不到这条引用对应的 PDF 附件。');
  if (!active()) return;
  const preferred = owner ? mainWindow(owner) : undefined;
  let reader = liveReader(pdf.id, preferred);
  if (!reader) {
    reader = await Zotero.Reader.open(
      pdf.id,
      undefined,
      preferred?.ZoteroPane?.getLibraryView ? { window: preferred } : {},
    );
    for (let i = 0; !reader && i < 40 && active(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      reader = liveReader(pdf.id, preferred);
    }
  }
  if (!reader) throw Error('阅读器尚未就绪，请稍后重试。');
  await reader._initPromise;
  const doc = appOf(reader)?.pdfDocument,
    n = hit.page;
  if (!doc) throw Error('无法打开引用的 PDF。');
  if (!Number.isInteger(n) || n < 1 || n > doc.numPages)
    throw Error(`页码无效：这份 PDF 共 ${doc.numPages} 页。`);
  const pageIndex = n - 1,
    quote = givenSource(ref, hit);
  let found,
    excerpt = '',
    printed = '';
  try {
    const page = await doc.getPageData(
      Components.utils.cloneInto({ pageIndex }, pdfView(reader)._iframeWindow),
    );
    if (quote) found = matchQuote(page.chars, quote, pageIndex, page.viewBox);
    if (!found)
      excerpt = Array.from(page.chars, (c) =>
        c.ignorable
          ? ''
          : (c.c || '') + (c.paragraphBreakAfter ? '\n' : c.lineBreakAfter || c.spaceAfter ? ' ' : ''),
      )
        .join('')
        .trim();
    printed = String(pdfView(reader)?._getPageLabel?.(pageIndex, true) || '');
  } catch {
    /* Page-level navigation is still available without character coordinates. */
  }
  if (!active()) return;
  const tabs = reader._window.Zotero_Tabs;
  if (reader.tabID && tabs && tabs.selectedID !== reader.tabID) tabs.select(reader.tabID);
  reader._window.focus();
  if (found && pageNow(reader) !== n) await reader.navigate({ pageIndex });
  if (active()) await reader.navigate(found ? { position: found.position } : { pageIndex });
  if (!found && !excerpt) {
    try {
      excerpt = (await pdfPages(pdf, [n], {}))[0]?.text || '';
    } catch {}
  }
  return {
    matched: !!found,
    text: found?.text || excerpt,
    printed: printed !== String(n) ? printed : '',
  };
}
export async function go(ref, page, owner) {
  if (page) return locateCitation(ref, { page }, undefined, owner);
  return selectLibraryItem(mainWindow(owner), itemOf(ref).id);
}
function linksFor(m) {
  return (m.refs || []).map((r) => {
    if (!r.pdf) return '';
    const lib = Zotero.Libraries.get(r.library);
    const dir =
      lib?.libraryType === 'group'
        ? `groups/${lib.groupID}`
        : r.library === Zotero.Libraries.userLibraryID
          ? 'library'
          : '';
    return dir ? `zotero://open-pdf/${dir}/items/${r.pdf}` : '';
  });
}
export function readingNotes(ref) {
  if (!ref) return [];
  const owner = parentOf(itemOf(ref));
  if (!owner?.isRegularItem()) return [];
  return owner
    .getNotes()
    .map((id) => Zotero.Items.get(id))
    .filter((x) => x && !x.deleted && x.isNote())
    .map((x) => ({ library: x.libraryID, key: x.key, title: x.getNoteTitle() || '未命名笔记' }));
}
export async function appendReading(win, m) {
  if (m.refs?.length !== 1) throw Error('仅支持单篇文献的精读笔记。');
  const ref = m.refs[0],
    owner = parentOf(itemOf(ref));
  if (!owner?.isRegularItem() || !owner.isEditable()) throw Error('请先选择一篇可编辑的文献条目。');
  const prior = readingNotes(ref).filter((n) => readingTitles.has(n.title));
  if (prior.length > 1) throw Error('存在多份新旧精读笔记，请先重命名并仅保留一份目标笔记。');
  const note = prior.length ? itemOf(prior[0]) : null;
  if (note && !note.isEditable()) throw Error('精读笔记只读。');
  const before = note?.getNote() || '';
  const section = noteBody(m, linksFor(m), true);
  if (before.includes(section)) throw Error('这条回答已在精读笔记中。');
  if (
    !win.confirm(
      `为「${titleOf(owner)}」${note ? '追加到现有' : '新建'}「${prior[0]?.title || readingTitle}」？`,
    )
  )
    return false;
  if (
    note &&
    (note.deleted ||
      note.parentID !== owner.id ||
      note.getNote() !== before ||
      editor(win)?._item?.id === note.id)
  )
    throw Error('笔记正在编辑或已更改，请关闭编辑器后重试。');
  const n = note || new Zotero.Item('note');
  if (!note) {
    n.libraryID = owner.libraryID;
    n.parentID = owner.id;
  }
  n.setNote((before || `<h1>${readingTitle}</h1>`) + section);
  await n.saveTx();
  return { library: n.libraryID, key: n.key };
}
export function openSavedNote(ref, owner) {
  const note = itemOf(ref);
  if (!note.isNote()) throw Error('原笔记不存在。');
  return openNote(mainWindow(owner), note.id);
}
export async function saveNote(win, m, insert = false) {
  if (insert) {
    const html = noteHTML(m.text, linksFor(m), m.refs);
    const ed = editor(win);
    if (!ed || ed._readOnly || !ed._item.isEditable()) throw Error('请先打开一条可编辑的笔记。');
    if (!win.confirm('将回答插入「' + titleOf(ed._item) + '」当前光标处？选中的文字可能会被替换。'))
      return false;
    if (editor(win) !== ed) throw Error('笔记已切换，请重试。');
    ed._postMessage({ action: 'insertHTML', pos: null, html });
    return true;
  }
  const answers = Array.isArray(m) ? m : [m];
  if (!answers.length) return false;
  const parents = answers.map((a) => (a.refs?.length === 1 ? parentOf(itemOf(a.refs[0])) : null));
  const parent = parents[0] && parents.every((x) => x?.id === parents[0].id) ? parents[0] : null;
  const title = Array.isArray(m) ? '对话记录' : m.commandName || '问答';
  const heading = `<h1>${escapeHTML(title)} · ${escapeHTML(parent ? titleOf(parent) : answers[0].refs?.[0]?.title || productName)}</h1>`;
  const html = heading + answers.map((a) => noteBody(a, linksFor(a), Array.isArray(m))).join('');
  if (
    !win.confirm(
      `${title} · ${answers.length} 条回答\n` +
        (parent ? '在「' + titleOf(parent) + '」下新建子笔记？' : '在个人文献库新建独立笔记？'),
    )
  )
    return false;
  if (parent && !parent.isEditable()) throw Error('条目为只读。');
  const n = new Zotero.Item('note');
  n.libraryID = parent?.libraryID || Zotero.Libraries.userLibraryID;
  if (parent) n.parentID = parent.id;
  n.setNote(html);
  await n.saveTx();
  return { library: n.libraryID, key: n.key };
}
export const colors = {
  背景: '#2ea8e5',
  方法: '#a28ae5',
  结果: '#5fb236',
  局限: '#ff6666',
  结论: '#f19837',
  重点: '#ffd400',
};
export async function highlight(win, ref, suggestion, color, selection) {
  const pdf = Zotero.Items.getByLibraryAndKey(ref.library, ref.pdf);
  if (!pdf || pdf.deleted || !pdf.isEditable()) throw Error('附件不可写。');
  const n = suggestion.page,
    reader = liveReader(pdf.id, mainWindow(win));
  let found;
  if (selection && selection.id === pdf.id && selection.position?.rects && selection.sortIndex) {
    found = { text: selection.text, position: selection.position, sortIndex: selection.sortIndex };
  } else {
    if (!reader) throw Error('请先点击页码打开原 PDF，加载完成后再写入。');
    const doc = appOf(reader).pdfDocument;
    if (n > doc.numPages) throw Error('引用页码超出原文。');
    const args = Components.utils.cloneInto({ pageIndex: n - 1 }, pdfView(reader)._iframeWindow);
    const page = await doc.getPageData(args);
    found = matchQuote(page.chars, suggestion.quote, n - 1, page.viewBox);
  }
  if (!found) throw Error('本页未找到唯一匹配的原句，未写入。');
  if (
    pdf
      .getAnnotations()
      .some((a) => a.annotationSortIndex === found.sortIndex && a.annotationText === found.text)
  )
    throw Error('相同位置已有此标注。');
  if (
    !win.confirm(
      `在「${ref.title}」第 ${n} 页添加高亮和评论？\n\n${found.text.slice(0, 280)}\n\n${suggestion.comment.slice(0, 240)}`,
    )
  )
    return false;
  await Zotero.Annotations.saveFromJSON(pdf, {
    ...found,
    key: Zotero.Utilities.generateObjectKey(),
    type: 'highlight',
    color,
    comment: escapeHTML(suggestion.comment),
    pageLabel: String(selection?.pageLabel || pdfView(reader)?._getPageLabel?.(n - 1, true) || n),
    tags: [],
  });
  return true;
}
export async function addTags(win, ref, tags) {
  const paper = parentOf(itemOf(ref));
  if (!paper?.isEditable()) throw Error('需要可编辑的文献条目。');
  if (!win.confirm(`给「${ref.title}」添加标签：${tags.join('、')}？`)) return false;
  for (const tag of tags) paper.addTag(tag);
  await paper.saveTx();
  return true;
}
export function copy(text) {
  Components.classes['@mozilla.org/widget/clipboardhelper;1']
    .getService(Components.interfaces.nsIClipboardHelper)
    .copyString(text);
}
export async function exportText(win, title, text, ext = 'md') {
  const fp = Components.classes['@mozilla.org/filepicker;1'].createInstance(
    Components.interfaces.nsIFilePicker,
  );
  initPicker(fp, win, '导出 ' + ext, fp.modeSave);
  fp.defaultString = fileName(title, ext);
  fp.defaultExtension = ext;
  const code = await new Promise((resolve) => fp.open(resolve));
  if (code === fp.returnCancel) return false;
  await IOUtils.writeUTF8(fp.file.path, text);
  return true;
}

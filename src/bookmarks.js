// A bookmark is a self-contained snapshot, independent of chat retention.
import { initPicker } from './host-compat.js';
const path = () => PathUtils.join(Zotero.Profile.dir, 'paperrove-bookmarks.json');
const string = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');
const key = (s) => (typeof s === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(s) ? s : '');
export const folderName = (s) =>
  string(s, 240)
    .split('/')
    .map((x) => x.trim())
    .filter((x) => x && x !== '*')
    .slice(0, 8)
    .join('/');
function safeRef(r) {
  if (!Number.isSafeInteger(r?.library) || !key(r.key)) throw Error('书签的文献引用无效。');
  const fragments = Object.fromEntries(
    Object.entries(r.fragments || {})
      .filter(([k, v]) => /^\d{1,5}#\d{1,12}$/.test(k) && typeof v === 'string')
      .slice(0, 600)
      .map(([k, v]) => [k, v.slice(0, 4096)]),
  );
  return {
    library: r.library,
    key: r.key,
    pdf: key(r.pdf),
    title: string(r.title, 600),
    fragments,
    sentPages: Array.isArray(r.sentPages)
      ? r.sentPages.filter((n) => Number.isInteger(n) && n > 0 && n <= 99999).slice(0, 10000)
      : undefined,
    totalPages: Number.isSafeInteger(r.totalPages) ? r.totalPages : undefined,
  };
}
export function snapshot(m, folder = '', title = '') {
  if (typeof m?.text !== 'string' || !m.text.trim() || m.text.length > 4000000)
    throw Error('书签内容为空或过长。');
  if (m.refs != null && (!Array.isArray(m.refs) || m.refs.length > 500))
    throw Error('书签引用列表无效。');
  const refs = (m.refs || []).map(safeRef);
  return {
    id: key(m.id) || crypto.randomUUID(),
    title: string(title || m.question || m.commandName || m.text.replace(/^#+\s*/, ''), 180).split(
      '\n',
    )[0],
    folder: folderName(folder),
    text: m.text,
    model: string(m.model, 160),
    source: string(m.source, 360),
    refs,
    saved: Number.isSafeInteger(m.saved) && m.saved > 0 && m.saved < 8.64e15 ? m.saved : Date.now(),
    progress: Number.isFinite(m.progress) ? Math.max(0, Math.min(1, m.progress)) : 0,
    anchor:
      Number.isSafeInteger(m.anchor?.index) && m.anchor.index >= 0 && Number.isFinite(m.anchor.offset)
        ? { index: m.anchor.index, offset: Math.min(1, Math.max(0, m.anchor.offset)) }
        : undefined,
  };
}
export function parseBackup(data) {
  if (data?.schema !== 'paperrove/bookmarks/1' || !Array.isArray(data.items) || data.items.length > 5000)
    throw Error('不是有效的 PaperRove 书签备份。');
  const result = [],
    ids = new Set();
  for (const raw of data.items) {
    const b = snapshot(raw, raw?.folder, raw?.title);
    if (!ids.has(b.id)) {
      ids.add(b.id);
      result.push(b);
    }
  }
  return result;
}
export function reorder(items, from, to) {
  const a = items.findIndex((x) => x.id === from),
    b = items.findIndex((x) => x.id === to);
  if (a < 0 || b < 0 || a === b) return items;
  const copy = items.slice();
  copy.splice(b, 0, ...copy.splice(a, 1));
  return copy;
}
export function folders(items) {
  const set = new Set();
  for (const b of items) {
    const parts = b.folder.split('/');
    for (let i = 1; i <= parts.length; i++) if (parts[0]) set.add(parts.slice(0, i).join('/'));
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}
let list = [],
  writes = Promise.resolve(),
  loaded = false;
const subscribers = new Set();
export const getMarks = () => list;
export const backup = (items) => ({ schema: 'paperrove/bookmarks/1', items });
export function onMarks(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
export async function loadMarks() {
  list = (await IOUtils.exists(path())) ? parseBackup(await IOUtils.readJSON(path())) : [];
  loaded = true;
}
export function updateMarks(change) {
  writes = writes
    .catch(() => {})
    .then(async () => {
      if (!loaded) throw Error('书签尚未加载，已保留原文件。');
      const next = change(list);
      if (next === list) return;
      const payload = backup(next);
      if (next.length > 5000 || JSON.stringify(payload).length > 24000000)
        throw Error('书签容量已满，请先导出并整理书签。');
      if (next.length) await IOUtils.writeJSON(path(), payload, { tmpPath: path() + '.tmp' });
      else await IOUtils.remove(path(), { ignoreAbsent: true });
      list = next;
      for (const fn of subscribers) fn(list);
    });
  return writes;
}
export const flushMarks = () => writes.catch(() => {});
export async function importMarks(win) {
  const fp = Components.classes['@mozilla.org/filepicker;1'].createInstance(
    Components.interfaces.nsIFilePicker,
  );
  initPicker(fp, win, '导入 PaperRove 书签', fp.modeOpen);
  fp.appendFilter('JSON', '*.json');
  if ((await new Promise((resolve) => fp.open(resolve))) === fp.returnCancel) return false;
  if ((await IOUtils.stat(fp.file.path)).size > 96000000) throw Error('备份文件过大。');
  const next = parseBackup(await IOUtils.readJSON(fp.file.path));
  if (!win.confirm(`导入 ${next.length} 条书签？已存在的书签不会被覆盖。`)) return false;
  return updateMarks((old) => {
    const ids = new Set(old.map((x) => x.id));
    return [...old, ...next.filter((x) => !ids.has(x.id))];
  });
}

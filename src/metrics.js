import { addMetric, daysBack, dateKey } from './usage.js';

let days = {},
  enabled = false,
  ready = false,
  dirty = false,
  timer,
  pruned,
  writes = Promise.resolve();
const path = () => PathUtils.join(Zotero.Profile.dir, 'paperrove-metrics.json');
export const getDays = () => days;
export const isTracking = () => enabled;
// Read identifiers only; never read, index or upload any PDF for the dashboard.
export async function pdfInventory() {
  // Zotero 10's SQL operation check requires SELECT at the very start.
  const rows = await Zotero.DB
    .queryAsync(`SELECT i.libraryID, i.key, COALESCE(a.parentItemID,a.itemID) AS paperID
  FROM itemAttachments a JOIN items i ON a.itemID=i.itemID
  WHERE a.contentType='application/pdf' AND NOT EXISTS
    (SELECT 1 FROM deletedItems d WHERE d.itemID IN (a.itemID,a.parentItemID))`);
  if (!Array.isArray(rows)) throw Error('无法读取文献数量');
  return rows.map(({ libraryID, key, paperID }) => ({ libraryID, key, paperID }));
}
export async function loadMetrics() {
  const file = path();
  const raw = (await IOUtils.exists(file)) ? await IOUtils.readJSON(file) : {};
  if (!raw || Array.isArray(raw) || typeof raw !== 'object') throw Error('统计文件格式异常');
  days = Object.fromEntries(
    daysBack(182)
      .filter((d) => raw[d])
      .map((d) => [d, raw[d]]),
  );
  ready = true;
  enabled = !!Zotero.Prefs.get('paperLens.recordMetrics');
}
export function setTracking(value) {
  if (!ready) throw Error('统计文件尚未加载');
  Zotero.Prefs.set('paperLens.recordMetrics', !!value);
  enabled = !!value;
}
export function record(entry) {
  if (!enabled || !ready) return;
  if (pruned !== dateKey()) {
    const oldest = daysBack(182)[0];
    for (const day of Object.keys(days)) if (day < oldest) delete days[day];
    pruned = dateKey();
  }
  addMetric(days, entry);
  dirty = true;
  if (!timer) timer = setTimeout(() => flushMetrics().catch((e) => Zotero.logError(e)), 10000);
}
export function flushMetrics() {
  clearTimeout(timer);
  timer = null;
  if (dirty) {
    dirty = false;
    const snapshot = JSON.parse(JSON.stringify(days));
    writes = writes
      .catch(() => {})
      .then(() => IOUtils.writeJSON(path(), snapshot, { tmpPath: path() + '.tmp' }));
  }
  return writes;
}
export function clearMetrics() {
  days = {};
  dirty = false;
  clearTimeout(timer);
  timer = null;
  writes = writes.catch(() => {}).then(() => IOUtils.remove(path(), { ignoreAbsent: true }));
  return writes;
}

// Count one focused reader only. Never charge background, suspended or long idle intervals.
export function observeReading(win) {
  let last = Date.now(),
    interaction = last,
    reader = null,
    frames = [];
  const events = ['wheel', 'scroll', 'pointerdown', 'keydown', 'focus'];
  const activity = () => {
    interaction = Date.now();
  };
  const bind = (target, add) => {
    for (const e of events)
      try {
        target?.[add ? 'addEventListener' : 'removeEventListener'](e, activity, true);
      } catch {}
  };
  bind(win, true);
  const tick = () => {
    const now = Date.now(),
      elapsed = Math.round((now - last) / 1000);
    last = now;
    const current = win.Zotero_Tabs
      ? Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID)
      : Zotero.Reader._readers.find((r) => r._window === win);
    const inner = current?._internalReader?._primaryView?._iframeWindow;
    if (reader !== current || inner !== frames[1]) {
      frames.forEach((x) => bind(x, false));
      reader = current;
      frames = [reader?._iframeWindow, inner];
      frames.forEach((x) => bind(x, true));
      activity();
      return;
    }
    if (
      !enabled ||
      !reader ||
      !win.document.hasFocus() ||
      win.document.hidden ||
      elapsed < 1 ||
      elapsed > 12 ||
      now - interaction > 120000
    )
      return;
    const item = Zotero.Items.get(reader.itemID);
    if (item?.isPDFAttachment()) record({ library: item.libraryID, key: item.key, seconds: elapsed });
  };
  const handle = setInterval(() => {
    try {
      tick();
    } catch {}
  }, 5000);
  return () => {
    clearInterval(handle);
    bind(win, false);
    frames.forEach((x) => bind(x, false));
  };
}

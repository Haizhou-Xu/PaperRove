import { addMetric, daysBack, dateKey } from './usage.js';
import { activeReader } from './host-compat.js';

let days = {},
  loadIssue = '',
  since = 0,
  revision = 0,
  enabled = false,
  ready = false,
  dirty = false,
  timer,
  pruned,
  writes = Promise.resolve();
const path = () => PathUtils.join(Zotero.Profile.dir, 'paperrove-metrics.json');
export const getDays = () => days;
export const isTracking = () => enabled;
export const metricsIssue = () => loadIssue;
export const metricVersion = () => revision;
export const retention = () => (Zotero.Prefs.get('paperLens.yearStats') ? 366 : 182);
export async function setYearStats(value) {
  if (!ready) throw Error('统计尚未加载。');
  Zotero.Prefs.set('paperLens.yearStats', value);
  pruned = null;
  revision++;
  if (!value) {
    const oldest = daysBack(182)[0];
    for (const key of Object.keys(days)) if (key < oldest) delete days[key];
    dirty = true;
    await flushMetrics();
  }
}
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
export function parseDays(raw, keys) {
  const count = (x) => Number.isSafeInteger(x) && x >= 0;
  const ref = (x) => count(x?.library) && typeof x.key === 'string' && x.key.length > 0;
  const invalid = () => {
    throw Error('统计文件格式异常');
  };
  if (!raw || Array.isArray(raw) || typeof raw !== 'object') invalid();
  const valid = {};
  for (const key of keys) {
    if (!Object.hasOwn(raw, key)) continue;
    const day = raw[key];
    if (!count(day?.questions) || ('replies' in day && !count(day.replies))) invalid();
    if (!Array.isArray(day.papers) || !day.papers.every((p) => ref(p) && count(p.seconds))) invalid();
    if (
      day.activity !== undefined &&
      (!Array.isArray(day.activity) ||
        !day.activity.every((p) => ref(p) && count(p.questions) && count(p.tokens)))
    )
      invalid();
    if (
      !Array.isArray(day.models) ||
      !day.models.every(
        (m) =>
          typeof m?.name === 'string' &&
          ['input', 'output', 'calls'].every((k) => count(m[k])) &&
          ['reasoning', 'estimated', 'timed', 'elapsed', 'failed', 'priced'].every(
            (k) => m[k] === undefined || count(m[k]),
          ) &&
          (m.cost === undefined || (Number.isFinite(m.cost) && m.cost >= 0)),
      )
    )
      invalid();
    valid[key] = day;
  }
  return valid;
}
export async function loadMetrics() {
  try {
    const file = path();
    days = parseDays(
      (await IOUtils.exists(file)) ? await IOUtils.readJSON(file) : {},
      daysBack(retention()),
    );
  } catch (e) {
    ready = enabled = false;
    loadIssue =
      '统计文件无法读取，已暂停记录并保留原文件。请备份 paperrove-metrics.json 后修复，或清空统计重新开始。';
    revision++;
    throw e;
  }
  loadIssue = '';
  ready = true;
  enabled = !!Zotero.Prefs.get('paperLens.recordMetrics');
  since = Date.now();
  revision++;
}
export function setTracking(value) {
  if (!ready) throw Error('统计文件尚未加载');
  Zotero.Prefs.set('paperLens.recordMetrics', !!value);
  enabled = !!value;
  since = Date.now();
  revision++;
}
export function record(entry) {
  if (!enabled || !ready) return;
  if (pruned !== dateKey()) {
    const oldest = daysBack(retention())[0];
    for (const day of Object.keys(days)) if (day < oldest) delete days[day];
    pruned = dateKey();
  }
  addMetric(days, entry);
  revision++;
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
  since = Date.now();
  revision++;
  days = {};
  dirty = false;
  clearTimeout(timer);
  timer = null;
  writes = writes.catch(() => {}).then(() => IOUtils.remove(path(), { ignoreAbsent: true }));
  if (!ready)
    writes = writes.then(() => {
      Zotero.Prefs.set('paperLens.recordMetrics', false);
      loadIssue = '';
      ready = true;
      revision++;
    });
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
      elapsed = Math.floor((now - Math.max(last, since)) / 1000);
    last = now;
    const current = activeReader(win);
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

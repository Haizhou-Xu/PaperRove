import { render } from 'preact';
import { useState } from 'preact/hooks';
import { Insights } from './insights.jsx';
import { useMarks } from './shelf.jsx';
import { stopLocal } from './cli.js';
import css from './style.css';
import markBytes from '../static/icon.svg';
import { productName } from './brand.js';
import { Panel } from './panel.jsx';
import { installSidebar } from './sidebar.js';
import { clearJobs } from './checkpoints.js';
import { flushBooks } from './library.js';
import { loadMarks, flushMarks } from './bookmarks.js';
import { openLongReader, closeReaders } from './reader.jsx';
import { loadMetrics, observeReading, flushMetrics } from './metrics.js';
import { Settings } from './settings.jsx';
import { current, config, loadHistory, flush, saveConfig, clearIndex } from './zotero.js';
const mark = 'data:image/svg+xml;base64,' + markBytes;
const html = 'http://www.w3.org/1999/xhtml',
  windows = new Map(),
  listeners = [],
  prefRoots = new Set();
let alive = false,
  base,
  watcher,
  ready = false;
const el = (doc, name) => doc.createElementNS(html, name);
function uiRoot(host) {
  const doc = host.ownerDocument,
    shadow = host.shadowRoot || host.attachShadow({ mode: 'open' }),
    style = el(doc, 'style'),
    root = el(doc, 'div');
  style.textContent = compatibleCSS(doc.defaultView);
  root.style.cssText = 'height:100%;min-height:0;width:100%';
  root.style.setProperty('--brand-mark', `url("${mark}")`);
  shadow.replaceChildren(style, root);
  return root;
}
function compatibleCSS(win) {
  if (win.CSS?.supports('color', 'light-dark(black, white)')) return css;
  // ESR 115 cannot parse light-dark(). Preserve explicit and automatic themes.
  const light = [],
    dark = [];
  const sheet = css.replace(/light-dark\((#[\da-f]+|white),\s*(#[\da-f]+|white)\)/gi, (_, a, b) => {
    const name = `--pr-color-${light.length}`;
    light.push(`${name}:${a}`);
    dark.push(`${name}:${b}`);
    return `var(${name})`;
  });
  return `${sheet}\n.lens{${light.join(';')}}.lens.dark{${dark.join(';')}}@media(prefers-color-scheme:dark){.lens.auto{${dark.join(';')}}}`;
}
function preferences(host) {
  if (!alive || host.shadowRoot?.childElementCount) return;
  const root = uiRoot(host);
  prefRoots.add(root);
  const win = host.ownerDocument.defaultView;
  const refresh = () => {
    for (const ctl of windows.values()) if (ctl.shown) ctl.show(ctl.side);
  };
  render(
    <div class="lens prefs auto">
      <Settings win={win} saved={refresh} />
    </div>,
    root,
  );
  host.addEventListener(
    'unload',
    () => {
      render(null, root);
      prefRoots.delete(root);
    },
    { once: true },
  );
}
const panels = new Map();
function Expanded({ kind, win }) {
  const bookmarks = useMarks(),
    [notice, N] = useState('');
  const act = async (fn, msg) => {
    try {
      if ((await fn()) !== false) N(msg || '');
    } catch (e) {
      N(e.message);
    }
  };
  const saved = () => {
    for (const c of windows.values()) if (c.shown) c.show(c.side);
    win.close();
  };
  return (
    <div class={`lens expanded ${config().theme}`}>
      {kind === 'settings' ? (
        <Settings win={win} back={() => win.close()} saved={saved} />
      ) : (
        <Insights win={win} back={() => win.close()} bookmarks={bookmarks} act={act} />
      )}
      {notice && (
        <button class="status" onClick={() => N('')}>
          {notice}
        </button>
      )}
    </div>
  );
}
function expand(owner, kind) {
  const prior = panels.get(kind);
  if (prior && !prior.closed) {
    prior.focus();
    return;
  }
  const win = owner.openDialog(
    'about:blank',
    '_blank',
    'chrome,dialog=no,resizable,width=760,height=790',
  );
  if (!win) throw Error('无法打开窗口。');
  panels.set(kind, win);
  const init = () => {
    if (win.closed || !alive) return;
    const d = win.document;
    d.title = 'PaperRove · ' + (kind === 'settings' ? '设置' : '统计');
    d.body.style.cssText = 'height:100vh;margin:0;overflow:hidden';
    const host = el(d, 'div');
    host.id = 'paperrove-' + kind;
    host.style.height = '100%';
    d.body.append(host);
    const root = uiRoot(host);
    win.addEventListener(
      'unload',
      () => {
        panels.delete(kind);
        render(null, root);
      },
      { once: true },
    );
    render(<Expanded win={win} kind={kind} />, root);
  };
  if (win.document.readyState === 'complete') init();
  else win.addEventListener('load', init, { once: true });
}
function menu(doc, parent, label, actions) {
  if (!parent) return;
  const m = doc.createXULElement('menu'),
    pop = doc.createXULElement('menupopup');
  m.setAttribute('label', label);
  m.append(pop);
  for (const [name, fn] of actions) {
    const item = doc.createXULElement('menuitem');
    item.setAttribute('label', name);
    item.addEventListener('command', fn);
    pop.append(item);
  }
  parent.append(m);
  return m;
}
export function attach(win) {
  if (!ready || !win || win.closed || windows.has(win)) return windows.get(win);
  const doc = win.document,
    main = doc.getElementById('browser'),
    note = doc.getElementById('zotero-note-editor');
  if (!main && !note && !doc.getElementById('reader')) return;
  if (main && (!document?.defaultView || document.defaultView.closed)) document = doc;
  const host = el(doc, 'div');
  host.id = 'paper-lens-host';
  host.style.display = 'none';
  const root = uiRoot(host),
    parent = main || doc.documentElement;
  parent.append(host);
  const added = [host],
    clean = [],
    on = (target, name, fn, capture = false) => {
      target.addEventListener(name, fn, capture);
      clean.push(() => target.removeEventListener(name, fn, capture));
    };
  if (main || doc.getElementById('reader')) clean.push(observeReading(win));
  let ctx, event, offset, interval, split, sidebar;
  let sideWidth = config().width;
  function place() {
    if (!ctl.shown) return;
    sidebar.highlight(ctl.side);
    if (ctl.side && main && sidebar.open()) {
      split?.remove();
      split = null;
      return;
    }
    if (ctl.side) {
      const width = Math.min(sideWidth, Math.max(285, Math.floor(win.innerWidth * 0.48)));
      host.style.cssText = `display:block;position:${main ? 'relative' : 'fixed'};flex:0 0 ${width}px;width:${width}px;min-width:0;min-height:0;${main ? 'align-self:stretch;' : 'right:0;top:0;bottom:0;z-index:10000;'}`;
      if (!main && note) note.style.marginInlineEnd = width + 'px';
      if (!split) {
        split = el(doc, 'div');
        split.style.cssText =
          'position:absolute;left:0;top:0;bottom:0;width:4px;cursor:ew-resize;z-index:10';
        host.shadowRoot.append(split);
        split.addEventListener('pointerdown', (e) => {
          const start = e.clientX,
            old = sideWidth;
          track(
            e,
            (ev) => {
              sideWidth = Math.max(305, Math.min(760, old + start - ev.clientX));
              place();
            },
            () => saveConfig({ ...config(), width: sideWidth }),
          );
        });
      }
    } else {
      sidebar.release();
      split?.remove();
      split = null;
      if (note) note.style.marginInlineEnd = '';
      const w = Math.min(Math.max(win.innerWidth * 0.55, 625), 1000, win.innerWidth - 20);
      host.style.cssText = `display:block;position:fixed;z-index:2147483000;width:${w}px;height:auto;max-height:76vh;left:50%;top:47%;transform:translate(-50%,-50%);overflow:visible;`;
      if (offset) {
        host.style.transform = 'none';
        host.style.left = Math.max(6, Math.min(offset.x, win.innerWidth - w - 6)) + 'px';
        host.style.top =
          Math.max(6, Math.min(offset.y, win.innerHeight - host.offsetHeight - 10)) + 'px';
      }
    }
  }
  function track(e, move, done) {
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    target.addEventListener('pointermove', move);
    target.addEventListener(
      'lostpointercapture',
      () => {
        target.removeEventListener('pointermove', move);
        done?.();
      },
      { once: true },
    );
  }
  function draw() {
    render(
      <Panel
        key={JSON.stringify([ctx.tabID, ctx.key])}
        ctl={ctl}
        ctx={ctx}
        side={ctl.side}
        event={event}
      />,
      root,
    );
    place();
  }
  const ctl = {
    libraryChanged(view, added) {
      sidebar.bind(added ? view : null, added ? null : view);
      if (!added && ctx?.tabID === view.tabID) ctl.stop?.();
      if (ctl.shown) {
        ctl.sync();
        place();
      }
    },
    openReader: (m) => openLongReader(win, m, uiRoot),
    expand: (kind) => expand(win, kind),
    shown: false,
    side: true,
    drag(e) {
      if (e.target.closest('button') || ctl.side) return;
      const r = host.getBoundingClientRect(),
        x = e.clientX - r.x,
        y = e.clientY - r.y;
      track(e, (ev) => {
        offset = { x: ev.clientX - x, y: ev.clientY - y };
        place();
      });
    },
    resize(w) {
      sideWidth = w;
      place();
    },
    show(side = true, detail = {}) {
      ctx = current(win);
      event = detail;
      ctl.shown = true;
      ctl.side = side;
      sideWidth = config().width;
      draw();
      if (!interval) interval = setInterval(ctl.sync, 600);
    },
    display(side) {
      ctl.side = side;
      draw();
    },
    sync() {
      if (!ctl.shown || win.closed) return;
      try {
        const next = current(win);
        if (next.key !== ctx.key || next.reader !== ctx.reader || next.tabID !== ctx.tabID) {
          ctl.stop?.();
          ctx = next;
          event = {};
          draw();
        } else if (ctl.side && sidebar.collapsed()) {
          ctl.hide(false);
        }
      } catch (e) {
        Zotero.logError(e);
      }
    },
    hide(restore = true) {
      ctl.shown = false;
      ctl.stop?.();
      host.style.display = 'none';
      sidebar.highlight(false);
      sidebar.release(restore !== false);
      clearInterval(interval);
      interval = null;
      if (note) note.style.marginInlineEnd = '';
    },
    destroy() {
      ctl.hide();
      sidebar.destroy();
      render(null, root);
      for (const off of clean) off();
      added.forEach((x) => x?.remove());
    },
  };
  windows.set(win, ctl);
  const toggle = (side) => {
    if (ctl.shown && ctl.side === side) ctl.hide();
    else ctl.show(side);
  };
  sidebar = installSidebar(win, host, base, toggle, () => ctl.hide(false));
  Zotero.uiReadyPromise.then(() => {
    if (windows.get(win) === ctl) sidebar.bind();
  });
  added.push(
    menu(doc, doc.getElementById('menu_ToolsPopup'), productName, [
      ['打开侧边栏', () => ctl.show(true)],
      ['打开浮窗  ' + (Zotero.isMac ? '⌘' : 'Ctrl+') + '/', () => ctl.show(false)],
      ['模型与提示词…', () => ctl.show(true, { settings: true })],
    ]),
  );
  added.push(
    menu(doc, doc.getElementById('zotero-itemmenu'), productName, [
      ['询问所选文献', () => ctl.show(false)],
      ...config()
        .commands.filter((x) =>
          ['summary', 'outline', 'fill', 'matrix', 'tags', 'mark', 'canvas', 'review', 'ann'].includes(
            x.id,
          ),
        )
        .map((x) => [x.name, () => ctl.show(true, { command: x.id })]),
    ]),
  );
  on(
    win,
    'keydown',
    (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '/' || e.code === 'Slash')) {
        e.preventDefault();
        e.stopPropagation();
        toggle(e.shiftKey);
      }
    },
    true,
  );
  on(win, 'resize', place);
  on(win, 'unload', () => detach(win));
  return ctl;
}
export function libraryViewChanged(win, view, added) {
  if (!alive || !ready || win.closed || !view) return;
  const ctl = added ? attach(win) : windows.get(win);
  ctl?.libraryChanged(view, added);
}
export function detach(win) {
  const ctl = windows.get(win);
  windows.delete(win);
  if (document === win.document) {
    document =
      [...windows.keys()].find((w) => !w.closed && w.Zotero_Tabs)?.document ||
      Services.appShell.hiddenDOMWindow.document;
  }
  try {
    ctl?.destroy();
  } catch (e) {
    Zotero.logError(e);
  }
}
function connectReader(id) {
  const register = (type, fn) => {
    Zotero.Reader.registerEventListener(type, fn, id);
    listeners.push([type, fn]);
  };
  const show = (reader, detail) => {
    const win = reader._window || Zotero.getMainWindow();
    if (reader.tabID && win.Zotero_Tabs && win.Zotero_Tabs.selectedID !== reader.tabID)
      win.Zotero_Tabs.select(reader.tabID);
    attach(win)?.show(true, detail);
  };
  const selection = (reader, a) => ({
    id: reader.itemID,
    text: a.text,
    position: JSON.parse(JSON.stringify(a.position)),
    pageLabel: a.pageLabel,
    sortIndex: a.sortIndex,
  });
  register('renderTextSelectionPopup', ({ reader, doc, params, append }) => {
    const a = params.annotation;
    if (!a?.text || !a.position) return;
    const sel = selection(reader, a);
    const box = el(doc, 'div');
    box.className = 'paper-lens-tools';
    box.style.cssText =
      'display:flex;flex-wrap:wrap;gap:3px;align-items:center;padding:5px 6px;border-top:1px solid #8883;max-width:285px';
    for (const c of [
      { name: '提问' },
      { name: '收藏选文', bookmark: true },
      ...config().commands.filter((x) => x.mode === 'selection'),
    ]) {
      const b = el(doc, 'button');
      b.textContent = c.name;
      b.title = c.prompt || productName;
      b.style.cssText =
        'font:12px system-ui;cursor:pointer;padding:3px 7px;border:0;background:rgba(27,152,132,.14);color:inherit;border-radius:5px;width:auto;height:auto';
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (c.bookmark) {
          if ((reader._window || Zotero.getMainWindow()).confirm('将选文和文献出处保存到本机书签？'))
            show(reader, { bookmark: sel });
        } else show(reader, { sel, command: c.id });
      });
      box.append(b);
    }
    append(box);
  });
  register('renderToolbar', ({ reader, doc, append }) => {
    const b = el(doc, 'button');
    b.className = 'paper-lens-tools';
    const icon = el(doc, 'img');
    icon.src = mark;
    icon.alt = '';
    icon.width = icon.height = 20;
    b.append(icon);
    b.title = productName;
    b.setAttribute('aria-label', productName);
    b.style.cssText =
      'display:flex;align-items:center;justify-content:center;cursor:pointer;width:28px;height:25px';
    b.addEventListener('click', () => show(reader, {}));
    append(b);
  });
  register('createAnnotationContextMenu', ({ reader, params, append }) => {
    const ann = reader._internalReader?._state?.annotations?.find((a) => a.id === params.ids?.[0]);
    if (!ann?.text) return;
    const sel = selection(reader, ann);
    append({
      label: `${productName} · 解释标注`,
      onCommand: () => show(reader, { sel, command: 'explain' }),
    });
  });
}
export async function startup({ id, rootURI }) {
  alive = true;
  base = rootURI;
  await Zotero.initializationPromise;
  if (!alive) return;
  document = Zotero.getMainWindow()?.document || Services.appShell.hiddenDOMWindow.document;
  try {
    await loadMetrics();
  } catch (e) {
    Zotero.logError(e);
  }
  try {
    await loadMarks();
  } catch (e) {
    Zotero.logError(e);
  }
  try {
    await loadHistory();
  } catch (e) {
    Zotero.logError(e);
  }
  Zotero.PaperLens = { preferences };
  await Zotero.PreferencePanes.register({
    pluginID: id,
    id: 'paper-lens-prefs',
    label: productName,
    src: 'prefs.xhtml',
    image: 'icon.svg',
  });
  if (!alive) return;
  ready = true;
  connectReader(id);
  watcher = {
    observe(win) {
      win.addEventListener(
        'load',
        () => {
          if (/^chrome:\/\/zotero\/content\/(note|reader)\.xhtml/.test(win.location.href)) attach(win);
        },
        { once: true },
      );
    },
  };
  Services.obs.addObserver(watcher, 'domwindowopened');
  for (const win of Zotero.getMainWindows()) attach(win);
  for (const win of Services.wm.getEnumerator(null))
    if (/^chrome:\/\/zotero\/content\/(note|reader)\.xhtml/.test(win.location?.href)) attach(win);
}
export async function shutdown() {
  for (const panel of panels.values()) if (!panel.closed) panel.close();
  panels.clear();
  closeReaders();
  clearJobs();
  stopLocal();
  clearIndex();
  ready = alive = false;
  for (const [type, fn] of listeners) Zotero.Reader.unregisterEventListener(type, fn);
  listeners.length = 0;
  if (watcher) Services.obs.removeObserver(watcher, 'domwindowopened');
  for (const r of Zotero.Reader._readers)
    try {
      r._iframeWindow?.document.querySelectorAll('.paper-lens-tools').forEach((n) => n.remove());
    } catch {}
  for (const w of windows.keys()) detach(w);
  for (const root of prefRoots)
    try {
      render(null, root);
      root.parentNode?.replaceChildren();
    } catch {}
  prefRoots.clear();
  delete Zotero.PaperLens;
  await flush();
  await flushBooks();
  await flushMetrics();
  await flushMarks();
}

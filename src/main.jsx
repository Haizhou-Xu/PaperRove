import { render } from 'preact';
import { stopLocal } from './cli.js';
import css from './style.css';
import { Panel } from './panel.jsx';
import { clearJobs } from './checkpoints.js';
import { flushBooks } from './library.js';
import { Settings } from './settings.jsx';
import { current, config, loadHistory, flush, saveConfig, clearIndex } from './zotero.js';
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
  style.textContent = css;
  root.style.cssText = 'height:100%;min-height:0;width:100%';
  shadow.replaceChildren(style, root);
  return root;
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
  let ctx, event, offset, interval, split;
  let sideWidth = config().width;
  function place() {
    if (!ctl.shown) return;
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
    render(<Panel key={ctx.key} ctl={ctl} ctx={ctx} side={ctl.side} event={event} />, root);
    place();
  }
  const ctl = {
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
        if (next.key !== ctx.key) {
          ctl.stop?.();
          ctx = next;
          event = {};
          draw();
        }
      } catch (e) {
        Zotero.logError(e);
      }
    },
    hide() {
      ctl.shown = false;
      ctl.stop?.();
      host.style.display = 'none';
      clearInterval(interval);
      interval = null;
      if (note) note.style.marginInlineEnd = '';
    },
    destroy() {
      ctl.hide();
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
  const toolbar = doc.getElementById('zotero-tabs-toolbar');
  if (toolbar || note) {
    const b = el(doc, 'button');
    b.id = 'paper-lens-toggle';
    b.title = 'Paper Lens · 单击侧栏，右键浮窗';
    b.setAttribute('aria-label', 'Paper Lens');
    b.style.cssText =
      'display:flex;align-items:center;justify-content:center;min-width:25px;width:25px;height:25px;background:transparent;border:0;cursor:pointer;padding:3px;margin:0 2px;border-radius:5px;-moz-window-dragging:no-drag;' +
      (!toolbar ? 'position:fixed;top:4px;right:6px;z-index:9999;' : '');
    const im = el(doc, 'img');
    im.src = base + 'icon.svg';
    im.width = 18;
    im.height = 18;
    im.alt = 'AI';
    b.append(im);
    b.addEventListener('click', () => toggle(true));
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      toggle(false);
    });
    b.addEventListener('mouseenter', () => (b.style.background = '#8882'));
    b.addEventListener('mouseleave', () => (b.style.background = 'transparent'));
    if (toolbar) toolbar.insertBefore(b, toolbar.querySelector('#zotero-tb-sync') || null);
    else doc.documentElement.append(b);
    added.push(b);
  }
  added.push(
    menu(doc, doc.getElementById('menu_ToolsPopup'), 'Paper Lens', [
      ['打开侧边栏', () => ctl.show(true)],
      ['打开浮窗  Ctrl+/', () => ctl.show(false)],
      ['模型与提示词…', () => ctl.show(true, { settings: true })],
    ]),
  );
  added.push(
    menu(doc, doc.getElementById('zotero-itemmenu'), 'Paper Lens', [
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
export function detach(win) {
  const ctl = windows.get(win);
  windows.delete(win);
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
    if (reader.tabID && win.Zotero_Tabs.selectedID !== reader.tabID)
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
    for (const c of [{ name: '提问' }, ...config().commands.filter((x) => x.mode === 'selection')]) {
      const b = el(doc, 'button');
      b.textContent = c.name;
      b.title = c.prompt || 'Paper Lens';
      b.style.cssText =
        'font:12px system-ui;cursor:pointer;padding:3px 7px;border:0;background:rgba(147,120,160,.14);color:inherit;border-radius:5px;width:auto;height:auto';
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        show(reader, { sel, command: c.id });
      });
      box.append(b);
    }
    append(box);
  });
  register('renderToolbar', ({ reader, doc, append }) => {
    const b = el(doc, 'button');
    b.className = 'paper-lens-tools';
    b.textContent = 'AI';
    b.title = 'Paper Lens';
    b.style.cssText =
      'display:flex;align-items:center;justify-content:center;font:600 12px system-ui;color:#b46781;cursor:pointer;width:28px;height:25px';
    b.addEventListener('click', () => show(reader, {}));
    append(b);
  });
  register('createAnnotationContextMenu', ({ reader, params, append }) => {
    const ann = reader._internalReader?._state?.annotations?.find((a) => a.id === params.ids?.[0]);
    if (!ann?.text) return;
    const sel = selection(reader, ann);
    append({
      label: 'Paper Lens · 解释标注',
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
    await loadHistory();
  } catch (e) {
    Zotero.logError(e);
  }
  Zotero.PaperLens = { preferences };
  await Zotero.PreferencePanes.register({
    pluginID: id,
    id: 'paper-lens-prefs',
    label: 'Paper Lens',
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
          if (win.location.href.startsWith('chrome://zotero/content/note.xhtml')) attach(win);
        },
        { once: true },
      );
    },
  };
  Services.obs.addObserver(watcher, 'domwindowopened');
  for (const win of Zotero.getMainWindows()) attach(win);
  for (const win of Services.wm.getEnumerator(null))
    if (win.location?.href.startsWith('chrome://zotero/content/note.xhtml')) attach(win);
}
export async function shutdown() {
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
}

import { productName } from './brand.js';
import { isLibrary, libraryView } from './host-compat.js';

// Keep the sidebar buttons outside Zotero's sortable list of item sections.
const locations = [
  ['zotero-view-item-sidenav', 'paper-lens-library-toggle'],
  ['zotero-context-pane-sidenav', 'paper-lens-reader-toggle'],
];

export function installSidebar(win, host, base, toggle, close) {
  const doc = win.document;
  const home = host.parentNode;
  const controls = new Map();
  const listeners = new Map();
  let dock = null,
    active = false,
    changing = false;

  const style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  style.textContent = `
    .paper-lens-launcher {
      appearance:none; display:flex; flex:none; align-items:center; justify-content:center;
      background:transparent; color:inherit; cursor:pointer; border:0; border-radius:5px;
      width:26px; height:26px; min-width:26px; padding:3px; margin:0 2px;
      -moz-window-dragging:no-drag;
    }
    item-pane-sidenav .paper-lens-launcher { align-self:center; margin:2px; }
    .paper-lens-launcher:hover { background-color:rgba(128,128,128,.15); }
    .paper-lens-launcher[aria-pressed=true] { background-color:rgba(24,156,137,.17); }
    .paper-lens-launcher:focus-visible { outline:2px solid AccentColor; outline-offset:-2px; }
    .paper-lens-launcher img { width:20px; height:20px; pointer-events:none; }
    .paper-lens-replaced { display:none !important; }
  `;
  (doc.head || doc.documentElement).append(style);

  function mount(parent, before, id) {
    if (!parent || controls.get(id)?.parentNode === parent) return;
    controls.get(id)?.remove();
    const button = doc.createElementNS('http://www.w3.org/1999/xhtml', 'button');
    button.type = 'button';
    button.id = id;
    button.className = 'paper-lens-launcher';
    button.title = `${productName} · 单击切换侧栏，右键切换浮窗`;
    button.setAttribute('tooltiptext', button.title);
    button.setAttribute('aria-label', productName);
    button.setAttribute('aria-controls', host.id);
    button.setAttribute('aria-pressed', String(active));
    button.tabIndex = 0;
    const icon = doc.createElementNS('http://www.w3.org/1999/xhtml', 'img');
    icon.src = base + 'icon.svg';
    icon.alt = '';
    button.append(icon);
    button.addEventListener('click', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      toggle(true);
    });
    button.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggle(false);
    });
    parent.insertBefore(button, before || null);
    controls.set(id, button);
    return button;
  }

  function inView(view, id) {
    return view ? view.getElement(id) : doc.getElementById(id);
  }
  function bindView(view) {
    const items = inView(view, 'zotero-items-toolbar');
    const toolbar = items || (!view && doc.getElementById('zotero-tabs-toolbar'));
    const suffix = view && items?.id !== 'zotero-items-toolbar' ? `-${view.tabID}` : '';
    if (toolbar) {
      const note = toolbar.querySelector('#zotero-tb-note-add,.zotero-tb-note-add');
      mount(
        toolbar,
        note?.parentNode === toolbar
          ? note.nextSibling
          : Array.from(toolbar.children).find((x) => x.matches('spacer, #zotero-tb-sync')),
        'paper-lens-toggle' + suffix,
      );
    } else if (doc.getElementById('zotero-note-editor')) {
      const b = mount(doc.documentElement, null, 'paper-lens-toggle');
      if (b) Object.assign(b.style, { position: 'fixed', top: '4px', right: '6px', zIndex: '9999' });
    }
    for (const [navID, buttonID] of locations) {
      const library = navID === locations[0][0];
      if (library && !view && win.ZoteroPane?.getLibraryView) continue;
      const nav = inView(library ? view : null, navID);
      if (!nav) continue;
      mount(nav, nav.querySelector(':scope > .divider'), buttonID + (library ? suffix : ''));
      if (listeners.has(nav)) continue;
      const selectNative = (e) => {
        if (!dock || dock.nav !== nav || e.target.closest('.paper-lens-launcher')) return;
        if (e.target.closest('[data-pane], [data-action="toggle-pane"], button')) close();
      };
      nav.addEventListener('click', selectNative, true);
      nav.addEventListener('command', selectNative, true);
      listeners.set(nav, selectNative);
    }
  }

  const observer = new win.MutationObserver(() => bind());
  function bind(added, removed) {
    observer.disconnect();
    if (removed && dock && removed.contains(dock.deck)) release(false);
    for (const [id, node] of controls)
      if (!node.isConnected || removed?.contains(node)) {
        node.remove();
        controls.delete(id);
      }
    for (const [nav, fn] of listeners)
      if (!nav.isConnected || removed?.contains(nav)) {
        nav.removeEventListener('click', fn, true);
        nav.removeEventListener('command', fn, true);
        listeners.delete(nav);
      }
    const views = new Set(
      (win.ZoteroPane?.libraryViews || []).filter((v) => v !== removed && v.loaded && v.isConnected),
    );
    if (added?.loaded && added.isConnected) views.add(added);
    // A reader-only main window has no library toolbar yet.
    if (!views.size) views.add(null);
    const fallback = controls.get('paper-lens-toggle');
    if (!views.has(null) && fallback?.parentNode?.id === 'zotero-tabs-toolbar') {
      fallback.remove();
      controls.delete('paper-lens-toggle');
    }
    for (const view of views) {
      bindView(view);
      for (const id of ['zotero-item-pane', locations[0][0]]) {
        const node = inView(view, id);
        if (node) observer.observe(node, { childList: true });
      }
    }
    for (const id of ['zotero-context-pane', locations[1][0]]) {
      const node = doc.getElementById(id);
      if (node) observer.observe(node, { childList: true });
    }
  }

  function highlight(value) {
    active = value;
    for (const b of controls.values()) b.setAttribute('aria-pressed', String(value));
  }
  function release(restore = true) {
    const previous = dock;
    dock = null;
    if (host.parentNode !== home) home.append(host);
    previous?.deck.classList.remove('paper-lens-replaced');
    if (restore && previous?.wasCollapsed && previous.owner && !win.closed) {
      changing = true;
      try {
        previous.owner.collapsed = true;
      } finally {
        changing = false;
      }
    }
  }
  function open() {
    if (changing) return true;
    const library = isLibrary(win),
      view = libraryView(win);
    if (library && win.ZoteroPane?.getLibraryView && !view) {
      release(false);
      return false;
    }
    const nav = inView(view, locations[library ? 0 : 1][0]);
    const deck = inView(view, library ? 'zotero-item-pane-content' : 'zotero-context-pane-deck');
    const owner = library ? inView(view, 'zotero-item-pane') : win.ZoteroContextPane;
    if (!nav || !deck?.parentNode || !owner || !win.Zotero_Tabs) {
      release(false);
      return false;
    }
    if (dock?.deck !== deck) {
      // The previous tab is already inactive. Do not collapse the newly selected tab.
      release(false);
      dock = { deck, nav, owner, wasCollapsed: !!owner.collapsed };
      if (dock.wasCollapsed) {
        changing = true;
        try {
          owner.collapsed = false;
        } finally {
          changing = false;
        }
      }
      deck.classList.add('paper-lens-replaced');
      deck.parentNode.insertBefore(host, deck.nextSibling);
    }
    // A long preview must not resize the PDF viewer and reset its scroll destination.
    host.style.cssText =
      'display:block;position:relative;align-self:stretch;flex:1 1 0%;min-height:0;min-width:0;contain:inline-size;overflow:hidden';
    return true;
  }

  bind();
  return {
    open,
    release,
    highlight,
    bind,
    collapsed: () => !changing && !!dock?.owner.collapsed,
    destroy() {
      observer.disconnect();
      release();
      for (const [nav, fn] of listeners) {
        nav.removeEventListener('click', fn, true);
        nav.removeEventListener('command', fn, true);
      }
      controls.forEach((button) => button.remove());
      style.remove();
    },
  };
}

// Zotero 11 has per-tab LibraryView objects. Earlier releases use one pane per window.
export function isLibrary(win) {
  const tabs = win.Zotero_Tabs;
  if (!tabs) return false;
  if (typeof tabs.selectedIsLibrary === 'boolean') return tabs.selectedIsLibrary;
  return (
    ['library', 'library-unloaded'].includes(tabs.selectedType) || tabs.selectedID === 'zotero-pane'
  );
}
export function libraryView(win) {
  const pane = win.ZoteroPane;
  if (!isLibrary(win) || !pane?.getLibraryView) return null;
  const view = pane.getLibraryView(win.Zotero_Tabs.selectedID);
  if (!view?.loaded || view.isConnected === false) return null;
  return view;
}
export function selectedItems(win) {
  if (!isLibrary(win)) return [];
  const pane = win.ZoteroPane;
  if (pane?.getLibraryView) return libraryView(win)?.itemsView?.getSelectedItems() || [];
  return pane?.getSelectedItems?.() || [];
}
export function selectedCollection(win) {
  const pane = win.ZoteroPane;
  if (!isLibrary(win) || !pane) return null;
  if (pane.getLibraryView) {
    const view = libraryView(win);
    if (!view || view !== pane.libraryView) return null;
  }
  return pane.getSelectedCollection?.();
}
export function activeReader(win, service = Zotero.Reader) {
  const tabs = win.Zotero_Tabs;
  if (!tabs) return service?._readers?.find((r) => r._window === win && !r.tabID);
  if (!tabs.selectedID || isLibrary(win)) return null;
  const r = service?.getByTabID?.(tabs.selectedID);
  if (r && (!r._window || r._window === win)) return r;
  return service?._readers?.find((x) => x._window === win && x.tabID === tabs.selectedID);
}
export function mainWindow(owner) {
  for (const candidate of [owner, owner?.opener])
    if (candidate && !candidate.closed && candidate.ZoteroPane && candidate.Zotero_Tabs)
      return candidate;
  return Zotero.getMainWindow?.();
}
export function selectLibraryItem(win, id) {
  if (!win?.ZoteroPane?.selectItem) throw Error('请先打开 Zotero 主窗口。');
  win.focus();
  // selectItem() chooses or creates the right library view in 11, even in a reader-only window.
  if (!win.ZoteroPane.openLibraryViewForLibrary) {
    const tabs = win.Zotero_Tabs;
    if (tabs?.selectLibraryTab) tabs.selectLibraryTab();
    else if (tabs && !isLibrary(win)) tabs.select('zotero-pane');
  }
  return win.ZoteroPane.selectItem(id);
}
export function openNote(win, noteID) {
  if (Zotero.Notes?.open)
    return Zotero.Notes.open(noteID, undefined, { openInWindow: true, window: win });
  if (win?.ZoteroPane?.openNoteWindow) return win.ZoteroPane.openNoteWindow(noteID);
  return selectLibraryItem(win, noteID);
}
export function initPicker(fp, win, title, mode, major = Number(Zotero.platformMajorVersion)) {
  const legacy = major > 0 ? major < 128 : parseInt(Zotero.version, 10) === 7;
  fp.init(legacy ? win : win.browsingContext || win, title, mode);
}
export function fileName(title, ext) {
  const base =
    String(title)
      .replace(/[\u0000-\u001f/\\:*?"<>|]/g, ' ')
      .trim()
      .slice(0, 70)
      .replace(/[.\s]+$/g, '') || 'PaperRove';
  return (/^(con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base) ? '_' : '') + base + '.' + ext;
}

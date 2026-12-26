import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import {
  activeReader,
  isLibrary,
  selectedItems,
  selectedCollection,
  selectLibraryItem,
  initPicker,
  fileName,
  openNote,
  mainWindow,
} from '../src/host-compat.js';
import { absoluteProgramPath, programDirs, windowsCandidates, windowsLaunch } from '../src/platform.js';

const join = path.win32.join;
const winPaths = {
  USERPROFILE: 'C:\\Users\\研 究者',
  LOCALAPPDATA: 'C:\\Users\\研 究者\\AppData\\Local',
  APPDATA: 'C:\\Users\\研 究者\\AppData\\Roaming',
  ProgramFiles: 'C:\\Program Files',
  PATH: ';.;"C:\\Program Files\\nodejs";C:\\Tools;C:\\TOOLS;..\\untrusted;\\\\host\\bin',
};
const winDirs = programDirs({ win: true, home: winPaths.USERPROFILE, join, env: (k) => winPaths[k] });
test('one XPI targets all requested host versions, keeps update identity and uses the older engine target', () => {
  const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const m = JSON.parse(read('static/manifest.json')).applications.zotero;
  assert.deepEqual([m.strict_min_version, m.strict_max_version], ['7.0', '11.*']);
  assert.equal(m.id, 'paper-lens@local.zotero');
  assert.match(read('build.mjs'), /firefox115/);
  for (const hook of [
    'onLibraryViewLoad',
    'onLibraryViewUnload',
    'onMainWindowLoad',
    'onMainWindowUnload',
  ])
    assert(read('build.mjs').includes(`function ${hook}`));
});
test('Zotero 7–10 single library and older independent reader windows', () => {
  const win = {
    Zotero_Tabs: { selectedID: 'zotero-pane' },
    ZoteroPane: { getSelectedItems: () => [1] },
  };
  assert(isLibrary(win));
  assert.deepEqual(selectedItems(win), [1]);
  const separate = {},
    r = { _window: separate };
  assert.equal(activeReader(separate, { _readers: [{ _window: win }, r] }), r);
  assert.equal(mainWindow({ opener: win }), win);
});
test('tab-scoped library and reader access never falls back to another view in 11', () => {
  const view = { loaded: true, itemsView: { getSelectedItems: () => [2] } };
  const win = {
    Zotero_Tabs: { selectedIsLibrary: true, selectedID: 'two' },
    ZoteroPane: {
      getLibraryView: (id) => (id === 'two' ? view : null),
      libraryView: view,
      getSelectedItems: () => [1],
      getSelectedCollection: () => 42,
    },
  };
  assert.deepEqual(selectedItems(win), [2]);
  assert.equal(selectedCollection(win), 42);
  view.loaded = false;
  win.Zotero_Tabs.selectedType = 'library-unloaded';
  assert.deepEqual(selectedItems(win), []);
  assert.equal(selectedCollection(win), null);
  win.Zotero_Tabs.selectedIsLibrary = false;
  const right = { tabID: 'two', _window: win },
    wrong = { tabID: 'two', _window: {} };
  assert.equal(activeReader(win, { getByTabID: () => wrong, _readers: [wrong, right] }), right);
  assert.deepEqual(selectedItems(win), []);
});
test('selecting an item uses library creation and routing in Zotero 11 and legacy selection in 7', () => {
  const log = [];
  const win = {
    focus() {},
    Zotero_Tabs: { selectedType: 'reader', select: (id) => log.push(id) },
    ZoteroPane: { selectItem: (id) => log.push(id) },
  };
  selectLibraryItem(win, 12);
  assert.deepEqual(log, ['zotero-pane', 12]);
  win.ZoteroPane.openLibraryViewForLibrary = () => {};
  selectLibraryItem(win, 17);
  assert.deepEqual(log, ['zotero-pane', 12, 17]);
});
test('compatible note openers and old/new file picker parents', (t) => {
  const win = { browsingContext: {}, ZoteroPane: { openNoteWindow: (id) => id } };
  globalThis.Zotero = { Notes: {} };
  t.after(() => {
    delete globalThis.Zotero;
  });
  assert.equal(openNote(win, 12), 12);
  Zotero.Notes.open = (id, where, options) => [id, options.openInWindow];
  assert.deepEqual(openNote(win, 10), [10, true]);
  const picked = [];
  for (const v of [115, 128, 140, 153])
    initPicker({ init: (parent) => picked.push(parent) }, win, '导出', 1, v);
  assert.deepEqual(picked, [win, win.browsingContext, win.browsingContext, win.browsingContext]);
});
test('portable export names avoid device names, separators, trailing dots and empty stems', () => {
  assert.equal(fileName('NUL.', 'json'), '_NUL.json');
  assert.equal(fileName('con.txt', 'md'), '_con.txt.md');
  assert.equal(fileName(' ../ ', 'csv'), 'PaperRove.csv');
  assert.equal(fileName('论文:图/表', 'md'), '论文 图 表.md');
});
test('Windows has a per-user npm folder and local absolute PATH with case-insensitive deduplication', () => {
  assert(winDirs.includes(join(winPaths.APPDATA, 'npm')));
  assert(winDirs.includes(join(winPaths.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')));
  assert.equal(winDirs.filter((d) => d.toLowerCase() === 'c:\\tools').length, 1);
  assert(winDirs.every((d) => absoluteProgramPath(d, true)));
  for (const d of [
    '.',
    '..',
    '\\\\server\\share',
    'C:tools',
    'C:\\..\\Tools',
    'C:\\bad;D:\\tools',
    'C:\\bad\nmore',
  ])
    assert(!absoluteProgramPath(d, true));
});
test('Windows native launch and npm fallback pass arguments separately, never shell scripts', async () => {
  const bin = join(winPaths.USERPROFILE, '.local', 'bin', 'agy.exe');
  const plan = await windowsLaunch('agy', winDirs, join, (f) => f === bin);
  assert.equal(plan.command, bin);
  assert.deepEqual(plan.prefix, []);
  const node = join(winPaths.ProgramFiles, 'nodejs', 'node.exe');
  for (const [tool, dirs] of [
    ['codex', ['@openai', 'codex', 'bin', 'codex.js']],
    ['claude', ['@anthropic-ai', 'claude-code', 'cli.js']],
  ]) {
    const entry = join(winPaths.APPDATA, 'npm', 'node_modules', ...dirs),
      installed = (f) => [entry, node].includes(f);
    for (const explicit of ['', join(winPaths.APPDATA, 'npm', tool + '.cmd'), entry]) {
      assert.deepEqual(await windowsLaunch(tool, winDirs, join, installed, explicit), {
        command: node,
        entry,
        prefix: [entry],
      });
    }
    await assert.rejects(
      windowsLaunch(tool, winDirs, join, (f) => f === entry),
      /node.exe/,
    );
  }
  for (const file of [
    'C:\\Temp\\custom.js',
    'C:\\Temp\\codex.ps1',
    'C:\\Temp\\run.bat',
    'C:\\Tools\\cmd.exe',
  ])
    assert.deepEqual(windowsCandidates('codex', winDirs, join, file), []);
});
test('Linux desktop and macOS program search paths keep non-ASCII directories and drop relative paths', () => {
  for (const mac of [true, false]) {
    const dirs = programDirs({
      win: false,
      mac,
      home: '/home/研究 员',
      env: (k) => (k === 'PATH' ? '/usr/bin:.:./bin::/custom/bin' : undefined),
      nvm: ['/home/研究 员/node/v22'],
      join: path.posix.join,
    });
    assert(dirs.includes('/home/研究 员/.local/bin'));
    assert(dirs.includes('/home/研究 员/node/v22/bin'));
    assert(dirs.includes('/custom/bin'));
    assert(dirs.every((d) => d.startsWith('/')));
    assert.equal(dirs.includes('/opt/homebrew/bin'), mac);
    assert.equal(dirs.includes('/snap/bin'), !mac);
  }
});

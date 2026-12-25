import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import manifest from '../static/manifest.json' with { type: 'json' };
import { clientInfo, productName, readingTitle } from '../src/brand.js';
import { appendReading, config, secret } from '../src/zotero.js';

test('PaperRove keeps the original add-on ID and uses the PaperRove release channel', () => {
  assert.equal(productName, 'PaperRove');
  assert.equal(clientInfo.title, productName);
  assert.equal(readingTitle, 'PaperRove · 精读笔记');
  const { id, update_url } = manifest.applications.zotero;
  assert.equal(id, 'paper-lens@local.zotero');
  assert.equal(manifest.homepage_url, 'https://github.com/Haizhou-Xu/PaperRove');
  assert.equal(update_url, `${manifest.homepage_url}/releases/latest/download/updates.json`);
});

test('release metadata and install instructions use the same version and download channel', () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  assert.equal(JSON.parse(read('package.json')).version, manifest.version);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[''].version, manifest.version);
  assert(read('README.md').includes(`${manifest.homepage_url}/releases/latest/download/paperrove.xpi`));
  assert(read('.github/workflows/release.yml').includes('paperrove.xpi updates.json SHA256SUMS'));
});

test('upgrades keep saved profile and credential lookup keys', (t) => {
  const profile = { id: 'existing', url: 'https://example.invalid/v1', remember: true };
  globalThis.Zotero = {
    Prefs: {
      get(key) {
        assert.equal(key, 'paperLens.settings');
        return JSON.stringify({ profiles: [profile], active: profile.id });
      },
    },
  };
  globalThis.Services = {
    logins: {
      findLogins(host, form, realm) {
        assert.equal(host, 'chrome://paperlens');
        assert.equal(form, null);
        assert.equal(realm, 'Paper Lens existing https://example.invalid/v1/chat/completions');
        return [{ password: 'mock' }];
      },
    },
  };
  t.after(() => {
    delete globalThis.Zotero;
    delete globalThis.Services;
  });
  const cfg = config();
  assert.equal(cfg.active, profile.id);
  assert.equal(secret(cfg.profiles[0]), 'mock');
});

test('append to the legacy note in place, but refuse ambiguous old and new targets', async (t) => {
  let html = '<h1>Paper Lens · 精读笔记</h1><p>original</p>',
    writes = 0;
  const legacy = {
    id: 2,
    key: 'OLD',
    libraryID: 1,
    parentID: 1,
    isNote: () => true,
    isEditable: () => true,
    getNoteTitle: () => 'Paper Lens · 精读笔记',
    getNote: () => html,
    setNote: (v) => {
      html = v;
    },
    saveTx: async () => {
      writes++;
    },
  };
  const notes = [legacy];
  const paper = {
    id: 1,
    key: 'PAPER',
    isRegularItem: () => true,
    isNote: () => false,
    isEditable: () => true,
    getField: () => 'Fixture',
    getNotes: () => notes.map((n) => n.id),
  };
  globalThis.Zotero = {
    Items: {
      get: (id) => notes.find((n) => n.id === id),
      getByLibraryAndKey: (_, k) => [paper, ...notes].find((n) => n.key === k),
    },
  };
  t.after(() => {
    delete globalThis.Zotero;
  });
  const win = {
    document: { querySelectorAll: () => [] },
    confirm: (message) => message.includes(legacy.getNoteTitle()),
  };
  const answer = { text: 'additional evidence', refs: [{ library: 1, key: 'PAPER' }] };
  assert.equal((await appendReading(win, answer)).key, 'OLD');
  assert.match(html, /^<h1>Paper Lens · 精读笔记<\/h1>.*original.*additional evidence/);
  notes.push({ ...legacy, id: 3, key: 'NEW', getNoteTitle: () => readingTitle });
  await assert.rejects(appendReading(win, answer), /多份/);
  assert.equal(writes, 1);
});

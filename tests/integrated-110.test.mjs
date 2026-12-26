import test from 'node:test';
import assert from 'node:assert/strict';
import { compressTurn, defaults, makeMessages, modelEntries, switchModel } from '../src/core.js';
import { citationParts, citedRefs, invalidCitation, indexSent } from '../src/citations.js';
import { noteHTML } from '../src/notes.js';
import { snapshot, backup, parseBackup } from '../src/bookmarks.js';
import { mediaParts, mediaIndex, symbolMatches, sections, verdict, csv } from '../src/research.js';
import { equationParts, equationBoxes } from '../src/equations.js';
import { duty, compareReplies, charge, preview, modelKey } from '../src/routing.js';
import { report, addMetric } from '../src/usage.js';
import { getDays, loadMetrics, clearMetrics, observeReading, setTracking } from '../src/metrics.js';
test('keep conclusions, relevant evidence and opening under per-thread history bounds', () => {
  const long = '引言' + '.'.repeat(25000) + 'anchorTopic [1:16#3]' + '.'.repeat(30000) + '最后的结论';
  const short = compressTurn(long, 'anchorTopic');
  assert(
    short.startsWith('引言') &&
      short.endsWith('最后的结论') &&
      short.includes('anchorTopic') &&
      short.length <= 12000,
  );
  const history = Array.from({ length: 60 }, () => ({ role: 'assistant', text: long }));
  const messages = makeMessages({ ...defaults(), history: 30 }, history, 'anchorTopic', { text: '' });
  assert(messages.slice(1, -1).reduce((s, m) => s + m.content.length, 0) <= 60000);
  assert.equal(makeMessages({ ...defaults(), history: 0 }, history, 'test', { text: '' }).length, 2);
});
test('citations check actual material pages, fragment and document boundaries in chat and notes', () => {
  const refs = [{ key: 'AAAA', pdf: 'ABCDEFGH', library: 1, title: 'A', totalPages: 20 }];
  indexSent(refs, [
    { i: 1, n: 2, fragment: 1, text: 'one' },
    { i: 1, n: 4, fragment: 3, text: 'two' },
  ]);
  const hits = citationParts('[1:2#1][1:4#1][1:5][1:21][2:1]');
  assert.deepEqual(
    hits.map((h) => invalidCitation(refs[h.doc - 1], h)),
    ['', '片段未核实', '未提供此页', '页码无效', '无来源'],
  );
  const html = noteHTML('[1:2#1][1:4#1][1:5][1:21]', ['zotero://open-pdf/library/items/ABCDEFGH'], refs);
  assert.match(html, /page=2/);
  assert.doesNotMatch(html, /page=(4|5|21)/);
  const b = snapshot({
    id: 'x',
    text: '[1:2#1]',
    refs: citedRefs(refs, '[1:2#1]'),
    anchor: { index: 2, offset: 0.5 },
  });
  assert.deepEqual(b.refs[0].fragments, { '2#1': 'one' });
  assert.deepEqual(b.refs[0].sentPages, [2]);
  assert.deepEqual(parseBackup(backup([b]))[0].anchor, b.anchor);
});
test('equation labels reject ordinary Chinese phrases and stray parentheses', () => {
  assert.deepEqual(
    equationParts('采用模式 2，格式 3，方式 1 或公式（4）。')
      .filter((x) => x.number)
      .map((x) => x.number),
    ['4'],
  );
  assert.deepEqual(
    equationBoxes(
      {
        viewBox: [0, 0, 600, 700],
        chars: [...'(4)'].map((c, i) => ({ c, rect: [480 + i * 8, 10, 488 + i * 8, 20] })),
      },
      '4',
    ),
    [],
  );
});
test('figure, table, symbol, evidence and safe spreadsheet export', () => {
  assert.equal(Object.keys(sections).length, 8);
  assert.deepEqual(
    mediaParts('Table 2, 图 3，Figure S4，表 5')
      .filter((x) => x.number)
      .map((x) => x.number),
    ['2', '3', 's4', '5'],
  );
  const pages = [
    { n: 1, text: 'See Table 1.\nFigure 4. Charts\nTable 2: rows\nx=y (3)' },
    { n: 2, text: 'Figure 4. Continued\nwhere x denotes length' },
  ];
  assert.equal(mediaIndex(pages).length, 4);
  assert.equal(symbolMatches(pages, 'x')[0].page, 2);
  assert.equal(verdict('支持：引用直接描述该结果。').label, '支持');
  assert.equal(verdict('没有来源').label, '无法判断');
  assert.match(csv([['=2+2', 'a"b', '中文']]), /"'=2\+2","a""b","中文"/);
});
test('task assignment, fee preview, favorites and partial model failure', async () => {
  const p = { id: 'A', name: 'a', model: 'm1', models: ['m2'], starred: ['m2'] },
    q = { ...p, id: 'B', name: 'b' };
  assert.equal(modelEntries([p])[0][0], JSON.stringify(['A', 'm2']));
  assert.equal(switchModel({ profiles: [p, q] }, modelKey(q)).active, 'B');
  assert.deepEqual(
    [
      duty('translate'),
      duty('methods', 'full'),
      duty('validation', 'full'),
      duty('table', 'image'),
      duty('', 'chat'),
    ],
    ['translate', 'read', 'reason', 'vision', 'chat'],
  );
  assert.equal(charge({ input: 2, output: 3 }, { input: 1e6, output: 1e6 }), 5);
  assert.equal(charge(null, {}), null);
  assert(!preview(p, [{ role: 'user', content: 'secret' }], '范围').includes('secret'));
  const s = await compareReplies([p, q], async (profile) => {
    if (profile === q) throw Error('429');
    return '结果';
  });
  assert.match(s, /结果/);
  assert.match(s, /配额/);
});
test('statistics aggregate failed calls, prices, paper activity and historical days without double counting', () => {
  const days = {},
    date = '2026-01-01',
    paper = { library: 1, key: 'A' };
  addMetric(days, { model: 'p', failure: true }, date);
  addMetric(days, { question: true, paper }, date);
  addMetric(
    days,
    { model: 'p', elapsed: 300, cost: 1.2, paper, usage: { input: 22, output: 5, reasoning: 3 } },
    date,
  );
  const r = report(days, new Date(2026, 11, 15), 366);
  assert.equal(r.models[0].failed, 1);
  assert.equal(r.models[0].calls, 1);
  assert.equal(r.models[0].cost, 1.2);
  assert.equal(r.models[0].timed, 1);
  assert.equal(days[date].activity[0].tokens, 27);
  assert.equal(days[date].activity[0].questions, 1);
});
test('turning statistics on at a sampling boundary never charges the prior interval', async (t) => {
  let tick,
    now = 0;
  const reader = { itemID: 2 };
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', (fn) => {
    tick = fn;
    return 1;
  });
  globalThis.PathUtils = { join: (...p) => p.join('/') };
  globalThis.IOUtils = { exists: async () => false, remove: async () => {} };
  globalThis.Zotero = {
    Prefs: { get: () => false, set() {} },
    Reader: { getByTabID: () => reader },
    Items: { get: () => ({ libraryID: 1, key: 'A', isPDFAttachment: () => true }) },
    Profile: { dir: 'test' },
  };
  await loadMetrics();
  const off = observeReading({
    document: { hasFocus: () => true },
    Zotero_Tabs: { selectedID: 1 },
    addEventListener() {},
    removeEventListener() {},
  });
  now = 5000;
  tick();
  now = 9900;
  setTracking(true);
  now = 10000;
  tick();
  assert.equal(report(getDays()).totals.seconds, 0);
  now = 15000;
  tick();
  assert.equal(report(getDays()).totals.seconds, 5);
  off();
  await clearMetrics();
});

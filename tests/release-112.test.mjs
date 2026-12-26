import test from 'node:test';
import assert from 'node:assert/strict';
import { findRanges, firstAfter } from '../src/find.js';
import { request } from '../src/core.js';
import {
  parseDays,
  loadMetrics,
  getDays,
  clearMetrics,
  setTracking,
  metricsIssue,
  record,
  flushMetrics,
} from '../src/metrics.js';
import { dateKey } from '../src/usage.js';

function documentWithRuns(rows) {
  const all = rows.map(([data, paragraph, skip = false]) => ({
    data,
    parentElement: { closest: (selector) => (selector.startsWith('button') ? skip : paragraph) },
  }));
  return {
    ownerDocument: {
      createTreeWalker: () => ({ nextNode: () => all.shift() }),
      createRange: () => ({
        setStart(n, i) {
          this.start = [n.data, i];
        },
        setEnd(n, i) {
          this.end = [n.data, i];
        },
      }),
    },
  };
}

test('reader search is literal, supports inline runs, respects paragraph and control boundaries', () => {
  const rows = [
    ['Some [A', 1],
    ['.b] 研究', 1],
    ['问题', 1],
    ['Copy', 1, true],
    ['[a.b]', 2],
    ['Next', 3],
  ];
  const found = findRanges(documentWithRuns(rows), '[a.b]');
  assert.equal(found.length, 2);
  assert.deepEqual(found[0].start, ['Some [A', 5]);
  assert.deepEqual(found[0].end, ['.b] 研究', 3]);
  assert.equal(findRanges(documentWithRuns(rows), '研究问题').length, 1);
  for (const q of ['Copy', '问题[a', 'b]Next', '  '])
    assert.equal(findRanges(documentWithRuns(rows), q).length, 0);
  assert.equal(findRanges(documentWithRuns([['aaa'.repeat(1000), 1]]), 'a').length, 1000);
});
test('reader progress uses bounded geometry reads for long answers', () => {
  let calls = 0;
  const rows = Array.from({ length: 4096 }, (_, i) => ({
    getBoundingClientRect() {
      calls++;
      return { bottom: i + 1 };
    },
  }));
  assert.equal(firstAfter(rows, 'bottom', 1042), 1042);
  assert(calls <= 13);
  assert.equal(firstAfter(rows, 'bottom', 4096), 4096);
  assert.equal(firstAfter([], 'top', 42), 0);
});
test('after tab change no transport or usage callback starts, including embedding batches', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    throw Error('not expected');
  });
  const p = {
    provider: 'chat',
    model: 'test',
    url: 'http://localhost/v1',
    verifySource() {
      throw Error('tab changed');
    },
  };
  for (const kind of ['chat/completions', 'embeddings'])
    await assert.rejects(request(p, '', [], null, undefined, kind), /tab changed/);
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(request(p, '', [], stopped.signal), /已停止/);
  assert.equal(calls, 0);
});
test('statistics safely accept old counters and reject damaged records without mutating them', () => {
  const old = {
    questions: 1,
    papers: [{ library: 1, key: 'A', seconds: 5 }],
    models: [{ name: 'local', input: 1, output: 2, calls: 1 }],
  };
  assert.deepEqual(parseDays({ a: old, b: old }, ['a']), { a: old });
  for (const patch of [
    { questions: -1 },
    { models: 42 },
    { papers: [null] },
    { activity: [{}] },
    { models: [{ name: 'bad', input: 'nan' }] },
  ])
    assert.throws(() => parseDays({ a: { ...old, ...patch } }, ['a']), /统计文件/);
});
test('a corrupt metrics file stays untouched until the user clears it', async (t) => {
  let writes = 0,
    removals = 0;
  globalThis.Zotero = { Profile: { dir: 'fake' }, Prefs: { get: () => true, set() {} } };
  globalThis.PathUtils = { join: (...p) => p.join('/') };
  globalThis.IOUtils = {
    exists: async () => true,
    readJSON: async () => ({ [dateKey()]: { questions: 1, papers: null } }),
    writeJSON: async () => {
      writes++;
    },
    remove: async () => {
      removals++;
    },
  };
  t.after(() => {
    delete globalThis.Zotero;
    delete globalThis.PathUtils;
    delete globalThis.IOUtils;
  });
  await assert.rejects(loadMetrics());
  assert(metricsIssue());
  assert.throws(() => setTracking(true));
  record({ question: true });
  await flushMetrics();
  assert.equal(writes + removals, 0);
  await clearMetrics();
  assert.equal(removals, 1);
  assert.equal(metricsIssue(), '');
  setTracking(true);
  record({ question: true });
  await flushMetrics();
  assert.equal(getDays()[dateKey()].questions, 1);
  assert.equal(writes, 1);
});

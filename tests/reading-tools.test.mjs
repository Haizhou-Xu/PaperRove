import test from 'node:test';
import { pdfInventory } from '../src/metrics.js';
test('Zotero inventory starts with SELECT and missing results never become an endless loading state', async (t) => {
  const original = globalThis.Zotero;
  t.after(() => {
    globalThis.Zotero = original;
  });
  globalThis.Zotero = {
    DB: {
      queryAsync: async (sql) => {
        assert.match(sql, /^SELECT /);
        return [];
      },
    },
  };
  assert.deepEqual(await pdfInventory(), []);
  Zotero.DB.queryAsync = async () => undefined;
  await assert.rejects(pdfInventory(), /无法读取/);
});
import assert from 'node:assert/strict';
import { addMetric, daysBack, estimate, meter, report, calendar, paperStats } from '../src/usage.js';
test('weekday grids align to Monday and compare with all of last week across year boundaries', () => {
  for (let i = 0; i < 7; i++) {
    const data = { '2025-12-30': { questions: 1 }, '2026-01-04': { questions: 1 } };
    addMetric(data, { question: true }, '2026-01-05');
    const r = report(data, new Date(2026, 0, 5 + i, 12)),
      { cells, cols } = calendar(r.series);
    assert.equal(r.lastMessages, 4);
    assert.equal(r.weekMessages, 1);
    assert.equal(r.week.length, 7);
    assert.equal(r.week.filter((d) => d.future).length, 6 - i);
    assert.equal((cells.length - 1) % 7, i);
    assert.equal(cols, i === 6 ? 26 : 27);
    assert.equal(r.totals.messages, 5);
    assert.equal(r.totals.replies, 2);
  }
});
test('coverage counts distinct PDF parents and excludes deleted attachments', () => {
  const rows = [
    { libraryID: 1, key: 'A', paperID: 7 },
    { libraryID: 1, key: 'B', paperID: 7 },
    { libraryID: 2, key: 'A', paperID: 10 },
  ];
  const result = paperStats(rows, [
    { library: 1, key: 'A', last: '2026-01-01', seconds: 30 },
    { library: 1, key: 'B', last: '2026-01-02', seconds: 10 },
    { library: 1, key: 'D', seconds: 20 },
  ]);
  assert.equal(result.count, 2);
  assert.deepEqual(result.rank, [{ library: 1, key: 'B', last: '2026-01-02', seconds: 40 }]);
});
import {
  loadMetrics,
  observeReading,
  getDays,
  clearMetrics,
  setTracking,
  flushMetrics,
} from '../src/metrics.js';
import {
  snapshot,
  backup,
  parseBackup,
  folders,
  reorder,
  loadMarks,
  updateMarks,
  getMarks,
} from '../src/bookmarks.js';
import { equationParts, taggedEquations, equationBoxes } from '../src/equations.js';
import { cliArgs } from '../src/cli.js';
import { codexStream } from '../src/cli-stream.js';
import { readReply } from '../src/reply.js';
import { apiSpec } from '../src/providers.js';

test('agent effort uses the selected provider vocabulary and preserves sandbox flags', () => {
  for (const provider of ['agy', 'claude']) {
    const args = cliArgs({ provider, model: 'auto', effort: 'medium' });
    assert.equal(args[args.indexOf('--effort') + 1], 'medium');
    assert(args.includes(provider === 'agy' ? '--sandbox' : '--safe-mode'));
    for (const effort of ['auto', '--unsafe', 'unknown'])
      assert(!cliArgs({ provider, effort }).includes('--effort'));
  }
});
test('Codex forwards supported effort and accepts only current-turn context usage', async () => {
  const sent = [],
    counter = meter([]);
  const tokenUsage = {
    total: { inputTokens: 830, outputTokens: 100, reasoningOutputTokens: 30 },
    last: { totalTokens: 710 },
    modelContextWindow: 2500,
  };
  const rows = [
    { id: 1, result: {} },
    {
      id: 2,
      result: {
        thread: { id: 'abc', ephemeral: true },
        sandbox: { type: 'readOnly' },
        modelProvider: 'custom',
        approvalPolicy: 'never',
      },
    },
    { id: 3, result: { turn: { id: 't' } } },
    { method: 'thread/tokenUsage/updated', params: { threadId: 'abc', turnId: 't', tokenUsage } },
    {
      method: 'thread/tokenUsage/updated',
      params: { threadId: 'abc', turnId: 'other', tokenUsage: { total: { inputTokens: 99 } } },
    },
    { method: 'item/agentMessage/delta', params: { threadId: 'abc', turnId: 't', delta: 'OK' } },
    {
      method: 'item/completed',
      params: { threadId: 'abc', turnId: 't', item: { type: 'agentMessage', text: 'OK' } },
    },
    { method: 'turn/completed', params: { threadId: 'abc', turn: { id: 't', status: 'completed' } } },
  ];
  await codexStream(
    rows.map((r) => JSON.stringify(r) + '\n'),
    async (raw) => sent.push(JSON.parse(raw)),
    {
      input: 'x',
      dir: '/tmp',
      route: { provider: 'custom' },
      profile: {
        provider: 'codex',
        model: 'text',
        modelEfforts: { text: ['high'] },
        effort: 'high',
        observeUsage: counter.read,
      },
    },
  );
  assert.equal(sent.at(-1).params.effort, 'high');
  const u = counter.summary();
  assert.equal(u.used, 710);
  assert.equal(u.limit, 2500);
  assert.equal(u.input + u.output, 930);
  assert.equal(u.reasoning, 30);
  assert(!u.estimated);
});
test('usage is opt-in on chat streams and is collected even after finish_reason', async () => {
  const p = { provider: 'chat', model: 'x', stream: true, url: 'http://localhost/v1' };
  const spec = (profile) => apiSpec(profile, '', [], 'chat/completions', (x) => x).body;
  assert.equal(spec(p).stream_options, undefined);
  assert.deepEqual(spec({ ...p, streamUsage: true }).stream_options, { include_usage: true });
  const counter = meter([]);
  const packets = [
    { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] },
    {
      choices: [],
      usage: {
        prompt_tokens: 40,
        completion_tokens: 20,
        completion_tokens_details: { reasoning_tokens: 15 },
      },
    },
  ];
  const stream = new ReadableStream({
    start(controller) {
      for (const p of packets)
        controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(p) + '\n\n'));
      controller.close();
    },
  });
  assert.equal(
    await readReply(
      new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
      'chat',
      () => {},
      null,
      counter.read,
    ),
    'ok',
  );
  const u = counter.summary();
  assert.equal(u.input, 40);
  assert.equal(u.output, 20);
  assert.equal(u.reasoning, 15);
});
test('merge partial Anthropic counts and include Gemini thoughts once', () => {
  const c = meter([{ content: '上下文' }]);
  assert(c.summary('回答').estimated);
  c.read({
    message: {
      usage: { input_tokens: 10, cache_read_input_tokens: 40, cache_creation_input_tokens: 2 },
    },
  });
  c.read({ usage: { output_tokens: 6 } });
  assert.equal(c.summary().input, 52);
  assert.equal(c.summary().output, 6);
  assert(!c.summary().estimated);
  const g = meter([]);
  g.read({ usageMetadata: { promptTokenCount: 18, candidatesTokenCount: 7, thoughtsTokenCount: 9 } });
  assert.equal(g.summary().output, 16);
  assert.equal(estimate([{ content: [{ image_url: { url: 'x'.repeat(10000) } }] }]), 8);
});
test('day boundaries, Monday week start, streak, per-library paper and model totals', () => {
  const days = {},
    now = new Date(2026, 0, 5, 10);
  for (const d of daysBack(3, now)) addMetric(days, { library: 1, key: 'x', seconds: 50 }, d);
  addMetric(days, { library: 2, key: 'x', seconds: 5 }, '2026-01-04');
  addMetric(days, { question: true }, '2026-01-05');
  addMetric(
    days,
    { model: 'local', usage: { input: 20, output: 40, reasoning: 10, estimated: true } },
    '2026-01-05',
  );
  addMetric(days, { question: true }, '2024-01-05');
  const r = report(days, now);
  assert.equal(r.series.length, 182);
  assert.equal(r.streak, 3);
  assert.equal(r.weekSeconds, 50);
  assert.equal(r.totals.seconds, 155);
  assert.equal(r.papers.length, 2);
  assert.equal(r.totals.total, 60);
  assert.equal(r.totals.questions, 1);
  assert.equal(r.models[0].estimated, 1);
});
test('reading excludes disabled, unfocused, hidden, suspended and idle intervals', async (t) => {
  const listeners = new Map();
  let tick,
    now = 0,
    focus = true;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', (fn) => {
    tick = fn;
    return 1;
  });
  const reader = { itemID: 12 };
  globalThis.PathUtils = { join: (...p) => p.join('/') };
  globalThis.IOUtils = { exists: async () => false, remove: async () => {} };
  globalThis.Zotero = {
    Prefs: { get: () => false, set() {} },
    Reader: { getByTabID: () => reader },
    Items: { get: () => ({ libraryID: 1, key: 'A', isPDFAttachment: () => true }) },
    Profile: { dir: 'test' },
  };
  const win = {
    document: { hasFocus: () => focus },
    Zotero_Tabs: { selectedID: 1 },
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
  };
  await loadMetrics();
  const off = observeReading(win);
  const advance = (ms = 5000) => {
    now += ms;
    tick();
  };
  advance();
  advance();
  assert.deepEqual(getDays(), {});
  setTracking(true);
  advance();
  focus = false;
  advance();
  focus = true;
  win.document.hidden = true;
  advance();
  win.document.hidden = false;
  advance(130000);
  advance();
  listeners.get('wheel')();
  advance();
  assert.equal(report(getDays()).totals.seconds, 10);
  off();
  assert.equal(listeners.size, 0);
  await clearMetrics();
  await flushMetrics();
  assert.deepEqual(getDays(), {});
});
test('bookmarks preserve only the snapshot, references, nested folders and reading progress', () => {
  const b = snapshot(
    {
      id: 'abc',
      text: '原文 [1:2#3]',
      refs: [
        { library: 1, key: 'key', title: 'test', pdf: 'pdf', fragments: { '2#3': '证据', url: 'evil' } },
      ],
      prompt: { system: 'secret' },
      progress: 8,
      extra: 'hidden',
    },
    ' 主题 // 证据 / ',
  );
  assert.deepEqual(folders([b]), ['主题', '主题/证据']);
  assert.equal(b.progress, 1);
  assert.doesNotMatch(JSON.stringify(b), /secret|hidden|evil/);
  assert.deepEqual(parseBackup(backup([b, b])), [b]);
  assert.throws(() => parseBackup({ items: [b] }));
  assert.throws(() => snapshot({ ...b, refs: [{ key: '../x', library: 1 }] }));
  assert.deepEqual(
    reorder([b, { id: 'b' }], 'b', 'abc').map((x) => x.id),
    ['b', 'abc'],
  );
});
test('bookmark writes serialize and a failed write does not destroy a valid list', async () => {
  globalThis.PathUtils = { join: (...p) => p.join('/') };
  globalThis.Zotero = { Profile: { dir: 'test' } };
  globalThis.IOUtils = { exists: async () => false, writeJSON: async () => {} };
  await loadMarks();
  await Promise.all(['1', '2'].map((id) => updateMarks((all) => [...all, snapshot({ id, text: id })])));
  IOUtils.writeJSON = async () => {
    throw Error('disk');
  };
  await assert.rejects(
    updateMarks((old) => old.slice(1)),
    /disk/,
  );
  assert.equal(getMarks().length, 2);
});
test('recognize numbered formula references and reject ambiguous or unnumbered answers', () => {
  assert.deepEqual(
    equationParts('式（2）和 Eq. (3.4a) 或 Equation 15.')
      .filter((x) => x.number)
      .map((x) => x.number),
    ['2', '3.4a', '15'],
  );
  const f = { type: 'formula', text: 'E=mc^2\\tag{2}', block: true };
  assert.equal(taggedEquations([f]).get('2').text, 'E=mc^2');
  assert.equal(taggedEquations([f, f]).get('2'), null);
  assert.equal(taggedEquations([{ ...f, text: 'z' }]).size, 0);
});
test('equation boxes distinguish a right hand label from inline prose', () => {
  const glyphs = (s, x) =>
    [...s].map((c, i) => ({ c, rect: [x + i * 6, 80, x + i * 6 + 6, 90], fontSize: 10 }));
  const matches = (chars) => equationBoxes({ viewBox: [0, 0, 600, 750], chars }, '2');
  assert.equal(matches(glyphs('see Eq. (2)', 420)).length, 0);
  assert.equal(matches([...glyphs('x=2y', 210), ...glyphs('(2)', 520)]).length, 1);
  assert.equal(matches(glyphs('(2)', 15)).length, 0);
});

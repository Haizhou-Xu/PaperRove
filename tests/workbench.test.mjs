import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { claudeStream, codexStream } from '../src/cli-stream.js';
import { cliArgs } from '../src/cli.js';
import { defaults, summarizeParts, withNewCommands } from '../src/core.js';
import { clearJobs, keepJob, recentJob, removeJob, prepareJob } from '../src/checkpoints.js';
import { libraryMaterial, searchBooks, updateBooks, books, bookId } from '../src/library.js';
import { citationParts, givenSource } from '../src/citations.js';
import { collect } from '../src/zotero.js';

async function* frames(rows) {
  for (const row of rows) {
    const text = JSON.stringify(row) + '\n';
    yield text.slice(0, 9);
    yield text.slice(9);
  }
}
const route = { provider: 'custom', custom: true, servers: ['helper'] };
const thread = {
  thread: { id: 'th', ephemeral: true },
  sandbox: { type: 'readOnly' },
  modelProvider: 'custom',
  approvalPolicy: 'never',
};
const start = [
  { id: 1, result: {} },
  { id: 2, result: thread },
  { id: 3, result: { turn: { id: 't' } } },
];
const ev = (method, props) => ({
  method,
  params: { threadId: 'th', turnId: 't', itemId: 'm', ...props },
});
const run = (rows, sent, updates) =>
  codexStream(frames(rows), async (raw) => sent.push(JSON.parse(raw)), {
    profile: { model: 'auto' },
    input: 'sample question',
    dir: '/tmp',
    route,
    update: (t) => updates.push(t),
  });
test('Codex: verify private read-only thread before submitting anything, never relay approval or tool input', async () => {
  for (const change of [
    { modelProvider: 'other' },
    { thread: { id: 'th', ephemeral: false } },
    { sandbox: { type: 'workspaceWrite' } },
    { approvalPolicy: 'on-request' },
  ]) {
    const sent = [];
    await assert.rejects(
      run([start[0], { id: 2, result: { ...thread, ...change } }], sent, []),
      /未发送/,
    );
    assert(!JSON.stringify(sent).includes('sample question'));
  }
  await assert.rejects(run([...start, { id: 15, method: 'tool/requestApproval' }], [], []), /额外操作/);
});
test('Codex: filter unrelated and reasoning events, stream the answer once and require turn completion', async () => {
  const sent = [],
    updates = [];
  const rows = [
    ...start,
    ev('item/reasoning/textDelta', { delta: 'ignore' }),
    ev('item/agentMessage/delta', { threadId: 'other', delta: 'ignore' }),
    ev('item/agentMessage/delta', { delta: '第一' }),
    ev('item/agentMessage/delta', { delta: '段' }),
    ev('item/completed', { item: { type: 'agentMessage', text: '第一段' } }),
  ];
  const answer = await run(
    [...rows, ev('turn/completed', { turn: { id: 't', status: 'completed' } })],
    sent,
    updates,
  );
  assert.equal(answer, '第一段');
  assert.deepEqual(updates, ['第一', '第一段']);
  assert.deepEqual(
    sent.map((x) => x.method),
    ['initialize', 'initialized', 'thread/start', 'turn/start'],
  );
  assert.equal(sent.at(-1).params.input[0].text, 'sample question');
  assert.equal(sent[2].params.model, undefined);
  await assert.rejects(run(rows, [], []), (e) => e.partial === '第一段');
  const args = cliArgs({ provider: 'codex', cliStream: true, model: 'auto' }, route);
  assert.equal(args[0], 'app-server');
  assert(args.includes('mcp_servers.helper.enabled=false'));
  assert(args.includes('shell_tool') && args.includes('hooks'));
});
test('Claude: only text deltas become visible, final result is authoritative', async () => {
  const event = (type, text) => ({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type, text } },
  });
  const chunks = [
    event('thinking_delta', 'internal'),
    event('text_delta', 'a'),
    { ...event('text_delta', 'hidden'), parent_tool_use_id: 'sub' },
    { type: 'assistant', message: { content: 'snapshot' } },
    event('text_delta', 'b'),
  ];
  const out = [];
  assert.equal(
    await claudeStream(
      frames([
        ...chunks,
        { type: 'result', subtype: 'success', result: 'abc', stop_reason: 'end_turn' },
      ]),
      (t) => out.push(t),
    ),
    'abc',
  );
  assert.deepEqual(out, ['a', 'ab']);
  await assert.rejects(claudeStream(frames(chunks)), (e) => e.partial === 'ab');
  await assert.rejects(
    claudeStream(
      frames([
        ...chunks,
        { type: 'result', subtype: 'success', result: 'ab', stop_reason: 'max_tokens' },
      ]),
    ),
    /正常完成/,
  );
  assert(cliArgs({ provider: 'claude', cliStream: true }).includes('--include-partial-messages'));
  assert(cliArgs({ provider: 'claude', cliStream: false }).includes('text'));
});
const jobOptions = {
  context: 'paper',
  id: 'analyze',
  question: 'test',
  parts: ['first', 'second'],
  refs: [{ library: 1, key: 'p', pdf: 'a' }],
  task: 'read',
  cfg: defaults(),
  profile: { id: 'c', provider: 'chat', url: 'https://example.invalid', model: 'm' },
  crypto: webcrypto,
};
test('only completed segments survive retry; final synthesis can be retried without prior calls', async () => {
  clearJobs();
  const j = await prepareJob(jobOptions);
  keepJob(j);
  const calls = [];
  await assert.rejects(
    summarizeParts(
      jobOptions.parts,
      2000,
      'read',
      async (s) => {
        calls.push(s);
        if (s === 'second') throw Error('offline');
        return 'part1';
      },
      {},
      j.notes,
    ),
    /2\/2/,
  );
  assert.equal(recentJob('paper').notes.length, 1);
  const again = await prepareJob(jobOptions);
  assert.equal(again, j);
  const notes = await summarizeParts(
    jobOptions.parts,
    2000,
    'read',
    async (s) => {
      calls.push(s);
      return 'part2';
    },
    {},
    again.notes,
  );
  assert.equal(notes.text, 'part1\n\npart2');
  assert.deepEqual(calls, ['first', 'second', 'second']);
  assert.deepEqual(
    await summarizeParts(jobOptions.parts, 2000, 'read', () => assert.fail(), {}, j.notes),
    notes,
  );
  removeJob(j);
  assert(!recentJob('paper'));
});
test('checkpoint invalidation includes content, prompt, model, route, library and preference changes', async () => {
  const j = await prepareJob(jobOptions);
  keepJob(j);
  j.notes.push({ text: 'one' });
  for (const change of [
    { parts: ['a', 'b'] },
    { task: 'another' },
    { profile: { ...jobOptions.profile, model: 'other' } },
    { route: 'changed' },
    { refs: [{ library: 2, key: 'p', pdf: 'a' }] },
    { cfg: { ...jobOptions.cfg, language: 'English' } },
  ]) {
    const next = await prepareJob({ ...jobOptions, ...change });
    assert.equal(next.notes.length, 0);
  }
  clearJobs();
  assert(!recentJob('paper'));
});
const book = (key, text) => ({
  size: text.length,
  ref: { key, library: 1, pdf: key, title: key },
  pages: [{ n: 3, fragment: 1, text }],
});
const booksFixture = [
  book('ONE', 'Ablation findings'),
  book('TWO', 'Ablation measurements'),
  book('THREE', '中文研究局限在这里'),
];
test('local bilingual search omits unrelated pages, same-page citations are scoped by document', () => {
  assert.equal(searchBooks(booksFixture, '局限').length, 1);
  assert.equal(searchBooks(booksFixture, 'limitations')[0].ref.pdf, 'THREE');
  assert.equal(searchBooks(booksFixture, 'absent').length, 0);
  const material = libraryMaterial(booksFixture, '消融', 2000);
  const hits = citationParts(material.text).filter((h) => h.page);
  assert.equal(hits.length, 2);
  assert.notEqual(hits[0].doc, hits[1].doc);
  for (const hit of hits) {
    const ref = material.refs[hit.doc - 1];
    assert.equal(givenSource(ref, hit), booksFixture.find((b) => b.ref.pdf === ref.pdf).pages[0].text);
  }
  assert.throws(() => libraryMaterial(booksFixture, 'absent', 2000), /没有匹配/);
  const limited = libraryMaterial(booksFixture, 'ablation', 88);
  assert.equal(limited.refs.length, 1);
  assert(limited.text.length <= 88);
});
test('local index supports serialized upsert and removal, write failures do not affect saved entries', async (t) => {
  let disk = null;
  globalThis.Zotero = { Profile: { dir: '/fixture' } };
  globalThis.PathUtils = { join: (...args) => args.join('/') };
  globalThis.IOUtils = {
    exists: async () => false,
    remove: async () => {
      disk = null;
    },
    writeJSON: async (_, items) => {
      disk = structuredClone(items);
    },
  };
  t.after(() => {
    delete globalThis.Zotero;
    delete globalThis.IOUtils;
    delete globalThis.PathUtils;
  });
  await Promise.all(booksFixture.map((b) => updateBooks([b])));
  assert.equal(disk.length, 3);
  await updateBooks([book('ONE', 'New content')]);
  assert.equal(disk.length, 3);
  assert.equal(disk[0].pages[0].text, 'New content');
  await assert.rejects(updateBooks([{ ...booksFixture[0], size: 13000000 }]), /超过/);
  assert.deepEqual(await books(), disk);
  await updateBooks(
    [],
    disk.map((b) => bookId(b.ref)),
  );
  assert.equal(disk, null);
});
test('multi-paper full comparison retains the correct PDF page references and missing attachment flags', async (t) => {
  const papers = [1, 2].map((id) => ({
    id,
    key: 'PDF' + id,
    isPDFAttachment: () => true,
    getFilePathAsync: async () => null,
  }));
  globalThis.Zotero = {
    Items: { getByLibraryAndKey: (_, key) => papers.find((p) => p.key === key) },
    PDFWorker: {
      getFullText: async (id) => ({ totalPages: 2, extractedPages: 2, text: `First ${id}\fLast ${id}` }),
    },
  };
  t.after(() => delete globalThis.Zotero);
  const material = await collect(
    { refs: papers.map((p) => ({ library: 1, key: p.key, title: p.key })) },
    'full',
    'compare',
    defaults(),
    null,
    null,
    {},
    true,
  );
  assert(material.text.includes('[2:2#1] Last 2'));
  assert.equal(material.refs[0].fragments['2#1'], 'Last 1');
  const commands = withNewCommands([{ id: 'analyze', prompt: 'custom' }]);
  assert.equal(commands[0].prompt, 'custom');
  for (const id of [
    'compare',
    'methods',
    'validation',
    'deepread',
    'survival',
    'table',
    'diagram',
    'visionocr',
  ])
    assert.equal(commands.filter((c) => c.id === id).length, 1);
});

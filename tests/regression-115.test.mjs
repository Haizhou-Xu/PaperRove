import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, pack, makeMessages, request, summarizeParts } from '../src/core.js';
import { readReply } from '../src/reply.js';
import {
  collect,
  pdfPages,
  put,
  loadHistory,
  history,
  saveConfig,
  onHistoryReset,
} from '../src/zotero.js';
import { noteHTML } from '../src/notes.js';
import {
  codexRoute,
  configuredCatalog,
  rpcCatalog,
  routeTarget,
  withCodexInfo,
} from '../src/codex-config.js';

function globals(t, values) {
  Object.assign(globalThis, values);
  t.after(() => Object.keys(values).forEach((key) => delete globalThis[key]));
}

test('private turns never enter the history list or get persisted after opt-in, including queued writes', async (t) => {
  let prefs = JSON.stringify({ ...defaults(), saveHistory: false }),
    disk = [{ id: 'old' }],
    resets = 0;
  const writes = [];
  globals(t, {
    Zotero: {
      Prefs: {
        get: () => prefs,
        set: (_, value) => {
          prefs = value;
        },
      },
      Profile: { dir: 'fixture' },
    },
    PathUtils: { join: () => 'fixture' },
    IOUtils: {
      remove: async () => {
        disk = [];
      },
      exists: async () => true,
      readJSON: async () => disk,
      writeJSON: async (_, rows) => {
        disk = structuredClone(rows);
        writes.push(disk);
      },
    },
  });
  const unsubscribe = onHistoryReset(() => {
    resets++;
  });
  t.after(unsubscribe);
  await loadHistory();
  assert.deepEqual(disk, []);
  const pending = put({ id: 'off', messages: [{ text: 'private' }] });
  assert.deepEqual(history(), []);
  saveConfig({ ...defaults(), saveHistory: true });
  await put({ id: 'on', messages: [{ text: 'ordinary' }] });
  await pending;
  assert.equal(resets, 1);
  assert.deepEqual(
    disk.map((x) => x.id),
    ['on'],
  );
  assert(!JSON.stringify(writes).includes('private'));
});

const stream = (...events) =>
  new Response(
    events.map((e) => 'data: ' + (typeof e === 'string' ? e : JSON.stringify(e)) + '\r\n\r\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
const chat = { choices: [{ delta: { content: 'first' }, finish_reason: null }] };
const responses = { type: 'response.output_text.delta', delta: 'first' };
const messages = { type: 'content_block_delta', delta: { text: 'first' } };
const gemini = { candidates: [{ content: { parts: [{ text: 'first' }] } }] };
for (const [protocol, delta, last] of [
  ['chat', chat, '[DONE]'],
  ['responses', responses, { type: 'response.completed' }],
  ['messages', messages, { type: 'message_stop' }],
  ['gemini', gemini, { candidates: [{ finishReason: 'STOP' }] }],
]) {
  test(`${protocol} rejects a partial response and accepts its native completion marker`, async () => {
    await assert.rejects(
      readReply(stream(delta), protocol, () => {}),
      (e) => e.partial === 'first' && /结束信号/.test(e.message),
    );
    assert.equal(await readReply(stream(delta, last), protocol, () => {}), 'first');
  });
}
test('length and failed responses are not treated as successful even with HTTP 200', async (t) => {
  const truncated = { choices: [{ message: { content: 'incomplete' }, finish_reason: 'length' }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(truncated));
  await assert.rejects(
    request({ url: 'https://example.invalid', model: 'test' }, '', []),
    (e) => e.partial === 'incomplete' && /上限/.test(e.message),
  );
  await assert.rejects(
    readReply(stream(chat, { choices: [{ finish_reason: 'length' }] }, '[DONE]'), 'chat', () => {}),
    /上限/,
  );
  await assert.rejects(
    readReply(
      stream(
        messages,
        { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
        { type: 'message_stop' },
      ),
      'messages',
      () => {},
    ),
    /上限/,
  );
  await assert.rejects(
    readReply(
      stream(responses, {
        type: 'response.incomplete',
        response: { incomplete_details: { reason: 'max_output_tokens' } },
      }),
      'responses',
      () => {},
    ),
    /上限/,
  );
  await assert.rejects(
    readReply(stream(gemini, { candidates: [{ finishReason: 'MAX_TOKENS' }] }), 'gemini', () => {}),
    /上限/,
  );
  await assert.rejects(
    readReply(stream(chat, '{SECRET'), 'chat', () => {}),
    (e) => e.partial === 'first' && !e.message.includes('SECRET'),
  );
});
test('an incomplete part stops the analysis before the next request and identifies the failed segment', async () => {
  const seen = [];
  await assert.rejects(
    summarizeParts(
      ['1', '2', '3'],
      3000,
      'task',
      async (text) => {
        seen.push(text);
        if (text === '2') throw Error('断开');
        return 'note';
      },
      {},
    ),
    /第 2\/3 段失败/,
  );
  assert.deepEqual(seen, ['1', '2']);
});

const pages = Array.from({ length: 20 }, (_, i) => ({
  i: 1,
  n: i + 1,
  fragment: 1,
  text:
    i === 15
      ? 'Study limitations'
      : i === 18
        ? 'Ablation study'
        : 'Experimental measurements in the study.',
}));
test('Chinese academic questions find English sections near the end, with surrounding evidence', () => {
  const sent = [];
  pack(pages, 60000, '这篇论文的研究局限是什么？\nExperimental measurements', true, sent);
  assert.equal(sent[0].n, 16);
  assert(sent.some((x) => x.n === 17));
  assert.match(pack(pages, 60000, '消融实验怎么做？', true).text, /^\[1:19#1\]/);
});
test('zero-hit retrieval samples the document, reports the fallback and keeps the material budget', () => {
  const sent = [];
  const result = pack(pages, 60000, '无关词汇', true, sent);
  assert(result.noMatch && result.shortened);
  assert.equal(sent.length, 12);
  assert.equal(sent.at(-1).n, 20);
  assert.match(makeMessages(defaults(), [], 'test', result)[0].content, /未命中/);
  assert(pack(pages, 120, '无关词汇', true).text.length <= 120);
});
test('different selections on the same page keep separate quotes while repeated citations deduplicate', () => {
  const html = noteHTML(
    'A [1:4#1000001] B [1:4#1000002] A [1:4#1000001]',
    ['zotero://open-pdf/library/items/ABCD1234'],
    [{ fragments: { '4#1000001': 'First excerpt', '4#1000002': 'Second excerpt' } }],
  );
  assert.equal(html.match(/<blockquote>/g).length, 2);
  assert.match(html, /First excerpt/);
  assert.match(html, /Second excerpt/);
  assert.match(html, /选文 1/);
  assert.match(html, /选文 2/);
});

const pdf = { key: 'PDF00001', id: 1, isPDFAttachment: () => true };
const worker = { getFullText: async () => ({ totalPages: 3, extractedPages: 3, text: 'A\f\fC' }) };
test('range coverage names blank and out-of-bounds pages without shifting the remaining citations', async (t) => {
  globals(t, { Zotero: { Items: { getByLibraryAndKey: () => pdf }, PDFWorker: worker } });
  const material = await collect(
    { refs: [{ key: pdf.key, library: 1, title: 'Fixture' }] },
    'range',
    'question',
    defaults(),
    null,
    '1-5',
    {},
  );
  assert.equal(material.incomplete, true);
  assert.match(material.coverage, /2\/5 页.*第 2、4–5 页/);
  assert.match(material.text, /\[1:3#1\] C/);
  assert.match(makeMessages(defaults(), [], 'test', material)[0].content, /第 2、4–5 页/);
});
test('PDF reader retries only missing worker pages, preserving page order', async (t) => {
  const retried = [];
  const pdfDocument = {
    numPages: 3,
    getPageData: async ({ pageIndex }) => {
      retried.push(pageIndex);
      return { chars: [{ c: 'B' }] };
    },
  };
  globals(t, {
    Components: { utils: { cloneInto: (x) => x } },
    Zotero: {
      PDFWorker: worker,
      Reader: {
        _readers: [
          {
            itemID: 1,
            _internalReader: {
              _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument } } },
            },
          },
        ],
      },
    },
  });
  assert.deepEqual(await pdfPages(pdf, [1, 2, 3], {}), [
    { n: 1, text: 'A' },
    { n: 2, text: 'B' },
    { n: 3, text: 'C' },
  ]);
  assert.deepEqual(retried, [1]);
});

const route = (url) =>
  codexRoute(`model_provider="custom"\nmodel="shared"\n[model_providers.custom]\nbase_url="${url}"`);
test('same default ID never preserves an RPC catalog across hosts or gateway paths', () => {
  const a = route('https://example.org/old-path');
  const p = {
    provider: 'codex',
    model: 'pinned',
    ...rpcCatalog({}, a, { models: ['shared', 'old-only'], defaultModel: 'shared' }),
  };
  const info = (r) => ({ route: r, catalog: configuredCatalog(r, null), fromFile: false });
  assert(withCodexInfo(p, info(a)).models.includes('old-only'));
  assert(!JSON.stringify(p).includes('old-path'));
  for (const next of [
    route('https://example.org/new-path'),
    route('https://other.example.org/old-path'),
  ]) {
    assert.notEqual(routeTarget(a, 'codex'), routeTarget(next, 'codex'));
    const profile = withCodexInfo(p, info(next));
    assert.deepEqual(profile.models, ['shared']);
    assert.equal(profile.model, 'pinned');
  }
});

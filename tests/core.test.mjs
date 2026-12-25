import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaults,
  endpoint,
  parseRange,
  matchQuote,
  makeMessages,
  parseSuggestions,
  pack,
  rank,
  request,
  asCanvas,
  semanticRank,
  planTask,
  modelIDs,
  modelEntries,
  switchModel,
} from '../src/core.js';
test('model lists accept multiple common shapes, remove duplicates and preserve case', () => {
  assert.deepEqual(
    modelIDs({ data: [{ id: ' vendor/A ' }, { id: 'vendor/A' }, null, 'B', { name: 'C' }] }),
    ['vendor/A', 'B', 'C'],
  );
  assert.deepEqual(modelIDs({ models: [{ model: 'local:8b' }, { name: 'local:8b' }] }), ['local:8b']);
  assert.deepEqual(modelIDs(['a', 'b', '']), ['a', 'b']);
  assert.throws(() => modelIDs({ error: 'bad response' }), /模型列表/);
});
test('a model can be switched within one profile and across providers without mutating settings', () => {
  const a = { ...defaults().profiles[0], model: 'old', models: ['a', 'b'] },
    b = { ...a, id: 'second', name: 'Other', model: 'a' };
  const single = modelEntries([a]);
  assert.deepEqual(
    single.map((x) => x[1]),
    ['old', 'a', 'b'],
  );
  const c = { ...defaults(), profiles: [a, b] };
  const next = switchModel(c, single[2][0]);
  assert.equal(next.profiles[0].model, 'b');
  assert.equal(c.profiles[0].model, 'old');
  assert(next.profiles[0].models.includes('old'));
  const multi = modelEntries(next.profiles);
  const switched = switchModel(next, multi.find((x) => x[1] === 'Other · b')[0]);
  assert.equal(switched.active, 'second');
  assert.equal(switched.profiles[1].model, 'b');
  assert.equal(switched.profiles[0], next.profiles[0]);
  assert.throws(() => switchModel(c, JSON.stringify(['second', 'missing'])), /列表/);
});
const p = { url: 'http://127.0.0.1:11434/v1', model: 'local' };
test('endpoint accepts base and full URLs; no credential or remote HTTP URLs', () => {
  assert.equal(endpoint('https://gateway.test/'), 'https://gateway.test/v1/chat/completions');
  assert.equal(
    endpoint('https://gateway.test/custom/chat/completions', 'models'),
    'https://gateway.test/custom/models',
  );
  assert.equal(endpoint(p.url, 'embeddings'), p.url + '/embeddings');
  for (const s of [
    'http://gateway.test',
    'https://user:key@gateway.test',
    'https://gateway.test/?k=1',
    'data:,ok',
    'file:///test',
  ])
    assert.throws(() => endpoint(s));
});
test('page ranges are bounded, one-based and deduplicated', () => {
  assert.deepEqual(parseRange('1-2, 2, 7，4–5'), [1, 2, 4, 5, 7]);
  for (const input of ['0', '4-2', '1-900', 'foo', '1,,3']) assert.throws(() => parseRange(input));
});
test('excerpts preserve document numbers and stay within the text budget', () => {
  const pages = Array.from({ length: 12 }, (_, n) => ({
    i: n < 6 ? 1 : 2,
    n: (n % 6) + 1,
    text: 'x'.repeat(1500),
  }));
  const r = pack(pages, 4200, '');
  assert(r.shortened && r.text.length <= 4200);
  assert.match(r.text, /\[2:6\]/);
});
test('local retrieval prefers relevant text', () => {
  assert.equal(rank([{ text: 'moon' }, { text: 'quantum optics' }], 'optics')[0].text, 'quantum optics');
});
test('a quote must occur exactly once, line breaks produce two rectangles', () => {
  const chars = Array.from('examplewords', (c, i) => ({
    c,
    inlineRect: [i, 10, i + 1, 12],
    lineBreakAfter: i === 6,
  }));
  const q = matchQuote(chars, 'example words', 1, [0, 0, 500, 800]);
  assert.equal(q.position.pageIndex, 1);
  assert.equal(q.position.rects.length, 2);
  assert.match(q.sortIndex, /^00001\|000000\|00788$/);
  assert.equal(matchQuote([...chars, ...chars], 'example words', 1), null);
  assert.equal(matchQuote(chars, 'absent words', 0), null);
});
test('invalid tags and out-of-scope document references cannot be applied', () => {
  const s = parseSuggestions('[{"doc":1,"tags":["A","A",null," "]},{"doc":2,"tags":["B"]}]', 'tags', [
    {},
  ]);
  assert.deepEqual(s, [{ doc: 1, tags: ['A'] }]);
  assert.deepEqual(parseSuggestions('[{"doc":1,"page":0,"quote":"nothing here"}]', 'mark', [{}]), []);
});
test('history can be excluded; material is kept in user turn', () => {
  const result = makeMessages({ ...defaults(), history: 0 }, [{ role: 'user', text: 'other' }], 'Q', {
    text: 'inert',
  });
  assert.equal(result.length, 2);
  assert(!result[0].content.includes('inert'));
  assert(result[1].content.includes('inert'));
});
test('SSE splits inside UTF-8 code points', async (t) => {
  const bytes = new TextEncoder().encode(
    'data: {"choices":[{"delta":{"content":"文献"}}]}\r\n\ndata: [DONE]\n',
  );
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, 'Bearer sample');
    return new Response(
      new ReadableStream({
        start(c) {
          for (const b of bytes) c.enqueue(new Uint8Array([b]));
          c.close();
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  });
  assert.equal(await request({ ...p, stream: true }, 'sample', []), '文献');
});
test('errors omit upstream response bodies', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('sensitive', { status: 401 }));
  await assert.rejects(
    request(p, '', []),
    (e) => e.message.includes('401') && !e.message.includes('sensitive'),
  );
});
test('embedding rerank checks vector order', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      data: [
        { index: 2, embedding: [1, 0] },
        { index: 0, embedding: [1, 0] },
        { index: 1, embedding: [0, 1] },
      ],
    }),
  );
  const pages = await semanticRank(
    [{ text: 'x' }, { text: 'y' }],
    'unrelated',
    { ...p, embedding: 'test' },
    '',
  );
  assert.equal(pages[0].text, 'y');
});
test('agent only chooses known actions and does not send paper content for planning', async (t) => {
  let answer = 'matrix';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert(!options.body.includes('private title'));
    return Response.json({ choices: [{ message: { content: answer } }] });
  });
  const c = { refs: [{ title: 'private title' }] };
  assert.equal(await planTask(p, '', 'compare', c), 'matrix');
  answer = 'delete';
  assert.equal(await planTask(p, '', 'compare', c), 'search');
});
test('canvas sections map to connected Obsidian nodes', () => {
  const out = JSON.parse(asCanvas('Paper', '## A\nOne\n## B\nTwo'));
  assert.equal(out.nodes.length, 3);
  assert.equal(out.edges.length, 2);
});

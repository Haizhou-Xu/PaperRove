import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAgyModels,
  localModelOptions,
  cliArgs,
  cliInput,
  listAgyModels,
  readAgyResult,
} from '../src/cli.js';
import { modelEntries, switchModel } from '../src/core.js';

const list =
  'Fetching available models...\r\nID\tName\r\nexample-neon-high\tGemini Neon (High)\r\nexample-claude-medium\tClaude (Medium)\r\n';
const p = {
  id: 'agy-test',
  name: 'Antigravity',
  model: 'auto',
  provider: 'agy',
  ...parseAgyModels(list),
};
test('agy models: tab-separated catalog, no headings, escape sequences, duplicate or diagnostic text', () => {
  const result = parseAgyModels(
    list +
      'example-claude-medium\tDuplicate\n\x1b[33mvendor/foo-v1\x1b[0m  Foo v1\n--unsafe\tBad option\n',
  );
  assert.deepEqual(result.models, ['example-neon-high', 'example-claude-medium', 'vendor/foo-v1']);
  assert.equal(result.modelLabels['example-claude-medium'], 'Claude (Medium)');
  assert.throws(() => parseAgyModels('Please sign in.\n'), /agy models/);
});
test('model label stays separate from selectable ID; chat can switch back to CLI default', () => {
  const menu = modelEntries([p]);
  assert.equal(menu.length, 3);
  assert.equal(menu[1][1], 'Gemini Neon (High)');
  assert.equal(menu[1][2], 'example-neon-high');
  const next = switchModel({ profiles: [p] }, menu[1][0]);
  const args = cliArgs(next.profiles[0]);
  assert.deepEqual(args.slice(-2), ['--model', 'example-neon-high']);
  const restored = switchModel(next, menu[0][0]);
  assert(!cliArgs(restored.profiles[0]).includes('--model'));
  assert.deepEqual(restored.profiles[0].models, p.models);
  assert.equal(
    modelEntries([p, { id: 'chat', name: 'Other', model: 'chat-a' }])[1][1],
    'Antigravity · Gemini Neon (High)',
  );
});
test('manual IDs and profiles saved before 1.1.1 still support auto', async () => {
  assert.deepEqual(
    localModelOptions({ model: 'my-model' }).map(([id]) => id),
    ['auto', 'my-model'],
  );
  await assert.rejects(listAgyModels({ provider: 'claude' }), /Antigravity/);
});
test('agy receives a single NDJSON user event with the exact prompt, evidence and previous turns', () => {
  const messages = [
    { role: 'system', content: '只依据材料。' },
    { role: 'assistant', content: 'previous answer' },
    {
      role: 'user',
      content: '[1:5#2] This is evidence.\n这篇paper研究的问题是什么？\n' + '学术'.repeat(50000),
    },
  ];
  const input = cliInput(messages, 'agy');
  const args = cliArgs(p);
  assert.deepEqual(input.split('\n').slice(1), ['']);
  const obj = JSON.parse(input);
  assert.equal(obj.event, 'user');
  assert(obj.message.content.includes(JSON.stringify(messages)));
  assert(!args.includes('--print'));
  assert(!args.join(' ').includes('evidence'));
  for (const k of ['--input-format', '--output-format'])
    assert.equal(args[args.indexOf(k) + 1], 'stream-json');
  assert(!cliInput(messages, 'codex').startsWith('{"event"'));
});
const bytes = (s) => {
  const b = new TextEncoder().encode(s);
  let i = 0;
  return {
    async read() {
      return b.slice(i, ++i).buffer;
    },
  };
};
const event = (text, type = 'agent_response') =>
  JSON.stringify({ event: 'step_update', step_update: { step_type: type, text_delta: text } }) + '\r\n';
const result = (response, status = 'SUCCESS') =>
  JSON.stringify({ event: 'result', result: { status, response } });
test('agy reads UTF-8 split across bytes; only answer deltas are shown, not internal step logs', async () => {
  const seen = [];
  const output =
    '{"event":"init"}\n' +
    event('ignore', 'user_input') +
    event('ignore', 'tool_output') +
    event('研究') +
    event('目标') +
    result('最终答案');
  assert.equal(await readAgyResult(bytes(output), (s) => seen.push(s)), '最终答案');
  assert.deepEqual(seen, ['研究', '研究目标']);
});
test('the turn finishes on the result event without waiting for subprocess exit', async () => {
  let reads = 0;
  const pipe = {
    async read() {
      assert.equal(reads++, 0);
      return new TextEncoder().encode(result('ok') + '\n').buffer;
    },
  };
  assert.equal(await readAgyResult(pipe), 'ok');
});
test('agy rejects errors, invalid frames and empty answers rather than recording them as successes', async () => {
  await assert.rejects(readAgyResult(bytes(result('partial text', 'ERROR'))), /未完成/);
  await assert.rejects(readAgyResult(bytes('plain text from an old CLI')), /消息流/);
  await assert.rejects(readAgyResult(bytes(result(''))), /空回答/);
  const failure = JSON.stringify({
    event: 'result',
    result: { status: 'ERROR', error: 'HTTP 429 sensitive-text' },
  });
  await assert.rejects(
    readAgyResult(bytes(failure)),
    (e) => /额度/.test(e.message) && !e.message.includes('sensitive-text'),
  );
});

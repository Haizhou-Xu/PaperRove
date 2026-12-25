import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyModels, agyModelOptions, cliArgs, listAgyModels } from '../src/cli.js';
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
    agyModelOptions({ model: 'my-model' }).map(([id]) => id),
    ['auto', 'my-model'],
  );
  await assert.rejects(listAgyModels({ provider: 'claude' }), /Antigravity/);
});

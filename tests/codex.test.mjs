import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexCatalog, queryCodexModels, loginState, codexError, effortsFor } from '../src/codex.js';
import { cliArgs } from '../src/cli.js';
import { modelEntries, switchModel } from '../src/core.js';

const sample = {
  id: 'row1',
  model: 'sample-text',
  displayName: 'Text',
  isDefault: true,
  supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'medium' }],
};
test('Codex metadata-only RPC supports fragmented UTF-8 text, notifications, multiple pages and deduplication', async () => {
  const sent = [];
  async function* chunks() {
    for (const packet of [
      { id: 1, result: {} },
      { method: 'warning', params: {} },
      { id: 2, result: { data: [sample, { model: 'secret', hidden: true }], nextCursor: 'abc' } },
      { id: 3, result: { data: [{ model: 'sample-2' }, sample, { model: 'gpt-image-sample' }] } },
    ]) {
      const json = JSON.stringify(packet) + '\n';
      yield json.slice(0, 7);
      yield json.slice(7);
    }
  }
  const out = await queryCodexModels(chunks(), (s) => sent.push(JSON.parse(s)));
  assert.deepEqual(
    sent.map((x) => x.method),
    ['initialize', 'initialized', 'model/list', 'model/list'],
  );
  assert.equal(sent.at(-1).params.cursor, 'abc');
  assert.deepEqual(out.models, ['sample-text', 'sample-2']);
  assert.equal(out.defaultModel, 'sample-text');
  assert.equal(out.modelLabels['sample-text'], 'Text');
});
test('Codex picker switches default/model/effort safely', () => {
  const p = {
    ...codexCatalog([sample, { model: 'other' }]),
    provider: 'codex',
    id: 'cx',
    model: 'auto',
    effort: 'high',
  };
  const choices = modelEntries([p]);
  assert.equal(choices.length, 3);
  assert(choices[0][1].includes('Text'));
  assert.deepEqual(effortsFor(p), ['high', 'medium']);
  assert(cliArgs(p).includes('model_reasoning_effort="high"'));
  const next = switchModel({ profiles: [p] }, choices[2][0]);
  assert.equal(next.profiles[0].model, 'other');
  assert.equal(next.profiles[0].effort, 'auto');
  assert(!cliArgs({ ...p, effort: 'unsafe' }).some((x) => x.startsWith('model_reasoning_effort')));
});
test('no raw error output, authentication and model errors have distinct actions', () => {
  assert.equal(loginState(1, 'Not logged in'), 'signed-out');
  assert.equal(loginState(0, 'Logged in'), 'signed-in');
  assert.match(codexError('401 invalid secret'), /codex login/);
  assert.match(codexError('model is not supported'), /模型/);
  assert.throws(() => codexCatalog([{ model: '--not-an-option' }]), /没有找到/);
  assert.throws(
    () => loginState(1, 'sensitive-value'),
    (e) => !e.message.includes('sensitive-value'),
  );
});

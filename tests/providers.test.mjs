import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cliArgs, cliInput } from '../src/cli.js';
import { apiSpec, responseText } from '../src/providers.js';
import { endpoint, request, defaults, withNewCommands } from '../src/core.js';
const msgs = [
  { role: 'system', content: 'role' },
  { role: 'user', content: 'paper' },
];
const local = { url: 'http://127.0.0.1:15721', model: 'test', provider: 'cc', stream: true };
for (const [route, path] of Object.entries({
  responses: '/v1/responses',
  messages: '/v1/messages',
  chat: '/v1/chat/completions',
  gemini: '/v1beta/models/test:streamGenerateContent?alt=sse',
  agy: '/agy/v1beta/models/test:streamGenerateContent?alt=sse',
})) {
  test('CC Switch route: ' + route, () => {
    const { url, headers, body } = apiSpec(
      { ...local, route },
      'stub',
      msgs,
      'chat/completions',
      endpoint,
    );
    assert.equal(url, local.url + path);
    assert(JSON.stringify(body).includes('paper'));
    assert(!JSON.stringify(body).includes('stub'));
    assert(Object.values(headers).some((x) => x.includes('stub')));
  });
}
test('local gateway rejects remote hosts', async () => {
  await assert.rejects(request({ ...local, url: 'https://example.invalid/v1' }, 'stub', msgs), /回环/);
});
test('provider adapters handle streamed and final content', () => {
  assert.equal(responseText('messages', { delta: { text: 'A' } }, true), 'A');
  assert.equal(responseText('responses', { type: 'response.output_text.delta', delta: 'B' }, true), 'B');
  assert.equal(
    responseText('gemini', {
      candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: 'C' }] } }],
    }),
    'C',
  );
  assert.equal(
    responseText('responses', { output: [{ content: [{ type: 'output_text', text: 'final' }] }] }),
    'final',
  );
  assert.equal(responseText('messages', { content: [{ type: 'text', text: 'ok' }] }), 'ok');
});
test('CLI text goes to stdin; model cannot inject a switch', () => {
  for (const provider of ['codex', 'claude', 'agy']) {
    const args = cliArgs({ provider, model: 'auto' });
    assert(!args.includes('paper'));
    assert(!args.includes('auto'));
    assert(!args.some((x) => x.includes('dangerous')));
    assert.throws(() => cliArgs({ provider, model: '--dangerously-skip-permissions' }));
  }
  assert(cliInput(msgs).includes('paper'));
  assert.throws(() => cliInput([{ role: 'user', content: [] }]), /图片/);
});
test('new reading presets preserve existing custom commands', () => {
  const preset = { id: 'analyze', name: 'custom' };
  const upgraded = withNewCommands([preset]);
  assert.equal(upgraded.length, defaults().commands.length);
  assert.deepEqual(upgraded[0], preset);
  assert(upgraded.some((x) => x.id === 'reviewer'));
});

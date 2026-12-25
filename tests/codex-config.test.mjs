import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cliArgs, localModelOptions, listLocalModels } from '../src/cli.js';
import { codexError } from '../src/codex.js';
import { codexRoute, configuredCatalog, withCodexInfo } from '../src/codex-config.js';

const custom = `model_provider = 'custom' # common CLI switcher layout
model = "demo-default"
model_catalog_json = '/private/catalog.json'
notify = ["notify-fixture"]
[model_providers."custom"]
name = "Example"
base_url = 'https://api.example.org/sub/v1'
wire_api = 'responses'
experimental_bearer_token = 'private-fixture'
requires_openai_auth = false
[mcp_servers.demo-test]
command = 'helper'
`;
const p = { provider: 'codex', model: 'auto', effort: 'auto' };
test('native custom routing uses config.toml without forwarding secrets or enabling local automation', () => {
  const route = codexRoute(custom);
  assert.equal(route.custom, true);
  assert.equal(route.host, 'api.example.org');
  assert.equal(route.model, 'demo-default');
  const args = cliArgs(p, route);
  for (const disabled of [
    'hooks',
    'plugins',
    'apps',
    'memories',
    'shell_tool',
    'multi_agent',
    'view_image',
  ])
    assert(args.some((arg, i) => arg === disabled && args[i - 1] === '--disable'));
  for (const flag of ['read-only', '--ephemeral', 'notify=[]', 'mcp_servers.demo-test.enabled=false'])
    assert(args.includes(flag));
  for (const flag of ['--ignore-user-config', '--model', 'login']) assert(!args.includes(flag));
  assert.doesNotMatch(JSON.stringify({ route, args }), /private-fixture|notify-fixture|helper/);
  assert.doesNotMatch(JSON.stringify(args), /api\.example/);
  assert.equal(codexRoute('').custom, false);
});
test('a local catalog is searchable without invoking an executable and only model metadata persists', async () => {
  const route = codexRoute(custom);
  const catalog = configuredCatalog(route, {
    models: [
      { slug: 'hidden', visibility: 'hide' },
      { slug: 'gpt-image-demo' },
      { slug: 'audio', input_modalities: ['audio'] },
      {
        slug: 'demo-default',
        display_name: 'Demo',
        supported_reasoning_levels: [{ effort: 'high' }, { effort: 'junk' }],
        base_instructions: 'private-fixture',
      },
      { slug: 'second' },
    ],
  });
  const info = { route, catalog, fromFile: true };
  const result = await listLocalModels(p, undefined, info);
  assert.deepEqual(result.models, ['demo-default', 'second']);
  const profile = withCodexInfo(p, info);
  assert.deepEqual(profile.modelEfforts['demo-default'], ['high']);
  assert.equal(localModelOptions(profile)[0][1], '自动 · Demo');
  assert.doesNotMatch(JSON.stringify(profile), /private|example\.org|helper/);
});
test('switching local provider refreshes the default, drops the stale catalog and keeps a manual override', () => {
  const next = codexRoute(
    custom
      .replace('demo-default', 'new-default')
      .replace('https://api.example.org/sub/v1', 'http://127.0.0.1:15721'),
  );
  assert.equal(next.host, '127.0.0.1:15721');
  const old = {
    ...p,
    model: 'pinned',
    models: ['old'],
    defaultModel: 'old',
    effort: 'high',
    modelEfforts: { old: ['high'] },
  };
  const profile = withCodexInfo(old, {
    route: next,
    catalog: configuredCatalog(next, null),
    fromFile: false,
  });
  assert.deepEqual(
    localModelOptions(profile).map(([id]) => id),
    ['auto', 'new-default', 'pinned'],
  );
  assert.equal(profile.model, 'pinned');
  assert.equal(cliArgs(profile, next).at(-2), 'pinned');
  assert(!cliArgs({ ...old, model: 'auto' }, next).some((x) => x.includes('model_reasoning_effort')));
  assert.equal(
    withCodexInfo({ ...profile, localCatalog: true }, { route: codexRoute('') }).defaultModel,
    '',
  );
});
test('credential sources are separate from official login and do not leak through failures', () => {
  const env = custom.replace(
    "experimental_bearer_token = 'private-fixture'",
    "env_key = 'DEMO_API_KEY'",
  );
  assert.equal(codexRoute(env).missingEnv, true);
  assert.equal(codexRoute(env, (key) => key === 'DEMO_API_KEY').missingEnv, false);
  assert.equal(codexRoute('', (key) => key === 'CODEX_API_KEY').envKey, 'CODEX_API_KEY');
  assert.throws(() => codexRoute(env.replace('DEMO_API_KEY', 'NODE_OPTIONS')), /env_key/);
  const message = codexError('401 Unauthorized private-fixture', true);
  assert.match(message, /API 认证/);
  assert.doesNotMatch(message, /codex login|private-fixture/);
});
test('malformed config and unsafe destinations fail closed with redacted errors', () => {
  for (const bad of [
    'private-fixture = [',
    ...[
      'http://example.org',
      'https://user:private-fixture@example.org',
      'https://example.org?key=private-fixture',
    ].map((url) => custom.replace('https://api.example.org/sub/v1', url)),
  ])
    assert.throws(
      () => codexRoute(bad),
      (e) => !e.message.includes('private-fixture') && /Codex/.test(e.message),
    );
  assert.throws(() => codexRoute(custom.replace('demo-test', '"bad.name"')), /MCP/);
});

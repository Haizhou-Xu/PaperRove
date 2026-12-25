import { parse } from 'smol-toml';
import { codexCatalog } from './codex.js';

// Only routing metadata crosses this boundary. In particular, never return the provider
// object or parser diagnostics: both may contain credentials from config.toml.
export function codexRoute(text, hasEnv = () => false) {
  let c;
  try {
    c = parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Codex 配置格式有误，请检查 config.toml。');
  }
  const provider = c.model_provider ?? 'openai';
  if (typeof provider !== 'string' || !/^[\w.-]{1,96}$/.test(provider))
    throw Error('无法识别 Codex 服务商，请检查 model_provider。');
  const entry = Object.hasOwn(c.model_providers || {}, provider) ? c.model_providers[provider] : null;
  const base = entry?.base_url ?? (provider === 'openai' ? c.openai_base_url : undefined);
  let host = '',
    origin = '',
    path = '';
  if (base !== undefined) {
    try {
      const url = new URL(base);
      if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !(
          url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
        )
      )
        throw Error();
      host = url.host;
      origin = url.origin;
      path = url.pathname;
    } catch {
      throw Error('Codex 服务地址无效。请使用 HTTPS 或本机 HTTP，不要在地址中嵌入凭据。');
    }
  }
  const custom = provider !== 'openai' || !!host;
  const key = entry?.env_key || (!custom && hasEnv('CODEX_API_KEY') ? 'CODEX_API_KEY' : '');
  // Do not let configuration inject process controls such as NODE_OPTIONS into a child.
  if (key && (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]{0,95}_(?:API_?KEY|KEY|TOKEN)$/i.test(key)))
    throw Error('Codex 的 env_key 不是支持的密钥变量名，请改用独立 API 配置。');
  const servers = Object.keys(c.mcp_servers || {});
  if (servers.some((id) => !/^[\w-]+$/.test(id)))
    throw Error('无法安全禁用本机 MCP 服务，请改用独立 API 配置。');
  const model = typeof c.model === 'string' && /^[\w][\w.:/+@-]{0,159}$/.test(c.model) ? c.model : '';
  return {
    provider,
    custom,
    host,
    origin,
    path,
    model,
    window: Number.isSafeInteger(c.model_context_window) ? c.model_context_window : 0,
    servers,
    envKey: key,
    missingEnv: !!key && !hasEnv(key),
    catalogPath: typeof c.model_catalog_json === 'string' ? c.model_catalog_json : '',
  };
}

export function configuredCatalog(route, data) {
  const rows = Array.isArray(data?.models) ? data.models : [];
  const candidates = rows
    .filter((m) => m && (!m.visibility || m.visibility === 'list'))
    .map((m) => ({
      model: m.slug,
      contextWindow: m.context_window,
      displayName: m.display_name,
      inputModalities: m.input_modalities,
      supportedReasoningEfforts: Array.isArray(m.supported_reasoning_levels)
        ? m.supported_reasoning_levels.map((r) => ({ reasoningEffort: r?.effort }))
        : [],
    }));
  if (route.model) candidates.push({ model: route.model });
  if (!candidates.length) return null;
  try {
    const catalog = codexCatalog(candidates);
    catalog.defaultModel = catalog.models.includes(route.model) ? route.model : '';
    return catalog;
  } catch {
    return null;
  }
}

// Bind queried catalogs to a route without storing its URL in preferences.
const scopes = new Map();
export function routeTarget(route, executable) {
  return JSON.stringify([executable, route.provider, route.origin, route.path, route.envKey]);
}
function catalogScope(route, profile) {
  const key = routeTarget(route, profile.executable || '');
  if (!scopes.has(key)) scopes.set(key, crypto.randomUUID());
  return scopes.get(key);
}
export function rpcCatalog(profile, route, catalog) {
  return { ...catalog, localCatalog: false, catalogScope: catalogScope(route, profile) };
}

export function withCodexInfo(p, info) {
  if (p.provider !== 'codex' || !info) return p;
  const { route, catalog, fromFile } = info;
  if (fromFile) return { ...p, ...catalog, localCatalog: true, catalogScope: '' };
  const id = catalog?.defaultModel;
  const scope = catalogScope(route, p);
  if (
    p.localCatalog ||
    p.catalogScope !== scope ||
    (route.custom && (p.defaultModel || '') !== (id || ''))
  )
    return {
      ...p,
      localCatalog: false,
      catalogScope: scope,
      models: id ? [id] : [],
      defaultModel: id || '',
      modelLabels: {},
      modelEfforts: {},
      modelWindows: {},
    };
  if (!id) return route.custom ? { ...p, defaultModel: '' } : p;
  return { ...p, defaultModel: id, models: [...new Set([id, ...(p.models || [])])] };
}

export function codexGuards(route) {
  // Keep native provider selection and auth, not the user's local automation.
  return [
    '--disable',
    'hooks',
    '--disable',
    'apps',
    '--disable',
    'plugins',
    '-c',
    'notify=[]',
    ...route.servers.flatMap((id) => ['-c', `mcp_servers.${id}.enabled=false`]),
  ];
}

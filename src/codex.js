import manifest from '../static/manifest.json' with { type: 'json' };
import { clientInfo } from './brand.js';
export const version = manifest.version;
// Codex exposes its current catalog through the local app-server stdio protocol.
// Discovery never starts a thread, sends a task, or accesses authentication files.
const validID = /^[a-zA-Z0-9][a-zA-Z0-9._:\/+@-]{0,159}$/;
export const effortNames = {
  auto: '跟随模型',
  none: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
  ultra: '超高',
};

export function codexCatalog(rows) {
  const byId = new Map();
  for (const item of rows) {
    const id = item?.model || item?.id;
    if (
      !id ||
      typeof id !== 'string' ||
      !validID.test(id) ||
      item.hidden ||
      id === 'auto' ||
      /^gpt-image(?:-|$)/i.test(id)
    )
      continue;
    if (Array.isArray(item.inputModalities) && !item.inputModalities.includes('text')) continue;
    if (byId.has(id)) continue;
    const efforts = [
      ...new Set(
        (item.supportedReasoningEfforts || [])
          .map((e) => e?.reasoningEffort)
          .filter((e) => Object.hasOwn(effortNames, e) && e !== 'auto'),
      ),
    ];
    byId.set(id, {
      label:
        typeof item.displayName === 'string' && item.displayName.trim()
          ? item.displayName.trim().slice(0, 160)
          : id,
      efforts,
      default: item.isDefault === true,
      context: Number(item.contextWindow) || 0,
    });
  }
  const models = [...byId.keys()];
  if (!models.length) throw Error('没有找到文本模型。请检查 Codex CLI 版本或手动输入模型 ID。');
  return {
    models,
    modelLabels: Object.fromEntries(models.map((id) => [id, byId.get(id).label])),
    modelEfforts: Object.fromEntries(models.map((id) => [id, byId.get(id).efforts])),
    modelWindows: Object.fromEntries(models.map((id) => [id, byId.get(id).context])),
    defaultModel: models.find((id) => byId.get(id).default) || '',
  };
}

export function effortsFor(p) {
  if (p.provider === 'agy') return ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
  if (p.provider === 'claude') return ['low', 'medium', 'high', 'xhigh', 'max'];
  const id = p.model === 'auto' ? p.defaultModel : p.model;
  const list = p.provider === 'codex' ? p.modelEfforts?.[id] : null;
  return Array.isArray(list) ? list.filter((e) => Object.hasOwn(effortNames, e) && e !== 'auto') : [];
}

export function codexError(text, custom = false) {
  if (
    /missing environment variable|environment variable .*not (?:set|found)|missing api key/i.test(text)
  )
    return 'Codex 未取得 API 密钥，请检查服务商配置和 Zotero 可用的环境变量。';
  if (
    /error loading config|failed to load config|invalid configuration|error parsing config/i.test(text)
  )
    return 'Codex 配置未能加载，请检查 config.toml 和当前服务商。';
  if (
    /not logged in|unauthenticated|unauthorized|login required|requires authentication|please (?:sign|log) in|401\b|invalid[_ ]api[_ ]key|authentication (?:failed|required)|no auth|refresh token/i.test(
      text,
    )
  )
    return custom
      ? '当前 API 认证失败，请检查 Codex 服务商的密钥或本机代理。'
      : 'Codex 认证失败，请检查 API 密钥；使用官方账号时可运行 codex login。';
  if (/quota|rate.limit|usage limit|429\b|credits/i.test(text))
    return 'Codex 额度不足或请求受限，请检查当前账号的用量。';
  if (
    /model.*(?:unsupported|not supported|unavailable|not found|does not exist|not available)|model_not_found|403\b/i.test(
      text,
    )
  )
    return '当前服务无法使用此模型，请刷新列表或选择“自动”。';
  if (/unknown (?:flag|option|feature)|unexpected argument|unrecognized subcommand/i.test(text))
    return '当前 Codex CLI 不支持所需参数，请更新 CLI。';
  if (/context length|context window|too many tokens/i.test(text))
    return '输入超出模型上下文，请降低材料字符上限。';
  if (/network|timed? ?out|connection|error sending request|disconnected|dns|certificate/i.test(text))
    return 'Codex 无法连接模型服务，请检查网络或代理。';
  return '';
}

export function loginState(code, output) {
  if (code === 0) return 'signed-in';
  if (/not logged in|login required|unauthenticated|please (?:sign|log) in/i.test(output))
    return 'signed-out';
  throw Error(codexError(output) || '无法确认登录状态，请在终端运行 codex login status。');
}

export async function queryCodexModels(chunks, write, custom = false) {
  const send = (obj) => write(JSON.stringify(obj) + '\n');
  let value = '',
    expected = 1;
  const rows = [],
    cursors = new Set();
  await send({
    method: 'initialize',
    id: expected,
    params: { clientInfo },
  });
  for await (const part of chunks) {
    const lines = (value + part).split('\n');
    value = lines.pop();
    if (value.length > 4000000) throw Error('Codex 返回的模型信息过大。');
    for (const line of lines) {
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        throw Error('Codex 返回格式不正确，请确认程序路径。');
      }
      if (message?.method || message?.id !== expected) continue;
      if (message.error)
        throw Error(
          codexError(message.error?.message, custom) || 'Codex 未能返回模型列表，请检查配置和版本。',
        );
      const params = { limit: 100, includeHidden: false };
      if (expected === 1) await send({ method: 'initialized', params: {} });
      else {
        if (!Array.isArray(message.result?.data)) throw Error('没有收到有效的 Codex 模型列表。');
        rows.push(...message.result.data);
        const next = message.result.nextCursor;
        if (!next) return codexCatalog(rows);
        if (typeof next !== 'string' || cursors.has(next) || cursors.size >= 10)
          throw Error('模型列表分页异常，请重试。');
        cursors.add(next);
        params.cursor = next;
      }
      await send({ method: 'model/list', id: ++expected, params });
    }
  }
  throw Error('Codex 模型查询提前结束，请检查 CLI 版本。');
}

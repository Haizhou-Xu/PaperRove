import { estimate } from './usage.js';
export const duties = {
  translate: '翻译',
  read: '精读与复现',
  reason: '推理与审查',
  vision: '图表分析',
  chat: '日常问答',
};
export function duty(id, mode) {
  if (mode === 'image') return 'vision';
  if (['pageTrans', 'translate'].includes(id)) return 'translate';
  if (['reviewer', 'validation', 'ideas', 'novelty', 'survival', 'compare', 'matrix'].includes(id))
    return 'reason';
  if (['full', 'first', 'range', 'page'].includes(mode)) return 'read';
  return 'chat';
}
export const modelKey = (p) => JSON.stringify([p.id, p.model?.trim()]);
export const modelLabel = (p) =>
  `${p.name} · ${p.model === 'auto' ? p.detectedModel || p.defaultModel || '自动' : p.model}`;
export function modelRate(p) {
  return p.rates?.find((x) => x.model === p.model);
}
export function charge(rate, usage) {
  if (
    !rate ||
    [rate.input, rate.output].some(
      (x) => x == null || x === '' || !Number.isFinite(Number(x)) || Number(x) < 0,
    )
  )
    return null;
  return (Number(rate.input) * usage.input + Number(rate.output) * usage.output) / 1e6;
}
export const money = (value) => (value == null ? '未设价格' : '$' + value.toFixed(value < 0.01 ? 6 : 4));
export function preview(p, messages, source, output = 1000) {
  const input = estimate(messages) + 3,
    window = p.contextWindow || p.modelWindows?.[p.model === 'auto' ? p.defaultModel : p.model];
  const cost = charge(modelRate(p), { input, output });
  const split = source.startsWith('分段材料');
  const prior = split ? [] : messages.slice(1, -1);
  const target = p.url ? new URL(p.url).host : p.provider;
  return `${modelLabel(p)} · ${target || 'API'}\n${source} · ${prior.length} 条历史${prior.some((m) => m.content.includes('〔已压缩历史〕')) ? '（已压缩）' : ''}\n输入约 ${input} Token${!split && window > 0 ? ' / ' + window : ''}${!split && window && input + output > window ? ' · 可能超出窗口' : ''} · ${split ? '每段预估' : '预估'}输出 ${output}${messages.some((m) => Array.isArray(m.content)) ? ' · 图片另计' : ''}\n费用估算 ${money(split ? charge(modelRate(p), { input, output: output * (messages.length - 1) }) : cost)}`;
}
export function diagnose(message) {
  if (/401|403|登录|认证|鉴权/.test(message)) return '检查该配置的登录或密钥权限';
  if (/429|额度|限流/.test(message)) return '核对配额和速率限制';
  if (/404|模型不存在|不支持/.test(message)) return '核对接口类型和模型 ID';
  if (/超时|连接|网络/.test(message)) return '检查网络、代理或本地程序状态';
  if (/413|上下文|输出上限/.test(message)) return '缩小材料范围或减少历史轮数';
  return '检查配置后重试';
}
export async function compareReplies(profiles, send) {
  const settled = await Promise.allSettled(
    profiles.map((p, i) => Promise.resolve().then(() => send(p, i))),
  );
  if (settled.every((r) => r.status === 'rejected'))
    throw Error(settled.map((r) => r.reason?.message || '请求失败').join('；'));
  return settled
    .map(
      (r, i) =>
        `## ${i ? 'B' : 'A'} · ${modelLabel(profiles[i]).replace(/[\n\r#]/g, ' ')}\n\n${r.status === 'fulfilled' ? r.value : '本次请求失败：' + diagnose(String(r.reason?.message))}`,
    )
    .join('\n\n');
}

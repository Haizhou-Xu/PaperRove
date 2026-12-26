import { codexError, effortsFor } from './codex.js';
import { clientInfo } from './brand.js';

async function* packets(chunks) {
  let tail = '';
  for await (const part of chunks) {
    const rows = (tail + part).split('\n');
    tail = rows.pop();
    if (tail.length > 8000000) throw Error('客户端消息过长。');
    for (const row of rows) if (row.trim()) yield decode(row);
  }
  if (tail.trim()) yield decode(tail);
}
function decode(row) {
  try {
    return JSON.parse(row);
  } catch {
    throw Error('客户端流式协议不兼容，可在模型设置中关闭实时输出。');
  }
}
function interrupted(error, text) {
  if (text.trim()) error.partial = text;
  return error;
}

export async function claudeStream(chunks, update = () => {}, observe = () => {}) {
  let text = '';
  try {
    for await (const p of packets(chunks)) {
      if (p.parent_tool_use_id) continue;
      if (
        p.type === 'stream_event' &&
        p.event?.type === 'content_block_delta' &&
        p.event.delta?.type === 'text_delta'
      ) {
        text += p.event.delta.text || '';
        if (text.length > 4000000) throw Error('回答过长。');
        update(text);
      }
      if (p.type !== 'result') continue;
      observe(p);
      if (
        p.is_error ||
        p.subtype !== 'success' ||
        (p.stop_reason && !['end_turn', 'stop_sequence'].includes(p.stop_reason))
      )
        throw Error('Claude 未正常完成回答，请检查模型、登录状态与输出长度。');
      if (typeof p.result !== 'string' || !p.result.trim()) throw Error('Claude 没有返回最终正文。');
      return p.result.trim();
    }
    throw Error('Claude 流提前结束。请检查 CLI 版本或关闭实时输出。');
  } catch (err) {
    throw interrupted(err, text);
  }
}

// Dedicated stdio process per turn. No approvals, persistent thread, or tool callbacks.
export async function codexStream(chunks, write, { input, dir, profile, route, update = () => {} }) {
  const send = async (method, params, id) => write(JSON.stringify({ method, params, id }) + '\n');
  let threadId,
    turnId,
    itemId,
    text = '',
    final = '',
    expected = 1;
  const custom = route.custom || !!route.envKey;
  try {
    await send('initialize', { clientInfo }, 1);
    for await (const p of packets(chunks)) {
      if (p.method && p.id != null) throw Error('Codex 请求额外操作，已停止本次只读问答。');
      if (!p.method) {
        if (p.id !== expected) continue;
        if (p.error)
          throw Error(
            codexError(p.error.message, custom) || 'Codex 未接受流式请求，请核对模型或关闭实时输出。',
          );
        if (expected === 1) {
          await send('initialized', {});
          const model = profile.model?.trim();
          await send(
            'thread/start',
            {
              cwd: dir,
              ephemeral: true,
              sandbox: 'read-only',
              approvalPolicy: 'never',
              ...(model && model !== 'auto' ? { model } : {}),
            },
            ++expected,
          );
        } else if (expected === 2) {
          const r = p.result;
          if (
            !r?.thread?.id ||
            !r.thread.ephemeral ||
            r.sandbox?.type !== 'readOnly' ||
            r.approvalPolicy !== 'never' ||
            r.modelProvider !== route.provider
          )
            throw Error('Codex 服务商或只读会话未通过核对，未发送正文。');
          threadId = r.thread.id;
          profile.verifySource?.();
          const effort =
            effortsFor(profile).includes(profile.effort) &&
            (profile.model !== 'auto' || !route.model || route.model === profile.defaultModel)
              ? profile.effort
              : undefined;
          await send(
            'turn/start',
            { threadId, effort, input: [{ type: 'text', text: input, text_elements: [] }] },
            ++expected,
          );
        } else if (expected === 3) {
          turnId = p.result?.turn?.id;
          expected++;
        }
        continue;
      }
      const v = p.params;
      if (!threadId || v?.threadId !== threadId) continue;
      if (p.method === 'turn/started' && !turnId) turnId = v.turn?.id;
      if (!turnId || (v.turnId || v.turn?.id) !== turnId) continue;
      if (p.method === 'thread/tokenUsage/updated') profile.observeUsage?.(v);
      if (p.method === 'item/agentMessage/delta' && typeof v.delta === 'string') {
        if (v.itemId !== itemId) {
          text = '';
          itemId = v.itemId;
        }
        text += v.delta;
        if (text.length > 4000000) throw Error('回答过长。');
        update(text);
      }
      if (
        p.method === 'item/completed' &&
        v.item?.type === 'agentMessage' &&
        v.item.phase !== 'commentary'
      )
        final = v.item.text || '';
      if (p.method === 'turn/completed') {
        if (v.turn?.status !== 'completed' || !final.trim())
          throw Error(codexError(v.turn?.error?.message, custom) || 'Codex 没有完成回答。');
        return final.trim();
      }
    }
    throw Error('Codex 流提前结束，请检查版本或关闭实时输出。');
  } catch (err) {
    throw interrupted(err, text);
  }
}

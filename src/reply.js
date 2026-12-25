import { responseText } from './providers.js';

function completion(protocol, packet) {
  const status = packet.response?.status ?? packet.status;
  const reason =
    packet.choices?.[0]?.finish_reason ??
    packet.candidates?.[0]?.finishReason ??
    packet.delta?.stop_reason ??
    packet.stop_reason ??
    packet.response?.incomplete_details?.reason ??
    packet.incomplete_details?.reason;
  if (/^(length|max_tokens|max_output_tokens|model_context_window_exceeded)$/i.test(reason))
    throw Error('已达到输出上限，请缩短回答或分段提问。');
  if (
    packet.error ||
    ['failed', 'incomplete', 'cancelled'].includes(status) ||
    ['error', 'response.failed', 'response.incomplete'].includes(packet.type)
  )
    throw Error('模型服务中断了输出，请检查模型和可用额度。');
  if (reason && !['stop', 'STOP', 'end_turn', 'stop_sequence'].includes(reason))
    throw Error('模型未正常完成回答，请检查内容或更换模型。');
  if (protocol === 'messages') return packet.type === 'message_stop';
  if (protocol === 'responses') return packet.type === 'response.completed';
  return reason === 'stop' || reason === 'STOP';
}

export async function readReply(response, protocol, update, signal, observe = () => {}) {
  let answer = '',
    reader;
  const stream = response.headers.get('content-type')?.includes('event-stream');
  try {
    if (!stream) {
      const packet = await response.json().catch(() => {
        throw Error('模型未返回有效的 JSON。');
      });
      observe(packet);
      // Extract the partial text before validating the finish reason.
      if (!packet.error && !['response.failed', 'response.incomplete', 'error'].includes(packet.type))
        answer = responseText(protocol, packet);
      completion(protocol, packet);
    } else {
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buf = '',
        finished = false,
        deadline,
        complete = false;
      while (!complete) {
        // Some compatible servers leave a connection open after the terminal choice.
        let grace;
        const read = reader.read();
        const chunk = await (
          finished
            ? Promise.race([
                read,
                new Promise((resolve) => {
                  grace = setTimeout(() => resolve({ done: true }), Math.max(0, deadline - Date.now()));
                }),
              ])
            : read
        )
          .finally(() => clearTimeout(grace))
          .catch(() => {
            if (finished) return { done: true };
            throw Error('接收回答时连接中断。');
          });
        buf += decoder.decode(chunk.value, { stream: !chunk.done });
        if (chunk.done) buf += '\n';
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data) continue;
          if (data === '[DONE]') {
            if (protocol !== 'chat') throw Error('连接已结束，但没有收到完整的结束信号。');
            complete = true;
            break;
          }
          let event;
          try {
            event = JSON.parse(data);
          } catch {
            throw Error('流式回答格式异常，请重试或关闭流式输出。');
          }
          observe(event);
          if (
            !finished &&
            !event.error &&
            !['response.failed', 'response.incomplete', 'error'].includes(event.type)
          )
            answer += responseText(protocol, event, true);
          complete = completion(protocol, event);
          // Chat usage can arrive after finish_reason in a separate event before [DONE].
          if (protocol === 'chat' && complete) {
            deadline ??= Date.now() + 1500;
            finished = true;
            complete = false;
          }
          if (finished && event.usage) complete = true;
          if (event.type === 'response.completed' && event.response)
            answer = responseText('responses', event.response) || answer;
          if (complete) break;
        }
        if (answer) update(answer);
        if (chunk.done || (finished && Date.now() >= deadline)) break;
      }
      if (!complete && !finished) throw Error('连接已结束，但没有收到完整的结束信号。');
    }
    if (typeof answer !== 'string' || !answer.trim())
      throw Error('模型没有返回正文，请核对接口格式或关闭流式输出。');
    return answer.trim();
  } catch (error) {
    if (typeof answer === 'string' && answer.trim() && !signal?.aborted) error.partial = answer.trim();
    throw error;
  } finally {
    if (reader) reader.cancel().catch(() => {});
  }
}

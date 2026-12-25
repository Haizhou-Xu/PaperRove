export const providers = {
  chat: 'Chat Completions',
  responses: 'OpenAI Responses',
  messages: 'Anthropic Messages',
  gemini: 'Google Gemini',
  codex: '本地 · Codex CLI',
  claude: '本地 · Claude Code',
  agy: '本地 · Antigravity CLI',
  cc: 'CC Switch · 本地代理',
};
export const routes = {
  responses: 'Codex · Responses',
  messages: 'Claude · Messages',
  chat: 'Chat Completions',
  gemini: 'Gemini',
  agy: 'Antigravity · Gemini',
};
export const bases = {
  chat: '',
  responses: 'https://api.openai.com/v1',
  messages: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  cc: 'http://127.0.0.1:15721',
};
export const wire = (p) => (p.provider === 'cc' ? p.route || 'responses' : p.provider || 'chat');
export function checkProvider(p) {
  const url = new URL(p.url);
  if (p.provider === 'cc' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw Error('CC Switch 只接受本机回环地址。');
}
export function apiSpec(profile, key, messages, kind, endpoint) {
  checkProvider(profile);
  const type = wire(profile),
    model = profile.model?.trim(),
    stream = !!profile.stream;
  let base = profile.url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|responses|messages|models)$/, '');
  const gem = type === 'gemini' || type === 'agy';
  if (gem && profile.provider === 'cc' && new URL(base).pathname === '/')
    base += type === 'agy' ? '/agy/v1beta' : '/v1beta';
  if (gem && new URL(base).pathname === '/') base += '/v1beta';
  const headers = { Accept: 'application/json, text/event-stream' };
  if (type === 'messages') headers['anthropic-version'] = '2023-06-01';
  if (key) {
    if (gem) headers['x-goog-api-key'] = key;
    else if (type === 'messages') headers['x-api-key'] = key;
    else headers.Authorization = 'Bearer ' + key;
  }
  if (kind === 'models') return { url: endpoint(base, 'models'), headers };
  if (!model) throw Error('请先填写模型名称。');
  if (kind === 'embeddings') {
    if (type !== 'chat' && type !== 'responses') throw Error('此协议不支持向量检索。');
    return { url: endpoint(base, 'embeddings'), headers, body: { model, input: messages } };
  }
  if (type === 'chat')
    return {
      url: endpoint(base),
      headers,
      body: {
        model,
        stream,
        messages,
        ...(stream && profile.streamUsage ? { stream_options: { include_usage: true } } : {}),
      },
    };
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n');
  const turns = messages.filter((m) => m.role !== 'system');
  function convert(content) {
    if (typeof content === 'string') return gem ? [{ text: content }] : content;
    return content.map((c) => {
      if (c.type === 'text')
        return gem ? { text: c.text } : type === 'responses' ? { type: 'input_text', text: c.text } : c;
      const image = c.image_url?.url?.match(/^data:(image\/(?:png|jpeg|webp));base64,([\w+/=]+)$/);
      if (!image) throw Error('只支持内嵌截图。');
      if (gem) return { inlineData: { mimeType: image[1], data: image[2] } };
      if (type === 'messages')
        return { type: 'image', source: { type: 'base64', media_type: image[1], data: image[2] } };
      return { type: 'input_image', image_url: c.image_url.url };
    });
  }
  if (gem) {
    const id = model.replace(/^models\//, '');
    if (!/^[\w][\w.:-]*$/.test(id)) throw Error('Gemini 模型 ID 格式不正确。');
    const url =
      endpoint(base, `models/${id}:${stream ? 'streamGenerateContent' : 'generateContent'}`) +
      (stream ? '?alt=sse' : '');
    return {
      url,
      headers,
      body: {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: turns.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: convert(m.content),
        })),
      },
    };
  }
  const formatted = turns.map((m) => ({ role: m.role, content: convert(m.content) }));
  if (type === 'messages')
    return {
      url: endpoint(base, 'messages'),
      headers,
      body: { model, stream, max_tokens: 4096, ...(system ? { system } : {}), messages: formatted },
    };
  if (type === 'responses')
    return {
      url: endpoint(base, 'responses'),
      headers,
      body: { model, stream, store: false, instructions: system, input: formatted },
    };
  throw Error('请选择有效的接口协议。');
}
export function responseText(type, data, stream = false) {
  if (data.error || ['error', 'response.failed', 'response.incomplete'].includes(data.type))
    throw Error('服务商未完成请求，请检查模型、上下文和使用额度。');
  if (type === 'messages')
    return stream
      ? data.delta?.text || ''
      : (data.content || [])
          .filter((x) => x.type === 'text')
          .map((x) => x.text)
          .join('');
  if (type === 'responses')
    return stream
      ? data.type === 'response.output_text.delta'
        ? data.delta
        : ''
      : data.output_text ||
          (data.output || [])
            .flatMap((x) => x.content || [])
            .filter((x) => x.type === 'output_text')
            .map((x) => x.text)
            .join('');
  if (type === 'gemini' || type === 'agy')
    return (data.candidates?.[0]?.content?.parts || [])
      .filter((x) => !x.thought)
      .map((x) => x.text || '')
      .join('');
  return (stream ? data.choices?.[0]?.delta?.content : data.choices?.[0]?.message?.content) || '';
}

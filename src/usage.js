const count = (value) => (Number.isSafeInteger(value) && value >= 0 && value < 1e10 ? value : null);

export function estimate(text = '') {
  if (Array.isArray(text))
    return text.reduce(
      (n, x) => n + estimate(x?.content ?? x?.text ?? (typeof x === 'string' ? x : '')) + 4,
      0,
    );
  if (typeof text !== 'string') return 0;
  let wide = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) wide++;
  return Math.ceil((text.length - wide) / 3.7 + wide * 1.15);
}

export function meter(messages) {
  const state = {
    input: estimate(messages) + 3,
    output: 0,
    inputEstimated: true,
    outputEstimated: true,
  };
  function read(event) {
    if (!event || typeof event !== 'object') return;
    const codex = event.tokenUsage;
    const api =
      event.usageMetadata ||
      event.response?.usage ||
      event.message?.usage ||
      event.usage ||
      codex?.total;
    if (!api) return;
    const input = count(
      api.input_tokens ?? api.prompt_tokens ?? api.promptTokenCount ?? api.inputTokens,
    );
    const output = count(
      api.output_tokens ?? api.completion_tokens ?? api.candidatesTokenCount ?? api.outputTokens,
    );
    const reasoning = count(
      api.output_tokens_details?.reasoning_tokens ??
        api.completion_tokens_details?.reasoning_tokens ??
        api.reasoningOutputTokens ??
        api.thoughtsTokenCount,
    );
    if (input != null) {
      state.input =
        input +
        (count(api.cache_read_input_tokens) || 0) +
        (count(api.cache_creation_input_tokens) || 0);
      state.inputEstimated = false;
    }
    if (output != null) {
      state.output = output + (count(api.thoughtsTokenCount) || 0);
      state.outputEstimated = false;
    }
    if (reasoning != null) state.reasoning = reasoning;
    if (count(codex?.modelContextWindow)) state.limit = codex.modelContextWindow;
    if (count(codex?.last?.totalTokens)) state.used = codex.last.totalTokens;
  }
  return {
    read,
    summary(text = '') {
      const result = { ...state };
      if (result.outputEstimated) result.output = estimate(text);
      result.estimated = result.inputEstimated || result.outputEstimated;
      return result;
    },
  };
}

export function dateKey(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}
export function daysBack(n, today = new Date()) {
  const d = new Date(today);
  d.setHours(12, 0, 0, 0);
  return Array.from({ length: n }, (_, i) =>
    dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n + 1 + i, 12)),
  );
}
export function addMetric(days, entry, day = dateKey()) {
  const row = (days[day] ||= { papers: [], models: [], questions: 0 });
  // 1.0.1 counted a single question only after an answer had completed.
  row.replies ??= row.questions;
  if (entry.seconds) {
    const { library, key } = entry;
    let p = row.papers.find((x) => x.key === key && x.library === library);
    if (!p) {
      p = { library, key, seconds: 0 };
      row.papers.push(p);
    }
    p.seconds += entry.seconds;
  }
  if (entry.question) row.questions++;
  if (entry.reply) row.replies++;
  if (entry.paper) {
    const { library, key } = entry.paper;
    row.activity ||= [];
    let item = row.activity.find((x) => x.library === library && x.key === key);
    if (!item) {
      item = { library, key, questions: 0, tokens: 0 };
      row.activity.push(item);
    }
    if (entry.question) item.questions++;
    if (entry.usage) item.tokens += entry.usage.input + entry.usage.output;
  }
  if (entry.usage || entry.failure) {
    const name = String(entry.model || '未知模型').slice(0, 160);
    let m = row.models.find((x) => x.name === name);
    if (!m) {
      m = { name, calls: 0, input: 0, output: 0, estimated: 0, reasoning: 0 };
      row.models.push(m);
    }
    if (entry.failure) {
      m.failed = (m.failed || 0) + 1;
      return;
    }
    if (Number.isFinite(entry.elapsed)) {
      m.elapsed = (m.elapsed || 0) + entry.elapsed;
      m.timed = (m.timed || 0) + 1;
    }
    if (Number.isFinite(entry.cost)) {
      m.cost = (m.cost || 0) + entry.cost;
      m.priced = (m.priced || 0) + 1;
    }
    m.calls++;
    m.input += entry.usage.input;
    m.output += entry.usage.output;
    m.reasoning += entry.usage.reasoning || 0;
    if (entry.usage.estimated) m.estimated = (m.estimated || 0) + 1;
  }
}
export function report(days, today = new Date(), span = 182) {
  const keys = daysBack(span, today),
    models = new Map(),
    papers = new Map();
  const weekday = (today.getDay() + 6) % 7;
  const series = keys.map((key) => {
    const day = days[key];
    let seconds = 0,
      input = 0,
      output = 0;
    for (const p of day?.papers || []) {
      const k = p.library + ':' + p.key;
      const item = papers.get(k) || { ...p, seconds: 0 };
      item.seconds += p.seconds;
      item.last = key;
      seconds += p.seconds;
      papers.set(k, item);
    }
    for (const m of day?.models || []) {
      const item = models.get(m.name) || {
        name: m.name,
        calls: 0,
        estimated: 0,
        input: 0,
        output: 0,
        reasoning: 0,
      };
      for (const field of [
        'calls',
        'estimated',
        'input',
        'output',
        'reasoning',
        'timed',
        'failed',
        'elapsed',
        'priced',
        'cost',
      ])
        item[field] = (item[field] || 0) + (m[field] || 0);
      models.set(m.name, item);
      input += m.input;
      output += m.output;
    }
    const questions = day?.questions || 0,
      replies = day?.replies ?? questions;
    return {
      key,
      seconds,
      questions,
      replies,
      messages: questions + replies,
      input,
      output,
      total: input + output,
    };
  });
  const totals = {};
  for (const field of ['seconds', 'questions', 'replies', 'messages', 'input', 'output', 'total'])
    totals[field] = series.reduce((n, d) => n + d[field], 0);
  const thisWeek = series.slice(-weekday - 1),
    lastWeek = series.slice(-weekday - 8, -weekday - 1);
  const sunday = new Date(today);
  sunday.setDate(today.getDate() + 6 - weekday);
  const week = daysBack(7, sunday).map((key, i) => thisWeek[i] || { key, seconds: 0, future: true });
  const sum = (rows, key) => rows.reduce((n, d) => n + d[key], 0);
  let streak = 0;
  for (let i = series.length - (series.at(-1).seconds ? 1 : 2); i >= 0 && series[i].seconds; i--)
    streak++;
  return {
    series,
    totals,
    week,
    weekday,
    lastSeconds: sum(lastWeek, 'seconds'),
    weekMessages: sum(thisWeek, 'messages'),
    lastMessages: sum(lastWeek, 'messages'),
    weekTokens: sum(thisWeek, 'total'),
    lastTokens: sum(lastWeek, 'total'),
    streak,
    weekSeconds: thisWeek.reduce((n, d) => n + d.seconds, 0),
    weekQuestions: thisWeek.reduce((n, d) => n + d.questions, 0),
    papers: [...papers.values()].sort((a, b) => b.seconds - a.seconds),
    models: [...models.values()].sort((a, b) => b.input + b.output - a.input - a.output),
  };
}

export function calendar(series) {
  const offset = (new Date(series[0].key + 'T12:00:00').getDay() + 6) % 7;
  const cells = [...Array(offset).fill(null), ...series];
  const cols = Math.ceil(cells.length / 7),
    months = [];
  for (let i = 0; i < cells.length; i++)
    if (cells[i]?.key.endsWith('-01')) {
      const col = Math.floor(i / 7);
      if (col <= cols - 3) months.push({ col, label: Number(cells[i].key.slice(5, 7)) + '月' });
    }
  return { cols, cells, months };
}

export function paperStats(rows, read) {
  const ids = new Map(rows.map((r) => [`${r.libraryID}:${r.key}`, r.paperID]));
  const seen = new Map();
  for (const p of read) {
    const id = ids.get(`${p.library}:${p.key}`);
    if (id == null) continue;
    const old = seen.get(id);
    seen.set(id, { ...(old && old.last > p.last ? old : p), seconds: p.seconds + (old?.seconds || 0) });
  }
  return {
    count: new Set(ids.values()).size,
    rank: [...seen.values()].sort((a, b) => b.seconds - a.seconds),
  };
}

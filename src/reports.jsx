import { useMemo, useState } from 'preact/hooks';
import { Download, ArrowUpRight } from 'lucide-preact';
import { report, dateKey, daysBack } from './usage.js';
import { getDays, metricVersion, retention, setYearStats } from './metrics.js';
import { Icon } from './settings.jsx';
import { Select } from './select.jsx';
import { csv } from './research.js';
import { exportText, go } from './zotero.js';
import { money } from './routing.js';
const pref = 'paperLens.readingGoals';
const duration = (n) =>
  n < 60
    ? n + ' 秒'
    : n < 3600
      ? Math.floor(n / 60) + ' 分'
      : `${Math.floor(n / 3600)}h ${Math.floor((n % 3600) / 60)}m`;
const num = (n) => Number(n || 0).toLocaleString('en-US');
export function buildReport(days, keys, inventory) {
  const byId = new Map(),
    topics = new Map(),
    months = new Map();
  const ids = new Map((inventory || []).map((x) => [x.libraryID + ':' + x.key, x.paperID]));
  const data = report(days, new Date(keys.at(-1) + 'T12:00:00'), keys.length);
  for (const day of data.series) {
    const month = day.key.slice(0, 7);
    months.set(month, (months.get(month) || 0) + day.seconds);
    for (const x of [...(days[day.key]?.papers || []), ...(days[day.key]?.activity || [])]) {
      const id = ids.get(x.library + ':' + x.key);
      if (!id) continue;
      const p = byId.get(id) || {
        id,
        library: x.library,
        key: x.key,
        seconds: 0,
        questions: 0,
        tokens: 0,
      };
      for (const key of ['seconds', 'questions', 'tokens']) p[key] += x[key] || 0;
      p.last = day.key;
      byId.set(id, p);
    }
  }
  const papers = [...byId.values()].sort((a, b) => b.seconds - a.seconds);
  for (const p of papers) {
    try {
      const item = Zotero.Items.get(p.id);
      p.title = item.getField('title');
      p.notes = item.getNotes?.().length || 0;
      p.statusKey = p.library + ':' + item.key;
      if (p.seconds) for (const { tag } of item.getTags()) topics.set(tag, (topics.get(tag) || 0) + 1);
    } catch {
      p.title = '条目不可用';
    }
  }
  return { ...data, months: [...months], topics: [...topics].sort((a, b) => b[1] - a[1]), papers };
}
export function Reports({ act, win, inventory, version, refresh }) {
  const [range, R] = useState('month'),
    [from, F] = useState(daysBack(30)[0]),
    [to, T] = useState(dateKey()),
    [filter, Q] = useState(''),
    [show, S] = useState(12),
    [filterStatus, B] = useState('*');
  const [goals, G] = useState(() => {
    try {
      return JSON.parse(Zotero.Prefs.get(pref) || '{}');
    } catch {
      return {};
    }
  });
  const save = (patch) => {
    const next = { ...goals, ...patch };
    Zotero.Prefs.set(pref, JSON.stringify(next));
    G(next);
  };
  const now = new Date(),
    today = dateKey(now),
    keep = retention(),
    week = daysBack(((now.getDay() + 6) % 7) + 1)[0];
  const calendar = daysBack(keep, now),
    start =
      range === 'custom'
        ? from
        : range === 'week'
          ? week
          : range === 'year'
            ? today.slice(0, 4) + '-01-01'
            : range === 'rolling'
              ? calendar[0]
              : today.slice(0, 7) + '-01';
  const end = range === 'custom' ? to : today;
  const days = calendar.filter((k) => k >= start && k <= end);
  const data = useMemo(
    () => days.length && buildReport(getDays(), days, inventory),
    [version, start, end, today, inventory, keep],
  );
  const daily = goals.daily ?? 30,
    weekly = goals.weekly ?? 5;
  const current = useMemo(
    () =>
      buildReport(
        getDays(),
        calendar.filter((d) => d >= week),
        inventory,
      ),
    [version, today, inventory],
  );
  const [todayTime, weekCount] = [
    current.series.at(-1).seconds / 60,
    current.papers.filter((p) => p.seconds).length,
  ];
  const status = (p) => goals.statuses?.[p.statusKey] || (p.seconds ? '浏览过' : '未读');
  const shown = data
    ? data.papers.filter(
        (p) =>
          (filterStatus === '*' || status(p) === filterStatus) &&
          p.title?.toLowerCase().includes(filter.trim().toLowerCase()),
      )
    : [];
  const max = data ? Math.max(1, ...data.months.map((x) => x[1])) : 1;
  const download = (ext) =>
    act(async () => {
      if (!win.confirm('导出所选日期的本机统计？文件含文献标题和用量，请妥善保管。')) return false;
      const papers = data.papers.map((p) => ({
        title: p.title,
        seconds: p.seconds,
        questions: p.questions,
        tokens: p.tokens,
        notes: p.notes,
        status: status(p),
      }));
      const payload =
        ext === 'json'
          ? JSON.stringify(
              { from: days[0], to: days.at(-1), daily: data.series, papers, models: data.models },
              null,
              2,
            )
          : csv([
              ['日期', '阅读秒数', '提问', '回复', '输入', '输出'],
              ...data.series.map((d) => [d.key, d.seconds, d.questions, d.replies, d.input, d.output]),
              [],
              ['文献', '阅读秒数', '提问', 'Token', '笔记', '状态'],
              ...papers.map((p) => Object.values(p)),
              [],
              ['模型', '成功', '失败', '输入', '输出', '已定价部分 USD'],
              ...data.models.map((m) => [
                m.name,
                m.calls,
                m.failed,
                m.input,
                m.output,
                m.priced ? m.cost : '',
              ]),
            ]);
      return exportText(win, 'PaperRove ' + days[0] + ' 至 ' + days.at(-1), payload, ext);
    }, '已导出统计');
  return (
    <div class="reports">
      <div class="line">
        <Select
          label="统计范围"
          value={range}
          onChange={R}
          options={{
            week: '本周',
            month: '本月',
            year: '本年度',
            rolling: `近 ${keep} 天`,
            custom: '自定义日期',
          }}
        />
        {['csv', 'json'].map((ext) => (
          <button key={ext} class="link" disabled={!data} onClick={() => download(ext)}>
            <Download size={13} />
            {ext.toUpperCase()}
          </button>
        ))}
      </div>
      {range === 'custom' && (
        <div class="line date-pair">
          {[
            [from, F],
            [to, T],
          ].map(([v, set], i) => (
            <input
              key={i}
              type="date"
              aria-label={i ? '结束日期' : '开始日期'}
              min={calendar[0]}
              max={today}
              value={v}
              onInput={(e) => set(e.currentTarget.value)}
            />
          ))}
        </div>
      )}
      <label class="checkbox">
        <input
          type="checkbox"
          checked={keep === 366}
          onChange={(e) => {
            const enable = e.currentTarget.checked;
            act(async () => {
              if (
                !win.confirm(
                  enable
                    ? '将本机统计保留期延长至 366 天？不会恢复已清理的数据。'
                    : '恢复 182 天并删除更早统计？',
                )
              ) {
                refresh();
                return;
              }
              await setYearStats(enable);
              refresh();
            });
          }}
        />
        保留 366 天
      </label>
      {!data ? (
        <small>请选择保留期内有效的起止日期。</small>
      ) : (
        <>
          <small>
            {days[0]} 至 {days.at(-1)} · {data.series.filter((d) => d.seconds).length} 天阅读
          </small>
          <div class="stat-cols">
            <div>
              <small>累计阅读</small>
              <strong>{duration(data.totals.seconds)}</strong>
            </div>
            <div>
              <small>文献</small>
              <strong>{data.papers.filter((p) => p.seconds).length}</strong>
            </div>
            <div>
              <small>提问</small>
              <strong>{data.totals.questions}</strong>
            </div>
          </div>
          <div class="report-bars">
            {data.months.map(([month, value]) => (
              <div class="line" key={month}>
                <small>{month}</small>
                <span>
                  <i style={{ width: (value / max) * 100 + '%' }} />
                </span>
                <small>{duration(value)}</small>
              </div>
            ))}
          </div>
          <section class="chart-section">
            <b>阅读目标</b>
            {[
              ['每日分钟', daily, todayTime, 'daily'],
              ['每周篇数', weekly, weekCount, 'weekly'],
            ].map(([label, goal, value, key]) => (
              <label class="line" key={key}>
                <small>{label}</small>
                <progress max={Math.max(1, goal)} value={value} />
                <small>{Math.floor(value)} /</small>
                <input
                  type="number"
                  min="1"
                  max="1440"
                  aria-label={label}
                  value={goal}
                  onChange={(e) =>
                    save({
                      [key]: Math.max(1, Math.min(1440, Math.floor(Number(e.currentTarget.value) || 1))),
                    })
                  }
                />
              </label>
            ))}
          </section>
          <section class="chart-section">
            <b>研究主题 · 条目标签</b>
            <small>
              {data.topics
                .slice(0, 10)
                .map(([name, n]) => `${name} (${n})`)
                .join('  ·  ') || '没有已标记的阅读条目'}
            </small>
          </section>
          <section class="chart-section">
            <b>模型表现</b>
            {data.models.map((m) => (
              <div key={m.name}>
                <b>{m.name}</b>
                <div>
                  <small>
                    成功 {Math.round((100 * m.calls) / Math.max(1, m.calls + m.failed))}% ·{' '}
                    {m.timed ? `平均 ${(m.elapsed / m.timed / 1000).toFixed(1)}s` : '暂无耗时'} ·{' '}
                    {num(m.input + m.output)} Token
                  </small>
                </div>
                <small>
                  {m.priced ? `估算 ${money(m.cost)} · 已定价 ${m.priced}/${m.calls}` : '未设置价格'}
                </small>
              </div>
            ))}
            {!data.models.length && <small>暂无请求记录</small>}
          </section>
          <section class="chart-section">
            <b>单篇报告</b>
            <div class="line">
              <input
                type="search"
                aria-label="筛选文献"
                value={filter}
                placeholder="按题名筛选"
                onInput={(e) => Q(e.currentTarget.value)}
              />
              <Select
                label="阅读状态筛选"
                value={filterStatus}
                options={['*', '未读', '浏览过', '精读中', '已精读'].map((k) => [
                  k,
                  k === '*' ? '全部状态' : k,
                ])}
                onChange={B}
              />
            </div>
            {shown.slice(0, show).map((p) => (
              <div key={p.id} class="paper-item">
                <div class="line">
                  <b>{p.title}</b>
                  <span class="spacer" />
                  <Icon
                    title="打开文献"
                    icon={ArrowUpRight}
                    action={() => act(() => go({ ...p, pdf: p.key }, 1, win))}
                  />
                </div>
                <small>
                  {duration(p.seconds)} · {p.questions} 问 · {num(p.tokens)} Token · {p.notes} 笔记
                </small>
                <div class="line">
                  <Select
                    label="阅读状态"
                    value={status(p)}
                    options={['未读', '浏览过', '精读中', '已精读'].map((x) => [x, x])}
                    onChange={(v) => save({ statuses: { ...goals.statuses, [p.statusKey]: v } })}
                  />
                </div>
              </div>
            ))}
            {!shown.length && <small>暂无对应文献</small>}
            {shown.length > show && <button onClick={() => S(show + 12)}>更多文献</button>}
          </section>
        </>
      )}
    </div>
  );
}

import { useState, useEffect, useRef, useMemo } from 'preact/hooks';
import { ChevronLeft, Trash2, RefreshCw, CircleHelp, Gauge, ChevronDown, X } from 'lucide-preact';
import { Icon } from './settings.jsx';
import { effortNames, effortsFor } from './codex.js';
import { makeMessages } from './core.js';
import { estimate, report, calendar, dateKey, paperStats } from './usage.js';
import {
  getDays,
  clearMetrics,
  isTracking,
  setTracking,
  pdfInventory,
  metricsIssue,
} from './metrics.js';
import { folders } from './bookmarks.js';
import { go } from './zotero.js';
import { Reports } from './reports.jsx';
import { metricVersion, retention } from './metrics.js';
import { ExternalLink } from 'lucide-preact';

const num = (n) => Number(n || 0).toLocaleString('en-US');
const duration = (s) =>
  s < 60
    ? `${s} 秒`
    : s < 3600
      ? `${Math.floor(s / 60)} 分`
      : `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
const compact = (n) =>
  n < 1000 ? String(n) : n < 999950 ? +(n / 1000).toFixed(1) + 'k' : +(n / 1e6).toFixed(1) + 'M';
export function Context({
  profile,
  route,
  cfg,
  list,
  draft,
  mode,
  selection,
  active,
  disabled,
  change,
}) {
  const levels = ['auto', ...Object.keys(effortNames).filter((e) => effortsFor(profile).includes(e))];
  const level = Math.max(0, levels.indexOf(profile.effort));
  const [shown, show] = useState(false),
    timer = useRef();
  const model =
    profile.model === 'auto' ? route?.model || profile.defaultModel || profile.name : profile.model;
  const prior = list.at(-1);
  const last = prior?.model === model && prior?.profileId === profile.id ? prior?.usage : null;
  const input =
    active || (!draft.trim() && last)
      ? []
      : makeMessages(cfg, ['image', 'library'].includes(mode) ? [] : list, draft, {
          text: mode === 'selection' ? selection?.text || '' : '',
        });
  const usage = active ||
    (!draft.trim() && last) || { input: estimate(input) + 3, output: 0, estimated: true };
  const limit =
    usage.limit ||
    profile.contextWindow ||
    last?.limit ||
    route?.window ||
    profile.modelWindows?.[model];
  const origin = usage.limit
    ? '客户端实报'
    : profile.contextWindow
      ? '手动设置'
      : last?.limit
        ? '上次实报'
        : route?.window
          ? '本机配置'
          : '模型目录';
  const used = usage.used || usage.input + usage.output;
  const fraction = limit > 0 ? used / limit : null;
  const percent =
    fraction == null ? '' : fraction > 0 && fraction < 0.01 ? '<1%' : Math.round(fraction * 100) + '%';
  const reveal = () => {
    clearTimeout(timer.current);
    show(true);
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => show(false), 160);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      {levels.length > 1 && (
        <label class="effort-quick" title={'推理强度：' + effortNames[levels[level]]}>
          <Gauge size={14} />
          <input
            type="range"
            min={0}
            max={levels.length - 1}
            step={1}
            aria-label="思考深度"
            aria-valuetext={effortNames[levels[level]]}
            value={level}
            disabled={disabled}
            onInput={(e) => change(levels[Number(e.currentTarget.value)])}
          />
          <span>{level === 0 ? '自动' : effortNames[levels[level]]}</span>
        </label>
      )}
      <button
        type="button"
        aria-label="上下文用量"
        aria-expanded={shown}
        class="usage-ring"
        onMouseEnter={reveal}
        onMouseLeave={hide}
        onFocus={reveal}
        onBlur={hide}
        onKeyDown={(e) => {
          if (e.key === 'Escape') show(false);
        }}
        onClick={reveal}
      >
        <i
          style={{
            '--fill': (fraction == null ? 0 : Math.min(100, fraction * 100)) + '%',
            '--tone': fraction >= 0.9 ? '#cb8938' : 'var(--accent)',
          }}
        />
        {fraction == null ? compact(used) : percent}
      </button>
      {shown && (
        <section class="context-pop" role="status" onMouseEnter={reveal} onMouseLeave={hide}>
          <div class="line">
            <b>{active ? '当前请求' : usage === last ? '上次请求' : '输入预估'}</b>
            <span class="spacer" />
            <small>{usage.estimated ? '估算' : '接口实报'}</small>
          </div>
          <strong>
            {num(used)} {limit > 0 ? `/ ${num(limit)}` : ''} Token
          </strong>
          {limit > 0 ? (
            <>
              <progress max={limit} value={Math.min(limit, used)} />
              <div>
                已用 {percent} · 剩余 {num(Math.max(0, limit - used))}
              </div>
              <small>窗口上限：{origin}</small>
            </>
          ) : (
            <div>模型窗口上限未知</div>
          )}
          <small>
            输入 {num(usage.input)} · 输出 {num(usage.output)}
            {usage.reasoning != null ? ` · 其中推理 ${num(usage.reasoning)}` : ''}
          </small>
          <small>
            {active?.source || (usage === last ? prior.source : '系统提示、历史和草稿 · 不含未读取材料')}
          </small>
          {profile.provider === 'codex' && levels.length === 1 && (
            <small>模型目录未提供可调思考等级</small>
          )}
          <small class="truncate">
            {model || '未选择模型'} · 历史{' '}
            {active?.history ?? (usage === last ? prior.prompt?.history : input.length - 2) ?? 0} 条
          </small>
        </section>
      )}
    </>
  );
}

const weekdays = '一二三四五六日';
const shortDate = (key) => `${+key.slice(5, 7)}月${+key.slice(8)}日`;
const diff = (n, format = num) => (n === 0 ? '持平' : (n > 0 ? '+' : '−') + format(Math.abs(n)));
const percent = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '暂无');
const shortTime = (n) =>
  n < 60 ? n + 's' : (n >= 3600 ? Math.floor(n / 3600) + 'h' : '') + Math.floor((n % 3600) / 60) + 'm';
function paperTitle(p) {
  try {
    const item = Zotero.Items.getByLibraryAndKey(p.library, p.key);
    if (item && !item.deleted) return (item.parentItem || item).getField('title') || '未命名文献';
  } catch {}
  return '已移除文献';
}
function summary(day, field) {
  return field === 'seconds'
    ? duration(day.seconds)
    : field === 'messages'
      ? `提问 ${day.questions} · 回复 ${day.replies}`
      : `输入 ${num(day.input)} · 输出 ${num(day.output)}`;
}
function Heatmap({ series, field, label, selected, pick }) {
  const { cells, cols, months } = calendar(series),
    peak = Math.max(1, ...series.map((d) => d[field]));
  const title = (d) => d.key + ' · ' + summary(d, field);
  const [cursor, focus] = useState(series.at(-1).key);
  function move(e, i) {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const target = cells[i + step];
    if (target) e.currentTarget.parentNode.querySelector(`[data-date="${target.key}"]`)?.focus();
  }
  return (
    <section class="chart-section">
      <div class="line">
        <b>{label}</b>
        <span class="spacer" />
        <small>{series.filter((d) => d[field] > 0).length} 天活跃</small>
      </div>
      <div class="calendar" style={{ '--cols': cols }}>
        <div class="months">
          {months.map((m) => (
            <span key={m.col} style={{ gridColumn: `${m.col + 1} / span 3` }}>
              {m.label}
            </span>
          ))}
        </div>
        <div class="week-label">
          {[...weekdays].map((day, i) => (
            <span key={day}>{i % 2 === 0 && i < 6 ? day : ''}</span>
          ))}
        </div>
        <div class="heatmap" aria-label={label}>
          {cells.map((d, i) =>
            d ? (
              <button
                key={d.key}
                data-date={d.key}
                title={title(d)}
                aria-label={title(d)}
                aria-pressed={selected === d.key}
                tabIndex={cursor === d.key ? 0 : -1}
                onFocus={() => focus(d.key)}
                onKeyDown={(e) => move(e, i)}
                onClick={() => pick(d.key)}
                data-level={d[field] ? Math.ceil(4 * Math.sqrt(d[field] / peak)) : 0}
              />
            ) : (
              <i key={i} />
            ),
          )}
        </div>
      </div>
      <div class="line heat-legend">
        <small>近 26 周</small>
        <span class="spacer" />少
        {[0, 1, 2, 3, 4].map((n) => (
          <i key={n} data-level={n} />
        ))}
        多
      </div>
    </section>
  );
}
function Columns({ items }) {
  return (
    <div class="stat-cols">
      {items.map(([label, value, hint, tone]) => (
        <div key={label}>
          <small>
            {tone && <i class={'swatch-dot ' + tone} />}
            {label}
          </small>
          <strong>{value}</strong>
          {hint && <small>{hint}</small>}
        </div>
      ))}
    </div>
  );
}
function Split({ first, total }) {
  return (
    <div class="split-meter">
      {!!total && (
        <>
          <i class="tone-one" style={{ width: (first / total) * 100 + '%' }} />
          <i class="tone-two" style={{ flex: 1 }} />
        </>
      )}
    </div>
  );
}
function Week({ r, pick, selected }) {
  const peak = Math.max(1, ...r.week.map((d) => d.seconds));
  return (
    <div class="week-bars">
      {r.week.map((day, i) => (
        <button
          key={day.key}
          title={`${day.key} · ${duration(day.seconds)}`}
          disabled={day.future}
          aria-pressed={selected === day.key}
          aria-current={i === r.weekday ? 'date' : undefined}
          onClick={() => pick(day.key)}
        >
          <span>
            <i style={{ height: day.seconds ? Math.max(5, (100 * day.seconds) / peak) + '%' : '0' }} />
          </span>
          {weekdays[i]}
        </button>
      ))}
    </div>
  );
}
function Trend({ series, pick, selected }) {
  const [length, L] = useState(14);
  const days = series.slice(-length),
    max = Math.max(1, ...days.map((d) => d.total));
  return (
    <section class="chart-section">
      <div class="line">
        <b>Token 趋势</b>
        <span class="spacer" />
        {[7, 14, 30].map((n) => (
          <button key={n} class="period" aria-pressed={n === length} onClick={() => L(n)}>
            {n} 天
          </button>
        ))}
      </div>
      <div class="trend-box">
        <div class="trend-axis">
          <span>{max === 1 ? '' : compact(max)}</span>
          <span>{max < 2 ? '' : compact(Math.round(max / 2))}</span>
          <span>0</span>
        </div>
        <div class="trend">
          {days.map((d, i) => (
            <button
              key={d.key}
              title={d.key + ' · ' + summary(d, 'total')}
              aria-pressed={d.key === selected}
              onClick={() => pick(d.key)}
            >
              <span class="bar-stack">
                <i class="tone-one" style={{ height: (100 * d.input) / max + '%' }} />
                <i class="tone-two" style={{ height: (100 * d.output) / max + '%' }} />
              </span>
              <small>{length < 30 || i % 5 === 0 || i === 29 ? +d.key.slice(-2) : ''}</small>
            </button>
          ))}
        </div>
      </div>
      <div class="line trend-key">
        <small>
          {days[0].key.slice(5)} 至 {days.at(-1).key.slice(5)}
        </small>
        <span class="spacer" />
        <i class="swatch-dot tone-one" />
        输入
        <i class="swatch-dot tone-two" />
        输出
      </div>
    </section>
  );
}
function Details({ day, field, close, act }) {
  const data = getDays()[day.key];
  return (
    <section class="day-detail" aria-live="polite">
      <div class="line">
        <b>{day.key}</b>
        <span class="spacer" />
        <Icon icon={X} title="关闭当日明细" action={close} />
      </div>
      <div>{summary(day, field)}</div>
      {field === 'seconds' &&
        data?.papers.map((p) => (
          <button
            class="line"
            key={p.library + ':' + p.key}
            onClick={(e) =>
              act(() => go({ ...p, pdf: p.key }, 1, e.currentTarget.ownerDocument.defaultView))
            }
          >
            <span class="truncate">{paperTitle(p)}</span>
            <span class="spacer" />
            {shortTime(p.seconds)}
          </button>
        ))}
      {field === 'total' &&
        data?.models.map((m) => (
          <div class="line" key={m.name}>
            <span class="truncate">{m.name}</span>
            <span class="spacer" />
            {num(m.input + m.output)}
            {m.estimated ? ' · 含估算' : ''}
          </div>
        ))}
    </section>
  );
}
function Ranking({ papers, act }) {
  const [limit, L] = useState(6);
  return (
    <section class="chart-section">
      <div class="line">
        <b>阅读最多</b>
        <span class="spacer" />
        <small>{papers.length} 篇</small>
      </div>
      {papers.slice(0, limit).map((p, i) => (
        <button
          class="rank-line"
          key={p.library + ':' + p.key}
          title={paperTitle(p)}
          onClick={(e) =>
            act(() => go({ ...p, pdf: p.key }, 1, e.currentTarget.ownerDocument.defaultView))
          }
        >
          <em>{String(i + 1).padStart(2, '0')}</em>
          <div>
            <div class="line">
              <b>{paperTitle(p)}</b>
              <span class="spacer" />
              {shortTime(p.seconds)}
            </div>
            <i style={{ width: (100 * p.seconds) / papers[0].seconds + '%' }} />
            <small>最近阅读 {p.last}</small>
          </div>
        </button>
      ))}
      {!papers.length && <small>暂无阅读记录</small>}
      {limit < papers.length && (
        <button class="link" onClick={() => L(limit + 10)}>
          查看更多
          <ChevronDown size={14} />
        </button>
      )}
    </section>
  );
}
export function Insights({ win, back, act, bookmarks, expand }) {
  const [tab, T] = useState('read'),
    [, refresh] = useState(0),
    [selected, D] = useState(''),
    [inventory, A] = useState(null),
    [reload, R] = useState(0),
    [help, H] = useState(false);
  const redraw = () => refresh((n) => n + 1),
    tracking = isTracking();
  useEffect(() => {
    let last = metricVersion(),
      date = dateKey();
    const timer = setInterval(() => {
      if (last !== metricVersion() || date !== dateKey()) {
        last = metricVersion();
        date = dateKey();
        redraw();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let live = true;
    pdfInventory().then(
      (items) => {
        if (live) A(items);
      },
      () => {
        if (live) A(false);
      },
    );
    return () => {
      live = false;
    };
  }, [reload]);
  const version = metricVersion(),
    r = useMemo(() => report(getDays()), [version, dateKey(), reload]),
    { totals: t, series, models, week, weekSeconds: s } = r;
  const library = useMemo(
    () => inventory && paperStats(inventory, r.papers),
    [inventory, t.seconds, series.at(-1).key],
  );
  const selectedDay = series.find((d) => d.key === selected),
    field = { read: 'seconds', token: 'total', chat: 'messages' }[tab];
  const pick = (key) => D((prev) => (prev === key ? '' : key));
  const estimated = models.reduce((n, m) => n + m.estimated, 0);
  const count = library ? library.count : inventory === false ? '不可用' : '…';
  const labels = { read: '每日阅读时间', chat: '对话活跃', token: '每日 Token' };
  return (
    <section class="settings insights" data-tab={tab}>
      <header>
        <div class="line">
          <Icon icon={ChevronLeft} title="返回" action={back} />
          <b>统计</b>
          <span class="spacer" />
          {expand && <Icon icon={ExternalLink} title="独立统计窗口" action={expand} />}
          <Icon icon={CircleHelp} title="统计口径" action={() => H(!help)} />
          <Icon icon={RefreshCw} title="刷新统计" action={() => R((n) => n + 1)} />
          <Icon
            icon={Trash2}
            title="清空使用统计"
            action={() =>
              act(async () => {
                if (win.confirm('清空本机阅读、对话与 Token 统计？不删除聊天记录和书签。')) {
                  await clearMetrics();
                  D('');
                  redraw();
                }
              })
            }
          />
        </div>
        <label class="checkbox">
          <input
            type="checkbox"
            aria-label="记录统计"
            disabled={!!metricsIssue()}
            checked={tracking}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              act(() => {
                setTracking(on);
                redraw();
              });
            }}
          />
          {tracking ? '正在记录 · 仅本机' : '开启统计 · 仅本机'}
        </label>
      </header>
      <nav class="desk-nav">
        {[
          ['read', '阅读'],
          ['chat', '对话'],
          ['token', 'Token'],
          ['reports', '报告'],
        ].map(([key, name]) => (
          <button
            key={key}
            aria-pressed={key === tab}
            onClick={() => {
              T(key);
              D('');
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      <main class="scroll insights-body" key={tab}>
        {metricsIssue() && (
          <small class="stats-help" role="alert">
            {metricsIssue()}
          </small>
        )}
        {help && (
          <small class="stats-help">
            保留 {retention()} 天，热力图显示 26 周。周一开始，本周与完整上周比较。阅读仅计前台
            PDF，两分钟无操作后暂停；已读表示有阅读记录，并非读完。对话按提交和完成分别计数。Token
            包含成功的分段请求，估算不等于账单。
          </small>
        )}
        {tab === 'reports' ? (
          <Reports win={win} inventory={inventory} version={version} act={act} refresh={redraw} />
        ) : (
          <>
            {tab === 'read' ? (
              <>
                <div class="line">
                  <b>本周阅读</b>
                  <span class="spacer" />
                  <small>
                    {shortDate(week[0].key)} 至 {shortDate(week[6].key)}
                  </small>
                </div>
                <div class="stat-hero" title={duration(s)}>
                  {s > 0 && s < 60 ? (
                    <>
                      {s}
                      <em>s</em>
                    </>
                  ) : (
                    <>
                      {Math.floor(s / 3600)}
                      <em>h</em>
                      {Math.floor((s % 3600) / 60)}
                      <em>m</em>
                    </>
                  )}
                </div>
                <small>
                  本周 {week.filter((d) => d.seconds).length} 天有阅读 · 较上周{' '}
                  {diff(s - r.lastSeconds, shortTime)}
                </small>
                <Week r={r} pick={pick} selected={selected} />
                <Columns
                  items={[
                    ['文献数量', count, '带 PDF 的文献'],
                    [
                      '已读数量',
                      library ? library.rank.length : count,
                      library?.count ? '已读覆盖 ' + percent(library.rank.length, library.count) : '',
                    ],
                  ]}
                />
              </>
            ) : tab === 'chat' ? (
              <>
                <div class="line">
                  <b>累计消息</b>
                  <span class="spacer" />
                  <small>近 26 周</small>
                </div>
                <div class="stat-hero">{num(t.messages)}</div>
                <small>本周较上周 {diff(r.weekMessages - r.lastMessages)}</small>
                <Split first={t.questions} total={t.messages} />
                <Columns
                  items={[
                    ['用户提问', num(t.questions), '', 'tone-one'],
                    ['助手回复', num(t.replies), '', 'tone-two'],
                    ['本周消息', num(r.weekMessages)],
                  ]}
                />
              </>
            ) : (
              <>
                <div class="line">
                  <b>累计 Token</b>
                  <span class="spacer" />
                  <small>近 26 周{estimated ? ' · 含估算' : ''}</small>
                </div>
                <div class="stat-hero" title={num(t.total)}>
                  {compact(t.total)}
                </div>
                <small>
                  本周 {compact(r.weekTokens)} · 较上周 {diff(r.weekTokens - r.lastTokens, compact)}
                </small>
                <Split first={t.input} total={t.total} />
                <Columns
                  items={[
                    [
                      '输入',
                      compact(t.input),
                      t.total ? '占 ' + percent(t.input, t.total) : '',
                      'tone-one',
                    ],
                    [
                      '输出',
                      compact(t.output),
                      t.total ? '占 ' + percent(t.output, t.total) : '',
                      'tone-two',
                    ],
                  ]}
                />
              </>
            )}
            <Heatmap series={series} field={field} label={labels[tab]} selected={selected} pick={pick} />
            {selectedDay && <Details day={selectedDay} field={field} close={() => D('')} act={act} />}
            {tab === 'read' ? (
              <>
                <small>
                  累计 {duration(t.seconds)} · 连续阅读 {r.streak} 天
                </small>
                <Ranking papers={library ? library.rank : r.papers} act={act} />
              </>
            ) : tab === 'chat' ? (
              <section class="chart-section">
                <b>书签与摘录</b>
                <Columns
                  items={[
                    ['书签数', bookmarks.length],
                    ['文件夹', folders(bookmarks).length],
                    [
                      '本周新增',
                      bookmarks.filter((b) => {
                        const key = dateKey(new Date(b.saved));
                        return key >= week[0].key && key <= series.at(-1).key;
                      }).length,
                    ],
                  ]}
                />
              </section>
            ) : (
              <>
                <Trend series={series} pick={pick} selected={selected} />
                <section class="chart-section">
                  <div class="line">
                    <b>按模型</b>
                    <span class="spacer" />
                    <small>{num(models.reduce((n, m) => n + m.calls, 0))} 次请求</small>
                  </div>
                  {models.map((m) => (
                    <div class="model-row" key={m.name}>
                      <div class="line">
                        <b class="truncate" title={m.name}>
                          {m.name}
                        </b>
                        <span class="spacer" />
                        {num(m.input + m.output)}
                      </div>
                      <small>
                        {m.calls} 次 · 输入 {num(m.input)} · 输出 {num(m.output)}
                        {m.reasoning ? ' · 推理 ' + num(m.reasoning) : ''}
                        {m.estimated ? ' · 含估算' : ''}
                      </small>
                    </div>
                  ))}
                  {!models.length && <small>暂无模型用量</small>}
                  {!!estimated && <small>{estimated} 次请求含估算值 · 非计费数据</small>}
                </section>
              </>
            )}
          </>
        )}
      </main>
    </section>
  );
}

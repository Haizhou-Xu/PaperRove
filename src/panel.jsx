import { useState, useRef, useEffect, useLayoutEffect } from 'preact/hooks';
import { productName } from './brand.js';
import {
  ArrowUp,
  ArrowDown,
  ScanText,
  ClipboardCheck,
  NotebookPen,
  Square,
  SlidersHorizontal,
  X,
  MessageSquarePlus,
  PanelRight,
  PanelsTopLeft,
  History as Clock,
  ChevronUp,
  MessageSquare,
  WandSparkles,
  Download,
  BookOpen,
  Languages,
  FileText,
  FileSearch,
  ScanSearch,
  PenLine,
  Library,
  Highlighter,
  ListTree,
  Table2,
  ClipboardCopy,
  ClipboardPaste,
  RotateCcw,
  Bookmark,
  ChartColumn,
} from 'lucide-preact';
import { Context, Insights } from './insights.jsx';
import { record } from './metrics.js';
import { estimate } from './usage.js';
import { Shelf, useMarks } from './shelf.jsx';
import { snapshot, updateMarks } from './bookmarks.js';
import { effortsFor } from './codex.js';
import {
  active,
  config,
  saveConfig,
  saveNote,
  collect,
  current,
  uid,
  secret,
  history,
  onHistoryReset,
  put,
  copy,
} from './zotero.js';
import {
  request,
  makeMessages,
  modes,
  parseSuggestions,
  planTask,
  modelEntries,
  switchModel,
  summarizeParts,
} from './core.js';
import { Settings, Icon } from './settings.jsx';
import { readCodexInfo, currentRoute, isCLI } from './cli.js';
import { Desk, DeskNav } from './desk.jsx';
import { prepareJob, keepJob, recentJob, removeJob, clearContextJobs } from './checkpoints.js';
import { withCodexInfo } from './codex-config.js';
import { Select } from './select.jsx';
import { Message, History, exportThread, markdown, SourcePreview } from './messages.jsx';
import { citedRefs } from './citations.js';
const chips = [
  ['search', 'AskPDF', FileSearch],
  ['full', 'AskPDF Full Text', FileText],
  ['translate', 'Translate', Languages],
  ['review', 'Literature Review', BookOpen],
  ['items', 'Items', Library],
  ['collection', 'AskZotero', ScanSearch],
  ['improve', 'Improve writing', PenLine],
];
const empty = (ctx) => ({ key: ctx.key, id: uid(), title: ctx.title, messages: [] });
function Waiting({ label, onStop }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    const id = setInterval(() => setSeconds((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [label]);
  return (
    <div class="content reading-state waiting-row" role="status">
      <span>
        {label} {seconds}s
      </span>
      <button title="停止本次请求" onClick={onStop}>
        <Square size={12} />
        停止
      </button>
    </div>
  );
}
const required = {
  mark: '返回纯 JSON 数组，最多 8 项。每项为 {"doc":1,"page":1,"kind":"方法","quote":"材料中该页连续的原文完整句子，不翻译不改写","comment":"解读"}。doc 和 page 必须来自材料标识。kind 限背景、方法、结果、局限、结论。',
  tags: '仅输出 JSON 数组，每项如 {"doc":1,"tags":["标签一","标签二"]}，doc 为文献编号。',
};
export function Panel({ ctl, ctx, side, event }) {
  const win = ctx.win,
    [cfg, C] = useState(config),
    [view, V] = useState('chat'),
    [tab, setTab] = useState('chat'),
    [start, S] = useState(),
    [menu, U] = useState(false),
    [mode, F] = useState(ctx.refs[0]?.note ? 'note' : 'chat'),
    [sel, A] = useState(null);
  const [row, H] = useState(() => history().find((x) => x.key === ctx.key) || empty(ctx)),
    [draft, D] = useState(''),
    [pending, P] = useState(null),
    [interrupted, setInterrupted] = useState(null),
    [resume, setResume] = useState(() => recentJob(ctx.key)),
    [citation, showSource] = useState(null),
    [status, N] = useState(''),
    [manual, B] = useState(null),
    [agent, G] = useState('ask');
  const entry = useRef(),
    followBottom = useRef(true),
    [away, setAway] = useState(false),
    scroll = useRef(),
    task = useRef(),
    pos = useRef(0),
    info = useRef();
  const profile = active(cfg),
    list = row.messages;
  const [codexInfo, setCodexInfo] = useState(null);
  const [usage, setUsage] = useState(null),
    marks = useMarks();
  const marked = new Map(marks.map((b) => [b.id, b]));
  const hasCodex = cfg.profiles.some((p) => p.provider === 'codex');
  useEffect(() => {
    if (!hasCodex || view !== 'chat') return;
    let stale = false;
    const refresh = async () => {
      const info = await readCodexInfo().catch(() => null);
      if (!stale) setCodexInfo(info);
    };
    refresh();
    win.addEventListener('focus', refresh);
    return () => {
      stale = true;
      win.removeEventListener('focus', refresh);
    };
  }, [view, hasCodex]);
  function notify(s) {
    clearTimeout(info.current);
    N(s);
    if (s) info.current = setTimeout(() => N(''), 6200);
  }
  async function act(fn, msg) {
    try {
      if ((await fn()) !== false && msg) notify(msg);
    } catch (e) {
      notify(e.message || String(e));
    }
  }
  function save(next) {
    H(next);
    act(() => put(next));
  }
  function settings(id) {
    S(id);
    V('settings');
    U(false);
  }
  function fresh() {
    setTab('chat');
    clearContextJobs(ctx.key);
    setResume(null);
    setInterrupted(null);
    showSource(null);
    H(empty(ctx));
    D('');
    U(false);
    pos.current = 0;
    B(null);
    A(null);
    F(ctx.refs[0]?.note ? 'note' : 'chat');
    notify('');
  }
  const cmd = (id) => cfg.commands.find((x) => x.id === id);
  useLayoutEffect(
    () =>
      onHistoryReset(() => {
        task.current?.abort();
        fresh();
        C(config());
        V((view) => (view === 'history' ? 'chat' : view));
      }),
    [ctx.key],
  );
  useLayoutEffect(() => {
    ctl.stop = () => task.current?.abort();
    return () => {
      ctl.stop();
      clearTimeout(info.current);
    };
  }, []);
  useEffect(() => {
    if (!event) return;
    setTab('chat');
    C(config());
    if (event.settings) {
      settings();
      return;
    }
    if (event.bookmark) {
      const page = event.bookmark.position.pageIndex + 1,
        text = event.bookmark.text;
      const ref = ctx.refs[0];
      if (ref && ctx.reader?.itemID === event.bookmark.id && Number.isSafeInteger(page)) {
        const excerpt = snapshot(
          {
            id: uid(),
            text: `${text}\n\n[1:${page}#1]`,
            refs: [{ ...ref, pdf: ref.key, fragments: { [`${page}#1`]: text } }],
            source: 'PDF 选文',
          },
          '',
          text,
        );
        act(async () => {
          await updateMarks((old) => [excerpt, ...old]);
          V('shelf');
        }, '选文已收藏到本机');
      }
      return;
    }
    V('chat');
    if (event.sel) {
      A(event.sel);
      F('selection');
    }
    if (event.command) run(event.command, '', event.sel);
    else entry.current?.focus();
  }, [event]);
  useLayoutEffect(() => {
    if (scroll.current && followBottom.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [pending, list, side, view, interrupted]);
  useLayoutEffect(() => {
    const el = entry.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(165, el.scrollHeight + 2) + 'px';
    }
  }, [draft, side, view]);
  function finish(data, answer) {
    const { user, base, material, type, model } = data,
      rows = required[type] ? parseSuggestions(answer, type, material.refs) : null;
    const body = rows?.length
      ? rows
          .map((r) =>
            r.tags
              ? `[${r.doc}] ${r.tags.join('、')}`
              : `[${r.doc}:${r.page}] ${r.kind}：${r.quote}\n${r.comment}`,
          )
          .join('\n\n')
      : answer;
    const msg = {
      role: 'assistant',
      id: uid(),
      model,
      text: body,
      type,
      commandName: data.commandName,
      question: user.question,
      source: user.source,
      prompt: data.prompt,
      profileId: data.profileId,
      usage: data.usage,
      effort: data.effort,
      refs: citedRefs(material.refs, body),
      selection: material.selection,
      rows,
    };
    record({ reply: true });
    save({
      ...row,
      title: row.title === '新对话' ? user.text.slice(0, 42) : row.title,
      messages: [...base, user, msg],
    });
    D('');
    pos.current = 0;
    B(null);
    if (rows && !rows.length) notify('返回格式不符合要求，已保留原始回复。');
  }
  async function run(id = '', question = draft, selection = sel, retry = false, override) {
    if (task.current || manual) return;
    setInterrupted(null);
    showSource(null);
    followBottom.current = true;
    setAway(false);
    notify('');
    U(false);
    const cfg = config(),
      p = { ...withCodexInfo(active(cfg), codexInfo) },
      c = cfg.commands.find((x) => x.id === id);
    let source =
        override || c?.mode || (['full', 'search', 'collection', 'items'].includes(id) ? id : mode),
      q = question.trim();
    if (id === 'improve') {
      source = selection ? 'selection' : 'chat';
      if (!selection && !q) return notify('请先输入要润色的内容。');
      q = '请润色以下学术文本，保持原意，只输出修改后的文字。\n' + q;
    }
    if (!c && !q && id)
      q = ['items', 'collection'].includes(id)
        ? '概括选中文献的研究主题与主要差异。'
        : '概述研究方法和主要发现。';
    if (!c && !q) {
      entry.current?.focus();
      return;
    }
    if (agent !== 'web' && !p.model.trim()) {
      settings();
      return;
    }
    const now = current(win);
    if (now.key !== ctx.key) {
      ctl.sync();
      return notify('文献已切换，请重新提问。');
    }
    if (!id && agent === 'agent' && !retry) {
      const controller = new win.AbortController();
      task.current = controller;
      P({ state: '选择阅读任务…' });
      const timer = setTimeout(() => controller.abort(), 45000);
      let chosen;
      try {
        chosen = await planTask(p, secret(p), q, now, selection, controller.signal);
      } catch (e) {
        return notify(controller.signal.aborted ? '已取消规划' : e.message);
      } finally {
        clearTimeout(timer);
        task.current = null;
        P(null);
      }
      if (controller.signal.aborted || current(win).key !== ctx.key) return;
      const action = cmd(chosen);
      if (
        !win.confirm(
          `Agent 建议：${action?.name || '检索文献'}\n材料：${modes[action?.mode || 'search']} · ${ctx.title}\n模型：${p.model}\n\n继续读取并发送给模型？写入操作会单独确认。`,
        )
      )
        return;
      return run(chosen, q, selection);
    }
    if (row.key !== now.key && source !== 'chat')
      return notify('此对话属于另一篇文献。请新建对话或切回原文。');
    if (source === 'selection' && !selection) {
      if (q && id === 'translate') source = 'chat';
      else return notify('请在 PDF 选文菜单中选择命令。');
    }
    if (source === 'image' && agent === 'web') return notify('网页中转不支持图片。');
    if (source === 'image' && isCLI(p)) return notify('本地 CLI 仅支持文字。请切换到支持图片的 API。');
    const range = source === 'range' ? win.prompt('输入 PDF 页码（从 1 开始）', '1-3') : null;
    if (source === 'range' && !range) return;
    if (
      source === 'collection' &&
      !win.confirm('将按问题检索当前分类的题名与摘要，发送相关条目的信息，继续吗？')
    )
      return;
    let instruction = [c?.prompt, id === 'fill' ? cfg.template : null, q, required[id]]
      .filter(Boolean)
      .join('\n');
    const ctlr = new win.AbortController(),
      signal = ctlr.signal;
    task.current = ctlr;
    P({ state: '读取材料…' });
    let timed = false;
    let job, detectedModel;
    let timeout;
    function restartTimeout() {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        timed = true;
        ctlr.abort();
      }, 240000);
    }
    restartTimeout();
    try {
      if (agent !== 'web' && p.provider === 'codex') {
        const route = await currentRoute();
        p.expectedRoute = JSON.stringify(route);
        detectedModel = route.model;
        p.detectedModel = detectedModel;
        if (signal.aborted) return;
      }
      const options = agent === 'web' ? { ...cfg, profiles: [{ ...p, embedding: '' }] } : cfg;
      const material = await collect(
        now,
        source === 'follow' ? 'search' : source,
        source === 'follow' && cfg.history > 0
          ? [instruction, ...list.slice(-2).map((m) => m.text.slice(0, 350))].join('\n')
          : instruction,
        options,
        selection,
        range,
        signal,
        [
          'analyze',
          'reviewer',
          'matrix',
          'compare',
          'methods',
          'validation',
          'survival',
          'deepread',
          'summary',
          'fill',
        ].includes(id),
      );
      if (signal.aborted) return;
      if (source === 'image' || source === 'library') {
        const target =
          agent === 'web'
            ? '系统剪贴板'
            : `${p.name} · ${p.model === 'auto' ? detectedModel || '自动' : p.model}`;
        const details =
          source === 'image'
            ? `第 ${material.page} 页整页截图`
            : `本地索引：${material.coverage}\n${material.refs.map((r) => r.title.slice(0, 80)).join('\n')}`;
        if (!win.confirm(`${details}\n\n将以上材料和问题交给 ${target}？`) || signal.aborted) return;
      }
      if (material.parts) {
        const parts = material.parts;
        if (agent === 'web') throw Error('全文超过网页中转材料上限，请提高字符上限或改用指定页码。');
        if (parts.length > 24 || cfg.budget / parts.length < 200)
          throw Error('全文分段过多，请提高材料字符上限或缩小阅读范围。');
        const plan = await prepareJob({
          context: ctx.key,
          id,
          question,
          parts,
          refs: material.refs,
          task: instruction,
          cfg,
          profile: p,
          route: p.expectedRoute,
          crypto: win.crypto,
        });
        if (signal.aborted) return;
        const done = plan.notes.length;
        const approved = win.confirm(
          `全文超过 ${cfg.budget.toLocaleString()} 字符，共 ${parts.length} 段。${done ? `已完成 ${done} 段，跳过已完成的部分。` : ''}将发送至 ${p.model === 'auto' ? detectedModel || p.name : p.model}，含最终汇总还需 ${parts.length + 1 - done} 次模型请求，可能额外计费。继续吗？`,
        );
        if (!approved || signal.aborted) return;
        job = plan;
        keepJob(job);
        setResume(null);
        const key = secret(p);
        const notes = await summarizeParts(
          parts,
          cfg.budget,
          instruction,
          (text, prompt, i) => {
            restartTimeout();
            P({
              state: `分析全文 · ${material.coverage} · 第 ${i + 1}/${parts.length} 段`,
              progress: [i, parts.length + 1],
            });
            return request(p, key, makeMessages(cfg, [], prompt, { text }), signal);
          },
          signal,
          job.notes,
        );
        if (signal.aborted) return;
        Object.assign(material, notes, { parts: null, segmented: true });
      }
      const base = retry ? list.slice(0, -2) : list;
      if (source === 'follow' && cfg.history > 0) {
        const prev = base
          .slice(-2 * Math.max(cfg.history, 1))
          .reverse()
          .find((x) => x.role === 'assistant' && x.refs?.some((r) => r.fragments));
        const lines = [];
        material.refs.forEach((r, i) => {
          const old = prev?.refs?.find(
            (o) => o.key === r.key && o.library === r.library && o.pdf === r.pdf,
          );
          if (!old) return;
          for (const [k, v] of Object.entries(old.fragments || {}).slice(0, 5)) {
            if (r.fragments?.[k] || lines.join('').length + v.length > Math.min(3000, cfg.budget * 0.25))
              continue;
            r.fragments ||= {};
            r.fragments[k] = v;
            lines.push(`[${i + 1}:${k}] ${v}`);
          }
        });
        if (lines.length) material.text += '\n先前的相关引文：\n' + lines.join('\n');
      }
      if (source === 'chat' && cfg.history > 0) {
        const previous = base
          .slice(-2 * cfg.history)
          .reverse()
          .find((x) => x.role === 'assistant' && x.refs?.some((r) => r.pdf));
        if (previous && row.key === now.key) material.refs = previous.refs;
      }
      const user = {
        role: 'user',
        id: uid(),
        text: [c?.name, q].filter(Boolean).join(' · '),
        question: q,
        command: id,
        mode: source,
        quote: material.selection?.text,
        source: [
          modes[source],
          material.coverage,
          material.segmented ? '分段汇总' : '',
          material.shortened ? (material.segmented ? '分段摘要已节选' : '材料节选') : '',
          material.missing?.length ? '未读取：' + material.missing.join(', ') : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
      const messages = makeMessages(
        cfg,
        ['image', 'library'].includes(source) ? [] : base,
        instruction,
        material,
      );
      const data = {
        user,
        base,
        material,
        type: id,
        model: agent === 'web' ? '网页 AI' : p.model === 'auto' ? detectedModel || p.name : p.model,
        commandName: c?.name || '问答',
        prompt: { task: instruction, system: messages[0].content, history: messages.length - 2 },
      };
      if (agent === 'web') {
        if (
          win.confirm(
            '将本次提问、材料和对话上下文复制到系统剪贴板？请自行粘贴到可信网页，取得回复后回到这里。',
          )
        ) {
          copy(messages.map((m) => m.role + ': ' + m.content).join('\n\n'));
          record({ question: true });
          B(data);
          D('');
        }
        return;
      }
      restartTimeout();
      data.profileId = p.id;
      if (effortsFor(p).includes(p.effort)) data.effort = p.effort;
      const initial = {
        input: estimate(messages) + 3,
        output: 0,
        estimated: true,
        history: data.prompt.history,
        source: user.source,
      };
      setUsage(initial);
      p.onContext = (u) => {
        if (!signal.aborted) setUsage({ ...initial, ...u });
      };
      p.onUsage = (u) => {
        data.usage = u;
      };
      P({
        progress: job ? [job.count, job.count + 1] : null,
        state: material.segmented
          ? '正在汇总各段证据…'
          : p.provider === 'agy'
            ? '正在等待 Antigravity…'
            : '正在回答…',
        user,
      });
      let lastPaint = 0;
      record({ question: true });
      const answer = await request(p, secret(p), messages, signal, (text) => {
        const now = Date.now();
        if (!signal.aborted && now - lastPaint >= 60) {
          lastPaint = now;
          setUsage((u) => (u?.estimated ? { ...initial, output: estimate(text) } : u));
          P({ user, text, refs: material.refs });
        }
      }).catch((e) => {
        if (e.partial && !signal.aborted) {
          setInterrupted({
            text: e.partial,
            reason: e.message,
            args: [id, question, selection, retry, source],
          });
          return null;
        }
        throw e;
      });
      if (answer === null) return;
      if (!signal.aborted) {
        finish(data, answer);
        if (job) {
          removeJob(job);
          setResume(null);
        }
      }
    } catch (e) {
      notify(timed ? '响应超时' : signal.aborted ? '已停止' : e.message || String(e));
    } finally {
      if (job) setResume(recentJob(ctx.key) || null);
      task.current = null;
      clearTimeout(timeout);
      setUsage(null);
      P(null);
    }
  }
  function keydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (manual) {
        if (draft.trim()) finish(manual, draft.trim());
      } else run();
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (pending) task.current?.abort();
      else if (menu) U(false);
      else if (draft) D('');
      else if (manual) B(null);
      else ctl.hide();
    }
    if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      (!draft || pos.current) &&
      !draft.includes('\n')
    ) {
      const all = list
        .filter((m) => m.role === 'user')
        .map((m) => m.question || m.text)
        .reverse();
      pos.current = Math.max(0, Math.min(all.length, pos.current + (e.key === 'ArrowUp' ? 1 : -1)));
      D(all[pos.current - 1] || '');
      e.preventDefault();
    }
  }
  const locked = !!pending || !!manual,
    open = () => {
      V('chat');
      S(null);
    };
  const button = (id, I) => (
    <button
      disabled={locked}
      title={`${modes[cmd(id)?.mode]} · ${cmd(id)?.prompt}`}
      onClick={() => run(id)}
    >
      <I size={15} />
      {cmd(id)?.name}
    </button>
  );
  const shortcuts = (
    <>
      <Icon
        title="我的书签"
        icon={Bookmark}
        disabled={locked}
        action={() => {
          notify('');
          V('shelf');
        }}
      />
      <Icon
        title="使用统计"
        icon={ChartColumn}
        disabled={locked}
        action={() => {
          notify('');
          V('insights');
        }}
      />
    </>
  );
  const controls = (
    <div class="line inputtools">
      {manual ? (
        <>
          <ClipboardPaste size={15} />
          <small>粘贴网页回复</small>
          <Icon
            icon={X}
            title="取消中转"
            action={() => {
              D(manual.user.question);
              B(null);
            }}
          />
        </>
      ) : (
        <>
          <MessageSquare size={14} />
          <Select
            label="对话模式"
            onOpen={() => U(false)}
            value={side ? (agent === 'agent' ? 'agent' : mode) : agent}
            options={
              side ? { ...modes, agent: 'Agent' } : { ask: 'Ask', agent: 'Agent', web: '网页中转' }
            }
            onChange={(v) => {
              if (!side || v === 'agent') G(v);
              else {
                F(v);
                if (agent === 'agent') G('ask');
              }
            }}
          />
          {!side && modelPicker()}
          {side && (
            <Icon
              title={agent === 'web' ? '切回 API' : '网页中转（手动）'}
              cls={agent === 'web' ? 'chosen' : ''}
              icon={ClipboardCopy}
              disabled={locked}
              action={() => G(agent === 'web' ? 'ask' : 'web')}
            />
          )}
        </>
      )}
      <span class="spacer" />
      {agent !== 'web' && profile.model && (
        <Context
          profile={withCodexInfo(profile, codexInfo)}
          route={profile.provider === 'codex' ? codexInfo?.route : null}
          cfg={cfg}
          list={list}
          draft={draft}
          mode={mode}
          selection={sel}
          active={usage}
          disabled={locked}
          change={(effort) =>
            act(() => {
              const current = config();
              const next = {
                ...current,
                profiles: current.profiles.map((q) => (q.id === profile.id ? { ...q, effort } : q)),
              };
              saveConfig(next);
              C(next);
            })
          }
        />
      )}
      {!side && (
        <>
          {shortcuts}
          <Icon icon={Clock} title="历史对话" disabled={locked} action={() => V('history')} />
          <Icon icon={PanelRight} title="侧边栏" action={() => ctl.display(true)} />
          <Icon icon={SlidersHorizontal} title="设置" disabled={locked} action={() => settings()} />
        </>
      )}
      <Icon
        cls="send"
        title={pending ? '停止' : manual ? '导入回答' : '发送'}
        icon={pending ? Square : ArrowUp}
        action={() => {
          if (pending) task.current?.abort();
          else if (manual) {
            if (draft.trim()) finish(manual, draft.trim());
          } else run();
        }}
      />
    </div>
  );
  function modelPicker() {
    const options = modelEntries(cfg.profiles.map((q) => withCodexInfo(q, codexInfo)));
    if (!options.length && agent !== 'web')
      return (
        <button class="model" disabled={locked} title="配置模型" onClick={() => settings()}>
          配置模型 <ChevronUp size={12} />
        </button>
      );
    return (
      <Select
        cls="model"
        disabled={locked}
        label="切换模型"
        value={agent === 'web' ? '' : JSON.stringify([profile.id, profile.model.trim()])}
        placeholder={agent === 'web' ? '网页中转' : '选择模型'}
        options={options}
        searchable={options.length > 0}
        onOpen={() => {
          U(false);
          C(config());
        }}
        onChange={(key) =>
          act(() => {
            const current = config();
            current.profiles = current.profiles.map((q) => withCodexInfo(q, codexInfo));
            const next = switchModel(current, key);
            saveConfig(next);
            C(next);
            if (agent === 'web') G('ask');
          })
        }
        action={() => settings()}
        actionLabel="管理模型与接口…"
      />
    );
  }
  const input = (
    <div class="entry">
      {sel && mode === 'selection' && (
        <div class="quote line">
          <small class="truncate">{sel.text}</small>
          <Icon
            icon={X}
            title="移除选文"
            action={() => {
              A(null);
              F('chat');
            }}
          />
        </div>
      )}
      <textarea
        ref={entry}
        rows={1}
        value={draft}
        onInput={(e) => {
          D(e.currentTarget.value);
          pos.current = 0;
        }}
        onKeyDown={keydown}
        aria-label="提问"
        placeholder={manual ? '粘贴回答…' : side ? '向 AI 询问任何内容…' : '有什么可以帮你的吗？'}
      />
      {controls}
    </div>
  );
  return (
    <div
      class={'lens ' + (side ? 'side' : 'floating') + ' ' + cfg.theme + ' ' + cfg.paper}
      style={{ '--size': cfg.size + 'px' }}
    >
      {view === 'shelf' ? (
        <Shelf win={win} items={marks} back={open} open={ctl.openReader} act={act} />
      ) : view === 'insights' ? (
        <Insights win={win} back={open} act={act} bookmarks={marks} />
      ) : view === 'settings' ? (
        <Settings
          win={win}
          back={open}
          startCommand={start}
          saved={(next) => {
            C(next);
            ctl.resize(next.width);
            open();
          }}
        />
      ) : view === 'history' ? (
        <History
          win={win}
          row={row}
          act={act}
          back={open}
          reset={(r) => (r ? H(r) : fresh())}
          choose={(r) => {
            setTab('chat');
            setInterrupted(null);
            H(r);
            open();
            D('');
            if (r.key !== ctx.key) F('chat');
          }}
        />
      ) : (
        <>
          {side ? (
            <header>
              <Icon title="新对话" icon={MessageSquarePlus} action={fresh} disabled={locked} />
              <button
                class="truncate caption"
                title={row.title}
                onClick={() => V('history')}
                disabled={locked}
              >
                {row.title}
              </button>
              {shortcuts}
              <Icon title="设置" icon={SlidersHorizontal} disabled={locked} action={() => settings()} />
              <Icon title="浮窗" icon={PanelsTopLeft} action={() => ctl.display(false)} />
              <Icon title="关闭" icon={X} action={ctl.hide} />
            </header>
          ) : (
            <>
              <div class="drag" onPointerDown={ctl.drag} onDblClick={ctl.hide} />
              {input}
            </>
          )}
          {side && (
            <DeskNav
              tab={tab}
              locked={locked}
              select={(key) => {
                setTab(key);
                U(false);
                showSource(null);
                setAway(false);
              }}
            />
          )}
          {side && tab !== 'chat' ? (
            <Desk
              key={tab}
              tab={tab}
              ctx={ctx}
              list={list}
              cmd={cmd}
              act={act}
              notify={notify}
              showSource={showSource}
              run={(id) => {
                setTab('chat');
                run(id);
              }}
              ask={(q) => {
                setTab('chat');
                run('', q, null, false, 'library');
              }}
            />
          ) : (
            (side || list.length > 0 || pending || interrupted || resume) && (
              <main
                ref={scroll}
                class="scroll"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  followBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45;
                  setAway(!followBottom.current);
                }}
                onClick={() => U(false)}
              >
                {!list.length && !pending && !interrupted && !resume && side && (
                  <div class="welcome">
                    <div class="brand" />
                    <b>{ctx.refs[0]?.note ? `${productName} · 笔记` : productName}</b>
                    {ctx.refs.length ? (
                      <>
                        <div class="docTitle">{ctx.title}</div>
                        <div class="starters">
                          {ctx.refs[0]?.note ? (
                            <>
                              {button('polish', PenLine)}
                              {button('continue', FileText)}
                            </>
                          ) : ctx.refs.length > 1 ? (
                            <>
                              {button('matrix', Table2)}
                              {button('review', Library)}
                              {button('tags', PenLine)}
                            </>
                          ) : (
                            <>
                              {button('skim', ScanText)}
                              {button('analyze', BookOpen)}
                              {button('reviewer', ClipboardCheck)}
                              {button('questions', ScanSearch)}
                              {button('outline', ListTree)}
                              {button('mark', Highlighter)}
                            </>
                          )}
                        </div>
                      </>
                    ) : null}
                    {!profile.model && (
                      <button class="link" onClick={() => settings()}>
                        配置对话模型
                      </button>
                    )}
                  </div>
                )}
                {list.map((m, i) => (
                  <Message
                    key={m.id}
                    m={m}
                    read={() => act(() => ctl.openReader(marked.get(m.id) || m))}
                    excerpt={(text) =>
                      act(async () => {
                        if (!win.confirm('将所选回答片段和文献出处单独保存到本机书签？')) return false;
                        const b = snapshot(
                          {
                            id: uid(),
                            text,
                            model: m.model,
                            source: '回答选段',
                            refs: (m.refs || []).map(({ library, key, pdf, title }) => ({
                              library,
                              key,
                              pdf,
                              title,
                            })),
                          },
                          '',
                          text,
                        );
                        await updateMarks((all) => [b, ...all]);
                      }, '选段已加入本机书签')
                    }
                    bookmarked={marked.has(m.id)}
                    bookmark={() =>
                      act(
                        async () => {
                          if (marked.has(m.id)) {
                            if (!win.confirm('从本机书签中移除这条回答？')) return false;
                            await updateMarks((all) => all.filter((b) => b.id !== m.id));
                          } else {
                            if (
                              !config().saveHistory &&
                              !win.confirm('聊天历史已关闭。仍要单独在本机保存这条回答及其引用吗？')
                            )
                              return false;
                            await updateMarks((all) =>
                              all.some((b) => b.id === m.id) ? all : [snapshot(m), ...all],
                            );
                          }
                        },
                        marked.has(m.id) ? '已移除书签' : '已加入本机书签',
                      )
                    }
                    showSource={showSource}
                    act={act}
                    win={win}
                    disabled={locked}
                    edit={() => {
                      D(m.question || m.text);
                      F(m.mode || 'chat');
                      entry.current.focus();
                    }}
                    remove={() => {
                      if (win.confirm('删除这一轮问答？'))
                        save({
                          ...row,
                          messages: list.filter((_, j) => Math.floor(j / 2) !== Math.floor(i / 2)),
                        });
                    }}
                    retry={
                      i === list.length - 1 && i > 0
                        ? () => {
                            const prev = list[i - 1];
                            run(prev.command, prev.question, m.selection, true, prev.mode);
                          }
                        : null
                    }
                  />
                ))}
                {resume && !pending && !manual && (
                  <article class="resume-job">
                    <div class="line">
                      <b>
                        {cmd(resume.id)?.name} · 已完成 {resume.notes.length}/{resume.count} 段
                      </b>
                      <span class="spacer" />
                      <Icon
                        title="丢弃分析进度"
                        icon={X}
                        action={() => {
                          removeJob(resume);
                          setResume(recentJob(ctx.key) || null);
                        }}
                      />
                    </div>
                    <progress value={resume.notes.length} max={resume.count + 1} />
                    <button class="link" onClick={() => run(resume.id, resume.question)}>
                      <RotateCcw size={14} />
                      {resume.notes.length === resume.count ? '继续汇总' : '继续分析'}
                    </button>
                  </article>
                )}
                {interrupted && (
                  <article class="interrupted">
                    <div class="line">
                      <b role="alert">回答不完整 · 未保存</b>
                      <span class="spacer" />
                      <Icon
                        icon={ClipboardCopy}
                        title="复制已收到的文字"
                        action={() => act(() => copy(interrupted.text), '已复制片段')}
                      />
                      <Icon icon={X} title="关闭未完成的回答" action={() => setInterrupted(null)} />
                    </div>
                    <small>{interrupted.reason}</small>
                    <div class="scroll partial-text">{interrupted.text}</div>
                    {!resume && (
                      <button class="link" onClick={() => run(...interrupted.args)}>
                        <RotateCcw size={14} />
                        重新请求
                      </button>
                    )}
                  </article>
                )}
                {pending && (
                  <article class="assistant generating" aria-busy="true">
                    {pending.progress && (
                      <progress value={pending.progress[0]} max={pending.progress[1]} />
                    )}
                    <div class="line by">
                      <span class="brand" />
                      <small>
                        {pending.user ? `${pending.user.text} · ${pending.user.source}` : pending.state}
                      </small>
                    </div>
                    {pending.text ? (
                      <div class="content">
                        {markdown(pending.text, pending.refs, act, true, showSource)}
                      </div>
                    ) : (
                      <Waiting
                        label={pending.user ? pending.state : '正在处理…'}
                        onStop={() => task.current?.abort()}
                      />
                    )}
                  </article>
                )}
              </main>
            )
          )}
          {away && !citation && (
            <Icon
              cls="latest"
              icon={ArrowDown}
              title="回到最新回答"
              action={() => {
                followBottom.current = true;
                setAway(false);
                scroll.current.scrollTop = scroll.current.scrollHeight;
              }}
            />
          )}
          {citation && (
            <SourcePreview win={win} citation={citation} close={() => showSource(null)} act={act} />
          )}
          {menu && (
            <div class="popup scroll">
              {cfg.commands.map((c) => (
                <button
                  disabled={locked}
                  title={c.prompt}
                  onClick={() => run(c.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    settings(c.id);
                  }}
                >
                  <span>{c.name}</span>
                  <small>{modes[c.mode]}</small>
                </button>
              ))}
            </div>
          )}
          {side && tab !== 'chat' ? null : side ? (
            <div class="bottom">
              <div class="line quick">
                <button disabled={locked} onClick={() => U(menu ? false : 'commands')}>
                  <WandSparkles size={14} />
                  快捷命令
                  <ChevronUp size={12} />
                </button>
                <span class="spacer" />
                <Icon
                  icon={NotebookPen}
                  title="整段对话保存为笔记"
                  disabled={locked || !list.length}
                  action={() =>
                    act(
                      () =>
                        saveNote(
                          win,
                          list.filter((m) => m.role === 'assistant'),
                        ),
                      '整段对话已保存为笔记',
                    )
                  }
                />
                <Icon
                  title="导出 Markdown"
                  icon={Download}
                  disabled={!list.length}
                  action={() => act(() => exportThread(win, row), '已导出')}
                />
                <Icon title="历史对话" icon={Clock} disabled={locked} action={() => V('history')} />
              </div>
              {input}
              <div class="picker">{modelPicker()}</div>
            </div>
          ) : (
            <>
              <div class="chips">
                {chips.map(([id, label, I]) => (
                  <button
                    disabled={locked}
                    onClick={() => run(id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      settings(cmd(id)?.id);
                    }}
                  >
                    <I size={12} />
                    {label}
                  </button>
                ))}
              </div>
              <div class="dots" onPointerDown={ctl.drag} onDblClick={ctl.hide}>
                <Icon title="新对话" icon={MessageSquarePlus} action={fresh} disabled={locked} />
                <button class="more" onClick={() => U(menu ? false : 'commands')} title="快捷命令">
                  •••
                </button>
                <Icon title="关闭" icon={X} action={ctl.hide} />
              </div>
            </>
          )}
        </>
      )}
      {status && (
        <button class="status" role="status" onClick={() => notify('')}>
          {status}
        </button>
      )}
    </div>
  );
}

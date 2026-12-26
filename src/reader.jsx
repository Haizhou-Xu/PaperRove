import { render } from 'preact';
import { useState, useRef, useLayoutEffect } from 'preact/hooks';
import { Copy, Download, ListTree, Minus, Plus, Search, ChevronUp, ChevronDown, X } from 'lucide-preact';
import { findRanges, firstAfter } from './find.js';
import { Outline, SourcePreview, useAnswer } from './messages.jsx';
import { config, copy, exportText } from './zotero.js';
import { Icon } from './settings.jsx';
import { updateMarks } from './bookmarks.js';

const readers = new Map();
function ReaderFind({ win, body, close }) {
  const input = useRef(),
    ranges = useRef([]),
    chosen = useRef(-1),
    [query, Q] = useState(''),
    [count, N] = useState(0),
    [index, I] = useState(-1);
  function move(step) {
    const all = ranges.current;
    if (!all.length) return;
    const next = (chosen.current + step + all.length) % all.length;
    const current = all[next];
    chosen.current = next;
    I(next);
    const selection = win.getSelection();
    selection.removeAllRanges();
    selection.addRange(current);
    const rect = current.getBoundingClientRect(),
      main = body.current.closest('main');
    if (rect.height)
      main.scrollTop += rect.top - main.getBoundingClientRect().top - main.clientHeight * 0.4;
  }
  useLayoutEffect(() => {
    input.current.focus();
  }, []);
  useLayoutEffect(() => {
    const found = findRanges(body.current.querySelector('.content'), query);
    ranges.current = found;
    chosen.current = -1;
    I(-1);
    N(found.length);
    if (found.length) move(1);
    return () => {
      const sel = win.getSelection();
      if (sel?.rangeCount && sel.getRangeAt(0) === found[chosen.current]) sel.removeAllRanges();
    };
  }, [query]);
  return (
    <div class="line reader-find" role="search">
      <Search size={14} />
      <input
        type="search"
        aria-label="查找正文"
        placeholder="查找正文"
        ref={input}
        value={query}
        onInput={(e) => Q(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            move(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <small role="status">
        {query.trim() ? (count ? `${index + 1} / ${count}${count === 1000 ? '+' : ''}` : '无匹配') : ''}
      </small>
      <Icon title="上一个匹配" icon={ChevronUp} disabled={!count} action={() => move(-1)} />
      <Icon title="下一个匹配" icon={ChevronDown} disabled={!count} action={() => move(1)} />
      <Icon title="关闭查找" icon={X} action={close} />
    </div>
  );
}
function Reader({ win, m, remember }) {
  const [finding, F] = useState(false);
  const [cfg] = useState(config),
    [size, S] = useState(Math.max(15, cfg.size)),
    [index, I] = useState(0),
    [percent, P] = useState(0),
    [visible, V] = useState(true),
    [cite, C] = useState(null),
    [status, N] = useState('');
  const body = useRef(),
    main = useRef(),
    timer = useRef();
  async function act(fn, msg) {
    try {
      if ((await fn()) !== false && msg) N(msg);
    } catch (e) {
      N(e.message || String(e));
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => N(''), 4000);
  }
  const { content, chapters } = useAnswer(m, act, C);
  useLayoutEffect(() => {
    function keys(e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        F(true);
        const search = body.current.getRootNode().querySelector('.reader-find input');
        search?.focus();
        search?.select();
      } else if (e.key === 'Escape' && finding) {
        e.preventDefault();
        e.stopPropagation();
        F(false);
      }
    }
    win.addEventListener('keydown', keys, true);
    return () => win.removeEventListener('keydown', keys, true);
  }, [finding]);
  useLayoutEffect(() => {
    const el = main.current,
      heads = Array.from(body.current.querySelectorAll('[data-section]'));
    const blocks = Array.from(body.current.querySelectorAll('.content > *'));
    let frame;
    const measure = () => {
      const range = el.scrollHeight - el.clientHeight;
      const progress = range > 0 ? Math.min(1, Math.max(0, el.scrollTop / range)) : 1;
      P(Math.round(progress * 100));
      const y = el.getBoundingClientRect().top;
      const i = firstAfter(blocks, 'bottom', y);
      const rect = blocks[i]?.getBoundingClientRect();
      remember(
        progress,
        rect
          ? { index: i, offset: Math.min(1, Math.max(0, (y - rect.top) / Math.max(1, rect.height))) }
          : undefined,
      );
      const top = el.getBoundingClientRect().top + 36;
      I(Math.max(0, firstAfter(heads, 'top', top) - 1));
    };
    const schedule = () => {
      win.cancelAnimationFrame(frame);
      frame = win.requestAnimationFrame(measure);
    };
    el.scrollTop = (el.scrollHeight - el.clientHeight) * (m.progress || 0);
    if (m.progress > 0 && m.progress < 1 && blocks[m.anchor?.index]) {
      const rect = blocks[m.anchor.index].getBoundingClientRect();
      el.scrollTop += rect.top - el.getBoundingClientRect().top + rect.height * m.anchor.offset;
    }
    el.addEventListener('scroll', schedule);
    const observer = new win.ResizeObserver(schedule);
    observer.observe(body.current);
    observer.observe(el);
    schedule();
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', schedule);
      win.cancelAnimationFrame(frame);
      clearTimeout(timer.current);
    };
  }, []);
  const title = m.title || m.question || m.commandName || '独立阅读';
  return (
    <section class={`lens long-reader ${cfg.theme} ${cfg.paper}`} style={{ '--size': size + 'px' }}>
      <header>
        <span class="brand" />
        <b class="truncate" title={title}>
          {title}
        </b>
        <span class="spacer" />
        <small>{percent}%</small>
        <Icon title="查找正文" icon={Search} cls={finding ? 'chosen' : ''} action={() => F(!finding)} />
        <Icon title="缩小字号" icon={Minus} action={() => S(size - 1)} disabled={size <= 12} />
        <Icon title="放大字号" icon={Plus} action={() => S(size + 1)} disabled={size >= 26} />
        <Icon title="复制 Markdown" icon={Copy} action={() => act(() => copy(m.text), '已复制')} />
        <Icon
          title="导出 Markdown"
          icon={Download}
          action={() => act(() => exportText(win, title, m.text), '已导出')}
        />
        <Icon
          title="章节目录"
          icon={ListTree}
          disabled={!chapters.length}
          cls={visible ? 'chosen' : ''}
          action={() => V(!visible)}
        />
      </header>
      {finding && <ReaderFind win={win} body={body} close={() => F(false)} />}
      <progress max="100" value={percent} aria-label="阅读进度" />
      <div class="reading-columns">
        <main class="scroll" ref={main}>
          <div class="reading-page" ref={body}>
            <small>{[m.model, m.source].filter(Boolean).join(' · ')}</small>
            <div class="content">{content}</div>
          </div>
        </main>
        {!!chapters.length && visible && (
          <aside>
            <b>章节目录</b>
            <Outline chapters={chapters} body={body} current={index} />
          </aside>
        )}
      </div>
      {cite && <SourcePreview win={win} act={act} citation={cite} close={() => C(null)} />}
      {status && (
        <button class="status" onClick={() => N('')}>
          {status}
        </button>
      )}
    </section>
  );
}
export function openLongReader(owner, m, uiRoot) {
  const old = readers.get(m.id);
  if (old && !old.win.closed) {
    old.win.focus();
    return;
  }
  const win = owner.openDialog(
    'about:blank',
    '_blank',
    'chrome,dialog=no,resizable,width=900,height=720',
  );
  if (!win) throw Error('无法打开独立阅读窗口。');
  let root,
    progress = m.progress,
    anchor = m.anchor,
    done = false;
  const finish = () => {
    if (done) return;
    done = true;
    readers.delete(m.id);
    if ((progress !== m.progress || anchor !== m.anchor) && m.saved)
      updateMarks((all) => {
        const found = all.find((b) => b.id === m.id && b.saved === m.saved);
        return found ? all.map((b) => (b === found ? { ...b, progress, anchor } : b)) : all;
      }).catch((e) => Zotero.logError(e));
    if (root) render(null, root);
  };
  readers.set(m.id, { win, finish });
  const init = () => {
    if (done || win.closed || root) return;
    const doc = win.document;
    doc.title = 'PaperRove · ' + (m.title || m.question || m.commandName || '阅读');
    doc.body.style.cssText = 'margin:0;height:100vh;overflow:hidden';
    const host = doc.createElement('div');
    host.id = 'paperrove-reader';
    host.style.height = '100%';
    doc.body.append(host);
    root = uiRoot(host);
    win.addEventListener('unload', finish, { once: true });
    render(
      <Reader
        win={win}
        m={m.rows?.length ? { ...m, rows: null } : m}
        remember={(value, position) => {
          progress = value;
          anchor = position;
        }}
      />,
      root,
    );
  };
  if (win.document.readyState === 'complete') init();
  else win.addEventListener('load', init, { once: true });
}
export function closeReaders() {
  for (const { win, finish } of readers.values()) {
    try {
      finish();
      win.close();
    } catch (e) {
      Zotero.logError(e);
    }
  }
}

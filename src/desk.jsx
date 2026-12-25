import { useState, useRef, useEffect } from 'preact/hooks';
import {
  MessageSquare,
  BookOpen,
  NotebookPen,
  Library,
  Search,
  Plus,
  Trash2,
  Copy,
  ScanText,
  ArrowUpRight,
  FileText,
  RefreshCw,
  FilePlus2,
  Layers,
  ChevronRight,
  Quote,
  Square,
  ArrowUp,
  Microscope,
  Table2,
} from 'lucide-preact';
import { books, bookId, searchBooks, updateBooks } from './library.js';
import {
  capturePage,
  indexBooks,
  copy,
  saveNote,
  appendReading,
  readingNotes,
  openSavedNote,
  locateCitation,
} from './zotero.js';
import { localOCR, languages } from './ocr.js';
import { Select } from './select.jsx';
import { citationParts, givenSource, citationLabel } from './citations.js';
import { Icon } from './settings.jsx';

const tabs = [
  ['chat', '对话', MessageSquare],
  ['read', '精读', BookOpen],
  ['notes', '笔记', NotebookPen],
  ['library', '知识库', Library],
];
const excerpt = (text) =>
  citationParts(text.slice(0, 600))
    .filter((x) => typeof x === 'string')
    .join('')
    .replace(/^\s*(?:#+|[-*>])\s+/gm, '')
    .replace(/[*`|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
export function DeskNav({ tab, select, locked }) {
  return (
    <nav class="desk-nav" aria-label="阅读工作台">
      {tabs.map(([id, label, I]) => (
        <button key={id} disabled={locked} aria-pressed={tab === id} onClick={() => select(id)}>
          <I size={14} />
          {label}
        </button>
      ))}
    </nav>
  );
}

export function evidence(list) {
  const found = new Map();
  for (const m of [...list].reverse())
    if (m.role === 'assistant')
      for (const hit of citationParts(m.text)) {
        if (!hit.page) continue;
        const ref = m.refs?.[hit.doc - 1];
        if (!ref?.pdf || hit.page > ref.totalPages) continue;
        const text = givenSource(ref, hit);
        const key = `${bookId(ref)}:${hit.page}:${hit.fragment || 0}`;
        if (!found.has(key) || text) found.set(key, { ref, hit, text });
      }
  return [...found.values()];
}
function Section({ title, extra, children }) {
  return (
    <section class="desk-section">
      <div class="line desk-heading">
        <b>{title}</b>
        <span class="spacer" />
        {extra}
      </div>
      {children}
    </section>
  );
}
const groups = [
  ['论文分析', Microscope, ['deepread', 'methods', 'validation', 'survival', 'reviewer', 'fill']],
  ['多篇对比', Layers, ['compare', 'matrix', 'review']],
  ['本页图表', Table2, ['image', 'table', 'diagram', 'visionocr']],
];
export function Desk({ ctx, tab, list, cmd, run, showSource, ask, act, notify }) {
  const [entries, E] = useState([]),
    [query, Q] = useState(''),
    [hits, H] = useState(null),
    [lang, L] = useState('eng'),
    [scan, S] = useState(null),
    [currentNotes, N] = useState([]),
    [working, W] = useState('');
  const task = useRef(),
    win = ctx.win;
  const refresh = () => N(ctx.refs.length === 1 ? readingNotes(ctx.refs[0]) : []);
  useEffect(() => {
    let mounted = true;
    if (tab === 'library')
      act(async () => {
        const items = await books();
        if (mounted) E(items);
      });
    if (tab === 'notes') act(refresh);
    return () => {
      mounted = false;
      task.current?.abort();
    };
  }, [tab, ctx.key]);
  const job = async (label, fn) => {
    if (task.current) return;
    const ctl = new win.AbortController();
    task.current = ctl;
    W(label);
    try {
      await fn(ctl.signal);
    } catch (e) {
      if (!ctl.signal.aborted) notify(e.message);
    } finally {
      task.current = null;
      W('');
    }
  };
  const search = () => {
    if (!query.trim()) {
      H(null);
      return;
    }
    H(searchBooks(entries, query.trim()));
  };
  const add = () =>
    job('正在索引', async (signal) => {
      if (
        !win.confirm(
          `将选中的 ${ctx.refs.length} 个条目中可读取的 PDF 文字以明文存入本机知识库？\n不上传、不随 Zotero 同步。索引独立于对话历史，请单独删除。`,
        )
      )
        return;
      const msg = await indexBooks(ctx, signal, (i, n) => W(`索引 ${i}/${n}`));
      E(await books());
      H(null);
      Q('');
      notify(msg);
    });
  const remove = async (selected) => {
    if (!win.confirm(`从本机索引移除 ${selected.length} 篇文献？不会删除 Zotero 条目或 PDF。`)) return;
    E(
      await updateBooks(
        [],
        selected.map((b) => bookId(b.ref)),
      ),
    );
    H(null);
    Q('');
  };
  const ocr = () =>
    job('正在本地识别', async (signal) => {
      const { image, n } = capturePage(ctx, true);
      const text = await localOCR(win, image, lang, signal);
      if (!signal.aborted && text) S({ text, n });
    });
  const sources = tab === 'read' ? evidence(list) : [];
  const replies = list.filter((m) => m.role === 'assistant').reverse();
  return (
    <main class="desk scroll">
      <div class="desk-title">
        <div class="line">
          <span class="brand" />
          <b>Paper Lens</b>
          <span class="spacer" />
          <small>
            {tab === 'library'
              ? `${entries.length} 篇 · 本机`
              : ctx.reader
                ? 'PDF'
                : `${ctx.refs.length} 个条目`}
          </small>
        </div>
        <div class="docTitle" title={ctx.title}>
          {ctx.title}
        </div>
      </div>
      {working && (
        <div class="line desk-busy" role="status">
          {working}
          <span class="spacer" />
          <Icon title="取消任务" icon={Square} action={() => task.current?.abort()} />
        </div>
      )}
      {tab === 'read' && (
        <>
          {groups.map(([name, I, ids], i) =>
            (i === 2 && !ctx.reader) || (i === 1 && ctx.refs.length < 2) ? null : (
              <Section key={name} title={name} extra={<I size={15} />}>
                <div class="desk-actions">
                  {ids
                    .filter((id) => cmd(id))
                    .map((id) => (
                      <button
                        key={id}
                        title={cmd(id).prompt}
                        disabled={!!working || !ctx.refs.length}
                        onClick={() => run(id)}
                      >
                        {cmd(id).name}
                        <ChevronRight size={13} />
                      </button>
                    ))}
                </div>
              </Section>
            ),
          )}
          {ctx.reader && (
            <Section title="本地 OCR" extra={<ScanText size={15} />}>
              <div class="line">
                <Select label="识别语言" value={lang} options={languages} onChange={L} />
                <button class="desk-primary" disabled={!ctx.reader || !!working} onClick={ocr}>
                  <ScanText size={15} />
                  识别本页
                </button>
              </div>
              {scan && (
                <>
                  <div class="line">
                    <small>第 {scan.n} 页 · Tesseract</small>
                    <span class="spacer" />
                    <Icon
                      title="复制识别结果"
                      icon={Copy}
                      action={() => act(() => copy(scan.text), '已复制')}
                    />
                    <Icon
                      icon={FilePlus2}
                      title="保存识别结果"
                      action={() =>
                        act(
                          () =>
                            saveNote(win, {
                              commandName: '本地 OCR',
                              text: scan.text,
                              source: `第 ${scan.n} 页`,
                              model: 'Tesseract',
                              refs: ctx.refs,
                            }),
                          '已保存',
                        )
                      }
                    />
                  </div>
                  <textarea
                    class="ocr-text"
                    aria-label="校对识别结果"
                    value={scan.text}
                    onInput={(e) => S({ ...scan, text: e.currentTarget.value })}
                  />
                </>
              )}
            </Section>
          )}
          <Section title={`引用核对 · ${sources.length}`} extra={<Quote size={15} />}>
            {!sources.length && <small>当前对话暂无引用</small>}
            {sources.map(({ ref, hit, text }) => (
              <button class="desk-row" title={ref.title} onClick={() => showSource({ ref, hit })}>
                <span>
                  <b>{citationLabel(text ? hit : { ...hit, fragment: null }, ctx.refs.length > 1)}</b>
                  <small class="truncate">{ref.title}</small>
                  <span class="docTitle">{text || '仅页码 · 未匹配原句'}</span>
                </span>
                <ArrowUpRight size={15} />
              </button>
            ))}
          </Section>
        </>
      )}
      {tab === 'notes' && (
        <>
          <Section
            title="文献笔记"
            extra={<Icon title="刷新笔记" icon={RefreshCw} action={() => act(refresh)} />}
          >
            {!currentNotes.length && (
              <small>{ctx.refs.length > 1 ? '当前选中多篇文献' : '暂无子笔记'}</small>
            )}
            {currentNotes.map((n) => (
              <button class="desk-row" key={n.key} onClick={() => act(() => openSavedNote(n))}>
                <NotebookPen size={15} />
                <span class="truncate">{n.title}</span>
                <ArrowUpRight size={14} />
              </button>
            ))}
          </Section>
          <Section title={`对话回答 · ${replies.length}`} extra={<FileText size={15} />}>
            {!replies.length && <small>暂无回答</small>}
            {replies.map((m) => (
              <div class="desk-note" key={m.id}>
                <b>{m.commandName || '问答'}</b>
                <p class="docTitle">{excerpt(m.text)}</p>
                <div class="line">
                  {m.refs?.length === 1 && (
                    <button
                      class="link"
                      disabled={!!working}
                      onClick={() =>
                        job('保存中', async () => {
                          if (await appendReading(win, m)) {
                            refresh();
                            notify('已加入精读笔记');
                          }
                        })
                      }
                    >
                      <Plus size={14} />
                      加入精读笔记
                    </button>
                  )}
                  <button
                    onClick={() =>
                      act(async () => {
                        const ref = await saveNote(win, m);
                        refresh();
                        return ref;
                      }, '笔记已保存')
                    }
                  >
                    <FilePlus2 size={14} />
                    单独保存
                  </button>
                </div>
              </div>
            ))}
          </Section>
        </>
      )}
      {tab === 'library' && (
        <>
          <Section
            title="本地知识库"
            extra={
              <Icon
                title="清空本地索引"
                icon={Trash2}
                disabled={!entries.length || !!working}
                action={() => act(() => remove(entries))}
              />
            }
          >
            <div class="line search-local">
              <input
                type="search"
                aria-label="检索本地文献"
                placeholder="检索原文或输入问题"
                value={query}
                onInput={(e) => {
                  Q(e.currentTarget.value);
                  H(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.isComposing) search();
                }}
              />
              <Icon title="本地搜索" icon={Search} action={search} />
            </div>
            <div class="line">
              <button class="link" disabled={!!working || !ctx.refs.length} onClick={add}>
                <Plus size={15} />
                加入或更新索引
              </button>
              <span class="spacer" />
              {!!hits?.length && (
                <button class="desk-primary" onClick={() => ask(query.trim())}>
                  <ArrowUp size={14} />
                  基于结果提问
                </button>
              )}
            </div>
          </Section>
          {hits !== null ? (
            <Section
              title={`原文片段 · ${hits.length}`}
              extra={
                <button
                  class="link"
                  onClick={() => {
                    Q('');
                    H(null);
                  }}
                >
                  全部文献
                </button>
              }
            >
              {!hits.length && <small>未找到匹配片段</small>}
              {hits.map((p) => (
                <button
                  class="desk-row"
                  onClick={() =>
                    act(() =>
                      locateCitation(
                        { ...p.ref, fragments: { [`${p.n}#${p.fragment}`]: p.text } },
                        { doc: p.i, page: p.n, fragment: p.fragment },
                      ),
                    )
                  }
                >
                  <span>
                    <b class="truncate">{p.ref.title}</b>
                    <small>
                      第 {p.n} 页 · 片段 {p.fragment}
                    </small>
                    <span class="docTitle">{p.text}</span>
                  </span>
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </Section>
          ) : (
            <Section title="已索引文献" extra={<Library size={15} />}>
              {!entries.length && <small>暂无索引</small>}
              {entries.map((b) => (
                <div class="desk-row" key={bookId(b.ref)}>
                  <FileText size={16} />
                  <span>
                    <b class="docTitle">{b.ref.title}</b>
                    <small>
                      {b.ref.totalPages} 页 · {b.pages.length} 个片段
                    </small>
                  </span>
                  <Icon
                    title="从知识库移除"
                    icon={Trash2}
                    disabled={!!working}
                    action={() => act(() => remove([b]))}
                  />
                </div>
              ))}
            </Section>
          )}
        </>
      )}
    </main>
  );
}

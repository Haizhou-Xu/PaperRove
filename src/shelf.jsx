import { useEffect, useState, useRef } from 'preact/hooks';
import {
  Bookmark,
  ChevronLeft,
  Download,
  Upload,
  FolderInput,
  FolderPlus,
  Trash2,
  Pencil,
  ArrowUp,
  ArrowDown,
  GripVertical,
  BookOpen,
} from 'lucide-preact';
import {
  getMarks,
  onMarks,
  updateMarks,
  folders,
  reorder,
  folderName,
  backup,
  importMarks,
} from './bookmarks.js';
import { Icon } from './settings.jsx';
import { Select } from './select.jsx';
import { exportText } from './zotero.js';

export function useMarks() {
  const [items, set] = useState(getMarks);
  useEffect(() => {
    set(getMarks());
    return onMarks(set);
  }, []);
  return items;
}
export function Shelf({ win, items, back, open, act }) {
  const [query, Q] = useState(''),
    [folder, F] = useState('*'),
    drag = useRef();
  const paths = folders(items),
    filter = paths.includes(folder) || !folder ? folder : '*';
  const matches = items.filter(
    (b) =>
      (filter === '*' || b.folder === filter || (filter && b.folder.startsWith(filter + '/'))) &&
      (!query.trim() ||
        [b.title, b.text, b.folder, ...b.refs.map((r) => r.title)]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );
  const edit = (id, fields) =>
    updateMarks((all) => all.map((x) => (x.id === id ? { ...x, ...fields } : x)));
  const move = (a, b) => act(() => updateMarks((all) => reorder(all, a, b)));
  return (
    <section class="settings shelf">
      <header>
        <Icon title="返回" icon={ChevronLeft} action={back} />
        <b>我的书签</b>
        <small>{items.length}</small>
        <span class="spacer" />
        <Icon
          title="导入 JSON 书签"
          icon={Upload}
          action={() => act(() => importMarks(win), '已导入书签')}
        />
        <Icon
          title="导出全部书签"
          icon={Download}
          disabled={!items.length}
          action={() =>
            act(
              () =>
                exportText(win, 'PaperRove-bookmarks', JSON.stringify(backup(items), null, 2), 'json'),
              '已导出书签',
            )
          }
        />
      </header>
      <div class="shelf-filters">
        <input
          type="search"
          value={query}
          aria-label="搜索书签"
          placeholder="搜索标题、文献或原文"
          onInput={(e) => Q(e.currentTarget.value)}
        />
        <div class="line">
          <Select
            label="书签文件夹"
            value={filter}
            options={[
              ['*', '全部书签'],
              ['', '未分组'],
              ...paths.map((p) => [p, p.split('/').join(' › ')]),
            ]}
            onChange={F}
          />
          {filter !== '*' && filter !== '' && (
            <Icon
              title="重命名文件夹"
              icon={FolderInput}
              action={() =>
                act(async () => {
                  const next = folderName(win.prompt('文件夹路径（以 / 分层）', filter));
                  if (!next || next === filter) return;
                  await updateMarks((all) =>
                    all.map((b) =>
                      b.folder === filter || b.folder.startsWith(filter + '/')
                        ? { ...b, folder: folderName(next + b.folder.slice(filter.length)) }
                        : b,
                    ),
                  );
                  F(next);
                })
              }
            />
          )}
        </div>
      </div>
      <main class="scroll shelf-list">
        {!matches.length && (
          <div class="empty-shelf">
            <Bookmark size={22} />
            <small>{items.length ? '没有匹配的书签' : '暂无书签'}</small>
          </div>
        )}
        {matches.map((b, i) => (
          <div
            key={b.id}
            class="shelf-item"
            onDragOver={(e) => {
              if (drag.current) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag.current) move(drag.current, b.id);
              drag.current = null;
            }}
          >
            <div class="line">
              <span
                draggable="true"
                class="grip"
                title="拖动排序"
                onDragStart={(e) => {
                  drag.current = b.id;
                  e.dataTransfer.setData('text/plain', b.id);
                }}
                onDragEnd={() => (drag.current = null)}
              >
                <GripVertical size={15} />
              </span>
              <small class="truncate">{b.folder || '未分组'}</small>
              <span class="spacer" />
              <small>{new Date(b.saved).toLocaleDateString()}</small>
            </div>
            <button class="shelf-open" onClick={() => act(() => open(b))}>
              <b>{b.title}</b>
              <span class="docTitle">{b.refs[0]?.title || b.text.slice(0, 100)}</span>
            </button>
            <div class="line">
              <button class="link" onClick={() => act(() => open(b))}>
                <BookOpen size={14} />
                {b.progress ? `已读 ${Math.round(b.progress * 100)}%` : '独立阅读'}
              </button>
              <span class="spacer" />
              <Icon
                title="上移"
                icon={ArrowUp}
                disabled={!i}
                action={() => move(b.id, matches[i - 1].id)}
              />
              <Icon
                title="下移"
                icon={ArrowDown}
                disabled={i === matches.length - 1}
                action={() => move(b.id, matches[i + 1].id)}
              />
              <Icon
                title="修改标题"
                icon={Pencil}
                action={() =>
                  act(() => {
                    const title = win.prompt('书签标题', b.title)?.trim().slice(0, 180);
                    if (title) return edit(b.id, { title });
                  })
                }
              />
              <Icon
                title="新建或移动至文件夹"
                icon={FolderPlus}
                action={() =>
                  act(() => {
                    const name = win.prompt('文件夹路径（如 方法/生存分析，留空移回未分组）', b.folder);
                    if (name != null) return edit(b.id, { folder: folderName(name) });
                  })
                }
              />
              <Icon
                title="删除书签"
                icon={Trash2}
                action={() =>
                  act(() => {
                    if (win.confirm(`删除书签「${b.title}」？`))
                      return updateMarks((all) => all.filter((x) => x.id !== b.id));
                  })
                }
              />
            </div>
          </div>
        ))}
      </main>
    </section>
  );
}

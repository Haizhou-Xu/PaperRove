import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Check, ChevronDown, Search } from 'lucide-preact';

// Zotero chrome windows don't reliably open native select popups in a shadow root.
export function Select({
  value,
  options,
  onChange,
  label,
  cls = '',
  placeholder,
  searchable = false,
  disabled = false,
  openOnMount = false,
  onOpen,
  action,
  actionLabel,
}) {
  const entries = Array.isArray(options) ? options : Object.entries(options);
  const selected = String(value);
  const display = entries.find(([id]) => id === selected)?.[1] || placeholder || label;
  const [open, setOpen] = useState(openOnMount),
    [query, setQuery] = useState(''),
    [cursor, setCursor] = useState(-1);
  const button = useRef(),
    panel = useRef(),
    list = useRef(),
    search = useRef(),
    id = useId();
  const filter = query.trim().toLowerCase();
  const visible = filter
    ? entries.filter(([, text, alias]) => `${text} ${alias || ''}`.toLowerCase().includes(filter))
    : entries;
  const active =
    cursor >= 0 && cursor < visible.length
      ? cursor
      : Math.max(
          0,
          visible.findIndex(([key]) => key === selected),
        );

  function close(focus = true) {
    setOpen(false);
    setQuery('');
    setCursor(-1);
    if (focus) button.current?.focus({ preventScroll: true });
  }
  function choose(key) {
    close();
    onChange(key);
  }
  function show() {
    if (!disabled) {
      onOpen?.();
      setOpen(true);
    }
  }
  function keys(e) {
    if (e.isComposing) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === 'Tab') {
      close(false);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter') {
      if (visible[active]) choose(visible[active][0]);
    } else if (visible.length)
      setCursor((active + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length);
  }
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = button.current,
      box = panel.current,
      lens = trigger.closest('.lens');
    const doc = trigger.ownerDocument,
      win = doc.defaultView,
      form = trigger.closest('.form');
    if (openOnMount && form) {
      const b = trigger.getBoundingClientRect(),
        r = form.getBoundingClientRect();
      if (b.bottom > r.bottom || b.top < r.top) form.scrollTop += b.top - r.top - 20;
    }
    // The panel is positioned relative to .lens, outside the scrolling form's clipping area.
    function place() {
      const a = trigger.getBoundingClientRect(),
        r = lens.getBoundingClientRect();
      const free = lens.classList.contains('floating') && !form;
      const above = a.top - Math.max(0, free ? 0 : r.top) - 10;
      const below = Math.min(win.innerHeight, free ? win.innerHeight : r.bottom) - a.bottom - 10;
      const upward =
        below < Math.min(260, entries.length * 32 + (searchable ? 48 : 12)) && above > below;
      const width = Math.min(r.width - 20, Math.max(a.width, searchable ? 310 : 175));
      const left = Math.max(8, Math.min(a.left - r.left, r.width - width - 10));
      Object.assign(box.style, {
        width: width + 'px',
        left: left + 'px',
        maxHeight: Math.max(70, Math.min(310, upward ? above : below)) + 'px',
        top: upward ? 'auto' : a.bottom - r.top + 4 + 'px',
        bottom: upward ? r.bottom - a.top + 4 + 'px' : 'auto',
      });
    }
    const outside = (e) => {
      const path = e.composedPath();
      if (!path.includes(trigger) && !path.includes(box)) close(false);
    };
    const dismiss = () => close(false);
    place();
    (search.current || trigger).focus({ preventScroll: true });
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('click', outside, true);
    win.addEventListener('resize', place);
    win.addEventListener('blur', dismiss);
    form?.addEventListener('scroll', place);
    return () => {
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('click', outside, true);
      win.removeEventListener('resize', place);
      win.removeEventListener('blur', dismiss);
      form?.removeEventListener('scroll', place);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const el = list.current?.children[active];
    if (!el) return;
    const a = el.getBoundingClientRect(),
      r = list.current.getBoundingClientRect();
    if (a.top < r.top) list.current.scrollTop += a.top - r.top;
    else if (a.bottom > r.bottom) list.current.scrollTop += a.bottom - r.bottom;
  }, [active, open, query]);
  return (
    <>
      <button
        type="button"
        ref={button}
        class={'choice ' + cls}
        aria-label={label}
        title={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={keys}
      >
        <span class="truncate">{display}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div ref={panel} class="choice-menu">
          {searchable && (
            <div class="choice-find">
              <Search size={14} />
              <input
                type="search"
                aria-label="搜索模型"
                placeholder="搜索模型"
                value={query}
                ref={search}
                onKeyDown={keys}
                onInput={(e) => {
                  setQuery(e.currentTarget.value);
                  setCursor(0);
                }}
              />
            </div>
          )}
          <div class="scroll choice-list" id={id} role="listbox" aria-label={label} ref={list}>
            {visible.map(([key, text, alias], index) => (
              <button
                type="button"
                key={key}
                title={alias ? `${text} · ${alias}` : text}
                role="option"
                tabIndex={-1}
                aria-selected={key === selected}
                class={index === active ? 'pointed' : ''}
                onClick={() => choose(key)}
              >
                <span>{text}</span>
                {key === selected && <Check size={15} />}
              </button>
            ))}
            {!visible.length && <small>{query ? '没有匹配的模型' : '尚无模型'}</small>}
          </div>
          {action && (
            <button
              type="button"
              class="choice-action"
              onClick={() => {
                close(false);
                action();
              }}
            >
              {actionLabel}
            </button>
          )}
        </div>
      )}
    </>
  );
}

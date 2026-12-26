import { marked } from 'marked';
import { markdownSource } from './core.js';
import { citationParts, citationLabel, givenSource, invalidCitation } from './citations.js';

export const escapeHTML = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

// Only build links from the attachment keys captured by the plugin. Never trust model HTML or URLs.
export function noteHTML(text, links = [], refs = []) {
  const quotes = new Map();
  const plain = (str) =>
    citationParts(str)
      .map((hit) => {
        if (typeof hit === 'string') return escapeHTML(hit);
        const url = links[hit.doc - 1];
        if (!hit.page) return escapeHTML(hit.raw);
        const ref = refs[hit.doc - 1];
        if (ref?.sentPages && invalidCitation(ref, hit))
          return `〔${citationLabel(hit, true)} · ${invalidCitation(ref, hit)}〕`;
        if (hit.page > refs[hit.doc - 1]?.totalPages)
          return `〔${citationLabel(hit, true)} · 页码无效〕`;
        const quote = givenSource(refs[hit.doc - 1], hit);
        const id = `${hit.doc}:${hit.page}#${hit.fragment}`;
        const label = citationLabel(quote ? hit : { ...hit, fragment: null }, links.length > 1);
        if (!url || !/^zotero:\/\/open-pdf\/(library|groups\/\d+)\/items\/[A-Z0-9]{8}$/.test(url))
          return `〔${citationLabel(hit, true)} · 未定位〕`;
        const link = `<a href="${url}?page=${hit.page}">${label}</a>`;
        if (quote) quotes.set(id, { link, quote });
        return `〔${link}〕`;
      })
      .join('');
  function walk(tokens, depth = 0) {
    if (depth > 24) return '';
    return tokens
      .map((t) => {
        const inner = () => (t.tokens ? walk(t.tokens, depth + 1) : plain(t.text || ''));
        switch (t.type) {
          case 'space':
            return '';
          case 'heading': {
            const h = Math.min(4, Math.max(2, t.depth));
            return `<h${h}>${inner()}</h${h}>`;
          }
          case 'br':
            return '<br>';
          case 'paragraph':
            return `<p>${inner()}</p>`;
          case 'strong':
            return `<strong>${inner()}</strong>`;
          case 'em':
            return `<em>${inner()}</em>`;
          case 'blockquote':
            return `<blockquote>${inner()}</blockquote>`;
          case 'code':
            return `<pre>${escapeHTML(t.text)}</pre>`;
          case 'codespan':
            return `<code>${escapeHTML(t.text)}</code>`;
          case 'list': {
            const tag = t.ordered ? 'ol' : 'ul';
            const items = t.items.map((i) => `<li>${walk(i.tokens, depth + 1)}</li>`).join('');
            return `<${tag}>${items}</${tag}>`;
          }
          case 'table': {
            const row = (cells, tag) =>
              '<tr>' +
              cells.map((c) => `<${tag}><p>${walk(c.tokens, depth + 1)}</p></${tag}>`).join('') +
              '</tr>';
            return `<table><tbody>${row(t.header, 'th')}${t.rows.map((r) => row(r, 'td')).join('')}</tbody></table>`;
          }
          default:
            return inner();
        }
      })
      .join('');
  }
  try {
    const body = walk(marked.lexer(markdownSource(text), { gfm: true, breaks: true }));
    if (!quotes.size) return body;
    return (
      body +
      '<h3>引用原文</h3>' +
      [...quotes.values()]
        .map(({ link, quote }) => `<p>${link}</p><blockquote><p>${escapeHTML(quote)}</p></blockquote>`)
        .join('')
    );
  } catch {
    return `<p>${escapeHTML(text).replace(/\n/g, '<br>')}</p>`;
  }
}

export function noteBody(m, links, thread = false) {
  const heading = escapeHTML(m.commandName || '问答');
  const source = [m.source, m.model].filter(Boolean).map(escapeHTML).join(' · ');
  const question = m.question ? `<p><strong>问题：</strong>${escapeHTML(m.question)}</p>` : '';
  const quote = m.selection?.text
    ? `<blockquote><p>${escapeHTML(m.selection.text)}</p></blockquote>`
    : '';
  const papers = (m.refs || []).map((ref, i) => `[${i + 1}] ${escapeHTML(ref.title)}`).join('<br>');
  return (
    (thread ? `<h2>${heading}</h2>` : '') +
    (source ? `<p><em>${source}</em></p>` : '') +
    (papers && (thread || m.refs.length > 1) ? `<p>${papers}</p>` : '') +
    question +
    quote +
    noteHTML(m.text, links, m.refs)
  );
}

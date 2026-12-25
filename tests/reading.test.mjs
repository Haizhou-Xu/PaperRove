import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analysisPrompt,
  upgradeCommands,
  defaults,
  fullAnalysisParts,
  summarizeParts,
  markdownSource,
} from '../src/core.js';
import { pdfPages, locateCitation } from '../src/zotero.js';
import { noteHTML, noteBody } from '../src/notes.js';

test('analysis scope upgrades the old default but preserves deliberate short reading modes', () => {
  const c = defaults().commands.find((x) => x.id === 'analyze');
  assert.equal(c.mode, 'full');
  const legacy = { ...c, mode: 'first' };
  assert.equal(upgradeCommands([legacy])[0].mode, 'full');
  assert.equal(upgradeCommands([legacy], 1)[0].mode, 'first');
  assert.equal(upgradeCommands([{ ...legacy, mode: 'range' }])[0].mode, 'range');
  assert.equal(upgradeCommands([{ ...legacy, prompt: '仅预览文献前两页' }])[0].mode, 'first');
});
test('Markdown wrapper is unwrapped during output, after completion and in notes without unwrapping code', () => {
  const data = '```markdown\n## 概述\n- **结论**';
  assert.equal(markdownSource(data, true), '## 概述\n- **结论**');
  assert.equal(markdownSource(data + '\n```').trim(), markdownSource(data, true));
  assert.match(noteHTML(data + '\n```'), /<h2>概述<\/h2><ul>/);
  for (const code of ['```js\nvar x=1\n```', data + '\n```\n后续正文', '## 正文\n```md\ncode\n```'])
    assert.equal(markdownSource(code), code);
});
test('full analysis uses every character on all 20 pages including an oversized page', async () => {
  const pages = Array.from({ length: 20 }, (_, i) => ({
    i: 1,
    n: i + 1,
    text: `start${i}` + '论文'.repeat(i === 6 ? 3400 : 325) + `end${i}`,
  }));
  const parts = fullAnalysisParts(pages, 2400);
  const sent = [];
  const result = await summarizeParts(
    parts,
    10000,
    '分析文献',
    async (text, prompt, i) => {
      sent.push(text);
      return `证据 ${i}`;
    },
    {},
  );
  assert.deepEqual(sent, parts);
  assert(parts.every((p) => p.length <= 2400));
  assert.equal(sent.join('').replace(/\[1:\d+\] |\n\n/g, ''), pages.map((p) => p.text).join(''));
  assert(result.text.includes('证据 ' + (parts.length - 1)));
  assert(!result.shortened);
});
test('cancel between parts stops subsequent requests', async () => {
  let called = 0;
  const controller = new AbortController();
  await assert.rejects(
    summarizeParts(
      ['a', 'b'],
      3000,
      'task',
      async () => {
        called++;
        controller.abort();
        return 'a';
      },
      controller.signal,
    ),
    /已停止/,
  );
  assert.equal(called, 1);
});

test('analyze migration preserves custom prompts and selected material scope', () => {
  const prev = {
    id: 'analyze',
    mode: 'full',
    prompt: '概括这篇文章的研究动机、实际贡献和关键证据，并列出三个适合继续追问的问题。',
  };
  const custom = { ...prev, prompt: '阅读后提出两点质疑。' };
  assert.deepEqual(upgradeCommands([prev, custom]), [{ ...prev, prompt: analysisPrompt }, custom]);
});
test('selective extraction skips unrequested pages and retains blank-page numbering', async (t) => {
  globalThis.Zotero = {
    PDFWorker: {
      getFullText: async (id, max) => {
        assert.equal(id, 7);
        assert.equal(max, 4);
        return { text: 'a\f\fc\fd', extractedPages: 4 };
      },
    },
  };
  t.after(() => delete globalThis.Zotero);
  assert.deepEqual(await pdfPages({ id: 7 }, [1, 4], { aborted: false }), [
    { n: 1, text: 'a' },
    { n: 4, text: 'd' },
  ]);
  await assert.rejects(pdfPages({ id: 7 }, [1, 2], { aborted: true }), /已停止/);
});
test('without page boundaries a single-page request cannot return mixed text', async (t) => {
  globalThis.Zotero = {
    Reader: { _readers: [] },
    PDFWorker: { getFullText: async () => ({ text: 'mixed', extractedPages: 3 }) },
  };
  t.after(() => delete globalThis.Zotero);
  await assert.rejects(pdfPages({ id: 1 }, [3], {}), /按页取字/);
});
test('reader character fallback works if PDF worker unavailable', async (t) => {
  globalThis.Components = { utils: { cloneInto: (x) => x } };
  const pdfDocument = {
    numPages: 3,
    getPageData: async ({ pageIndex }) => ({
      chars: [{ c: String(pageIndex + 1), spaceAfter: true }, { c: 'page' }],
    }),
  };
  globalThis.Zotero = {
    Reader: {
      _readers: [
        {
          itemID: 1,
          _internalReader: {
            _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument } } },
          },
        },
      ],
    },
    PDFWorker: {
      getFullText: async () => {
        throw Error('test');
      },
    },
  };
  t.after(() => {
    delete globalThis.Zotero;
    delete globalThis.Components;
  });
  assert.deepEqual(await pdfPages({ id: 1 }, [2], {}), [{ text: '2 page', n: 2 }]);
});
test('cross-page citations open the target before highlighting without reselecting the active tab', async (t) => {
  const jumps = [];
  const pdfDocument = {
    numPages: 20,
    getPageData: async () => ({
      chars: Array.from('evidence', (c, i) => ({ c, inlineRect: [i, 0, i + 1, 1] })),
      viewBox: [0, 0, 100, 100],
    }),
  };
  const app = { pdfDocument, pdfViewer: { currentPageNumber: 1 } };
  const reader = {
    itemID: 7,
    tabID: 'selected',
    _window: { focus() {}, Zotero_Tabs: { selectedID: 'selected', select: () => assert.fail() } },
    _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: app } } },
    navigate: async (jump) => jumps.push(jump),
  };
  globalThis.Components = { utils: { cloneInto: (value) => value } };
  globalThis.Zotero = {
    Reader: { _readers: [reader] },
    Items: { getByLibraryAndKey: () => ({ id: 7, isPDFAttachment: () => true }) },
  };
  t.after(() => {
    delete globalThis.Components;
    delete globalThis.Zotero;
  });
  const ref = { library: 1, pdf: 'FIXTURE1', fragments: { '2#1': 'evidence' } };
  const result = await locateCitation(ref, { page: 2, fragment: 1 });
  assert.equal(result.matched, true);
  assert.deepEqual(jumps[0], { pageIndex: 1 });
  assert.equal(jumps[1].position.pageIndex, 1);
  await locateCitation(ref, { page: 5 });
  assert.deepEqual(jumps[2], { pageIndex: 4 });
});

test('notes keep safe formatting and only locally constructed links', () => {
  const html = noteHTML(
    '## 主题\n- **evidence** [1:2]\n- [external](https://bad.invalid)\n\n<img src=x onerror=bad>\n\n|a|b|\n|---|---|\n|1|2|',
    ['zotero://open-pdf/library/items/ABCD2345'],
  );
  for (const token of ['<h2>', '<ul>', '<strong>evidence</strong>', '?page=2', '<table>'])
    assert.ok(html.includes(token), token);
  assert(!html.includes('<img') && !html.includes('https://'));
  assert(
    !noteBody({ text: '[1:9]', commandName: '<cmd>', refs: [{ title: '<script>' }] }, [
      'javascript:evil',
    ]).includes('<script>'),
  );
});

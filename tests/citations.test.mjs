import test from 'node:test';
import assert from 'node:assert/strict';
import {
  citationParts,
  citationLabel,
  indexedPages,
  citedRefs,
  indexSent,
  givenSource,
  spans,
} from '../src/citations.js';
import { pack, fullAnalysisParts, makeMessages, defaults } from '../src/core.js';
import { noteHTML } from '../src/notes.js';

const parsed = (text) =>
  citationParts(text)
    .filter((x) => typeof x !== 'string')
    .map((x) => [x.doc, x.page, x.fragment]);
test('adjacent references and alternative dash glyphs keep the two source pages separate', () => {
  assert.deepEqual(parsed('输入。[1:5][1:15]'), [
    [1, 5, null],
    [1, 15, null],
  ]);
  for (const dash of ['-', '–', '—', '−', '至', '~'])
    assert.deepEqual(parsed(`[1:12${dash}13]`), [
      [1, 12, null],
      [1, 13, null],
    ]);
  assert.deepEqual(parsed('【1：5，15； 2 : 4 # 7】'), [
    [1, 5, null],
    [1, 15, null],
    [2, 4, 7],
  ]);
  assert.deepEqual(parsed('[1:4-6,2:9]'), [
    [1, 4, null],
    [1, 5, null],
    [1, 6, null],
    [2, 9, null],
  ]);
  assert.equal(citationLabel({ doc: 2, page: 8, fragment: 5 }, true), '文献 2 · 第 8 页 · 片段 5');
});
test('invalid and excessive ranges never invent clickable pages', () => {
  for (const s of ['[1:3-2]', '[1:0]', '[0:2]', '[1:1–8000]', '[1:2#0]', '[2026]', '[3-5]', '[1:2-]'])
    assert.deepEqual(citationParts(s), [s]);
});
test('all requested source spans are retained during processing but only cited ones persist', () => {
  const pages = indexedPages([
    { i: 1, n: 5, text: 'Measurements. '.repeat(60) },
    { i: 2, n: 5, text: 'other' },
  ]);
  assert(pages.length > 3);
  assert.equal(pages.at(-1).fragment, 1);
  const refs = [{ pdf: 'K1' }, { pdf: 'K2' }];
  indexSent(refs, pages);
  const text = fullAnalysisParts(pages, 10000)[0];
  assert.match(text, /\[1:5#2\]/);
  const saved = citedRefs(refs, '测试 [1:5#2] [2:5#4]');
  assert.deepEqual(Object.keys(saved[0].fragments), ['5#2']);
  assert.deepEqual(saved[1].fragments, {});
  assert.equal(givenSource(saved[0], { page: 5, fragment: 2 }), pages[1].text);
  assert(!givenSource(saved[0], { page: 5, fragment: 1 }));
  assert(!givenSource(saved[0], { page: 5 }));
  assert.equal(spans('论文'.repeat(660)).join(''), '论文'.repeat(660));
  assert.match(makeMessages(defaults(), [], '测试', { text })[0].content, /片段号/);
});
test('unsubmitted search results do not count as evidence', () => {
  const sent = [];
  const pages = indexedPages(
    Array.from({ length: 20 }, (_, i) => ({ i: 1, n: i + 1, text: 'Page ' + (i + 1) })),
  );
  const result = pack(pages, 10000, 'Page', true, sent);
  assert.equal(sent.length, 12);
  assert(result.shortened);
  assert(!result.text.includes('[1:13#1]'));
});
test('Zotero note links ranges and quotes from the original numbered passage', () => {
  const url = 'zotero://open-pdf/library/items/ABCD2345';
  const out = noteHTML(
    '测试 [1:5][1:15] 和 [1:12–13] [1:2#1] `示例 [1:9]`',
    [url],
    [{ fragments: { '2#1': 'A <span> & a number.' } }],
  );
  for (const n of [2, 5, 12, 13, 15]) assert(out.includes(`?page=${n}"`));
  assert(!out.includes('?page=9'));
  assert.match(out, /引用原文/);
  assert(out.includes('A &lt;span&gt; &amp; a number.'));
});

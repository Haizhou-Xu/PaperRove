export const sections = {
  skim: ['研究问题', '核心发现', '是否值得精读'],
  deepread: ['研究问题与缺口', '核心方法', '实验与结果', '局限与后续问题'],
  methods: ['数据准备', '模型结构', '训练和推理', '复现清单'],
  novelty: ['已有工作', '本文增量', '支持证据', '创新边界', '待验证差异'],
  validation: ['实验设计', '数据与偏差', '对照和消融', '证据矩阵'],
  reviewer: ['研究贡献', '主要问题', '次要问题', '建议实验'],
  ideas: ['证据缺口', '可检验假设', '最小实验', '评价指标', '可能反例'],
  slides: ['研究背景', '问题定义', '方法概览', '关键模块', '实验设计', '核心结果', '局限', '讨论问题'],
};
export function researchTask(id, focus = '') {
  const titles = sections[id];
  if (!titles) return '';
  return `以 Markdown 二级标题组织：${titles.join('、')}。每节注明可核对的证据，原文没有的部分写“未报告”。标注图表时沿用原文 Figure 1、Table 2 等编号，不要自行编号。${focus ? '特别关注：' + focus : ''}`;
}
export function mediaParts(text) {
  const out = [];
  let pos = 0;
  for (const m of text.matchAll(
    /(?:\b(fig(?:ure)?|table)\.?\s*|([图表])\s*)(S?\d{1,4}(?:\.\d+)?[a-z]?)(?![\w%％])/gi,
  )) {
    if (!m[1] && /[制绘地报填代列]/.test(text[m.index - 1] || '')) continue;
    if (m.index > pos) out.push(text.slice(pos, m.index));
    out.push({
      kind: m[1]?.toLowerCase() === 'table' || m[2] === '表' ? 'table' : 'figure',
      number: m[3].toLowerCase(),
      label: m[0],
    });
    pos = m.index + m[0].length;
  }
  if (pos < text.length) out.push(text.slice(pos));
  return out;
}
export function mediaIndex(pages) {
  const rows = [],
    seen = new Set();
  for (const { text, n } of pages) {
    if (!n) continue;
    const add = (x, caption) => {
      const key = x.kind + ':' + x.number + ':' + n;
      if (!seen.has(key)) {
        seen.add(key);
        rows.push({ ...x, page: n, caption: caption.trim().slice(0, 145) });
      }
    };
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim();
      if (/^(?:fig(?:ure)?\.?|table|图|表)\s*S?\d/i.test(s)) {
        const hit = mediaParts(s)[0];
        if (
          hit?.kind &&
          !/^\s*(?:shows?|illustrates?|presents?|depicts?|summari[sz]es?|给出|展示|显示|所示)\b/i.test(
            s.slice(hit.label.length),
          )
        )
          add(hit, s);
      }
      const eq = s.match(/[（(]\s*(\d{1,4}(?:\.\d{1,3})?[a-z]?)\s*[)）]\s*$/i);
      if (eq && (!eq.index || /[=∑±≈≥≤∫∏∝→≠×+∂∇∞∈−≡√]/.test(s)))
        add({ kind: 'equation', number: eq[1].toLowerCase(), label: `式（${eq[1]}）` }, s);
    }
  }
  return rows;
}
export function symbolMatches(pages, symbol) {
  if (!symbol || symbol.length > 32) return [];
  const term = symbol.normalize('NFKC'),
    found = [];
  for (const { n, text } of pages) {
    if (!n) continue;
    for (const line of text.normalize('NFKC').split(/[\n。]|(?<=[.!?])\s+/)) {
      let start = 0,
        at;
      while ((at = line.indexOf(term, start)) >= 0) {
        start = at + term.length;
        if (/[a-zA-Z]/.test(line[at - 1] || '') || /[a-zA-Z]/.test(line[start] || '')) continue;
        const caption = line.slice(Math.max(0, at - 85), at + 150).trim();
        found.push({
          page: n,
          caption,
          score:
            /where|represents?|denot|defined|refers to|stands for|is the|其中|表示|代表|定义|指的是/i.test(
              caption,
            )
              ? 1
              : 0,
        });
        break;
      }
      if (found.length >= 500) break;
    }
    if (found.length >= 500) break;
  }
  return found.sort((a, b) => b.score - a.score).slice(0, 30);
}
export function csv(rows) {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            const raw = String(cell ?? '');
            const safe =
              typeof cell !== 'number' && /^(?:\s*[=+@-]|[\t\r\n])/.test(raw) ? "'" + raw : raw;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n')
  );
}
export function verdict(text) {
  const m = text.trim().match(/^(部分支持|支持|矛盾|无法判断)\s*[:：]\s*([\s\S]{1,1200})$/);
  return m ? { label: m[1], reason: m[2] } : { label: '无法判断', reason: '未取得符合要求的核验结果。' };
}

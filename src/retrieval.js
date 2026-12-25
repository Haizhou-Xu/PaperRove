// Expand frequent reading intents locally, without sending a separate translation request.
const concepts = [
  [/局限|不足|缺点|限制|弱点/, ['limitation', 'weakness', 'shortcoming', 'drawback', 'constraint']],
  [/未来|后续工作|改进方向/, ['future work', 'future research', 'further research']],
  [
    /研究问题|解决.{0,5}问题|研究.{0,4}什么|研究目的|研究目标/,
    ['objective', 'research question', 'we aim', 'we address', 'challenge', 'abstract'],
  ],
  [/动机|背景|研究空白/, ['motivation', 'background', 'research gap', 'introduction']],
  [/贡献|创新|新颖/, ['contribution', 'novel', 'we propose', 'proposed']],
  [/方法|框架|架构|流程/, ['method', 'framework', 'architecture', 'pipeline']],
  [/消融/, ['ablation', 'ablated', 'component analysis']],
  [/基线|对比方法|对照组/, ['baseline', 'comparison', 'control group']],
  [/数据集|样本|队列/, ['dataset', 'data set', 'cohort', 'sample size', 'participants']],
  [/划分|数据泄漏/, ['split', 'partition', 'data leakage', 'training set', 'test set']],
  [/交叉验证|外部验证|泛化/, ['cross-validation', 'external validation', 'generaliz']],
  [/指标|如何评估/, ['metric', 'accuracy', 'performance', 'c-index', 'auc']],
  [/结果|结论|发现/, ['result', 'conclusion', 'finding', 'discussion']],
  [/显著性|置信区间/, ['significance', 'confidence interval', 'p-value']],
  [/损失函数|目标函数/, ['loss function', 'objective function', 'training objective']],
  [/代码|复现|开源/, ['code availability', 'implementation', 'github', 'reproducib']],
  [/生存分析|生存预测|预后/, ['survival', 'prognos', 'hazard ratio']],
  [/多模态|融合/, ['multimodal', 'multi-modal', 'fusion']],
  [/病理|切片/, ['pathology', 'histopatholog', 'whole slide', 'wsi']],
  [/可解释|解释性/, ['interpretab', 'explainab']],
];
const translations = [
  ['limitations?', '局限 不足 限制'],
  ['ablation', '消融'],
  ['dataset|cohort', '数据集 队列'],
  ['method|architecture', '方法 架构'],
  ['survival', '生存 预后'],
  ['multimodal', '多模态 融合'],
  ['baseline', '基线 对照'],
  ['validation', '验证'],
  ['result|finding', '结果 发现'],
  ['conclusion', '结论'],
  ['training', '训练'],
  ['contribution|novelty', '贡献 创新'],
  ['accuracy', '准确率'],
  ['pathology', '病理'],
  ['interpretability', '可解释性'],
].map(([pattern, words]) => [new RegExp(`\\b(?:${pattern})s?\\b`), words.split(' ')]);

function termsFor(query) {
  const terms = new Map();
  function add(term, weight) {
    if (terms.size < 64 && !terms.has(term)) terms.set(term, weight);
  }
  const [question, ...history] = query.toLowerCase().split('\n');
  for (const [pattern, words] of [...concepts, ...translations])
    if (pattern.test(question)) {
      for (const word of words) add(word, 2);
    }
  function tokens(text, weight) {
    for (const token of text.match(/[a-z0-9][a-z0-9-]+|[\u3400-\u9fff]{2,}/g) || []) {
      if (/^[a-z0-9]/.test(token)) {
        if (
          !/^(the|and|or|of|are|an|what|where|which|how|in|to|this|paper|is|on|for|does|study)$/.test(
            token,
          )
        )
          add(token, weight);
      } else {
        for (let j = 0; j + 1 < token.length && terms.size < 64; j++) {
          const pair = token.slice(j, j + 2);
          if (!/^(这篇|论文|本文|哪些|什么|如何|研究|是不|的是|有哪|是什|请问)$/.test(pair))
            add(pair, weight);
        }
      }
    }
  }
  tokens(question, 1);
  tokens(history.join(' '), 0.12);
  return terms;
}

export function retrieve(pages, query, limit, matchesOnly = false) {
  const docs = pages.map((x, index) => ({ x, index, t: x.text.toLowerCase(), score: 0, direct: false }));
  for (const [term, weight] of termsFor(query)) {
    let count = 0;
    const hits = docs.map(({ t }) => {
      const n = t.split(term).length - 1;
      if (n) count++;
      return n;
    });
    const idf = Math.log(1 + (docs.length - count + 0.5) / (count + 0.5));
    docs.forEach((d, i) => {
      if (weight >= 1 && hits[i]) d.direct = true;
      d.score += (weight * idf * hits[i]) / (hits[i] + 0.5 + d.t.length / 4000);
    });
  }
  const hits = docs.filter((d) => d.score > 0).sort((a, b) => b.score - a.score);
  const primary = hits.filter((d) => d.direct);
  if (matchesOnly) return { pages: hits.slice(0, limit).map((d) => d.x), matched: hits.length };
  const selected = new Set(primary.slice(0, limit));
  // Include context around a short section heading, never mixing documents.
  for (const hit of primary) {
    if (selected.size >= limit) break;
    for (const index of [hit.index + 1, hit.index - 1]) {
      const other = docs[index];
      if (
        other &&
        selected.size < limit &&
        hit.x.n &&
        other.x.i === hit.x.i &&
        Math.abs(other.x.n - hit.x.n) <= 1
      )
        selected.add(other);
    }
  }
  for (const hit of hits) {
    if (selected.size >= limit) break;
    selected.add(hit);
  }
  if (selected.size < limit) {
    const rest = docs.filter((d) => !selected.has(d));
    const n = Math.min(limit - selected.size, rest.length);
    for (let j = 0; j < n; j++)
      selected.add(rest[Math.round((j * (rest.length - 1)) / Math.max(1, n - 1))]);
  }
  return { pages: [...selected].map((d) => d.x), matched: hits.length };
}

export function rank(pages, query) {
  return retrieve(pages, query, pages.length).pages;
}

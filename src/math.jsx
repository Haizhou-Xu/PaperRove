import { useLayoutEffect, useRef } from 'preact/hooks';
import { Marked } from 'marked';
import katex from 'katex';
const grammar = {
  name: 'formula',
  level: 'inline',
  start(src) {
    return src.search(/\$|\\[\[(]/);
  },
  tokenizer(src) {
    const match = src.match(
      /^(?:\$\$([\s\S]{1,4096}?)\$\$|\\\[([\s\S]{1,4096}?)\\\]|\\\(([^\n]{1,2048}?)\\\)|\$(?![\s$])([^$\n]{1,2048}?)\$(?!\d))/,
    );
    if (match)
      return {
        type: 'formula',
        raw: match[0],
        text: match.slice(1).find(Boolean),
        block: !!(match[1] || match[2]),
      };
  },
};
const parser = new Marked({ gfm: true, breaks: true, extensions: [grammar] });
export const tokens = (text) => parser.lexer(text);
export function Formula({ token }) {
  const node = useRef();
  useLayoutEffect(() => {
    const root = node.current;
    try {
      const output = katex.renderToString(token.text, {
        output: 'mathml',
        trust: false,
        strict: 'ignore',
        throwOnError: true,
        maxExpand: 300,
        maxSize: 12,
        displayMode: token.block,
      });
      const xml = new DOMParser().parseFromString(output, 'application/xml');
      const math = xml.querySelector('math');
      if (!math) throw Error();
      for (const n of [math, ...math.querySelectorAll('*')]) {
        if (
          n.namespaceURI !== 'http://www.w3.org/1998/Math/MathML' ||
          !/^m[a-z]+$|^semantics$|^annotation$/.test(n.localName)
        )
          throw Error();
        for (const a of [...n.attributes])
          if (/href|src|style|^on/i.test(a.name)) n.removeAttribute(a.name);
      }
      root.replaceChildren(root.ownerDocument.importNode(math, true));
    } catch {
      root.textContent = token.raw;
    }
  }, [token.raw]);
  return <span ref={node} class={token.block ? 'equation' : 'math-inline'} title={token.text} />;
}

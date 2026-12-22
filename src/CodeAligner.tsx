import { memo, useEffect, useMemo, useRef } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-python';
import type { ContextAnchor, Neuron3DNode } from './model';

const CodeAligner = memo(function CodeAligner({ node, anchor }: { node: Neuron3DNode; anchor?: ContextAnchor }) {
  const target = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const code = node.code;
  const snippet = anchor?.codeSnippet;
  const start = snippet ? (anchor.codeLineRange?.[0] ?? 1) : code?.firstLine ?? 1;
  const highlighted = useMemo(() => (snippet ?? code?.source ?? '').split(/\r?\n/).map((text) =>
    Prism.highlight(text, Prism.languages[code?.language ?? 'python'], code?.language ?? 'python')), [code, snippet]);
  const range = anchor?.codeLineRange;
  useEffect(() => {
    const body = scroller.current;
    const line = target.current;
    if (line && body) {
      const top = line.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
      body.scrollTop = Math.max(0, top - body.clientHeight * 0.28);
    }
  }, [range, start]);
  if (!code && !snippet) return <p className="annotation">这篇论文还没有录入可对齐的源代码。</p>;

  return <div>
    <div className="code-meta"><span>{code?.language ?? 'python'} · 教学实现</span>
      {code?.sourceUrl && <a href={code.sourceUrl} target="_blank" rel="noreferrer">参考项目 ↗</a>}
    </div>
    <div className="code-list" ref={scroller} tabIndex={0} aria-label="关联代码">
      {highlighted.map((html, i) => {
        const number = start + i;
        const marked = Boolean(range && number >= range[0] && number <= range[1]);
        return <div key={number} className={`code-line ${marked ? 'is-marked' : ''}`}
          data-line={number} ref={number === range?.[0] ? target : undefined}>
          <span aria-hidden="true">{number}</span><code dangerouslySetInnerHTML={{ __html: html || ' ' }} />
        </div>;
      })}
    </div>
    {range && <p className="annotation">已定位第 {range[0]}–{range[1]} 行</p>}
    {code?.note && <aside className="engineering-note"><strong>工程提示</strong><p>{code.note}</p></aside>}
  </div>;
});

export default CodeAligner;

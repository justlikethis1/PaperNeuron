import { createContext, memo, useContext, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import { SKIP, visit } from 'unist-util-visit';
import type { Root } from 'hast';
import type { ContextAnchor } from './model';
import 'katex/dist/katex.min.css';

type FormulaControls = {
  anchors: ContextAnchor[];
  render: (anchor: ContextAnchor) => ReactNode;
  inspect?: (anchor: ContextAnchor) => void;
};
export const FormulaContext = createContext<FormulaControls>({ anchors: [], render: () => null });

function markFormulaBlocks() {
  return (tree: Root) => {
    let order = 0;
    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'pre' || index === undefined || !parent) return;
      const code = node.children[0];
      if (code?.type !== 'element' || code.tagName !== 'code' || !Array.isArray(code.properties.className) ||
        !code.properties.className.includes('math-display')) return;
      parent.children[index] = {
        type: 'element', tagName: 'div', properties: { 'data-formula-order': order++ }, children: [node],
      };
      return SKIP;
    });
  };
}

function FormulaBlock({ node, children, ...props }: React.ComponentProps<'div'> & { node?: import('hast').Element }) {
  const { anchors, render, inspect } = useContext(FormulaContext);
  const index = node?.properties['data-formula-order'];
  const anchor = typeof index === 'number' ? anchors[index] : undefined;
  if (!anchor) return <div {...props}>{children}</div>;
  return <div className="formula-block" id={anchor.id} tabIndex={-1}>
    <div className="formula-typeset" onPointerEnter={() => inspect?.(anchor)}
      onClick={() => { if (window.getSelection()?.isCollapsed) inspect?.(anchor); }}>{children}</div>
    {render(anchor)}
  </div>;
}

const components: Components = {
  div: FormulaBlock,
  img: ({ alt, src }) => src && isEmbeddedImage(src) ? <img src={src} alt={alt ?? ''} loading="lazy" /> :
    <span className="annotation">{alt || '图像'}（外部图像未自动加载）</span>,
};

function isEmbeddedImage(url: string) {
  return /^data:image\/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/=]+$/.test(url);
}

function localImages(url: string, key: string) {
  return key === 'src' && isEmbeddedImage(url) ? url : defaultUrlTransform(url);
}

const katexOptions = { trust: false, maxExpand: 350, maxSize: 24 };

export const PaperMarkdown = memo(function PaperMarkdown({ markdown }: { markdown: string }) {
  return <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[markFormulaBlocks, [rehypeKatex, katexOptions]]}
    components={components} urlTransform={localImages} skipHtml>{markdown}</ReactMarkdown>;
});

export const MathText = memo(function MathText({ markdown }: { markdown: string }) {
  return <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[[rehypeKatex, katexOptions]]}
    components={components} skipHtml>{markdown}</ReactMarkdown>;
});

export function BlockMath({ latex }: { latex: string }) {
  return <div className="display-math"><MathText markdown={`$$\n${latex}\n$$`} /></div>;
}

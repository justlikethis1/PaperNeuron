import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { arxivUrl } from './arxiv-id';
import { errorText } from './errors';
import { Icon } from './Icon';
import { BlockMath, FormulaContext, PaperMarkdown } from './MathContent';
import { StudyCover, StudyReader, useStudy } from './StudyReader';
import { hasSource, onSourceRemoved } from './source-store';
import { families, synapseTypes, type ContextAnchor, type Endpoint, type Graph, type Neuron3DNode } from './model';

export const anchorMime = 'application/x-paperneuron-anchor';
const Sandbox = lazy(() => import('./Simulations').then(({ Sandbox }) => ({ default: Sandbox })));
const GeometryProbe = lazy(() => import('./Simulations').then(({ GeometryProbe }) => ({ default: GeometryProbe })));
const CodeAligner = lazy(() => import('./CodeAligner'));
type Tab = 'derive' | 'simulation' | 'code' | 'probe';
const tabs: { id: Tab; text: string; caption: string }[] = [
  { id: 'derive', text: '推导', caption: '数学推导' },
  { id: 'simulation', text: '沙盒', caption: '可视化沙盒' },
  { id: 'code', text: '代码', caption: '工程对齐' },
  { id: 'probe', text: '探针', caption: '几何与不确定性' },
];

type Props = {
  node: Neuron3DNode;
  network: Graph;
  onStudio: () => void;
  onConnect: (id: string) => void;
  onBarrage: (id: string) => void;
  active?: ContextAnchor;
  peer?: { label: string; anchor: ContextAnchor };
  draft?: Endpoint;
  jump?: Endpoint;
  onSelect: (id: string, anchor?: string) => void;
  onStudyProgress: (id: string, chapter: number) => Promise<void>;
  onClose: () => void;
  onEdit: (excerpt?: string) => void;
  onActivate: () => void;
  onLink: (endpoint: Endpoint) => void;
  onDrag: (endpoint?: Endpoint) => void;
  onSnap: (endpoint?: Endpoint) => void;
  onDrop: (source: Endpoint, target: Endpoint) => void;
  onIssue: (message: string) => void;
};

const Derivation = memo(function Derivation({ node, active, peer }: Pick<Props, 'node' | 'active' | 'peer'>) {
  const data = active?.unfolderData ?? node.unfolderData;
  const [equivalent, setEquivalent] = useState(false);
  const terms = active?.comparison;
  return <div className="derivation">
    <p className="eyebrow">01 / STEP-BY-STEP</p>
    <h3>{active?.description || '展开推导'}</h3>
    {!data && <p className="annotation">此锚点暂无推导笔记。可在 Markdown 的 YAML 元数据中补充推导步骤。</p>}
    {data?.steps.map((step, index) => <details className="derivation-step" key={step.stepTitle} open={index === 0 || undefined}>
      <summary><span className="step-badge">{String(index + 1).padStart(2, '0')}</span>{step.stepTitle}</summary>
      <div><BlockMath latex={step.latex} /><p>{step.explanation}</p></div>
    </details>)}
    {data?.equivalent && <>
      <button className="flat-button" aria-expanded={equivalent} onClick={() => setEquivalent(!equivalent)}>等价形式透视 {equivalent ? '−' : '+'}</button>
      {equivalent && <div className="equivalent"><strong>{data.equivalent.stepTitle}</strong><BlockMath latex={data.equivalent.latex} /><p>{data.equivalent.explanation}</p></div>}
    </>}
    {peer && <section className="term-comparison" aria-label="跨论文公式对比">
      <p className="eyebrow">COMPARE / {peer.label}</p>
      {peer.anchor.latexSource && <BlockMath latex={peer.anchor.latexSource} />}
      {terms && peer.anchor.comparison ? terms.map(({ role, latex }) => {
        const counterpart = peer.anchor.comparison?.find((term) => term.role === role);
        return <div className={`term-row ${counterpart ? 'is-analog' : ''}`} key={role}>
          <strong>{role}</strong><BlockMath latex={latex} />
          {counterpart ? <><span>{latex === counterpart.latex ? '=' : '↔'}</span><BlockMath latex={counterpart.latex} /></> : <span>无对应项</span>}
        </div>;
      }) : <p className="annotation">没有已标注的同构项；可直接并排比较两个公式。</p>}
    </section>}
  </div>;
});

function SourceBadge({ id }: { id: string }) {
  const [status, setStatus] = useState('');
  useEffect(() => {
    let checking = true;
    const missing = '原文已清除 · 请重新关联 PDF';
    const unsubscribe = onSourceRemoved(id, () => {
      checking = false;
      setStatus(missing);
    });
    void hasSource(id).then(found => {
      if (checking) setStatus(found ? '原文按页对照' : missing);
    }, issue => {
      if (checking) setStatus(`无法检查原文：${errorText(issue)}`);
    });
    return () => { checking = false; unsubscribe(); };
  }, [id]);
  return status ? <span className="annotation">{status}</span> : null;
}

export function Workshop({ node, active, peer, draft, jump, network, ...actions }: Props) {
  const [tab, setTab] = useState<Tab>('derive');
  const panel = useRef<HTMLElement>(null);
  const [full, setFull] = useState(false);
  const [locallyHovered, setLocallyHovered] = useState<ContextAnchor>();
  const [over, setOver] = useState<string>();
  const formulaAnchors = useMemo(() => node.anchors.filter((anchor) => anchor.type === 'formula'), [node.anchors]);
  const nonFormulaAnchors = node.anchors.filter((anchor) => anchor.type !== 'formula');
  const selected = active ?? formulaAnchors[0] ?? nonFormulaAnchors[0];
  const aligned = locallyHovered ?? selected;
  const ghost = node.type === 'ghost';
  const { study: builtIn, loading, error } = useStudy(node.type === 'paper' ? node.arxivId : undefined);
  const source = node.arxivId ? arxivUrl(node.arxivId) : node.doi ? `https://doi.org/${node.doi}` : node.paperUrl;
  const study = useMemo(() => node.sections?.length ? {
    question: `我的精读 · ${node.sections.length} 节${builtIn ? ' / 后附内置参考' : ''}`,
    source: source ?? '', chapters: [...node.sections, ...(builtIn?.chapters.map(c => ({ ...c, source: builtIn.source })) ?? [])],
  } : builtIn, [builtIn, node.sections, source]);
  const connections = useMemo(() => network.edges.filter(edge => edge.sourceNodeId === node.id ||
    edge.targetNodeId === node.id), [network.edges, node.id]);
  const [unsavedChapter, setUnsavedChapter] = useState<number>();
  const bookmark = unsavedChapter ?? node.studyChapter ?? 0;
  const lastChapter = (study?.chapters.length ?? 1) - 1;
  const chapter = Math.min(bookmark, lastChapter);
  const [reading, setReading] = useState(false);
  const pendingAnchor = useRef<string>();
  const relatedId = study?.chapters[chapter];
  const related = relatedId && 'anchorId' in relatedId ? formulaAnchors.find(anchor => anchor.id === relatedId.anchorId) : undefined;
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const consume = (event: React.SyntheticEvent) => event.stopPropagation();

  useEffect(() => {
    if (!reading && panel.current) {
      setHeadings(Array.from(panel.current.querySelectorAll<HTMLElement>('.workshop-reading .prose-note :is(h1,h2,h3)')));
      if (pendingAnchor.current) {
        locate(panel.current.querySelector<HTMLElement>(`#${CSS.escape(pendingAnchor.current)}`));
        pendingAnchor.current = undefined;
      }
    }
  }, [reading, node.markdownContent]);

  function locate(target?: HTMLElement | null) {
    if (!target) return;
    target.tabIndex = -1;
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    target.focus({ preventScroll: true });
  }

  async function readChapter(index: number) {
    const next = Math.max(0, Math.min(index, lastChapter));
    try {
      if (node.studyChapter !== next) await actions.onStudyProgress(node.id, next);
      setUnsavedChapter(undefined);
    } catch (issue) {
      setUnsavedChapter(next);
      actions.onIssue(`阅读位置未能保存：${errorText(issue)}`);
    }
    setReading(true);
    setLocallyHovered(undefined);
  }

  function locateFormula(anchor: ContextAnchor) {
    actions.onSelect(node.id, anchor.id);
    setTab('derive');
    setLocallyHovered(undefined);
    if (reading) {
      pendingAnchor.current = anchor.id;
      setReading(false);
    } else {
      locate(panel.current?.querySelector<HTMLElement>(`#${CSS.escape(anchor.id)}`));
    }
  }

  useEffect(() => {
    if (!jump?.anchorId) return;
    locate(panel.current?.querySelector<HTMLElement>(`#${CSS.escape(jump.anchorId)}`));
  }, [jump]);

  function inspect(anchor: ContextAnchor) {
    if (anchor.codeLineRange && (tab === 'derive' || tab === 'code')) {
      setLocallyHovered(anchor);
      setTab('code');
    }
  }

  function drag(event: DragEvent<HTMLButtonElement>, endpoint: Endpoint) {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = 'link';
    event.dataTransfer.setData(anchorMime, JSON.stringify(endpoint));
    actions.onDrag(endpoint);
  }

  function endpointControl(anchor?: ContextAnchor) {
    const endpoint = { nodeId: node.id, anchorId: anchor?.id };
    const key = anchor?.id ?? node.id;
    const waiting = draft?.nodeId === node.id && draft.anchorId === anchor?.id;
    const label = anchor?.description || (anchor ? `公式 ${formulaAnchors.indexOf(anchor) + 1}` : node.shortName);
    return <span className={`anchor-actions ${over === key ? 'is-over' : ''}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(anchorMime) || draft?.nodeId === node.id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'link';
        setOver(key);
        actions.onSnap(endpoint);
      }}
      onDragLeave={() => { setOver(undefined); actions.onSnap(undefined); }}
      onDrop={(event) => {
        const data = event.dataTransfer.getData(anchorMime);
        if (!data) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(undefined);
        try {
          const source: unknown = JSON.parse(data);
          if (!source || typeof source !== 'object' || !('nodeId' in source) || typeof source.nodeId !== 'string') {
            throw new Error('无法识别被拖动的突触锚点。');
          }
          const anchorId = 'anchorId' in source ? source.anchorId : undefined;
          if (anchorId !== undefined && typeof anchorId !== 'string') throw new Error('突触锚点格式不正确。');
          actions.onDrop({ nodeId: source.nodeId, anchorId }, endpoint);
        } catch (error) { actions.onIssue(error instanceof Error ? error.message : '无法创建突触。'); }
      }}>
      {anchor && <button className="derive-button" title={`展开推导：${label}`}
        onMouseEnter={() => inspect(anchor)}
        onClick={() => { actions.onSelect(node.id, anchor.id); setLocallyHovered(undefined); setTab('derive'); }}>推导</button>}
      <button className={`anchor-handle ${waiting ? 'is-source' : ''}`} type="button" draggable
        title={`${draft && !waiting ? '连接到' : '从此拉出突触'}：${label}`}
        aria-label={`${draft && !waiting ? '连接到' : '选择突触起点'}：${label}`}
        onMouseEnter={() => { if (anchor) setLocallyHovered(anchor); }}
        onMouseLeave={() => setLocallyHovered(undefined)}
        onDragStart={(event) => drag(event, endpoint)}
        onDragEnd={() => { actions.onDrag(undefined); actions.onSnap(undefined); }}
        onClick={() => { if (anchor) actions.onSelect(node.id, anchor.id); actions.onLink(endpoint); }}>
        <span aria-hidden="true">⌾</span>
      </button>
    </span>;
  }

  return <article ref={panel} className={`workshop ${full ? 'is-full' : ''}`} aria-label={`${node.shortName} 精读工坊`}
    onPointerDown={consume} onPointerMove={consume} onWheel={consume} onDoubleClick={consume}>
    <header className="workshop-head">
      <div>
        <p className="eyebrow" style={{ color: families[node.family].color }}>{ghost ? 'GHOST NODE' : 'MICRO WORKSHOP'} / {node.year ?? '本地笔记'}</p>
        <h2 title={node.shortName}>{node.shortName}</h2>
        <p title={node.title}>{node.title}</p>
      </div>
      <div className="workshop-actions">
        <button className="icon-button" title={full ? '退出全屏工坊' : '全屏工坊'} aria-label={full ? '退出全屏工坊' : '全屏工坊'}
          onClick={() => setFull(!full)}><Icon name={full ? 'shrink' : 'expand'} size={18} /></button>
        <button className="icon-button" title="关闭工坊" aria-label={`关闭 ${node.shortName} 工坊`} onClick={actions.onClose}><Icon name="close" size={18} /></button>
      </div>
    </header>
    {study && reading ? <StudyReader study={study} index={chapter} onRead={readChapter}
      formula={related && { label: related.description ?? related.id, onLocate: () => locateFormula(related) }}
      onBack={() => setReading(false)} onExcerpt={actions.onEdit} onIssue={actions.onIssue} /> : <div className="workshop-body">
      <div className="workshop-reading">
        {study && (!loading || bookmark <= lastChapter) && <StudyCover study={study} index={chapter} onRead={readChapter} />}
        {node.type === 'paper' && <div className="paper-tools">
          <button className="flat-button" onClick={actions.onStudio}>编写精读章节</button>
          {node.pdfId && <SourceBadge key={node.pdfId} id={node.pdfId} />}
          {node.tags?.map(tag => <span key={tag} className="tag">#{tag}</span>)}
        </div>}
        {loading && <p role="status" className="annotation">正在载入精读目录…</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="reading-actions">
          <span className="eyebrow">研究笔记</span>
          <div>{endpointControl()} <button className="flat-button" onClick={() => actions.onEdit()}>{ghost ? '编辑假说' : '编辑笔记'}</button></div>
        </div>
        {node.authors?.length ? <p className="annotation">{node.authors.join(' · ')}</p> : null}
        {source && <a className="source-link" href={source} target="_blank" rel="noreferrer">
          {node.arxivId ? `arXiv:${node.arxivId}` : node.doi ? `DOI:${node.doi}` : '论文链接'} ↗</a>}
        {(headings.length > 1 || formulaAnchors.length > 0) && <select className="note-index" aria-label="笔记与公式索引"
          value="" onChange={event => {
            const index = Number(event.target.value);
            if (index < headings.length) { locate(headings[index]); return; }
            locateFormula(formulaAnchors[index - headings.length]);
          }}>
          <option disabled value="">笔记目录 · {formulaAnchors.length} 个公式</option>
          {headings.map((heading, i) => <option key={i} value={i}>§ {heading.textContent?.slice(0, 60)}</option>)}
          {formulaAnchors.map((anchor, i) => <option key={anchor.id} value={i + headings.length}>
            式 {i + 1} · {anchor.description || anchor.latexSource?.slice(0, 48)}
          </option>)}
        </select>}
        {ghost && <div className="ghost-activation">
          <p>{node.predictiveHypothesis || '在这里记录一条尚待验证的研究假说。'}</p>
          <button className="primary-button" onClick={actions.onActivate}>激活实体化</button>
        </div>}
        {node.markdownContent && <div className="prose-note">
          <FormulaContext.Provider value={{ anchors: formulaAnchors, render: endpointControl, inspect }}>
            <PaperMarkdown markdown={node.markdownContent} />
          </FormulaContext.Provider>
        </div>}
        {nonFormulaAnchors.map((anchor) => <div key={anchor.id} id={anchor.id} tabIndex={-1} className="extra-anchor">
          <span>{anchor.description || anchor.textContent || anchor.type}</span>{endpointControl(anchor)}
        </div>)}
        <details className="network-links">
          <summary>管理关联 · {connections.length} 条</summary>
          <select aria-label="关联到论文" value="" onChange={event => actions.onConnect(event.target.value)}>
            <option disabled value="">选择节点，新建或编辑关联</option>
            {network.nodes.filter(item => item.id !== node.id).map(item =>
              <option key={item.id} value={item.id}>{item.shortName}</option>)}
          </select>
          {connections.map(edge => {
            const outgoing = edge.sourceNodeId === node.id;
            const other = network.nodes.find(item => item.id === (outgoing ? edge.targetNodeId : edge.sourceNodeId));
            return <button key={edge.id} onClick={() => actions.onBarrage(edge.id)}>
              {outgoing ? '→' : '←'} {other?.shortName} · {edge.relation || synapseTypes[edge.synapseType]}
            </button>;
          })}
        </details>
      </div>
      {!ghost && <div className="workshop-pods">
        <div className="segmented pod-tabs" aria-label="认知辅助舱">
          {tabs.map(({ id, text, caption }) => <button key={id} type="button" title={caption} aria-pressed={tab === id}
            onClick={() => { setLocallyHovered(undefined); setTab(id); }}>{text}</button>)}
        </div>
        {tab === 'derive' && <Derivation key={selected?.id} node={node} active={selected} peer={peer} />}
        {(tab === 'simulation' || tab === 'probe') && <Suspense fallback={<p role="status" className="annotation">正在载入实验工具…</p>}>
          {tab === 'simulation' ? <Sandbox config={node.sandboxConfig} /> : <GeometryProbe />}
        </Suspense>}
        {tab === 'code' && <Suspense fallback={<p role="status" className="annotation">正在载入代码高亮器…</p>}>
          <CodeAligner node={node} anchor={aligned} />
        </Suspense>}
      </div>}
    </div>}
  </article>;
}

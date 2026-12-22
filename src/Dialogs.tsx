import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { z } from 'zod';
import * as Dialog from '@radix-ui/react-dialog';
import { fetchArxiv } from './arxiv';
import { paperReference } from './reference';
import { forgetSource, writeSource } from './source-store';
import { normalizeArxivId } from './arxiv-id';
import { errorText } from './errors';
import { families, synapseTypes, type Endpoint, type Family, type Graph, type Neuron3DNode, type SynapticEdge3D, type Vec3 } from './model';
import { parseNote, withMarkdown } from './notes';
import { prompts } from './research';

const MathText = lazy(() => import('./MathContent').then(({ MathText }) => ({ default: MathText })));

type DraftProps = { onDirty: (dirty: boolean) => void };

export function useDraftStatus(onDirty: DraftProps['onDirty'], dirty: boolean) {
  useLayoutEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
}

export function Sheet({ title, description, onClose, children }: {
  title: string; description: string; onClose: () => void; children: ReactNode;
}) {
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-scrim" />
      <Dialog.Content className="dialog">
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Description>{description}</Dialog.Description>
        <Dialog.Close asChild><button type="button" className="icon-button dialog-close" aria-label="关闭对话框">×</button></Dialog.Close>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function endpointName(graph: Graph, endpoint: Endpoint) {
  const node = graph.nodes.find((item) => item.id === endpoint.nodeId);
  const anchor = node?.anchors.find((item) => item.id === endpoint.anchorId);
  return `${node?.shortName ?? '未知节点'}${anchor ? ` / ${anchor.description || '公式锚点'}` : ''}`;
}

export function EdgeForm({ graph, edge, source, target, onSave, onJump, onRemove, onDirty }: DraftProps & {
  graph: Graph; edge?: SynapticEdge3D; source: Endpoint; target: Endpoint;
  onSave: (type: SynapticEdge3D['synapseType'], note: string, relation?: string) => Promise<void>;
  onRemove: () => void;
  onJump: (endpoint: Endpoint) => void;
}) {
  const initialType = edge?.synapseType ??
    (graph.nodes.some((node) => node.type === 'ghost' && [source.nodeId, target.nodeId].includes(node.id)) ? 'predictive_bridge' : 'related_work');
  const [type, setType] = useState<SynapticEdge3D['synapseType']>(initialType);
  const [note, setNote] = useState(edge?.thoughtBarrage ?? '');
  const [relation, setRelation] = useState(edge?.relation ?? '');
  const [error, setError] = useState('');
  useDraftStatus(onDirty, type !== initialType || note !== (edge?.thoughtBarrage ?? '') || relation !== (edge?.relation ?? ''));
  return <form className="dialog-form" onSubmit={async (event) => {
    event.preventDefault();
    try { await onSave(type, note, relation.trim() || undefined); } catch (issue) { setError(errorText(issue)); }
  }}>
    <div className="edge-endpoints"><span>{endpointName(graph, source)}</span><b>→</b><span>{endpointName(graph, target)}</span></div>
    {edge && <div className="edge-endpoints">
      <button className="flat-button" type="button" onClick={() => onJump(source)}>查看起点</button>
      <button className="flat-button" type="button" onClick={() => onJump(target)}>查看终点</button>
    </div>}
    {edge && <p className="annotation">突触权重 {edge.synapticWeight.toFixed(2)} · 联合激活 {edge.hebbianPulseCount} 次</p>}
    <label>突触类型<select value={type} onChange={(event) => {
      const value = event.currentTarget.value;
      if (isSynapseType(value)) setType(value);
    }}>
      {Object.entries(synapseTypes).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
    </select></label>
    <label>自定义关系名<input value={relation} onChange={event => setRelation(event.target.value)} maxLength={40} placeholder="例如：共享数据集、引用、反例" /></label>
    <label>突触思考弹幕<textarea value={note} onChange={(event) => setNote(event.currentTarget.value)}
      maxLength={4000} rows={4} placeholder={'记下灵感，例如：用 $x_0$ 解释这一项。'} /></label>
    {note.trim() && <div className="note-preview" aria-label="弹幕预览"><Suspense fallback="正在渲染公式…"><MathText markdown={note} /></Suspense></div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="primary-button" type="submit">{edge ? '保存弹幕' : '建立突触'}</button>
    {edge && <button type="button" className="flat-button" onClick={() => {
      if (window.confirm('删除这条突触及其弹幕？')) onRemove();
    }}>删除突触</button>}
  </form>;
}

function isSynapseType(value: string): value is SynapticEdge3D['synapseType'] {
  return Object.hasOwn(synapseTypes, value);
}

function TemplateButton({ note, onChange }: { note: string; onChange: (value: string) => void }) {
  const lines = new Set(note.split(/\r?\n/));
  const missing = prompts.filter(([title]) => !lines.has(`## ${title}`));
  if (!missing.length) return null;
  return <button className="flat-button" type="button" onClick={() => {
    onChange([note, ...missing.map(([title, hint]) => `## ${title}\n\n> 待补充：${hint}`)].filter(Boolean).join('\n\n'));
  }}>追加精读提纲 · {missing.length} 节</button>;
}

function splitTags(value: string) {
  return value.trim() ? [...new Set(value.split(/[,，]/).map(tag => tag.trim()).filter(Boolean))] : undefined;
}

export function NoteForm({ node, excerpt, onSave, onRemove, onDirty }: DraftProps & {
  node: Neuron3DNode; excerpt?: string; onSave: (note: Neuron3DNode, ambiguous: ReadonlySet<string>) => Promise<void>; onRemove: () => void;
}) {
  const [title, setTitle] = useState(node.title);
  const [shortName, setShortName] = useState(node.shortName);
  const [note, setNote] = useState(() => [node.markdownContent, excerpt].filter(Boolean).join('\n\n'));
  const [tags, setTags] = useState(node.tags?.join(', ') ?? '');
  const [family, setFamily] = useState(node.family);
  const [hypothesis, setHypothesis] = useState(node.predictiveHypothesis ?? '');
  const [error, setError] = useState('');
  useDraftStatus(onDirty, title !== node.title || shortName !== node.shortName || family !== node.family ||
    note !== (node.markdownContent ?? '') || tags !== (node.tags?.join(', ') ?? '') || hypothesis !== (node.predictiveHypothesis ?? ''));
  return <form className="dialog-form" onSubmit={async (event) => {
    event.preventDefault();
    setError('');
    try {
      const ambiguous = new Set<string>();
      const updated = withMarkdown({ ...node, title, shortName, family, tags: splitTags(tags),
        predictiveHypothesis: node.type === 'ghost' ? hypothesis : node.predictiveHypothesis }, note, id => ambiguous.add(id));
      await onSave(updated, ambiguous);
    } catch (issue) { setError(errorText(issue)); }
  }}>
    <label>标题<input value={title} onChange={(event) => setTitle(event.currentTarget.value)} maxLength={400} required /></label>
    <label>简称<input value={shortName} onChange={(event) => setShortName(event.currentTarget.value)} maxLength={45} required /></label>
    <label>自定义标签<input value={tags} onChange={event => setTags(event.target.value)} placeholder="逗号分隔，最多 20 个" /></label>
    <label>研究分类<select value={family} onChange={event => {
      if (isFamily(event.target.value)) setFamily(event.target.value);
    }}>{Object.entries(families).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}</select></label>
    {node.type === 'ghost' && <label>假说<textarea value={hypothesis} onChange={(event) => setHypothesis(event.currentTarget.value)} maxLength={8000} rows={2} /></label>}
    <label>Markdown 笔记<textarea className="note-editor" value={note} onChange={(event) => setNote(event.currentTarget.value)}
      rows={9} maxLength={1_000_000} /></label>
    {node.type === 'paper' && <TemplateButton note={note} onChange={setNote} />}
    <p className="annotation">用独立的 $$ 公式块创建树突。修改已连线的公式前，请保留原有公式块。</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="primary-button" type="submit">保存笔记</button>
    <button className="flat-button" type="button" onClick={onRemove}>移除节点</button>
  </form>;
}

function isFamily(value: string): value is Family { return Object.hasOwn(families, value); }

export function GhostForm({ position, onSave, onDirty }: DraftProps & { position: Vec3; onSave: (ghost: Neuron3DNode) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [hypothesis, setHypothesis] = useState('');
  const [expected, setExpected] = useState('');
  const [error, setError] = useState('');
  useDraftStatus(onDirty, Boolean(title || hypothesis || expected));
  return <form className="dialog-form" onSubmit={async (event) => {
    event.preventDefault();
    const expectedArxivId = normalizeArxivId(expected);
    if (expected.trim() && !expectedArxivId) { setError('预期的 arXiv 论文号无效。'); return; }
    try {
      await onSave(withMarkdown({
        id: crypto.randomUUID(), type: 'ghost', isGhost: true, title: title.trim(), shortName: title.trim(),
        predictiveHypothesis: hypothesis, expectedArxivId, family: 'general', position, velocity: [0, 0, 0],
        radius: 0.84, anchors: [],
      }, ''));
    } catch (issue) { setError(errorText(issue)); }
  }}>
    <label>假说名称<input value={title} onChange={(event) => setTitle(event.currentTarget.value)} maxLength={45} required placeholder="例如：曲率感知的局部速度场" /></label>
    <label>假说内容<textarea value={hypothesis} onChange={(event) => setHypothesis(event.currentTarget.value)} maxLength={8000} rows={3} /></label>
    <label>预期 arXiv 号（可选）<input value={expected} onChange={(event) => setExpected(event.currentTarget.value)} placeholder="2401.08740" /></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="primary-button" type="submit">放置虚节点</button>
  </form>;
}

const doiResult = z.object({ doi: z.string(), title: z.string().min(1), authors: z.array(z.string()).optional(), year: z.number().optional() });

export function PaperForm({ ghost, position, onSave, file, reference, onDirty }: DraftProps & {
  ghost?: Neuron3DNode; position: Vec3; onSave: (paper: Neuron3DNode) => Promise<void>; file?: File; reference?: string;
}) {
  const [arxiv, setArxiv] = useState(reference ?? ghost?.expectedArxivId ?? '');
  const [metadata, setMetadata] = useState<{title: string; year?: number; authors?: string[]}>();
  const [pages, setPages] = useState<string[]>();
  const [downloaded, setDownloaded] = useState<string>();
  const [progress, setProgress] = useState('');
  const [tags, setTags] = useState(ghost?.tags?.join(', ') ?? '');
  const abort = useRef(new AbortController());
  const [fileName, setFileName] = useState('');
  const [manualTitle, setManualTitle] = useState<string>();
  const title = manualTitle ?? metadata?.title ?? fileName.replace(/\.pdf$/i, '').slice(0, 400);
  const [shortName, setShortName] = useState('');
  const [family, setFamily] = useState<Family>(ghost?.family ?? 'general');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useDraftStatus(onDirty, Boolean(title || shortName || note || pages) || arxiv !== (ghost?.expectedArxivId ?? '') ||
    tags !== (ghost?.tags?.join(', ') ?? '') || family !== (ghost?.family ?? 'general'));

  useEffect(() => {
    if (file) void attach(file);
  }, [file]);

  useEffect(() => () => abort.current.abort(), []);

  async function attach(source: File | string) {
    abort.current.abort();
    const controller = new AbortController();
    abort.current = controller;
    setError(''); setBusy(true); setPages(undefined); setFileName(''); setDownloaded(undefined); setProgress('准备读取 PDF…');
    try {
      let data: Blob;
      if (typeof source === 'string') {
        const result = await fetch(`/api/pdf?id=${encodeURIComponent(source)}`, { signal: controller.signal });
        if (!result.ok) throw new Error(`无法获取 arXiv PDF（HTTP ${result.status}），可改用本地文件。`);
        data = await result.blob();
      } else data = source;
      const { extractPdf } = await import('./pdf');
      const parsed = await extractPdf(data, setProgress, controller.signal);
      if (controller.signal.aborted) return;
      setPages(parsed);
      if (typeof source === 'string') setDownloaded(source);
      else {
        setFileName(source.name);
        setManualTitle(current => current?.trim() ? current : undefined);
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(`PDF 导入失败：${errorText(issue)}`);
    } finally {
      if (!controller.signal.aborted) { setBusy(false); setProgress(''); }
    }
  }

  async function lookup() {
    setError(''); setBusy(true);
    const { signal } = abort.current;
    try {
      const ref = paperReference(arxiv);
      let value;
      if (ref.arxivId) value = await fetchArxiv(ref.arxivId, signal);
      else if (ref.doi && !ghost) {
        const result = await fetch(`/api/doi?id=${encodeURIComponent(ref.doi)}`, { signal });
        if (!result.ok) throw new Error(`无法查询 DOI（HTTP ${result.status}）。可手动输入标题。`);
        value = doiResult.parse(await result.json());
        if (value.doi !== ref.doi) throw new Error('返回的 DOI 与请求不符。');
      } else throw new Error('仅支持查询 arXiv 与 DOI；其他 HTTPS 链接请手填标题。');
      signal.throwIfAborted();
      setMetadata(value);
      setManualTitle(undefined);
      return value;
    } catch (issue) {
      if (!signal.aborted) setError(errorText(issue));
    } finally { if (!signal.aborted) setBusy(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (busy) return;
    const { signal } = abort.current;
    let pdfId: string | undefined;
    try {
      const ref = paperReference(arxiv);
      if (ghost && !ref.arxivId) throw new Error('激活假说需要 arXiv 编号。');
      const paper = !title.trim() && (ref.arxivId || ref.doi) ? await lookup() : metadata;
      if (signal.aborted) return;
      const resolvedTitle = title.trim() || paper?.title;
      if (!resolvedTitle) {
        if (!ref.arxivId && !ref.doi) setError('请填写论文标题。');
        return;
      }
      const node = withMarkdown({
        title: resolvedTitle, shortName: shortName.trim() || resolvedTitle.slice(0, 45),
        id: ghost?.id ?? crypto.randomUUID(), type: 'paper', family, position, velocity: [0, 0, 0],
        radius: 0.92, year: paper?.year, authors: paper?.authors, ...ref, tags: splitTags(tags), anchors: [],
      }, note || '## 研究笔记\n\n在此添加自己的阅读笔记、公式和推导。');
      if (pages) {
        setBusy(true);
        pdfId = await writeSource(pages);
        signal.throwIfAborted();
      }
      await onSave({ ...node, pdfId });
    } catch (issue) {
      const message = errorText(issue);
      if (pdfId) {
        try { await forgetSource(pdfId); }
        catch (problem) {
          if (!signal.aborted) setError(`添加失败：${message}；本地原文清理失败：${errorText(problem)}`);
          return;
        }
      }
      if (!signal.aborted) setError(message);
    } finally { if (!signal.aborted) setBusy(false); }
  }

  return <form className="dialog-form" onSubmit={(event) => void save(event)}>
    <label className="file-drop">导入本地 PDF · 也可拖入星图
      <input type="file" accept=".pdf,application/pdf" disabled={busy} onChange={event => {
        const selected = event.target.files?.[0];
        if (selected) void attach(selected);
        event.target.value = '';
      }} />
    </label>
    {progress && <p role="status">{progress}</p>}
    {pages && <div className="pdf-preview">
      <strong>{fileName && `${fileName} · `}已提取 {pages.length} 页 · 仅本机 IndexedDB 保存文本</strong>
      <p>{pages.find(Boolean)?.slice(0, 180)}</p>
      <button type="button" className="flat-button" onClick={() => setPages(undefined)}>不保存原文</button>
    </div>}
    <label>arXiv 论文号{ghost ? '' : ' / DOI / 论文链接（可选）'}<input value={arxiv} disabled={busy}
      onChange={(event) => {
        setArxiv(event.currentTarget.value);
        if (metadata) setMetadata(undefined);
        if (downloaded && normalizeArxivId(event.currentTarget.value) !== downloaded) {
          setDownloaded(undefined); setPages(undefined);
        }
      }} placeholder="例如 2302.09670" /></label>
    <div className="paper-tools">
      <button type="button" className="flat-button" disabled={busy || !arxiv.trim()} onClick={() => void lookup()}>{ghost ? '查询 arXiv 元数据' : '查询 arXiv / DOI 元数据'}</button>
      {normalizeArxivId(arxiv) && <button type="button" className="flat-button" disabled={busy}
        onClick={() => void attach(normalizeArxivId(arxiv)!)}>读取 arXiv 全文</button>}
    </div>
    <label>论文标题<input value={title} onChange={(event) => setManualTitle(event.currentTarget.value)}
      disabled={busy} maxLength={400} placeholder="也可离线手动填写" /></label>
    <label>简称<input value={shortName} onChange={(event) => setShortName(event.currentTarget.value)} maxLength={45} /></label>
    <label>自定义标签<input value={tags} onChange={event => setTags(event.target.value)} placeholder="研究方向、项目、阅读阶段，逗号分隔" /></label>
    <label>研究分类<select value={family} onChange={(event) => {
      if (isFamily(event.currentTarget.value)) setFamily(event.currentTarget.value);
    }}>{Object.entries(families).map(([id, value]) => <option value={id} key={id}>{value.label}</option>)}</select></label>
    <label>Markdown 笔记<textarea value={note} onChange={(event) => setNote(event.currentTarget.value)} rows={3} maxLength={1_000_000} /></label>
    <TemplateButton note={note} onChange={setNote} />
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="primary-button" type="submit" disabled={busy}>{ghost ? '激活论文' : '添加到星图'}</button>
  </form>;
}

export function ImportNote({ position, onSave, dropped }: { position: Vec3; onSave: (paper: Neuron3DNode) => Promise<void>; dropped?: File }) {
  const [error, setError] = useState('');
  const current = useRef(0);
  useEffect(() => () => { current.current++; }, [dropped]);
  async function read(file?: File) {
    if (!file) return;
    const revision = ++current.current;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('笔记文件不能超过 2 MiB。');
      const raw = await file.text();
      if (current.current === revision) await onSave(parseNote(raw, { title: file.name.replace(/\.(md|markdown)$/i, '') || '本地笔记', position }));
    } catch (issue) { setError(errorText(issue)); }
  }
  return <>
    {dropped && <button className="primary-button" onClick={() => void read(dropped)}>确认导入 {dropped.name}</button>}
    <label className="file-drop">导入本地 Markdown
      <input type="file" accept=".md,.markdown,text/markdown" onChange={event => {
        void read(event.currentTarget.files?.[0]);
        event.currentTarget.value = '';
      }} />
      {error && <span className="form-error" role="alert">{error}</span>}
    </label>
  </>;
}

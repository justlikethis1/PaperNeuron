import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState,
  type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { errorText } from './errors';
import { Icon } from './Icon';
import { checkWorkspace, commitWorkspace, createWorkspace, deleteWorkspace, lastPersonalWorkspaceKey,
  openWorkspace, personalNetworkLimit, personalNetworksKey, recoverNetworkIndex, renameWorkspace, selectWorkspace,
  storageKey, withWorkspaceLock, type PersonalNetwork, type Workspace } from './local-storage';
import { activateGhost, coactivate, createEdge, families, graphSchema, type Endpoint, type Family, type Graph,
  type Neuron3DNode, type SynapticEdge3D, type Vec3 } from './model';
import { initialView, viewReducer, type ViewState } from './view-state';

const Connectome = lazy(() => import('./Connectome'));
const Workshop = lazy(() => import('./Workshop').then(({ Workshop }) => ({ default: Workshop })));
const EdgeForm = lazy(() => import('./Dialogs').then(({ EdgeForm }) => ({ default: EdgeForm })));
const GhostForm = lazy(() => import('./Dialogs').then(({ GhostForm }) => ({ default: GhostForm })));
const ImportNote = lazy(() => import('./Dialogs').then(({ ImportNote }) => ({ default: ImportNote })));
const NoteForm = lazy(() => import('./Dialogs').then(({ NoteForm }) => ({ default: NoteForm })));
const PaperForm = lazy(() => import('./Dialogs').then(({ PaperForm }) => ({ default: PaperForm })));
const Sheet = lazy(() => import('./Dialogs').then(({ Sheet }) => ({ default: Sheet })));
const Studio = lazy(() => import('./Studio'));
const NetworkBoard = lazy(() => import('./NetworkBoard'));
const folderLock = 'paperneuron.backup-folder';

declare global {
  interface Window {
    showDirectoryPicker?: (options: { mode: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }
}

async function pickFolder(mode: 'read' | 'readwrite') {
  if (!window.showDirectoryPicker) throw new Error('浏览器不支持目录访问，请使用 ZIP 备份。');
  try { return await window.showDirectoryPicker({ mode }); }
  catch (issue) {
    if (issue instanceof DOMException && issue.name === 'AbortError') return;
    throw issue;
  }
}

type Modal =
  | { type: 'backup' }
  | { type: 'networks' }
  | { type: 'paper'; ghost?: Neuron3DNode; file?: File; reference?: string }
  | { type: 'studio'; node: Neuron3DNode }
  | { type: 'ghost'; position: Vec3 }
  | { type: 'edit'; node: Neuron3DNode; excerpt?: string }
  | { type: 'edge'; source: Endpoint; target: Endpoint; edge?: SynapticEdge3D };

function Logo() {
  return <div className="brand">
    <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" width="27" height="27" fill="none">
      <path d="M7 24 16 16l8-10M16 16l9 6m-9-6L7 9m9 7 1 11" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="16" cy="16" r="3.3" fill="currentColor" />
      <circle cx="7" cy="24" r="1.5" fill="currentColor" /><circle cx="24" cy="6" r="1.5" fill="currentColor" />
      <circle cx="25" cy="22" r="1.5" fill="currentColor" /><circle cx="7" cy="9" r="1.5" fill="currentColor" />
      <circle cx="17" cy="27" r="1.5" fill="currentColor" />
    </svg></span>
    <div><strong>PAPER<span>NEURON</span></strong><small>COGNITIVE CONNECTOME</small></div>
  </div>;
}

function supportsWebGL2() {
  const context = document.createElement('canvas').getContext('webgl2');
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return Boolean(context);
}

function WebGLFallback({ view, onArrived }: { view: ViewState; onArrived: (revision: number) => void }) {
  useEffect(() => {
    if (view.phase === 'entering' || view.phase === 'leaving') onArrived(view.revision);
  }, [onArrived, view.phase, view.revision]);
  return <div className="space-fallback" role="status">WebGL 2 不可用 · 可从论文索引继续精读</div>;
}

export default function App() {
  const [initial, setInitial] = useState<Workspace>();
  useEffect(() => {
    void withWorkspaceLock(openWorkspace).then(setInitial, issue => {
      try {
        const snapshot = openWorkspace(window.localStorage, true);
        const hint = snapshot.problem || snapshot.raw === null ? '没有可导出的已保存网络，请勿清除站点数据。' : '可先下载 ZIP 备份。';
        setInitial({ ...snapshot, error: `当前为只读模式。${hint}无法初始化本地存储：${errorText(issue)}` });
      } catch (readError) {
        setInitial({ key: '', networks: [], graph: { version: 1, nodes: [], edges: [] }, index: null, raw: null,
          readOnly: true, error: `当前为只读模式。无法读取本地存储：${errorText(readError)}` });
      }
    });
  }, []);
  return initial ? <Workbench initial={initial} /> : <div className="space-fallback" role="status">正在读取本地网络…</div>;
}

function Workbench({ initial }: { initial: Workspace }) {
  const [webgl] = useState(supportsWebGL2);
  const [active, renderWorkspace] = useState(initial);
  const committed = useRef(initial);
  const setActive = useCallback((next: Workspace) => {
    committed.current = next;
    renderWorkspace(next);
  }, []);
  const { graph, key: workspace, networks, problem, readOnly } = active;
  const [layout, setLayout] = useState<'network' | 'space'>(initial.key === storageKey ? 'space' : 'network');
  const [switching, setSwitching] = useState(false);
  const [networkName, setNetworkName] = useState('');
  const [networkQuery, setNetworkQuery] = useState('');
  const [conflict, setConflict] = useState('');
  const stale = Boolean(conflict);
  const storageError = conflict || active.error;
  const [view, dispatch] = useReducer(viewReducer, initialView);
  const viewRef = useRef(view);
  viewRef.current = view;
  const worldPointer = useRef<Vec3>();
  const pointerScreen = useRef<{ clientX: number; clientY: number }>();
  const refreshWorldPointer = useRef<(() => void) | undefined>(undefined);
  const [modal, setModal] = useState<Modal>();
  const editorDirty = useRef(false);
  const setEditorDirty = useCallback((dirty: boolean) => { editorDirty.current = dirty; }, []);
  const [toast, setToast] = useState<{ type: 'ok' | 'error'; text: string }>();
  const [draft, setDraft] = useState<Endpoint>();
  const [dragging, setDragging] = useState<Endpoint>();
  const [snap, setSnap] = useState<Endpoint>();
  const [jump, setJump] = useState<Endpoint>();
  const [selected, setSelected] = useState<Record<string, string | undefined>>({});
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Family>();
  const [tagFilter, setTagFilter] = useState<string>();
  const [catalogHidden, setCatalogHidden] = useState(false);
  const [dropReady, setDropReady] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement>();
  const catalogOpen = graph.nodes.length > 0 && !catalogHidden;
  const [restore, setRestore] = useState<Graph>();
  const [backupBusy, setBackupBusy] = useState(false);
  const canExport = Boolean(workspace) && !problem && (!readOnly || active.raw !== null);
  const canAdd = !switching && !readOnly && !problem;
  const recoveryFull = !workspace && networks.length >= personalNetworkLimit;

  const report = useCallback((text: string) => setToast({ type: 'error', text }), []);
  const notice = (text: string) => setToast({ type: 'ok', text });

  useEffect(() => {
    if (!workspace || readOnly) return;
    function check(event: StorageEvent) {
      if (event.key !== workspace && event.key !== personalNetworksKey && event.key !== null) return;
      try {
        checkWorkspace(window.localStorage, committed.current);
        setConflict('');
      } catch (issue) { setConflict(`无法继续写入。${errorText(issue)}`); }
    }
    window.addEventListener('storage', check);
    return () => window.removeEventListener('storage', check);
  }, [readOnly, workspace]);

  const commitGraph = useCallback(async (next: Graph | ((graph: Graph) => Graph), restoring = false) => {
    try {
      await withWorkspaceLock(storage => {
        // Consecutive inputs can share a render. Only reapply incremental actions to this tab's last successful write.
        const current = committed.current;
        if (current.key !== active.key) throw new Error('当前网络已切换。');
        if (typeof next !== 'function' && active.raw !== current.raw) throw new Error('本页数据已更新，请核对后重新保存。');
        const value = typeof next === 'function' ? next(current.graph) : next;
        if (!restoring && value === current.graph) return;
        setActive(commitWorkspace(storage, current, value, restoring));
        setConflict('');
      });
    } catch (issue) {
      throw new Error(`保存失败，未写入当前网络。${errorText(issue)}`);
    }
  }, [active, setActive]);

  function clearFilters() {
    setFilter(undefined); setTagFilter(undefined); setQuery('');
  }

  function resetWorkspaceView() {
    setDraft(undefined); setSelected({}); setJump(undefined); setSnap(undefined); setDragging(undefined);
    clearFilters(); setCatalogHidden(false); dispatch({ type: 'reset' });
  }

  function chooseLayout(value: typeof layout) {
    if (layout !== value) { setLayout(value); dispatch({ type: 'reset' }); }
  }

  function showWorkspace(next: Workspace, keepLayout = false) {
    setActive(next); setConflict(''); setModal(undefined); setRestore(undefined);
    if (!keepLayout) setLayout(next.key === storageKey ? 'space' : 'network');
    resetWorkspaceView();
  }

  async function switchWorkspace(key?: string) {
    setSwitching(true);
    setLayout(key === storageKey ? 'space' : 'network');
    try {
      const next = await withWorkspaceLock(storage => {
        if (key) return selectWorkspace(storage, active, key);
        if (!networks.length) return createWorkspace(storage, active, '我的网络');
        const last = storage.getItem(lastPersonalWorkspaceKey);
        const preferred = networks.find(network => network.key === last)?.key ?? networks[0].key;
        return selectWorkspace(storage, active, preferred);
      });
      showWorkspace(next, true);
    } catch (issue) {
      setLayout(layout);
      report(`未切换网络：${errorText(issue)}`);
    } finally { setSwitching(false); }
  }

  async function createNetwork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = networkName.trim();
    if (!name || name.length > 64) { report('网络名称须为 1–64 个字符。'); return; }
    try {
      showWorkspace(await withWorkspaceLock(storage => createWorkspace(storage, active, name)));
      setNetworkName('');
    } catch (issue) { report(`无法创建网络：${errorText(issue)}`); }
  }

  async function renameNetwork(event: FormEvent<HTMLFormElement>, network: PersonalNetwork) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    if (!name || name.length > 64) { report('网络名称须为 1–64 个字符。'); return; }
    if (networks.some(item => item.key !== network.key && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      report('已有同名个人网络，请使用不同名称。');
      return;
    }
    const next = networks.map(item => item.key === network.key ? { ...item, name } : item);
    try { setActive(await withWorkspaceLock(storage => renameWorkspace(storage, active, next))); }
    catch (issue) { report(`无法重命名网络：${errorText(issue)}`); return; }
    notice('网络名称已更新。');
  }

  async function removeNetwork(network: PersonalNetwork) {
    if (networks.length <= 1) { report('至少保留一个个人网络。'); return; }
    try {
      const expected = workspace === network.key ? active.raw : window.localStorage.getItem(network.key);
      if (!window.confirm(`删除「${network.name}」及其全部论文、章节和突触？此操作无法撤销。PDF 全文缓存不会自动删除。`)) return;
      const next = await withWorkspaceLock(storage => deleteWorkspace(storage, active, network.key, expected));
      if (workspace === network.key) showWorkspace(next);
      else { setActive(next); setModal(undefined); }
      notice(`已删除「${network.name}」及其星图数据。`);
    } catch (issue) { report(`无法删除网络：${errorText(issue)}`); }
  }

  useEffect(() => {
    function endDrop() { setDropReady(false); }
    function leave(event: DragEvent) {
      if (!event.relatedTarget) endDrop();
    }
    function drop(event: DragEvent) {
      if (event.type === 'drop') endDrop();
      const data = event.dataTransfer;
      if (!data || (!data.types.includes('Files') && !data.types.includes('text/uri-list'))) return;
      if (event.target instanceof HTMLInputElement && event.target.type === 'file') return;
      event.preventDefault();
      if (!canAdd) {
        if (event.type === 'drop') report('当前网络暂时无法添加论文，请待网络切换或恢复后重试。');
        return;
      }
      if (event.type === 'dragover') {
        if (!modal) setDropReady(true);
        return;
      }
      if (modal && modal.type !== 'paper') { report('请先关闭当前编辑窗口。'); return; }
      if (data.files.length > 1) { report('请一次导入一篇论文。'); return; }
      const file = data.files[0];
      if (file && !/\.(pdf|md|markdown)$/i.test(file.name)) { report('仅支持 PDF 与 Markdown 文件。'); return; }
      if (file && !/\.pdf$/i.test(file.name) && modal?.ghost) { report('激活假说时请使用 PDF 与 arXiv 编号。'); return; }
      if (!file && modal) { report('请在论文号输入框粘贴链接。'); return; }
      setModal({ type: 'paper', ghost: modal?.ghost, file,
        reference: file ? undefined : data.getData('text/uri-list').split(/\r?\n/).find(line => line && !line.startsWith('#')) });
    }
    window.addEventListener('dragover', drop);
    window.addEventListener('drop', drop);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragend', endDrop);
    return () => {
      window.removeEventListener('dragover', drop);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragend', endDrop);
    };
  }, [canAdd, modal, report]);

  useEffect(() => {
    if (modal) setToast(undefined);
  }, [modal]);

  useEffect(() => {
    if (toast?.type !== 'ok') return;
    const timer = window.setTimeout(() => setToast(undefined), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const overview = useCallback(() => dispatch({ type: 'overview' }), []);
  const arrived = useCallback((revision: number) => dispatch({ type: 'arrived', revision }), []);
  useEffect(() => {
    if (layout === 'network' && (view.phase === 'entering' || view.phase === 'leaving')) arrived(view.revision);
  }, [arrived, layout, view.phase, view.revision]);
  const focus = useCallback((id: string, compare?: boolean) => {
    const previous = viewRef.current.ids[0];
    if (previous && !viewRef.current.ids.includes(id) && !readOnly && !problem) {
      void commitGraph(current => coactivate(current, previous, id)).catch(issue => report(`联合激活未保存：${errorText(issue)}`));
    }
    dispatch({ type: 'focus', id, compare });
  }, [commitGraph, problem, readOnly, report]);
  const snapTo = useCallback((endpoint?: Endpoint) => {
    setSnap((previous) => previous?.nodeId === endpoint?.nodeId && previous?.anchorId === endpoint?.anchorId ? previous : endpoint);
  }, []);

  const defaultPlacement = useCallback((): Vec3 => {
    const angle = graph.nodes.length * 2.399963;
    return [Math.cos(angle) * 3.2, Math.sin(angle) * 2.8, 0];
  }, [graph.nodes.length]);

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || modal || event.isComposing) return;
      if (event.key === 'Escape') {
        if (draft) { setDraft(undefined); setDragging(undefined); setSnap(undefined); }
        else overview();
      }
      const target = event.target instanceof HTMLElement ? event.target : undefined;
      const editing = target?.isContentEditable || target?.closest('input,textarea,select');
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !editing &&
          viewRef.current.phase === 'macro' && search.current) {
        event.preventDefault();
        if (catalogHidden) {
          returnTo.current = search.current;
          setCatalogHidden(false);
        } else search.current.select();
      }
      if (canAdd && event.key.toLowerCase() === 'g' && event.altKey && !event.repeat && !editing) {
        event.preventDefault();
        worldPointer.current = undefined;
        refreshWorldPointer.current?.();
        setModal({ type: 'ghost', position: worldPointer.current ?? defaultPlacement() });
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [canAdd, catalogHidden, defaultPlacement, draft, modal, overview]);

  useEffect(() => {
    if (view.phase !== 'macro' || !returnTo.current) return;
    const target = returnTo.current;
    returnTo.current = undefined;
    if (target === search.current) search.current.select();
    else target.focus();
  }, [view.phase, catalogOpen]);

  function navigateCatalog(event: ReactKeyboardEvent) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target;
    const input = search.current;
    if (!input || !(target instanceof HTMLElement) || (target !== input && !results.current?.contains(target))) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (target !== input) input.focus();
      else if (input.value) setQuery('');
      else input.blur();
    } else if (event.key === 'Enter' && target === input) {
      event.preventDefault();
      results.current?.querySelector<HTMLButtonElement>('.catalog-row')?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      const next = target === input
        ? (down ? results.current?.firstElementChild : results.current?.lastElementChild)
        : (down ? target.nextElementSibling : target.previousElementSibling);
      if (next instanceof HTMLButtonElement) next.focus();
      else if (!down) input.focus();
    }
  }

  function endpointValid(endpoint: Endpoint) {
    const node = graph.nodes.find((item) => item.id === endpoint.nodeId);
    return node && (!endpoint.anchorId || node.anchors.some((anchor) => anchor.id === endpoint.anchorId));
  }

  function beginEdge(source: Endpoint, target: Endpoint) {
    setDragging(undefined); setSnap(undefined);
    if (!endpointValid(source) || !endpointValid(target)) { report('突触端点不存在，请重新选择。'); return; }
    if (source.nodeId === target.nodeId) { report('请选择另一篇论文或虚节点的端点。'); return; }
    const edge = graph.edges.find((item) => item.sourceNodeId === source.nodeId && item.sourceAnchorId === source.anchorId &&
      item.targetNodeId === target.nodeId && item.targetAnchorId === target.anchorId);
    setDraft(undefined);
    setModal({ type: 'edge', source, target, edge });
  }

  function link(endpoint: Endpoint) {
    if (draft?.nodeId === endpoint.nodeId && draft.anchorId === endpoint.anchorId) { setDraft(undefined); return; }
    if (draft) beginEdge(draft, endpoint);
    else setDraft(endpoint);
  }

  function barrage(id: string) {
    const edge = graph.edges.find((item) => item.id === id);
    if (!edge) { report('找不到这条突触。'); return; }
    setModal({ type: 'edge', edge, source: { nodeId: edge.sourceNodeId, anchorId: edge.sourceAnchorId },
      target: { nodeId: edge.targetNodeId, anchorId: edge.targetAnchorId } });
  }

  function confirmDiscard(action: string) {
    return !editorDirty.current || window.confirm(`有未保存的编辑。确认放弃并${action}？取消可继续编辑或保存。`);
  }

  function jumpTo(endpoint: Endpoint) {
    if (!confirmDiscard('跳转到关联论文')) return;
    setModal(undefined);
    setSelected((previous) => ({ ...previous, [endpoint.nodeId]: endpoint.anchorId }));
    setJump({ ...endpoint });
    focus(endpoint.nodeId);
  }

  async function addPaper(node: Neuron3DNode, ghost?: Neuron3DNode) {
    const stripVersion = (id: string) => id.toLowerCase().replace(/v\d+$/, '');
    if (!ghost && node.arxivId && graph.nodes.some((old) => old.arxivId && node.arxivId &&
      stripVersion(old.arxivId) === stripVersion(node.arxivId))) throw new Error('星图中已存在这篇 arXiv 论文。');
    if (graph.nodes.some(old => (node.doi && old.doi === node.doi) || (node.paperUrl && old.paperUrl === node.paperUrl))) {
      throw new Error('星图中已存在这个 DOI 或链接。');
    }
    const next = ghost ? activateGhost(graph, ghost.id, node) : graphSchema.parse({ ...graph, nodes: [...graph.nodes, node] });
    await commitGraph(next);
    setModal(undefined);
    notice(ghost ? '虚节点已激活，原有突触保留。' : `已添加 ${node.shortName}`);
    focus(node.id);
  }

  async function saveNote(node: Neuron3DNode, ambiguous?: ReadonlySet<string>) {
    const linked = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.sourceNodeId === node.id && edge.sourceAnchorId) linked.add(edge.sourceAnchorId);
      if (edge.targetNodeId === node.id && edge.targetAnchorId) linked.add(edge.targetAnchorId);
    }
    const retained = new Set(node.anchors.map(anchor => anchor.id));
    for (const id of linked) {
      if (!retained.has(id)) throw new Error('本次编辑移除了已连接的公式。请保留原有公式块，以免断开突触。');
    }
    if (ambiguous?.size) {
      const targets = node.anchors.filter(anchor => anchor.type === 'formula')
        .flatMap((anchor, i) => linked.has(anchor.id) && ambiguous.has(anchor.id) ? [i + 1] : []);
      if (targets.length && !window.confirm(`重复公式的位置不明确。按出现顺序匹配后，已有突触将指向新笔记中的第 ${targets.join('、')} 个公式。确认保存？取消可继续编辑，为不同公式保留各自的标题或说明。`)) return;
    }
    await commitGraph(graphSchema.parse({ ...graph, nodes: graph.nodes.map((item) => item.id === node.id ? node : item) }));
    setModal(undefined);
    notice('笔记已更新。');
  }

  async function saveStudyProgress(nodeId: string, chapter: number) {
    await commitGraph(current => {
      const paper = current.nodes.find(node => node.id === nodeId);
      if (!paper || paper.studyChapter === chapter) return current;
      return graphSchema.parse({ ...current,
        nodes: current.nodes.map(node => node.id === nodeId ? { ...node, studyChapter: chapter } : node) });
    });
  }

  async function removePaper(node: Neuron3DNode) {
    const edges = graph.edges.filter(edge => edge.sourceNodeId !== node.id && edge.targetNodeId !== node.id);
    const sourceNotice = node.pdfId ? '将同时清除本机 PDF 原文缓存。' : '';
    if (!window.confirm(`移除「${node.shortName}」、其精读章节与 ${graph.edges.length - edges.length} 条突触？${sourceNotice}如需保留，请先备份。`)) return;
    try { await commitGraph({ ...graph, nodes: graph.nodes.filter(item => item.id !== node.id), edges }); }
    catch (issue) { report(errorText(issue)); return; }
    setModal(undefined); setDraft(undefined); setJump(undefined); setSelected({}); overview();
    if (graph.nodes.length === 1) clearFilters();
    if (node.pdfId) {
      try {
        const { forgetSource } = await import('./source-store');
        await forgetSource(node.pdfId);
      } catch (issue) { report(`节点已移除，清理原文失败：${errorText(issue)}。请在本地备份中清理缓存。`); return; }
    }
    notice('已从当前网络移除节点。');
  }

  async function saveEdge(type: SynapticEdge3D['synapseType'], thought: string, relation?: string) {
    if (modal?.type !== 'edge') return;
    const { edge, source, target } = modal;
    const next = edge ? graphSchema.parse({ ...graph, edges: graph.edges.map((item) =>
      item.id === edge.id ? { ...item, synapseType: type, thoughtBarrage: thought.trim(), relation } : item) }) :
      createEdge(graph, source, target, type, thought, relation);
    await commitGraph(next);
    setModal(undefined);
    notice(edge ? '思考弹幕已保存。' : '新突触已建立。');
  }

  async function download() {
    try {
      const { packGraph } = await import('./archive');
      const bytes = packGraph(graph);
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = 'paperneuron.zip'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice('星图已导出为 Markdown / JSON 归档。');
    } catch (error) { report(errorText(error)); }
  }

  async function saveFolder() {
    setToast(undefined);
    setRestore(undefined);
    setBackupBusy(true);
    try {
      const directory = await pickFolder('readwrite');
      if (!directory) return;
      const { exportFolder } = await import('./archive');
      const written = await navigator.locks.request(folderLock, async () => {
        checkWorkspace(window.localStorage, active);
        const target = await directory.getDirectoryHandle('.paperneuron', { create: true });
        return exportFolder(graph, target, names => window.confirm(
          `新备份不再包含以下 ${names.length} 份旧笔记。继续将从 .paperneuron\\papers 删除这些文件（包括手工修改）：\n${names.join('\n')}\n取消可改用空目录或 ZIP。`));
      });
      notice(written ? '已写入所选目录的 .paperneuron 子目录。' : '已取消写入，原目录备份未改动。');
    } catch (error) { report(`写入目录失败：${errorText(error)}`); }
    finally { setBackupBusy(false); }
  }

  async function restoreFolder() {
    setToast(undefined);
    setBackupBusy(true);
    setRestore(undefined);
    try {
      const directory = await pickFolder('read');
      if (!directory) return;
      const { readFolder } = await import('./archive');
      setRestore(await navigator.locks.request(folderLock, async () =>
        readFolder(await directory.getDirectoryHandle('.paperneuron'))));
    } catch (error) { report(`无法读取目录备份：${errorText(error)}`); }
    finally { setBackupBusy(false); }
  }

  async function restoreBackup(archive: Graph) {
    setBackupBusy(true);
    try {
      if (problem === 'selection' || problem === 'index') {
        showWorkspace(await withWorkspaceLock(storage => createWorkspace(storage, active, '恢复的网络', archive)));
        notice('备份已恢复到新的个人网络。');
      } else {
        await commitGraph(archive, true);
        setRestore(undefined); resetWorkspaceView(); setModal(undefined);
        notice('本地星图已恢复。');
      }
    } catch (issue) { report(`恢复失败：${errorText(issue)}`); }
    finally { setBackupBusy(false); }
  }

  async function recoverNetworks() {
    const preserve = active.index === null ? '' : '并另存损坏的索引';
    if (!window.confirm(`仅重建网络列表${preserve}？将按编号找回 ${networks.length} 个个人网络，不替换任何论文，也不导入备份。`)) return;
    setBackupBusy(true);
    try {
      showWorkspace(await withWorkspaceLock(storage => recoverNetworkIndex(storage, active)));
      notice(`已找回 ${networks.length} 个个人网络。请核对内容，在「管理网络」中重新命名。`);
    } catch (issue) { report(`找回网络失败：${errorText(issue)}`); }
    finally { setBackupBusy(false); }
  }

  const searchTerm = query.trim().toLocaleLowerCase();
  const filtered = useMemo(() => {
    return graph.nodes.filter((node) => (!filter || node.family === filter) &&
      (!tagFilter || node.tags?.some(tag => tag.toLocaleLowerCase() === tagFilter.toLocaleLowerCase())) &&
      (!searchTerm || [node.shortName, node.title, node.arxivId, node.doi, node.paperUrl, ...(node.tags ?? []),
        ...(node.authors ?? []), ...(node.sections?.map(section => section.title) ?? [])]
        .join(' ').toLocaleLowerCase().includes(searchTerm)));
  }, [filter, graph.nodes, searchTerm, tagFilter]);
  const visibleNodeIds = useMemo(() => filtered.map(node => node.id), [filtered]);
  const open = view.ids.flatMap((id) => graph.nodes.find((node) => node.id === id) ?? []);
  const anchorFor = (node: Neuron3DNode) => node.anchors.find((anchor) => anchor.id === selected[node.id]) ??
    node.anchors.find((anchor) => anchor.type === 'formula') ?? node.anchors[0];
  const linkSource = dragging ?? draft;
  const ghostCount = graph.nodes.filter((node) => node.type === 'ghost').length;
  const micro = view.phase === 'micro';
  const workspaceName = workspace === storageKey ? '原星图' : networks.find(network => network.key === workspace)?.name ?? '未定位网络';
  const filtering = Boolean(searchTerm || filter || tagFilter);
  const visibleNetworks = useMemo(() => {
    const term = networkQuery.trim().toLocaleLowerCase();
    return networks.filter(network => !term || network.name.toLocaleLowerCase().includes(term));
  }, [networkQuery, networks]);
  const notification = toast && <div className={`toast ${toast.type}`} role={toast.type === 'error' ? 'alert' : 'status'}>
    {toast.text}<button type="button" className="icon-button" aria-label="关闭提示" onClick={() => setToast(undefined)}>×</button>
  </div>;

  return <main className="app-shell" data-view={view.phase} data-layout={layout} data-catalog={catalogOpen && !micro} aria-busy={switching}
    onPointerMoveCapture={(event) => {
      pointerScreen.current = { clientX: event.clientX, clientY: event.clientY };
    }}>
    <Suspense fallback={<div className="space-fallback" role="status">正在加载三维星图…</div>}>
      {switching ? <div className="space-fallback" role="status">正在切换网络…</div> :
        layout === 'network' ? <NetworkBoard key={workspace} graph={graph} visible={visibleNodeIds} filtering={filtering} hidden={micro}
        tagFilter={tagFilter} onClearFilters={clearFilters} onTagSelect={tag => {
          setQuery(''); setFilter(undefined);
          setCatalogHidden(false);
          setTagFilter(current => current?.toLocaleLowerCase() === tag.toLocaleLowerCase() ? undefined : tag);
        }}
        draft={linkSource} onOpen={focus} onLink={link} onEdge={barrage} onIssue={report}
        onAdd={canAdd ? () => setModal({ type: 'paper' }) : undefined} onMove={(id, update) =>
          commitGraph(current => graphSchema.parse({ ...current, nodes: current.nodes.map(node => node.id === id
            ? { ...node, boardPosition: update(node.boardPosition) } : node) }))} /> : webgl ? <Connectome graph={graph} view={view} catalogOpen={catalogOpen}
        draft={linkSource} snap={snap} worldPointer={worldPointer}
        pointerScreen={pointerScreen} refreshWorldPointer={refreshWorldPointer}
        onFocus={focus} onArrived={arrived} onOverview={overview} onBarrage={barrage} onEndpoint={link} onIssue={report} /> :
        <WebGLFallback view={view} onArrived={arrived} />}
    </Suspense>
    <div className="space-vignette" aria-hidden="true" />
    <header className="app-header">
      <Logo />
      {!micro && <div className="workspace-actions">
        <button className="workspace-manage" aria-label="管理网络" disabled={switching || readOnly || problem === 'index'}
          title={`管理网络 · ${workspaceName}`} onClick={() => {
          setNetworkName('');
          setNetworkQuery('');
          setModal({ type: 'networks' });
        }}>
          <Icon name="layers" /><span>{workspaceName}</span><Icon name="down" size={14} />
        </button>
        <button className="workspace-toggle" disabled={switching || Boolean(storageError)}
          title={workspace === storageKey ? '打开最近使用的个人网络' : '查看内置示例网络'}
          onClick={() => void switchWorkspace(workspace === storageKey ? undefined : storageKey)}>
          <Icon name="swap" size={14} />
          {workspace === storageKey ? networks.length ? `进入我的网络 · ${networks.length} 个` : '进入我的网络 · 新建' : '切回原星图'}
        </button>
      </div>}
      <nav className="toolbar" aria-label="星图工具">
        <button className="tool-button" disabled={switching} aria-label="本地备份" title="本地备份" onClick={() => { setRestore(undefined); setModal({ type: 'backup' }); }}><Icon name="backup" /><span>本地备份</span></button>
        <button className="tool-button ghost-button" disabled={!canAdd} aria-label="新建假说" title="新建假说 · Alt+G" onClick={() => setModal({ type: 'ghost', position: defaultPlacement() })}><Icon name="hypothesis" /><span>新建假说</span></button>
        <button className="primary-button" disabled={!canAdd} onClick={() => setModal({ type: 'paper' })}><Icon name="add" />添加论文</button>
      </nav>
    </header>

    {dropReady && !modal && <div className="drop-overlay" role="status">
      <Icon name="upload" size={32} /><strong>松开以导入论文</strong><span>每次一份 PDF、Markdown 或论文链接</span>
    </div>}

    {storageError && <div className="storage-warning" role="alert">
      <span>{workspace && `「${workspaceName}」`}{storageError}</span>
      {stale ? <button className="flat-button" onClick={() => window.location.reload()}>刷新页面</button> :
        !readOnly && problem === 'graph' && <button className="flat-button" disabled={backupBusy} onClick={() => {
          if (window.confirm(`确认用${workspace === storageKey ? '内置示例' : '空白网络'}重建「${workspaceName}」？将替换该网络损坏的缓存，此操作不可撤销。`)) {
            void restoreBackup(graph);
          }
        }}>用当前星图重建缓存</button>}
    </div>}

    {!micro && <section className="intro" aria-label="星图概览">
      <h1>{layout === 'network' ? <>我的研究<span>网络</span></> : <>论文认知<span>星图</span></>}</h1>
      {graph.nodes.length > 0 && <div className="metrics" aria-label="星图统计">
        <span><strong>{graph.nodes.length - ghostCount}</strong> 论文</span>
        <span><strong>{graph.edges.length}</strong> 关联</span>
        <span><strong>{ghostCount}</strong> 假说</span>
      </div>}
      <div className="view-switch" role="group" aria-label="网络视图">
        <button type="button" aria-pressed={layout === 'network'} onClick={() => chooseLayout('network')}><Icon name="board" />二维网络</button>
        <button type="button" aria-pressed={layout === 'space'} onClick={() => chooseLayout('space')}><Icon name="cube" />三维星图</button>
      </div>
      {graph.nodes.length > 0 && <button type="button" className="catalog-toggle" aria-controls="catalog"
        aria-expanded={catalogOpen} aria-label={catalogOpen ? '收起论文索引' : '展开论文索引'}
        title={`${catalogOpen ? '收起' : '展开'}论文索引 · / 搜索`} onClick={() => setCatalogHidden(!catalogHidden)}>
        <Icon name="panel" size={18} />{!catalogOpen && filtering && <i className="live-dot" />}
      </button>}
    </section>}

    {graph.nodes.length > 0 && <aside id="catalog" className="catalog" aria-label="论文索引"
      hidden={switching || micro || !catalogOpen} onKeyDown={navigateCatalog}>
      <div className="catalog-title"><h2>论文索引</h2><span className="catalog-count" aria-live="polite">
        {filtering ? `${filtered.length} / ${graph.nodes.length}` : graph.nodes.length}
      </span></div>
      <div className="search-label"><Icon name="search" />
        <input ref={search} aria-label="搜索论文" aria-keyshortcuts="/" title="搜索论文、章节、标签、作者或编号"
          placeholder="搜索论文、章节、标签…" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
        {query ? <button type="button" aria-label="清空搜索" onClick={() => { setQuery(''); search.current?.focus(); }}>
          <Icon name="close" />
        </button> : <kbd aria-hidden="true">/</kbd>}
      </div>
      {(tagFilter || filter) && <div className="active-tag-filter" role="status">
        <span>{tagFilter ? `自定义标签 · ${tagFilter}` : filter && `分类 · ${families[filter].label}`}</span>
        <button type="button" aria-label={tagFilter ? `清除标签筛选：${tagFilter}` : '清除分类筛选'}
          onClick={() => { setTagFilter(undefined); setFilter(undefined); search.current?.focus(); }}>清除</button>
      </div>}
      <div className="catalog-list" ref={results}>
        {filtered.map((node) => {
          const matchingSection = searchTerm && node.sections?.find(section => section.title.toLocaleLowerCase().includes(searchTerm));
          const descriptions = [
            matchingSection && `catalog-match-${node.id}`,
            node.studyChapter !== undefined && `catalog-progress-${node.id}`,
          ].filter(Boolean).join(' ');
          return <button key={node.id} className="catalog-row" style={{ '--family': families[node.family].color } as CSSProperties}
            aria-label={`打开 ${node.shortName}`} aria-describedby={descriptions || undefined}
            title={node.title} onClick={(event) => {
              returnTo.current = search.current && document.activeElement === search.current ? search.current : event.currentTarget;
              focus(node.id, event.shiftKey);
            }}>
          <span className={`catalog-dot ${node.type === 'ghost' ? 'is-ghost' : ''}`} aria-hidden="true" />
            <span className="catalog-text"><strong>{node.shortName}</strong><small>
              {node.type === 'ghost' ? '前向假说' : families[node.family].label}
            </small>{node.studyChapter !== undefined && <small className="catalog-progress" id={`catalog-progress-${node.id}`}>
              读至第 {String(node.studyChapter + 1).padStart(2, '0')} 节
            </small>}{matchingSection && <small className="catalog-match" id={`catalog-match-${node.id}`}
              title={`匹配精读章节：${matchingSection.title}`}>
              章节 · {matchingSection.title}
            </small>}</span>
          <span className="catalog-year">{node.year}</span><span className="catalog-arrow"><Icon name="open" size={14} /></span>
          </button>;
        })}
        {!filtered.length && <div className="catalog-empty">
          <p>未找到匹配的论文或假说</p>
          <button type="button" onClick={() => { clearFilters(); search.current?.focus(); }}>清除全部筛选</button>
        </div>}
      </div>
      <p className="catalog-help"><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Enter</kbd> 打开 <kbd>Esc</kbd> 返回</p>
    </aside>}

    {micro && <section className="workbench" aria-label="微观研读区">
      <button type="button" tabIndex={-1} aria-label="关闭微观工坊" className="workbench-dismiss" onClick={(event) => {
        if (event.shiftKey) {
          window.dispatchEvent(new CustomEvent('paperneuron:shift-compare', {
            detail: { clientX: event.clientX, clientY: event.clientY },
          }));
        } else overview();
      }}
        onWheel={(event) => { if (event.deltaY > 0) overview(); }} />
      <div className="workbench-bar">
        <button className="tool-button" onClick={overview}>← 返回星图</button>
        <label className="compare-select">并排比较
          <select aria-label="选择对比论文" value={view.ids[1] ?? ''} onChange={(event) => {
            const id = event.currentTarget.value;
            if (id) focus(id, true);
            else if (view.ids[1]) dispatch({ type: 'close-paper', id: view.ids[1] });
          }}>
            <option value="">选择另一节点</option>
            {graph.nodes.filter((node) => node.id !== view.ids[0]).map((node) => <option value={node.id} key={node.id}>{node.shortName}</option>)}
          </select>
        </label>
      </div>
      <div className={`workbench-panels ${open.length > 1 ? 'has-compare' : ''}`}>
        <Suspense fallback={<p role="status">正在载入微观工坊…</p>}>{open.map((node) => {
          const other = open.find((item) => item.id !== node.id);
          const otherAnchor = other && anchorFor(other);
          return <Workshop key={node.id} node={node} active={anchorFor(node)} draft={linkSource}
            jump={jump?.nodeId === node.id ? jump : undefined}
            peer={other && otherAnchor ? { label: other.shortName, anchor: otherAnchor } : undefined}
            onStudio={() => setModal({ type: 'studio', node })}
            onConnect={target => beginEdge({ nodeId: node.id }, { nodeId: target })}
            network={graph} onBarrage={barrage}
            onStudyProgress={saveStudyProgress}
            onClose={() => dispatch({ type: 'close-paper', id: node.id })}
            onEdit={excerpt => setModal({ type: 'edit', node, excerpt })}
            onActivate={() => setModal({ type: 'paper', ghost: node })} onLink={link} onDrag={setDragging} onSnap={snapTo} onDrop={beginEdge}
            onSelect={(id, anchor) => setSelected((previous) => ({ ...previous, [id]: anchor }))} onIssue={report} />;
        })}</Suspense>
      </div>
    </section>}

    {linkSource && <div className="link-status" role="status"><span>⌾</span> 选择另一节点的树突或胞体完成突触
      <button className="flat-button" onClick={() => { setDraft(undefined); setDragging(undefined); setSnap(undefined); }}>取消连线</button>
    </div>}

    <footer className="app-footer">
      {!micro ? <div className="family-legend" aria-label="研究分类筛选">
        {Object.entries(families).filter(([id]) => graph.nodes.some(node => node.family === id)).map(([id, value]) => <button key={id} type="button" aria-pressed={filter === id}
          style={{ '--family': value.color } as CSSProperties} onClick={() => {
            setTagFilter(undefined);
            setFilter(filter === id ? undefined : familyFrom(id));
          }}>
          <span />{value.label}</button>)}
      </div> : <span className="interaction-hint">Esc 返回 · 选择另一篇论文并排比较 · 精读正文聚焦后按 ← / → 切换章节</span>}
      {!micro && graph.nodes.length > 0 && <span className="interaction-hint">{layout === 'network' ? '拖入 PDF、Markdown 或论文链接即可导入' : '拖动旋转 · 右键平移 · 滚轮缩放 · 双击研读'}</span>}
      <div className="footer-right"><span className="save-label"><i className={`live-dot ${storageError ? 'is-error' : ''}`} />{storageError ? '未保存' : '本地存储'}</span>
        {layout === 'space' && <button className="tool-button reset-button" onClick={() => dispatch({ type: 'reset' })}><Icon name="reset" size={14} /> 重置视界</button>}</div>
    </footer>

    {!modal && notification}

    {modal && <Suspense fallback={<div className="space-fallback" role="status">正在加载工具…</div>}>
    <Sheet title={modal.type === 'networks' ? '管理个人网络' : modal.type === 'paper' ? (modal.ghost ? '激活虚节点' : '添加论文') : modal.type === 'ghost' ? '新建前向假说' :
      modal.type === 'studio' ? '编写精读章节' : modal.type === 'edit' ? '编辑本地笔记' : modal.type === 'edge' ? (modal.edge ? '突触思考弹幕' : '连接两个锚点') : '本地备份与恢复'}
      description={modal.type === 'networks' ? `每个个人网络独立保存论文与突触；原星图保持不变。最多创建 ${personalNetworkLimit} 个本机网络。` :
        modal.type === 'paper' ? 'PDF 在本机解析。查询、读取全文或未填标题直接提交编号时，仅向 arXiv / Crossref 查询该编号。' :
        modal.type === 'studio' ? '按页对照原文，保存前可自由编辑。PDF 文本只在本机；备份包含笔记与摘录，不包含原文。' :
        modal.type === 'ghost' ? '先记录你的直觉，再选择论文证实或修正它。' : modal.type === 'edit' ? '标准 Markdown，支持独立 LaTeX 公式块。' :
          modal.type === 'edge' ? '光子由起点流向终点；支持 $...$ 数学记号。' : '使用可阅读、可版本管理的 JSON 与 Markdown 文件。'}
      onClose={() => {
        if (switching || (modal.type === 'backup' && backupBusy)) return;
        if (!confirmDiscard('关闭')) return;
        setModal(undefined); setRestore(undefined); setToast(undefined);
      }}>
      {modal.type === 'paper' && <><PaperForm ghost={modal.ghost} position={modal.ghost?.position ?? defaultPlacement()}
        file={modal.file?.name.match(/\.pdf$/i) ? modal.file : undefined} reference={modal.reference}
        onDirty={setEditorDirty} onSave={(paper) => addPaper(paper, modal.ghost)} />
        {!modal.ghost && <ImportNote position={defaultPlacement()} onSave={async paper => {
          if (confirmDiscard(`导入 Markdown「${paper.shortName}」`)) await addPaper(paper);
        }}
          dropped={modal.file?.name.match(/\.(md|markdown)$/i) ? modal.file : undefined} />}</>}
      {modal.type === 'ghost' && <GhostForm position={modal.position} onSave={addPaper} onDirty={setEditorDirty} />}
      {modal.type === 'edit' && <NoteForm node={modal.node} excerpt={modal.excerpt} onSave={saveNote} onDirty={setEditorDirty}
        onRemove={() => removePaper(modal.node)} />}
      {modal.type === 'studio' && <Studio node={modal.node} onSave={saveNote} onDirty={setEditorDirty} onIssue={report} />}
      {modal.type === 'edge' && <EdgeForm graph={graph} {...modal} onSave={saveEdge} onJump={jumpTo} onDirty={setEditorDirty}
        onRemove={async () => {
          try { await commitGraph({ ...graph, edges: graph.edges.filter(edge => edge.id !== modal.edge?.id) }); }
          catch (issue) { report(errorText(issue)); return; }
          setModal(undefined); notice('已删除突触。');
        }} />}
      {modal.type === 'networks' && <fieldset className="dialog-form network-manager" disabled={switching}>
        <button type="button" className={`personal-network ${workspace === storageKey ? 'is-current' : ''}`}
          onClick={() => void switchWorkspace(storageKey)}>
          <span><strong>原星图</strong><small>内置研究示例 · {workspace === storageKey ? '当前网络' : '切换'}</small></span>
          {workspace === storageKey && <span aria-hidden="true">✓</span>}
        </button>
        <label className="network-search">搜索个人网络<input aria-label="搜索个人网络" value={networkQuery}
          onChange={event => setNetworkQuery(event.target.value)} placeholder={`按名称筛选 · ${networks.length} 个`} /></label>
        <div className="network-list">
          {visibleNetworks.map(network => <section key={network.key}
            className={`personal-network ${workspace === network.key ? 'is-current' : ''}`}
            aria-label={`个人网络 ${network.name}`}>
            <div className="network-manager-row">
              <strong>{network.name}</strong>
              {workspace === network.key ? <span className="annotation">当前网络</span> :
                <button type="button" className="flat-button" onClick={() => void switchWorkspace(network.key)}>切换</button>}
            </div>
            <form className="paper-tools" onSubmit={event => renameNetwork(event, network)}>
              <label>重命名<input name="name" aria-label={`重命名 ${network.name}`} defaultValue={network.name}
                maxLength={64} required /></label>
              <button type="submit" className="flat-button">保存名称</button>
              <button type="button" className="flat-button danger-button" disabled={networks.length === 1}
                onClick={() => removeNetwork(network)}>删除网络</button>
            </form>
          </section>)}
          {!visibleNetworks.length && <p className="annotation">没有匹配的个人网络。</p>}
        </div>
        <form className="network-create" onSubmit={createNetwork}>
          <label>新网络名称<input aria-label="新网络名称" value={networkName}
            onChange={event => setNetworkName(event.target.value)} maxLength={64} required
            placeholder="例如：Diffusion Reading Group" /></label>
          <button type="submit" className="primary-button">创建并切换</button>
        </form>
      </fieldset>}
      {modal.type === 'backup' && <div className="dialog-form">
        <p className="annotation">当前：{workspaceName}。备份为明文，含引文和笔记，不含 PDF 全文缓存。</p>
        {readOnly && <p className="form-error">{active.error}</p>}
        {stale && <p role="alert" className="form-error">{conflict}此处下载的 ZIP 仅含本页的旧数据。</p>}
        {!readOnly && problem === 'index' && <>
          <p className="form-error">索引{active.index === null ? '缺失' : '损坏'}。检测到 {networks.length} 个个人网络。找回或恢复时将{active.index !== null && '另存原索引，'}按编号重建列表，不改写原有论文。</p>
          {networks.length > 0 && <button className="flat-button" disabled={backupBusy} onClick={() => void recoverNetworks()}>找回已有网络</button>}
        </>}
        {recoveryFull && <p className="form-error">已达 {personalNetworkLimit} 个网络上限。请先{problem === 'index' ? '找回已有网络，' : ''}在「管理网络」中切换到目标网络，核对并备份后再恢复。</p>}
        {!readOnly && problem === 'graph' && <p className="form-error">此网络的缓存无法读取。可从备份恢复，其他网络不受影响。</p>}
        <button className="primary-button" disabled={!canExport} onClick={download}>下载星图 ZIP</button>
        {window.showDirectoryPicker && <>
          <p className="annotation">建议选空目录。复用时先暂存上次备份，再更新同名笔记；清理旧笔记前会要求确认。</p>
          <button className="flat-button" disabled={backupBusy || readOnly || stale || !canExport} onClick={() => void saveFolder()}>写入本地目录</button>
          <button className="flat-button" disabled={backupBusy || readOnly} onClick={() => void restoreFolder()}>从本地目录读取备份</button>
        </>}
        <label className="file-drop">选择 ZIP 恢复
          <input type="file" accept=".zip,application/zip" disabled={backupBusy || readOnly} onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            setToast(undefined);
            setRestore(undefined);
            if (!file) return;
            setBackupBusy(true);
            try {
              const { archiveLimit, unpackGraph } = await import('./archive');
              if (file.size > archiveLimit) throw new Error('归档超过 16 MiB。');
              setRestore(unpackGraph(new Uint8Array(await file.arrayBuffer())));
            }
            catch (error) { report(`无法导入归档：${errorText(error)}`); }
            finally { setBackupBusy(false); }
          }} />
        </label>
        {restore && <>
          <p>归档包含 {restore.nodes.length} 个节点和 {restore.edges.length} 条突触。
            {stale ? '恢复目标已变更，请刷新后重新选择。' : workspace ? `恢复将替换「${workspaceName}」。` :
              recoveryFull ? '无法新建恢复目标。' : '仅可恢复到新网络。'}原文须重新关联；旧缓存可在本地备份中清除。</p>
          <button className="primary-button" disabled={backupBusy || stale || readOnly || recoveryFull}
            onClick={() => void restoreBackup(restore)}>{workspace ? '确认替换当前星图' : '确认恢复到新网络'}</button>
        </>}
        <button className="flat-button" disabled={backupBusy || readOnly} onClick={async () => {
          if (!window.confirm('清除该站点全部网络的 PDF 原文缓存？此操作无法撤销。精读章节和引文仍保留，需重新关联 PDF。')) return;
          setBackupBusy(true);
          try {
            const { purgeSources } = await import('./source-store');
            await purgeSources();
            setModal(undefined); notice('已清除本站全部 PDF 文本缓存。');
          } catch (issue) { report(`无法清除缓存：${errorText(issue)}`); }
          finally { setBackupBusy(false); }
        }}>清除所有本机 PDF 原文缓存</button>
      </div>}
      {notification}
    </Sheet>
    </Suspense>}
  </main>;
}

function familyFrom(value: string): Family {
  if (value === 'general' || value === 'diffusion_sde' || value === 'flow_matching' || value === 'dense_geometry' ||
    value === 'optimal_transport' || value === 'foundations') return value;
  throw new Error(`Unknown family: ${value}`);
}

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { errorText } from './errors';
import { Icon } from './Icon';
import { families, synapseTypes, type BoardPosition, type Endpoint, type Graph } from './model';

type Move = (position?: BoardPosition) => BoardPosition;
type Props = {
  graph: Graph;
  visible: string[];
  filtering: boolean;
  hidden: boolean;
  draft?: Endpoint;
  tagFilter?: string;
  onOpen: (id: string) => void;
  onLink: (endpoint: Endpoint) => void;
  onEdge: (id: string) => void;
  onMove: (id: string, update: Move) => Promise<void>;
  onIssue: (message: string) => void;
  onAdd?: () => void;
  onClearFilters: () => void;
  onTagSelect: (tag: string) => void;
};
type Drag = { id: string; x: number; y: number; position: BoardPosition; zoom: number };
type Target = { mode: 'fit' | 'results' | 'paper'; index: number };
const cardWidth = 224;
const cardHeight = 150;
const minZoom = 0.25;
const maxZoom = 1.5;
const bounded = (value: number) => Math.min(32000, Math.max(0, Math.round(value)));

function gridPosition(slot: number): BoardPosition {
  // Continue in a new four-column strip if manual placements obstruct the original 500 slots.
  const column = slot % 4 + Math.floor(slot / 500) * 4;
  return [24 + column * 280, 24 + Math.floor(slot % 500 / 4) * 210];
}

function placeCards(nodes: Graph['nodes']) {
  const positions = new Map<string, BoardPosition>();
  const manual = nodes.flatMap(node => node.boardPosition ? [node.boardPosition] : []);
  const free = ([x, y]: BoardPosition) => manual.every(([left, top]) =>
    Math.abs(x - left) >= cardWidth || Math.abs(y - top) >= cardHeight);
  const reserved = new Set<number>();
  nodes.forEach(({ id, boardPosition }, i) => {
    if (boardPosition) positions.set(id, boardPosition);
    else {
      const position = gridPosition(i);
      if (free(position)) {
        positions.set(id, position);
        reserved.add(i);
      }
    }
  });
  let slot = 0;
  for (const { id } of nodes) {
    if (positions.has(id)) continue;
    while (reserved.has(slot) || !free(gridPosition(slot))) slot++;
    positions.set(id, gridPosition(slot++));
  }
  return positions;
}

function EmptyBoard({ onAdd }: Pick<Props, 'onAdd'>) {
  if (!onAdd) return <div className="board-empty"><div><h2>暂时无法编辑网络</h2>
    <p>请先查看上方提示，保留现有浏览器数据。</p></div></div>;
  return <div className="board-empty">
    <div>
      <svg className="empty-graph" viewBox="0 0 280 136" fill="none" aria-hidden="true">
        <g stroke="#315875">
          <ellipse cx="140" cy="68" rx="117" ry="41" strokeDasharray="3 5" transform="rotate(-12 140 68)" />
          <circle cx="140" cy="68" r="61" />
          <circle cx="140" cy="68" r="51" fill="#12344c" fillOpacity=".6" />
        </g>
        <path d="M39 85C74 85 74 58 108 58M170 86C201 86 208 51 242 51" stroke="#56bac8" strokeWidth="1.6" />
        <g stroke="#7be1e2" strokeWidth="1.6" strokeLinejoin="round">
          <circle cx="39" cy="85" r="7" fill="#195066" />
          <circle cx="242" cy="51" r="7" fill="#195066" />
          <path d="M113 38h33l20 20v40h-53z" fill="#143950" />
          <path d="M146 39v19h19M124 66h30m-30 10h30m-30 10h17" />
        </g>
        <circle cx="195" cy="44" r="3.5" fill="#94a7ff" />
        <circle cx="87" cy="99" r="3.5" fill="#83eee3" />
        <path d="M62 32v10m-5-5h10M218 95v8m-4-4h8" stroke="#8eafd0" strokeLinecap="round" />
      </svg>
      <h2>从你的第一篇论文开始</h2>
      <p>拖入 PDF、Markdown 或论文链接<br />也可以输入 arXiv 号、DOI，或手动建卡</p>
      <button type="button" className="primary-button" onClick={onAdd}><Icon name="upload" size={18} />导入第一篇论文</button>
      <p className="annotation"><Icon name="lock" size={14} />本地文件不自动上传 · 模型辅助默认关闭</p>
    </div>
  </div>;
}

function placeEdges(edges: Graph['edges'], positions: Map<string, BoardPosition>, visibleIds: Set<string>) {
  const laneCounts = new Map<string, number>();
  const links = edges.filter(edge => visibleIds.has(edge.sourceNodeId) && visibleIds.has(edge.targetNodeId)).map(edge => {
    const pair = [edge.sourceNodeId, edge.targetNodeId].sort().join('\0');
    const lane = laneCounts.get(pair) ?? 0;
    laneCounts.set(pair, lane + 1);
    return { edge, pair, lane };
  });
  const rows = new Map<number, { left: number; top: number }[]>();
  function placeLabel(left: number, preferred: number) {
    for (let i = 0; ; i++) {
      const top = preferred + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 30;
      if (top < 16) continue;
      const row = Math.floor(top / 30);
      let occupied = false;
      for (let y = row - 1; y <= row + 1; y++) {
        if (rows.get(y)?.some(label => Math.abs(label.left - left) < 184 && Math.abs(label.top - top) < 28)) {
          occupied = true;
          break;
        }
      }
      if (occupied) continue;
      const labels = rows.get(row) ?? [];
      labels.push({ left, top });
      rows.set(row, labels);
      return top;
    }
  }
  return links.map(({ edge, pair, lane }) => {
    const [sx, sy] = positions.get(edge.sourceNodeId)!;
    const [tx, ty] = positions.get(edge.targetNodeId)!;
    const x = (sx + tx + cardWidth) / 2;
    const y = (sy + ty + cardHeight) / 2;
    // Route long links along the gutter rather than through the intervening cards.
    const dx = Math.abs(sy - ty) > 2 * cardHeight && Math.abs(sx - tx) < cardWidth
      ? (cardWidth + Math.abs(sx - tx)) / 2 + 24 : 0;
    const dy = Math.abs(sx - tx) > 2 * cardWidth && Math.abs(sy - ty) < cardHeight
      ? (cardHeight + Math.abs(sy - ty)) / 2 + 24 : 0;
    const vertical = Math.abs(ty - sy) > Math.abs(tx - sx);
    const middle = (laneCounts.get(pair)! - 1) / 2;
    const offset = lane - middle;
    const left = Math.max(92, x + dx + (vertical ? offset * 24 : 0));
    const top = placeLabel(left, Math.max(y + dy, middle * 30 + 16) + offset * 30);
    const path = `M${sx + cardWidth / 2} ${sy + cardHeight / 2} Q${2 * left - x} ${2 * top - y} ${tx + cardWidth / 2} ${ty + cardHeight / 2}`;
    return { edge, path, left, top, arrow: vertical ? (ty > sy ? '↓' : '↑') : (tx > sx ? '→' : '←') };
  });
}

export default function NetworkBoard({ graph, visible, filtering, hidden, draft, tagFilter, ...actions }: Props) {
  const [preview, setPreview] = useState<{ id: string; position: BoardPosition }>();
  const [camera, setCamera] = useState({ zoom: 1, left: 0, top: 0 });
  const { zoom } = camera;
  // Scroll offsets cannot be negative. Shift only the rendered content, not the stored card positions.
  const insetX = Math.max(0, -camera.left);
  const insetY = Math.max(0, -camera.top);
  const [target, setTarget] = useState<Target>();
  const drag = useRef<Drag>();
  const pan = useRef<{ left: number; top: number }>();
  const scroll = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => placeCards(graph.nodes), [graph.nodes]);
  const positions = useMemo(() => preview ? new Map(layout).set(preview.id, preview.position) : layout, [layout, preview]);
  const visibleKey = visible.join('\0');
  const nodeMap = new Map(graph.nodes.map(node => [node.id, node]));
  const visibleIds = useMemo(() => new Set(visible), [visible]);
  const nodes = graph.nodes.filter(node => visibleIds.has(node.id));
  const hasCards = nodes.length > 0;
  const selected = target && nodes[target.index];
  const edges = useMemo(() => placeEdges(graph.edges, positions, visibleIds), [graph.edges, positions, visibleIds]);
  const width = Math.max(800, ...nodes.map(node => positions.get(node.id)![0] + cardWidth + 32),
    ...edges.map(({ left }) => left + 100));
  const height = Math.max(300, ...nodes.map(node => positions.get(node.id)![1] + cardHeight + 32),
    ...edges.map(({ top }) => top + 24));

  useLayoutEffect(() => {
    if (filtering && hasCards) setTarget({ mode: 'results', index: 0 });
    else {
      setTarget(undefined);
      setCamera(current => ({ zoom: current.zoom < minZoom ? 1 : current.zoom, left: 0, top: 0 }));
    }
  }, [visibleKey, filtering]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!target || !selected || !viewport || !viewport.clientWidth) return;
    const availableWidth = Math.max(1, viewport.clientWidth - 24);
    const availableHeight = Math.max(1, viewport.clientHeight - 24);
    const bounds = nodes.reduce((current, node) => {
      const [x, y] = positions.get(node.id)!;
      return { left: Math.min(current.left, x), top: Math.min(current.top, y),
        right: Math.max(current.right, x + cardWidth), bottom: Math.max(current.bottom, y + cardHeight) };
    }, { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
    for (const { left, top } of edges) {
      bounds.left = Math.min(bounds.left, left - 90);
      bounds.top = Math.min(bounds.top, top - 14);
      bounds.right = Math.max(bounds.right, left + 90);
      bounds.bottom = Math.max(bounds.bottom, top + 14);
    }
    const fit = Math.min(maxZoom, availableWidth / (bounds.right - bounds.left), availableHeight / (bounds.bottom - bounds.top));
    const readable = Math.min(availableWidth / cardWidth, availableHeight / cardHeight,
      target.mode === 'results' && zoom >= minZoom ? zoom : 1);
    const next = target.mode === 'fit' ? fit : readable;
    const all = target.mode === 'fit' || (target.mode === 'results' && fit >= next);
    const [x, y] = positions.get(selected.id)!;
    setCamera({
      zoom: next,
      left: (all ? bounds.left + bounds.right : 2 * x + cardWidth) * next / 2 - viewport.clientWidth / 2,
      top: (all ? bounds.top + bounds.bottom : 2 * y + cardHeight) * next / 2 - viewport.clientHeight / 2,
    });
    const { offsetWidth, offsetHeight } = viewport;
    const resize = new ResizeObserver(() => {
      if (viewport.offsetWidth && viewport.offsetHeight &&
          (viewport.offsetWidth !== offsetWidth || viewport.offsetHeight !== offsetHeight)) {
        setTarget(current => current && { ...current });
      }
    });
    resize.observe(viewport, { box: 'border-box' });
    return () => resize.disconnect();
  }, [target]);

  useLayoutEffect(() => {
    scroll.current?.scrollTo(camera.left, camera.top);
  }, [camera]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!viewport) return;
    function wheel(event: WheelEvent) {
      if ((!event.ctrlKey && !event.metaKey) || !viewport) return;
      event.preventDefault();
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * viewport.clientHeight : event.deltaY;
      if (zoom < minZoom && delta < 0 && !(event.target instanceof Element && event.target.closest('.board-card'))) {
        setTarget({ mode: 'paper', index: target?.index ?? 0 });
        return;
      }
      const bounds = viewport.getBoundingClientRect();
      const x = event.clientX - bounds.left - viewport.clientLeft;
      const y = event.clientY - bounds.top - viewport.clientTop;
      const scrollLeft = viewport.scrollLeft - insetX;
      const scrollTop = viewport.scrollTop - insetY;
      setCamera(current => {
        if (delta === 0 || (delta > 0 && current.zoom <= minZoom)) return current;
        const next = Math.max(minZoom, Math.min(maxZoom, current.zoom * Math.exp(-delta * 0.002)));
        if (next === current.zoom) return current;
        // Preserve fractional offsets between wheel ticks, but respect a new pan or scroll.
        const left = current.zoom !== zoom || Math.abs(current.left - scrollLeft) <= 0.5 ? current.left : scrollLeft;
        const top = current.zoom !== zoom || Math.abs(current.top - scrollTop) <= 0.5 ? current.top : scrollTop;
        const ratio = next / current.zoom;
        return { zoom: next, left: (left + x) * ratio - x, top: (top + y) * ratio - y };
      });
    }
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => viewport.removeEventListener('wheel', wheel);
  }, [hasCards, zoom, insetX, insetY, target]);

  async function move(id: string, update: Move) {
    try { await actions.onMove(id, update); }
    catch (issue) { actions.onIssue(`布局未保存：${errorText(issue)}`); }
  }

  function pointerPosition(event: PointerEvent): BoardPosition | undefined {
    const current = drag.current;
    return current && [bounded(current.position[0] + (event.clientX - current.x) / current.zoom),
      bounded(current.position[1] + (event.clientY - current.y) / current.zoom)];
  }

  function stepZoom(step: number) {
    const viewport = scroll.current;
    if (!viewport) return;
    if (zoom < minZoom) { setTarget({ mode: 'paper', index: target?.index ?? 0 }); return; }
    const next = Math.max(minZoom, Math.min(maxZoom, Number((zoom + step).toFixed(2))));
    setCamera({ zoom: next, left: (viewport.scrollLeft - insetX) * next / zoom, top: (viewport.scrollTop - insetY) * next / zoom });
  }

  function locate(offset: number) {
    setTarget({ mode: 'paper', index: ((target?.index ?? 0) + offset + nodes.length) % nodes.length });
  }

  return <section className="network-board" aria-label="自定义论文网络" hidden={hidden}>
    {nodes.length > 0 && <div className="board-toolbar">
      <p className="board-help" hidden={Boolean(selected && nodes.length > 1)} id="board-help">拖动或聚焦后用方向键平移 · 拖动卡片顶部排列 · 依次点击「关联」连线</p>
      {target && selected && nodes.length > 1 && <div className="board-locator" role="group" aria-label="逐篇定位">
        <span>{zoom < minZoom ? '全图预览 · 点标题放大' : '逐篇定位'}</span>
        <button type="button" className="flat-button" aria-label="定位上一篇论文" onClick={() => locate(-1)}>‹</button>
        <button type="button" className="board-locate" aria-label={`定位到 ${selected.shortName}`} title={selected.title}
          onClick={() => locate(0)}>{target.index + 1}/{nodes.length} · {selected.shortName}</button>
        <button type="button" className="flat-button" aria-label="定位下一篇论文" onClick={() => locate(1)}>›</button>
      </div>}
      <div className="board-controls" role="group" aria-label="画布缩放">
        <button type="button" className="flat-button" aria-label="缩小网络" disabled={zoom <= minZoom}
          onClick={() => stepZoom(-0.1)}>−</button>
        <output aria-label="网络缩放比例">{zoom < minZoom ? (zoom * 100).toFixed(1) : Math.round(zoom * 100)}%</output>
        <button type="button" className="flat-button" aria-label="放大网络" disabled={zoom >= maxZoom}
          onClick={() => stepZoom(0.1)}>＋</button>
        <button type="button" className="flat-button" onClick={() => setTarget({ mode: 'fit', index: 0 })}><Icon name="expand" size={14} />适配全部论文</button>
        <button type="button" className="flat-button" aria-label="重置视界"
          title={filtering ? '恢复可读比例并定位首个筛选结果' : '恢复 100% 并回到画布起点'}
          onClick={() => {
            setCamera({ zoom: 1, left: 0, top: 0 });
            setTarget(filtering ? { mode: 'paper', index: 0 } : undefined);
          }}><Icon name="reset" size={15} /></button>
      </div>
    </div>}
    {!graph.nodes.length ? <EmptyBoard onAdd={actions.onAdd} /> : !nodes.length ? <div className="board-empty">
      <div>
        <h2>画布中没有匹配项</h2>
        <button type="button" className="flat-button" onClick={actions.onClearFilters}>显示全部论文</button>
      </div>
    </div> : <div className="board-scroll" ref={scroll} tabIndex={0}
      aria-label="论文网络画布，聚焦后用方向键平移" aria-description="按住 Ctrl 或 Command 并滚动滚轮，可围绕指针位置缩放画布"
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
      onKeyDown={event => {
        if (event.target !== event.currentTarget || event.defaultPrevented ||
            event.ctrlKey || event.metaKey || event.altKey) return;
        const distance = event.shiftKey ? 180 : 60;
        const movement: Record<string, [number, number]> = {
          ArrowLeft: [-distance, 0], ArrowRight: [distance, 0],
          ArrowUp: [0, -distance], ArrowDown: [0, distance],
        };
        const [left, top] = movement[event.key] ?? [0, 0];
        if (left || top) {
          event.preventDefault();
          event.currentTarget.scrollBy(left, top);
        }
      }}
      onPointerDown={event => {
        if (event.pointerType !== 'mouse' || event.button !== 0 || !(event.target instanceof Element) ||
            !event.target.matches('.board-surface, .board-content')) return;
        const viewport = event.currentTarget;
        viewport.setPointerCapture(event.pointerId);
        pan.current = { left: event.clientX + viewport.scrollLeft, top: event.clientY + viewport.scrollTop };
      }}
      onPointerMove={event => {
        if (pan.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.scrollTo(pan.current.left - event.clientX, pan.current.top - event.clientY);
        }
      }}
      onLostPointerCapture={() => { pan.current = undefined; }}>
      <div className="board-surface" style={{ width: width * zoom + insetX, height: height * zoom + insetY,
        minWidth: `calc(100% + ${Math.max(0, camera.left)}px)`, minHeight: `calc(100% + ${Math.max(0, camera.top)}px)` }}>
        <div className="board-content" data-overview={zoom < minZoom}
          style={{ width, height, left: insetX, top: insetY, transform: `scale(${zoom})` }}>
        <svg className="board-lines" width={width} height={height} aria-hidden="true">
          <defs><marker id="network-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0 0 8 4 0 8" fill="none" stroke="currentColor" />
          </marker></defs>
          {edges.map(({ edge, path }) => <path key={edge.id} d={path} markerEnd="url(#network-arrow)" />)}
        </svg>
        {edges.map(({ edge, left, top, arrow }) => {
          const source = nodeMap.get(edge.sourceNodeId)!;
          const target = nodeMap.get(edge.targetNodeId)!;
          const relation = edge.relation ?? synapseTypes[edge.synapseType];
          return <button type="button" key={edge.id} className="board-edge" style={{ left, top }} title={relation}
            aria-label={`编辑关联：${source.shortName} → ${target.shortName} · ${relation}`}
            onClick={() => actions.onEdge(edge.id)}>{relation} {arrow}</button>;
        })}
        {nodes.map(node => {
          const position = positions.get(node.id)!;
          return <article key={node.id} className={`board-card ${draft?.nodeId === node.id ? 'is-linking' : ''}`}
            aria-label={`论文卡片 ${node.shortName}`}
            style={{ left: position[0], top: position[1], '--family': families[node.family].color } as CSSProperties}>
            <button type="button" className="board-move" aria-label={`移动 ${node.shortName}`} aria-describedby="board-help"
              title="拖动排列，或用方向键微调，按住 Shift 加速"
              onPointerDown={event => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { id: node.id, x: event.clientX, y: event.clientY, position, zoom };
              }}
              onPointerMove={event => {
                const next = pointerPosition(event);
                if (next && drag.current?.id === node.id) setPreview({ id: node.id, position: next });
              }}
              onPointerUp={event => {
                const next = pointerPosition(event);
                const original = drag.current;
                if (next && original?.id === node.id &&
                    (next[0] !== original.position[0] || next[1] !== original.position[1])) move(node.id, () => next);
                drag.current = undefined; setPreview(undefined);
              }}
              onPointerCancel={() => { drag.current = undefined; setPreview(undefined); }}
              onLostPointerCapture={() => { drag.current = undefined; setPreview(undefined); }}
              onKeyDown={event => {
                const step = event.shiftKey ? 50 : 10;
                const movements: Record<string, BoardPosition> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0],
                  ArrowUp: [0, -step], ArrowDown: [0, step] };
                const delta = movements[event.key];
                if (!delta) return;
                event.preventDefault();
                move(node.id, (current = position) => [bounded(current[0] + delta[0]), bounded(current[1] + delta[1])]);
              }}>⠿ {node.type === 'ghost' ? '研究假说' : node.tags?.[0] ?? families[node.family].label}</button>
            <button type="button" className="board-open" title={node.title} aria-label={`研读 ${node.shortName}`} onClick={() => actions.onOpen(node.id)}>
              <strong>{node.shortName}</strong><small>{node.title}</small>
            </button>
            {node.tags?.length ? <div className="board-card-tags" aria-label={`${node.shortName} 的自定义标签`}>
              {node.tags.map((tag, index) => <button type="button" key={`${tag}-${index}`}
                className="board-tag" aria-label={`按标签筛选：${tag}`}
                aria-pressed={tagFilter?.toLocaleLowerCase() === tag.toLocaleLowerCase()}
                title={`按「${tag}」筛选`} onClick={() => actions.onTagSelect(tag)}>{tag}</button>)}
            </div> : null}
            <div className="board-card-footer"><span>{node.sections?.length ?? 0} 节精读</span>
              {node.studyChapter !== undefined && <span className="board-progress"
                aria-label={`阅读进度：第 ${node.studyChapter + 1} 节`}
                title={`阅读进度：第 ${node.studyChapter + 1} 节`}>
                读至 {String(node.studyChapter + 1).padStart(2, '0')}
              </span>}
              <button type="button" className="flat-button" aria-pressed={draft?.nodeId === node.id}
                aria-label={`关联 ${node.shortName}`} onClick={() => actions.onLink({ nodeId: node.id })}>关联</button>
            </div>
          </article>;
        })}
        </div>
      </div>
    </div>}
  </section>;
}

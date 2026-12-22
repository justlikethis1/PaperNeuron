import { z } from 'zod';
import { normalizeArxivId } from './arxiv-id.ts';
import { doiId } from './reference.ts';
import { sectionSchema } from './research.ts';

export const families = {
  general: { label: '通用研究', color: '#87e9e9' },
  diffusion_sde: { label: '扩散 / SDE', color: '#f59e0b' },
  flow_matching: { label: '流匹配 / ODE', color: '#38bdf8' },
  dense_geometry: { label: '密集几何', color: '#10b981' },
  optimal_transport: { label: '最优传输', color: '#f472b6' },
  foundations: { label: '数学基础', color: '#a78bfa' },
} as const;

export const synapseTypes = {
  related_work: '相关研究',
  equivalent_proof: '等价证明',
  flaw_fix: '缺陷修正',
  straighten_path: '轨迹拉直',
  domain_transfer: '领域迁移',
  predictive_bridge: '预测桥接',
} as const;

const vec = z.tuple([z.number(), z.number(), z.number()]);
export const boardPositionSchema = z.tuple([
  z.number().min(0).max(32000), z.number().min(0).max(32000),
]);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,140}$/);
const arxiv = z.string().refine((value) => normalizeArxivId(value) === value, '无效的 arXiv 论文号');
const personalChapterLimit = 100;
const builtInChapterLimit = 7;
const step = z.object({ stepTitle: z.string(), latex: z.string(), explanation: z.string() });
const unfolder = z.object({
  steps: z.array(step),
  equivalent: step.optional(),
});
const sandbox = z.object({
  simulationType: z.enum(['trajectory_comparison', 'orthogonal_dimension', 'vector_field']),
  initialParams: z.record(z.string(), z.number()),
});
const code = z.object({
  source: z.string(),
  firstLine: z.number().int().min(1),
  language: z.enum(['python', 'javascript']),
  sourceUrl: z.url({ protocol: /^https$/ }).optional(),
  note: z.string().optional(),
});

export const anchorSchema = z.object({
  id,
  type: z.enum(['formula', 'derivation_step', 'code_block', 'figure']),
  latexSource: z.string().optional(),
  textContent: z.string().optional(),
  codeSnippet: z.string().optional(),
  codeLineRange: z.tuple([z.number().int().min(1), z.number().int().min(1)]).refine(([start, end]) => end >= start).optional(),
  description: z.string().optional(),
  unfolderData: unfolder.optional(),
  comparison: z.array(z.object({ role: z.string(), latex: z.string() })).optional(),
});

export const nodeMetadata = z.object({
  id,
  type: z.enum(['paper', 'ghost', 'math_concept']),
  title: z.string().trim().min(1).max(400),
  shortName: z.string().trim().min(1).max(45),
  year: z.number().int().min(1000).max(9999).optional(),
  authors: z.array(z.string()).optional(),
  family: z.enum(['general', 'diffusion_sde', 'flow_matching', 'dense_geometry', 'optimal_transport', 'foundations']),
  position: vec,
  boardPosition: boardPositionSchema.optional(),
  velocity: vec,
  radius: z.number().min(0.1).max(5),
  anchors: z.array(anchorSchema).max(4000),
  unfolderData: unfolder.optional(),
  sandboxConfig: sandbox.optional(),
  code: code.optional(),
  isGhost: z.boolean().optional(),
  predictiveHypothesis: z.string().max(8000).optional(),
  expectedArxivId: arxiv.optional(),
  arxivId: arxiv.optional(),
  doi: z.string().refine(value => doiId(value) === value, '无效 DOI').optional(),
  paperUrl: z.url({ protocol: /^https$/ }).max(1000).refine(value => {
    const url = URL.canParse(value) && new URL(value);
    return url && !(url.username || url.password || url.search || url.hash);
  }, '请移除链接中的账号、参数和片段').optional(),
  pdfId: z.uuid().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  sections: z.array(sectionSchema).max(personalChapterLimit).optional(),
  studyChapter: z.number().int().min(0).max(personalChapterLimit + builtInChapterLimit - 1).optional(),
});

export const nodeSchema = nodeMetadata.extend({ markdownContent: z.string().max(1_000_000).optional() });

export const edgeSchema = z.object({
  id,
  sourceNodeId: id,
  sourceAnchorId: id.optional(),
  targetNodeId: id,
  targetAnchorId: id.optional(),
  synapseType: z.enum(['related_work', 'equivalent_proof', 'flaw_fix', 'straighten_path', 'domain_transfer', 'predictive_bridge']),
  thoughtBarrage: z.string().max(4000),
  relation: z.string().trim().min(1).max(40).optional(),
  synapticWeight: z.number().min(0.1).max(1),
  hebbianPulseCount: z.number().int().nonnegative(),
  lastActivatedTimestamp: z.number().nonnegative(),
  bezierControlPoints: z.tuple([vec, vec]).optional(),
});

export type ContextAnchor = z.infer<typeof anchorSchema>;
export type Neuron3DNode = z.infer<typeof nodeSchema>;
export type SynapticEdge3D = z.infer<typeof edgeSchema>;
export type Vec3 = z.infer<typeof vec>;
export type BoardPosition = z.infer<typeof boardPositionSchema>;
export type Family = Neuron3DNode['family'];
export type Endpoint = { nodeId: string; anchorId?: string };
export type SimulationType = z.infer<typeof sandbox>['simulationType'];

export const graphSchema = z.object({
  version: z.literal(1),
  nodes: z.array(nodeSchema).max(500),
  edges: z.array(edgeSchema).max(6000),
}).superRefine(({ nodes, edges }, ctx) => {
  const nodeMap = new Map(nodes.map((node) => [node.id, new Set(node.anchors.map((anchor) => anchor.id))]));
  if (nodeMap.size !== nodes.length || new Set(edges.map((edge) => edge.id)).size !== edges.length) {
    ctx.addIssue({ code: 'custom', message: '星图含有重复论文或突触 ID' });
  }
  for (const node of nodes) {
    if (nodeMap.get(node.id)?.size !== node.anchors.length) {
      ctx.addIssue({ code: 'custom', message: `论文 ${node.shortName} 含重复锚点` });
    }
  }
  for (const e of edges) {
    const source = nodeMap.get(e.sourceNodeId);
    const target = nodeMap.get(e.targetNodeId);
    if (!source || !target || e.sourceNodeId === e.targetNodeId ||
      (e.sourceAnchorId && !source.has(e.sourceAnchorId)) || (e.targetAnchorId && !target.has(e.targetAnchorId))) {
      ctx.addIssue({ code: 'custom', message: `突触 ${e.id} 指向不存在或无效的端点` });
    }
  }
});

export type Graph = z.infer<typeof graphSchema>;

export function createEdge(graph: Graph, source: Endpoint, target: Endpoint, type: SynapticEdge3D['synapseType'], thought: string, relation?: string) {
  if (source.nodeId === target.nodeId) throw new Error('请选择另一篇论文或虚节点的端点。');
  if (graph.edges.some((edge) => edge.sourceNodeId === source.nodeId && edge.sourceAnchorId === source.anchorId &&
    edge.targetNodeId === target.nodeId && edge.targetAnchorId === target.anchorId)) {
    throw new Error('这两个端点已经有同方向的突触。请打开现有突触编辑。');
  }
  const edge: SynapticEdge3D = {
    id: crypto.randomUUID(), sourceNodeId: source.nodeId, sourceAnchorId: source.anchorId,
    targetNodeId: target.nodeId, targetAnchorId: target.anchorId, synapseType: type,
    thoughtBarrage: thought.trim(), relation, synapticWeight: 0.25, hebbianPulseCount: 0, lastActivatedTimestamp: Date.now(),
  };
  return graphSchema.parse({ ...graph, edges: [...graph.edges, edge] });
}

export function coactivate(graph: Graph, one: string, two: string) {
  let changed = false;
  const edges = graph.edges.map((edge) => {
    if (!((edge.sourceNodeId === one && edge.targetNodeId === two) ||
      (edge.sourceNodeId === two && edge.targetNodeId === one))) return edge;
    changed = true;
    return {
      ...edge, synapticWeight: Math.min(1, Number((edge.synapticWeight + 0.05).toFixed(2))),
      hebbianPulseCount: edge.hebbianPulseCount + 1, lastActivatedTimestamp: Date.now(),
    };
  });
  return changed ? { ...graph, edges } : graph;
}

export function activateGhost(graph: Graph, ghostId: string, paper: Neuron3DNode) {
  const ghost = graph.nodes.find((node) => node.id === ghostId && node.type === 'ghost');
  if (!ghost) throw new Error('待激活的假说节点已不存在。');
  if (!paper.arxivId) throw new Error('请输入有效的 arXiv 论文号。');
  const canonical = (value: string) => value.toLowerCase().replace(/v\d+$/, '');
  if (graph.nodes.some((node) => node.id !== ghostId && node.arxivId && paper.arxivId &&
    canonical(node.arxivId) === canonical(paper.arxivId))) throw new Error('星图中已存在这篇 arXiv 论文。');

  const inherited = new Set(ghost.anchors.map((anchor) => anchor.id));
  const anchors = paper.anchors.map((anchor) => {
    let id = anchor.id;
    for (let n = 2; inherited.has(id); n++) id = `${anchor.id.slice(0, 130)}_${n}`;
    inherited.add(id);
    return { ...anchor, id };
  });
  const notes = [paper.markdownContent, ghost.markdownContent?.trim() && `## 激活前的研究笔记\n\n${ghost.markdownContent}`]
    .filter(Boolean).join('\n\n');
  const replacement: Neuron3DNode = {
    tags: ghost.tags, ...paper, id: ghost.id, position: ghost.position, velocity: ghost.velocity,
    boardPosition: ghost.boardPosition,
    radius: ghost.radius, type: 'paper', isGhost: false, predictiveHypothesis: ghost.predictiveHypothesis,
    expectedArxivId: ghost.expectedArxivId, anchors: [...anchors, ...ghost.anchors], markdownContent: notes,
  };
  return graphSchema.parse({ ...graph, nodes: graph.nodes.map((node) => node.id === ghostId ? replacement : node) });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { archiveFiles, loadGraph, packGraph, readArchiveFiles, saveGraph, unpackGraph } from '../src/archive.ts';
import { normalizeArxivId } from '../src/arxiv-id.ts';
import { cosineSamples, geometryField, particlesAt, trajectory } from '../src/experiments.ts';
import { activateGhost, coactivate, createEdge, graphSchema } from '../src/model.ts';
import { parseNote, withMarkdown } from '../src/notes.ts';
import { advance, universeFrom } from '../src/physics.ts';
import { seedGraph } from '../src/seed.ts';
import { excerpt, studyLoader } from '../src/studies/library.ts';
import { initialView, viewReducer } from '../src/view-state.ts';
import { loadPersonalNetworks, loadWorkspaceSelection, personalKey, personalNetworksKey, savePersonalNetworks,
  storageKey, workspaceKey } from '../src/local-storage.ts';
import { appendSectionFrame } from '../src/research.ts';

test('Markdown parses standalone formulas in document order without promoting inline or fenced math', () => {
  const node = parseNote('Inline $b$.\n\n```\n$$\nnot an anchor\n$$\n```\n\n$$\na+b\n$$\n\n$$\na+b\n$$', { title: 'Math', position: [1, 2, 3] });
  assert.equal(node.anchors.length, 2);
  assert.notEqual(node.anchors[0].id, node.anchors[1].id);
  const edit = withMarkdown(node, `Prelude\n\n${node.markdownContent}`);
  assert.deepEqual(edit.anchors.map(({ id }) => id), node.anchors.map(({ id }) => id));
  assert.throws(() => parseNote('---\ntitle: invalid\n', { title: 'note', position: [0, 0, 0] }), /frontmatter/);
});

test('repeated formulas keep their identity and annotations across insertions, reordering, removal and backup', () => {
  const section = (title: string) => `## ${title}\n\n$$\nx=y\n$$`;
  const a = section('Trial A'), b = section('Trial B');
  const node = parseNote(a, { title: 'Trials', position: [0, 0, 0] });
  const anchor = node.anchors[0];
  anchor.description = 'Evidence A';
  const first = withMarkdown(node, `${b}\n\n${a}`);
  assert.deepEqual(first.anchors[1], anchor);
  assert.notEqual(first.anchors[0].id, anchor.id);
  const linked = createEdge({ version: 1, nodes: [first, seedGraph.nodes[0]], edges: [] },
    { nodeId: node.id, anchorId: anchor.id }, { nodeId: 'flow' }, 'related_work', 'Trial A');
  const restored = unpackGraph(packGraph(linked));
  assert.equal(restored.edges[0].sourceAnchorId, restored.nodes[0].anchors[1].id);
  const reordered = withMarkdown(restored.nodes[0], `${a}\n\n${b}`);
  assert.deepEqual(reordered.anchors, [anchor, first.anchors[0]]);
  assert.deepEqual(withMarkdown(reordered, b).anchors, [first.anchors[0]]);
});

test('repeated formulas under one heading follow their distinct preceding paragraphs', () => {
  const a = 'Control\n\n$$\nx=y\n$$', b = 'Experiment\n\n$$\nx=y\n$$';
  const node = parseNote(`## Results\n\n${a}\n\n${b}`, { title: 'Trials', position: [0, 0, 0] });
  const ambiguous: string[] = [];
  const reordered = withMarkdown(node, `## Results\n\n${b}\n\n${a}`, id => ambiguous.push(id));
  assert.deepEqual(reordered.anchors, [node.anchors[1], node.anchors[0]]);
  assert.deepEqual(ambiguous, []);
});

test('Markdown/JSON archives round trip graph topology, notes, formulas and engineering metadata', () => {
  const graph = structuredClone(seedGraph);
  graph.nodes.find(node => node.id === 'flow')!.studyChapter = 3;
  const archive = packGraph(graph);
  const loaded = unpackGraph(archive);
  assert.deepEqual(JSON.parse(JSON.stringify(loaded)), JSON.parse(JSON.stringify(graph)));
  const files = archiveFiles(loaded);
  assert.match(files['papers/mean.md'], /jax\.jvp/);
  assert.doesNotMatch(files['connectome.json'], /markdownContent/);
  delete files['papers/flow.md'];
  assert.throws(() => readArchiveFiles(files), /缺少笔记/);
  assert.throws(() => unpackGraph(zipSync({ '../connectome.json': strToU8('{}') })), /缺少 connectome/);
});

test('versioned papers resolve their study; excerpts preserve linked anchors across both archive formats', async () => {
  assert.equal(studyLoader('0000.12345'), undefined);
  const graph = structuredClone(seedGraph);
  for (const [i, node] of graph.nodes.entries()) {
    if (node.type !== 'paper') continue;
    const load = studyLoader(`${node.arxivId}v3`);
    assert.ok(load);
    const { default: study } = await load();
    assert.ok(study.source.includes(node.arxivId!));
    const chapters = study.chapters.map(chapter => {
      if (chapter.anchorId) assert.ok(node.anchors.some(a => a.id === chapter.anchorId), chapter.title);
      if (chapter.table) {
        for (const row of chapter.table.rows) assert.equal(row.length, chapter.table.columns.length);
      }
      return excerpt(study, chapter);
    });
    const body = [node.markdownContent, ...chapters].join('\n\n');
    const updated = withMarkdown(node, body);
    assert.deepEqual(updated.anchors.slice(0, node.anchors.length), node.anchors);
    assert.equal(updated.anchors.length * 2, body.match(/^\$\$$/gm)?.length);
    graph.nodes[i] = updated;
  }
  const roundTrip = unpackGraph(packGraph(readArchiveFiles(archiveFiles(graph))));
  assert.deepEqual(JSON.parse(JSON.stringify(roundTrip)), JSON.parse(JSON.stringify(graph)));
});

test('study plots reproduce the numerical examples, including the mean-flow diagonal', async () => {
  const examples = [
    ['2210.02747', 1 - 9 * Math.log(3) / 32, -9 * Math.log(3) / 32],
    ['2401.08740', 0.5, 1],
    ['2505.13447', 1 / 16, -3 / 16],
    ['2403.13788', 1.4, 1.1],
    ['2409.18124', Math.sqrt(0.24), 0.1],
  ] as const;
  for (const [id, a, b] of examples) {
    const load = studyLoader(id);
    assert.ok(load);
    const { default: study } = await load();
    const plot = study.chapters.find(c => c.plot)?.plot;
    assert.ok(plot);
    const [first, second] = plot.values(plot.initial);
    assert.ok(Math.abs(first - a) < 1e-10 && Math.abs(second - b) < 1e-10, id);
    for (const x of [plot.min, plot.max]) assert.ok(plot.values(x).every(Number.isFinite));
    if (id === '2505.13447') assert.deepEqual(plot.values(0.25), [1 / 16, 1 / 16]);
  }
});

test('cache reads valid data and does not silently replace a corrupt graph', () => {
  let data: string | null = null;
  const storage = { getItem: () => data, setItem: (_key: string, value: string) => { data = value; } };
  assert.equal(loadGraph(storage, seedGraph), seedGraph);
  saveGraph(storage, seedGraph);
  assert.equal(loadGraph(storage, seedGraph).nodes[0].id, 'flow');
  data = '{"version":0}';
  assert.throws(() => loadGraph(storage, seedGraph));
  assert.equal(data, '{"version":0}');
});

test('named personal networks migrate the original private graph and validate isolated storage keys', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
  const first = loadPersonalNetworks(storage);
  assert.deepEqual(first, []);
  data.set(personalKey, JSON.stringify({ version: 1, nodes: [], edges: [] }));
  assert.deepEqual(loadPersonalNetworks(storage), [{ key: personalKey, name: '我的网络' }]);
  data.delete(personalKey);
  const second = { key: `${personalKey}.00000000-0000-4000-8000-000000000001`, name: '扩散专题' };
  savePersonalNetworks(storage, [...first, second]);
  assert.deepEqual(loadPersonalNetworks(storage), [...first, second]);
  assert.throws(() => savePersonalNetworks(storage, [second, second]), /重复的个人网络 ID/);
  assert.throws(() => savePersonalNetworks(storage, [{ key: 'paperneuron.connectome.v1', name: '覆盖原图' }]));
  assert.deepEqual(loadGraph(storage, { version: 1, nodes: [], edges: [] }, second.key),
    { version: 1, nodes: [], edges: [] });
});

test('fresh profiles select a private empty network while saved profiles and corrupt indexes are preserved', () => {
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null };
  assert.deepEqual(loadWorkspaceSelection(storage), {
    key: personalKey, networks: [{ key: personalKey, name: '我的网络' }], persistSelection: true, error: '',
  });
  assert.equal(data.size, 0);
  data.set(storageKey, JSON.stringify(seedGraph));
  assert.equal(loadWorkspaceSelection(storage).key, storageKey);
  data.set(personalKey, JSON.stringify({ version: 1, nodes: [], edges: [] }));
  data.set(workspaceKey, personalKey);
  assert.equal(loadWorkspaceSelection(storage).key, personalKey);
  data.set(workspaceKey, `${personalKey}.missing`);
  assert.match(loadWorkspaceSelection(storage).error, /不存在/);
  data.set(personalNetworksKey, '{broken');
  assert.throws(() => loadWorkspaceSelection(storage));
  assert.equal(data.get(personalNetworksKey), '{broken');
});

test('custom board layouts and generic relationships round trip without changing 3D positions', () => {
  const graph = structuredClone(seedGraph);
  graph.nodes[0].family = 'general';
  graph.nodes[0].boardPosition = [94, 74];
  const linked = createEdge(graph, { nodeId: 'flow' }, { nodeId: 'lotus' }, 'related_work', '共享证据', '共享样地');
  const restored = unpackGraph(packGraph(linked));
  assert.deepEqual(restored.nodes[0].boardPosition, [94, 74]);
  assert.deepEqual(restored.nodes[0].position, seedGraph.nodes[0].position);
  assert.equal(restored.nodes[0].family, 'general');
  assert.equal(restored.edges.at(-1)?.relation, '共享样地');
  for (const boardPosition of [[-1, 0], [0, Infinity], [32001, 0], [0, 0, 0]]) {
    assert.equal(graphSchema.safeParse({ ...graph, nodes: [{ ...graph.nodes[0], boardPosition }] }).success, false);
  }
  const ghost = graph.nodes.find(node => node.type === 'ghost')!;
  ghost.boardPosition = [110, 220];
  ghost.tags = ['review'];
  const paper = { ...graph.nodes[0], arxivId: '2601.01234' };
  delete paper.tags;
  const activated = activateGhost(graph, ghost.id, paper).nodes.find(node => node.id === ghost.id);
  assert.deepEqual(activated?.boardPosition, [110, 220]);
  assert.deepEqual(activated?.tags, ['review']);
  const cleared = activateGhost(graph, ghost.id, { ...paper, tags: undefined });
  assert.equal(cleared.nodes.find(node => node.id === ghost.id)?.tags, undefined);
});

test('detailed reading frames preserve authored text and add only missing evidence-led steps', () => {
  const authored = '我的核算。\n\n### 原文目标与前提\n\n由原文式 (2) 出发。';
  const expanded = appendSectionFrame(authored, '逐式推导');
  assert.ok(expanded.startsWith(authored));
  assert.equal(expanded.match(/^### 原文目标与前提$/gm)?.length, 1);
  assert.match(expanded, /### 可复算数值检验/);
  assert.match(expanded, /### 边界、反例与未解问题/);
  assert.equal(appendSectionFrame(expanded, '逐式推导'), expanded);
});

test('typed anchor bridges validate endpoints, increment bounded weights, and survive ghost replacement', () => {
  const source = { nodeId: 'mean', anchorId: 'mean__anchor_jvp' };
  const target = { nodeId: 'manifold' };
  const next = createEdge(seedGraph, source, target, 'predictive_bridge', 'Try $x_0$.');
  assert.throws(() => createEdge(next, source, target, 'predictive_bridge', ''), /已经有/);
  assert.throws(() => createEdge(next, { nodeId: 'mean', anchorId: 'missing' }, target, 'predictive_bridge', ''), /端点/);
  assert.throws(() => createEdge(next, source, { nodeId: 'mean' }, 'predictive_bridge', ''), /另一篇/);
  let trained = next;
  for (let i = 0; i < 30; i++) trained = coactivate(trained, 'manifold', 'mean');
  assert.equal(trained.edges.at(-1)?.synapticWeight, 1);
  assert.equal(trained.edges.at(-1)?.hebbianPulseCount, 30);
  const ghost = next.nodes.find(({ id }) => id === target.nodeId)!;
  const activated = activateGhost(next, ghost.id, { ...ghost, type: 'paper', title: 'Replacement', arxivId: '2302.09670' });
  assert.equal(activated.nodes.at(-1)?.type, 'paper');
  assert.deepEqual(activated.nodes.at(-1)?.position, ghost.position);
  assert.equal(activated.nodes.at(-1)?.predictiveHypothesis, ghost.predictiveHypothesis);
  assert.deepEqual(activated.edges, next.edges);
  assert.throws(() => activateGhost(next, ghost.id, { ...ghost, arxivId: '2401.08740v1' }), /已存在/);
});

test('activating a ghost keeps linked formulas written before activation', () => {
  const ghost = withMarkdown(seedGraph.nodes.find((node) => node.type === 'ghost')!, '$$\nx_t=t\n$$');
  const graph = { ...seedGraph, nodes: seedGraph.nodes.map((node) => node.id === ghost.id ? ghost : node) };
  const linked = createEdge(graph, { nodeId: ghost.id, anchorId: ghost.anchors[0].id }, { nodeId: 'sit' }, 'predictive_bridge', '');
  const replacement = withMarkdown({ ...ghost, anchors: [], arxivId: '2302.09670' }, '$$\nx_t=t\n$$');
  const updated = unpackGraph(packGraph(activateGhost(linked, ghost.id, replacement)));
  const revived = updated.nodes.find((node) => node.id === ghost.id);
  assert.equal(revived?.anchors.length, 2);
  assert.equal(revived?.anchors[1].id, ghost.anchors[0].id);
  assert.equal(updated.edges.at(-1)?.sourceAnchorId, ghost.anchors[0].id);
});
test('view updates from stale flights cannot reveal a closed workshop', () => {
  const entering = viewReducer(initialView, { type: 'focus', id: 'flow' });
  const leaving = viewReducer(entering, { type: 'overview' });
  assert.equal(viewReducer(leaving, { type: 'arrived', revision: entering.revision }), leaving);
  assert.equal(viewReducer(leaving, { type: 'arrived', revision: leaving.revision }).phase, 'macro');
  const focused = viewReducer(entering, { type: 'arrived', revision: entering.revision });
  const compare = viewReducer(focused, { type: 'focus', id: 'sit', compare: true });
  assert.deepEqual(compare.ids, ['flow', 'sit']);
  const reset = viewReducer(compare, { type: 'reset' });
  assert.deepEqual([reset.phase, reset.ids, reset.home], ['leaving', [], true]);
});

test('heavier connected bodies settle closer than light bodies and overlapping bodies separate', () => {
  const initial = seedGraph.nodes.slice(0, 2);
  const edge = seedGraph.edges[0];
  const light = universeFrom({ nodes: initial, edges: [{ ...edge, synapticWeight: 0.1 }] });
  const heavy = universeFrom({ nodes: initial, edges: [{ ...edge, synapticWeight: 1 }] });
  const overlap = universeFrom({ nodes: initial.map((node) => ({ ...node, position: [0, 0, 0] })), edges: [] });
  const distance = (universe: typeof light) => Math.hypot(...universe.bodies[0].position.map((coordinate, i) => coordinate - universe.bodies[1].position[i]));
  for (let i = 0; i < 360; i++) {
    for (const universe of [light, heavy, overlap]) advance(universe, 1 / 60);
  }
  assert.ok(distance(heavy) < distance(light) - 0.4);
  assert.ok(distance(overlap) > 0.5);
  assert.deepEqual(universeFrom({ nodes: initial, edges: [] }, heavy).bodies[0].position, heavy.bodies[0].position);
  const moved = universeFrom({
    nodes: initial.map((node, index) => index === 0 ? { ...node, position: [9, 8, 7] as [number, number, number] } : node),
    edges: [],
  }, heavy);
  assert.deepEqual(moved.bodies[0].position, [9, 8, 7]);
  assert.deepEqual(moved.bodies[1].position, heavy.bodies[1].position);
});

test('simulations satisfy endpoint, random direction, and zero-noise invariants', () => {
  for (const time of [0, 1]) {
    const { straight, curved } = trajectory(time, 3, 0.8);
    curved.forEach((value, i) => assert.ok(Math.abs(value - straight[i]) < 1e-12));
  }
  assert.notDeepEqual(trajectory(0.52, 1, 0).curved, trajectory(0.52, 1, 0.8).curved);
  const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value ** 2, 0) / values.length);
  assert.ok(rms(cosineSamples(10_000, 144)) < 0.015);
  assert.ok(rms(cosineSamples(2, 144)) > 0.55);
  const ode = particlesAt(0.7, 0, 3);
  assert.deepEqual(ode[0], ode[2]);
  assert.notDeepEqual(particlesAt(0.7, 0.8, 3)[2], ode[2]);
  assert.ok(geometryField(40, 30, 8, 0, 0.1, 1).every((point) => point.deviation === 0));
  const noisy = geometryField(40, 30, 8, 0.8, 0.1, 1);
  assert.ok(Math.max(...noisy.map((point) => point.deviation)) > 0.1);
  assert.notDeepEqual(noisy.map((point) => point.shade), geometryField(40, 30, 8, 0.8, 1, 1).map((point) => point.shade));
});

test('arXiv input accepts current and historic public identifiers, not arbitrary URLs', () => {
  assert.equal(normalizeArxivId('https://arxiv.org/pdf/2401.08740v2.pdf'), '2401.08740v2');
  assert.equal(normalizeArxivId('arXiv: hep-th/9901001'), 'hep-th/9901001');
  assert.equal(normalizeArxivId('https://example.com/2401.08740'), undefined);
  assert.equal(normalizeArxivId('2401.08740?download=1'), undefined);
});

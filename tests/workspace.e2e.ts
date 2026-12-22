import { expect, test, type Page } from '@playwright/test';
import { packGraph } from '../src/archive.ts';
import type { Graph, Vec3 } from '../src/model.ts';
import { seedGraph } from '../src/seed.ts';
import { studyLoader } from '../src/studies/library.ts';
import { personalKey, personalNetworksKey, storageKey, workspaceKey } from '../src/local-storage.ts';

interface InstrumentedWindow extends Window {
  __paperNeuronDraws?: number;
}

const app = (page: Page) => page.locator('.app-shell');
const workshop = (page: Page, name: string) => page.getByRole('article', { name: `${name} 精读工坊` });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ graph, key, personal, selection, networks }) => {
    if ([key, personal, selection, networks].every(name => localStorage.getItem(name) === null)) {
      localStorage.setItem(key, JSON.stringify(graph));
    }
  }, { graph: seedGraph, key: storageKey, personal: personalKey, selection: workspaceKey, networks: personalNetworksKey });
});

async function open(page: Page, name: string) {
  await page.getByRole('button', { name: `打开 ${name}`, exact: true }).click();
  await expect(workshop(page, name)).toBeVisible({ timeout: 15_000 });
}

// Capture the transition in the browser, even if tracing a dense frame delays the next test command.
function observeEntry(page: Page) {
  return app(page).evaluateHandle(shell => {
    const canvas = shell.querySelector('canvas');
    if (!canvas) throw new Error('The scene has no canvas');
    const flight = { duration: 0, minDpr: Infinity };
    let start: number | undefined;
    const observer = new MutationObserver(() => {
      if (shell.getAttribute('data-view') === 'entering') {
        start ??= performance.now();
        flight.minDpr = Math.min(flight.minDpr, canvas.width / canvas.getBoundingClientRect().width);
      } else if (start !== undefined) {
        flight.duration = performance.now() - start;
        observer.disconnect();
      }
    });
    observer.observe(shell, { attributes: true, attributeFilter: ['data-view'] });
    observer.observe(canvas, { attributes: true, attributeFilter: ['width'] });
    return flight;
  });
}

function denseGraph(templateGraph: Graph, nodeCount = 60, edgeCount = 120): Graph {
  const template = templateGraph.nodes[0];
  if (!template) throw new Error('The seed graph must contain a node');
  const nodes = Array.from({ length: nodeCount }, (_, index) => {
    const id = `dense_${index}`;
    return {
      ...structuredClone(template),
      id,
      shortName: `Paper ${index}`,
      title: `Paper ${index}`,
      arxivId: undefined,
      position: [Math.cos(index * 2.399963) * 12, Math.sin(index * 2.399963) * 8, index % 11 - 5] as Vec3,
      anchors: template.anchors.map((anchor) => ({ ...anchor, id: `${id}${anchor.id.slice(template.id.length)}` })),
    };
  });
  const edges = Array.from({ length: edgeCount }, (_, index) => {
    const source = nodes[index % nodes.length]!;
    const target = nodes[(index % nodes.length + 1) % nodes.length]!;
    return {
      id: `dense_edge_${index}`, sourceNodeId: source.id, sourceAnchorId: source.anchors[0]?.id,
      targetNodeId: target.id, targetAnchorId: target.anchors[0]?.id, synapseType: 'equivalent_proof' as const,
      thoughtBarrage: '', synapticWeight: 0.5, hebbianPulseCount: 0, lastActivatedTimestamp: 0,
    };
  });
  return { version: 1, nodes, edges };
}

test('renders a WebGL star map and flies into and out of a formula workshop', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '论文认知星图' })).toBeVisible();
  const canvas = page.locator('.space-scene canvas');
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((element: HTMLCanvasElement) => Boolean(element.getContext('webgl2')))).toBe(true);
  await expect(page.locator('.scene-label-layer')).toHaveCount(1);
  await expect(page.locator('.scene-label-layer .soma-label')).toHaveCount(6);
  await expect(page.locator('.scene-label-layer .fiber-note')).toHaveCount(5);
  await expect.poll(() => page.locator('.scene-label-layer').evaluate(layer => {
    const names = Array.from(layer.querySelectorAll('.soma-label'), node => node.getBoundingClientRect());
    return Array.from(layer.querySelectorAll('.fiber-note')).some(node => {
      const edge = node.getBoundingClientRect();
      return names.some(name => name.left < edge.right && name.right > edge.left &&
        name.top < edge.bottom && name.bottom > edge.top);
    });
  })).toBe(false);
  await expect.poll(() => page.locator('.scene-label-layer').evaluate((element) => {
    const { x, y } = element.getBoundingClientRect();
    return Math.max(Math.abs(x), Math.abs(y));
  })).toBeLessThan(1);
  const entry = await observeEntry(page);
  await page.getByRole('button', { name: '打开 MeanFlow', exact: true }).click();
  const panel = workshop(page, 'MeanFlow');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  expect((await entry.jsonValue()).duration).toBeGreaterThan(0);
  await expect(panel.locator('.formula-block .katex-display')).toHaveCount(2);
  await panel.getByTitle('展开推导：MeanFlow 恒等式').click();
  await expect(panel.getByText('定义区间位移')).toBeVisible();
  await panel.getByRole('button', { name: '等价形式透视 +' }).click();
  await expect(panel.getByText('零长度区间的连续极限')).toBeVisible();
  await panel.getByTitle('展开推导：沿轨迹的 JVP').hover();
  await expect(panel.locator('.code-line.is-marked')).toHaveCount(3, { timeout: 15_000 });
  await expect(panel.getByText('已定位第 2–4 行')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(app(page)).toHaveAttribute('data-view', 'macro');
  expect(errors).toEqual([]);
});

test('keeps projected-label double clicks on the selected paper in a dense graph', async ({ page }) => {
  await page.goto('/');
  const graph = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  await page.evaluate((value) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(value)),
    denseGraph(graph, 500, 6000));
  await page.reload();
  await expect(page.locator('.soma-label')).toHaveCount(500);

  const label = page.locator('.soma-label').filter({ hasText: 'Paper 3' }).first();
  await label.focus();
  await expect(label).toHaveCSS('visibility', 'visible');
  const box = await label.boundingBox();
  if (!box) throw new Error('The focused dense-graph label has no bounding box');
  expect(await label.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('.soma-label') === element;
  })).toBe(true);

  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(workshop(page, 'Paper 3')).toBeVisible({ timeout: 15_000 });
  expect(await page.locator('.workshop').count()).toBe(1);
});

test('Shift-clicking another sphere from the workshop opens a comparison without dismissing it', async ({ page }) => {
  await page.goto('/');
  const graph = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  const comparisonGraph = denseGraph(graph, 129, 0);
  comparisonGraph.nodes.forEach((node, index) => { node.position = [70 + index, 0, -20]; });
  comparisonGraph.nodes[0]!.shortName = 'TEST POINT';
  comparisonGraph.nodes[0]!.position = [0, 0, 0];
  comparisonGraph.nodes[1]!.position = [3.6, 0, 0];
  await page.evaluate((value) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(value)), comparisonGraph);
  await page.reload();
  await page.getByRole('button', { name: '打开 TEST POINT', exact: true }).click();
  await expect(workshop(page, 'TEST POINT')).toBeVisible();
  await expect(app(page)).toHaveAttribute('data-view', 'micro');

  const targetLabel = page.getByRole('button', { name: 'Paper 1 2022', exact: true });
  const labelBox = await targetLabel.boundingBox();
  if (!labelBox) throw new Error('The comparison node label has no projected position');
  const x = labelBox.x + labelBox.width / 2;
  await page.keyboard.down('Shift');
  let shiftedAt = 0;
  for (let y = labelBox.y - 240; y < labelBox.y + labelBox.height; y += 5) {
    const backdrop = await page.evaluate(([pointX, pointY]) =>
      document.elementFromPoint(pointX, pointY)?.classList.contains('workbench-dismiss'), [x, y]);
    if (!backdrop) continue;
    shiftedAt++;
    await page.mouse.click(x, y);
    if (await page.locator('.workshop').count() === 2) break;
  }
  await page.keyboard.up('Shift');
  expect(shiftedAt).toBeGreaterThan(0);
  await expect(workshop(page, 'TEST POINT')).toBeVisible();
  await expect(page.locator('.workshop')).toHaveCount(2);
  const titles = await page.locator('.workshop-head h2').allTextContents();
  expect(titles[0]).toBe('TEST POINT');
  expect(titles[1]).toMatch(/^Paper \d+$/);
  expect(await page.getByLabel('选择对比论文').inputValue()).toBe(`dense_${titles[1]?.slice(6)}`);
  await page.mouse.click(30, 500);
  await expect(app(page)).toHaveAttribute('data-view', 'macro');
});

test('redraws a demand-rendered large-graph draft when the pointer moves', async ({ page }) => {
  await page.addInitScript(() => {
    const currentWindow = window as InstrumentedWindow;
    currentWindow.__paperNeuronDraws = 0;
    const original = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (mode, first, count) {
      if (mode === this.POINTS && count === 2200) {
        currentWindow.__paperNeuronDraws = (currentWindow.__paperNeuronDraws ?? 0) + 1;
      }
      return original.call(this, mode, first, count);
    };
  });
  await page.goto('/');
  const graph = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  const largeGraph = denseGraph(graph, 129, 0);
  largeGraph.nodes.forEach((node, index) => { node.position = [70 + index, 0, -20]; });
  largeGraph.nodes[0]!.shortName = 'TEST POINT';
  largeGraph.nodes[0]!.position = [0, 0, 0];
  largeGraph.nodes[1]!.position = [0, 3.4, -2];
  await page.evaluate((value) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(value)), largeGraph);
  await page.reload();
  await expect(page.locator('.soma-label')).toHaveCount(129);

  await page.getByRole('button', { name: '打开 TEST POINT', exact: true }).click();
  await page.getByRole('button', { name: /选择突触起点/ }).first().click();
  await expect(page.locator('.link-status')).toBeVisible();
  await page.getByRole('button', { name: '← 返回星图' }).click();
  await expect(app(page)).toHaveAttribute('data-view', 'macro');
  await page.waitForTimeout(1_500);

  const before = await page.evaluate(() => (window as InstrumentedWindow).__paperNeuronDraws ?? 0);
  await page.mouse.move(460, 410);
  await expect.poll(() => page.evaluate(() =>
    (window as InstrumentedWindow).__paperNeuronDraws ?? 0)).toBeGreaterThan(before);
  const first = await page.evaluate(() => (window as InstrumentedWindow).__paperNeuronDraws ?? 0);
  await page.mouse.move(900, 410);
  await expect.poll(() => page.evaluate(() =>
    (window as InstrumentedWindow).__paperNeuronDraws ?? 0)).toBeGreaterThan(first);
  await expect(page.locator('.link-status')).toBeVisible();
});

test('places Alt+G hypotheses safely before the pointer is initialized', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '论文认知星图' })).toBeVisible();
  await page.keyboard.press('Alt+g');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('假说名称').fill('Early pointer');
  await dialog.getByRole('button', { name: '放置虚节点' }).click();
  await expect(dialog).toHaveCount(0);

  const position = await page.evaluate(() => {
    const graph = JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph;
    return graph.nodes.find((node) => node.shortName === 'Early pointer')?.position;
  });
  expect(position).toBeDefined();
  expect(position).not.toEqual([0, 0, 0]);
});

test('reprojects Alt+G from the last screen pointer after camera zoom', async ({ page }) => {
  await page.goto('/');
  const seed = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  const graph = denseGraph(seed, 129, 0);
  graph.nodes.forEach((node, index) => { node.position = [70 + index, 0, -20]; });
  graph.nodes[0]!.shortName = 'TEST POINT';
  graph.nodes[0]!.position = [0, 0, 0];
  await page.evaluate((value) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(value)), graph);
  await page.reload();
  await expect(page.locator('.space-scene canvas')).toBeVisible();
  await expect(page.locator('.soma-label')).toHaveCount(129);
  await page.waitForTimeout(350);

  await page.mouse.move(950, 680);
  await page.keyboard.press('Alt+g');
  await page.getByLabel('假说名称').fill('Before zoom');
  await page.getByRole('button', { name: '放置虚节点' }).click();
  await expect(workshop(page, 'Before zoom')).toBeVisible();
  await page.getByRole('button', { name: '← 返回星图' }).click();
  await expect(app(page)).toHaveAttribute('data-view', 'macro');

  await page.mouse.wheel(0, -250);
  await page.waitForTimeout(600);
  await page.keyboard.press('Alt+g');
  await page.getByLabel('假说名称').fill('After zoom');
  await page.getByRole('button', { name: '放置虚节点' }).click();
  await expect(workshop(page, 'After zoom')).toBeVisible();

  const positions = await page.evaluate(() => {
    const graph = JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph;
    return ['Before zoom', 'After zoom'].map((name) =>
      graph.nodes.find((node) => node.shortName === name)?.position);
  });
  const before = positions[0];
  const after = positions[1];
  expect(before).toBeDefined();
  expect(after).toBeDefined();
  expect(Math.hypot(...before!.map((value, axis) => value - after![axis]))).toBeGreaterThan(0.1);
});

test('clears a large-graph hover target without hiding its connected edge labels', async ({ page }) => {
  await page.goto('/');
  const seed = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  const graph = denseGraph(seed, 129, 101);
  graph.nodes.forEach((node, index) => { node.position = [70 + index, 0, -20]; });
  graph.nodes[0]!.shortName = 'TEST POINT';
  graph.nodes[0]!.position = [0, 0, 0];
  graph.nodes[1]!.position = [0, 3.6, -2];
  await page.evaluate((value) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(value)), graph);
  await page.reload();
  await expect(page.locator('.soma-label')).toHaveCount(129);

  const label = page.locator('.soma-label').filter({ hasText: 'TEST POINT' });
  await expect(label).toHaveCSS('visibility', 'visible');
  await label.hover();
  await page.mouse.move(320, 350);
  await expect(page.locator('.fiber-note')).toHaveCount(1);
  expect(await page.evaluate(() => document.elementFromPoint(320, 350)?.tagName)).toBe('CANVAS');

  for (let step = 0; step < 13; step++) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(70);
  }
  await expect(app(page)).toHaveAttribute('data-view', 'macro');
  await expect(page.locator('.workshop')).toHaveCount(0);
});

test('reveals connected edge labels on keyboard focus in dense graphs', async ({ page }) => {
  await page.goto('/');
  const graph = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  await page.evaluate((value) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(value)), denseGraph(graph));
  await page.reload();
  await expect(page.locator('.soma-label')).toHaveCount(60);
  await expect(page.locator('.fiber-note')).toHaveCount(0);

  const node = page.locator('.soma-label').filter({ hasText: 'Paper 0' }).first();
  const edge = page.locator('.fiber-note[aria-label="编辑突触：Paper 0 → Paper 1"]');
  await node.focus();
  await expect(node).toHaveCSS('visibility', 'visible');
  await expect(edge).toHaveCount(2);
  await expect(edge.first()).toHaveCSS('opacity', '1');
  await expect(edge.first()).toHaveCSS('transform', /^matrix/);
});

test('renders maximum-size graphs and reveals every focused synapse', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1.4 });
    const currentWindow = window as Window & { __paperNeuronWorkerUrls?: string[] };
    currentWindow.__paperNeuronWorkerUrls = [];
    const NativeWorker = window.Worker;
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args) {
        currentWindow.__paperNeuronWorkerUrls?.push(String(args[0]));
        return Reflect.construct(target, args);
      },
    });
  });
  await page.goto('/');
  const graph = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  await page.evaluate((value) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(value)),
    denseGraph(graph, 500, 6000));
  await page.reload();
  await expect(page.locator('.soma-label')).toHaveCount(500);
  const canvas = page.locator('.space-scene canvas');
  const initialDpr = await canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('The scene renderer is not a canvas');
    const rect = element.getBoundingClientRect();
    return element.width / rect.width;
  });
  expect(initialDpr).toBeGreaterThan(1.2);
  expect(await page.evaluate(() => (window as Window & { __paperNeuronWorkerUrls?: string[] }).__paperNeuronWorkerUrls))
    .toEqual([]);
  await expect(page.locator('.fiber-note')).toHaveCount(0);
  await expect.poll(() => page.locator('.scene-label-layer').evaluate((element) => {
    const { x, y } = element.getBoundingClientRect();
    return Math.max(Math.abs(x), Math.abs(y));
  })).toBeLessThan(1);
  const labelCollisions = await page.locator('.soma-label').evaluateAll((labels) => {
    const boxes = labels.map((label) => ({
      box: label.getBoundingClientRect(), visible: getComputedStyle(label).visibility === 'visible',
    })).filter(({ box, visible }) => visible && box.width > 0 && box.height > 0 &&
      box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight)
      .map(({ box }) => box);
    return boxes.filter((box, index) => boxes.some((other, otherIndex) => otherIndex !== index &&
      box.left + box.width / 2 >= other.left && box.left + box.width / 2 <= other.right &&
      box.top + box.height / 2 >= other.top && box.top + box.height / 2 <= other.bottom)).length;
  });
  expect(labelCollisions).toBe(0);
  expect(await page.locator('.soma-label:visible').count()).toBeGreaterThan(50);

  await page.locator('.soma-label').filter({ hasText: 'Paper 0' }).first().focus();
  const focusedSynapses = page.locator('.fiber-note[aria-label="编辑突触：Paper 0 → Paper 1"]');
  await expect(focusedSynapses).toHaveCount(12);
  await expect(focusedSynapses.first()).toHaveCSS('visibility', 'visible');
  await expect(focusedSynapses.first()).toHaveCSS('transform', /^matrix/);
  expect(errors).toEqual([]);

  const entry = await observeEntry(page);
  await page.keyboard.press('Enter');
  await expect(workshop(page, 'Paper 0')).toBeVisible({ timeout: 15_000 });
  await expect(app(page)).toHaveAttribute('data-view', 'micro');
  const flight = await entry.jsonValue();
  expect(flight.duration).toBeGreaterThanOrEqual(120);
  expect(flight.minDpr).toBeLessThanOrEqual(1.01);
  await expect.poll(() => canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('The scene renderer is not a canvas');
    const rect = element.getBoundingClientRect();
    return element.width / rect.width;
  })).toBeLessThanOrEqual(1.01);
});

test('restoring a graph immediately applies changed positions for existing node IDs', async ({ page }) => {
  await page.goto('/');
  const seed = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph);
  const large = denseGraph(seed, 500, 6000);
  large.nodes[0] = { ...large.nodes[0]!, position: [0, 0, -5] };
  await page.evaluate((graph) => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(graph)), large);
  await page.reload();

  const label = page.locator('.soma-label').filter({ hasText: 'Paper 0' }).first();
  await expect(label).toHaveCSS('visibility', 'visible');
  const before = await label.boundingBox();
  if (!before) throw new Error('The initial static node label has no bounding box');

  const restored = structuredClone(large);
  restored.nodes[0] = { ...restored.nodes[0]!, position: [3, 0, -5] };
  await page.getByRole('button', { name: '本地备份' }).click();
  await page.getByLabel('选择 ZIP 恢复').setInputFiles({
    name: 'updated-positions.zip', mimeType: 'application/zip', buffer: Buffer.from(packGraph(restored)),
  });
  await page.getByRole('button', { name: '确认替换当前星图' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const savedPosition = await page.evaluate(key =>
    (JSON.parse(localStorage.getItem(key)!) as Graph).nodes[0].position, storageKey);
  expect(savedPosition).toEqual(restored.nodes[0].position);
  await expect.poll(async () => {
    const box = await label.boundingBox();
    return box ? box.x - before.x : 0;
  }).toBeGreaterThan(80);
});

test('defers dialog, Markdown parser, and archive modules until their features are used', async ({ page }) => {
  const modules: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/src/Dialogs.tsx') || path.endsWith('/src/notes.ts') || path.endsWith('/src/archive.ts')) {
      modules.push(path);
    }
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '论文认知星图' })).toBeVisible();
  expect(modules).toEqual([]);

  await page.getByRole('button', { name: '添加论文' }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(modules).toContain('/src/Dialogs.tsx');
  expect(modules).toContain('/src/notes.ts');
  expect(modules).not.toContain('/src/archive.ts');

  await dialog.getByRole('button', { name: '关闭对话框' }).click();
  await page.getByRole('button', { name: '本地备份' }).click();
  dialog = page.getByRole('dialog');
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '下载星图 ZIP' }).click();
  await downloaded;
  expect(modules).toContain('/src/archive.ts');
});

test('defers simulation and code tools until their workshop tabs are used', async ({ page }) => {
  const modules: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/src/Simulations.tsx') || path.endsWith('/src/CodeAligner.tsx')) modules.push(path);
  });

  await page.goto('/');
  await page.getByRole('button', { name: '打开 MeanFlow', exact: true }).click();
  const panel = workshop(page, 'MeanFlow');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator('.pod-tabs').getByRole('button', { name: '推导', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  expect(modules).toEqual([]);

  await panel.locator('.pod-tabs').getByRole('button', { name: '沙盒', exact: true }).click();
  await expect(panel.locator('[aria-label="仿真实验"]')).toBeVisible({ timeout: 15_000 });
  expect(modules).toContain('/src/Simulations.tsx');
  expect(modules).not.toContain('/src/CodeAligner.tsx');
  await panel.locator('.pod-tabs').getByRole('button', { name: '探针', exact: true }).click();
  await expect(panel.getByRole('img', { name: '逐像素不确定性热力图与高度场差分法线' })).toBeVisible();

  await panel.locator('.pod-tabs').getByRole('button', { name: '推导', exact: true }).click();
  await panel.getByTitle('展开推导：沿轨迹的 JVP').hover();
  await expect(panel.locator('.code-line.is-marked')).toHaveCount(3);
  expect(modules).toContain('/src/CodeAligner.tsx');
});

test('projected labels open the workshop and blank-space exit gestures work', async ({ page }) => {
  await page.goto('/');
  const label = page.getByRole('button', { name: 'MeanFlow 2025', exact: true });
  await expect(label).toBeVisible();
  const box = await label.boundingBox();
  if (!box) throw new Error('The rendered 3D label has no bounding box');
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const panel = workshop(page, 'MeanFlow');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  const reading = await panel.locator('.workshop-reading').boundingBox();
  if (!reading) throw new Error('The workshop reading area has no bounding box');
  await page.mouse.move(reading.x + reading.width / 2, reading.y + reading.height / 2);
  await page.mouse.wheel(0, 300);
  await expect(app(page)).toHaveAttribute('data-view', 'micro');
  await page.mouse.move(13, 550);
  await page.mouse.wheel(0, 300);
  await expect(app(page)).toHaveAttribute('data-view', 'macro');
  await page.getByRole('button', { name: '打开 Flow Matching', exact: true }).click();
  await expect(workshop(page, 'Flow Matching')).toBeVisible();
  await page.mouse.click(13, 550);
  await expect(app(page)).toHaveAttribute('data-view', 'macro');
});

test('keeps the add-paper action inside a 320px viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/');
  const addPaper = page.locator('.app-header').getByRole('button', { name: '添加论文' });
  await expect(addPaper).toBeVisible();
  await expect.poll(() => addPaper.evaluate((element) => element.getBoundingClientRect().right))
    .toBeLessThanOrEqual(320);
});

test('compares marked terms and drag-connects formula endpoints with a persistent LaTeX barrage', async ({ page }) => {
  await page.goto('/');
  await open(page, 'Flow Matching');
  await page.getByLabel('选择对比论文').selectOption('sit');
  const left = workshop(page, 'Flow Matching');
  const right = workshop(page, 'SiT');
  await expect(left.getByRole('region', { name: '跨论文公式对比' }).getByText('数据端系数')).toBeVisible();
  const source = left.getByRole('button', { name: '选择突触起点：边际速度场' });
  const target = right.getByRole('button', { name: /条件|速度与得分等价/ }).filter({ hasText: '⌾' });
  await source.dragTo(target);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Flow Matching / 边际速度场')).toBeVisible();
  await expect(dialog.getByText('SiT / 速度与得分等价')).toBeVisible();
  await dialog.getByLabel('突触思考弹幕').fill('用 $x_t$ 检查路径。');
  await expect(dialog.locator('.note-preview .katex')).toBeVisible();
  await dialog.getByRole('button', { name: '建立突触' }).click();
  await expect(page.getByText('新突触已建立。')).toBeVisible();
  await page.reload();
  const result = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}').edges);
  expect(result).toContainEqual(expect.objectContaining({
    sourceAnchorId: 'flow__anchor_ode', targetAnchorId: 'sit__anchor_score', thoughtBarrage: '用 $x_t$ 检查路径。',
  }));
  const savedLink = page.locator('.fiber-note[title="用 $x_t$ 检查路径。"]');
  await savedLink.press('Enter');
  await page.getByRole('button', { name: '查看终点' }).click();
  await expect(workshop(page, 'SiT').locator('#sit__anchor_score')).toBeFocused();
});

test('creates a ghost by shortcut, pre-links it, activates with arXiv metadata, and restores a downloaded archive', async ({ page }) => {
  await page.goto('/');
  await page.locator('.space-scene canvas').waitFor();
  await page.mouse.move(950, 680);
  await page.keyboard.press('Alt+g');
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '新建前向假说' })).toBeVisible();
  await dialog.getByLabel('假说名称').fill('新的曲率路径');
  await dialog.getByLabel('假说内容').fill('优先比较切空间。');
  await dialog.getByRole('button', { name: '放置虚节点' }).click();
  await expect(dialog).toHaveCount(0);
  const ghostPosition = await page.evaluate(() =>
    (JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}') as Graph)
      .nodes.find((node) => node.shortName === '新的曲率路径')?.position);
  expect(ghostPosition).toBeDefined();
  expect(ghostPosition).not.toEqual([0, 0, 0]);
  const ghost = workshop(page, '新的曲率路径');
  await expect(ghost).toBeVisible();
  await ghost.getByText('编辑假说').click();
  await dialog.getByLabel('自定义标签').fill('blue,review');
  await dialog.getByText('保存笔记').click();
  await expect(dialog).toHaveCount(0);
  await ghost.getByRole('button', { name: '选择突触起点：新的曲率路径' }).click();
  await page.getByLabel('选择对比论文').selectOption('flow');
  await workshop(page, 'Flow Matching').getByRole('button', { name: '连接到：线性条件路径' }).click();
  await dialog.getByLabel('突触思考弹幕').fill('按曲率对照条件路径');
  await dialog.getByRole('button', { name: '建立突触' }).click();
  await expect(dialog).toHaveCount(0);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}'));
  expect(before.edges).toContainEqual(expect.objectContaining({ thoughtBarrage: '按曲率对照条件路径' }));
  await page.route('**/api/arxiv?id=2302.09670', (route) => route.fulfill({
    contentType: 'application/xml',
    body: `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <id>http://arxiv.org/abs/2302.09670v1</id><title>Curvature Notes</title>
      <published>2023-02-20T12:00:00Z</published><author><name>Test Author</name></author>
    </entry></feed>`,
  }));
  await ghost.getByRole('button', { name: '激活实体化' }).click();
  await expect(dialog.getByLabel('自定义标签')).toHaveValue('blue, review');
  await dialog.getByLabel('arXiv 论文号').fill('2302.09670');
  await dialog.getByLabel('简称').fill('曲率论文');
  await dialog.getByRole('button', { name: '激活论文' }).click();
  await expect(workshop(page, '曲率论文').getByText('Test Author')).toBeVisible();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1') ?? '{}'));
  const original = before.nodes.find((node: { shortName: string }) => node.shortName === '新的曲率路径');
  expect(after.nodes).toContainEqual(expect.objectContaining({
    id: original.id, position: original.position, arxivId: '2302.09670', type: 'paper', tags: ['blue', 'review'],
  }));
  expect(after.edges).toEqual(before.edges);

  await page.getByRole('button', { name: '本地备份' }).click();
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '下载星图 ZIP' }).click();
  const zipPath = await (await downloaded).path();
  await dialog.getByLabel('选择 ZIP 恢复').setInputFiles(zipPath);
  await dialog.getByRole('button', { name: '确认替换当前星图' }).click();
  await expect(page.getByRole('button', { name: '打开 曲率论文' })).toBeVisible();
  await page.getByLabel('搜索论文').fill('review');
  await expect(page.getByRole('button', { name: '打开 曲率论文' })).toBeVisible();
});

test('sliders redraw computed trajectories and the uncertainty heatmap', async ({ page }) => {
  await page.goto('/');
  await open(page, 'DepthFM');
  const panel = workshop(page, 'DepthFM');
  await panel.getByRole('button', { name: '沙盒', exact: true }).click();
  const plot = panel.getByRole('img', { name: '路径对比' });
  await expect(plot).toBeVisible();
  const image = await plot.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await panel.getByLabel('时间 t').focus();
  await page.keyboard.press('End');
  await expect.poll(() => plot.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).not.toBe(image);
  await panel.getByRole('button', { name: '高维正交' }).click();
  await panel.getByLabel('随机向量维度 d').focus();
  await page.keyboard.press('End');
  await expect(panel.getByText('理论值 0.010', { exact: false })).toBeVisible();
  await panel.getByRole('button', { name: 'ODE / SDE' }).click();
  await expect(panel.getByRole('img', { name: 'ODE / SDE' })).toBeVisible();
  await panel.getByRole('button', { name: '探针', exact: true }).click();
  await panel.getByLabel('初始噪声').focus();
  await page.keyboard.press('Home');
  await expect(panel.getByText('最大 0.000', { exact: false })).toBeVisible();
  await expect(panel.getByRole('img', { name: '逐像素不确定性热力图与高度场差分法线' })).toBeVisible();
});

async function noWebGL(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type.startsWith('webgl')) return null;
      return Reflect.apply(getContext, this, [type, ...args]);
    } as typeof getContext;
  });
}

test('drops a PDF into a private network and retains local evidence, formulas and tables without transmission', async ({ page }) => {
  await noWebGL(page);
  await page.setContent('<p>Private research material for a local paper.</p><p style="break-before:page">Second page with supporting evidence.</p>');
  const pdf = await page.pdf();
  const transmitted: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/') || request.method() !== 'GET' || request.url().startsWith('https:')) transmitted.push(request.url());
  });
  await page.goto('/');
  await page.getByText('进入我的网络', { exact: false }).click();
  await expect(page.locator('.catalog-row')).toHaveCount(0);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['test'], 'LocalPaper.pdf'));
    document.querySelector('main')?.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: data }));
  });
  await expect(page.getByText('松开以导入论文')).toBeVisible();
  await page.evaluate(bytes => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'LocalPaper.pdf', { type: 'application/pdf' }));
    document.querySelector('main')?.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));
  }, Array.from(pdf));
  const dialog = page.getByRole('dialog');
  await expect(page.getByText('松开以导入论文')).toHaveCount(0);
  await expect(dialog.locator('.pdf-preview')).toContainText('已提取 2 页', { timeout: 15000 });
  await dialog.getByLabel('自定义标签').fill('我的专题，第二组');
  await dialog.getByText('添加到星图').click();
  const panel = workshop(page, 'LocalPaper');
  await panel.getByText('编写精读章节').click();
  await dialog.getByLabel('搜索本机 PDF').fill('supporting evidence');
  await dialog.getByText('下一匹配页 · 1 页').click();
  const source = dialog.getByLabel('本机原文', { exact: true });
  await expect(source).toHaveValue(/Second page/);
  await expect(source).toBeFocused();
  await dialog.getByText('选中文字作为引文').click();
  await expect(dialog.getByLabel('原文选段')).toHaveValue('supporting evidence');
  await expect(dialog.getByLabel('出处 / 页码')).toHaveValue('PDF p.2');
  await dialog.getByLabel('章节类型').selectOption('实验与消融');
  await dialog.getByLabel('精读正文').fill('我的推导\n\n$$\nx^2\n$$');
  await dialog.getByText('添加结构化表格').click();
  await dialog.getByLabel('表题与实验条件').fill('固定预算');
  await dialog.getByLabel('首行表头').fill('方法 | 误差\nA | 0.32\nB | 0.16');
  await dialog.getByText('保存章节').click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByLabel('搜索论文').fill('第二组');
  await open(page, 'LocalPaper');
  await panel.getByText('开始精读 →').click();
  await expect(panel.getByRole('cell', { name: '0.32' })).toBeVisible();
  await expect(panel.locator('blockquote')).toContainText('supporting evidence');
  await panel.getByLabel('对比数值列').selectOption('1');
  await expect(panel.locator('.bar-track i')).toHaveCount(2);
  expect(await panel.locator('.bar-track i').evaluateAll(bars => bars.map(bar => bar.getAttribute('style'))))
    .toEqual(['left: 50%; width: 50%;', 'left: 50%; width: 25%;']);
  await expect(panel.locator('.katex-display')).toHaveCount(1);
  await panel.getByText('← 返回笔记').click();
  await panel.getByText('编写精读章节').click();
  await expect(source).toHaveValue(/Private research/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Private research');
  await dialog.getByLabel('章节类型').selectOption('逐式推导');
  await dialog.getByLabel('出处 / 页码').fill('个人补算');
  await dialog.getByLabel('精读正文').fill('检验假设');
  await dialog.getByText('保存章节').click();
  await panel.getByText('编写精读章节').click();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByLabel('我的章节').selectOption('1');
  await dialog.getByText('保存并上移').click();
  await expect(panel.getByLabel('精读目录').locator('option').nth(1)).toContainText('逐式推导');
  await panel.getByText('编辑笔记').click();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByText('移除节点').click();
  await expect(page.locator('.catalog-row')).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    const request = indexedDB.open('paperneuron.sources');
    return new Promise<number>((resolve, reject) => {
      request.onsuccess = () => {
        const count = request.result.transaction('pages').objectStore('pages').count();
        count.onsuccess = () => resolve(count.result);
        count.onerror = () => reject(count.error);
        request.result.close();
      };
    });
  })).toBe(0);
  await page.getByText('切回原星图', { exact: false }).click();
  await expect(page.locator('.catalog-row')).toHaveCount(6);
  expect(transmitted).toEqual([]);
});

test('adds a DOI, requires per-excerpt approval for drafts and creates a custom link without WebGL', async ({ page }) => {
  await noWebGL(page);
  const requests: unknown[] = [];
  let checks = 0;
  await page.route('**/api/doi?*', route => route.fulfill({ json: { title: 'Example', doi: '10.1234/example' } }));
  await page.route('**/api/model', route => {
    checks++;
    return route.fulfill({ json: { provider: 'local', model: 'demo', enabled: true } });
  });
  await page.route('**/api/draft', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { title: '核对样例', quote: 'time interval', body: '示例正文', conclusion: '证据不足' } });
  });
  await page.goto('/');
  await page.getByText('添加论文').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('arXiv 论文号').fill('https://doi.org/10.1234/Example');
  await dialog.getByText('添加到星图').click();
  const panel = workshop(page, 'Example');
  await panel.getByText('管理关联', { exact: false }).click();
  await panel.getByLabel('关联到论文').selectOption('flow');
  await dialog.getByLabel('自定义关系名').fill('沿用基线');
  await dialog.getByText('建立突触').click();
  await expect(panel.getByText('→ Flow Matching · 沿用基线')).toBeVisible();
  await panel.getByText('编写精读章节').click();
  await dialog.getByLabel('出处 / 页码').fill('私人页码');
  const quote = dialog.getByLabel('原文选段');
  await quote.fill('A time interval between two events.');
  await dialog.getByText('可选模型辅助', { exact: false }).click();
  const consent = dialog.getByRole('checkbox');
  await consent.check();
  await quote.fill('A time interval between two events. Revised.');
  await expect(consent).not.toBeChecked();
  expect(checks).toBe(1);
  expect(requests).toHaveLength(0);
  await consent.check();
  await dialog.getByText('生成本节草稿').click();
  await expect(dialog.getByText('待审核 · 核对样例')).toBeVisible();
  expect(requests).toEqual([{ kind: '问题与贡献', excerpt: 'A time interval between two events. Revised.', provider: 'local', model: 'demo', consent: true }]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('示例正文');
  await dialog.getByText('采用草稿到编辑区').click();
  await dialog.getByText('保存章节').click();
  await panel.getByText('开始精读 →').click();
  await expect(panel.getByText('示例正文')).toBeVisible();
  await expect(panel.getByText('模型辅助整理 · 请核查原文')).toBeVisible();
});

test('file chooser rejects invalid PDFs, supports discarding text and keeps an unsaved chapter on quota error', async ({ page }) => {
  await noWebGL(page);
  await page.setContent('<p>Offline study</p>');
  const buffer = await page.pdf();
  await page.goto('/');
  await page.getByText('添加论文').click();
  const dialog = page.getByRole('dialog');
  const input = dialog.getByLabel('导入本地 PDF');
  const file = { name: 'Offline.pdf', mimeType: 'application/pdf' };
  await input.setInputFiles({ ...file, buffer: Buffer.from('not a PDF') });
  await expect(dialog.getByRole('alert')).toContainText('文件不是有效的 PDF');
  await input.setInputFiles({ ...file, buffer });
  await dialog.getByText('不保存原文').click();
  await dialog.getByText('添加到星图').click();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('pdfId');
  const panel = workshop(page, 'Offline');
  await panel.getByText('编写精读章节').click();
  await expect(dialog.getByLabel('关联本地 PDF')).toBeVisible();
  await dialog.getByLabel('精读正文').fill('不应丢失的编辑');
  await dialog.getByLabel('出处 / 页码').fill('个人笔记');
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); };
  });
  await dialog.getByText('保存章节').click();
  await expect(dialog.getByRole('alert')).toContainText('保存失败');
  await expect(dialog.getByLabel('精读正文')).toHaveValue('不应丢失的编辑');
});

test('reports both paper-add and local PDF cleanup failures', async ({ page }) => {
  await noWebGL(page);
  await page.setContent('<p>Local cleanup regression</p>');
  const buffer = await page.pdf();
  await page.goto('/');

  await page.getByText('添加论文').click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('arXiv 论文号').fill('https://doi.org/10.1234/example');
  await dialog.getByLabel('论文标题').fill('Existing DOI paper');
  await dialog.getByText('添加到星图').click();
  await expect(page.getByRole('article', { name: 'Existing DOI paper 精读工坊' })).toBeVisible();

  await page.getByText('添加论文').click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('导入本地 PDF').setInputFiles({
    name: 'Cleanup.pdf',
    mimeType: 'application/pdf',
    buffer,
  });
  await expect(dialog.getByText(/已提取 \d+ 页/)).toBeVisible();
  await expect(dialog.getByText('添加到星图')).toBeEnabled();
  await dialog.getByLabel('arXiv 论文号').fill('https://doi.org/10.1234/example');
  await dialog.getByLabel('论文标题').fill('Duplicate DOI paper');
  await page.evaluate(() => {
    IDBObjectStore.prototype.delete = function () {
      throw new Error('injected cleanup failure');
    };
  });
  await dialog.getByText('添加到星图').click();

  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('星图中已存在这个 DOI 或链接。');
  await expect(alert).toContainText('本地原文清理失败：injected cleanup failure');
});

test('structures and searches a PDF in the narrow-screen editor without horizontal clipping', async ({ page }) => {
  await noWebGL(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.setContent('<p>A unique token for local search.</p>');
  const buffer = await page.pdf();
  await page.goto('/');
  await page.getByText('进入我的网络', { exact: false }).click();
  await page.getByRole('button', { name: '添加论文' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('导入本地 PDF').setInputFiles({ name: 'Narrow.pdf', mimeType: 'application/pdf', buffer });
  await expect(dialog.locator('.pdf-preview')).toContainText('已提取 1 页');
  await dialog.getByText('添加到星图').click();
  await workshop(page, 'Narrow').getByText('编写精读章节').click();
  await dialog.getByLabel('搜索本机 PDF').fill('unique token');
  await expect(dialog.getByText('下一匹配页 · 1 页')).toBeEnabled();
  await expect.poll(() => dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await expect.poll(() => dialog.locator('.section-editor').evaluate(element =>
    element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.getByLabel('出处 / 页码').fill('PDF p.1');
  await dialog.getByLabel('精读正文').fill('$$\nx^2\n$$');
  await dialog.getByText('保存章节').click();
  await expect(dialog).toHaveCount(0);
});

test('dropped links and Markdown require confirmation and create removable relations in a blank graph', async ({ page }) => {
  await noWebGL(page);
  await page.goto('/');
  await page.locator('.workspace-toggle').click();
  await expect(page.locator('.board-empty')).toBeVisible();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/uri-list', 'https://example.org/paper');
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data }));
  });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('arXiv 论文号')).toHaveValue('https://example.org/paper');
  await dialog.getByLabel('论文标题').fill('Reference');
  await dialog.getByText('添加到星图').click();
  await expect(workshop(page, 'Reference').getByRole('link')).toHaveAttribute('href', 'https://example.org/paper');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['# Local evidence'], 'New.md', { type: 'text/markdown' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data }));
  });
  await dialog.getByText('确认导入 New.md').click();
  const panel = workshop(page, 'New');
  await panel.getByText('管理关联', { exact: false }).click();
  await panel.getByLabel('关联到论文').selectOption({ label: 'Reference' });
  await dialog.getByLabel('自定义关系名').fill('验证');
  await dialog.getByText('建立突触').click();
  await panel.getByText('→ Reference · 验证').click();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByText('删除突触').click();
  await expect(panel.getByText('管理关联 · 0 条')).toBeVisible();
});

test('named workspaces isolate papers, rename safely, survive reload and delete explicitly', async ({ page }) => {
  await noWebGL(page);
  await page.goto('/');
  const addPaper = async (title: string) => {
    await page.getByRole('button', { name: '添加论文' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('论文标题').fill(title);
    await dialog.getByText('添加到星图').click();
    await expect(workshop(page, title)).toBeVisible();
    await page.keyboard.press('Escape');
  };
  await page.getByRole('button', { name: '管理网络' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('新网络名称').fill('Flow Papers');
  await dialog.getByText('创建并切换').click();
  await expect(page.locator('.catalog-row')).toHaveCount(0);
  await addPaper('Alpha');
  await page.getByRole('button', { name: '管理网络' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('新网络名称').fill('Diffusion');
  await dialog.getByText('创建并切换').click();
  await expect(page.locator('.catalog-row')).toHaveCount(0);
  await addPaper('Beta');

  await page.getByRole('button', { name: '管理网络' }).click();
  dialog = page.getByRole('dialog');
  const diffusion = dialog.locator('[aria-label="个人网络 Diffusion"]');
  await diffusion.getByLabel('重命名 Diffusion').fill('Diffusion Notes');
  await diffusion.getByText('保存名称').click();
  await expect(dialog.locator('[aria-label="个人网络 Diffusion Notes"]')).toContainText('当前网络');
  await dialog.getByLabel('搜索个人网络').fill('Diffusion');
  await expect(dialog.locator('[aria-label="个人网络 Flow Papers"]')).toHaveCount(0);
  await expect(dialog.locator('[aria-label="个人网络 Diffusion Notes"]')).toBeVisible();
  await dialog.getByLabel('搜索个人网络').fill('');
  await dialog.locator('[aria-label="个人网络 Flow Papers"]').getByText('切换').click();
  await expect(page.locator('.catalog-row')).toHaveCount(1);
  await expect(page.locator('.catalog-row')).toContainText('Alpha');
  await page.locator('.workspace-toggle').click();
  await expect(page.locator('.catalog-row')).toHaveCount(6);
  await page.locator('.workspace-toggle').click();
  await expect(page.locator('.catalog-row')).toHaveCount(1);
  await expect(page.locator('.catalog-row')).toContainText('Alpha');

  await page.getByRole('button', { name: '管理网络' }).click();
  dialog = page.getByRole('dialog');
  page.once('dialog', prompt => prompt.accept());
  await dialog.locator('[aria-label="个人网络 Diffusion Notes"]').getByText('删除网络').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.catalog-row')).toHaveCount(1);
  await expect(page.locator('.catalog-row')).toContainText('Alpha');
  await page.locator('.workspace-toggle').click();
  await expect(page.locator('.catalog-row')).toHaveCount(6);
  await expect(page.locator('.workspace-toggle')).toContainText('进入我的网络 · 1 个');
  await page.locator('.workspace-toggle').click();
  await expect(page.locator('.catalog-row')).toHaveCount(1);
  await expect(page.locator('.catalog-row')).toContainText('Alpha');
  await page.reload();
  await expect(page.locator('.catalog-row')).toContainText('Alpha');
});

test('upgrades the earlier personal graph into a named workspace without rewriting its papers', async ({ page }) => {
  await noWebGL(page);
  const legacy = { version: 1 as const, nodes: [structuredClone(seedGraph.nodes[0])], edges: [] };
  await page.addInitScript(({ graph, graphKey, selectionKey }) => {
    localStorage.setItem(graphKey, JSON.stringify(graph));
    localStorage.setItem(selectionKey, graphKey);
  }, { graph: legacy, graphKey: personalKey, selectionKey: workspaceKey });
  await page.goto('/');
  await expect(page.locator('.catalog-row')).toHaveCount(1);
  await expect(page.locator('.catalog-row')).toContainText('Flow Matching');
  await page.getByRole('button', { name: '管理网络' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-label="个人网络 我的网络"]')).toContainText('当前网络');
  await dialog.getByLabel('关闭对话框').click();
  await page.reload();
  await expect(page.locator('.catalog-row')).toHaveCount(1);
  await expect(page.locator('.catalog-row')).toContainText('Flow Matching');
});

test('all deep reads render formulas, plots, pseudocode and source tables at phone width', async ({ page }) => {
  await noWebGL(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/');
  for (const node of seedGraph.nodes.filter(n => n.type === 'paper')) {
    await page.evaluate(() => localStorage.removeItem('paperneuron.reader-font-scale.v1'));
    const load = studyLoader(node.arxivId);
    if (!load) throw new Error(`Missing study for ${node.title}`);
    const { default: study } = await load();
    await open(page, node.shortName);
    const panel = workshop(page, node.shortName);
    await panel.getByRole('button', { name: '开始精读 →' }).click();
    const fontScale = panel.getByRole('group', { name: '阅读字号' });
    await expect(fontScale.getByText('100%')).toBeVisible();
    await fontScale.getByRole('button', { name: '缩小阅读字号' }).click();
    await expect(fontScale.getByText('90%')).toBeVisible();
    await fontScale.getByRole('button', { name: '放大阅读字号' }).click();
    await expect(fontScale.getByText('100%')).toBeVisible();
    await fontScale.getByRole('button', { name: '放大阅读字号' }).click();
    await expect(fontScale.getByText('110%')).toBeVisible();
    for (let i = 0; i < 3; i++) await fontScale.getByRole('button', { name: '缩小阅读字号' }).click();
    await expect(fontScale.getByText('80%')).toBeVisible();
    await expect(fontScale.getByRole('button', { name: '缩小阅读字号' })).toBeDisabled();
    for (let i = 0; i < 7; i++) await fontScale.getByRole('button', { name: '放大阅读字号' }).click();
    await expect(fontScale.getByText('150%')).toBeVisible();
    await expect(fontScale.getByRole('button', { name: '放大阅读字号' })).toBeDisabled();
    for (let i = 0; i < 4; i++) await fontScale.getByRole('button', { name: '缩小阅读字号' }).click();
    for (const [i, chapter] of study.chapters.entries()) {
      if (i) await panel.getByLabel('当前章节').selectOption(String(i));
      await expect(fontScale.getByText('110%')).toBeVisible();
      const content = panel.getByRole('region', { name: chapter.title, exact: true });
      await expect(content).toBeInViewport();
      if (!i) {
        const fontPixels = await content.locator('.prose-note').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
        expect(fontPixels).toBeCloseTo(15.4, 1);
      }
      await expect(content.locator('.katex-error')).toHaveCount(0);
      await expect(content.locator('.katex-display')).toHaveCount((chapter.body.match(/^\$\$$/gm)?.length ?? 0) / 2);
      if (chapter.plot) await expect(content.getByRole('img')).toHaveAccessibleName(chapter.plot.caption);
      if (chapter.table) await expect(content.locator('tbody tr')).toHaveCount(chapter.table.rows.length);
      if (chapter.body.includes('~~~python')) await expect(content.locator('pre code').first()).toBeVisible();
      expect(await content.evaluate(el => el.scrollWidth - el.clientWidth), chapter.title).toBeLessThanOrEqual(1);
      await content.getByText('摘录到笔记').scrollIntoViewIfNeeded();
      await expect(content.getByText('摘录到笔记')).toBeInViewport();
    }
    await page.getByRole('button', { name: '← 返回星图' }).click();
  }
});

test('reader font scale persists locally and resets an invalid preference', async ({ page }) => {
  await noWebGL(page);
  await page.goto('/');
  await open(page, 'Flow Matching');
  let panel = workshop(page, 'Flow Matching');
  await panel.getByRole('button', { name: '开始精读 →' }).click();
  await panel.getByRole('group', { name: '阅读字号' }).getByRole('button', { name: '放大阅读字号' }).click();
  await expect(panel.getByRole('group', { name: '阅读字号' }).getByText('110%')).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('paperneuron.reader-font-scale.v1'))).toBe('110');

  await page.reload();
  await open(page, 'Flow Matching');
  panel = workshop(page, 'Flow Matching');
  await panel.getByRole('button', { name: '开始精读 →' }).click();
  const fontScale = panel.getByRole('group', { name: '阅读字号' });
  await expect(fontScale.getByText('110%')).toBeVisible();
  await fontScale.getByRole('button', { name: /恢复默认字号/ }).click();
  await expect(fontScale.getByText('100%')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('paperneuron.reader-font-scale.v1'))).toBe('100');

  await panel.getByRole('button', { name: '← 返回笔记' }).click();
  await page.evaluate(() => localStorage.setItem('paperneuron.reader-font-scale.v1', '999'));
  await panel.getByRole('button', { name: '开始精读 →' }).click();
  await expect(panel.getByRole('group', { name: '阅读字号' }).getByText('100%')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('字号偏好无效');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('paperneuron.reader-font-scale.v1'))).toBeNull();
});

test('independent chapters and a confirmed excerpt work on a previously edited versioned paper', async ({ page }) => {
  await noWebGL(page);
  const oldGraph = structuredClone(seedGraph);
  const mean = oldGraph.nodes.find(n => n.id === 'mean')!;
  mean.arxivId += 'v1';
  mean.markdownContent = `我的旧批注\n\n${mean.markdownContent}`;
  await page.goto('/');
  await expect(page.locator('.catalog-row')).toHaveCount(6);
  await page.evaluate(graph => localStorage.setItem('paperneuron.connectome.v1', JSON.stringify(graph)), oldGraph);
  await page.reload();
  await open(page, 'MeanFlow');
  const left = workshop(page, 'MeanFlow');
  await expect(left.getByText('我的旧批注')).toBeVisible();
  await left.getByLabel('精读目录').selectOption('2');
  await expect(left.locator('.study-values')).toContainText('-0.1875');
  await left.getByRole('slider').press('Home');
  await expect(left.locator('.study-values b')).toHaveText(['0.0625', '0.0625']);
  await page.getByLabel('选择对比论文').selectOption('sit');
  const right = workshop(page, 'SiT');
  await right.getByLabel('精读目录').selectOption('5');
  await expect(right.getByRole('cell', { name: '32.9' })).toBeVisible();
  await expect(left.locator('.study-values b')).toHaveText(['0.0625', '0.0625']);
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('paperneuron.connectome.v1')!) as Graph);
  await left.getByText('摘录到笔记').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Markdown 笔记')).toHaveValue(/上限 t = 0\.2500/);
  const prompts: string[] = [];
  page.once('dialog', prompt => { prompts.push(prompt.message()); void prompt.accept(); });
  await dialog.getByLabel('关闭对话框').click();
  expect(prompts[0]).toContain('未保存');
  expect((await stored()).nodes.find(n => n.id === 'mean')).toEqual({ ...mean, studyChapter: 2 });
  await left.getByText('摘录到笔记').click();
  await dialog.getByText('保存笔记').click();
  await expect(dialog).toHaveCount(0);
  await left.getByText('定位公式 · 沿轨迹的 JVP').click();
  await expect(left.locator('#mean__anchor_jvp')).toBeFocused();
  await left.getByText('续读 03 →').click();
  await expect(left.getByRole('slider')).toHaveCount(1);
  await left.getByText('← 返回笔记').click();
  await left.getByLabel('笔记与公式索引').selectOption({ label: '式 2 · 沿轨迹的 JVP' });
  await expect(left.locator('#mean__anchor_jvp')).toBeFocused();
  await expect(right.getByRole('cell', { name: '32.9' })).toBeVisible();
  await page.reload();
  await open(page, 'MeanFlow');
  await expect(left.getByText('我的旧批注')).toBeVisible();
  await expect(left.locator('.formula-block')).toHaveCount(4);
  const saved = await stored();
  expect(saved.edges).toEqual(oldGraph.edges);
  expect(saved.nodes.find(n => n.id === 'mean')?.anchors.slice(0, 2)).toEqual(mean.anchors);
});

async function openFlowWithChapters(page: Page, count: number) {
  const graph = structuredClone(seedGraph);
  const paper = graph.nodes.find(node => node.id === 'flow');
  if (!paper) throw new Error('The seed graph must contain the Flow Matching paper');
  paper.sections = Array.from({ length: count }, (_, i) => ({
    kind: '自定义专题', title: `检索章节 ${String(i + 1).padStart(2, '0')}`,
    basis: '个人笔记', quote: '', body: `第 ${i + 1} 节的测试正文。`, conclusion: '', assisted: false,
  }));
  await page.goto('/');
  await expect(page.locator('.catalog-row')).toHaveCount(graph.nodes.length);
  await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    { key: storageKey, value: graph });
  await page.reload();
  await open(page, 'Flow Matching');
  return workshop(page, 'Flow Matching');
}

test('searches long chapter lists on desktop and retains the native chapter selector on phones', async ({ page }) => {
  const panel = await openFlowWithChapters(page, 10);
  await panel.getByText('开始精读 →').click();
  const contents = panel.locator('.study-contents');
  const search = panel.getByLabel('搜索章节');
  await expect(search).toBeVisible();
  await expect(contents.getByRole('button')).toHaveCount(17);
  await search.fill('检索章节 10');
  await expect(contents.getByRole('button')).toHaveCount(1);
  await contents.getByRole('button').click();
  await expect(panel.getByRole('heading', { name: '检索章节 10' })).toBeVisible();
  await search.fill('不存在的章节');
  await expect(contents.getByRole('status')).toHaveText('没有匹配的章节。');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(contents.getByRole('button')).toHaveCount(17);
  await search.fill('检索章节 09');
  await search.press('Enter');
  await expect(panel.locator('.study-page')).toBeFocused();
  await expect(panel.getByRole('heading', { name: '检索章节 09' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(panel.getByRole('heading', { name: '检索章节 08' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByRole('heading', { name: '检索章节 09' })).toBeVisible();
  await panel.getByRole('button', { name: '下一节', exact: true }).click();
  await expect(panel.getByRole('heading', { name: '检索章节 10' })).toBeVisible();

  await page.setViewportSize({ width: 320, height: 740 });
  await expect(search).toBeHidden();
  await expect(panel.getByLabel('当前章节')).toBeVisible();
  await panel.getByLabel('当前章节').selectOption({ label: '10 检索章节 10' });
  await expect(panel.getByRole('heading', { name: '检索章节 10' })).toBeVisible();
  const savedProgress = await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}'), storageKey);
  expect(savedProgress.nodes.find((node: { id: string }) => node.id === 'flow')?.studyChapter).toBe(9);
  await page.reload();
  await open(page, 'Flow Matching');
  const resumedPanel = workshop(page, 'Flow Matching');
  await expect(resumedPanel.getByText('续读 10 →')).toBeVisible();
  await resumedPanel.getByText('续读 10 →').click();
  await expect(resumedPanel.getByRole('heading', { name: '检索章节 10' })).toBeVisible();
  await page.getByRole('button', { name: '← 返回星图' }).click();
  const catalogRow = page.getByRole('button', { name: '打开 Flow Matching', exact: true });
  await expect(catalogRow.getByText('读至第 10 节')).toBeVisible();
  expect(await catalogRow.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: '二维网络' }).click();
  const card = page.locator('.board-card[aria-label="论文卡片 Flow Matching"]');
  await expect(card.getByText('读至 10', { exact: true })).toBeVisible();
  expect(await card.locator('.board-card-footer').evaluate(element =>
    element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  const link = page.getByRole('button', { name: /编辑关联：Flow Matching → MeanFlow/ });
  const middle = page.getByLabel('论文卡片 SiT', { exact: true });
  const box = await middle.boundingBox();
  const label = await link.boundingBox();
  if (!box || !label) throw new Error('Expected the SiT card and the cross-card relation');
  expect(label.y).toBeGreaterThan(box.y + box.height);
});

async function deleteChapter(page: Page, index: number) {
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: '编写精读章节' }).click();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByLabel('我的章节').selectOption(String(index));
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByText('删除章节').click();
  await expect(dialog).toHaveCount(0);
}

test('resumes a built-in chapter after 100 personal chapters and after editing the list', async ({ page }) => {
  await noWebGL(page);
  const panel = await openFlowWithChapters(page, 100);
  const appendix = panel.getByRole('heading', { name: '数学附录 · FID 与 KID' });
  await panel.getByLabel('精读目录').selectOption('106');
  await expect(appendix).toBeVisible();
  await expect(panel.locator('.study-contents button[aria-current="page"]')).toBeInViewport();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await open(page, 'Flow Matching');
  await panel.getByText('续读 107 →').click();
  await expect(appendix).toBeVisible();
  await panel.getByRole('button', { name: /路径改变了哪些成本/ }).click();
  await panel.getByText('← 返回笔记').click();
  await deleteChapter(page, 0);
  await expect(panel.getByText('续读 105 →')).toBeVisible();
  const dialog = page.getByRole('dialog');
  await panel.getByText('编写精读章节').click();
  await dialog.getByLabel('出处 / 页码').fill('个人补算');
  await dialog.getByLabel('精读正文').fill('新补充的章节');
  await dialog.getByText('保存章节').click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await open(page, 'Flow Matching');
  await panel.getByText('续读 106 →').click();
  await expect(panel.getByRole('heading', { name: '实验 · 路径改变了哪些成本' })).toBeVisible();
});

test('resumes the same personal chapter when chapters move or are removed', async ({ page }) => {
  await noWebGL(page);
  const panel = await openFlowWithChapters(page, 3);
  await panel.getByLabel('精读目录').selectOption('1');
  await panel.getByText('← 返回笔记').click();
  const dialog = page.getByRole('dialog');
  await panel.getByText('编写精读章节').click();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByLabel('我的章节').selectOption('1');
  await dialog.getByLabel('章节标题').fill('重命名后的第二节');
  await dialog.getByText('保存并下移').click();
  await expect(panel.getByText('续读 03 →')).toBeVisible();
  await panel.getByText('续读 03 →').click();
  await expect(panel.getByRole('heading', { name: '重命名后的第二节' })).toBeVisible();
  await panel.getByText('← 返回笔记').click();
  await deleteChapter(page, 0);
  await page.reload();
  await open(page, 'Flow Matching');
  await panel.getByText('续读 02 →').click();
  await expect(panel.getByRole('heading', { name: '重命名后的第二节' })).toBeVisible();
  await panel.getByText('← 返回笔记').click();
  await deleteChapter(page, 1);
  await panel.getByText('开始精读 →').click();
  await expect(panel.getByRole('heading', { name: '检索章节 03' })).toBeVisible();
});

test('keyboard search reopens the index, navigates results and restores focus without taking over other inputs', async ({ page }) => {
  await noWebGL(page);
  await page.goto('/');
  await page.getByLabel('收起论文索引').click();
  const search = page.getByLabel('搜索论文');
  await expect(search).toBeHidden();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await search.fill('generative modeling');
  await expect(page.locator('.catalog-row')).toHaveCount(2);
  await search.press('ArrowDown');
  await expect(page.getByLabel('打开 Flow Matching', { exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const mean = page.getByLabel('打开 MeanFlow', { exact: true });
  await expect(mean).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(workshop(page, 'MeanFlow')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(mean).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await page.getByRole('button', { name: '扩散 / SDE' }).click();
  await search.fill('MeanFlow');
  await expect(page.locator('.catalog-row')).toHaveCount(0);
  await page.getByRole('button', { name: '清除全部筛选' }).click();
  await expect(page.locator('.catalog-row')).toHaveCount(seedGraph.nodes.length);
  await expect(search).toBeFocused();
  await search.fill('Flow Matching');
  await search.press('Enter');
  const reader = workshop(page, 'Flow Matching');
  await reader.getByLabel('精读目录').selectOption('3');
  const slider = reader.getByRole('slider');
  await slider.press('Home');
  await slider.press('ArrowRight');
  await expect(slider).toBeFocused();
  expect(Number(await slider.inputValue())).toBeGreaterThan(-1);
  await reader.getByText('摘录到笔记').click();
  const note = page.getByLabel('Markdown 笔记');
  await note.fill('test');
  await note.press('End');
  await note.press('/');
  await expect(note).toHaveValue('test/');
});

test('paper index finds custom chapter titles but does not scan note bodies', async ({ page }) => {
  await noWebGL(page);
  const graph = structuredClone(seedGraph);
  const paper = graph.nodes.find(node => node.id === 'flow');
  if (!paper) throw new Error('The seed graph must contain the Flow Matching paper');
  paper.sections = [{
    kind: '自定义专题', title: '稳定步长的误差界', basis: '个人笔记', quote: '',
    body: 'BODY_ONLY_LOCAL_SEARCH_TOKEN', conclusion: '', assisted: false,
  }];
  await page.goto('/');
  await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    { key: storageKey, value: graph });
  await page.reload();
  const search = page.getByLabel('搜索论文');
  await search.fill('稳定步长的误差界');
  const result = page.getByRole('button', { name: '打开 Flow Matching', exact: true });
  await expect(result).toBeVisible();
  await expect(result.getByText('章节 · 稳定步长的误差界')).toBeVisible();
  await search.fill('BODY_ONLY_LOCAL_SEARCH_TOKEN');
  await expect(page.locator('.catalog-row')).toHaveCount(0);
});

test('can keep reading after a quota error without overwriting the last saved chapter', async ({ page }) => {
  await noWebGL(page);
  await page.goto('/');
  await open(page, 'Flow Matching');
  const panel = workshop(page, 'Flow Matching');
  await panel.getByLabel('精读目录').selectOption('1');
  await expect(panel.getByRole('heading', { name: /高斯流与正终端噪声/ })).toBeVisible();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); };
  });
  await panel.getByText('下一节 →').click();
  await expect(page.getByRole('alert')).toContainText('阅读位置未能保存');
  await expect(panel.getByRole('heading', { name: /边缘通量与损失等价/ })).toBeVisible();
  await panel.getByText('← 返回笔记').click();
  await expect(panel.getByText('续读 03 →')).toBeVisible();
  await page.reload();
  await open(page, 'Flow Matching');
  await panel.getByText('续读 02 →').click();
  await expect(panel.getByRole('heading', { name: /高斯流与正终端噪声/ })).toBeVisible();
});

test('uses the accessible index when WebGL is unavailable and imports authored Markdown', async ({ page }) => {
  const rendererRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/src/Connectome.tsx')) rendererRequests.push(request.url());
  });
  await noWebGL(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByText('WebGL 2 不可用', { exact: false })).toBeVisible();
  expect(rendererRequests).toEqual([]);
  await page.getByRole('button', { name: '添加论文' }).click();
  await page.getByLabel('导入本地 Markdown').setInputFiles({
    name: '我的笔记.md', mimeType: 'text/markdown', buffer: Buffer.from('## 私人研究\n\n让 $t$ 变化。\n\n$$\nx_t=t\n$$\n'),
  });
  const panel = workshop(page, '我的笔记');
  await expect(panel.getByRole('button', { name: '选择突触起点：公式 1' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: '私人研究' })).toBeVisible();
  await expect(panel.getByLabel('精读目录')).toHaveCount(0);
  await panel.getByText('编辑笔记').click();
  await page.getByRole('button', { name: /追加精读提纲/ }).click();
  await expect(page.getByLabel('Markdown 笔记')).toHaveValue(/私人研究[\s\S]+待补充：[\s\S]+实验与消融/);
  await page.getByText('保存笔记').click();
  await expect(panel.getByRole('heading', { name: '实验与消融' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(app(page)).toHaveAttribute('data-view', 'macro');
});

test('writes editable Markdown and JSON to an actual browser filesystem and reads them back', async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = () => navigator.storage.getDirectory();
  });
  await page.goto('/');
  await page.getByRole('button', { name: '本地备份' }).click();
  await page.getByRole('button', { name: '写入本地目录' }).click();
  await expect(page.getByText('已写入所选目录的 .paperneuron 子目录。')).toBeVisible();
  const files = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle('.paperneuron');
    const notes = await folder.getDirectoryHandle('papers');
    const index = await (await (await folder.getFileHandle('connectome.json')).getFile()).text();
    const note = await (await (await notes.getFileHandle('mean.md')).getFile()).text();
    return { index, note };
  });
  expect(JSON.parse(files.index).paperIds).toContain('mean');
  expect(files.note).toMatch(/^---\n/);
  expect(files.note).toContain('jax.jvp');
  await page.getByRole('button', { name: '从本地目录读取备份' }).click();
  await page.getByRole('button', { name: '确认替换当前星图' }).click();
  await open(page, 'MeanFlow');
});

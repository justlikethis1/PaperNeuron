import { expect, test, type Page } from '@playwright/test';
import { packGraph } from '../src/archive.ts';
import { personalKey, personalNetworksKey, storageKey, workspaceKey } from '../src/local-storage.ts';
import { createEdge, type Graph } from '../src/model.ts';
import { parseNote } from '../src/notes.ts';
import { seedGraph } from '../src/seed.ts';

async function add(page: Page, title: string, tags = '生态学,对照') {
  await page.getByRole('button', { name: '添加论文', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('论文标题').fill(title);
  await expect(dialog.getByLabel('研究分类')).toHaveValue('general');
  await dialog.getByLabel('自定义标签').fill(tags);
  await dialog.getByText('添加到星图', { exact: true }).click();
  await expect(page.getByRole('article', { name: `${title} 精读工坊` })).toBeVisible();
  await page.keyboard.press('Escape');
}

async function saved(page: Page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}') as Graph, personalKey);
}

async function previewBackup(page: Page, graph: Graph) {
  await page.getByLabel('本地备份').click();
  await page.getByLabel('选择 ZIP 恢复').setInputFiles({
    name: 'backup.zip', mimeType: 'application/zip', buffer: Buffer.from(packGraph(graph)),
  });
  await expect(page.getByText(/归档包含/)).toBeVisible();
}

async function damageIndex(page: Page, count: number) {
  return page.evaluate(({ key, index, count }) => {
    for (let i = 1; i < count; i++) localStorage.setItem(`${key}.id${i}`, JSON.stringify({ version: 1, nodes: [], edges: [] }));
    localStorage.setItem(index, '{broken-index');
    return Object.fromEntries(Object.entries(localStorage).filter(([name]) => name.startsWith(key)));
  }, { key: personalKey, index: personalNetworksKey, count });
}

async function holdWorkspaceLock(page: Page) {
  await page.evaluate(key => new Promise<void>(ready => {
    void navigator.locks.request(key, () => new Promise<void>(release => {
      window.addEventListener('release-workspace', () => release(), { once: true });
      ready();
    }));
  }), workspaceKey);
  return () => page.evaluate(() => window.dispatchEvent(new Event('release-workspace')));
}

test('a view chosen while the workspace lock is busy applies to the incoming network', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.board-empty')).toBeVisible();
  const release = await holdWorkspaceLock(page);
  await page.locator('.workspace-toggle').click();
  await page.getByRole('button', { name: '二维网络' }).click();
  await release();
  await expect(page.locator('.workspace-manage')).toHaveText('原星图');
  await expect(page.locator('.board-edge')).toHaveCount(seedGraph.edges.length);
});

test('recovery and confirmed rebuild target only the damaged personal network', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Private paper');
  const backup = await saved(page);
  const original = JSON.stringify({ ...backup, nodes: [{ ...backup.nodes[0], title: 'Original work' }] }, null, 2);
  await page.evaluate(({ key, original }) => localStorage.setItem(key, original), { key: storageKey, original });
  const damage = async () => {
    await page.evaluate(key => localStorage.setItem(key, '{broken'), personalKey);
    await page.reload();
    await expect(page.locator('.storage-warning')).toContainText('我的网络');
    await expect(page.locator('.workspace-manage')).toHaveText('我的网络');
  };
  await page.setViewportSize({ width: 320, height: 640 });
  await damage();
  await page.getByLabel('管理网络').click({ trial: true });
  const rebuild = page.getByRole('button', { name: '用当前星图重建缓存' });
  const confirmations: string[] = [];
  page.once('dialog', dialog => { confirmations.push(dialog.message()); void dialog.dismiss(); });
  await rebuild.click();
  expect(confirmations[0]).toContain('我的网络');
  expect(await page.evaluate(key => localStorage.getItem(key), personalKey)).toBe('{broken');
  await page.getByLabel('本地备份').click();
  await page.getByLabel('选择 ZIP 恢复').setInputFiles({
    name: 'private.zip', mimeType: 'application/zip', buffer: Buffer.from(packGraph(backup)),
  });
  await page.getByRole('button', { name: '确认替换当前星图' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.board-open strong')).toHaveText('Private paper');
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);
  await damage();
  page.once('dialog', dialog => dialog.accept());
  await rebuild.click();
  await expect(page.locator('.storage-warning')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.board-empty')).toBeVisible();
  expect(await saved(page)).toEqual({ version: 1, nodes: [], edges: [] });
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);
});

test('a registered network with missing data stays unwritten on load and selection until explicit recovery', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Keep');
  const graph = await saved(page);
  await page.evaluate(key => localStorage.removeItem(key), personalKey);
  await page.reload();
  await expect(page.locator('.storage-warning')).toContainText('未找到星图数据');
  await expect(page.getByRole('button', { name: '添加论文' })).toBeDisabled();
  await page.getByLabel('管理网络').click();
  await page.getByLabel('新网络名称').fill('Unrelated');
  await page.getByText('创建并切换').click();
  await expect(page.locator('.workspace-manage')).toHaveText('Unrelated');
  await page.getByLabel('管理网络').click();
  await page.getByLabel('个人网络 我的网络').getByText('切换').click();
  await expect(page.locator('.storage-warning')).toContainText('未找到星图数据');
  await previewBackup(page, graph);
  await expect(page.getByText('下载星图 ZIP')).toBeDisabled();
  expect(await page.evaluate(key => localStorage.getItem(key), personalKey)).toBeNull();
  await page.getByText('确认替换当前星图').click();
  await expect(page.locator('.board-open strong')).toHaveText('Keep');
  await expect(page.locator('.storage-warning')).toHaveCount(0);
  expect(await saved(page)).toEqual(graph);
});

test('without Web Locks only a readable snapshot can be backed up, never a placeholder', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Readable');
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
  await page.reload();
  await expect(page.locator('.storage-warning')).toContainText('只读');
  await expect(page.locator('.board-open strong')).toHaveText('Readable');
  await page.getByLabel('本地备份').click();
  const dialog = page.getByRole('dialog');
  const zip = dialog.getByText('下载星图 ZIP');
  await expect(zip).toBeEnabled();
  await expect(dialog.getByText('写入本地目录')).toBeDisabled();
  await expect(dialog.getByText('清除所有本机 PDF 原文缓存')).toBeDisabled();
  await page.evaluate(key => localStorage.setItem(key, '{broken'), personalKey);
  await page.reload();
  await expect(page.locator('.workspace-manage')).toHaveText('我的网络');
  await expect(page.locator('.storage-warning')).toContainText('只读');
  await expect(page.getByText('用当前星图重建缓存')).toHaveCount(0);
  await page.getByLabel('本地备份').click();
  await expect(zip).toBeDisabled();
  expect(await page.evaluate(key => localStorage.getItem(key), personalKey)).toBe('{broken');
  await page.evaluate(key => localStorage.removeItem(key), personalKey);
  await page.reload();
  await expect(page.locator('.storage-warning')).toContainText('没有可导出的已保存网络');
  await page.getByLabel('本地备份').click();
  await expect(zip).toBeDisabled();
  expect(await page.evaluate(key => localStorage.getItem(key), personalKey)).toBeNull();
});

test('a damaged 99-network index restores a ZIP into the last free slot without replacing existing graphs', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Keep me');
  const before = await saved(page);
  const originals = await damageIndex(page, 99);
  await page.reload();
  await expect(page.locator('.storage-warning')).toContainText('网络索引');
  await expect(page.getByText('用当前星图重建缓存')).toHaveCount(0);
  await previewBackup(page, before);
  await expect(page.getByText('确认替换当前星图')).toHaveCount(0);
  await page.getByText('确认恢复到新网络').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.workspace-manage')).toContainText('恢复的网络');
  await expect(page.locator('.board-open strong')).toHaveText('Keep me');
  const after = await page.evaluate(() => ({ ...localStorage }));
  expect(after).toMatchObject(originals);
  expect(after[storageKey]).toBeUndefined();
  expect(after[workspaceKey]).not.toBe(personalKey);
  expect(JSON.parse(after[personalNetworksKey])).toHaveLength(100);
  expect(JSON.parse(after[after[workspaceKey]])).toEqual(before);
  expect(Object.values(after)).toContain('{broken-index');
});

test('a full network list can recover its index without creating a 101st graph or overwriting any notes', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Keep');
  const graph = await saved(page);
  const before = await damageIndex(page, 100);
  await page.reload();
  await previewBackup(page, graph);
  await expect(page.getByText('确认恢复到新网络')).toBeDisabled();
  await expect(page.getByRole('dialog')).toContainText('已达 100 个网络上限');
  const recover = page.getByRole('button', { name: '找回已有网络' });
  page.once('dialog', prompt => prompt.dismiss());
  await recover.click();
  expect(await page.evaluate(key => localStorage.getItem(key), personalNetworksKey)).toBe('{broken-index');
  page.once('dialog', prompt => prompt.accept());
  await recover.click();
  await expect(page.locator('.board-open strong')).toHaveText('Keep');
  await page.reload();
  await page.getByLabel('管理网络').click();
  await expect(page.locator('.network-list section')).toHaveCount(100);
  const after = await page.evaluate(() => ({ ...localStorage }));
  expect(Object.values(after)).toContain('{broken-index');
  expect(Object.fromEntries(Object.entries(after).filter(([name]) => name.startsWith(personalKey)))).toEqual(before);
});

test('a deleted index blocks a pending restore and exposes all remaining personal graphs after reload', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Keep');
  const original = await saved(page);
  const second = `${personalKey}.second`;
  const empty: Graph = { version: 1, nodes: [], edges: [] };
  await page.evaluate(({ index, second, empty }) => {
    localStorage.setItem(second, JSON.stringify(empty));
    localStorage.setItem(index, JSON.stringify([...JSON.parse(localStorage.getItem(index)!), { key: second, name: 'Second' }]));
  }, { index: personalNetworksKey, second, empty });
  await page.reload();
  await previewBackup(page, empty);
  await page.evaluate(index => localStorage.removeItem(index), personalNetworksKey);
  await page.getByText('确认替换当前星图').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('保存失败');
  expect(await saved(page)).toEqual(original);
  await page.reload();
  await expect(page.locator('.storage-warning')).toContainText('缺少本地网络索引');
  await page.getByLabel('本地备份').click();
  page.once('dialog', prompt => prompt.accept());
  await page.getByRole('button', { name: '找回已有网络' }).click();
  await expect(page.locator('.board-open strong')).toHaveText('Keep');
  const after = await page.evaluate(() => ({ ...localStorage }));
  expect(JSON.parse(after[personalNetworksKey])).toEqual([
    expect.objectContaining({ key: personalKey }), expect.objectContaining({ key: second }),
  ]);
  expect(JSON.parse(after[second])).toEqual(empty);
  expect(JSON.parse(after[personalKey])).toEqual(original);
});

test('a missing selection restores to a new network and a failed final write rolls back all keys', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Existing paper');
  const backup = await saved(page);
  const before = await page.evaluate(({ original, key, missing }) => {
    localStorage.setItem(original, JSON.stringify({ version: 1, nodes: [], edges: [] }));
    localStorage.setItem(key, missing);
    return { ...localStorage };
  }, { original: storageKey, key: workspaceKey, missing: `${personalKey}.missing` });
  await page.reload();
  await expect(page.locator('.storage-warning')).toContainText('上次选择的个人网络不存在');
  await page.getByLabel('本地备份').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('选择 ZIP 恢复').setInputFiles({
    name: 'backup.zip', mimeType: 'application/zip', buffer: Buffer.from(packGraph(backup)),
  });
  const confirm = dialog.getByText('确认恢复到新网络');
  await expect(confirm).toBeEnabled();
  await page.evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        Storage.prototype.setItem = set;
        throw new DOMException('Selection quota', 'QuotaExceededError');
      }
      set.call(this, name, value);
    };
  }, workspaceKey);
  await confirm.click();
  await expect(dialog.getByRole('alert')).toContainText('Selection quota');
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before);
  await confirm.click();
  await expect(page.locator('.workspace-manage')).toHaveText('恢复的网络');
  await expect(page.locator('.board-open strong')).toHaveText('Existing paper');
  const after = await page.evaluate(() => ({ ...localStorage }));
  expect(after[storageKey]).toBe(before[storageKey]);
  expect(after[personalKey]).toBe(before[personalKey]);
  expect(after[workspaceKey]).not.toBe(personalKey);
  expect(JSON.parse(after[after[workspaceKey]])).toEqual(backup);
});

test('renaming and reusing a network name invalidates the old tab’s restore target', async ({ page, context }) => {
  await page.goto('/');
  await add(page, 'Snapshot');
  const snapshot = await saved(page);
  await add(page, 'Newer');
  const original = await saved(page);
  const old = await context.newPage();
  await old.goto('/');
  await expect(old.locator('.board-card')).toHaveCount(2);
  await page.getByLabel('管理网络').click();
  await page.getByLabel('重命名 我的网络').fill('Archive');
  await page.getByText('保存名称').click();
  await expect(page.getByLabel('重命名 Archive')).toBeVisible();
  await page.getByLabel('新网络名称').fill('我的网络');
  await page.getByText('创建并切换').click();
  await expect(page.locator('.board-empty')).toBeVisible();
  await add(page, 'Different');
  await previewBackup(old, snapshot);
  await expect(old.getByRole('dialog').getByRole('alert')).toContainText('重命名');
  await expect(old.getByRole('dialog')).not.toContainText('恢复将替换');
  await expect(old.getByText('确认替换当前星图')).toBeDisabled();
  expect(await saved(old)).toEqual(original);
  await old.reload();
  await expect(old.locator('.board-open strong')).toHaveText('Different');
});

test('a restore rechecks its target inside the lock even without a storage event', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Keep');
  const original = await saved(page);
  await previewBackup(page, { version: 1, nodes: [], edges: [] });
  const release = await holdWorkspaceLock(page);
  const confirm = page.getByText('确认替换当前星图');
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await page.evaluate(({ key, index }) => localStorage.setItem(index, JSON.stringify([{ key, name: 'Archive' }])),
    { key: personalKey, index: personalNetworksKey });
  await release();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('重命名');
  expect(await saved(page)).toEqual(original);
});

test('two tabs cannot overwrite a newer graph with a stale addition, note or deletion', async ({ page, context }) => {
  await page.goto('/');
  await add(page, 'Common');
  const other = await context.newPage();
  await other.goto('/');
  const dialog = other.getByRole('dialog');
  await other.getByRole('button', { name: '添加论文' }).click();
  await dialog.getByLabel('论文标题').fill('Second tab draft');
  await add(page, 'First tab saved');
  await dialog.getByText('添加到星图').click();
  await expect(dialog.getByRole('alert')).toContainText('其他页面');
  await expect(dialog.getByLabel('论文标题')).toHaveValue('Second tab draft');
  expect((await saved(page)).nodes.map(node => node.title)).toEqual(['Common', 'First tab saved']);

  await other.reload();
  for (const tab of [other, page]) {
    await tab.getByLabel('研读 Common', { exact: true }).click();
    await tab.getByText('编辑笔记').click();
  }
  await dialog.getByLabel('Markdown 笔记').fill('Do not discard');
  await page.getByLabel('Markdown 笔记').fill('First tab revision');
  await page.getByText('保存笔记').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dialog.getByText('保存笔记').click();
  await expect(dialog.getByRole('alert')).toContainText('其他页面');
  await expect(dialog.getByLabel('Markdown 笔记')).toHaveValue('Do not discard');
  other.once('dialog', prompt => prompt.accept());
  await dialog.getByText('移除节点').click();
  await expect(other.locator('.toast.error')).toContainText('其他页面');
  await page.reload();
  await expect(page.locator('.board-card')).toHaveCount(2);
  expect((await saved(page)).nodes[0].markdownContent).toBe('First tab revision');
});

test('simultaneous submissions from one snapshot save exactly one change and preserve the other draft', async ({ page, context }) => {
  const other = await context.newPage();
  const tabs = [page, other];
  await Promise.all(tabs.map(async (tab, i) => {
    await tab.goto('/');
    await tab.getByRole('button', { name: '添加论文', exact: true }).click();
    await tab.getByLabel('论文标题').fill(`Concurrent ${i}`);
  }));
  await Promise.all(tabs.map(tab => tab.getByText('添加到星图').click()));
  await expect.poll(async () => (await saved(page)).nodes?.length).toBe(1);
  const [winner] = (await saved(page)).nodes;
  const pending = winner.title === 'Concurrent 0' ? 1 : 0;
  await expect(tabs[pending].getByRole('dialog').getByRole('alert')).toContainText('其他页面');
  await expect(tabs[pending].getByLabel('论文标题')).toHaveValue(`Concurrent ${pending}`);
  await expect(tabs[1 - pending].getByRole('dialog')).toHaveCount(0);
  expect((await saved(page)).nodes).toEqual([winner]);
});

test('an existing link follows its formula section, and ambiguous duplicate edits need confirmation', async ({ page }) => {
  const formula = '$$\nx=y\n$$';
  const a = `## Trial A\n\n${formula}`, b = `## Trial B\n\n${formula}`;
  const paper = parseNote(a, { title: 'Trials', position: [0, 0, 0] });
  const id = paper.anchors[0].id;
  const graph = createEdge({ version: 1, nodes: [paper, seedGraph.nodes[0]], edges: [] },
    { nodeId: 'flow' }, { nodeId: paper.id, anchorId: id }, 'related_work', 'Trial A');
  await page.goto('/');
  await expect(page.locator('.board-empty')).toBeVisible();
  await page.evaluate(({ key, graph }) => localStorage.setItem(key, JSON.stringify(graph)), { key: personalKey, graph });
  await page.reload();
  await page.getByLabel('研读 Trials', { exact: true }).click();
  await page.getByText('编辑笔记').click();
  const note = page.getByLabel('Markdown 笔记');
  await note.fill(`${b}\n\n${a}`);
  await page.getByText('保存笔记').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.locator('.board-edge').click();
  await page.getByText('查看终点').click();
  const endpoint = page.locator(`[id="${id}"]`);
  await expect(endpoint).toBeFocused();
  expect(await endpoint.evaluate(el => el.previousElementSibling?.textContent)).toBe('Trial A');
  await page.getByText('编辑笔记').click();
  await note.fill(b);
  await page.getByText('保存笔记').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('移除了已连接的公式');
  const ambiguous = `${b}\n\n${a}\n\n${formula}`;
  await note.fill(ambiguous);
  const prompts: string[] = [];
  page.once('dialog', prompt => { prompts.push(prompt.message()); void prompt.dismiss(); });
  await page.getByText('保存笔记').click();
  expect(prompts[0]).toContain('重复公式');
  await expect(note).toHaveValue(ambiguous);
  expect((await saved(page)).nodes[0].markdownContent).toBe(`${b}\n\n${a}`);
  page.once('dialog', prompt => prompt.accept());
  await page.getByText('保存笔记').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await saved(page)).nodes[0].anchors[1].id).toBe(id);
});

test('ordinary notes, links and hypotheses keep unsaved edits on cancelled close or navigation', async ({ page }) => {
  await page.goto('/');
  await add(page, 'One');
  await add(page, 'Two');
  const dialog = page.getByRole('dialog');
  const messages: string[] = [];
  page.on('dialog', prompt => { messages.push(prompt.message()); void prompt.dismiss(); });
  await page.getByLabel('研读 One', { exact: true }).click();
  await page.getByText('编辑笔记').click();
  const note = dialog.getByLabel('Markdown 笔记');
  const savedNote = await note.inputValue();
  await note.fill('Unsaved reasoning');
  await page.keyboard.press('Escape');
  await expect(note).toHaveValue('Unsaved reasoning');
  expect((await saved(page)).nodes[0].markdownContent).toBe(savedNote);
  await note.fill(savedNote);
  await dialog.getByLabel('关闭对话框').click();
  await expect(dialog).toHaveCount(0);
  await page.getByText('← 返回星图').click();
  await page.getByLabel('关联 One', { exact: true }).click();
  await page.getByLabel('关联 Two', { exact: true }).click();
  const link = dialog.getByLabel('突触思考弹幕');
  await link.fill('Unsaved link');
  await dialog.getByLabel('关闭对话框').click();
  await expect(link).toHaveValue('Unsaved link');
  await dialog.getByText('建立突触').click();
  await page.locator('.board-edge').click();
  await link.fill('Changed');
  await dialog.getByText('查看终点').click();
  await expect(link).toHaveValue('Changed');
  await dialog.getByText('保存弹幕').click();
  await page.getByLabel('新建假说').click();
  await dialog.getByLabel('假说内容').fill('Unsaved idea');
  await page.mouse.click(8, 8);
  await expect(dialog.getByLabel('假说内容')).toHaveValue('Unsaved idea');
  expect(messages).toHaveLength(4);
  expect(messages.every(message => message.includes('未保存'))).toBe(true);
});

test('a paper draft can cancel closing or importing Markdown and explicitly accept the same file later', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '添加论文' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('论文标题').fill('Manual');
  await dialog.getByLabel('Markdown 笔记').fill('My draft');
  page.once('dialog', prompt => prompt.dismiss());
  await page.keyboard.press('Escape');
  await expect(dialog.getByLabel('Markdown 笔记')).toHaveValue('My draft');
  const file = { name: 'Replacement.md', mimeType: 'text/markdown', buffer: Buffer.from('File contents') };
  const messages: string[] = [];
  page.once('dialog', prompt => { messages.push(prompt.message()); void prompt.dismiss(); });
  await dialog.getByLabel('导入本地 Markdown').setInputFiles(file);
  await expect.poll(() => messages[0]).toContain('导入 Markdown');
  await expect(dialog.getByLabel('论文标题')).toHaveValue('Manual');
  await expect(dialog.getByLabel('Markdown 笔记')).toHaveValue('My draft');
  expect((await saved(page)).nodes).toHaveLength(0);
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByLabel('导入本地 Markdown').setInputFiles(file);
  await expect(page.getByRole('article', { name: 'Replacement 精读工坊' })).toContainText('File contents');
  expect((await saved(page)).nodes).toHaveLength(1);
});

test('unchanged chapters close freely; cancelling Escape, close or backdrop keeps the edited draft', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Draft');
  await page.getByLabel('研读 Draft', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  const edit = page.getByText('编写精读章节');
  await edit.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await edit.click();
  await dialog.getByLabel('出处 / 页码').fill('Sec 3');
  await dialog.getByLabel('精读正文').fill('Not saved yet');
  const prompts: string[] = [];
  page.on('dialog', prompt => { prompts.push(prompt.message()); void prompt.dismiss(); });
  for (const close of [() => page.keyboard.press('Escape'), () => dialog.getByLabel('关闭对话框').click(),
    () => page.mouse.click(8, 8)]) {
    await close();
    await expect(dialog.getByLabel('精读正文')).toHaveValue('Not saved yet');
  }
  expect(prompts).toHaveLength(3);
  await dialog.getByText('保存章节').click();
  await expect(dialog).toHaveCount(0);
  expect((await saved(page)).nodes[0].sections?.[0].body).toBe('Not saved yet');
});

test('folder reuse prompts before removing old notes and never deletes unindexed files', async ({ page }) => {
  await page.addInitScript(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await page.goto('/');
  await add(page, 'OldNote');
  const previous = (await saved(page)).nodes[0].id;
  const dialog = page.getByRole('dialog');
  const write = dialog.getByText('写入本地目录');
  const contents = () => page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('.paperneuron');
    const notes = await dir.getDirectoryHandle('papers');
    const names: string[] = [];
    for await (const name of notes.keys()) names.push(name);
    const index = await (await (await dir.getFileHandle('connectome.json')).getFile()).text();
    return { names: names.sort(), ids: JSON.parse(index).paperIds };
  });
  await page.getByLabel('本地备份').click();
  await write.click();
  await expect(page.locator('.toast')).toContainText('已写入');
  await dialog.getByLabel('关闭对话框').click();
  await page.getByLabel('研读 OldNote', { exact: true }).click();
  await page.getByText('编辑笔记').click();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByText('移除节点').click();
  await expect(page.locator('.board-empty')).toBeVisible();
  await add(page, 'NewNote');
  const current = (await saved(page)).nodes[0].id;
  await page.getByLabel('本地备份').click();
  const prompts: string[] = [];
  page.once('dialog', prompt => { prompts.push(prompt.message()); void prompt.dismiss(); });
  await write.click();
  await expect(page.locator('.toast')).toContainText('已取消写入');
  expect(prompts[0]).toContain(`${previous}.md`);
  expect(await contents()).toEqual({ names: [`${previous}.md`], ids: [previous] });
  page.once('dialog', prompt => prompt.accept());
  await write.click();
  await expect(page.locator('.toast')).toContainText('已写入');
  expect(await contents()).toEqual({ names: [`${current}.md`], ids: [current] });
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('.paperneuron');
    await (await dir.getDirectoryHandle('papers')).getFileHandle('manual.md', { create: true });
  });
  await write.click();
  await expect(dialog.getByRole('alert')).toContainText('manual.md');
  await dialog.getByLabel('关闭提示').click();
  expect((await contents()).names).toContain('manual.md');
});

test('only cancelling the folder picker is silent; later read and write aborts are reported', async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => { throw new DOMException('Cancelled', 'AbortError'); };
  });
  await page.goto('/');
  await page.getByLabel('本地备份').click();
  const dialog = page.getByRole('dialog');
  const write = dialog.getByText('写入本地目录');
  const alert = dialog.getByRole('alert');
  await write.click();
  await expect(write).toBeEnabled();
  await expect(alert).toHaveCount(0);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    root.getDirectoryHandle = async () => { throw new DOMException('QA interrupted', 'AbortError'); };
    window.showDirectoryPicker = async () => root;
  });
  await write.click();
  await expect(alert).toContainText('写入目录失败：QA interrupted');
  await dialog.getByText('从本地目录读取备份').click();
  await expect(alert).toContainText('无法读取目录备份：QA interrupted');
  await expect(dialog.getByText('确认替换当前星图')).toHaveCount(0);
});

test('failed folder updates restore the old files or block mixed reads and retain a recovery ZIP', async ({ page }) => {
  await page.addInitScript(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await page.goto('/');
  await add(page, 'First');
  await add(page, 'Second');
  const original = await saved(page);
  const [a, b] = original.nodes;
  const edited = createEdge(original, { nodeId: a.id }, { nodeId: b.id }, 'related_work', 'New relation');
  for (const node of edited.nodes) node.markdownContent = `Edited ${node.title}`;
  const dialog = page.getByRole('dialog');
  const write = dialog.getByText('写入本地目录');
  const read = dialog.getByText('从本地目录读取备份');
  const confirm = dialog.getByText('确认替换当前星图');
  await page.getByLabel('本地备份').click();
  await write.click();
  await expect(dialog.locator('.toast')).toContainText('已写入');
  for (const failure of ['note', 'close', 'index', 'rollback']) {
    await page.evaluate(({ key, edited }) => localStorage.setItem(key, JSON.stringify(edited)), { key: personalKey, edited });
    await page.reload();
    await page.getByLabel('本地备份').click();
    await page.evaluate(({ first, second, failure }) => {
      const create = FileSystemFileHandle.prototype.createWritable;
      let stopped = false;
      FileSystemFileHandle.prototype.createWritable = async function (options) {
        if (failure === 'close' && this.name === second) {
          const stream = await create.call(this, options);
          stream.close = async () => { throw new DOMException('QA disk full', 'QuotaExceededError'); };
          return stream;
        }
        if (this.name === (failure === 'index' ? 'connectome.json' : second) ||
            (failure === 'rollback' && stopped && this.name === first)) {
          stopped = true;
          throw new DOMException('QA disk full', 'QuotaExceededError');
        }
        return create.call(this, options);
      };
    }, { first: `${a.id}.md`, second: `${b.id}.md`, failure });
    await write.click();
    await expect(dialog.getByRole('alert')).toContainText('QA disk full');
    expect(await saved(page)).toEqual(edited);
    if (failure === 'rollback') {
      await expect(dialog.getByRole('alert')).toContainText('回滚失败');
      await page.reload();
      await page.getByLabel('本地备份').click();
      await read.click();
      await expect(dialog.getByRole('alert')).toContainText('previous-backup.zip');
      await expect(confirm).toHaveCount(0);
      await write.click();
      await expect(dialog.getByRole('alert')).toContainText('写入目录失败');
      const bytes = await page.evaluate(async () => {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('.paperneuron');
        const file = await (await root.getFileHandle('previous-backup.zip')).getFile();
        return Array.from(new Uint8Array(await file.arrayBuffer()));
      });
      await dialog.getByLabel('选择 ZIP 恢复').setInputFiles({
        name: 'previous-backup.zip', mimeType: 'application/zip', buffer: Buffer.from(bytes),
      });
    } else {
      await expect(dialog.getByRole('alert')).toContainText('已保留上次备份');
      await read.click();
    }
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    expect(await saved(page)).toEqual(original);
  }
});

test('a stale directory picker cannot overwrite a newer backup from another tab', async ({ page, context }) => {
  await page.goto('/');
  await add(page, 'Shared');
  const id = (await saved(page)).nodes[0].id;
  await page.evaluate(() => {
    window.showDirectoryPicker = () => new Promise(resolve => {
      window.addEventListener('choose-folder', () => resolve(navigator.storage.getDirectory()), { once: true });
    });
  });
  await page.getByLabel('本地备份').click();
  const write = page.getByText('写入本地目录');
  await write.click();
  await expect(write).toBeDisabled();

  const other = await context.newPage();
  await other.addInitScript(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await other.goto('/');
  await other.getByLabel('研读 Shared', { exact: true }).click();
  await other.getByText('编辑笔记').click();
  await other.getByLabel('Markdown 笔记').fill('Newer saved text');
  await other.getByText('保存笔记').click();
  await expect(other.getByRole('dialog')).toHaveCount(0);
  await other.getByLabel('本地备份').click();
  await other.getByText('写入本地目录').click();
  await expect(other.locator('.toast')).toContainText('已写入');
  await page.evaluate(() => window.dispatchEvent(new Event('choose-folder')));
  await expect(page.locator('.toast.error')).toContainText('写入目录失败：其他页面');
  const note = await page.evaluate(async id => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('.paperneuron');
    const papers = await root.getDirectoryHandle('papers');
    return (await (await papers.getFileHandle(`${id}.md`)).getFile()).text();
  }, id);
  expect(note).toContain('Newer saved text');
});

test('switching local PDFs updates file-based titles and saved evidence but keeps a manual title', async ({ page }) => {
  async function pdf(name: string) {
    await page.setContent(`<p>Evidence ${name}</p>`);
    return { name: `${name}.pdf`, mimeType: 'application/pdf', buffer: await page.pdf() };
  }
  const first = await pdf('Alpha'), second = await pdf('Beta');
  await page.goto('/');
  const dialog = page.getByRole('dialog');
  const file = dialog.getByLabel('导入本地 PDF');
  const title = dialog.getByLabel('论文标题');
  await page.getByRole('button', { name: '添加论文' }).click();
  await file.setInputFiles(first);
  await expect(title).toHaveValue('Alpha');
  await file.setInputFiles(second);
  await expect(title).toHaveValue('Beta');
  await expect(dialog.locator('.pdf-preview')).toContainText('Beta.pdf');
  await dialog.getByText('添加到星图').click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByLabel('研读 Beta', { exact: true }).click();
  await page.getByText('编写精读章节').click();
  await expect(dialog.getByLabel('本机原文', { exact: true })).toHaveValue(/Evidence Beta/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '添加论文' }).click();
  await file.setInputFiles(first);
  await expect(title).toHaveValue('Alpha');
  await title.fill('Custom title');
  await file.setInputFiles(second);
  await expect(dialog.locator('.pdf-preview')).toContainText('Evidence Beta');
  await expect(title).toHaveValue('Custom title');
});

test('clearing cached PDFs updates open and reloaded workshops across networks but keeps excerpts', async ({ page, context }) => {
  await page.setContent('<p>Local PDF evidence</p>');
  const buffer = await page.pdf();
  const attach = async (tab: Page, title: string) => {
    await tab.getByRole('button', { name: '添加论文', exact: true }).click();
    await tab.getByLabel('导入本地 PDF').setInputFiles({ name: `${title}.pdf`, mimeType: 'application/pdf', buffer });
    await expect(tab.locator('.pdf-preview')).toContainText('Local PDF evidence');
    await tab.getByText('添加到星图').click();
    await expect(tab.getByText('原文按页对照')).toBeVisible();
  };
  await page.goto('/');
  await attach(page, 'First');
  await page.getByText('编写精读章节').click();
  await page.getByLabel('出处 / 页码').fill('PDF p.1');
  await page.getByLabel('原文选段').fill('Local PDF evidence');
  await page.getByLabel('精读正文').fill('Saved notes');
  await page.getByText('保存章节').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const other = await context.newPage();
  await other.goto('/');
  await other.getByLabel('管理网络').click();
  await other.getByLabel('新网络名称').fill('Second network');
  await other.getByText('创建并切换').click();
  await expect(other.locator('.board-empty')).toBeVisible();
  await attach(other, 'Second');
  await other.getByLabel('本地备份').click();
  other.once('dialog', prompt => prompt.accept());
  await other.getByText('清除所有本机 PDF 原文缓存').click();
  for (const tab of [page, other]) {
    await expect(tab.getByText('原文已清除 · 请重新关联 PDF')).toBeVisible();
    await expect(tab.getByText('原文按页对照')).toHaveCount(0);
  }
  await other.reload();
  await other.getByLabel('研读 Second', { exact: true }).click();
  await expect(other.getByText('原文已清除 · 请重新关联 PDF')).toBeVisible();
  await page.getByText('开始精读 →').click();
  await expect(page.locator('.study-page blockquote')).toContainText('Local PDF evidence');
  await expect(page.getByText('Saved notes')).toBeVisible();
});

test('fresh research networks support persistent drag layouts, custom links and detailed notes without transmission', async ({ page }) => {
  const transmitted: string[] = [];
  const engine: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/') || request.method() !== 'GET' || request.url().startsWith('https:')) transmitted.push(request.url());
    if (request.url().includes('Connectome')) engine.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '我的研究网络' })).toBeVisible();
  await expect(page.getByRole('button', { name: '导入第一篇论文' })).toBeVisible();
  await expect(page.locator('.catalog-row')).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), workspaceKey)).toBe(personalKey);
  await add(page, 'Urban canopy', '生态学,待读,区域A,方法对照,复核状态,Ecology');
  await add(page, 'Control study', '生态学,对照,ecology');

  const handle = page.getByRole('button', { name: '移动 Urban canopy', exact: true });
  const box = await handle.boundingBox();
  if (!box) throw new Error('The board move handle must be visible');
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 110, box.y + box.height / 2 + 60, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await saved(page)).nodes[0].boardPosition).toEqual([104, 84]);
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(async () => (await saved(page)).nodes[0].boardPosition).toEqual([114, 134]);

  await page.getByRole('button', { name: '关联 Urban canopy', exact: true }).click();
  await page.getByRole('button', { name: '关联 Control study', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('自定义关系名').fill('共享样地');
  await dialog.getByRole('button', { name: '建立突触', exact: true }).click();
  await expect(page.getByRole('button', { name: '编辑关联：Urban canopy → Control study · 共享样地' })).toBeVisible();
  await page.getByRole('button', { name: '编辑关联：Urban canopy → Control study · 共享样地' }).click();
  await expect(dialog.getByLabel('自定义关系名')).toHaveValue('共享样地');
  await dialog.getByRole('button', { name: '关闭对话框', exact: true }).click();
  await page.getByRole('button', { name: '按标签筛选：Ecology', exact: true }).click();
  await expect(page.locator('.board-card')).toHaveCount(2);
  await expect(page.getByRole('button', { name: '按标签筛选：ecology', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '按标签筛选：ecology', exact: true }).click();
  await expect(page.locator('.active-tag-filter')).toHaveCount(0);
  await expect(page.locator('.board-card')).toHaveCount(2);
  await page.getByRole('button', { name: '按标签筛选：复核状态', exact: true }).click();
  await expect(page.locator('.board-card')).toHaveCount(1);
  await expect(page.locator('.board-card')).toHaveAttribute('aria-label', '论文卡片 Urban canopy');
  await expect(page.locator('.board-edge')).toHaveCount(0);
  await expect(page.locator('.active-tag-filter')).toContainText('自定义标签 · 复核状态');
  await page.getByRole('button', { name: '清除标签筛选：复核状态' }).click();
  await expect(page.locator('.board-card')).toHaveCount(2);
  await expect(page.locator('.board-edge')).toHaveText('共享样地 →');
  await page.getByRole('button', { name: '研读 Urban canopy', exact: true }).click();
  const panel = page.getByRole('article', { name: 'Urban canopy 精读工坊' });
  await panel.getByText('编写精读章节').click();
  await dialog.getByLabel('章节类型').selectOption('逐式推导');
  await dialog.getByLabel('章节标题').fill('边界条件与面积核算');
  await dialog.getByLabel('出处 / 页码').fill('个人补算 · 方法 §2 待对照');
  await dialog.getByLabel('精读正文').fill('原有的个人核算记录。');
  await dialog.getByRole('button', { name: '补齐分步精读框架 · 保留已有正文' }).click();
  const frame = await dialog.getByLabel('精读正文').inputValue();
  await dialog.getByRole('button', { name: '补齐分步精读框架 · 保留已有正文' }).click();
  await expect(dialog.getByLabel('精读正文')).toHaveValue(frame);
  expect(frame).toContain('原有的个人核算记录。');
  expect(frame).toContain('### 逐步变换与依据');
  expect(frame).toContain('### 边界、反例与未解问题');
  await dialog.getByRole('button', { name: '保存章节', exact: true }).click();
  await panel.getByText('开始精读 →').click();
  await expect(panel.getByRole('heading', { name: '边界条件与面积核算', exact: true })).toBeVisible();
  await expect(panel.getByText('原有的个人核算记录。', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '我的研究网络' })).toBeVisible();
  expect((await saved(page)).nodes[0].boardPosition).toEqual([114, 134]);
  expect((await saved(page)).nodes[0].sections?.[0].title).toBe('边界条件与面积核算');
  await expect(page.locator('.board-edge')).toHaveText('共享样地 →');

  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); };
  });

  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('alert')).toContainText('布局未保存');
  expect((await saved(page)).nodes[0].boardPosition).toEqual([114, 134]);
  await expect(page.getByRole('article', { name: '论文卡片 Urban canopy', exact: true })).toHaveCSS('left', '114px');
  expect(transmitted).toEqual([]);
  expect(engine).toEqual([]);
});

test('model configuration must match the structured protocol before excerpt consent is offered', async ({ page }) => {
  let sends = 0;
  await page.route('**/api/model', route => route.fulfill({
    json: { enabled: true, provider: 'local', model: 'test', unexpected: 'invalid protocol field' },
  }));
  await page.route('**/api/draft', route => { sends++; return route.fulfill({ status: 500 }); });
  await page.goto('/');
  await add(page, 'Protocol check');
  await page.getByRole('button', { name: '研读 Protocol check', exact: true }).click();
  await page.getByText('编写精读章节').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('原文选段').fill('A private excerpt that should not be transmitted.');
  await dialog.getByText('可选模型辅助', { exact: false }).click();
  await expect(dialog.getByText('无法读取模型配置：', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  expect(sends).toBe(0);
});

test('adding a paper avoids a moved card occupying its default slot, including after reload and fit', async ({ page }) => {
  await page.goto('/');
  await add(page, 'A');
  const move = page.getByLabel('移动 A', { exact: true });
  const box = await move.boundingBox();
  if (!box) throw new Error('Missing card handle');
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await saved(page)).nodes[0].boardPosition).toEqual([304, 24]);
  await add(page, 'B');
  const buttons = page.locator('.board-open');
  const clickable = () => buttons.evaluateAll(elements => elements.length === 2 && elements.every(element => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  }));
  await expect.poll(clickable).toBe(true);
  await page.reload();
  await page.getByText('适配全部论文').click();
  await expect(page.locator('.board-locator')).toBeVisible();
  await expect.poll(clickable).toBe(true);
  expect((await saved(page)).nodes[0].boardPosition).toEqual([304, 24]);
  await page.getByLabel('研读 A', { exact: true }).click();
  await expect(page.getByRole('article', { name: 'A 精读工坊' })).toBeVisible();
});

test('fit-to-network reveals distant papers and board dragging stays accurate while zoomed', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Near paper');
  await add(page, 'Distant paper');
  await page.evaluate(key => {
    const graph = JSON.parse(localStorage.getItem(key)!) as Graph;
    graph.nodes[0].boardPosition = [24, 24];
    graph.nodes[1].boardPosition = [1500, 1000];
    localStorage.setItem(key, JSON.stringify(graph));
  }, personalKey);
  await page.reload();

  const canvas = page.locator('.board-scroll');
  await expect(page.getByRole('button', { name: '移动 Distant paper', exact: true })).toBeVisible();
  await expect(page.locator('.board-surface')).toHaveCSS('width', '1756px');
  const viewportBox = await canvas.boundingBox();
  if (!viewportBox) throw new Error('The network viewport must be visible');
  await page.mouse.move(viewportBox.x + 470, viewportBox.y + 260);
  await page.mouse.down();
  await page.mouse.move(viewportBox.x + 340, viewportBox.y + 210, { steps: 4 });
  await page.mouse.up();
  expect(await canvas.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([130, 50]);
  await page.getByLabel('放大网络').click();
  await expect(page.getByLabel('重置视界')).toHaveAttribute('title', /画布起点/);
  await page.getByLabel('重置视界').click();
  await expect(page.getByLabel('网络缩放比例')).toHaveText('100%');
  expect(await canvas.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([0, 0]);
  expect((await saved(page)).nodes[0].boardPosition).toEqual([24, 24]);
  await page.getByLabel('搜索论文').fill('Distant paper');
  const distant = page.getByRole('article', { name: '论文卡片 Distant paper', exact: true });
  await expect(page.locator('.board-card')).toHaveCount(1);
  await expect.poll(() => distant.evaluate(card => {
    const viewport = card.closest('.board-scroll')!.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    return rect.left >= viewport.left && rect.right <= viewport.right &&
      rect.top >= viewport.top && rect.bottom <= viewport.bottom;
  })).toBe(true);
  await expect.poll(() => canvas.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await page.getByLabel('放大网络').click();
  await expect(page.getByLabel('重置视界')).toHaveAttribute('title', /首个筛选结果/);
  await page.getByLabel('重置视界').click();
  await expect(page.getByLabel('网络缩放比例')).toHaveText('100%');
  await expect(distant).toBeInViewport({ ratio: 1 });
  await page.getByLabel('搜索论文').fill('');
  await expect.poll(() => canvas.evaluate(element => element.scrollLeft)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: '适配全部论文' }).click();
  const zoomOutput = page.getByLabel('网络缩放比例');
  await expect(zoomOutput).not.toHaveText('100%');
  const bounds = await canvas.evaluate(element => {
    const viewport = element.getBoundingClientRect();
    return [...element.querySelectorAll('.board-card')].map(card => {
      const rect = card.getBoundingClientRect();
      return { x: rect.x - viewport.x, y: rect.y - viewport.y,
        right: rect.right - viewport.x, bottom: rect.bottom - viewport.y };
    });
  });
  const viewport = await canvas.evaluate(element => ({ width: element.clientWidth, height: element.clientHeight }));
  for (const card of bounds) {
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.right).toBeLessThanOrEqual(viewport.width);
    expect(card.bottom).toBeLessThanOrEqual(viewport.height);
  }

  await page.getByRole('button', { name: '缩小网络' }).click();
  const zoom = Number((await zoomOutput.textContent())!.replace('%', '')) / 100;
  const before = (await saved(page)).nodes[0].boardPosition!;
  const handle = page.getByRole('button', { name: '移动 Near paper', exact: true });
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error('The fitted card handle must be visible');
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 50, handleBox.y + handleBox.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await saved(page)).nodes[0].boardPosition).toEqual([before[0] + Math.round(50 / zoom), before[1]]);
});

test('spread search results stay reachable and a 500-card overview fits with readable navigation', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Template');
  await page.evaluate(key => {
    const graph = JSON.parse(localStorage.getItem(key)!) as Graph;
    graph.nodes = Array.from({ length: 500 }, (_, i) => {
      const title = i < 2 ? `Match ${i}` : `Paper ${i}`;
      return { ...graph.nodes[0], id: `paper_${i}`, shortName: title, title };
    });
    graph.nodes[1].boardPosition = [4000, 3000];
    localStorage.setItem(key, JSON.stringify(graph));
  }, personalKey);
  await page.reload();
  const canvas = page.locator('.board-scroll');
  const centeringError = () => canvas.evaluate(view => {
    const area = view.getBoundingClientRect();
    const boxes = [...view.querySelectorAll('.board-card')].map(card => card.getBoundingClientRect());
    const x = (Math.min(...boxes.map(b => b.left)) + Math.max(...boxes.map(b => b.right))) / 2;
    const y = (Math.min(...boxes.map(b => b.top)) + Math.max(...boxes.map(b => b.bottom))) / 2;
    return Math.max(Math.abs(x - area.left - view.clientLeft - view.clientWidth / 2),
      Math.abs(y - area.top - view.clientTop - view.clientHeight / 2));
  });
  const visible = () => canvas.evaluate(view => {
    const area = view.getBoundingClientRect();
    return [...view.querySelectorAll('.board-card')].filter(card => {
      const r = card.getBoundingClientRect();
      return r.top >= area.top && r.bottom <= area.top + view.clientHeight &&
        r.left >= area.left && r.right <= area.left + view.clientWidth;
    }).map(card => card.querySelector('strong')?.textContent);
  });
  const search = page.getByLabel('搜索论文');
  const fit = page.getByText('适配全部论文');
  await search.fill('Match');
  await expect.poll(visible).toEqual(['Match 0']);
  await page.getByLabel('定位下一篇论文').click();
  await expect.poll(visible).toEqual(['Match 1']);
  await fit.click();
  await expect.poll(visible).toEqual(['Match 0', 'Match 1']);
  await search.clear();
  await expect(page.locator('.board-card')).toHaveCount(500);
  await fit.click();
  await expect(page.getByText('全图预览 · 点标题放大')).toBeVisible();
  await expect.poll(async () => (await visible()).length).toBe(500);
  await expect.poll(centeringError).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect.poll(async () => (await visible()).length).toBe(500);
  await expect.poll(centeringError).toBeLessThanOrEqual(1);
  await canvas.hover({ position: { x: 30, y: 40 } });
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect(page.getByLabel('网络缩放比例')).toHaveText('100%');
  await expect.poll(visible).toContain('Match 0');
  await page.setViewportSize({ width: 1440, height: 900 });
  await fit.click();
  await page.getByLabel('定位上一篇论文').click();
  await expect(page.getByLabel('网络缩放比例')).toHaveText('100%');
  await expect.poll(visible).toContain('Paper 499');
  await search.fill('Paper 499');
  await fit.click();
  await expect.poll(visible).toEqual(['Paper 499']);
  await expect(page.getByLabel('网络缩放比例')).toHaveText('150%');
  await expect.poll(centeringError).toBeLessThanOrEqual(1);
});

test('crossing links between different card pairs stay separate and open the right editor', async ({ page }) => {
  const nodes = seedGraph.nodes.map((node, i) => ({ ...node, shortName: String.fromCharCode(65 + i) }));
  let graph: Graph = { version: 1, nodes, edges: [] };
  for (const [from, to] of [[0, 5], [1, 4]]) {
    graph = createEdge(graph, { nodeId: nodes[from].id }, { nodeId: nodes[to].id }, 'related_work',
      `${nodes[from].shortName} to ${nodes[to].shortName}`, '共享证据与方法对照');
  }
  await page.goto('/');
  await expect(page.locator('.board-empty')).toBeVisible();
  await page.evaluate(({ key, graph }) => localStorage.setItem(key, JSON.stringify(graph)), { key: personalKey, graph });
  for (const fit of [false, true]) {
    await page.reload();
    if (fit) await page.getByText('适配全部论文').click();
    const buttons = page.locator('.board-edge');
    await expect(buttons).toHaveCount(2);
    await expect.poll(() => buttons.evaluateAll(elements => {
      const [a, b] = elements.map(element => element.getBoundingClientRect());
      return a.bottom <= b.top || b.bottom <= a.top || a.right <= b.left || b.right <= a.left;
    })).toBe(true);
    for (const [i, edge] of graph.edges.entries()) {
      await buttons.nth(i).click();
      await expect(page.getByRole('textbox', { name: '突触思考弹幕' })).toHaveValue(edge.thoughtBarrage);
      await page.keyboard.press('Escape');
    }
  }
});

test('both directions and additional formula links between the same cards are independently clickable', async ({ page }) => {
  const [a, b] = seedGraph.nodes;
  let graph: Graph = { version: 1, nodes: [a, b], edges: [] };
  graph = createEdge(graph, { nodeId: a.id }, { nodeId: b.id }, 'related_work', 'Forward');
  graph = createEdge(graph, { nodeId: b.id }, { nodeId: a.id }, 'related_work', 'Reverse');
  graph = createEdge(graph, { nodeId: a.id, anchorId: a.anchors[0].id }, { nodeId: b.id }, 'related_work', 'Formula');
  await page.goto('/');
  await expect(page.locator('.board-empty')).toBeVisible();
  for (const position of [[304, 24], [24, 234]] as const) {
    graph.nodes[1] = { ...b, boardPosition: [...position] };
    await page.evaluate(({ key, graph }) => localStorage.setItem(key, JSON.stringify(graph)), { key: personalKey, graph });
    await page.reload();
    const buttons = page.locator('.board-edge');
    await expect(buttons).toHaveCount(3);
    expect(await buttons.evaluateAll(elements => elements.every(element => {
      const rect = element.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element;
    }))).toBe(true);
    for (const [i, edge] of graph.edges.entries()) {
      await buttons.nth(i).click();
      await expect(page.getByRole('textbox', { name: '突触思考弹幕' })).toHaveValue(edge.thoughtBarrage);
      await page.keyboard.press('Escape');
    }
  }
});

test('the focused network canvas pans with arrow keys without stealing card movement keys', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Keyboard near');
  await add(page, 'Keyboard distant');
  await page.evaluate(key => {
    const graph = JSON.parse(localStorage.getItem(key)!) as Graph;
    graph.nodes[1].boardPosition = [1500, 1000];
    localStorage.setItem(key, JSON.stringify(graph));
  }, personalKey);
  await page.reload();

  const canvas = page.getByLabel('论文网络画布，聚焦后用方向键平移');
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => canvas.evaluate(element => [element.scrollLeft, element.scrollTop])).toEqual([60, 60]);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => canvas.evaluate(element => [element.scrollLeft, element.scrollTop])).toEqual([240, 240]);

  const handle = page.getByRole('button', { name: '移动 Keyboard near', exact: true });
  await handle.focus();
  const beforeCardMove = await canvas.evaluate(element => [element.scrollLeft, element.scrollTop]);
  const release = await holdWorkspaceLock(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ArrowRight');
  expect((await saved(page)).nodes[0].boardPosition).toBeUndefined();
  await release();
  await expect.poll(async () => (await saved(page)).nodes[0].boardPosition).toEqual([44, 74]);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => canvas.evaluate(element => [element.scrollLeft, element.scrollTop])).toEqual(beforeCardMove);
});

test('Ctrl or Command plus wheel zooms around the pointer while regular wheel remains a scroll gesture', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Wheel near');
  await add(page, 'Wheel distant');
  await page.evaluate(key => {
    const graph = JSON.parse(localStorage.getItem(key)!) as Graph;
    graph.nodes[1].boardPosition = [1500, 1000];
    localStorage.setItem(key, JSON.stringify(graph));
  }, personalKey);
  await page.reload();

  const canvas = page.locator('.board-scroll');
  await canvas.evaluate(element => element.scrollTo(300, 200));
  const pointer = await canvas.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { clientX: Math.round(rect.left + 240), clientY: Math.round(rect.top + 140) };
  });
  const point = () => canvas.evaluate((element, { clientX, clientY }) => {
    const content = element.querySelector<HTMLElement>('.board-content')!;
    const rect = content.getBoundingClientRect();
    const zoom = rect.width / content.offsetWidth;
    return { x: (clientX - rect.left) / zoom, y: (clientY - rect.top) / zoom, zoom };
  }, pointer);
  await page.mouse.move(pointer.clientX, pointer.clientY);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => canvas.evaluate(el => el.scrollTop)).toBe(320);
  const before = await point();
  expect(before.zoom).toBe(1);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect(page.getByLabel('网络缩放比例')).toHaveText('122%');
  const coarse = await point();
  expect(Math.abs(coarse.x - before.x) * coarse.zoom).toBeLessThanOrEqual(1);
  expect(Math.abs(coarse.y - before.y) * coarse.zoom).toBeLessThanOrEqual(1);
  const cancelled = await canvas.evaluate((element, position) => {
    const event = new WheelEvent('wheel', { ...position, bubbles: true, cancelable: true, metaKey: true, deltaY: 100 });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }, pointer);
  expect(cancelled).toBe(true);
  await expect(page.getByLabel('网络缩放比例')).toHaveText('100%');
  await canvas.evaluate((element, position) => {
    for (let i = 0; i < 50; i++) element.dispatchEvent(new WheelEvent('wheel', {
      ...position, bubbles: true, cancelable: true, ctrlKey: true, deltaY: -2,
    }));
  }, pointer);
  await expect(page.getByLabel('网络缩放比例')).toHaveText('122%');
  const fine = await point();
  expect(fine.zoom).toBeCloseTo(coarse.zoom, 5);
  expect(Math.abs(fine.x - before.x) * fine.zoom).toBeLessThanOrEqual(1);
  expect(Math.abs(fine.y - before.y) * fine.zoom).toBeLessThanOrEqual(1);
  await page.getByLabel('重置视界').click();
  const origin = await point();
  await page.mouse.move(pointer.clientX, pointer.clientY);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  await expect(page.getByLabel('网络缩放比例')).toHaveText('82%');
  const smaller = await point();
  expect(Math.abs(smaller.x - origin.x) * smaller.zoom).toBeLessThanOrEqual(1);
  expect(Math.abs(smaller.y - origin.y) * smaller.zoom).toBeLessThanOrEqual(1);
});

test('long paper and workspace names do not push dialog controls off a 320px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  const first = 'X'.repeat(45), second = 'Y'.repeat(45);
  await add(page, first);
  await add(page, second);
  const dialog = page.getByRole('dialog');
  const checkWidth = async () => {
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(root => {
      const bounds = root.getBoundingClientRect();
      return root.scrollWidth <= root.clientWidth + 1 && [...root.querySelectorAll('input,button,textarea,select')].every(el => {
        const box = el.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
      });
    })).toBe(true);
  };
  await page.getByLabel(`关联 ${first}`, { exact: true }).click();
  await page.getByLabel(`关联 ${second}`, { exact: true }).click();
  await checkWidth();
  await page.keyboard.press('Escape');
  await page.getByLabel('管理网络').click();
  await dialog.getByLabel('新网络名称').fill('W'.repeat(64));
  await dialog.getByText('创建并切换').click();
  await expect(page.locator('.board-empty')).toBeVisible();
  await page.getByLabel('管理网络').click();
  await checkWidth();
  await page.keyboard.press('Escape');
  await page.getByLabel('本地备份').click();
  await checkWidth();
  await dialog.getByLabel('选择 ZIP 恢复').setInputFiles({
    name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('bad archive'),
  });
  await expect(dialog.getByRole('alert')).toContainText('无法导入归档');
  await checkWidth();
  await dialog.getByLabel('关闭提示').click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('a long tag can be selected and cleared inside a 320px viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  const tag = 'W'.repeat(32);
  const tags = Array.from({ length: 19 }, (_, i) => `Project-${i + 1}`);
  await add(page, 'Tagged', [...tags, tag].join(','));
  await page.getByRole('button', { name: `按标签筛选：${tag}`, exact: true }).click();
  const clear = page.getByRole('button', { name: `清除标签筛选：${tag}`, exact: true });
  await expect(clear).toBeInViewport({ ratio: 1 });
  const index = page.getByRole('complementary', { name: '论文索引' });
  const board = page.locator('.board-scroll');
  const bounds = await board.boundingBox();
  const rail = await index.boundingBox();
  if (!bounds || !rail) throw new Error('The board and paper index must both be visible');
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(rail.y);
  await page.getByLabel('收起论文索引').click();
  await expect(index).toBeHidden();
  expect(await board.evaluate(el => el.clientHeight)).toBeGreaterThan(bounds.height);
  await page.getByLabel('展开论文索引').click();
  await clear.click();
  await expect(clear).toHaveCount(0);
});

test('the first-use board and paper controls fit a narrow screen and can switch to the example network explicitly', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '导入第一篇论文' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await add(page, 'Narrow');
  await expect(page.getByRole('button', { name: '移动 Narrow', exact: true })).toBeVisible();
  const canvas = page.getByRole('region', { name: '自定义论文网络' });
  await expect.poll(() => canvas.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: '研读 Narrow', exact: true }).click();
  await page.getByText('编写精读章节').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('章节类型').selectOption('自定义专题');
  await dialog.getByLabel('章节标题').fill('田野材料对照');
  await dialog.getByLabel('出处 / 页码').fill('个人材料 · 待核对');
  await dialog.getByRole('button', { name: '补齐分步精读框架 · 保留已有正文' }).click();
  await expect(dialog.getByLabel('精读正文')).toHaveValue(/### 原文材料与出处/);
  await dialog.getByRole('button', { name: '保存章节', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await saved(page)).nodes[0].sections?.[0].kind).toBe('自定义专题');
  await page.keyboard.press('Escape');
  await page.locator('.workspace-toggle').click();
  await expect(page.getByRole('heading', { name: '论文认知星图' })).toBeVisible();
  await expect(page.locator('.catalog-row')).toHaveCount(6);
  await page.locator('.workspace-toggle').click();
  await expect(page.locator('.board-card')).toHaveCount(1);
});

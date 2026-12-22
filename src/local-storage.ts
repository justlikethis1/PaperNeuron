import { graphSchema, type Graph } from './model.ts';
import { seedGraph } from './seed.ts';
import { errorText } from './errors.ts';
import { z } from 'zod';

export const storageKey = 'paperneuron.connectome.v1';
export const personalKey = `${storageKey}.personal`;
export const workspaceKey = 'paperneuron.workspace';
export const personalNetworksKey = 'paperneuron.networks.v1';
export const lastPersonalWorkspaceKey = 'paperneuron.workspace.last-personal';
export const personalNetworkLimit = 100;

const personalNetworkSchema = z.strictObject({
  key: z.string().regex(/^paperneuron\.connectome\.v1\.personal(?:\.[a-zA-Z0-9_-]{1,140})?$/),
  name: z.string().trim().min(1).max(64),
});
const personalNetworksSchema = z.array(personalNetworkSchema).max(personalNetworkLimit)
  .refine(networks => new Set(networks.map(network => network.key)).size === networks.length, '重复的个人网络 ID。');
export type PersonalNetwork = z.infer<typeof personalNetworkSchema>;

export function loadPersonalNetworks(storage: Pick<Storage, 'getItem'>) {
  const saved = storage.getItem(personalNetworksKey);
  if (saved === null) return storage.getItem(personalKey) === null ? [] : [{ key: personalKey, name: '我的网络' }];
  return personalNetworksSchema.parse(JSON.parse(saved));
}

function networkIndex(networks: PersonalNetwork[]) {
  return JSON.stringify(personalNetworksSchema.parse(networks));
}

export function savePersonalNetworks(storage: Pick<Storage, 'setItem'>, networks: PersonalNetwork[]) {
  storage.setItem(personalNetworksKey, networkIndex(networks));
}

export function loadWorkspaceSelection(storage: Pick<Storage, 'getItem'>) {
  const networks = loadPersonalNetworks(storage);
  const remembered = storage.getItem(workspaceKey);
  if (remembered !== null) {
    const valid = remembered === storageKey || networks.some(network => network.key === remembered);
    return { key: valid ? remembered : storageKey, networks, persistSelection: false,
      error: valid ? '' : '上次选择的个人网络不存在；原数据未删除，请检查本地网络索引。' };
  }
  if (storage.getItem(storageKey) !== null) {
    return { key: storageKey, networks, persistSelection: false, error: '' };
  }
  const personal = networks.length ? networks : [{ key: personalKey, name: '我的网络' }];
  return { key: personal[0].key, networks: personal, persistSelection: true, error: '' };
}

export function loadGraph(storage: Pick<Storage, 'getItem'>, initial: Graph, key = storageKey) {
  return parseGraph(storage.getItem(key), initial);
}

function parseGraph(saved: string | null, initial: Graph) {
  return saved === null ? initial : graphSchema.parse(JSON.parse(saved));
}

export function saveGraph(storage: Pick<Storage, 'setItem'>, graph: Graph, key = storageKey) {
  const raw = JSON.stringify(graph);
  storage.setItem(key, raw);
  return raw;
}

export type Workspace = {
  key: string;
  graph: Graph;
  raw: string | null;
  networks: PersonalNetwork[];
  index: string | null;
  error: string;
  problem?: 'graph' | 'selection' | 'index';
  readOnly?: boolean;
};

export const conflictMessage = '其他页面已更改、重命名或移除此网络。请先复制未保存的内容，再刷新页面核对网络；本页不会覆盖新数据。';
const emptyGraph: Graph = { version: 1, nodes: [], edges: [] };

export async function withWorkspaceLock<T>(operation: (storage: Storage) => T) {
  if (!navigator.locks) throw new Error('无法锁定本地数据，请使用新版浏览器通过 localhost、127.0.0.1 或 HTTPS 打开。');
  return navigator.locks.request(workspaceKey, () => operation(window.localStorage));
}

// Keep the exact bytes read, including malformed JSON. Never compare a parsed, normalized copy.
function readWorkspace(storage: Storage, key: string, networks: PersonalNetwork[], index: string | null): Workspace {
  const raw = storage.getItem(key);
  const initial = key === storageKey ? seedGraph : emptyGraph;
  if (raw === null && key !== storageKey && index !== null) {
    return { key, networks, index, raw, graph: initial, problem: 'graph',
      error: '网络已登记，但未找到星图数据。已暂停写入，请核对网络后恢复备份或确认重建。' };
  }
  try {
    return { key, networks, index, raw, graph: parseGraph(raw, initial), error: '' };
  } catch (issue) {
    return { key, networks, index, raw, graph: initial, problem: 'graph',
      error: `无法读取星图，已保留原缓存。请恢复备份或确认重建：${errorText(issue)}` };
  }
}

// The caller holds the origin-wide write lock. Roll back only keys actually written by this operation.
function writeChanges(storage: Storage, changes: Record<string, string | null>) {
  const previous: [string, string | null][] = [];
  function write(key: string, value: string | null) {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  }
  try {
    for (const [key, value] of Object.entries(changes)) {
      const old = storage.getItem(key);
      if (old === value) continue;
      write(key, value);
      previous.push([key, old]);
    }
  } catch (issue) {
    try {
      for (const [key, old] of previous.reverse()) write(key, old);
    } catch (rollback) {
      throw new Error(`${errorText(issue)}；回滚失败，请检查本地数据：${errorText(rollback)}`);
    }
    throw issue;
  }
}

function findNetworks(storage: Storage): PersonalNetwork[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = personalNetworkSchema.shape.key.safeParse(storage.key(i));
    if (key.success) keys.push(key.data);
  }
  return keys.sort().map((key, i) => ({ key, name: `找回的网络 ${i + 1}` }));
}

export function openWorkspace(storage: Storage, readOnly = false): Workspace {
  const index = storage.getItem(personalNetworksKey);
  const unknown = { key: '', raw: null, graph: emptyGraph, index, readOnly };
  if (index === null) {
    // Only the original single personal graph predates the network index.
    const networks = findNetworks(storage);
    if (networks.some(network => network.key !== personalKey)) {
      return { ...unknown, networks, problem: 'index',
        error: '缺少本地网络索引，已禁止覆盖。请在「本地备份」找回已有网络或恢复备份。' };
    }
  }
  let selection;
  try {
    selection = loadWorkspaceSelection(storage);
  } catch (issue) {
    return { ...unknown, networks: findNetworks(storage), problem: 'index',
      error: `无法读取本地网络索引，已禁止覆盖。请在「本地备份」找回已有网络或恢复备份：${errorText(issue)}` };
  }
  const { key, networks, error, persistSelection } = selection;
  if (error) return { ...unknown, networks, problem: 'selection', error };
  const state = readWorkspace(storage, key, networks, index);
  if (readOnly) return { ...state, readOnly };
  if (state.problem) return state;
  const changes: Record<string, string> = {};
  if (persistSelection) {
    if (index === null) changes[personalNetworksKey] = state.index = networkIndex(networks);
    changes[workspaceKey] = key;
  }
  if (state.raw === null) changes[key] = state.raw = JSON.stringify(state.graph);
  writeChanges(storage, changes);
  return state;
}

function checkIndex(storage: Storage, state: Workspace) {
  if (state.readOnly) throw new Error(state.error || '当前网络为只读。');
  if (storage.getItem(personalNetworksKey) !== state.index) throw new Error('网络列表已在其他页面更改，请刷新后重试。');
}

export function checkWorkspace(storage: Storage, state: Workspace) {
  if (storage.getItem(state.key) !== state.raw) throw new Error(conflictMessage);
  if (state.key === storageKey) return;
  if (state.index !== null && storage.getItem(personalNetworksKey) === null) throw new Error(conflictMessage);
  const expected = state.networks.find(network => network.key === state.key);
  const current = loadPersonalNetworks(storage).find(network => network.key === state.key);
  if (!expected || current?.name !== expected.name) throw new Error(conflictMessage);
}

export function commitWorkspace(storage: Storage, state: Workspace, graph: Graph, restore = false): Workspace {
  if (state.readOnly || !state.key || (state.problem && !(restore && state.problem === 'graph'))) {
    throw new Error(state.error || '无法确认要写入的网络。');
  }
  checkWorkspace(storage, state);
  const raw = saveGraph(storage, graph, state.key);
  return { ...state, graph, raw, error: '', problem: undefined };
}

export function selectWorkspace(storage: Storage, state: Workspace, key: string): Workspace {
  checkIndex(storage, state);
  if (key !== storageKey && !state.networks.some(network => network.key === key)) throw new Error('该个人网络不存在或已被移除。');
  const next = readWorkspace(storage, key, state.networks, state.index);
  const changes: Record<string, string> = { [workspaceKey]: key };
  if (key !== storageKey) changes[lastPersonalWorkspaceKey] = key;
  if (!next.problem && next.raw === null) changes[key] = next.raw = JSON.stringify(next.graph);
  writeChanges(storage, changes);
  return next;
}

function preserveDamagedIndex(storage: Storage, state: Workspace): Record<string, string> {
  if (state.problem !== 'index') throw new Error('未检测到损坏的网络索引。');
  if (networkIndex(findNetworks(storage)) !== networkIndex(state.networks)) throw new Error(conflictMessage);
  return state.index === null ? {} : { [`${personalNetworksKey}.damaged.${crypto.randomUUID()}`]: state.index };
}

export function recoverNetworkIndex(storage: Storage, state: Workspace): Workspace {
  checkIndex(storage, state);
  const changes = preserveDamagedIndex(storage, state);
  const { networks } = state;
  if (!networks.length) throw new Error('未找到已有个人网络，请将备份恢复到新网络。');
  const selected = storage.getItem(workspaceKey);
  const key = networks.find(network => network.key === selected)?.key ?? networks[0].key;
  const index = networkIndex(networks);
  const next = readWorkspace(storage, key, networks, index);
  writeChanges(storage, { ...changes, [personalNetworksKey]: index, [lastPersonalWorkspaceKey]: key, [workspaceKey]: key });
  return next;
}

export function createWorkspace(storage: Storage, state: Workspace, name: string, archive?: Graph): Workspace {
  checkIndex(storage, state);
  const networks = [...state.networks];
  if (state.problem === 'index' && !archive) throw new Error('网络索引不可读，无法创建网络。');
  const changes = state.problem === 'index' ? preserveDamagedIndex(storage, state) : {};
  if (networks.length >= personalNetworkLimit) throw new Error(`最多可以创建 ${personalNetworkLimit} 个个人网络。`);
  const taken = (value: string) => networks.some(item => item.name.toLocaleLowerCase() === value.toLocaleLowerCase());
  if (archive) {
    const base = name;
    for (let i = 2; taken(name); i++) name = `${base} ${i}`;
  } else if (taken(name)) throw new Error('已有同名个人网络，请使用不同名称。');
  const key = !archive && !networks.length && storage.getItem(personalKey) === null
    ? personalKey : `${personalKey}.${crypto.randomUUID()}`;
  if (storage.getItem(key) !== null) throw new Error('网络标识已存在，请重试。');
  networks.push({ key, name });
  const index = networkIndex(networks);
  const graph = archive ?? emptyGraph;
  const raw = JSON.stringify(graph);
  writeChanges(storage, { ...changes, [key]: raw, [personalNetworksKey]: index,
    [lastPersonalWorkspaceKey]: key, [workspaceKey]: key });
  return { key, graph, raw, networks, index, error: '' };
}

export function renameWorkspace(storage: Storage, state: Workspace, networks: PersonalNetwork[]): Workspace {
  checkIndex(storage, state);
  const index = networkIndex(networks);
  storage.setItem(personalNetworksKey, index);
  return { ...state, networks, index };
}

export function deleteWorkspace(storage: Storage, state: Workspace, key: string, expected: string | null): Workspace {
  checkIndex(storage, state);
  const networks = state.networks.filter(item => item.key !== key);
  if (!networks.length || networks.length === state.networks.length) throw new Error('请至少保留一个有效的个人网络。');
  if (storage.getItem(key) !== expected) throw new Error(conflictMessage);
  const index = networkIndex(networks);
  const changes: Record<string, string | null> = { [personalNetworksKey]: index };
  if (storage.getItem(workspaceKey) === key) changes[workspaceKey] = storageKey;
  if (storage.getItem(lastPersonalWorkspaceKey) === key) changes[lastPersonalWorkspaceKey] = networks[0].key;
  const next = state.key === key ? readWorkspace(storage, storageKey, networks, index) : { ...state, networks, index };
  writeChanges(storage, { ...changes, [key]: null });
  return next;
}

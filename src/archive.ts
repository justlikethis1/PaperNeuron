import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { z } from 'zod';
import { errorText } from './errors.ts';
import { edgeSchema, graphSchema, type Graph } from './model.ts';
import { parseNote, serializeNote } from './notes.ts';

export const archiveLimit = 16 * 1024 * 1024;
const indexSchema = z.object({
  version: z.literal(1),
  paperIds: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,140}$/)).max(500),
  edges: z.array(edgeSchema).max(6000),
});

export function archiveFiles(graph: Graph) {
  const { version, nodes, edges } = graphSchema.parse(graph);
  const files = Object.fromEntries(nodes.map((node) => [`papers/${node.id}.md`, serializeNote(node)]));
  files['connectome.json'] = `${JSON.stringify({ version, paperIds: nodes.map((node) => node.id), edges }, null, 2)}\n`;
  return files;
}

export function readArchiveFiles(files: Record<string, string>) {
  if (!Object.hasOwn(files, 'connectome.json')) throw new Error('缺少 connectome.json。');
  const { version, paperIds, edges } = indexSchema.parse(JSON.parse(files['connectome.json']));
  const nodes = paperIds.map((id) => {
    const path = `papers/${id}.md`;
    if (!Object.hasOwn(files, path)) throw new Error(`缺少笔记 ${path}。`);
    const node = parseNote(files[path]);
    if (node.id !== id) throw new Error(`笔记 ID 与索引不一致：${id}。`);
    return node;
  });
  return graphSchema.parse({ version, nodes, edges });
}

export function packGraph(graph: Graph) {
  return zipFiles(archiveFiles(graph));
}

function zipFiles(contents: Record<string, string>) {
  const files = Object.fromEntries(Object.entries(contents).map(([path, text]) => [path, strToU8(text)]));
  if (Object.values(files).reduce((size, data) => size + data.length, 0) > archiveLimit) {
    throw new Error('星图超过 16 MiB 的归档上限。');
  }
  return zipSync(files, { level: 6 });
}

export function unpackGraph(archive: Uint8Array) {
  if (archive.length > archiveLimit) throw new Error('归档超过 16 MiB。');
  let total = 0;
  const names = new Set<string>();
  const files = unzipSync(archive, {
    filter: ({ name, originalSize }) => {
      if (name !== 'connectome.json' && !/^papers\/[a-zA-Z0-9_-]{1,140}\.md$/.test(name)) return false;
      if (names.has(name)) throw new Error(`归档存在重复文件：${name}。`);
      names.add(name);
      total += originalSize;
      if (total > archiveLimit || names.size > 501) throw new Error('解包超过 16 MiB 或 501 个文件。');
      return true;
    },
  });
  return readArchiveFiles(Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, strFromU8(bytes)])));
}

const recoveryFile = 'previous-backup.zip';
const interrupted = `目录写入未完成，已停止读写。请保留此目录，可尝试选择 .paperneuron\\${recoveryFile} 恢复上次备份，后续导出请另选空目录。`;

async function findFile(directory: FileSystemDirectoryHandle, name: string) {
  try { return await directory.getFileHandle(name); }
  catch (issue) {
    if (issue instanceof DOMException && issue.name === 'NotFoundError') return undefined;
    throw issue;
  }
}

async function folderFiles(root: FileSystemDirectoryHandle) {
  if (await findFile(root, recoveryFile)) throw new Error(interrupted);
  const manifest = await findFile(root, 'connectome.json');
  if (!manifest) return undefined;
  let total = 0;
  async function read(handle: FileSystemFileHandle) {
    const file = await handle.getFile();
    total += file.size;
    if (total > archiveLimit) throw new Error('目录备份超过 16 MiB。');
    return file.text();
  }
  const index = await read(manifest);
  const { paperIds } = indexSchema.parse(JSON.parse(index));
  const directory = await root.getDirectoryHandle('papers');
  const files: Record<string, string> = { 'connectome.json': index };
  for (const id of paperIds) files[`papers/${id}.md`] = await read(await directory.getFileHandle(`${id}.md`));
  return files;
}

async function writeFile(handle: FileSystemFileHandle, data: string | Blob) {
  const writer = await handle.createWritable();
  try {
    await writer.write(data);
    await writer.close();
  } catch (issue) {
    try { await writer.abort(); }
    catch (cleanup) { throw new Error(`${errorText(issue)}；中止写入失败：${errorText(cleanup)}`); }
    throw issue;
  }
}

export async function exportFolder(graph: Graph, root: FileSystemDirectoryHandle, confirmRemoval: (names: string[]) => boolean) {
  const files = archiveFiles(graph);
  if (new Blob(Object.values(files)).size > archiveLimit) throw new Error('目录备份超过 16 MiB。');
  const previous = await folderFiles(root);
  const names = new Set(graph.nodes.map(node => `${node.id.toLowerCase()}.md`));
  if (names.size !== graph.nodes.length) throw new Error('笔记文件名仅大小写不同，请改用 ZIP 备份。');
  const papers = await root.getDirectoryHandle('papers', { create: true });
  const obsolete: string[] = [];
  for await (const [name, entry] of papers) {
    if (entry.kind !== 'file' || !previous || !Object.hasOwn(previous, `papers/${name}`)) {
      throw new Error(`papers 中有不属于上次备份的文件或目录「${name}」，未改动。请另选空目录或下载 ZIP。`);
    }
    if (Object.hasOwn(files, `papers/${name}`)) continue;
    if (names.has(name.toLowerCase())) throw new Error(`与原文件「${name}」仅大小写不同，请另选空目录。`);
    obsolete.push(name);
  }
  if (obsolete.length && !confirmRemoval(obsolete)) return false;

  // A closed stream replaces one file, not the whole folder. Keep a recoverable journal until all changes commit.
  let journal: Blob | undefined;
  if (previous) {
    readArchiveFiles(previous);
    journal = new Blob([new Uint8Array(zipFiles(previous))]);
    if (journal.size > archiveLimit) throw new Error('上次备份无法安全暂存，请另选空目录。');
  }
  const changed: { directory: FileSystemDirectoryHandle; name: string; before?: string }[] = [];
  async function replace(directory: FileSystemDirectoryHandle, name: string, path: string) {
    const before = previous?.[path];
    if (files[path] === before) return;
    const handle = await directory.getFileHandle(name, { create: true });
    changed.push({ directory, name, before });
    await writeFile(handle, files[path]);
  }
  const marker = journal && await root.getFileHandle(recoveryFile, { create: true });
  try {
    if (marker && journal) await writeFile(marker, journal);
    for (const node of graph.nodes) await replace(papers, `${node.id}.md`, `papers/${node.id}.md`);
    for (const name of obsolete) {
      await papers.removeEntry(name);
      changed.push({ directory: papers, name, before: previous?.[`papers/${name}`] });
    }
    await replace(root, 'connectome.json', 'connectome.json');
  } catch (issue) {
    try {
      for (const { directory, name, before } of changed.reverse()) {
        if (before === undefined) await directory.removeEntry(name);
        else {
          const handle = await directory.getFileHandle(name, { create: true });
          if (await (await handle.getFile()).text() !== before) await writeFile(handle, before);
        }
      }
      if (marker) await root.removeEntry(recoveryFile);
    } catch (rollback) {
      throw new Error(`${errorText(issue)}；回滚失败：${errorText(rollback)}。${marker ? interrupted : '请另选空目录。'}`);
    }
    throw new Error(`${errorText(issue)}。${previous ? '已保留上次备份。' : '未生成备份。'}`);
  }
  if (marker) {
    try { await root.removeEntry(recoveryFile); }
    catch (issue) { throw new Error(`无法完成目录提交：${errorText(issue)}。${interrupted}`); }
  }
  return true;
}

export async function readFolder(root: FileSystemDirectoryHandle) {
  const files = await folderFiles(root);
  if (!files) throw new Error('缺少 connectome.json。');
  return readArchiveFiles(files);
}

export { loadGraph, saveGraph, storageKey } from './local-storage.ts';

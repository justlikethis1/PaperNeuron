import { normalizeArxivId } from './arxiv-id';

export interface ArxivPaper {
  title: string;
  year: number;
  authors: string[];
  arxivId: string;
}

export function parseAtom(atom: string, requestedId: string): ArxivPaper {
  const xml = new DOMParser().parseFromString(atom, 'application/xml');
  const canonical = (id: string) => id.toLowerCase().replace(/v\d+$/, '');
  const entries = Array.from(xml.getElementsByTagNameNS('*', 'entry'));
  const match = entries.find((entry) => {
    const articleUrl = entry.getElementsByTagNameNS('*', 'id')[0]?.textContent?.trim().replace(/^http:/, 'https:');
    const articleId = articleUrl && normalizeArxivId(articleUrl);
    return articleId && (/v\d+$/.test(requestedId) ? articleId === requestedId : canonical(articleId) === canonical(requestedId));
  });
  const text = (tag: string) => match?.getElementsByTagNameNS('*', tag)[0]?.textContent?.trim();
  const title = text('title')?.replace(/\s+/g, ' ');
  const year = Number(text('published')?.slice(0, 4));
  if (!match || !title || !Number.isInteger(year) || year < 1000) throw new Error('arXiv 未返回该论文的有效元数据。');
  const authors = Array.from(match.getElementsByTagNameNS('*', 'name'), (entry) => entry.textContent?.trim() ?? '').filter(Boolean);
  return { title, authors, year, arxivId: requestedId };
}

export async function fetchArxiv(arxivId: string, signal?: AbortSignal) {
  const id = normalizeArxivId(arxivId);
  if (!id) throw new Error('请输入有效的 arXiv 论文号，例如 2401.08740。');
  const response = await fetch(`/api/arxiv?id=${encodeURIComponent(id)}`, { signal });
  if (!response.ok) throw new Error(`无法连接 arXiv（HTTP ${response.status}）。可手动填写论文信息后保存。`);
  return parseAtom(await response.text(), id);
}

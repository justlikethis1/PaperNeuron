import { normalizeArxivId } from './arxiv-id.ts';

export function doiId(input: string) {
  const id = input.trim().replace(/^(?:doi:\s*|https:\/\/(?:dx\.)?doi\.org\/)/i, '');
  return /^10\.\d{4,9}\/[-._;()/:a-z0-9+]{1,250}$/i.test(id) ? id.toLowerCase() : undefined;
}

export function paperReference(input: string) {
  const value = input.trim();
  if (!value) return {};
  const arxivId = normalizeArxivId(value);
  if (arxivId) return { arxivId };
  const doi = doiId(value);
  if (doi) return { doi };
  if (URL.canParse(value)) {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
      url.href.length <= 1000 && !/^(?:www\.)?(?:arxiv\.org|doi\.org)$/i.test(url.hostname)) {
      return { paperUrl: url.href };
    }
  }
  throw new Error('请输入 arXiv 号、DOI 或不含账号、查询参数和片段的 HTTPS 论文链接。');
}

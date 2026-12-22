export function normalizeArxivId(input: string): string | undefined {
  const value = input.trim().replace(/^arxiv:\s*/i, '');
  const path = /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf|html)\/([^?#\s]+)(?:[?#].*)?$/i.exec(value);
  const id = (path?.[1] ?? value).replace(/\.pdf$/i, '');
  if (!/^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v[1-9]\d*)?$/i.test(id)) return undefined;
  return id;
}

export function arxivUrl(id: string) {
  return `https://arxiv.org/abs/${id}`;
}

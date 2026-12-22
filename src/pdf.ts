import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export async function extractPdf(file: Blob, progress: (message: string) => void, signal: AbortSignal) {
  if (file.size > 32 * 1024 * 1024) throw new Error('PDF 不能超过 32 MiB。');
  if (await file.slice(0, 5).text() !== '%PDF-') throw new Error('文件不是有效的 PDF。');
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const task = getDocument({ data, useWorkerFetch: false, useWasm: false, disableFontFace: true,
    useSystemFonts: false, enableXfa: false, verbosity: 0 });
  const cancel = () => { void task.destroy(); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 500) throw new Error('PDF 超过 500 页，请分卷导入。');
    const pages: string[] = [];
    let count = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      signal.throwIfAborted();
      progress(`本机解析 · ${n} / ${pdf.numPages} 页`);
      const page = await pdf.getPage(n);
      const text = await page.getTextContent();
      const content = text.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
      count += content.length;
      if (count > 3_000_000) throw new Error('PDF 文本超过 300 万字符，请分卷导入。');
      pages.push(content);
      page.cleanup();
    }
    if (!count) throw new Error('未提取到文字。扫描件请先在本地 OCR，或手动粘贴选段。');
    return pages;
  } finally {
    signal.removeEventListener('abort', cancel);
    await task.destroy();
  }
}

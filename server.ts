import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { createApi } from './backend.ts';

const api = createApi();
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};
const port = Number(process.env.PORT ?? 4196);
const dist = join(import.meta.dirname, 'dist');
await readFile(join(dist, 'index.html'));
const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:");
  void api(req, res, () => {
    const path = (req.url ?? '').split('?')[0];
    const asset = /^\/assets\/([\w.-]+)$/.exec(path);
    const file = path === '/' || path === '/index.html' ? 'index.html' : asset && join('assets', asset[1]);
    if (!file || !mime[extname(file)] || !['GET', 'HEAD'].includes(req.method ?? '')) {
      res.writeHead(404).end();
      return;
    }
    void readFile(join(dist, file)).then(bytes => {
      res.writeHead(200, { 'Content-Type': mime[extname(file)], 'Cache-Control': 'no-cache' }).end(bytes);
    }, () => res.writeHead(404).end());
  });
}).listen(port, '127.0.0.1', () => console.log(`PaperNeuron: http://127.0.0.1:${port}`));

// The portable launcher owns the input pipe, including when Windows closes it unexpectedly.
if (process.argv.includes('--parent-pipe')) {
  process.stdin.once('end', () => {
    server.close();
    server.closeAllConnections();
  });
  process.stdin.resume();
}

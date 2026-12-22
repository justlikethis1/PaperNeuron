import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rmdir, rm, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { build } from 'vite';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build this package with the official Windows x64 Node.js runtime.');
}

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = 'https://raw.githubusercontent.com/';
async function downloadText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return response.text();
}

const runtime = await readFile(process.execPath);
const checksums = await downloadText(`https://nodejs.org/dist/${process.version}/SHASUMS256.txt`);
if (!checksums.split(/\r?\n/).includes(`${sha256(runtime)}  win-x64/node.exe`)) {
  throw new Error(`node.exe does not match the official ${process.version} Windows x64 release.`);
}

const files = {
  'app/node.exe': runtime,
  'app/licenses/Node.txt': strToU8(await downloadText(`${raw}nodejs/node/${process.version}/LICENSE`)),
  'README.txt': await readFile(join('scripts', 'QuickStart.txt')),
};
const licenses = new Map();
for (const server of [false, true]) {
  const { output } = await build({
    configFile: server ? false : undefined, envFile: false, publicDir: false,
    ssr: { noExternal: true },
    build: {
      write: false, license: { fileName: 'licenses.json' },
      ...(server && { ssr: 'server.ts', target: 'node22', rollupOptions: { output: { entryFileNames: 'server.mjs' } } }),
    },
  });
  for (const item of output) {
    if (item.fileName === 'licenses.json') {
      for (const pkg of JSON.parse(item.source)) licenses.set(`${pkg.name}@${pkg.version}`, pkg);
      continue;
    }
    if (server && (item.fileName !== 'server.mjs' || item.type !== 'chunk' || !item.imports.every(isBuiltin))) {
      throw new Error(`Unexpected server dependency: ${item.fileName}`);
    }
    const content = item.type === 'chunk' ? item.code : item.source;
    files[(server ? 'app/' : 'app/dist/') + item.fileName] = typeof content === 'string' ? strToU8(content) : content;
  }
}

// These packages keep the license at the monorepo root, outside the npm tarball.
const mathLicense = await downloadText(`${raw}remarkjs/remark-math/rehype-katex@7.0.1/license`);
const notices = [];
for (const [name, pkg] of licenses) {
  let text = pkg.text;
  if (pkg.name === '@react-three/fiber') text = await downloadText(`${raw}pmndrs/react-three-fiber/v${pkg.version}/LICENSE`);
  if (pkg.name === 'remark-math' || pkg.name === 'rehype-katex') text = mathLicense;
  if (!text) throw new Error(`Missing license for ${name}`);
  notices.push(`${name} (${pkg.identifier})\n${text}`);
}
notices.push('KaTeX fonts\nCopyright (c) 2009-2010 Design Science, Inc.\nCopyright (c) 2014-2018 Khan Academy\n' +
  await downloadText(`${raw}spdx/license-list-data/v3.26.0/text/OFL-1.1.txt`));
files['app/licenses/Dependencies.txt'] = strToU8(notices.join('\n\n'));

const temp = await mkdtemp(join(tmpdir(), 'PaperNeuron-build-'));
const launcher = join(temp, 'PaperNeuron.exe');
try {
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    `/out:${launcher}`, join('scripts', 'Launcher.cs')], { stdio: 'inherit' });
  files['PaperNeuron.exe'] = await readFile(launcher);
} finally {
  await rm(launcher, { force: true });
  await rmdir(temp);
}

const name = `PaperNeuron-${version}-win-x64.zip`;
const archive = zipSync(files, { level: 6 });
await mkdir('release', { recursive: true });
await writeFile(join('release', name), archive);
await writeFile(join('release', `${name}.sha256`), `${sha256(archive)}  ${name}\n`);
console.log(`${name} · ${(archive.length / 1048576).toFixed(1)} MiB · ${Object.keys(files).length} files`);

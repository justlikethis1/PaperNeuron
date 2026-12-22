import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { unzipSync } from 'fflate';

test('the extracted Windows package runs without Node on PATH and keeps local notes across restarts', async t => {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const name = `PaperNeuron-${version}-win-x64.zip`;
  const zip = await readFile(join('release', name));
  const checksum = await readFile(join('release', `${name}.sha256`), 'utf8');
  assert.equal(checksum.trim(), `${createHash('sha256').update(zip).digest('hex')}  ${name}`);
  const dir = await mkdtemp(join(tmpdir(), 'PaperNeuron 便携版-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  for (const [file, bytes] of Object.entries(unzipSync(zip))) {
    assert.match(file, /^(?:PaperNeuron\.exe|README\.txt|app\/(?:node\.exe|server\.mjs|licenses\/\w+\.txt|dist\/(?:index\.html|assets\/[\w.-]+\.(?:js|mjs|css|ttf|woff2?))))$/);
    const path = join(dir, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }

  const origin = 'http://127.0.0.1:4196';
  const systemRoot = process.env.SystemRoot;
  assert.ok(systemRoot, 'This test requires Windows.');
  const launch = () => spawn(join(dir, 'PaperNeuron.exe'), ['--headless'], {
    cwd: tmpdir(), windowsHide: true,
    env: {
      SystemRoot: systemRoot, PATH: join(systemRoot, 'System32'), TEMP: tmpdir(),
      PAPERNEURON_AI: 'openai', PAPERNEURON_MODEL: 'portable-test-model',
      PAPERNEURON_OPENAI_KEY: 'PORTABLE_TEST_KEY_MUST_NEVER_BE_USED',
    },
  });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const unexpected: string[] = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    unexpected.push(url.pathname);
    return route.abort();
  });
  try {
    await page.setContent('<p>Local portable PDF test</p>');
    const pdf = await page.pdf();
    for (const firstRun of [true, false]) {
      const app = launch();
      const closed = once(app, 'close');
      try {
        const [ready] = await Promise.race([once(app.stdout, 'data'), closed]);
        assert.equal(String(ready).trim(), origin, 'Launcher failed; check whether port 4196 is occupied.');
        const status = await fetch(`${origin}/api/model`);
        assert.deepEqual(await status.json(), { enabled: false, misconfigured: false });
        assert.equal(status.headers.get('cache-control'), 'no-store');
        await page.goto(origin);
        if (firstRun) {
          const duplicate = launch();
          duplicate.stdin.end();
          assert.equal((await once(duplicate, 'close'))[0], 1);
          await page.getByText('导入第一篇论文').click();
          const dialog = page.getByRole('dialog');
          await dialog.getByLabel('导入本地 PDF').setInputFiles({ name: 'Portable.pdf', mimeType: 'application/pdf', buffer: pdf });
          await expect(dialog.locator('.pdf-preview')).toContainText('Local portable PDF test');
          await dialog.getByText('添加到星图').click();
          for (const number of [1, 2]) {
            await page.getByText('编写精读章节').click();
            await dialog.getByLabel('出处 / 页码').fill('p.1');
            await dialog.getByLabel('精读正文').fill(`Portable note ${number}`);
            await dialog.getByText('保存章节').click();
            await expect(dialog).toHaveCount(0);
          }
          await page.getByLabel('精读目录').selectOption('1');
        } else {
          await page.getByRole('button', { name: '研读 Portable' }).click();
          await page.getByText('续读 02 →').click();
        }
        await expect(page.getByText('Portable note 2', { exact: true })).toBeVisible();
      } finally {
        app.stdin.end('\n');
        assert.equal((await closed)[0], 0);
      }
    }
    assert.deepEqual(unexpected, []);
  } finally { await browser.close(); }
});

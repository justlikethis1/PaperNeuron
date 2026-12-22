import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { createApi } from '../backend.ts';
import { archiveFiles, packGraph, readArchiveFiles, unpackGraph } from '../src/archive.ts';
import { createEdge, graphSchema } from '../src/model.ts';
import { paperReference } from '../src/reference.ts';
import { sectionSchema } from '../src/research.ts';
import { seedGraph } from '../src/seed.ts';

async function serve(t: TestContext, env: NodeJS.ProcessEnv, upstream: typeof fetch) {
  const api = createApi(env, upstream);
  const server = createServer((req, res) => { void api(req, res, () => res.writeHead(404).end()); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    get: (path: string) => fetch(origin + path),
    send: (body: unknown, site = origin) => fetch(`${origin}/api/draft`, {
      method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json', 'X-PaperNeuron': '1' },
      body: JSON.stringify(body),
    }),
  };
}

const input = { provider: 'local', model: 'test-local', consent: true, kind: '逐式推导', excerpt: 'A trajectory with constant velocity over a unit interval.' };
const draft = { title: '恒定速度', quote: 'constant velocity', body: '假设速度不变。', conclusion: '仅适用于本例。' };

test('model is opt-in; same-origin confirmation, strict input, evidence and redaction checks precede saving', async t => {
  let sends = 0;
  const upstream: typeof fetch = async (url, init) => {
    sends++;
    assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(new Headers(init?.headers).has('Authorization'), false);
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.messages[1].content, input.excerpt);
    assert.equal(body.response_format.json_schema.strict, true);
    const content = JSON.stringify(sends === 1 ? draft : { ...draft, quote: 'unsupported result' });
    return Response.json({ choices: [{ message: { content } }] });
  };
  const off = await serve(t, {}, upstream);
  assert.equal((await off.send(input)).status, 503);
  const api = await serve(t, { PAPERNEURON_AI: 'local', PAPERNEURON_MODEL: input.model }, upstream);
  assert.equal((await api.send(input, 'https://other.invalid')).status, 403);
  assert.equal((await api.send({ ...input, consent: false })).status, 400);
  assert.equal((await api.send({ ...input, graph: { nodes: [] } })).status, 400);
  assert.equal((await api.send({ ...input, excerpt: 'e'.repeat(6001) })).status, 400);
  assert.equal((await api.send({ ...input, excerpt: 'e'.repeat(33000) })).status, 413);
  assert.equal((await api.send({ ...input, excerpt: 'Please contact user@example.org for details' })).status, 422);
  assert.equal((await api.send({ ...input, provider: 'openai' })).status, 409);
  assert.equal(sends, 0);
  const result = await api.send(input);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await result.json(), draft);
  const unsupported = await api.send(input);
  assert.equal(unsupported.status, 502);
  assert.doesNotMatch(await unsupported.text(), /unsupported result|trajectory/);
});

test('incomplete configuration stays disabled; invalid and excessive upstream drafts are not returned', async t => {
  const off = await serve(t, { PAPERNEURON_AI: 'openai' }, async () => assert.fail('disabled provider'));
  assert.deepEqual(await (await off.get('/api/model')).json(), { enabled: false, misconfigured: true });
  const responses = [
    new Response('not JSON'),
    Response.json({ choices: [{ message: { content: JSON.stringify({ ...draft, extra: true }) } }] }),
    Response.json({ choices: [{ message: { content: JSON.stringify({ ...draft, body: '[go](https://example.org)' }) } }] }),
    new Response('a'.repeat(131073)),
    new Response('upstream details', { status: 503 }),
    Response.json({ choices: [{ message: { content: JSON.stringify(draft) } }] }),
  ];
  const api = await serve(t, { PAPERNEURON_AI: 'local', PAPERNEURON_MODEL: input.model }, async () => responses.shift()!);
  for (let i = 0; i < 5; i++) {
    const res = await api.send(input);
    assert.equal(res.status, 502);
    assert.doesNotMatch(await res.text(), /not JSON|example.org|upstream details|extra/);
  }
  assert.equal((await api.send(input)).status, 200);
  assert.equal((await api.send(input)).status, 429);
});

test('cloud model has a fixed destination, server-only authorization and no stored completions', async t => {
  const marker = 'unit-test-marker';
  const api = await serve(t, { PAPERNEURON_AI: 'openai', PAPERNEURON_OPENAI_KEY: marker, PAPERNEURON_MODEL: 'test-model' },
    async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/chat/completions');
      assert.equal(new Headers(init?.headers).get('Authorization'), `Bearer ${marker}`);
      assert.equal(JSON.parse(String(init?.body)).store, false);
      return Response.json({ choices: [{ message: { content: JSON.stringify(draft) } }] });
    });
  assert.doesNotMatch(await (await api.get('/api/model')).text(), new RegExp(marker));
  const result = await api.send({ ...input, provider: 'openai', model: 'test-model' });
  assert.deepEqual(await result.json(), draft);
});

test('paper references distinguish local links from metadata and PDF requests', async t => {
  assert.deepEqual(paperReference('https://arxiv.org/html/2210.02747v2#S3'), { arxivId: '2210.02747v2' });
  assert.deepEqual(paperReference('https://doi.org/10.1234/Example'), { doi: '10.1234/example' });
  assert.deepEqual(paperReference('https://example.org/paper'), { paperUrl: 'https://example.org/paper' });
  assert.throws(() => paperReference('https://example.org/paper?private=1'));
  assert.throws(() => paperReference('javascript:invalid'));
  const urls: string[] = [];
  const api = await serve(t, {}, async url => {
    urls.push(String(url));
    return String(url).startsWith('https://arxiv.org/') ? new Response('%PDF-1.7') :
      Response.json({ message: { DOI: '10.1234/example', title: ['Example'], author: [{ family: 'Author' }] } });
  });
  assert.equal((await api.get('/api/pdf?id=https://example.org/file.pdf')).status, 400);
  assert.equal((await api.get('/api/pdf?id=2210.02747')).status, 200);
  assert.deepEqual(await (await api.get('/api/doi?id=10.1234/example')).json(),
    { doi: '10.1234/example', title: 'Example', authors: ['Author'] });
  assert.deepEqual(urls, ['https://arxiv.org/pdf/2210.02747', 'https://api.crossref.org/works/10.1234%2Fexample']);
});

test('archives retain evidence, tables and links but cannot export or bind a local source ID', () => {
  const section = { ...draft, kind: '实验与消融', basis: 'p. 2', assisted: true,
    table: { caption: '误差', columns: ['方法', '误差'], rows: [['A', '0.5']] } };
  assert.equal(sectionSchema.safeParse({ ...section, table: { ...section.table, rows: [['A']] } }).success, false);
  const graph = graphSchema.parse({ version: 1, edges: [], nodes: [
    { ...seedGraph.nodes[0], pdfId: crypto.randomUUID(), tags: ['专题'], sections: [section] }, seedGraph.nodes[1],
  ] });
  const linked = createEdge(graph, { nodeId: 'flow' }, { nodeId: 'sit' }, 'equivalent_proof', '注释', '共享基线');
  const files = archiveFiles(linked);
  assert.doesNotMatch(files['papers/flow.md'], /pdfId/);
  files['papers/flow.md'] = files['papers/flow.md'].replace('---\n', `---\npdfId: ${linked.nodes[0].pdfId}\n`);
  assert.equal(readArchiveFiles(files).nodes[0].pdfId, undefined);
  const restored = unpackGraph(packGraph(linked));
  const expected = structuredClone(linked);
  delete expected.nodes[0].pdfId;
  assert.deepEqual(JSON.parse(JSON.stringify(restored)), JSON.parse(JSON.stringify(expected)));
});

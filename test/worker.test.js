import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import worker from '../.cloudflare/output/v1/workers/default/bundle/index.js';

const origin = 'https://worker.example';
const owner = '123456789';
const env = { ALLOWED_IDS: owner, SECRET: 'local-test-secret' };

function archiveQuery(urls) {
  const expires = String(Math.floor(Date.now() / 1000) + 3600);
  const signature = createHmac('sha256', env.SECRET)
    .update([expires, owner, ...urls].join('\n'))
    .digest('hex');
  const params = new URLSearchParams({ u: owner, exp: expires, sig: signature });
  for (const url of urls) params.append('p', url);
  return params;
}

test('both player routes embed their styles and browser scripts', async () => {
  for (const [path, marker] of [
    ['/', 'new Plyr('],
    ['/movi', 'movi-player'],
  ]) {
    const response = await worker.fetch(new Request(origin + path), env, {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
    const html = await response.text();
    assert.ok(html.includes(marker));
    assert.doesNotMatch(html, /@inline/);
    assert.match(html, /<style>[\s\S]+?<\/style>/);
  }
});

test('a signed link lists and serves the correct bytes across two ZIP parts', async (t) => {
  const bytes = await readFile(new URL('./fixtures/stored.zip', import.meta.url));
  const contents = Buffer.from('0123456789abcdef');
  const cut = bytes.indexOf(contents) + 8;
  const chunks = new Map([
    ['https://archive.example/season.zip.001', bytes.subarray(0, cut)],
    ['https://archive.example/season.zip.002', bytes.subarray(cut)],
  ]);
  const pending = [];
  const ctx = { waitUntil: (work) => pending.push(work) };
  const params = archiveQuery([...chunks.keys()]);
  const fetchRoute = (path, init) =>
    worker.fetch(new Request(origin + path + '?' + params, init), env, ctx);

  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const chunk = chunks.get(url);
    assert.ok(chunk, 'unexpected source URL');
    const range = new Headers(options.headers).get('Range').match(/^bytes=(\d+)-(\d+)$/);
    assert.ok(range, 'the Worker must request a source byte range');
    const start = Number(range[1]);
    const end = Number(range[2]);
    return new Response(chunk.subarray(start, end + 1), {
      status: 206,
      headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + chunk.length },
    });
  });

  const listing = await fetchRoute('/list');
  assert.deepEqual(await listing.json(), [{ name: 'folder/sample.txt', size: contents.length }]);
  params.set('file', 'folder/sample.txt');
  const response = await fetchRoute('/video', { headers: { Range: 'bytes=5-10' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('Content-Range'), 'bytes 5-10/16');
  assert.equal(await response.text(), '56789a');

  const download = await fetchRoute('/download/sample.txt');
  assert.match(download.headers.get('Content-Disposition'), /filename="sample\.txt"/);
  assert.equal(await download.text(), contents.toString());

  params.set('sig', '0'.repeat(64));
  assert.equal((await fetchRoute('/list')).status, 403);
  await Promise.all(pending);
});

test('the Telegram webhook checks its secret before processing updates', async () => {
  const bad = new Request(origin + '/telegram', { method: 'POST', body: '{}' });
  assert.equal((await worker.fetch(bad, env, {})).status, 403);
  const good = new Request(origin + '/telegram', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': env.SECRET },
    body: '{}',
  });
  assert.equal(await (await worker.fetch(good, env, {})).text(), 'ok');
});

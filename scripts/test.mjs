import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import { webhookSecret } from '../src/webhook.js';

const origin = 'https://stream.example';
const source = 'https://files.example/film.zip?token=private';
const archive = readFileSync('src/web/field-notes.zip');

function start(t, bindings = {}, replies = []) {
  const worker = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      scriptPath: '.cloudflare/output/v1/workers/default/bundle/index.js',
      compatibilityDate: '2026-12-08',
      cf: false,
      bindings,
      durableObjects: {
        DESK: { className: 'BotDesk', useSQLite: true },
        ARCHIVES: { className: 'ArchiveRoom', useSQLite: true },
      },
      async outboundService(req) {
        if (req.url.startsWith('https://api.telegram.org/')) {
          const message = await req.json();
          replies.push(message);
          return Response.json({
            ok: true,
            result: { message_id: 1, chat: { id: message.chat_id } },
          });
        }
        assert.equal(req.url, source);
        const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get('Range'));
        const last = Math.min(Number(end), archive.length - 1);
        return new Response(archive.subarray(Number(start), last + 1), {
          status: 206,
          headers: { 'Content-Range': `bytes ${start}-${last}/${archive.length}` },
        });
      },
    }),
  );
  t.after(() => worker.dispose());
  return (path, options) => worker.dispatchFetch(new URL(path, origin), options);
}

test('public website opens a remote archive without secrets', async (t) => {
  const request = start(t);
  const open = (parts) =>
    request('/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parts }),
    });
  assert.doesNotMatch(await (await request('/')).text(), /href="\/connect"/);
  assert.equal((await (await request('/demo/list')).json()).count, 3);
  assert.equal((await open(['http://localhost/test.zip'])).status, 400);
  assert.equal((await open([source, source])).status, 400);
  const result = await open([source]);
  assert.equal(result.status, 200);
  const { url } = await result.json();
  assert.doesNotMatch(url, /private|files\.example/);
  const query = new URL(url, origin).search;
  const list = await (await request('/list' + query + '&search=mp4')).json();
  assert.equal(list.files.length, 1);
  const media = '/video' + query + '&file=' + encodeURIComponent(list.files[0].name);
  const clip = await request(media, { headers: { Range: 'bytes=4-7' } });
  assert.equal(clip.status, 206);
  assert.equal(await clip.text(), 'ftyp');
  assert.equal((await request(media, { headers: { Range: 'bytes=999999-' } })).status, 416);
  const altered = url.replace(/sig=./, (match) => (match === 'sig=0' ? 'sig=1' : 'sig=0'));
  assert.equal((await request(altered)).status, 403);
  assert.equal((await request(url.replace(/exp=\d+/, 'exp=1'))).status, 410);
});

test('Telegram authenticates updates and accepts public private-chat and group requests', async (t) => {
  const replies = [];
  const env = { TELEGRAM_TOKEN: 'test-only', WEBHOOK_ORIGIN: origin };
  const request = start(t, env, replies);
  const secret = await webhookSecret(env);
  const post = (id, text, type = 'private', token = secret) =>
    request('/telegram', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': token },
      body: JSON.stringify({
        update_id: id,
        message: { message_id: id, text, chat: { id: 23, type }, from: { id: 10 } },
      }),
    });
  assert.equal((await post(1, source, 'private', 'wrong')).status, 403);
  assert.equal((await post(1, source)).status, 200);
  await post(1, source);
  await post(2, source, 'group');
  await post(3, '/open ' + source, 'group');
  const cards = replies.filter((r) => !r.message_id);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].parse_mode, 'MarkdownV2');
  assert.equal(cards[1].reply_parameters.message_id, 3);
  const link = cards[0].reply_markup.inline_keyboard[0][0];
  assert.equal(link.style, 'primary');
  assert.equal((await request(link.url)).status, 200);
});

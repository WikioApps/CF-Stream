import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import { webhookSecret } from '../src/webhook.js';
import { errorPage, home, library } from '../src/web/pages.js';

const origin = 'https://stream.example';
const source = 'https://files.example/film.zip?token=private';
const clip = Buffer.from('0123456789abcdef');

// A one-entry ZIP with a real directory and checksum. Only the range host sees the source URL.
function zip(compress = false) {
  const name = Buffer.from('clip.mp4');
  const data = compress ? deflateRawSync(clip) : clip;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(compress ? 8 : 0, 8);
  local.writeUInt32LE(crc32(clip), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(clip.length, 22);
  local.writeUInt16LE(name.length, 26);

  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50);
  local.copy(directory, 6, 4);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, directory, name, end]);
}

const empty = Buffer.alloc(22);
empty.writeUInt32LE(0x06054b50);
const stored = zip();
const splitAt = stored.indexOf(clip) + 6;
const parts = ['https://files.example/film.zip.001', 'https://files.example/film.zip.002'];
const archives = new Map([
  [source, stored],
  [parts[0], stored.subarray(0, splitAt)],
  [parts[1], stored.subarray(splitAt)],
  ['https://files.example/empty.zip', empty],
  ['https://files.example/compressed.zip', zip(true)],
]);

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
          replies.push({ method: new URL(req.url).pathname.split('/').pop(), ...message });
          return Response.json({
            ok: true,
            result: { message_id: 1, chat: { id: message.chat_id } },
          });
        }
        const archive = archives.get(req.url);
        assert.ok(archive, 'Unexpected source URL');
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

function openArchive(request, ...parts) {
  return request('/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parts }),
  });
}

test('the walkthrough and archive browser reference packaged artwork and icons', () => {
  const markup = home(true) + library(true) + errorPage('Unavailable', '');
  const sprite = readFileSync('public/icons/ui.svg', 'utf8');
  for (const [, id] of markup.matchAll(/<use href="\/icons\/ui\.svg#([^"]+)"/g))
    assert.ok(sprite.includes(`<symbol id="${id}"`), 'Missing icon ' + id);
  const css = readFileSync('public/assets/style.css', 'utf8');
  for (const [, scene] of home(false).matchAll(/data-step="([^"]+)"/g)) {
    for (const variant of ['', '-light']) {
      const path = '/assets/' + scene + variant + '.webp';
      assert.ok(css.includes(path));
      assert.equal(readFileSync('public' + path).toString('ascii', 8, 12), 'WEBP');
    }
  }
});

test('the website rejects invalid links and unusable archives before navigation', async (t) => {
  const request = start(t);
  assert.equal((await openArchive(request, 'http://localhost/test.zip')).status, 400);
  assert.equal((await openArchive(request, source, source)).status, 400);
  for (const [name, reason] of [
    ['empty', /empty/i],
    ['compressed', /store/i],
  ]) {
    const response = await openArchive(request, 'https://files.example/' + name + '.zip');
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, reason);
  }
});

test('a fresh installation opens, searches and streams archives without secrets', async (t) => {
  const request = start(t);
  const home = await request('/');
  assert.equal(home.status, 200);
  assert.doesNotMatch(await home.text(), /href="\/connect"/);
  const result = await openArchive(request, source);
  assert.equal(result.status, 200);
  const { url } = await result.json();
  assert.doesNotMatch(url, /private|files\.example/);
  const query = new URL(url, origin).search;
  const list = await (await request('/list' + query + '&search=mp4')).json();
  assert.deepEqual(list.files, [{ name: 'clip.mp4', size: clip.length }]);
  const unmatched = await request('/list' + query + '&search=absent');
  assert.equal(unmatched.status, 200);
  assert.deepEqual((await unmatched.json()).files, []);

  const params = query + '&file=clip.mp4';
  const media = '/video' + params;
  const seek = await request(media, { headers: { Range: 'bytes=4-7' } });
  assert.equal(seek.status, 206);
  assert.equal(await seek.text(), '4567');
  assert.equal((await request(media, { headers: { Range: 'bytes=999999-' } })).status, 416);
  const download = await request('/download/clip.mp4' + params);
  assert.match(download.headers.get('Content-Disposition'), /attachment/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), clip);
  const playlist = await request('/playlist/clip.m3u' + params);
  assert.equal((await playlist.text()).trim().split('\n').pop(), origin + media);

  const altered = url.replace(/sig=./, (match) => (match === 'sig=0' ? 'sig=1' : 'sig=0'));
  assert.equal((await request(altered)).status, 403);
  assert.equal((await request(url.replace(/exp=\d+/, 'exp=1'))).status, 410);
});

test('a range can cross the boundary between split archive parts', async (t) => {
  const request = start(t);
  const response = await openArchive(request, ...parts.toReversed());
  assert.equal(response.status, 200);
  const { url } = await response.json();
  const query = new URL(url, origin).search;
  const video = await request('/video' + query + '&file=clip.mp4', {
    headers: { Range: 'bytes=4-7' },
  });
  assert.equal(video.status, 206);
  assert.equal(video.headers.get('Content-Range'), 'bytes 4-7/16');
  assert.equal(await video.text(), '4567');
});

test('Telegram accepts direct links and group commands once per authenticated update', async (t) => {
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
  const messages = () => replies.filter((r) => r.method === 'sendMessage');
  const cards = messages();
  assert.equal(cards.length, 2);
  assert.equal(cards[0].parse_mode, 'MarkdownV2');
  assert.equal(cards[1].reply_parameters.message_id, 3);
  const link = cards[0].reply_markup.inline_keyboard
    .flat()
    .find((b) => b.url && b.style === 'primary');
  assert.equal(new URL(link.url).pathname, '/archive');
  assert.equal((await request(link.url)).status, 200);
  assert.doesNotMatch(JSON.stringify(cards), /token=private/);

  await post(4, '/start');
  const menu = messages().at(-1).reply_markup.inline_keyboard.flat();
  assert.ok(menu.some((button) => button.url === origin + '/'));
  assert.ok(menu.some((button) => button.callback_data === 'help'));
  await post(5, '/parts');
  assert.equal(messages().at(-1).reply_markup.force_reply, true);
  await post(6, '/parts ' + parts.join(' '));
  const split = messages().at(-1).reply_markup.inline_keyboard.flat();
  const download = split.find((button) => button.url?.includes('/download/'));
  assert.deepEqual(Buffer.from(await (await request(download.url)).arrayBuffer()), clip);
});

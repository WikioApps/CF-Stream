import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import { webhookSecret } from '../src/webhook.js';
import { zipEndRecord } from '../src/archives/zip.js';
import { openZip } from '../src/web/local.js';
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

// A ZIP64 directory with the ten trailing NULs produced by some archive writers.
function paddedZip64() {
  const data = zip();
  const end = data.subarray(-22);
  const records = Buffer.alloc(76);
  records.writeUInt32LE(0x06064b50);
  records.writeBigUInt64LE(44n, 4);
  records.writeUInt16LE(45, 12);
  records.writeUInt16LE(45, 14);
  records.writeBigUInt64LE(1n, 24);
  records.writeBigUInt64LE(1n, 32);
  records.writeBigUInt64LE(BigInt(end.readUInt32LE(12)), 40);
  records.writeBigUInt64LE(BigInt(end.readUInt32LE(16)), 48);
  records.writeUInt32LE(0x07064b50, 56);
  records.writeBigUInt64LE(BigInt(data.length - 22), 64);
  records.writeUInt32LE(1, 72);
  end.writeUInt32LE(0xffffffff, 16);
  return Buffer.concat([data.subarray(0, -22), records, end, Buffer.alloc(10)]);
}

const empty = Buffer.alloc(22);
empty.writeUInt32LE(0x06054b50);
const stored = zip();
const unsupported = zip(true);
unsupported.writeUInt16LE(12, 8);
unsupported.writeUInt16LE(12, unsupported.indexOf(Buffer.from('PK\x01\x02')) + 10);
const escaped = String.raw`https://files.example/Film%20\(2021\)%20\[EN+HI\]\_x.zip?sig=a+B%2F%3D\&bytes=1234`;
const plain = escaped.replaceAll('\\', '');
const splitAt = stored.indexOf(clip) + 6;
const parts = ['https://files.example/film.zip.001', 'https://files.example/film.zip.002'];
const archives = new Map([
  [source, stored],
  [plain, stored],
  ['https://files.example/unsupported.zip', unsupported],
  ['https://files.example/padded.zip', paddedZip64()],
  ['https://files.example/capped.zip', stored],
  [parts[0], stored.subarray(0, splitAt)],
  [parts[1], stored.subarray(splitAt)],
  ['https://files.example/empty.zip', empty],
  ['https://files.example/compressed.zip', zip(true)],
]);

function start(t, bindings = {}, replies = []) {
  let redirects = 0;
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
        const path = new URL(req.url).pathname;
        if (path === '/redirect') {
          const location = ++redirects === 1 ? '/whole' : source;
          return new Response(null, { status: 302, headers: { Location: location } });
        }
        if (path === '/invalid') return new Response(null, { status: 400 });
        if (path === '/preview') return new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } });
        if (path === '/whole') return new Response(stored);
        if (path === '/denied') return new Response(null, { status: 403 });
        const archive = archives.get(req.url);
        assert.ok(archive, 'Unexpected source URL');
        const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get('Range'));
        const cap = path === '/capped.zip' ? Number(start) + 39 : Infinity;
        const last = Math.min(Number(end), archive.length - 1, cap);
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

test('the opener and archive browser use local icons without decorative images', () => {
  const markup = home(true) + library(true) + errorPage('Unavailable', '');
  const sprite = readFileSync('public/icons/ui.svg', 'utf8');
  for (const [, id] of markup.matchAll(/<use href="\/icons\/ui\.svg#([^"]+)"/g))
    assert.ok(sprite.includes(`<symbol id="${id}"`), 'Missing icon ' + id);
  assert.doesNotMatch(markup, /<img\b|<picture\b|as="image"/);
  assert.doesNotMatch(readFileSync('public/assets/style.css', 'utf8'), /url\([^)]*\.(webp|png|jpe?g)/);
  assert.match(home(false), /data-dialog="guide"/);
});

test('the browser preserves signed links and decodes local subtitle text', () => {
  const { pastedLink, parseSubs } = browserHelpers();
  assert.equal(pastedLink('[download](' + escaped + ')'), plain);
  for (const [name, track] of [
    ['a.srt', '1\r\n00:00:01,200 --> 00:00:04,000\r\n<i>Hello</i>\r\nworld'],
    ['a.vtt', 'WEBVTT\n\n00:01.200 --> 00:04.000 align:start\nHello\nworld'],
    ['a.ass', '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.20,0:00:04.00,{\\i1}Hello\\Nworld'],
    ['a.ssa', '[Events]\nDialogue: Marked=0,0:00:01.20,0:00:04.00,Default,,0,0,0,,Hello\\Nworld'],
  ]) {
    const cues = parseSubs(track, name);
    assert.equal(cues.length, 1, name);
    assert.deepEqual({ ...cues[0] }, { s: 1.2, e: 4, t: 'Hello\nworld' });
  }
  assert.equal(parseSubs('00:04.000 --> 00:01.000\nBackwards', 'invalid.vtt').length, 0);
});

function browserHelpers() {
  const context = { document: { addEventListener() {} }, TextDecoder };
  runInNewContext(readFileSync('public/assets/browser.js', 'utf8'), context);
  return context;
}

test('track controls distinguish alternate audio and decode length-prefixed MP4 captions', () => {
  const { trackLabels, timedText } = browserHelpers();
  const tracks = ['SoundHandler', 'AudioHandler', 'Commentary'].map((label) => ({ language: 'eng', label }));
  assert.deepEqual([...trackLabels(tracks)], ['English · 1', 'English · 2', 'English · Commentary']);
  let decoder;
  const cues = [];
  const player = {
    getSubtitleTracks: () => [{ codec: 'mov_text' }],
    videoRenderer: { setSubtitleCues: (batch) => cues.push(...batch) },
  };
  timedText({ player, setSubtitleRenderer: (value) => (decoder = value) });
  for (const data of [
    Buffer.from([0, 9, 65]), // Incomplete packet
    Buffer.from([0, 2, 72, 105, 0, 0]), // Text followed by style bytes
    Buffer.from([0, 4, 0xfe, 0xff, 0x65, 0xe5]),
  ]) decoder.pushPacket({ data, timestamp: 2, duration: 3 });
  assert.deepEqual(cues.map((cue) => ({ ...cue })), [
    { start: 2, end: 5, text: 'Hi' },
    { start: 2, end: 5, text: '日' },
  ]);
});

test('ZIP padding has a limit, preserves comments and rejects unrelated trailing data', () => {
  const end = Buffer.from(empty);
  end.writeUInt16LE(3, 20);
  assert.equal(zipEndRecord(Buffer.concat([end, Buffer.from('ab')])), -1);
  assert.equal(zipEndRecord(Buffer.concat([end, Buffer.from('abc'), Buffer.alloc(4096)])), 0);
  assert.equal(zipEndRecord(Buffer.concat([empty, Buffer.alloc(4097)])), -1);
  assert.equal(zipEndRecord(Buffer.concat([empty, Buffer.from([0, 1, 0])])), -1);
});

test('padded ZIP64 and capped host responses deliver the original file bytes', async (t) => {
  const request = start(t);
  for (const name of ['padded', 'capped']) {
    const result = await openArchive(request, 'https://files.example/' + name + '.zip');
    assert.equal(result.status, 200);
    const query = new URL((await result.json()).url, origin).search;
    const video = await request('/video' + query + '&file=clip.mp4');
    assert.deepEqual(Buffer.from(await video.arrayBuffer()), clip);
  }
});

test('preview pages, host restrictions and missing range support have separate explanations', async (t) => {
  const request = start(t);
  for (const [name, status, reason] of [
    ['preview', 422, /web page/],
    ['whole', 422, /byte ranges/],
    ['denied', 403, /denied access/],
    ['invalid', 422, /fresh, complete/],
  ]) {
    const response = await openArchive(request, 'https://files.example/' + name);
    assert.equal(response.status, status);
    assert.match((await response.json()).error, reason);
  }
  const split = await openArchive(request, parts[0], 'https://files.example/denied');
  assert.match((await split.json()).error, /Link 2/);
});

test('presigned links keep their host deadline, including when reopened', async (t) => {
  const request = start(t);
  const now = Math.floor(Date.now() / 1000);
  const stamp = new Date(now * 1000).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const signed = source + '&X-Amz-Date=' + stamp + '&X-Amz-Expires=900&X-Amz-Signature=test';
  archives.set(signed, stored);
  t.after(() => archives.delete(signed));
  const valid = await openArchive(request, signed.replaceAll('&', '\\&'));
  assert.equal(valid.status, 200);
  const { url } = await valid.json();
  assert.equal(new URL(url, origin).searchParams.get('exp'), String(now + 900));
  assert.equal((await (await openArchive(request, origin + url)).json()).url, url);
  const expired = await openArchive(request, signed.replace(stamp, '20200101T000000Z'));
  assert.equal(expired.status, 410);
  assert.match((await expired.json()).error, /expired/);
});

test('the website rejects invalid links and unusable archives before navigation', async (t) => {
  const request = start(t);
  assert.equal((await openArchive(request, 'http://localhost/test.zip')).status, 400);
  assert.equal((await openArchive(request, source, source)).status, 400);
  for (const [name, reason] of [
    ['empty', /empty/i],
    ['unsupported', /store/i],
  ]) {
    const response = await openArchive(request, 'https://files.example/' + name + '.zip');
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, reason);
  }
});

test('ZIP Deflate publishes only the selected compressed span and its checksum', async (t) => {
  const request = start(t);
  const result = await openArchive(request, 'https://files.example/compressed.zip');
  assert.equal(result.status, 200);
  const query = new URL((await result.json()).url, origin).search;
  const page = await (await request('/list' + query)).json();
  assert.equal(page.deflated, 1);
  assert.deepEqual(page.files, [{ name: 'clip.mp4', size: clip.length, deflated: true }]);
  const params = query + '&file=clip.mp4';
  const response = await request('/packed' + params);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-File-Size'), String(clip.length));
  assert.equal(response.headers.get('X-CRC32'), String(crc32(clip)));
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(inflateRawSync(bytes), clip);
  assert.deepEqual(bytes, deflateRawSync(clip));
  assert.equal((await request('/video' + params)).status, 422);
  assert.equal((await request('/packed' + params.replace(/exp=\d+/, 'exp=1'))).status, 410);
});

test('public Pixeldrain identifiers are separated from signed URLs', async (t) => {
  const request = start(t);
  for (const url of ['https://cdn.pixeldrain.eu.cc/1234abcd?download', 'https://pixeldrain.com/u/1234abcd']) {
    const result = await openArchive(request, url);
    const query = new URL((await result.json()).url, origin).search;
    assert.deepEqual(await (await request('/list' + query)).json(), { pixel: '1234abcd' });
    assert.equal((await request('/packed' + query + '&file=clip.mp4')).status, 422);
  }
});

test('a saved ZIP can be read locally with no server or upload', async () => {
  const local = await openZip(new File([paddedZip64()], 'local.zip'));
  assert.equal(local.page().count, 1);
  assert.deepEqual(local.page(0, 'absent').files, []);
  assert.deepEqual(Buffer.from(await (await local.blob('clip.mp4')).arrayBuffer()), clip);
  await assert.rejects(local.blob('absent'), /Choose a file/);
  await assert.rejects(openZip(new File([zip(true)], 'packed.zip')), /compressed/);
});

test('signed file paths keep their punctuation, and unreliable redirects get one fresh attempt', async (t) => {
  const request = start(t);
  assert.equal((await openArchive(request, escaped)).status, 200);
  assert.equal((await openArchive(request, plain, escaped)).status, 400);
  assert.equal((await openArchive(request, 'https://files.example/redirect')).status, 200);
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
  await post(7, '/help');
  const help = messages().at(-1).reply_markup.inline_keyboard.flat();
  for (const topic of ['links', 'playback']) assert.ok(help.some((b) => b.callback_data === topic));
  await post(8, source + '\n' + source);
  assert.ok(messages().at(-1).reply_markup.inline_keyboard.flat().some((b) => b.text === 'Play'));
  await post(9, source + '\nhttps://files.example/denied');
  const mixed = messages().at(-1);
  assert.match(mixed.text, /Link 2.*\n.*denied access/);
  assert.ok(mixed.reply_markup.inline_keyboard.flat().some((b) => b.url?.includes('/archive?')));
  assert.doesNotMatch(JSON.stringify(messages()), /token=private/);
  await post(10, '[' + plain + '](' + escaped + ')');
  assert.ok(messages().at(-1).reply_markup.inline_keyboard.flat().some((b) => b.text === 'Play'));
  await post(11, 'https://files.example/compressed.zip');
  assert.match(messages().at(-1).text, /from the start/);
  assert.ok(!messages().at(-1).reply_markup.inline_keyboard.flat().some((b) => b.url?.includes('/download/')));
  await post(12, 'https://cdn.pixeldrain.eu.cc/1234abcd?download');
  assert.match(messages().at(-1).text, /Pixeldrain/);
  assert.equal(messages().at(-1).reply_markup.inline_keyboard[0][0].text, 'Open in browser');
});

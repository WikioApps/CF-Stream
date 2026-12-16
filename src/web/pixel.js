import { storedZip } from './local.js';
import { requestRange } from '../media.js';
import { disposition, MB, mime, Problem } from '../util.js';

// Only public, downloadable files on the official API. Never proxy a supplied URL.
async function fetchPublic(url, headers, signal) {
  let response;
  try {
    response = await fetch(url, {
      headers,
      signal,
      mode: 'cors',
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw new Problem(502, 'Your browser couldn’t reach Pixeldrain. Check the link on Pixeldrain.');
  }
  if (response.ok) return response;
  if (response.status === 403 && response.headers.get('Content-Type')?.startsWith('application/json')) {
    const reason = await response.json().catch(() => null);
    if (reason?.value === 'hotlink_detected')
      throw new Problem(403, 'Pixeldrain doesn’t allow playback on other sites for this link. Download the ZIP from Pixeldrain, then open the saved file here.');
  }
  if (!response.bodyUsed) await response.body?.cancel();
  if (response.status === 429) throw new Problem(429, 'Pixeldrain’s download limit was reached. Try again later.');
  if (response.status === 404) throw new Problem(404, 'Pixeldrain couldn’t find this file.');
  throw new Problem(response.status, 'Pixeldrain declined this download. Check access on Pixeldrain.');
}

async function range(source, start, end, signal) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || end < start || end >= source.total)
    throw new Problem(422, 'The ZIP contains an invalid file offset.');
  const response = await fetchPublic(source.url, { Range: 'bytes=' + start + '-' + end }, signal);
  // CORS exposes Content-Length but may hide Content-Range.
  const span = response.headers.get('Content-Range');
  if (response.status !== 206 || !response.body ||
      Number(response.headers.get('Content-Length')) !== end - start + 1 ||
      (span && span !== 'bytes ' + start + '-' + end + '/' + source.total)) {
    await response.body?.cancel();
    throw new Problem(422, 'Pixeldrain didn’t return the requested part of the ZIP. Try a fresh link.');
  }
  return response;
}

async function readZip(source, start, end) {
  if (end - start + 1 > 4 * MB) throw new Problem(422, 'The ZIP directory is too large.');
  const response = await range(source, start, end, AbortSignal.timeout(15000));
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== end - start + 1)
    throw new Problem(502, 'The ZIP directory transfer stopped early. Please try again.');
  return bytes;
}

async function index(id, previous) {
  const url = 'https://pixeldrain.com/api/file/' + id;
  const response = await fetchPublic(url + '/info', {}, AbortSignal.timeout(15000));
  const info = await response.json();
  if (info.success !== true || info.id !== id || info.can_download !== true)
    throw new Problem(403, 'This file isn’t available for public download on Pixeldrain.');
  const { size, hash_sha256: sha, name } = info;
  if (!Number.isSafeInteger(size) || size < 1 || !/^[0-9a-f]{64}$/i.test(sha) ||
      typeof name !== 'string' || !name)
    throw new Problem(422, 'Pixeldrain could not verify this file. Try a fresh link.');
  if (previous?.sha === sha && previous.total === size &&
      previous.video === info.allow_video_player && previous.title === name)
    return previous;
  const source = { url, sha, title: name, video: info.allow_video_player, total: size, sizes: [size] };
  return { ...source, ...(await storedZip(source, readZip)) };
}

// Share a scan across concurrent seeks. Revalidate access and file identity every minute.
const cache = new Map();
function archive(id) {
  const old = cache.get(id);
  if (old?.until > Date.now()) return old.pending;
  if (!old && cache.size >= 2) cache.delete(cache.keys().next().value);
  const pending = index(id, old?.source);
  const slot = { pending, until: Date.now() + 60000 };
  cache.set(id, slot);
  pending.then(
    (source) => { slot.source = source; },
    () => { if (cache.get(id) === slot) cache.delete(id); },
  );
  return pending;
}

export async function pixel(request, url) {
  const params = url.searchParams;
  const id = params.get('id');
  if (!/^[a-zA-Z0-9]{8}$/.test(id)) throw new Problem(400, 'Check the Pixeldrain file link.');
  const source = await archive(id);
  if (params.has('sha') && params.get('sha') !== source.sha)
    throw new Problem(409, 'The file on Pixeldrain changed. Open the original link again.');
  const head = request.method === 'HEAD';
  if (url.pathname === '/device/list') {
    const offset = Number(params.get('offset') || 0);
    const data = source.page(offset, params.get('search') || '');
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
    return new Response(head ? null : JSON.stringify({
      ...data, sha: source.sha, videoAllowed: source.video === true,
    }), { headers });
  }

  const name = params.get('file');
  const download = url.pathname.startsWith('/device/download/');
  if (!download && source.video !== true)
    throw new Problem(403, 'Pixeldrain only allows downloads for this archive.');
  const entry = source.entries.get(name);
  if (!entry) throw new Problem(404, 'Choose a file from the archive.');
  const { size } = entry;
  const tag = '"' + source.sha + '-' + entry.voff + '-' + size + '"';
  const headers = new Headers({
    ETag: tag,
    'Content-Type': mime(name),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': 'sandbox',
    'X-Content-Type-Options': 'nosniff',
  });
  if (download) headers.set('Content-Disposition', disposition(name));
  const ifRange = request.headers.get('If-Range');
  const seek = head || (ifRange && ifRange !== tag)
    ? null : requestRange(request.headers.get('Range'), size);
  if (seek === false) {
    headers.set('Content-Range', 'bytes */' + size);
    return new Response(null, { status: 416, headers });
  }
  const [start, end] = seek || [0, size - 1];
  headers.set('Content-Length', String(end - start + 1));
  if (seek) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  if (head || !size) return new Response(null, { headers });
  await source.locate(name);
  const media = await range(source, entry.data + start, entry.data + end, request.signal);
  return new Response(media.body, { status: seek ? 206 : 200, headers });
}

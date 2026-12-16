import { entrySegments, mediaBody } from './origin.js';
import { disposition, mime, leaf, Problem } from './util.js';

export function requestRange(header, size) {
  if (!header || !/^bytes=/i.test(header)) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!m || (!m[1] && !m[2])) return false;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start <= end &&
    end < size
    ? [start, end]
    : false;
}
export async function serve(req, name, asset, download, ctx) {
  const { entry, stamp } = asset,
    size = entry.packed ?? entry.size;
  const tag = '"' + [stamp, entry.crc || 0, entry.data || 0, size].join('-') + '"';
  const headers = new Headers({
    'Content-Type': mime(name),
    'Accept-Ranges': 'bytes',
    ETag: tag,
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': 'sandbox',
    'X-Content-Type-Options': 'nosniff',
  });
  if (download) headers.set('Content-Disposition', disposition(name));
  if (entry.packed != null) {
    headers.set('Content-Type', 'application/octet-stream');
    headers.set('X-File-Size', String(entry.size));
    headers.set('X-CRC32', String(entry.crc));
  }
  if (req.headers.get('If-None-Match')?.split(/,\s*/).includes(tag))
    return new Response(null, { status: 304, headers });
  const ifRange = req.headers.get('If-Range');
  const range =
    req.method === 'GET' && (!ifRange || ifRange === tag)
      ? requestRange(req.headers.get('Range'), size)
      : null;
  if (range === false) {
    headers.set('Content-Range', 'bytes */' + size);
    return new Response(null, { status: 416, headers });
  }
  const [start, end] = range || [0, size - 1],
    length = end - start + 1,
    status = range ? 206 : 200;
  headers.set('Content-Length', String(length));
  if (req.method === 'HEAD' || !length) return new Response(null, { status, headers });
  const segs = entrySegments(asset.parts, asset.sizes, entry, start, end);
  if (!segs.length || segs.reduce((sum, [, a, b]) => sum + b - a + 1, 0) !== length)
    throw new Problem(422, 'Part of this file is missing. Send all parts of the archive.');
  const media = await mediaBody(segs, asset.identities, length, req, ctx, Boolean(range));
  headers.set('Content-Length', String(media.length));
  if (range)
    headers.set('Content-Range', 'bytes ' + start + '-' + (start + media.length - 1) + '/' + size);
  return new Response(media.body, {
    status,
    headers,
    encodeBody: 'manual',
  });
}
export function playlist(req, url, name) {
  const media = new URL(url);
  media.pathname = '/video';
  const title = leaf(name);
  return new Response(
    req.method === 'HEAD' ? null : '#EXTM3U\n#EXTINF:-1,' + title + '\n' + media.href + '\n',
    {
      headers: {
        'Content-Type': 'audio/x-mpegurl; charset=utf-8',
        'Content-Disposition': disposition(title.replace(/\.[^.]+$/, '') + '.m3u'),
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
      },
    },
  );
}

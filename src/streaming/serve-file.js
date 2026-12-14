import { entrySegments } from '../archives/entries.js';
import { contentDisposition, mimeOf } from '../http/file-links.js';
import { vstream } from './body.js';

export async function serveFile(req, parts, index, name, download, ctx) {
  const en = index.entries.get(name);
  if (!en) return new Response('File not found in the archive.', { status: 404 });
  if (en.encrypted) return new Response('File is password protected.', { status: 415 });
  if (en.method !== 0)
    return new Response('File is compressed. Pack it again in store mode (no compression).', {
      status: 415,
    });
  if (en.incomplete)
    return new Response('Part of this file is missing. Send all the parts.', { status: 415 });

  const size = en.size;
  const etag = '"' + en.crc.toString(16) + '-' + size.toString(16) + '"';
  const headers = {
    'Content-Type': mimeOf(name),
    'Accept-Ranges': 'bytes',
    ETag: etag,
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',

    'Content-Security-Policy': 'sandbox',
  };
  if (download) headers['Content-Disposition'] = contentDisposition(name);

  let start = 0,
    end = size - 1,
    status = 200;
  const ifRange = req.headers.get('If-Range');
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('Range') || '');
  if (req.method === 'GET' && m && (m[1] || m[2]) && (!ifRange || ifRange === etag)) {
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(Number(m[2]), size - 1);
    } else {
      start = Math.max(0, size - Number(m[2]));
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);

  if (req.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
  const segs = await entrySegments(parts, index.sizes, en, start, end);
  return new Response(await vstream(segs, end - start + 1, ctx), { status, headers });
}

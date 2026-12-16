import { disposition, mime, Problem, MB } from '../util.js';
import { pixel } from './pixel.js';

// Package the entry as gzip so the browser verifies the ZIP checksum as it reads.
// Pull from the network only as fast as the player or download consumes bytes.
function inflate(body, size, crc) {
  const reader = body.getReader();
  const compressed = new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.of(31, 139, 8, 0, 0, 0, 0, 0, 0, 255));
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (!done) return controller.enqueue(value);
      const trailer = new DataView(new ArrayBuffer(8));
      trailer.setUint32(0, crc, true);
      trailer.setUint32(4, size, true);
      controller.enqueue(new Uint8Array(trailer.buffer));
      controller.close();
    },
    cancel: (reason) => reader.cancel(reason),
  });
  let remaining = size;
  return compressed.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TransformStream({
    transform(chunk, controller) {
      remaining -= chunk.byteLength;
      if (remaining < 0) throw Error('Invalid expanded size');
      controller.enqueue(chunk);
    },
    flush() {
      if (remaining) throw Error('Incomplete ZIP entry');
    },
  }));
}

async function unpack(request, url) {
  const name = url.searchParams.get('file');
  if (!name || !('DecompressionStream' in self))
    throw new Problem(422, 'Open this ZIP in a browser that supports decompression.');
  const result = await fetch('/packed' + url.search, {
    method: request.method, signal: request.signal, redirect: 'error', cache: 'no-store',
  });
  if (!result.ok) return result;
  const size = Number(result.headers.get('X-File-Size'));
  const crc = Number(result.headers.get('X-CRC32'));
  if (!result.headers.has('X-File-Size') || !Number.isSafeInteger(size) || size < 0 || size > 4096 * MB ||
      !result.headers.has('X-CRC32') || !Number.isInteger(crc)) {
    await result.body?.cancel();
    throw new Problem(502, 'The ZIP file details are incomplete. Open the archive again.');
  }
  const headers = new Headers({
    'Content-Type': mime(name),
    'Content-Length': String(size),
    'Accept-Ranges': 'none',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
  });
  if (url.pathname.startsWith('/device/download/')) headers.set('Content-Disposition', disposition(name));
  // Deflate has no seek table. Always return the complete decoded representation.
  const body = request.method === 'HEAD' ? null : inflate(result.body, size, crc);
  return new Response(body, { headers });
}

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !['GET', 'HEAD'].includes(request.method)) return;
  const list = url.pathname === '/device/list';
  if (!list && url.pathname !== '/device/video' && !url.pathname.startsWith('/device/download/')) return;
  const handle = list || url.searchParams.has('id') ? pixel : unpack;
  event.respondWith(handle(request, url).catch((error) => {
    const { message, status } = error instanceof Problem ? error
      : new Problem(502, 'The connection stopped. Try opening the link again.');
    return list ? Response.json({ error: message }, { status }) : new Response(message, { status });
  }));
});

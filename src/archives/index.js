import { scanRar } from './rar.js';
import { makeReader } from './reader.js';
import { scan7z } from './seven-zip.js';
import { scanTar, tarChecksumOk } from './tar.js';
import { scanZip } from './zip.js';
import { enc, hex } from '../shared/bytes.js';
import { partSize, vget } from '../streaming/ranges.js';

const INDEXES = new Map();

function detectFormat(h) {
  const eq = (sig) => sig.every((v, i) => h[i] === v);
  if (
    eq([0x50, 0x4b, 3, 4]) ||
    eq([0x50, 0x4b, 5, 6]) ||
    eq([0x50, 0x4b, 7, 8]) ||
    eq([0x50, 0x4b, 0x30, 0x30])
  )
    return 'zip';
  if (eq([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
  if (eq([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])) return 'rar5';
  if (eq([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])) return 'rar4';
  if (tarChecksumOk(h)) return 'tar';
  if (eq([0x1f, 0x8b])) return 'gzip';
  if (eq([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return 'xz';
  if (eq([0x42, 0x5a, 0x68])) return 'bzip2';
  if (eq([0x28, 0xb5, 0x2f, 0xfd])) return 'zstd';
  return null;
}

async function scanArchive(parts) {
  const sizes = await Promise.all(parts.map(partSize));
  const total = sizes.reduce((a, b) => a + b, 0);
  const fmt = detectFormat(await vget(parts, sizes, 0, Math.min(total, 1024) - 1));
  if (fmt === 'zip') return scanZip(parts, sizes);
  if (fmt === null) {
    try {
      return await scanZip(parts, sizes);
    } catch (e) {
      throw new Error(
        'Not a supported archive (zip, 7z, rar or tar). Check that all the parts were sent and are named .001, .002 or .part1, .part2.',
      );
    }
  }
  if (['gzip', 'xz', 'bzip2', 'zstd'].includes(fmt)) {
    throw new Error(
      'This is a compressed archive (' +
        fmt +
        '). It cannot be read without unpacking all of it. Pack the files as a plain .tar, or as .zip, .rar or .7z in store mode (no compression).',
    );
  }
  if (fmt === '7z') return Object.assign({ sizes }, await scan7z(parts, sizes, total));
  const rd = makeReader(parts, sizes, total);
  const res =
    fmt === 'tar'
      ? await scanTar(rd, total)
      : await scanRar(parts, sizes, rd, total, fmt === 'rar5');
  return Object.assign({ sizes }, res);
}

export async function buildIndex(parts, ctx) {
  const key = parts.join('\n');
  let hit = INDEXES.get(key);
  if (hit && hit.until > Date.now()) return hit.promise;

  const promise = (async () => {
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    let cacheKey;
    if (cache) {
      cacheKey =
        'https://archive-index.invalid/' +
        hex(await crypto.subtle.digest('SHA-256', enc.encode(key)));
      const saved = await cache.match(cacheKey);
      if (saved) {
        const j = await saved.json();
        return { sizes: j.sizes, entries: new Map(j.entries), truncated: j.truncated };
      }
    }
    const index = await scanArchive(parts);
    if (cache) {
      const body = JSON.stringify({
        sizes: index.sizes,
        entries: [...index.entries],
        truncated: index.truncated,
      });
      ctx.waitUntil(
        cache.put(cacheKey, new Response(body, { headers: { 'Cache-Control': 'max-age=3600' } })),
      );
    }
    return index;
  })();

  if (INDEXES.size >= 20) INDEXES.delete(INDEXES.keys().next().value);
  INDEXES.set(key, { promise, until: Date.now() + 3600000 });
  promise.catch(() => INDEXES.delete(key));
  return promise;
}

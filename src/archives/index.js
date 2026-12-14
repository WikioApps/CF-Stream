import { scanRar } from './rar.js';
import { makeReader } from './layout.js';
import { scan7z } from './seven-zip.js';
import { scanTar, tarChecksumOk } from './tar.js';
import { scanZip } from './zip.js';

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

export async function scanArchive(parts, samples) {
  const head = samples.get(parts[0]).head,
    identities = parts.map((url) => {
      const { size, etag, modified } = samples.get(url);
      return { size, etag, modified };
    }),
    sizes = identities.map((i) => i.size);
  const total = sizes.reduce((a, b) => a + b, 0);
  const fmt = detectFormat(head);
  if (fmt === 'zip') return { ...(await scanZip(parts, sizes)), identities };
  if (fmt === null) {
    try {
      return { ...(await scanZip(parts, sizes)), identities };
    } catch (e) {
      if (e.status) throw e;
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
  if (fmt === '7z') return Object.assign({ sizes, identities }, await scan7z(parts, sizes, total));
  const rd = makeReader(parts, sizes, total);
  const res =
    fmt === 'tar' ? await scanTar(rd, total) : await scanRar(parts, sizes, rd, total, fmt === 'rar5');
  return Object.assign({ sizes, identities }, res);
}

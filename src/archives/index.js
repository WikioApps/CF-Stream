import { Problem } from '../util.js';
import { scanRar } from './rar.js';
import { makeReader, readPart } from '../origin.js';
import { scan7z } from './seven-zip.js';
import { scanTar, tarChecksumOk } from './tar.js';
import { scanZip, zipEndRecord } from './zip.js';

function fileTitle(value) {
  try {
    value = decodeURIComponent(value);
  } catch {
    // A literal percent sign is valid in a filename.
  }
  return value
    .split(/[\\/]/)
    .pop()
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .slice(0, 256)
    .toWellFormed();
}

export function nameFromUrl(link) {
  try {
    const last = new URL(link).pathname.split('/').filter(Boolean).pop() || '';
    return fileTitle(last);
  } catch {
    return '';
  }
}

function partNumber(name) {
  let m;
  if ((m = /\.z(\d{1,4})$/i.exec(name))) return Number(m[1]);
  if ((m = /\.zip\.(\d{1,4})$/i.exec(name))) return Number(m[1]);
  if ((m = /\.part(\d{1,8})\.[a-z0-9]{2,4}$/i.exec(name))) return Number(m[1]);
  if ((m = /\.(\d{2,4})$/.exec(name))) return Number(m[1]);
  if (/\.zip$/i.test(name)) return Infinity;
  if ((m = /\.([r-v])(\d{2})$/i.exec(name)))
    return (m[1].toLowerCase().charCodeAt(0) - 114) * 100 + Number(m[2]) + 1;
  if (/\.rar$/i.test(name)) return 0;
  return null;
}

export function originName(sample, link) {
  const m =
    /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(sample.disposition) ||
    /filename\s*=\s*"([^"]+)"/i.exec(sample.disposition) ||
    /filename\s*=\s*([^;]+)/i.exec(sample.disposition);
  return m ? fileTitle(m[1]) : nameFromUrl(link);
}

// Follow volume numbers when present. Preserve submission order for opaque links
// unless an archive signature or ZIP end record identifies a particular volume.
export async function orderParts(links, samples, signal) {
  if (links.length < 2) return links;
  const numbers = links.map(
    (url) => partNumber(nameFromUrl(url)) ?? partNumber(originName(samples.get(url), url)),
  );
  if (numbers.every((n) => n !== null) && new Set(numbers).size === links.length)
    return links
      .map((url, i) => [url, numbers[i]])
      .sort((a, b) => a[1] - b[1])
      .map(([url]) => url);

  const formats = links.map((url) => detectFormat(samples.get(url).head));
  const looksZip = formats.includes('zip');
  const volumes = await Promise.all(
    links.map(async (url, i) => {
      if (looksZip) {
        const sample = samples.get(url);
        const { size, head } = sample;
        // ZIP end record plus its maximum 65,535-byte comment.
        const start = Math.max(0, size - 65557);
        const tail =
          size <= head.length ? head : (await readPart(url, start, size - 1, sample, signal)).bytes;
        if (zipEndRecord(tail) >= 0) return { url, rank: 2 };
      }
      return { url, rank: formats[i] ? 0 : 1 };
    }),
  );
  return volumes.sort((a, b) => a.rank - b.rank).map(({ url }) => url);
}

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

export async function scanArchive(parts, samples, signal) {
  const identities = parts.map((url) => {
    const { size, etag, modified } = samples.get(url);
    return { size, etag, modified };
  });
  const sizes = identities.map((i) => i.size);
  const total = sizes.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total)) throw new Problem(422, 'This archive is too large.');

  const source = { parts, sizes, identities, signal, total };
  const format = detectFormat(samples.get(parts[0]).head);
  let index;
  if (format === 'zip' || format === null) {
    // Self-extracting ZIP files may only have a signature at the end.
    try {
      index = await scanZip(source);
    } catch (e) {
      if (format || (e.status && e.status !== 422)) throw e;
      throw new Problem(
        422,
        'This link must point to a ZIP, 7z, RAR or TAR file. For split archives, include every part.',
      );
    }
  } else if (format === '7z') {
    index = await scan7z(source);
  } else if (format === 'tar' || format.startsWith('rar')) {
    const reader = makeReader(source);
    index =
      format === 'tar'
        ? await scanTar(reader, total)
        : await scanRar(parts, sizes, reader, total, format === 'rar5');
  } else {
    throw new Problem(
      422,
      'This archive uses ' + format + ' compression. Use a plain TAR or a ZIP, RAR or 7z in Store mode.',
    );
  }
  return { sizes, identities, ...index };
}

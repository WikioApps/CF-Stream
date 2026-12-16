import { Problem } from '../util.js';
import { decodeName, readSpan } from '../origin.js';

const badDirectory = () => new Problem(422, 'The ZIP directory is incomplete. Include every part.');

// Some ZIP64 writers align the finished archive with NULs after the comment.
// Keep the comment intact and permit only a bounded, all-zero suffix.
const paddingLimit = 4096;
export const zipTailLength = 22 + 65535 + paddingLimit;
export function zipEndRecord(tail) {
  let contentEnd = tail.length;
  const limit = Math.max(0, tail.length - paddingLimit);
  while (contentEnd > limit && tail[contentEnd - 1] === 0) contentEnd--;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (
      tail[i] === 0x50 &&
      tail[i + 1] === 0x4b &&
      tail[i + 2] === 5 &&
      tail[i + 3] === 6
    ) {
      const end = i + 22 + tail[i + 20] + 256 * tail[i + 21];
      if (end >= contentEnd && end <= tail.length) return i;
    }
  }
  return -1;
}

export class ZipEntryError extends Problem {
  constructor(message, reason = 'incomplete') {
    super(422, message);
    this.reason = reason;
  }
}

// Resolve a file lazily. The browser reader supplies its own public range transport.
export async function zipDataStart(source, entry, read = readSpan) {
  const bytes = await read(source, entry.voff, entry.voff + 29);
  const header = new DataView(bytes.buffer);
  if (header.getUint32(0, true) !== 0x04034b50)
    throw new ZipEntryError('File header not found. Check that all parts are present and in order.');
  if (header.getUint16(6, true) & 1)
    throw new ZipEntryError('This file is encrypted. Choose a file without a password.', 'encrypted');
  if (header.getUint16(8, true) !== entry.method)
    throw new ZipEntryError('The ZIP headers disagree on compression. Get a new copy of the archive.');
  return entry.voff + 30 + header.getUint16(26, true) + header.getUint16(28, true);
}

export async function scanZip(source, span = readSpan) {
  const { sizes, total } = source;
  const tailStart = Math.max(0, total - 131072);
  const tail = await span(source, tailStart, total - 1);
  const pos = zipEndRecord(tail);
  if (pos < 0)
    throw new Problem(422, 'The ZIP end record is missing. Include every part of the archive.');

  const dv = new DataView(tail.buffer, pos);
  let count = dv.getUint16(10, true);
  let cdDisk = dv.getUint16(6, true);
  let cdSize = dv.getUint32(12, true);
  let cdOff = dv.getUint32(16, true);

  // ZIP disk offsets are relative to the start of each physical part.
  const base = [0];
  sizes.forEach((s, i) => base.push(base[i] + s));

  const read = (s, len) =>
    s >= tailStart && s + len <= total
      ? tail.slice(s - tailStart, s - tailStart + len)
      : span(source, s, s + len - 1);

  // ZIP64 keeps the full directory offset and size in a separate record.
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff || cdDisk === 0xffff) {
    const lpos = pos - 20;
    if (
      lpos < 0 ||
      tail[lpos] !== 0x50 ||
      tail[lpos + 1] !== 0x4b ||
      tail[lpos + 2] !== 6 ||
      tail[lpos + 3] !== 7
    ) {
      throw new Problem(422, 'ZIP64 record not found. Check that all the parts were sent.');
    }
    const lv = new DataView(tail.buffer, lpos);
    const zs = base[lv.getUint32(4, true)] + Number(lv.getBigUint64(8, true));
    const zv = new DataView((await read(zs, 56)).buffer);
    if (zv.getUint32(0, true) !== 0x06064b50)
      throw new Problem(422, 'ZIP64 end record is damaged or the parts are in the wrong order.');
    count = Number(zv.getBigUint64(32, true));
    cdDisk = zv.getUint32(20, true);
    cdSize = Number(zv.getBigUint64(40, true));
    cdOff = Number(zv.getBigUint64(48, true));
  }

  if (count > 20_000 || !Number.isSafeInteger(cdSize) || cdSize > 4 * 1024 * 1024)
    throw new Problem(422, 'The ZIP file list is too large. Split it into smaller archives.');
  if (
    cdDisk >= sizes.length ||
    !Number.isSafeInteger(cdOff) ||
    base[cdDisk] + cdOff + cdSize > tailStart + pos
  )
    throw badDirectory();
  const dataEnd = base[cdDisk] + cdOff;
  const cd = cdSize ? await read(dataEnd, cdSize) : new Uint8Array(0);
  const cv = new DataView(cd.buffer);
  const entries = new Map();
  let p = 0,
    seen = 0;
  while (p + 46 <= cd.length && cv.getUint32(p, true) === 0x02014b50) {
    if (++seen > count) throw badDirectory();
    const flags = cv.getUint16(p + 8, true);
    const method = cv.getUint16(p + 10, true);
    const crc = cv.getUint32(p + 16, true);
    let csize = cv.getUint32(p + 20, true);
    let usize = cv.getUint32(p + 24, true);
    const nlen = cv.getUint16(p + 28, true);
    const elen = cv.getUint16(p + 30, true);
    const clen = cv.getUint16(p + 32, true);
    let disk = cv.getUint16(p + 34, true);
    let off = cv.getUint32(p + 42, true);
    let unicodePath = null;

    if (p + 46 + nlen + elen + clen > cd.length) throw badDirectory();
    let q = p + 46 + nlen;
    const qend = q + elen;
    while (q + 4 <= qend) {
      const id = cv.getUint16(q, true),
        len = cv.getUint16(q + 2, true);
      if (q + 4 + len > qend) throw badDirectory();
      if (id === 1) {
        let r = q + 4;
        if (usize === 0xffffffff) {
          usize = Number(cv.getBigUint64(r, true));
          r += 8;
        }
        if (csize === 0xffffffff) {
          csize = Number(cv.getBigUint64(r, true));
          r += 8;
        }
        if (off === 0xffffffff) {
          off = Number(cv.getBigUint64(r, true));
          r += 8;
        }
        if (disk === 0xffff) {
          disk = cv.getUint32(r, true);
          r += 4;
        }
        if (r > q + 4 + len) throw badDirectory();
      } else if (id === 0x7075 && len > 5) {
        unicodePath = cd.subarray(q + 9, q + 4 + len);
      }
      q += 4 + len;
    }

    const name = decodeName(cd.subarray(p + 46, p + 46 + nlen), flags, unicodePath);
    if (!name.endsWith('/')) {
      entries.set(name, {
        method,
        encrypted: !!(flags & 1),
        size: usize,
        ...(method === 8 ? { packed: csize } : {}),
        crc,
        voff: base[disk] + off,
        data: null,
        incomplete:
          disk >= sizes.length ||
          (method === 0 && csize !== usize) ||
          (method === 8 && !csize) ||
          !Number.isSafeInteger(usize) ||
          !Number.isSafeInteger(csize) ||
          !Number.isSafeInteger(off) ||
          base[disk] + off + 30 + csize > dataEnd,
      });
    }
    p += 46 + nlen + elen + clen;
  }

  if (seen !== count) throw badDirectory();
  return { entries, dataEnd };
}

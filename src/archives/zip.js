import { decodeName } from './layout.js';
import { vget } from '../origin.js';

export async function scanZip(parts, sizes) {
  const total = sizes.reduce((a, b) => a + b, 0);
  const tailStart = Math.max(0, total - 131072);
  const tail = await vget(parts, sizes, tailStart, total - 1);

  let pos = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (
      tail[i] === 0x50 &&
      tail[i + 1] === 0x4b &&
      tail[i + 2] === 5 &&
      tail[i + 3] === 6 &&
      i + 22 + tail[i + 20] + 256 * tail[i + 21] === tail.length
    ) {
      pos = i;
      break;
    }
  }
  if (pos < 0) throw new Error('Not a zip (end record not found). Check that all the parts were sent.');

  const dv = new DataView(tail.buffer, pos);
  let cdDisk = dv.getUint16(6, true);
  let cdSize = dv.getUint32(12, true);
  let cdOff = dv.getUint32(16, true);

  // ZIP disk offsets are relative to the start of each physical part.
  const base = [0];
  sizes.forEach((s, i) => base.push(base[i] + s));

  const read = (s, len) =>
    s >= tailStart && s + len <= total
      ? tail.slice(s - tailStart, s - tailStart + len)
      : vget(parts, sizes, s, s + len - 1);

  // ZIP64 keeps the full directory offset and size in a separate record.
  if (cdSize === 0xffffffff || cdOff === 0xffffffff || cdDisk === 0xffff) {
    const lpos = pos - 20;
    if (
      lpos < 0 ||
      tail[lpos] !== 0x50 ||
      tail[lpos + 1] !== 0x4b ||
      tail[lpos + 2] !== 6 ||
      tail[lpos + 3] !== 7
    ) {
      throw new Error('Zip64 record not found. Check that all the parts were sent.');
    }
    const lv = new DataView(tail.buffer, lpos);
    const zs = base[lv.getUint32(4, true)] + Number(lv.getBigUint64(8, true));
    const zv = new DataView((await read(zs, 56)).buffer);
    if (zv.getUint32(0, true) !== 0x06064b50)
      throw new Error('Zip64 end record is damaged or the parts are in the wrong order.');
    cdDisk = zv.getUint32(20, true);
    cdSize = Number(zv.getBigUint64(40, true));
    cdOff = Number(zv.getBigUint64(48, true));
  }

  if (!Number.isSafeInteger(cdSize) || cdSize > 4 * 1024 * 1024)
    throw new Error('The ZIP file list is too large. Split it into smaller archives.');
  if (cdDisk >= sizes.length || !Number.isSafeInteger(cdOff) || base[cdDisk] + cdOff + cdSize > total)
    throw new Error('The ZIP directory is incomplete. Send all archive parts.');
  const cd = cdSize ? await read(base[cdDisk] + cdOff, cdSize) : new Uint8Array(0);
  const cv = new DataView(cd.buffer);
  const entries = new Map();
  let p = 0;
  while (p + 46 <= cd.length && cv.getUint32(p, true) === 0x02014b50) {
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

    if (p + 46 + nlen + elen + clen > cd.length) throw new Error('The ZIP directory is incomplete.');
    let q = p + 46 + nlen;
    const qend = q + elen;
    while (q + 4 <= qend) {
      const id = cv.getUint16(q, true),
        len = cv.getUint16(q + 2, true);
      if (q + 4 + len > qend) throw new Error('Invalid ZIP file header.');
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
        size: csize,
        crc,
        voff: base[disk] + off,
        data: null,
        incomplete:
          disk >= sizes.length ||
          !Number.isSafeInteger(csize) ||
          !Number.isSafeInteger(off) ||
          base[disk] + off + 30 + csize > total,
      });
    }
    p += 46 + nlen + elen + clen;
  }

  return { sizes, entries };
}

import { ScanLimit, decodeName } from '../origin.js';
import { MB, Problem, dvOf, u8str } from '../util.js';

const damagedHeader = () =>
  new Problem(422, 'The RAR index is damaged. Check that every part is present.');

function rarVint(b, p) {
  let v = 0,
    mul = 1;
  for (let i = 0; i < 10; i++) {
    if (p + i >= b.length) throw damagedHeader();
    const x = b[p + i];
    v += (x & 0x7f) * mul;
    if (!Number.isSafeInteger(v)) throw damagedHeader();
    if (!(x & 0x80)) return [v, i + 1];
    mul *= 128;
  }
  throw damagedHeader();
}

function rar4Name(raw, unicode) {
  const z = raw.indexOf(0);
  if (!unicode || z < 0) return decodeName(raw, 0, null).replace(/\\/g, '/');
  const std = raw.subarray(0, z),
    e = raw.subarray(z + 1);
  const high = e[0] << 8;
  let p = 1,
    flags = 0,
    bits = 0;
  const out = [];
  while (p < e.length) {
    if (bits === 0) {
      flags = e[p++];
      bits = 8;
    }
    switch (flags >> 6) {
      case 0:
        out.push(e[p++]);
        break;
      case 1:
        out.push(e[p++] + high);
        break;
      case 2:
        out.push(e[p] + (e[p + 1] << 8));
        p += 2;
        break;
      default: {
        let n = e[p++];
        if (n & 0x80) {
          const corr = e[p++];
          for (n = (n & 0x7f) + 2; n > 0 && out.length < std.length; n--)
            out.push(((std[out.length] + corr) & 0xff) + high);
        } else {
          for (n += 2; n > 0 && out.length < std.length; n--) out.push(std[out.length]);
        }
      }
    }
    flags = (flags << 2) & 0xff;
    bits -= 2;
  }
  return out
    .map((c) => String.fromCharCode(c))
    .join('')
    .replace(/\\/g, '/');
}

function rarAdd(st, name, info, dataStart, dataSize) {
  let e = info.before ? st.open.get(name) : null;
  if (info.before && !e)
    throw new Problem(422, 'A RAR part is missing, or the parts are in the wrong order.');
  if (!e) {
    e = { method: info.method, encrypted: info.encrypted, chunks: [] };
    if (st.list.length >= 20_000) throw new Problem(422, 'This RAR archive has too many entries.');
    st.list.push([name, e]);
  }
  if (info.after) st.open.set(name, e);
  else st.open.delete(name);
  if (e.method !== info.method || e.encrypted !== info.encrypted) throw damagedHeader();
  e.crc = info.crc;
  e.expected = info.expected;
  e.unfinished = info.after;
  if (dataSize > 0) e.chunks.push([dataStart, dataSize]);
  if (e.chunks.length > st.maxParts) throw damagedHeader();
}

const RAR_LOCKED = 'This RAR file is password protected. Use an unencrypted archive.';

async function rarVolume(rd, vs, ve, v5, st) {
  let pos = vs + (v5 ? 8 : 7);
  while (pos + 7 <= ve) {
    if (v5) {
      const first = await rd.read(pos, 16);
      if (first.length < 7) break;
      const [hs, n] = rarVint(first, 4);
      const headEnd = 4 + n + hs;
      if (hs < 2 || hs > MB) throw damagedHeader();
      const hdr = await rd.read(pos, headEnd);
      if (hdr.length < headEnd) break;
      let p = 4 + n;
      const next = () => {
        const [x, c] = rarVint(hdr, p);
        p += c;
        return x;
      };
      const type = next(),
        flags = next();
      const extra = flags & 1 ? next() : 0;
      const dataSize = flags & 2 ? next() : 0;
      const start = pos + headEnd;
      if (type === 4) throw new Problem(422, RAR_LOCKED);
      if (type === 5) break;
      if (type === 2) {
        const fflags = next(),
          unpack = next();
        next(); // attributes
        if (fflags & 2) p += 4;
        let crc = 0;
        if (fflags & 4) {
          crc = dvOf(hdr).getUint32(p, true);
          p += 4;
        }
        const comp = next();
        next(); // host system
        const nlen = next();
        if (p + nlen > headEnd - extra) throw damagedHeader();
        const name = u8str(hdr.subarray(p, p + nlen));
        let encrypted = false;
        for (p = headEnd - extra; p < headEnd;) {
          const rs = next(),
            rstart = p;
          if (rs < 1 || rstart + rs > headEnd) throw damagedHeader();
          if (next() === 1) encrypted = true;
          p = rstart + rs;
        }
        if (!(fflags & 1))
          rarAdd(
            st,
            name,
            {
              method: (comp >> 7) & 7,
              encrypted,
              crc,
              expected: fflags & 8 ? null : unpack,
              before: !!(flags & 8),
              after: !!(flags & 16),
            },
            start,
            dataSize,
          );
      }
      pos = start + dataSize;
    } else {
      const h0 = await rd.read(pos, 7);
      const type = h0[2],
        flags = h0[3] | (h0[4] << 8),
        hsize = h0[5] | (h0[6] << 8);
      if (type === 0x7b || hsize < 7) break;
      if (type === 0x73 && flags & 0x80) throw new Problem(422, RAR_LOCKED);
      const hb = await rd.read(pos, hsize);
      if (hb.length < hsize) break;
      const dv = dvOf(hb);
      let add = flags & 0x8000 && hsize >= 11 ? dv.getUint32(7, true) : 0;
      if (type === 0x74) {
        let unpack = dv.getUint32(11, true);
        const crc = dv.getUint32(16, true),
          method = hb[25],
          nlen = dv.getUint16(26, true);
        let o = 32;
        if (flags & 0x100) {
          add += dv.getUint32(32, true) * 4294967296;
          unpack += dv.getUint32(36, true) * 4294967296;
          o = 40;
        }
        if ((flags & 0xe0) !== 0xe0) {
          if (o + nlen > hsize) throw damagedHeader();
          const name = rar4Name(hb.subarray(o, o + nlen), !!(flags & 0x200));
          rarAdd(
            st,
            name,
            {
              method: method === 0x30 ? 0 : 1,
              encrypted: !!(flags & 4),
              crc,
              expected: unpack,
              before: !!(flags & 1),
              after: !!(flags & 2),
            },
            pos + hsize,
            add,
          );
        }
      }
      pos += hsize + add;
    }
  }
}

export async function scanRar(parts, sizes, rd, total, v5) {
  const base = [0];
  sizes.forEach((s, i) => base.push(base[i] + s));
  let volumes = [[0, total]];
  const st = { list: [], open: new Map(), maxParts: parts.length };
  let truncated = false;
  try {
    // A RAR signature at the next part distinguishes volumes from raw byte splits.
    if (parts.length > 1) {
      const sig = await rd.read(base[1], 4);
      if (sig[0] === 0x52 && sig[1] === 0x61 && sig[2] === 0x72 && sig[3] === 0x21)
        volumes = parts.map((_, i) => [base[i], base[i + 1]]);
    }
    for (const [vs, ve] of volumes) await rarVolume(rd, vs, ve, v5, st);
  } catch (e) {
    if (!(e instanceof ScanLimit)) throw e;
    truncated = true;
  }
  const entries = new Map();
  for (const [name, e] of st.list) {
    const size = e.chunks.reduce((a, c) => a + c[1], 0);
    const en = {
      method: e.method,
      encrypted: e.encrypted,
      size,
      crc: e.crc,
      data: e.chunks.length ? e.chunks[0][0] : 0,
      incomplete:
        e.unfinished ||
        (e.method === 0 && !e.encrypted && e.expected !== null && size !== e.expected) ||
        e.chunks.some((c) => c[0] + c[1] > total),
    };
    if (e.chunks.length > 1) en.chunks = e.chunks;
    entries.set(name, en);
  }
  return { entries, truncated };
}

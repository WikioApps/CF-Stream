import { ScanLimit } from '../origin.js';
import { MB, Problem, u8str } from '../util.js';

export function tarChecksumOk(h) {
  if (h.length < 512 || h[0] === 0) return false;
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
  const field = String.fromCharCode(...h.subarray(148, 156))
    .replace(/\0[\s\S]*$/, '')
    .trim();
  return /^[0-7]+$/.test(field) && parseInt(field, 8) === sum;
}

export async function scanTar(rd, total) {
  const entries = new Map();
  let pos = 0,
    longName = null,
    pax = null,
    truncated = false;
  const cstr = (b, a, z) => {
    let e = a;
    while (e < z && b[e] !== 0) e++;
    return u8str(b.subarray(a, e));
  };
  const num = (b, a, z) => {
    if (b[a] & 0x80) {
      let v = b[a] & 0x7f;
      for (let i = a + 1; i < z; i++) v = v * 256 + b[i];
      return v;
    }
    const s = cstr(b, a, z).trim();
    return s ? parseInt(s, 8) : 0;
  };
  // PAX record lengths count bytes, including the length field and final newline.
  const paxRecords = (data) => {
    const out = Object.create(null);
    for (let p = 0; p < data.length;) {
      let sp = p;
      while (sp < data.length && data[sp] !== 32) sp++;
      const len = Number(u8str(data.subarray(p, sp)));
      if (!Number.isSafeInteger(len) || len <= sp - p + 2 || p + len > data.length)
        throw new Problem(422, 'Invalid TAR metadata.');
      const rec = u8str(data.subarray(sp + 1, p + len - 1)),
        eq = rec.indexOf('=');
      if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
      p += len;
    }
    return out;
  };
  try {
    while (pos + 512 <= total) {
      const h = await rd.read(pos, 512);
      if (h.every((v) => v === 0)) break;
      if (!tarChecksumOk(h))
        throw new Problem(422, 'This TAR archive is damaged, or the parts are in the wrong order.');
      let size = num(h, 124, 136);
      const type = String.fromCharCode(h[156] || 48);
      const meta = type === 'L' || type === 'x' || type === 'K' || type === 'g';
      if (!meta && pax && pax.size !== undefined) size = Number(pax.size);
      if (!Number.isSafeInteger(size) || size < 0) throw new Problem(422, 'Invalid TAR entry size.');
      if (type === 'L' || type === 'x') {
        if (size > MB) throw new Problem(422, 'This TAR archive is damaged.');
        const data = await rd.read(pos + 512, size);
        if (type === 'L') longName = cstr(data, 0, data.length);
        else pax = paxRecords(data);
      } else if (!meta) {
        if (type === '0' || type === '7') {
          let name = cstr(h, 0, 100);
          if (pax && pax.path) name = pax.path;
          else if (longName) name = longName;
          else if (cstr(h, 257, 263) === 'ustar') {
            const prefix = cstr(h, 345, 500);
            if (prefix) name = prefix + '/' + name;
          }
          name = name.replace(/^(\.\/)+/, '');
          if (name && !name.endsWith('/')) {
            entries.set(name, {
              method: 0,
              encrypted: false,
              size,
              crc: 0,
              data: pos + 512,
              incomplete: pos + 512 + size > total,
            });
          }
        }
        longName = null;
        pax = null;
      }

      pos += 512 + ('123456'.includes(type) ? 0 : Math.ceil(size / 512) * 512);
    }
  } catch (e) {
    if (!(e instanceof ScanLimit)) throw e;
    truncated = true;
  }
  return { entries, truncated };
}

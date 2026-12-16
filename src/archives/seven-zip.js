import { lzma1Decode, lzma2Decode } from './lzma.js';
import { MB, Problem, dvOf, hex } from '../util.js';
import { readSpan } from '../origin.js';

const MAX_7Z_HEADER = 4 * MB;

class R7 {
  constructor(b, p) {
    this.b = b;
    this.p = p;
  }
  byte() {
    if (this.p >= this.b.length) throw new Problem(422, 'Damaged 7z header.');
    return this.b[this.p++];
  }
  num() {
    const first = this.byte();
    let mask = 0x80,
      value = 0;
    for (let i = 0; i < 8; i++) {
      if ((first & mask) === 0) return value + (first & (mask - 1)) * Math.pow(2, 8 * i);
      value += this.byte() * Math.pow(2, 8 * i);
      mask >>= 1;
    }
    return value;
  }
  count() {
    const n = this.num();
    if (n > 20000) throw new Problem(422, 'This 7z archive has too many entries.');
    return n;
  }
  u32() {
    return (this.byte() | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24)) >>> 0;
  }
  bytes(n) {
    if (!Number.isSafeInteger(n) || n < 0 || this.p + n > this.b.length) throw bad7z();
    const s = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return s;
  }
  bitVec(n) {
    const v = [];
    let cur = 0,
      mask = 0;
    for (let i = 0; i < n; i++) {
      if (mask === 0) {
        cur = this.byte();
        mask = 0x80;
      }
      v.push((cur & mask) !== 0);
      mask >>= 1;
    }
    return v;
  }
  boolVec(n) {
    return this.byte() ? new Array(n).fill(true) : this.bitVec(n);
  }
}

const bad7z = () => new Problem(422, 'Unsupported 7z header.');

function parse7zFolder(r) {
  const nc = r.count(),
    coders = [];
  if (!nc || nc > 32) throw bad7z();
  let totIn = 0,
    totOut = 0;
  for (let i = 0; i < nc; i++) {
    const flag = r.byte();
    const id = hex(r.bytes(flag & 0x0f).slice());
    let nIn = 1,
      nOut = 1,
      props = null;
    if (flag & 0x10) {
      nIn = r.count();
      nOut = r.count();
    }
    if (flag & 0x20) props = r.bytes(r.num());
    if (flag & 0x80) throw bad7z();
    coders.push({ id, props });
    totIn += nIn;
    totOut += nOut;
    if (!nIn || !nOut || totIn > 64 || totOut > 64) throw bad7z();
  }
  const nb = totOut - 1,
    bind = [];
  for (let i = 0; i < nb; i++) bind.push([r.num(), r.num()]);
  const np = totIn - nb,
    packed = [];
  if (np < 1) throw bad7z();
  if (np === 1) {
    for (let i = 0; i < totIn; i++)
      if (!bind.some((x) => x[0] === i)) {
        packed.push(i);
        break;
      }
  } else for (let i = 0; i < np; i++) packed.push(r.num());
  return { coders, bind, packed, numOut: totOut, unpack: [], crc: null };
}

const folderUnpackSize = (f) => {
  for (let i = f.numOut - 1; i >= 0; i--) if (!f.bind.some((b) => b[1] === i)) return f.unpack[i];
  return f.unpack[f.numOut - 1];
};

function parse7zStreams(r) {
  const si = { packPos: 0, packSizes: [], folders: [], subs: null };
  for (;;) {
    const id = r.byte();
    if (id === 0x00) break;
    if (id === 0x06) {
      if (si.packSizes.length) throw bad7z();
      si.packPos = r.num();
      const n = r.count();
      for (;;) {
        const t = r.byte();
        if (t === 0x00) break;
        if (t === 0x09) for (let i = 0; i < n; i++) si.packSizes.push(r.num());
        else if (t === 0x0a) {
          for (const d of r.boolVec(n)) if (d) r.u32();
        } else throw bad7z();
      }
    } else if (id === 0x07) {
      if (si.folders.length || r.byte() !== 0x0b) throw bad7z();
      const nf = r.count();
      if (r.byte() !== 0) throw bad7z();
      for (let i = 0; i < nf; i++) si.folders.push(parse7zFolder(r));
      if (r.byte() !== 0x0c) throw bad7z();
      for (const f of si.folders) for (let k = 0; k < f.numOut; k++) f.unpack.push(r.num());
      for (;;) {
        const t = r.byte();
        if (t === 0x00) break;
        if (t !== 0x0a) throw bad7z();
        r.boolVec(nf).forEach((d, i) => {
          if (d) si.folders[i].crc = r.u32();
        });
      }
    } else if (id === 0x08) {
      if (si.subs) throw bad7z();
      const counts = si.folders.map(() => 1);
      let t = r.byte();
      if (t === 0x0d) {
        for (let i = 0; i < counts.length; i++) counts[i] = r.count();
        t = r.byte();
      }
      if (counts.reduce((a, b) => a + b, 0) > 20_000) throw bad7z();
      const sizes = si.folders.map(() => []);
      const hasSize = t === 0x09;
      si.folders.forEach((f, i) => {
        const n = counts[i];
        if (!n) return;
        let sum = 0;
        for (let k = 0; k < n - 1; k++) {
          if (!hasSize) throw bad7z();
          const s = r.num();
          sizes[i].push(s);
          sum += s;
        }
        const last = folderUnpackSize(f) - sum;
        if (!Number.isSafeInteger(last) || last < 0) throw bad7z();
        sizes[i].push(last);
      });
      if (hasSize) t = r.byte();
      while (t !== 0x00) {
        if (t !== 0x0a) throw bad7z();
        let nd = 0;
        si.folders.forEach((f, i) => {
          nd += counts[i] === 1 && f.crc !== null ? 0 : counts[i];
        });
        for (const d of r.boolVec(nd)) if (d) r.u32();
        t = r.byte();
      }
      si.subs = { counts, sizes };
    } else throw bad7z();
  }
  return si;
}

function decode7zFolder(f, packed) {
  if (f.coders.some((c) => c.id === '06f10701'))
    throw new Problem(422, 'This 7z file is password protected. Use an unencrypted archive.');
  const size = folderUnpackSize(f);
  if (f.coders.length !== 1 || size > MAX_7Z_HEADER) throw bad7z();
  const c = f.coders[0];
  if (c.id === '00') return packed;
  if (c.id === '030101') return lzma1Decode(c.props, packed, size);
  if (c.id === '21') return lzma2Decode(packed, size);
  throw bad7z();
}

function parse7zFiles(r) {
  const n = r.count();
  let emptyStream = null,
    names = [];
  for (;;) {
    const t = r.num();
    if (t === 0) break;
    const size = r.num(),
      end = r.p + size;
    if (!Number.isSafeInteger(size) || end > r.b.length) throw bad7z();
    if (t === 0x0e) emptyStream = r.bitVec(n);
    else if (t === 0x11) {
      if (r.byte() !== 0) throw bad7z();
      let s = '';
      while (r.p + 1 < end) {
        const c = r.byte() | (r.byte() << 8);
        if (c) s += String.fromCharCode(c);
        else {
          if (names.length >= n) throw bad7z();
          names.push(s);
          s = '';
        }
      }
    }
    if (r.p > end) throw bad7z();
    r.p = end;
  }
  return Array.from({ length: n }, (_, i) => ({
    name: names[i] || 'file' + i,
    emptyStream: !!(emptyStream && emptyStream[i]),
  }));
}

export async function scan7z(source) {
  const { total } = source;
  const get = (off, len) => readSpan(source, off, off + len - 1);
  if (total < 32) throw new Problem(422, 'This 7z archive is damaged.');
  const dv = dvOf(await get(0, 32));
  const nOff = Number(dv.getBigUint64(12, true)),
    nSize = Number(dv.getBigUint64(20, true));
  const entries = new Map();
  if (nSize === 0) return { entries, truncated: false };
  if (!Number.isSafeInteger(nOff) || !Number.isSafeInteger(nSize) || 32 + nOff + nSize > total)
    throw new Problem(422, 'The end of this 7z archive is missing. Check that all the parts were sent.');
  if (nSize > MAX_7Z_HEADER) throw new Problem(422, 'The file list of this 7z archive is too large.');
  let hdr = await get(32 + nOff, nSize);
  for (let round = 0; hdr[0] !== 0x01; round++) {
    if (hdr[0] !== 0x17 || round > 3) throw bad7z();
    const si = parse7zStreams(new R7(hdr, 1));
    if (!si.folders.length || !(si.packSizes[0] > 0) || si.packSizes[0] > MAX_7Z_HEADER) throw bad7z();
    hdr = decode7zFolder(si.folders[0], await get(32 + si.packPos, si.packSizes[0]));
  }

  const r = new R7(hdr, 1);
  let si = null,
    files = null;
  for (;;) {
    const id = r.byte();
    if (id === 0x00) break;
    if (id === 0x02) {
      for (;;) {
        if (r.byte() === 0) break;
        const len = r.num();
        r.p += len;
      }
    } else if (id === 0x03) parse7zStreams(r);
    else if (id === 0x04) si = parse7zStreams(r);
    else if (id === 0x05) files = parse7zFiles(r);
    else throw bad7z();
  }
  if (!si || !files) return { entries, truncated: false };

  const packStart = [];
  let off = 32 + si.packPos,
    pi = 0;
  for (const f of si.folders) {
    packStart.push(off);
    for (let k = 0; k < f.packed.length; k++) off += si.packSizes[pi++];
    if (!Number.isSafeInteger(off) || off > 32 + nOff) throw bad7z();
    if (
      f.coders.length === 1 &&
      f.coders[0].id === '00' &&
      (f.packed.length !== 1 || folderUnpackSize(f) !== si.packSizes[pi - 1])
    )
      throw bad7z();
  }
  const subs = si.subs || {
    counts: si.folders.map(() => 1),
    sizes: si.folders.map((f) => [folderUnpackSize(f)]),
  };
  let fi = 0,
    sub = 0,
    within = 0;
  for (const file of files) {
    if (file.emptyStream) continue;
    while (fi < si.folders.length && sub >= subs.counts[fi]) {
      fi++;
      sub = 0;
      within = 0;
    }
    if (fi >= si.folders.length) throw bad7z();
    const f = si.folders[fi];
    const size = subs.sizes[fi][sub++];
    const copy = f.coders.length === 1 && f.coders[0].id === '00';
    const encrypted = f.coders.some((c) => c.id === '06f10701');
    entries.set(file.name.replace(/\\/g, '/'), {
      method: copy ? 0 : 1,
      encrypted,
      size,
      crc: 0,
      data: packStart[fi] + within,
      incomplete: false,
    });
    within += size;
  }
  return { entries, truncated: false };
}

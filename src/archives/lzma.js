import { Problem } from '../util.js';

const damagedHeader = () =>
  new Problem(422, 'The 7z index is damaged. Check that every part is present.');

class LzmaDecoder {
  constructor(out) {
    this.out = out;
    this.outPos = 0;
    this.dictStart = 0;
    this.buf = null;
    this.pos = 0;
    this.range = 0;
    this.code = 0;
    this.setProps(3, 0, 2);
  }
  setProps(lc, lp, pb) {
    if (!(lc >= 0 && lp >= 0 && lc <= 8 && lp <= 4 && pb >= 0 && pb <= 4)) throw damagedHeader();
    this.lc = lc;
    this.lp = lp;
    this.pb = pb;
    this.lpMask = (1 << lp) - 1;
    this.pbMask = (1 << pb) - 1;
    this.lit = new Uint16Array(0x300 << (lc + lp));
    this.isMatch = new Uint16Array(12 << 4);
    this.isRep = new Uint16Array(12);
    this.isRepG0 = new Uint16Array(12);
    this.isRepG1 = new Uint16Array(12);
    this.isRepG2 = new Uint16Array(12);
    this.isRep0Long = new Uint16Array(12 << 4);
    this.posSlot = new Uint16Array(4 << 6);
    this.specPos = new Uint16Array(115);
    this.align = new Uint16Array(16);
    this.lenCoder = LzmaDecoder.newLen();
    this.repLenCoder = LzmaDecoder.newLen();
    this.resetState();
  }
  static newLen() {
    return {
      choice: new Uint16Array(2),
      low: new Uint16Array(16 << 3),
      mid: new Uint16Array(16 << 3),
      high: new Uint16Array(256),
    };
  }
  resetState() {
    for (const a of [
      this.lit,
      this.isMatch,
      this.isRep,
      this.isRepG0,
      this.isRepG1,
      this.isRepG2,
      this.isRep0Long,
      this.posSlot,
      this.specPos,
      this.align,
    ])
      a.fill(1024);
    for (const c of [this.lenCoder, this.repLenCoder]) {
      c.choice.fill(1024);
      c.low.fill(1024);
      c.mid.fill(1024);
      c.high.fill(1024);
    }
    this.state = 0;
    this.rep0 = 0;
    this.rep1 = 0;
    this.rep2 = 0;
    this.rep3 = 0;
  }
  initRC(buf, pos) {
    if (pos + 5 > buf.length || buf[pos] !== 0) throw damagedHeader();
    this.buf = buf;
    this.code = ((buf[pos + 1] << 24) | (buf[pos + 2] << 16) | (buf[pos + 3] << 8) | buf[pos + 4]) >>> 0;
    this.range = 0xffffffff;
    this.pos = pos + 5;
  }
  bit(p, i) {
    const v = p[i];
    const bound = ((this.range >>> 11) * v) >>> 0;
    let b;
    if (this.code < bound) {
      this.range = bound;
      p[i] = v + ((2048 - v) >>> 5);
      b = 0;
    } else {
      this.range = (this.range - bound) >>> 0;
      this.code = (this.code - bound) >>> 0;
      p[i] = v - (v >>> 5);
      b = 1;
    }
    if (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | (this.buf[this.pos++] || 0)) >>> 0;
    }
    return b;
  }
  bitTree(p, base, n) {
    let m = 1;
    for (let i = 0; i < n; i++) m = (m << 1) | this.bit(p, base + m);
    return m - (1 << n);
  }
  revBitTree(p, base, n) {
    let m = 1,
      sym = 0;
    for (let i = 0; i < n; i++) {
      const b = this.bit(p, base + m);
      m = (m << 1) | b;
      sym |= b << i;
    }
    return sym;
  }
  directBits(n) {
    let res = 0;
    for (; n > 0; n--) {
      this.range = this.range >>> 1;
      let b = 0;
      if (this.code >= this.range) {
        this.code = (this.code - this.range) >>> 0;
        b = 1;
      }
      if (this.range < 0x1000000) {
        this.range = (this.range << 8) >>> 0;
        this.code = ((this.code << 8) | (this.buf[this.pos++] || 0)) >>> 0;
      }
      res = res * 2 + b;
    }
    return res;
  }
  decodeLen(c, posState) {
    if (!this.bit(c.choice, 0)) return this.bitTree(c.low, posState << 3, 3);
    if (!this.bit(c.choice, 1)) return 8 + this.bitTree(c.mid, posState << 3, 3);
    return 16 + this.bitTree(c.high, 0, 8);
  }
  decodeDist(len) {
    const slot = this.bitTree(this.posSlot, (len < 4 ? len : 3) << 6, 6);
    if (slot < 4) return slot;
    const nd = (slot >>> 1) - 1;
    let dist = (2 | (slot & 1)) * Math.pow(2, nd);
    if (slot < 14) dist += this.revBitTree(this.specPos, dist - slot, nd);
    else {
      dist += this.directBits(nd - 4) * 16;
      dist += this.revBitTree(this.align, 0, 4);
    }
    return dist;
  }
  decode(limit) {
    if (!Number.isSafeInteger(limit) || limit > this.out.length) throw damagedHeader();
    const out = this.out;
    while (this.outPos < limit) {
      const rel = this.outPos - this.dictStart;
      const posState = rel & this.pbMask;
      const st = this.state;
      if (!this.bit(this.isMatch, (st << 4) + posState)) {
        const prev = rel > 0 ? out[this.outPos - 1] : 0;
        const base = 0x300 * (((rel & this.lpMask) << this.lc) + (prev >> (8 - this.lc)));
        let sym = 1;
        if (st >= 7) {
          let mb = out[this.outPos - this.rep0 - 1];
          do {
            const mbit = (mb >> 7) & 1;
            mb <<= 1;
            const b = this.bit(this.lit, base + ((1 + mbit) << 8) + sym);
            sym = (sym << 1) | b;
            if (mbit !== b) break;
          } while (sym < 0x100);
        }
        while (sym < 0x100) sym = (sym << 1) | this.bit(this.lit, base + sym);
        out[this.outPos++] = sym & 0xff;
        this.state = st < 4 ? 0 : st < 10 ? st - 3 : st - 6;
        continue;
      }
      let len;
      if (!this.bit(this.isRep, st)) {
        this.rep3 = this.rep2;
        this.rep2 = this.rep1;
        this.rep1 = this.rep0;
        len = this.decodeLen(this.lenCoder, posState);
        this.state = st < 7 ? 7 : 10;
        this.rep0 = this.decodeDist(len);
        if (this.rep0 === 0xffffffff) return;
      } else {
        if (!this.bit(this.isRepG0, st)) {
          if (!this.bit(this.isRep0Long, (st << 4) + posState)) {
            if (this.rep0 >= rel) throw damagedHeader();
            this.state = st < 7 ? 9 : 11;
            out[this.outPos] = out[this.outPos - this.rep0 - 1];
            this.outPos++;
            continue;
          }
        } else {
          let dist;
          if (!this.bit(this.isRepG1, st)) dist = this.rep1;
          else {
            if (!this.bit(this.isRepG2, st)) dist = this.rep2;
            else {
              dist = this.rep3;
              this.rep3 = this.rep2;
            }
            this.rep2 = this.rep1;
          }
          this.rep1 = this.rep0;
          this.rep0 = dist;
        }
        len = this.decodeLen(this.repLenCoder, posState);
        this.state = st < 7 ? 8 : 11;
      }
      len += 2;
      if (this.rep0 >= rel) throw damagedHeader();
      const n = Math.min(len, limit - this.outPos);
      let src = this.outPos - this.rep0 - 1;
      for (let i = 0; i < n; i++) out[this.outPos++] = out[src++];
    }
  }
}

function lzmaProps(d) {
  return [d % 9, Math.floor(d / 9) % 5, Math.floor(d / 45)];
}

export function lzma1Decode(props, input, outSize) {
  const [lc, lp, pb] = lzmaProps(props[0]);
  const out = new Uint8Array(outSize);
  const dec = new LzmaDecoder(out);
  dec.setProps(lc, lp, pb);
  dec.initRC(input, 0);
  dec.decode(outSize);
  if (dec.outPos !== outSize) throw damagedHeader();
  return out;
}

export function lzma2Decode(input, outSize) {
  const out = new Uint8Array(outSize);
  const dec = new LzmaDecoder(out);
  let p = 0;
  while (p < input.length) {
    const c = input[p++];
    if (c === 0) break;
    if (c === 1 || c === 2) {
      if (c === 1) dec.dictStart = dec.outPos;
      const n = ((input[p] << 8) | input[p + 1]) + 1;
      p += 2;
      if (p + n > input.length || dec.outPos + n > outSize) throw damagedHeader();
      out.set(input.subarray(p, p + n), dec.outPos);
      dec.outPos += n;
      p += n;
      continue;
    }
    if (c < 0x80) throw damagedHeader();
    const unp = (((c & 0x1f) << 16) | (input[p] << 8) | input[p + 1]) + 1;
    p += 2;
    const packed = ((input[p] << 8) | input[p + 1]) + 1;
    p += 2;
    const mode = (c >>> 5) & 3;
    if (mode === 3) dec.dictStart = dec.outPos;
    if (mode >= 2) {
      const [lc, lp, pb] = lzmaProps(input[p++]);
      if (lc + lp > 4) throw damagedHeader();
      dec.setProps(lc, lp, pb);
    } else if (mode === 1) dec.resetState();
    if (p + packed > input.length || packed < 5) throw damagedHeader();
    dec.initRC(input.subarray(p, p + packed), 0);
    dec.decode(dec.outPos + unp);
    p += packed;
  }
  if (dec.outPos !== outSize) throw damagedHeader();
  return out;
}

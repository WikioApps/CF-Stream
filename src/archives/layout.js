import { segments, vget } from '../origin.js';

export function decodeName(raw, flags, unicodePath) {
  if (flags & 0x800) return new TextDecoder().decode(raw);
  if (unicodePath) return new TextDecoder().decode(unicodePath);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return new TextDecoder('windows-1252').decode(raw);
  }
}

export class ScanLimit extends Error {}

const scanBudget = (nParts) => Math.max(6, 32 - 2 * nParts);

export function makeReader(parts, sizes, total) {
  let win = null,
    used = 0;
  const max = scanBudget(parts.length);
  return {
    async read(off, len) {
      len = Math.min(len, total - off);
      if (len <= 0) return new Uint8Array(0);
      if (win && off >= win.s && off + len <= win.s + win.b.length)
        return win.b.subarray(off - win.s, off - win.s + len);
      const want = Math.min(Math.max(len, 8192), total - off);
      const n = segments(parts, sizes, off, off + want - 1).length;
      if (used + n > max) throw new ScanLimit('scan limit');
      used += n;
      const b = await vget(parts, sizes, off, off + want - 1);
      win = { s: off, b };
      return b.subarray(0, len);
    },
  };
}

export async function entrySegments(parts, sizes, en, start, end) {
  if (!en.chunks) {
    const from = await dataStart(parts, sizes, en);
    return segments(parts, sizes, from + start, from + end);
  }
  const segs = [];
  let at = 0;
  for (const [off, len] of en.chunks) {
    const a = Math.max(start, at),
      b = Math.min(end, at + len - 1);
    if (a <= b) segs.push(...segments(parts, sizes, off + a - at, off + b - at));
    at += len;
  }
  return segs;
}

export async function dataStart(parts, sizes, en) {
  if (en.data === null) {
    const lh = await vget(parts, sizes, en.voff, en.voff + 29);
    const lv = new DataView(lh.buffer);
    if (lv.getUint32(0, true) !== 0x04034b50)
      throw new Error('File header not found. Check that all parts are present and in order.');
    en.data = en.voff + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
  }
  return en.data;
}

export const canServe = (en) => en.method === 0 && !en.encrypted && !en.incomplete;

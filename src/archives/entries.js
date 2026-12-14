import { segments, vget } from '../streaming/ranges.js';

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

async function dataStart(parts, sizes, en) {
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

import { PAID_PLAN } from '../config.js';
import { segments, vget } from '../streaming/ranges.js';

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

const scanBudget = (nParts) => (PAID_PLAN ? 800 : Math.max(8, 36 - 2 * nParts));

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

export const enc = new TextEncoder();

export function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const MB = 1048576;

export const dvOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export const u8str = (b) => new TextDecoder().decode(b);

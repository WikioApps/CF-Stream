import bundle from './field-notes.zip?inline';
import cover from './ridge.webp?inline';

const decode = (uri) => Uint8Array.from(atob(uri.split(',')[1]), (c) => c.charCodeAt(0));
let archive, index, image;
export const poster = () => (image ??= decode(cover));
function open() {
  if (index) return;
  archive = decode(bundle);
  index = new Map();
  const view = new DataView(archive.buffer);
  for (let pos = 0; pos + 30 <= archive.length && view.getUint32(pos, true) === 0x04034b50;) {
    const size = view.getUint32(pos + 18, true),
      len = view.getUint16(pos + 26, true),
      extra = view.getUint16(pos + 28, true);
    const name = new TextDecoder().decode(archive.subarray(pos + 30, pos + 30 + len)),
      data = pos + 30 + len + extra;
    index.set(name, { size, data, crc: view.getUint32(pos + 14, true) });
    pos = data + size;
  }
}
export function demoList(search) {
  open();
  return {
    title: 'Field notes.zip',
    count: index.size,
    total: [...index.values()].reduce((s, f) => s + f.size, 0),
    partial: false,
    skipped: 0,
    next: null,
    files: [...index]
      .filter(([n]) => n.toLowerCase().includes(search.toLowerCase()))
      .map(([name, f]) => ({ name, size: f.size })),
  };
}
export function demoFile(name) {
  open();
  const entry = index.get(name);
  return entry ? { entry, bytes: archive, stamp: 'field-notes-v1' } : null;
}

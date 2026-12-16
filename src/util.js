export const enc = new TextEncoder();
export const MB = 1_048_576;
export const dvOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export const u8str = (b) => new TextDecoder().decode(b);
export const hex = (b) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
export const leaf = (name) =>
  String(name)
    .split(/[\\/]/)
    .pop()
    ?.replace(/[\x00-\x1f\x7f]/g, '_') || 'file';
export const html = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
export const mime = (name) =>
  ({
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    webm: 'video/webm',
    ogv: 'video/ogg',
    mp3: 'audio/mpeg',
    vtt: 'text/vtt',
    m3u: 'audio/x-mpegurl',
  })[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
export function disposition(name) {
  const safe = leaf(name);
  return (
    'attachment; filename="' +
    safe.replace(/[^\x20-\x7e]|["\\]/g, '_') +
    "\"; filename*=UTF-8''" +
    encodeURIComponent(safe).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))
  );
}
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function sourceUrl(input) {
  let url;
  try {
    // Remove Markdown escaping on pasted query separators. Signed URLs must keep
    // their original key order, case, percent escapes and literal plus signs.
    const query = input.indexOf('?');
    if (query >= 0 && input.includes('\\&'))
      input = input.slice(0, query) + input.slice(query).replace(/\\&(?=[\w.-]+=)/g, '&');
    url = new URL(input);
  } catch {
    throw new Problem(400, 'Paste the full download link, including https:// or http://.');
  }
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (url.username || url.password)
    throw new Problem(400, 'Use a public download link without a username or password.');
  if (url.href.length > 8192)
    throw new Problem(400, 'This link is too long. Ask the host for a shorter download link.');
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !host.includes('.') ||
    host.includes(':') ||
    /^[\d.]+$/.test(host) ||
    /\.(local|localhost|internal)$/.test(host)
  )
    throw new Problem(400, 'Use a direct download link on a public file host.');
  url.hash = '';
  return url.href;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function publicIssue(error) {
  if (error instanceof Problem) return error;
  if (error instanceof RangeError || error instanceof TypeError)
    return new Problem(
      422,
      'The archive could not be read. Check that the link opens the file and that all parts are present.',
    );
  return new Problem(503, 'The archive service is busy. Please try again shortly.');
}

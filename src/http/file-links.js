const MIME = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
};

export const mimeOf = (name) =>
  MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream';

export const baseName = (name) =>
  name
    .split(/[\/\\]/)
    .pop()
    .replace(/[\x00-\x1f\x7f]/g, '_') || 'file';

const rfc3986 = (s) =>
  encodeURIComponent(s).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function contentDisposition(name) {
  const file = baseName(name);
  const ascii = file.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${rfc3986(file)}`;
}

export function downloadPath(name, query) {
  return '/download/' + rfc3986(baseName(name)) + '?file=' + rfc3986(name) + '&' + query;
}

export function formatSize(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return (i ? n.toFixed(1) : n) + ' ' + units[i];
}

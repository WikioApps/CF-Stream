import { rangeFetch, readBytes } from '../origin.js';

export function nameFromUrl(link) {
  try {
    const last = new URL(link).pathname.split('/').filter(Boolean).pop() || '';
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  } catch {
    return '';
  }
}

function partNumber(name) {
  let m;
  if ((m = /\.z(\d{1,4})$/i.exec(name))) return Number(m[1]);
  if ((m = /\.zip\.(\d{1,4})$/i.exec(name))) return Number(m[1]);
  if ((m = /\.part0*(\d+)\.[a-z0-9]{2,4}$/i.exec(name))) return Number(m[1]);
  if ((m = /\.(\d{2,4})$/.exec(name))) return Number(m[1]);
  if (/\.zip$/i.test(name)) return Infinity;
  if ((m = /\.([r-v])(\d{2})$/i.exec(name)))
    return (m[1].toLowerCase().charCodeAt(0) - 114) * 100 + Number(m[2]) + 1;
  if (/\.rar$/i.test(name)) return 0;
  return null;
}

const numbersUsable = (a) => a.every((n) => n !== null) && new Set(a).size === a.length;

const byNumber = (links, nums) =>
  links
    .map((l, i) => [l, nums[i]])
    .sort((a, b) => a[1] - b[1])
    .map((x) => x[0]);

export function originName(sample, link) {
  const m =
    /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(sample.disposition) ||
    /filename\s*=\s*"([^"]+)"/i.exec(sample.disposition) ||
    /filename\s*=\s*([^;]+)/i.exec(sample.disposition);
  if (m) {
    try {
      return decodeURIComponent(m[1].trim());
    } catch {
      return m[1].trim();
    }
  }
  return nameFromUrl(link);
}
export async function orderParts(links, samples) {
  if (links.length < 2) return links;
  const labels = links.map((url) => originName(samples.get(url), url));
  const nums = links.map((url, i) => partNumber(nameFromUrl(url)) ?? partNumber(labels[i]));
  if (numbersUsable(nums)) return byNumber(links, nums);
  const starts = links.map((url) => {
    const h = samples.get(url).head;
    return (
      (h[0] === 0x50 && h[1] === 0x4b) ||
      (h[0] === 0x37 && h[1] === 0x7a) ||
      String.fromCharCode(...h.subarray(0, 4)) === 'Rar!'
    );
  });
  const looksZip = links.some(
    (url) => samples.get(url).head[0] === 0x50 && samples.get(url).head[1] === 0x4b,
  );
  const ends = looksZip
    ? await Promise.all(
        links.map(async (url) => {
          const { size, head } = samples.get(url),
            len = Math.min(size, 65557);
          const bytes =
            size <= head.length
              ? head
              : await readBytes(await rangeFetch(url, size - len, size - 1), len);
          for (let i = bytes.length - 22; i >= 0; i--)
            if (
              bytes[i] === 80 &&
              bytes[i + 1] === 75 &&
              bytes[i + 2] === 5 &&
              bytes[i + 3] === 6 &&
              i + 22 + bytes[i + 20] + 256 * bytes[i + 21] === bytes.length
            )
              return true;
          return false;
        }),
      )
    : [];
  const rank = (i) => (ends[i] ? 2 : starts[i] ? 0 : 1);
  return links
    .map((url, i) => i)
    .sort(
      (a, b) =>
        rank(a) - rank(b) || labels[a].localeCompare(labels[b], undefined, { numeric: true }) || a - b,
    )
    .map((i) => links[i]);
}

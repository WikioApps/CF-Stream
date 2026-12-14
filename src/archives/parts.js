import { rangeFetch } from '../streaming/ranges.js';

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

async function probePart(url) {
  try {
    const h = await rangeFetch(url, 0, 3);
    const head = new Uint8Array(await h.arrayBuffer());
    const size = Number((h.headers.get('Content-Range') || '').split('/')[1]);
    const cd = h.headers.get('Content-Disposition') || '';
    const m =
      /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(cd) || /filename\s*=\s*"?([^";]+)"?/i.exec(cd);
    let cdName = '';
    if (m) {
      try {
        cdName = decodeURIComponent(m[1]);
      } catch {
        cdName = m[1];
      }
    }

    const hasStart =
      head[0] === 0x50 &&
      head[1] === 0x4b &&
      ((head[2] === 3 && head[3] === 4) ||
        (head[2] === 7 && head[3] === 8) ||
        (head[2] === 0x30 && head[3] === 0x30));

    const sig = String.fromCharCode(...head.subarray(0, 4));
    const otherStart = sig === 'Rar!' || sig === '7z\xbc\xaf';

    let hasEnd = false;
    if (size > 21) {
      const tail = new Uint8Array(
        await (await rangeFetch(url, Math.max(0, size - 65557), size - 1)).arrayBuffer(),
      );
      for (let i = tail.length - 22; i >= 0; i--) {
        if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) {
          const commentLen = tail[i + 20] | (tail[i + 21] << 8);
          if (i + 22 + commentLen === tail.length) {
            hasEnd = true;
            break;
          }
        }
      }
    }
    return { cdName, hasStart: hasStart || otherStart, hasEnd };
  } catch (e) {
    return { cdName: '', hasStart: false, hasEnd: false };
  }
}

export async function orderParts(links) {
  if (links.length < 2) return links;
  const names = links.map(nameFromUrl);
  let nums = names.map(partNumber);
  if (numbersUsable(nums)) return byNumber(links, nums);

  const info = await Promise.all(links.map(probePart));
  nums = links.map((l, i) => {
    const n = partNumber(names[i]);
    return n !== null ? n : partNumber(info[i].cdName);
  });
  if (numbersUsable(nums)) return byNumber(links, nums);

  const label = (i) => info[i].cdName || names[i];
  const rank = (i) => (info[i].hasEnd ? 2 : info[i].hasStart ? 0 : 1);
  return links
    .map((l, i) => i)
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        label(a).localeCompare(label(b), undefined, { numeric: true }) ||
        a - b,
    )
    .map((i) => links[i]);
}

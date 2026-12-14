import { MB, Problem, sleep, sourceUrl } from './util.js';

function upstreamError(status) {
  if ([401, 403, 404, 410].includes(status))
    return new Problem(
      410,
      'The source link has expired or the file is private. Send a fresh direct link.',
    );
  if (status === 200)
    return new Problem(
      422,
      'This host serves the whole file. Use a direct link that supports byte ranges.',
    );
  if (status === 429) return new Problem(429, 'The file host is busy. Please try again in a moment.');
  if (status === 416)
    return new Problem(409, 'The source file has changed. Reopen the archive to refresh its file list.');
  return new Problem(502, 'The file host did not send the requested bytes. Please try again.');
}

async function openRange(input, start, end, signal, expected) {
  let url = sourceUrl(input);
  for (let hop = 0; hop <= 4; hop++) {
    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), 10000);
    let res;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, ac.signal]) : ac.signal,
        headers: { Range: 'bytes=' + start + '-' + end, 'Accept-Encoding': 'identity' },
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Problem(502, 'The file host did not respond. Check the source link or try again.');
    } finally {
      clearTimeout(timeout);
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const target = res.headers.get('Location');
      await res.body?.cancel();
      if (!target) break;
      url = sourceUrl(new URL(target, url).href);
      continue;
    }
    if (res.status !== 206) {
      await res.body?.cancel();
      throw upstreamError(res.status);
    }
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(res.headers.get('Content-Range') || '');
    const size = match ? Number(match[3]) : 0;
    const length = Math.min(end, size - 1) - start + 1;
    const etag = res.headers.get('ETag'),
      modified = res.headers.get('Last-Modified');
    if (
      expected &&
      (size !== expected.size ||
        (expected.etag && etag !== expected.etag) ||
        (expected.modified && modified !== expected.modified))
    ) {
      await res.body?.cancel();
      throw new Problem(
        409,
        'The source file has changed. Reopen the archive to refresh its file list.',
      );
    }
    if (
      !match ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      Number(match[1]) !== start ||
      Number(match[2]) !== start + length - 1 ||
      length <= 0 ||
      !res.body ||
      (res.headers.has('Content-Length') && Number(res.headers.get('Content-Length')) !== length) ||
      !['', 'identity'].includes((res.headers.get('Content-Encoding') || '').toLowerCase())
    ) {
      await res.body?.cancel();
      throw new Problem(422, 'This host returned an incorrect byte range. Try another direct link.');
    }
    return res;
  }
  throw new Problem(422, 'The source redirects too many times. Use its final download link.');
}

export async function rangeFetch(url, start, end, signal, expected) {
  try {
    return await openRange(url, start, end, signal, expected);
  } catch (error) {
    if (signal?.aborted || error.status !== 502) throw error;
    await sleep(220);
    return openRange(url, start, end, signal, expected);
  }
}

export async function readBytes(res, expected) {
  const reader = res.body.getReader(),
    bytes = new Uint8Array(expected);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > expected)
        throw new Problem(502, 'The file host sent more bytes than requested.');
      bytes.set(value, offset);
      offset += value.length;
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  }
  if (offset !== expected) throw new Problem(502, 'The transfer stopped early. Please try again.');
  return bytes;
}
export async function inspectParts(parts) {
  const info = await Promise.all(
    parts.map(async (url) => {
      const res = await rangeFetch(url, 0, 1023);
      const size = Number(res.headers.get('Content-Range').split('/')[1]);
      const head = await readBytes(res, Math.min(size, 1024));
      return [
        url,
        {
          head,
          size,
          disposition: res.headers.get('Content-Disposition') || '',
          etag: res.headers.get('ETag'),
          modified: res.headers.get('Last-Modified'),
        },
      ];
    }),
  );
  return new Map(info);
}
export function segments(parts, sizes, start, end) {
  const out = [];
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    const low = Math.max(0, start - offset),
      high = Math.min(sizes[i] - 1, end - offset);
    if (low <= high) out.push([parts[i], low, high, i]);
    offset += sizes[i];
    if (offset > end) break;
  }
  return out;
}
export async function vget(parts, sizes, start, end) {
  const size = end - start + 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    size < 0 ||
    size > 8 * MB ||
    end >= sizes.reduce((a, b) => a + b, 0)
  )
    throw new Problem(422, 'The archive contains an invalid or oversized file header.');
  const chunks = await Promise.all(
    segments(parts, sizes, start, end).map(async ([url, a, b]) =>
      readBytes(await rangeFetch(url, a, b), b - a + 1),
    ),
  );
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(size);
  let pos = 0;
  for (const c of chunks) {
    bytes.set(c, pos);
    pos += c.length;
  }
  if (pos !== size) throw new Problem(422, 'A part of this archive is missing.');
  return bytes;
}

export async function mediaBody(parts, identities, length, request, ctx) {
  const ac = new AbortController();
  const signal = AbortSignal.any([request.signal, ac.signal]);
  const open = ([url, start, end, index]) => rangeFetch(url, start, end, signal, identities[index]);
  const first = await open(parts[0]);
  if (parts.length === 1 && first.headers.has('Content-Length')) return first.body;
  const output = new FixedLengthStream(length);
  const run = async () => {
    let response = first,
      next;
    try {
      for (let i = 0; i < parts.length; i++) {
        next = i + 1 < parts.length ? open(parts[i + 1]) : null;
        next?.catch(() => {});
        await response.body.pipeTo(output.writable, { preventClose: true, signal });
        if (next) response = await next;
      }
      await output.writable.close();
    } catch (error) {
      ac.abort();
      await output.writable.abort(error).catch(() => {});
      if (next) await next.then((r) => r.body?.cancel()).catch(() => {});
    }
  };
  ctx.waitUntil(run());
  return output.readable;
}

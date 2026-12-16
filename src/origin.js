import { MB, Problem, sleep, sourceUrl } from './util.js';

const CHANGED = 'The file changed while it was open. Submit the original link again.';
const PREVIEW =
  'This link opens a web page. Copy the file’s download link that works without signing in.';
const NO_RANGES =
  'The host only sends the whole file. Use a download link that supports byte ranges.';
const TIMEOUT = 'The file host took too long to respond. Try again in a moment.';
// Leave headroom for other requests in the same Worker invocation. All metadata
// reads for a single scan share its deadline, including retries and redirects.
const scanBudgets = new WeakMap();
const fetchLimit = 40;

function upstreamError(status, range, known) {
  if (status === 400)
    return new Problem(422, 'The host rejected this URL. Copy a fresh, complete download link from the original page.');
  if (status === 401)
    return new Problem(403, 'This host requires sign-in. Use a public download link.');
  if (status === 403)
    return new Problem(
      403,
      'The host denied access. Check sharing permissions or get a fresh download link.',
    );
  if (status === 404)
    return new Problem(
      404,
      'The host couldn’t find this file. Check that it hasn’t been moved or deleted.',
    );
  if (status === 410)
    return new Problem(410, 'This download is no longer available. Get a new link from the host.');
  if (status === 429)
    return new Problem(
      429,
      'The host is limiting downloads. Wait a few minutes before trying again.',
    );
  if (status === 408 || status === 504) return new Problem(504, TIMEOUT);
  if (status === 416 && /^bytes\s+\*\/0$/i.test(range))
    return new Problem(422, 'The file is empty. Check the original download.');
  if (known && (status === 412 || status === 416)) return new Problem(409, CHANGED);
  if (status >= 500)
    return new Problem(502, 'The file host is unavailable. Try again in a few minutes.');
  return new Problem(422, 'The host rejected this download. Check the full link or get a new one.');
}

async function openRange(input, start, end, signal, expected, budget) {
  let url = sourceUrl(input);
  const visited = new Set();
  while (!visited.has(url) && visited.size < 5) {
    if (budget.left <= 0)
      throw new Problem(
        422,
        'Too many requests to the file host. Try a direct link or a smaller archive.',
      );
    budget.left--;
    visited.add(url);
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
      if (ac.signal.aborted) throw new Problem(504, TIMEOUT);
      throw new Problem(502, 'Couldn’t reach the file host. Check the address or try again later.');
    } finally {
      clearTimeout(timeout);
    }
    const { headers, status } = res;
    if ([301, 302, 303, 307, 308].includes(status)) {
      await res.body?.cancel();
      const target = headers.get('Location');
      const next = target && URL.parse(target, url);
      if (!next) throw new Problem(422, 'The redirect is broken. Copy the final download link.');
      if (url.startsWith('https:') && next.protocol === 'http:')
        throw new Problem(
          422,
          'The source redirects to an insecure link. Use a direct HTTPS link.',
        );
      url = sourceUrl(next.href);
      continue;
    }
    try {
      const range = headers.get('Content-Range') || '';
      if (status !== 200 && status !== 206) throw upstreamError(status, range, expected);
      if (/^(text\/html|application\/xhtml\+xml)\b/i.test(headers.get('Content-Type')))
        throw new Problem(422, PREVIEW);
      const length = headers.has('Content-Length') ? Number(headers.get('Content-Length')) : null;
      if (length === 0) throw new Problem(422, 'The file is empty. Check the original download.');
      // Some hosts return 200 for a request covering the entire object, but 206 for seeks.
      if (status === 200 && (start !== 0 || !length || length > end + 1 || range)) {
        // Redirect hosts sometimes assign a download server that ignores Range.
        // Discard its full response and retry the original link once.
        if (visited.size > 1 && !budget.retriedRedirect && budget.left >= visited.size) {
          budget.retriedRedirect = true;
          await res.body?.cancel();
          return openRange(input, start, end, signal, expected, budget);
        }
        throw new Problem(422, NO_RANGES);
      }
      if (!['', 'identity'].includes((headers.get('Content-Encoding') || '').toLowerCase()))
        throw new Problem(
          422,
          'The host compresses downloads in transit. Use a link that serves the original file bytes.',
        );

      const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(range);
      const size = status === 200 ? length : Number(match?.[3]);
      const last = status === 200 ? size - 1 : Number(match?.[2]);
      const etag = headers.get('ETag'),
        modified = headers.get('Last-Modified');
      if (
        !res.body ||
        !Number.isSafeInteger(size) ||
        !Number.isSafeInteger(last) ||
        (status === 206 && Number(match?.[1]) !== start) ||
        last < start ||
        last > end ||
        last >= size ||
        (length !== null && length !== last - start + 1) ||
        etag?.length > 4096 ||
        modified?.length > 128
      )
        throw new Problem(
          422,
          'The host returned an invalid byte range. Try a different download link.',
        );
      if (
        expected &&
        (size !== expected.size ||
          (expected.etag && etag !== expected.etag) ||
          (expected.modified && modified !== expected.modified))
      )
        throw new Problem(409, CHANGED);
      return { response: res, last, size, etag, modified, hops: visited.size };
    } catch (error) {
      await res.body?.cancel();
      throw error;
    }
  }
  throw new Problem(422, 'Too many redirects. Copy the final download link from the file host.');
}

async function rangeFetch(url, start, end, signal, expected, budget) {
  try {
    return await openRange(url, start, end, signal, expected, budget);
  } catch (error) {
    if (signal?.aborted || error.status !== 502) throw error;
    await sleep(220);
    return openRange(url, start, end, signal, expected, budget);
  }
}

// Limit metadata reads through the last byte, including capped responses from the CDN.
export async function readPart(url, start, end, identity, deadline) {
  const timeout = AbortSignal.timeout(15_000);
  const signal = deadline ? AbortSignal.any([deadline, timeout]) : timeout;
  const budget = scanBudgets.get(deadline) || { left: fetchLimit };
  if (deadline) scanBudgets.set(deadline, budget);
  try {
    let part = await rangeFetch(url, start, end, signal, identity, budget);
    const { response, size, etag, modified } = part;
    const expected = { size, etag, modified };
    const bytes = new Uint8Array(Math.min(end + 1, size) - start);
    for (let offset = start, reads = 1; ; reads++) {
      await readBytes(part.response, bytes.subarray(offset - start, part.last + 1 - start));
      offset = part.last + 1;
      if (offset === start + bytes.length) break;
      if (reads >= 4)
        throw new Problem(
          422,
          'The host limits each request to too few bytes to read this archive. Try a different host.',
        );
      part = await rangeFetch(url, offset, end, signal, expected, budget);
    }
    if (!identity && start === 0) {
      if (
        /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(
          new TextDecoder().decode(bytes.subarray(0, 150)),
        )
      )
        throw new Problem(422, PREVIEW);
      if (response.status === 200 && size > 1) {
        const probe = await rangeFetch(url, 0, 0, signal, expected, budget);
        await probe.response.body.cancel();
      }
    }
    return { bytes, size, headers: response.headers };
  } catch (error) {
    if (signal.aborted) throw new Problem(504, TIMEOUT);
    throw error;
  }
}

async function readBytes(res, bytes) {
  const reader = res.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length)
        throw new Problem(502, 'The file host sent more bytes than requested.');
      bytes.set(value, offset);
      offset += value.length;
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    if (e instanceof Problem) throw e;
    throw new Problem(502, 'The connection to the file host was interrupted. Try again.');
  }
  if (offset !== bytes.length) throw new Problem(502, 'The transfer stopped early. Try again.');
}
export async function inspectParts(parts, signal) {
  const info = await Promise.all(
    parts.map(async (url, i) => {
      const {
        bytes: head,
        headers,
        size,
      } = await readPart(url, 0, 1023, null, signal).catch((error) => {
        if (parts.length > 1 && error instanceof Problem)
          throw new Problem(error.status, 'Link ' + (i + 1) + ' — ' + error.message);
        throw error;
      });
      return [
        url,
        {
          head,
          size,
          disposition: headers.get('Content-Disposition')?.slice(0, 4096) || '',
          etag: headers.get('ETag'),
          modified: headers.get('Last-Modified'),
        },
      ];
    }),
  );
  return new Map(info);
}
function segments(parts, sizes, start, end) {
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
// Read a bounded inclusive byte range, spanning physical volumes if necessary.
export async function readSpan({ parts, sizes, identities, signal }, start, end) {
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
    segments(parts, sizes, start, end).map(async ([url, a, b, index]) => {
      const { bytes } = await readPart(url, a, b, identities[index], signal);
      return bytes;
    }),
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

export function makeReader(source) {
  const { parts, sizes, total } = source;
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
      const b = await readSpan(source, off, off + want - 1);
      win = { s: off, b };
      return b.subarray(0, len);
    },
  };
}

export function entrySegments(parts, sizes, en, start, end) {
  if (!en.chunks) {
    return segments(parts, sizes, en.data + start, en.data + end);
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

export async function mediaBody(parts, identities, length, request, ctx, allowPartial) {
  const ac = new AbortController();
  const signal = AbortSignal.any([request.signal, ac.signal]);
  const budget = { left: fetchLimit };
  const open = ([url, start, end, index]) =>
    rangeFetch(url, start, end, signal, identities[index], budget);
  const first = await open(parts[0]);
  const [url, start, end, index] = parts[0];
  const chunk = first.last - start + 1;
  // A player can seek again at the next byte. Whole-file downloads must stay complete.
  if (first.last < end && allowPartial) {
    length = chunk;
    parts = [[url, start, first.last, index]];
  } else if (Math.ceil((end - first.last) / chunk) * first.hops + parts.length - 1 > budget.left) {
    await first.response.body.cancel();
    throw new Problem(
      422,
      'The host limits how much can be downloaded at once. Try playback or use another host.',
    );
  }
  if (chunk === length && first.response.headers.has('Content-Length'))
    return { body: first.response.body, length };
  const output = new FixedLengthStream(length);
  const run = async () => {
    let current = first,
      next;
    try {
      for (let i = 0; i < parts.length; i++) {
        const [url, , end, index] = parts[i];
        if (current.last < end) parts.splice(i + 1, 0, [url, current.last + 1, end, index]);
        next = i + 1 < parts.length ? open(parts[i + 1]) : null;
        next?.catch(() => {});
        await current.response.body.pipeTo(output.writable, { preventClose: true, signal });
        if (next) current = await next;
      }
      await output.writable.close();
    } catch (error) {
      ac.abort();
      await output.writable.abort(error).catch(() => {});
      if (next) await next.then((r) => r.response.body.cancel()).catch(() => {});
    }
  };
  ctx.waitUntil(run());
  return { body: output.readable, length };
}

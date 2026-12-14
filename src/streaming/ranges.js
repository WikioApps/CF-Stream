export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function withRetry(fn, signal, tries = 5) {
  let delay = 400;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if ((signal && signal.aborted) || err.fatal || attempt >= tries - 1) throw err;
      await sleep(Math.min(10000, Math.max(delay, (err.wait || 0) * 1000)));
      delay *= 2;
    }
  }
}

export async function rangeFetch(url, s, e, signal) {
  const r = await fetch(url, { headers: { Range: `bytes=${s}-${e}` }, signal });

  if (r.status !== 206) {
    if (r.body) r.body.cancel();
    const err = new Error('File host did not return the requested range (HTTP ' + r.status + ').');
    err.fatal = !(r.status === 408 || r.status === 429 || r.status >= 500);
    err.wait = Number(r.headers.get('Retry-After')) || 0;
    throw err;
  }
  return r;
}

export async function partSize(url) {
  const size = await withRetry(async () => {
    const r = await rangeFetch(url, 0, 0);
    const n = Number((r.headers.get('Content-Range') || '').split('/')[1]);
    if (r.body) r.body.cancel();
    return n;
  });
  if (!(size > 0)) throw new Error('The file host did not report the file size.');
  return size;
}

export function segments(parts, sizes, start, end) {
  const segs = [];
  let base = 0;
  for (let i = 0; i < parts.length; i++) {
    const ps = base,
      pe = base + sizes[i] - 1;
    base += sizes[i];
    if (end < ps || start > pe) continue;
    segs.push([parts[i], Math.max(start, ps) - ps, Math.min(end, pe) - ps]);
  }
  return segs;
}

export async function vget(parts, sizes, start, end) {
  const bufs = await Promise.all(
    segments(parts, sizes, start, end).map(([u, s, e]) =>
      withRetry(async () => {
        const b = new Uint8Array(await (await rangeFetch(u, s, e)).arrayBuffer());
        if (b.length !== e - s + 1) throw new Error('File host returned incomplete data.');
        return b;
      }),
    ),
  );
  const out = new Uint8Array(end - start + 1);
  let off = 0;
  for (const b of bufs) {
    out.set(b, off);
    off += b.length;
  }
  if (off !== out.length) throw new Error('File host returned incomplete data.');
  return out;
}

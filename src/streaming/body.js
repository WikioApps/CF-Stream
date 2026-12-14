import {
  MAX_PIECES,
  MEM_BUDGET_MB,
  PAID_PLAN,
  PARALLEL,
  PIECE_MB,
  RAMP_MB,
  SLACK_PIECES,
} from '../config.js';
import { MB } from '../shared/bytes.js';
import { rangeFetch, sleep, withRetry } from './ranges.js';

let RESERVED = 0;

function makeOut(len) {
  return typeof FixedLengthStream === 'function'
    ? new FixedLengthStream(len)
    : new TransformStream();
}

async function copyResumable(u, s, e, writer, signal) {
  let pos = s,
    failures = 0;
  while (pos <= e) {
    let reader = null;
    try {
      const r = await withRetry(() => rangeFetch(u, pos, e, signal), signal);
      reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        try {
          await writer.write(value);
        } catch (err) {
          err.fatal = true;
          throw err;
        }
        pos += value.length;
        failures = 0;
      }
      if (pos <= e) throw new Error('File host closed the connection early.');
    } catch (err) {
      if (reader) {
        try {
          await reader.cancel();
        } catch (_) {}
      }
      if (signal.aborted || err.fatal || ++failures >= 5) throw err;
      await sleep(400 * failures);
    }
  }
}

function streamPlain(segs, total, ctx) {
  const out = makeOut(total);
  const ac = new AbortController();
  const writer = PAID_PLAN ? out.writable.getWriter() : null;
  const job = (async () => {
    try {
      for (const [u, s, e] of segs) {
        if (PAID_PLAN) {
          await copyResumable(u, s, e, writer, ac.signal);
        } else {
          const r = await withRetry(() => rangeFetch(u, s, e, ac.signal), ac.signal);
          await r.body.pipeTo(out.writable, { preventClose: true });
        }
      }
      await (writer ? writer.close() : out.writable.close());
    } catch (err) {
      ac.abort();
      try {
        await (writer ? writer.abort(err) : out.writable.abort(err));
      } catch (_) {}
    }
  })();
  if (ctx) ctx.waitUntil(job);
  return out.readable;
}

async function fetchPiece(u, s, e, signal) {
  return withRetry(async () => {
    const buf = new Uint8Array(await (await rangeFetch(u, s, e, signal)).arrayBuffer());
    if (buf.length !== e - s + 1) throw new Error('File host returned incomplete data.');
    return buf;
  }, signal);
}

export async function vstream(segs, total, ctx) {
  if (!PAID_PLAN) return streamPlain(segs, total, ctx);

  // The memory budget is shared by every active download in this isolate.
  const piece = Math.max(PIECE_MB * MB, Math.ceil(total / MAX_PIECES));
  const free = MEM_BUDGET_MB * MB - RESERVED;
  const depth = Math.min(PARALLEL, Math.floor(free / piece) - SLACK_PIECES);
  if (depth < 2) return streamPlain(segs, total, ctx);
  const lease = (depth + SLACK_PIECES) * piece;
  RESERVED += lease;

  const ac = new AbortController();
  let released = false;

  const release = () => {
    if (released) return;
    released = true;
    RESERVED -= lease;
    ac.abort();
  };

  const ramp = RAMP_MB.map((m) => m * MB).filter((n) => n < piece);
  const pieces = [];
  let count = 0;
  for (const [u, s, e] of segs) {
    for (let p = s; p <= e;) {
      const stop = Math.min(p + (count < ramp.length ? ramp[count] : piece) - 1, e);
      pieces.push([u, p, stop]);
      p = stop + 1;
      count++;
    }
  }

  let next = 0;
  const inflight = [];
  const launch = () => {
    while (!released && inflight.length < depth && next < pieces.length) {
      const [u, s, e] = pieces[next++];
      const p = fetchPiece(u, s, e, ac.signal);
      p.catch(() => {}); // The send loop reports a failed piece when it reaches the front of the queue.
      inflight.push(p);
    }
  };

  try {
    launch();
    await inflight[0];
  } catch (err) {
    release();
    throw err;
  }

  const body = new ReadableStream({
    async pull(controller) {
      launch();
      if (!inflight.length) {
        release();
        controller.close();
        return;
      }
      try {
        const buf = await inflight[0];
        if (released) return;
        inflight.shift();
        launch();
        controller.enqueue(buf);
      } catch (err) {
        release();
        controller.error(err);
      }
    },
    cancel() {
      release();
    },
  });

  const out = makeOut(total);
  body.pipeTo(out.writable).catch(() => {});
  return out.readable;
}

import { canServe } from '../archives/entries.js';
import { buildIndex } from '../archives/index.js';
import { nameFromUrl, orderParts } from '../archives/parts.js';
import { sign } from '../auth/signatures.js';
import {
  LINK_LIFETIME_HOURS,
  LINK_MODE,
  MAX_BOT_FILES,
  MAX_LINKS_PER_MESSAGE,
  MAX_MESSAGE_CHARS,
} from '../config.js';
import { baseName, downloadPath, formatSize } from '../http/file-links.js';
import { dumpRequest, dumper } from './dump.js';
import { escapeHtml } from './format.js';

export async function getLinkMode(env) {
  try {
    if (env.USERS) {
      const v = await env.USERS.get('cfg:linkmode');
      if (v === 'each' || v === 'together') return v;
    }
  } catch (_) {}
  return LINK_MODE === 'each' ? 'each' : 'together';
}

export async function sendLinks(reply, links, env, url, ctx, uid, opts) {
  opts = opts || {};
  if (opts.separate && links.length > 1) {
    const dump = dumper(env);
    if (dump)
      await dumpRequest(dump, opts.who || String(uid), opts.where || 'Private chat', links).catch(
        (e) => console.log('dump', e.message),
      );
    for (const l of links) {
      try {
        await sendLinksOne(
          reply,
          [l],
          env,
          url,
          ctx,
          uid,
          Object.assign({}, opts, { skipDump: true }),
        );
      } catch (e) {
        console.log('sendLinks', e.message);
        await reply('Could not process ' + escapeHtml(l) + ': ' + escapeHtml(e.message), true);
      }
    }
    return;
  }
  return sendLinksOne(reply, links, env, url, ctx, uid, opts);
}

async function sendLinksOne(reply, links, env, url, ctx, uid, opts) {
  opts = opts || {};
  const hours = opts.hours || LINK_LIFETIME_HOURS;
  const dump = dumper(env);
  if (dump && !opts.skipDump)
    await dumpRequest(dump, opts.who || String(uid), opts.where || 'Private chat', links).catch(
      (e) => console.log('dump', e.message),
    );
  try {
    links = await orderParts(links);
  } catch (e) {
    console.log('orderParts', e.message);
  }
  if (links.length > 1) {
    await reply(
      'Order of the parts:\n' +
        links.map((l, i) => i + 1 + '. ' + escapeHtml(nameFromUrl(l) || l)).join('\n'),
      true,
    );
  }
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  const sp = new URLSearchParams();
  links.forEach((l) => sp.append('p', l));
  sp.set('u', uid);
  sp.set('exp', String(exp));
  sp.set('sig', await sign(env, links, exp, uid));
  const query = sp.toString();

  const player =
    '<a href="' +
    escapeHtml(url.origin + '/?' + query) +
    '">▶ Open player</a> (links valid for ' +
    hours +
    ' hours)';

  let files,
    skipped = 0,
    truncated = false;
  try {
    const index = await buildIndex(links, ctx);
    const { entries } = index;
    files = [...entries].filter(([, en]) => canServe(en));
    skipped = entries.size - files.length;
    truncated = index.truncated;
  } catch (e) {
    await reply(player + '\n\nCould not scan the archive: ' + escapeHtml(e.message), true);
    return;
  }
  if (!files.length) {
    await reply(
      'No downloadable files found. They may be compressed, password protected or missing a part. Pack them in store mode: zip -0, 7z a -mx0, rar a -m0, or plain tar.' +
        (truncated
          ? '\n\nThe scan also stopped early (request limit of the free Cloudflare plan).'
          : ''),
    );
    return;
  }

  const items = files.slice(0, MAX_BOT_FILES).map(([name, en], i) => {
    const label = baseName(name),
      size = formatSize(en.size);
    return {
      vis: (i + 1 + '. ⬇ ' + label + ' (' + size + ')').length,
      html:
        i +
        1 +
        '. <a href="' +
        escapeHtml(url.origin + downloadPath(name, query)) +
        '">⬇ ' +
        escapeHtml(label) +
        '</a> (' +
        size +
        ')',
    };
  });
  if (files.length > MAX_BOT_FILES) {
    const more = '…and ' + (files.length - MAX_BOT_FILES) + ' more in the player.';
    items.push({ vis: more.length, html: more });
  }

  const notes = [];
  if (skipped)
    notes.push(skipped + ' file(s) left out: compressed, password protected or incomplete.');
  if (truncated)
    notes.push(
      'The list is not complete: the scan reached the request limit. Use fewer files per archive, or zip / 7z, or the Workers Paid plan.',
    );
  for (const n of notes) items.push({ vis: n.length + 3, html: '⚠ ' + n });

  const perMessage = (await getLinkMode(env)) === 'each' ? 1 : MAX_LINKS_PER_MESSAGE;
  const batches = [];
  let cur = [],
    len = 0;
  for (const it of items) {
    if (cur.length && (len + 2 + it.vis > MAX_MESSAGE_CHARS || cur.length >= perMessage)) {
      batches.push(cur);
      cur = [];
      len = 0;
    }
    len += it.vis + (cur.length ? 2 : 0);
    cur.push(it.html);
  }
  if (cur.length) batches.push(cur);

  await reply(player, true);
  for (const batch of batches) await sendBatch(reply, batch);
  if (dump) {
    try {
      await dump('📤 <b>Links generated</b> for ' + (opts.who || uid) + '\n\n' + player, true);
      for (const batch of batches) await sendBatch(dump, batch);
    } catch (e) {
      console.log('dump', e.message);
    }
  }
}

async function sendBatch(reply, lines) {
  const ok = await reply(lines.join('\n\n'), true);
  if (ok !== false || lines.length < 2) return;
  const mid = lines.length >> 1;
  await sendBatch(reply, lines.slice(0, mid));
  await sendBatch(reply, lines.slice(mid));
}

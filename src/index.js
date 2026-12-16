import { ArchiveRoom } from './catalog.js';
import { BotDesk, checkTicket, attachArchive } from './access.js';
import { botToken, MAX_LINKS, room, release } from './config.js';
import { webhook } from './telegram.js';
import { botName, monitorWebhook, webhookDesk } from './webhook.js';
import { serve, playlist } from './media.js';
import { Problem, publicIssue, sourceUrl } from './util.js';
import { home, library, errorPage } from './web/pages.js';

export { ArchiveRoom, BotDesk };
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const pageHeaders = {
  ...privateHeaders,
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; media-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const archivePages = new Set(['/', '/archive', '/movi']);
const page = (req, html, status = 200) =>
  new Response(req.method === 'HEAD' ? null : html, { status, headers: pageHeaders });
const json = (req, data, status = 200) =>
  new Response(req.method === 'HEAD' ? null : JSON.stringify(data), {
    status,
    headers: { ...privateHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
const plans = new Map();
let nextMonitorCheck = 0;
function checkMonitorOnVisit(env, ctx, origin) {
  if (origin !== env.WEBHOOK_ORIGIN || Date.now() < nextMonitorCheck) return;
  nextMonitorCheck = Date.now() + 60_000;
  ctx.waitUntil(
    monitorWebhook(env).catch(() => {
      nextMonitorCheck = 0;
      console.warn('webhook_monitor_unavailable');
    }),
  );
}
function fromResult(data) {
  if (data?.error) throw new Problem(data.status || 503, data.error);
  return data;
}
async function archivePage(stub, offset = 0, search = '') {
  const result = fromResult(await stub.page(offset, search));
  // Count describes the entire archive, even when a search has no matches.
  if (result.count) return result;
  if (result.partial)
    throw new Problem(
      422,
      'No readable files were found before the scan limit. Try a smaller archive.',
    );
  if (result.skipped)
    throw new Problem(
      422,
      'No files can be opened. Include every part and use an unencrypted archive in Store mode or a plain TAR.',
    );
  throw new Problem(422, 'This archive is empty. Try another link.');
}

async function readParts(req, origin) {
  const sender = req.headers.get('Origin');
  if (sender && sender !== origin) throw new Problem(403, 'Open the archive from this site.');
  if (
    !req.body ||
    req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    throw new Problem(415, 'Send the archive links as JSON.');
  const decoder = new TextDecoder();
  let body = '',
    size = 0;
  for await (const chunk of req.body) {
    size += chunk.byteLength;
    if (size > 96 * 1024) throw new Problem(413, 'The archive links are too long.');
    body += decoder.decode(chunk, { stream: true });
  }
  let parts;
  try {
    parts = JSON.parse(body + decoder.decode()).parts;
  } catch {
    throw new Problem(400, 'Check the archive links and try again.');
  }
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > MAX_LINKS)
    throw new Problem(400, 'Use between 1 and ' + MAX_LINKS + ' links for one archive.');
  const links = parts.map((value) => {
    if (typeof value !== 'string' || /\s/.test(value))
      throw new Problem(400, 'Enter one direct download link per part.');
    return sourceUrl(value);
  });
  if (new Set(links).size !== links.length)
    throw new Problem(400, 'Each part needs a different link.');
  return links;
}

async function route(req, env, ctx, url) {
  const path = url.pathname,
    p = url.searchParams;
  if (path === '/telegram/activate') {
    if (url.origin !== env.WEBHOOK_ORIGIN || release(env) === 'local')
      return new Response(null, { status: 404, headers: privateHeaders });
    if (req.method !== 'POST')
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    await monitorWebhook(env);
    return json(req, { monitoring: true });
  }
  if (path === '/telegram') {
    if (!env.WEBHOOK_ORIGIN || url.origin !== env.WEBHOOK_ORIGIN)
      return new Response(null, { status: 404, headers: privateHeaders });
    if (req.method === 'HEAD')
      return new Response(null, {
        status: 204,
        headers: { ...privateHeaders, 'CF-Stream-Version': release(env) },
      });
    if (req.method === 'GET') return json(req, await webhookDesk(env).webhookStatus());
    if (req.method === 'POST') return webhook(req, env, ctx);
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  if (path === '/open') {
    if (req.method !== 'POST')
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const parts = await readParts(req, url.origin);
    const archive = await attachArchive(env, parts);
    // Surface source errors beside the input, before navigating away.
    await archivePage(archive.stub);
    return json(req, { url: archive.url });
  }
  const isPage = archivePages.has(path);
  const fileAction =
    path === '/video' || path.startsWith('/download/') || path.startsWith('/playlist/');
  if (!isPage && !fileAction && path !== '/connect' && path !== '/list')
    throw new Problem(404, 'This page does not exist. Return home to open an archive.');
  if (!['HEAD', 'GET'].includes(req.method))
    return new Response(null, {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    });
  const hasBot = Boolean(botToken(env));
  if (path === '/' && !p.has('sig') && !p.has('p') && !p.has('k')) {
    checkMonitorOnVisit(env, ctx, url.origin);
    return page(req, home(hasBot));
  }
  if (path === '/connect') {
    checkMonitorOnVisit(env, ctx, url.origin);
    if (!hasBot)
      return page(
        req,
        errorPage('Telegram is offline', 'You can open archive links directly on the website.'),
      );
    let username;
    try {
      username = await botName(env);
    } catch {
      throw new Problem(503, 'The Telegram connection is being set up. Please try again shortly.');
    }
    if (!/^[a-z\d_]{5,32}$/i.test(username || ''))
      throw new Problem(503, 'The Telegram bot is temporarily unavailable.');
    return new Response(null, {
      status: 302,
      headers: { Location: 'https://t.me/' + username, ...privateHeaders },
    });
  }
  await checkTicket(env, p);
  if (isPage) return page(req, library(hasBot));

  const stub = room(env, p.get('v'), p.get('k'));
  if (path === '/list') {
    const offset = Number(p.get('offset') || 0);
    const search = (p.get('search') || '').slice(0, 180);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 8000)
      throw new Problem(400, 'This page number is invalid.');
    return json(req, await archivePage(stub, offset, search));
  }
  const name = p.get('file') || '';
  if (!name || name.length > 4096) throw new Problem(400, 'Choose a file from the archive list.');
  const key = JSON.stringify([release(env), p.get('k'), p.get('v'), name]);
  const cached = plans.get(key);
  const asset =
    cached && cached.until > Date.now() ? cached.asset : fromResult(await stub.locate(name));
  if (!asset) throw new Problem(404, 'This file could not be found in the archive.');
  if (cached?.asset !== asset) {
    if (plans.size >= 96) plans.delete(plans.keys().next().value);
    plans.set(key, { asset, until: Date.now() + 120000 });
  }
  if (path.startsWith('/playlist/')) return playlist(req, url, name);
  try {
    return await serve(req, name, asset, path.startsWith('/download/'), ctx);
  } catch (e) {
    if (e.status === 409) {
      plans.delete(key);
      await stub.invalidate(asset.stamp);
    }
    throw e;
  }
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      return await route(req, env, ctx, url);
    } catch (error) {
      const issue = publicIssue(error);
      if (issue.status >= 500)
        console.warn('request_failed', {
          route: url.pathname.split('/').slice(0, 2).join('/'),
          status: issue.status,
        });
      if (['/list', '/telegram', '/open'].includes(url.pathname))
        return json(req, { error: issue.message }, issue.status);
      if (
        req.headers.get('Accept')?.includes('text/html') ||
        archivePages.has(url.pathname) ||
        url.pathname === '/connect'
      )
        return page(
          req,
          errorPage(
            issue.status === 404
              ? 'Page not found'
              : issue.status === 410
                ? 'Link expired'
                : issue.status === 403
                  ? 'Access unavailable'
                  : 'Could not open this link',
            issue.message,
          ),
          issue.status,
        );
      return new Response(req.method === 'HEAD' ? null : issue.message, {
        status: issue.status,
        headers: privateHeaders,
      });
    }
  },
};

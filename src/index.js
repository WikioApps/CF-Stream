import { ArchiveRoom } from './catalog.js';
import { BotDesk, checkTicket } from './access.js';
import { botToken, desk, room, release } from './config.js';
import { webhook } from './telegram.js';
import { botName } from './bot-api.js';
import { monitorWebhook, webhookDesk } from './webhook.js';
import { serve, playlist } from './media.js';
import { Problem, publicIssue } from './util.js';
import { home, library, errorPage, mark } from './web/pages.js';
import { demoFile, demoList, poster } from './web/demo.js';
import styles from './web/style.css?raw';
import browser from './web/browser.js?raw';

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
const page = (req, html, status = 200, publicPage = false) =>
  new Response(req.method === 'HEAD' ? null : html, {
    status,
    headers: publicPage
      ? { ...pageHeaders, 'Cache-Control': 'public, max-age=120, stale-while-revalidate=600' }
      : pageHeaders,
  });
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
  ctx.waitUntil(monitorWebhook(env).catch(() => {
    nextMonitorCheck = 0;
    console.warn('webhook_monitor_unavailable');
  }));
}
function fromResult(data) {
  if (data?.error) throw new Problem(data.status || 503, data.error);
  return data;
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
        status: 204, headers: { ...privateHeaders, 'CF-Stream-Version': release(env) },
      });
    if (req.method === 'GET') return json(req, await webhookDesk(env).webhookStatus());
    if (req.method === 'POST') return webhook(req, env, ctx);
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  if (!['HEAD', 'GET'].includes(req.method))
    return new Response(null, {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    });
  if (path === '/' && !p.has('sig') && !p.has('p') && !p.has('k')) {
    checkMonitorOnVisit(env, ctx, url.origin);
    return page(req, home(Boolean(botToken(env))));
  }
  if (path === '/connect') {
    checkMonitorOnVisit(env, ctx, url.origin);
    if (!botToken(env))
      return page(req, errorPage('Explore the sample archive',
        'You can play the sample video and download its files while Telegram is being set up.', true));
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
  const assets = {
    '/assets/style.css': ['text/css; charset=utf-8', styles],
    '/assets/browser.js': ['application/javascript; charset=utf-8', browser],
    '/assets/mark.svg': ['image/svg+xml', mark],
  };
  if (Object.hasOwn(assets, path) || path === '/assets/ridge.webp') {
    const [type, body] = assets[path] || ['image/webp', poster()];
    return new Response(req.method === 'HEAD' ? null : body, {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const demo = path === '/demo' || path.startsWith('/demo/'),
    action = demo ? path.slice(5) || '/archive' : path;
  const isPage = ['/', '/archive', '/movi'].includes(action),
    fileAction =
      action === '/video' || action.startsWith('/download/') || action.startsWith('/playlist/');
  if (!isPage && action !== '/list' && !fileAction)
    throw new Problem(
      404,
      'This page does not exist. You can return home or open a new archive from Telegram.',
    );
  let stub;
  if (!demo) {
    await checkTicket(env, p, desk(env));
    stub = room(env, p.get('v'), p.get('k'));
  }
  if (isPage) return page(req, library(demo), 200, demo);
  const offset = Number(p.get('offset') || 0),
    search = (p.get('search') || '').slice(0, 180);
  if (action === '/list') {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 8000)
      throw new Problem(400, 'This page number is invalid.');
    return json(req, demo ? demoList(search) : fromResult(await stub.page(offset, search)));
  }
  const name = p.get('file') || '';
  if (!name || name.length > 4096) throw new Problem(400, 'Choose a file from the archive list.');
  const key = JSON.stringify([release(env), p.get('k'), p.get('v'), name]);
  const cached = plans.get(key);
  const asset = demo
    ? demoFile(name)
    : cached && cached.until > Date.now()
      ? cached.asset
      : fromResult(await stub.locate(name));
  if (!asset) throw new Problem(404, 'This file could not be found in the archive.');
  if (!demo && cached?.asset !== asset) {
    if (plans.size >= 96) plans.delete(plans.keys().next().value);
    plans.set(key, { asset, until: Date.now() + 120000 });
  }
  if (action.startsWith('/playlist/')) return playlist(req, url, name);
  try {
    return await serve(req, name, asset, action.startsWith('/download/'), ctx);
  } catch (e) {
    if (e.status === 409 && stub) {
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
      if (url.pathname.endsWith('/list') || url.pathname === '/telegram')
        return json(req, { error: issue.message }, issue.status);
      if (
        req.headers.get('Accept')?.includes('text/html') ||
        ['/', '/archive', '/connect', '/movi'].includes(url.pathname)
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
            url.pathname === '/connect',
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

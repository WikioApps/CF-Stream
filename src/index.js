import { canServe } from './archives/entries.js';
import { buildIndex } from './archives/index.js';
import { verify } from './auth/signatures.js';
import { baseName, contentDisposition } from './http/file-links.js';
import { MOVI_PAGE, PAGE } from './player/pages.js';
import { serveFile } from './streaming/serve-file.js';
import { canStream } from './telegram/access.js';
import { handleTelegram } from './telegram/webhook.js';

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/telegram' && req.method === 'POST')
        return await handleTelegram(req, env, url, ctx);
      if (req.method !== 'GET' && req.method !== 'HEAD')
        return new Response('Method not allowed', { status: 405 });
      if (url.pathname === '/') {
        return new Response(PAGE, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
            'Referrer-Policy': 'no-referrer',
          },
        });
      }
      if (url.pathname === '/movi') {
        return new Response(MOVI_PAGE, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
            'Referrer-Policy': 'no-referrer',
          },
        });
      }
      const download = url.pathname.startsWith('/download/');
      const playlist = url.pathname.startsWith('/playlist/');
      if (!download && !playlist && url.pathname !== '/list' && url.pathname !== '/video')
        return new Response('Not found', { status: 404 });

      const parts = url.searchParams.getAll('p');
      const exp = url.searchParams.get('exp') || '';
      const sig = url.searchParams.get('sig') || '';
      if (!parts.length || parts.length > 10) return new Response('Invalid link', { status: 400 });
      if (!(Number(exp) > Date.now() / 1000))
        return new Response('This link has expired. Send your links to the bot again.', {
          status: 403,
        });
      const uid = url.searchParams.get('u') || '';
      if (!/^\d{1,20}$/.test(uid)) return new Response('Invalid link', { status: 400 });
      if (!(await verify(env, parts, exp, uid, sig)))
        return new Response('Invalid link', { status: 403 });
      if (!(await canStream(env, uid)))
        return new Response('Access removed. Ask the owner.', { status: 403 });

      const index = await buildIndex(parts, ctx);

      if (url.pathname === '/list') {
        const files = [...index.entries]
          .filter(([, en]) => canServe(en))
          .map(([name, en]) => ({ name, size: en.size }));
        return new Response(JSON.stringify(files), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=300' },
        });
      }

      if (playlist) {
        const fileName = url.searchParams.get('file') || '';
        const en = index.entries.get(fileName);
        if (!en || !canServe(en))
          return new Response('File not found in the archive.', { status: 404 });
        const stream = new URL('/video', url.origin);
        for (const [k, v] of url.searchParams) stream.searchParams.append(k, v);
        const title = baseName(fileName);
        const body = '#EXTM3U\n#EXTINF:-1,' + title + '\n' + stream.href + '\n';
        return new Response(req.method === 'HEAD' ? null : body, {
          headers: {
            'Content-Type': 'audio/x-mpegurl; charset=utf-8',
            'Content-Disposition': contentDisposition(title.replace(/\.[^.]+$/, '') + '.m3u'),
            'Cache-Control': 'private, no-store',
            'Content-Security-Policy': 'sandbox',
          },
        });
      }

      return await serveFile(req, parts, index, url.searchParams.get('file') || '', download, ctx);
    } catch (e) {
      return new Response('Error: ' + e.message, { status: 500 });
    }
  },
};

import { LINK_LIFETIME_HOURS } from '../config.js';

export async function getLimits(env, id) {
  try {
    const v = await env.USERS.get('l:' + id);
    return v ? JSON.parse(v) : {};
  } catch (_) {
    return {};
  }
}

export const limitSummary = (l) =>
  [
    l.links ? 'max ' + l.links + ' links per request' : '',
    l.hours ? 'links work ' + l.hours + ' h' : '',
    l.daily ? l.daily + ' requests per day' : '',
    l.hosts && l.hosts.length ? 'only hosts: ' + l.hosts.join(', ') : '',
  ]
    .filter(Boolean)
    .join(', ') || 'no limits';

export async function checkLimits(env, scopes, links) {
  let maxLinks = 10,
    hours = LINK_LIFETIME_HOURS;
  const bumps = [];
  const day = new Date().toISOString().slice(0, 10);
  for (const s of scopes) {
    const lim = s.lim || {};
    if (lim.links) maxLinks = Math.min(maxLinks, lim.links);
    if (lim.hours) hours = Math.min(hours, lim.hours);
    if (lim.hosts && lim.hosts.length) {
      for (const l of links) {
        let h = '';
        try {
          h = new URL(l).hostname.toLowerCase();
        } catch (_) {}
        if (!lim.hosts.some((x) => h === x || h.endsWith('.' + x))) {
          return {
            ok: false,
            msg:
              s.label + ' can only use links from: ' + lim.hosts.join(', ') + '\nNot allowed: ' + h,
          };
        }
      }
    }
    if (lim.daily) {
      const key = 'q:' + s.id + ':' + day;
      const n = Number(await env.USERS.get(key)) || 0;
      if (n >= lim.daily)
        return {
          ok: false,
          msg:
            s.label +
            ' reached the daily limit of ' +
            lim.daily +
            ' requests. Try again tomorrow (UTC).',
        };
      bumps.push([key, n + 1]);
    }
  }
  if (links.length > maxLinks)
    return { ok: false, msg: 'Too many links in one request. Your limit is ' + maxLinks + '.' };
  return { ok: true, hours, bumps };
}

export const commitLimits = (env, bumps) =>
  Promise.all(
    bumps.map(([k, v]) => env.USERS.put(k, String(v), { expirationTtl: 172800 }).catch(() => {})),
  );

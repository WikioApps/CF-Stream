import { DurableObject } from 'cloudflare:workers';
import { botToken, owners, CACHE_DAYS, DAY, LINK_HOURS, MAX_LINKS, release } from './config.js';
import { enc, hex, Problem } from './util.js';
import { reconcileWebhook } from './webhook.js';

const webhookInterval = 5 * 60_000;

export class BotDesk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS account(id TEXT PRIMARY KEY, label TEXT DEFAULT '', status TEXT DEFAULT '', policy TEXT DEFAULT '{}')",
    );
    this.sql.exec('CREATE TABLE IF NOT EXISTS setting(name TEXT PRIMARY KEY,value TEXT)');
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS receipt(id TEXT PRIMARY KEY, expires INTEGER, done INTEGER DEFAULT 0)',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS quota(day TEXT, id TEXT, amount INTEGER, PRIMARY KEY(day,id))',
    );
    this.sql.exec("INSERT OR IGNORE INTO setting VALUES('generation',?)", crypto.randomUUID());
  }
  value(name) {
    return this.sql.exec('SELECT value FROM setting WHERE name=?', name).toArray()[0]?.value;
  }
  set(name, value) {
    this.sql.exec('INSERT OR REPLACE INTO setting VALUES(?,?)', name, value);
  }
  async startWebhookMonitor() {
    if (!this.value('webhook-monitor')) this.set('webhook-monitor', '1');
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + webhookInterval);
    this.ctx.waitUntil(reconcileWebhook(this.env, this));
  }
  async webhookStatus() {
    const state = JSON.parse(this.value('webhook') || '{}');
    const status = !botToken(this.env) ? 'waiting_for_token'
      : state.version === release(this.env) ? state.status : 'pending';
    return { status, monitoring: (await this.ctx.storage.getAlarm()) !== null };
  }
  profile(id) {
    return (
      this.sql.exec('SELECT * FROM account WHERE id=?', String(id)).toArray()[0] || {
        id: String(id),
        status: '',
        policy: '{}',
      }
    );
  }
  context(uid, gid = '') {
    const owner = owners(this.env).includes(uid),
      user = this.profile(uid),
      group = gid ? this.profile(gid) : null;
    return {
      owner,
      blocked: (!owner && user.status === 'blocked') || group?.status === 'blocked',
      allowed:
        (!gid || group.status === 'allowed') &&
        (owner ||
          (user.status !== 'blocked' && (gid ? group.status === 'allowed' : user.status === 'allowed'))),
      generation: this.value('generation'),
      mode: this.value('mode') || 'compact',
    };
  }
  decide(id, status, label = '') {
    this.sql.exec(
      "INSERT INTO account(id,label,status) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,label=CASE WHEN excluded.label='' THEN account.label ELSE excluded.label END",
      id,
      label.slice(0, 100),
      status,
    );
  }
  request(id, label) {
    const existing = this.profile(id).status;
    if (existing) return existing;
    this.decide(id, 'pending', label);
    return 'new';
  }
  list(kind, cursor = 0) {
    const groups = kind === 'groups';
    const where = groups
      ? "id LIKE '-%' AND status<>''"
      : kind === 'pending'
        ? "status='pending'"
        : kind === 'limits'
          ? "policy <> '{}'"
          : "id NOT LIKE '-%' AND status=?";
    const args = groups || kind === 'pending' || kind === 'limits' ? [] : [kind];
    return this.sql
      .exec(
        'SELECT id,label,status,policy FROM account WHERE ' + where + ' ORDER BY id LIMIT 11 OFFSET ?',
        ...args,
        cursor,
      )
      .toArray();
  }
  limits(id, changes) {
    const policy = JSON.parse(this.profile(id).policy);
    if (changes === undefined) return policy;
    const next = changes === null ? {} : { ...policy, ...changes };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    this.sql.exec(
      'INSERT INTO account(id,policy) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET policy=excluded.policy',
      id,
      JSON.stringify(next),
    );
    return next;
  }
  grant(uid, gid, links, requestId) {
    const state = this.context(uid, gid);
    if (!state.allowed) return { error: 'Access has changed. Ask the owner to approve this chat.' };
    const policies = (state.owner ? [] : [uid, gid].filter(Boolean)).map((id) => [id, this.limits(id)]);
    const today = new Date().toISOString().slice(0, 10);
    const hours = Math.min(...policies.map(([, p]) => p.hours).filter(Boolean), CACHE_DAYS * 24);
    for (const [id, p] of policies) {
      if (links.length > (p.links || MAX_LINKS))
        return { error: 'This chat accepts up to ' + p.links + ' links per request.' };
      if (
        p.hosts &&
        links.some(
          (l) =>
            !p.hosts.some((h) => new URL(l).hostname === h || new URL(l).hostname.endsWith('.' + h)),
        )
      )
        return { error: 'Allowed source hosts for this chat: ' + p.hosts.join(', ') + '.' };
      const used =
        this.sql.exec('SELECT amount FROM quota WHERE day=? AND id=?', today, id).toArray()[0]?.amount ||
        0;
      if (p.daily && used >= p.daily && this.value('grant:' + requestId) === undefined)
        return { error: 'The daily limit has been reached. It resets at midnight UTC.' };
    }
    if (policies.some(([, p]) => p.daily) && !this.value('grant:' + requestId)) {
      this.ctx.storage.transactionSync(() => {
        for (const [id, p] of policies)
          if (p.daily)
            this.sql.exec(
              'INSERT INTO quota VALUES(?,?,1) ON CONFLICT(day,id) DO UPDATE SET amount=amount+1',
              today,
              id,
            );
        this.set('grant:' + requestId, today);
      });
    }
    return { ...state, hours: policies.some(([, p]) => p.hours) ? hours : LINK_HOURS };
  }
  async claim(id) {
    const now = Date.now(),
      previous = this.sql.exec('SELECT expires,done FROM receipt WHERE id=?', id).toArray()[0];
    if (previous && previous.expires > now) return previous.done ? 'done' : 'pending';
    this.sql.exec('INSERT OR REPLACE INTO receipt(id,expires) VALUES(?,?)', id, now + 45000);
    const last = Number(this.value('active') || 0);
    if (now - last > DAY) {
      this.set('active', String(now));
      await this.ctx.storage.setAlarm(now + DAY);
    }
    return 'new';
  }
  finish(id) {
    this.sql.exec('UPDATE receipt SET expires=?, done=1 WHERE id=?', Date.now() + 2 * DAY, id);
  }
  retry(id) {
    this.sql.exec('DELETE FROM receipt WHERE id=?', id);
  }
  reset(expected) {
    if (this.value('generation') !== expected) return false;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM account');
      this.sql.exec('DELETE FROM quota');
      this.sql.exec("DELETE FROM setting WHERE name NOT IN ('active','generation')");
      this.set('generation', crypto.randomUUID());
    });
    return true;
  }
  async alarm() {
    if (this.value('webhook-monitor')) {
      await this.ctx.storage.setAlarm(Date.now() + webhookInterval);
      await reconcileWebhook(this.env, this);
      return;
    }
    if (Date.now() - Number(this.value('active') || 0) > (CACHE_DAYS + 1) * DAY) {
      this.reset(this.value('generation'));
      this.sql.exec('DELETE FROM receipt');
      this.sql.exec("DELETE FROM setting WHERE name='active'");
      return;
    }
    this.sql.exec('DELETE FROM receipt WHERE expires<=?', Date.now());
    const today = new Date().toISOString().slice(0, 10);
    this.sql.exec('DELETE FROM quota WHERE day<?', today);
    this.sql.exec("DELETE FROM setting WHERE name LIKE 'grant:%' AND value<?", today);
    await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}

let secretKey, keyMaterial;
function key(env) {
  if (!botToken(env))
    throw new Problem(503, 'The bot is still being configured. Please contact the owner.');
  const material = (env.SECRET || 'cf-stream/archive/v1') + '\n' + botToken(env);
  if (material !== keyMaterial) {
    keyMaterial = material;
    secretKey = crypto.subtle.importKey(
      'raw',
      enc.encode(material),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    );
  }
  return secretKey;
}
const payload = (env, p) =>
  enc.encode(
    JSON.stringify([
      'cf-stream/2',
      release(env),
      ...['k', 'u', 'g', 'v', 'exp'].map((k) => p.get(k) || ''),
    ]),
  );
export async function ticket(env, parts, uid, gid, state) {
  const k = hex(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(parts))));
  const p = new URLSearchParams({
    k,
    u: uid,
    v: state.generation,
    exp: String(Math.floor(Date.now() / 1000) + state.hours * 3600),
  });
  if (gid) p.set('g', gid);
  p.set('sig', hex(await crypto.subtle.sign('HMAC', await key(env), payload(env, p))));
  return p;
}
export async function checkTicket(env, p, desk) {
  const val = (k) => p.get(k) || '';
  if (
    !/^[a-f0-9]{64}$/.test(val('k')) ||
    !/^\d{1,20}$/.test(val('u')) ||
    (val('g') && !/^-\d{1,20}$/.test(val('g'))) ||
    !/^[0-9a-f-]{36}$/.test(val('v')) ||
    !/^\d{1,12}$/.test(val('exp')) ||
    !/^[0-9a-f]{64}$/.test(val('sig'))
  )
    throw new Problem(
      410,
      'This archive link is incomplete or belongs to an earlier release. Request a new link in Telegram.',
    );
  const sig = Uint8Array.from(val('sig').match(/../g), (x) => parseInt(x, 16));
  if (!(await crypto.subtle.verify('HMAC', await key(env), sig, payload(env, p))))
    throw new Problem(403, 'This archive link is no longer valid. Open the latest link from Telegram.');
  if (Number(val('exp')) <= Date.now() / 1000)
    throw new Problem(410, 'This link has expired. Send the source to the bot for a new one.');
  const state = await desk.context(val('u'), val('g'));
  if (!state.allowed || state.generation !== val('v'))
    throw new Problem(403, 'Access to this archive has ended. Contact the bot owner.');
}

import { DurableObject } from 'cloudflare:workers';
import { botToken, DAY, desk, LINK_HOURS, release, room } from './config.js';
import { enc, hex, Problem } from './util.js';
import { reconcileWebhook } from './webhook.js';

const webhookInterval = 5 * 60_000;

// The monitor has a stable name. Receipts and signing keys belong to a single release.
export class BotDesk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS setting(name TEXT PRIMARY KEY,value TEXT)');
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS receipt(id TEXT PRIMARY KEY, expires INTEGER, done INTEGER DEFAULT 0)',
    );
  }
  value(name) {
    return this.sql.exec('SELECT value FROM setting WHERE name=?', name).toArray()[0]?.value;
  }
  set(name, value) {
    this.sql.exec('INSERT OR REPLACE INTO setting VALUES(?,?)', name, value);
  }
  signingKey() {
    const current = this.value('signing-key');
    if (current) return current;
    const key = hex(crypto.getRandomValues(new Uint8Array(32)));
    this.set('signing-key', key);
    return key;
  }
  async startWebhookMonitor() {
    if (!this.value('webhook-monitor')) this.set('webhook-monitor', '1');
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + webhookInterval);
    this.ctx.waitUntil(reconcileWebhook(this.env, this));
  }
  async webhookStatus() {
    const state = JSON.parse(this.value('webhook') || '{}');
    const status = !botToken(this.env)
      ? 'waiting_for_token'
      : state.version === release(this.env)
        ? state.status
        : 'pending';
    return { status, monitoring: (await this.ctx.storage.getAlarm()) !== null };
  }
  async claim(id) {
    const now = Date.now();
    const previous = this.sql.exec('SELECT expires,done FROM receipt WHERE id=?', id).toArray()[0];
    if (previous && previous.expires > now) return previous.done ? 'done' : 'pending';
    this.sql.exec('INSERT OR REPLACE INTO receipt(id,expires) VALUES(?,?)', id, now + 45000);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + DAY);
    return 'new';
  }
  finish(id) {
    this.sql.exec('UPDATE receipt SET expires=?, done=1 WHERE id=?', Date.now() + 2 * DAY, id);
  }
  retry(id) {
    this.sql.exec('DELETE FROM receipt WHERE id=?', id);
  }
  async alarm() {
    if (this.value('webhook-monitor')) {
      await this.ctx.storage.setAlarm(Date.now() + webhookInterval);
      await reconcileWebhook(this.env, this);
      return;
    }
    this.sql.exec('DELETE FROM receipt WHERE expires<=?', Date.now());
    if (this.sql.exec('SELECT 1 FROM receipt LIMIT 1').toArray().length)
      await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}

// Cache only the resolved CryptoKey. A request must never wait on another request's RPC.
let cached;
async function signingKey(env) {
  const version = release(env);
  if (cached?.version === version) return cached.key;
  const material = await desk(env).signingKey();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(material),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  cached = { version, key };
  return key;
}
const payload = (p) => enc.encode(JSON.stringify(['link', p.get('v'), p.get('k'), p.get('exp')]));

export async function attachArchive(env, parts) {
  const key = await signingKey(env);
  const id = hex(await crypto.subtle.sign('HMAC', key, enc.encode(JSON.stringify(parts))));
  const p = new URLSearchParams({
    k: id,
    v: '3',
    exp: String(Math.floor(Date.now() / 1000) + LINK_HOURS * 3600),
  });
  p.set('sig', hex(await crypto.subtle.sign('HMAC', key, payload(p))));
  const stub = room(env, p.get('v'), id);
  const expires = Number(p.get('exp'));
  await stub.attach(parts, expires * 1000);
  return { stub, expires, url: '/archive?' + p };
}
export async function checkTicket(env, p) {
  if (
    p.get('v') !== '3' ||
    !/^\d{1,12}$/.test(p.get('exp')) ||
    !/^[a-f0-9]{64}$/.test(p.get('k')) ||
    !/^[a-f0-9]{64}$/.test(p.get('sig'))
  )
    throw new Problem(410, 'This link is incomplete or outdated. Open the original archive again.');
  if (Number(p.get('exp')) <= Date.now() / 1000)
    throw new Problem(410, 'Open the original archive again to get a fresh link.');
  const signature = Uint8Array.from(p.get('sig').match(/../g), (x) => parseInt(x, 16));
  if (!(await crypto.subtle.verify('HMAC', await signingKey(env), signature, payload(p))))
    throw new Problem(403, 'This archive link is invalid. Open the original archive again.');
}

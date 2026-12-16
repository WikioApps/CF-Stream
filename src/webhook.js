import { telegram } from './bot-api.js';
import { botToken, DAY, release } from './config.js';
import { enc, hex } from './util.js';

const updates = ['message', 'callback_query', 'my_chat_member'];
const minute = 60_000;
const digest = async (values) =>
  hex(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(values))));

export function webhookUrl(origin) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/')
    throw new Error('Use the public HTTPS origin of the Worker.');
  return url.origin + '/telegram';
}

export async function webhookSecret(env) {
  const token = botToken(env);
  if (!token) return null;
  if (typeof env.SECRET === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(env.SECRET)) return env.SECRET;
  return digest(['cf-stream/webhook/v1', token, env.SECRET || '']);
}

function matches(info, url) {
  return (
    info.url === url && info.allowed_updates?.length === updates.length &&
    updates.every((type) => info.allowed_updates.includes(type))
  );
}

export async function registerWebhook(env, url) {
  await telegram(env, 'setWebhook', {
    url,
    secret_token: await webhookSecret(env),
    allowed_updates: updates,
    drop_pending_updates: false,
  });
  const info = await telegram(env, 'getWebhookInfo', {});
  if (!matches(info, url)) throw new Error('Telegram did not confirm the webhook settings.');
  return info;
}

export const webhookDesk = (env) => env.DESK.getByName('telegram-webhook');

export async function syncWebhook(env) {
  if (!botToken(env) || !env.WEBHOOK_ORIGIN || release(env) === 'local') return;
  return webhookDesk(env).syncWebhook();
}

export async function reconcileWebhook(env, store) {
  const token = botToken(env);
  const version = release(env);
  if (!token || !env.WEBHOOK_ORIGIN || version === 'local') return;
  const url = webhookUrl(env.WEBHOOK_ORIGIN);
  const key = await digest(['cf-stream/registration/v1', version, url, token, env.SECRET || '']);
  const previous = JSON.parse(store.value('webhook') || '{}');
  const now = Date.now();
  if (previous.key === key && previous.next > now) return;
  const registered = previous.key === key && previous.status === 'registered';
  const save = (next, status) =>
    store.set('webhook', JSON.stringify({ key, version, status, next }));
  // Reserve the attempt before network I/O so a cron tick and a visitor share one registration.
  save(now + minute, 'checking');
  try {
    const endpoint = await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (endpoint.status !== 204 || endpoint.headers.get('CF-Stream-Version') !== version) {
      save(now + minute, 'waiting_for_live_version');
      console.warn('webhook_release_not_serving');
      return;
    }
    const info = await telegram(env, 'getWebhookInfo', {});
    if (info.url && info.url !== url) {
      save(now + 6 * 60 * minute, 'connected_elsewhere');
      console.warn('webhook_in_use_elsewhere');
      return;
    }
    // Telegram does not return the registered secret. Apply it once on each configuration change.
    if (!registered || !matches(info, url)) await registerWebhook(env, url);
    save(now + DAY, 'registered');
  } catch (error) {
    const wait = Number(error.wait) || 0;
    save(now + Math.max(5 * minute, wait * 1000), 'retrying');
    console.warn('webhook_registration_failed', Number(error.status) || 0);
  }
}

import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { botToken } from '../src/config.js';
import { registerWebhook, webhookUrl } from '../src/webhook.js';

// Production builds never need the bot token. Registration happens inside the live Worker.
async function activate() {
  const file = '.cloudflare/output/v1/workers/default/worker.config.json';
  const config = JSON.parse(await readFile(file, 'utf8'));
  const origin = config.env?.WEBHOOK_ORIGIN?.value;
  if (!origin) return;
  const endpoint = webhookUrl(origin);
  for (const wait of [0, 2000, 4000, 8000]) {
    if (wait) await delay(wait);
    try {
      const response = await fetch(endpoint + '/activate', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (response.ok && (await response.json()).monitoring === true) {
        console.log('Telegram monitor started at ' + endpoint);
        return;
      }
    } catch {
      // A new workers.dev route can take a moment to become reachable.
    }
  }
  console.warn('Website deployed. Visit the live homepage to start the optional Telegram monitor.');
}

try {
  const arg = process.argv[2];
  if (arg === '--activate') await activate();
  else {
    if (!botToken(process.env) || !arg)
      throw new Error('Set TELEGRAM_TOKEN and pass the public HTTPS origin of your Worker.');
    const url = webhookUrl(arg);
    const info = await registerWebhook(process.env, url);
    console.log('Webhook registered at ' + url + '\nPending updates: ' + info.pending_update_count);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

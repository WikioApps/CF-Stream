import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const config = JSON.parse(await readFile('.cloudflare/output/v1/workers/default/worker.config.json', 'utf8'));
const origin = config.env?.WEBHOOK_ORIGIN?.value;

if (origin) {
  const endpoint = new URL('/telegram/activate', origin);
  if (endpoint.protocol !== 'https:') throw new Error('The production address must use HTTPS.');
  let armed = false;
  for (const wait of [0, 2000, 4000, 8000, 15000]) {
    if (wait) await delay(wait);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
      });
      if (response.ok && (await response.json()).monitoring === true) {
        armed = true;
        break;
      }
    } catch {
      // A newly enabled workers.dev address can take a moment to start serving the release.
    }
  }
  if (armed) console.log('Telegram monitor started. Status: ' + origin + '/telegram');
  else {
    console.error('The Worker was uploaded, but its Telegram monitor could not be reached at ' + origin +
      '. Open the live homepage to start it, or run node scripts/activate.mjs again.');
    process.exitCode = 1;
  }
}

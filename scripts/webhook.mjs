import { botToken } from '../src/config.js';
import { registerWebhook, webhookUrl } from '../src/webhook.js';

try {
  if (!botToken(process.env) || !process.argv[2])
    throw new Error('Set TELEGRAM_TOKEN and pass the public HTTPS origin of your Worker.');
  const url = webhookUrl(process.argv[2]);
  const info = await registerWebhook(process.env, url);
  console.log('Webhook registered at ' + url + '\nPending updates: ' + info.pending_update_count);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

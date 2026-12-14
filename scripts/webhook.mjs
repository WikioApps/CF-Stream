const base = process.argv[2];
const token = process.env.TELEGRAM_TOKEN || process.env.BOT_TOKEN;
if (!base || !token || !process.env.SECRET) {
  console.error(
    'Set TELEGRAM_TOKEN and SECRET in .dev.vars or your environment, then run npm run webhook -- https://your-worker.workers.dev',
  );
  process.exitCode = 1;
} else {
  try {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw Error('Enter the public HTTPS address of your Worker.');
    url.pathname = '/telegram';
    const api = async (method, body) => {
      const r = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });
      const j = await r.json().catch(() => ({}));
      if (!j.ok)
        throw Error(
          'Telegram rejected ' +
            method +
            ' (HTTP ' +
            r.status +
            '). Check the bot token and webhook address.',
        );
      return j.result;
    };
    const allowed = ['message', 'callback_query', 'my_chat_member'];
    await api('setWebhook', {
      url: url.href,
      secret_token: process.env.SECRET,
      allowed_updates: allowed,
      drop_pending_updates: false,
    });
    const info = await api('getWebhookInfo', {});
    if (info.url !== url.href || allowed.some((k) => !info.allowed_updates?.includes(k)))
      throw Error('Telegram returned different webhook settings. Run the command again.');
    console.log('Webhook registered at ' + url.href + '\nPending updates: ' + info.pending_update_count);
    if (info.last_error_message) console.log('Last delivery report: ' + info.last_error_message);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}

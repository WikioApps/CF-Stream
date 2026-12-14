export async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) console.log('Telegram error', method, r.status, await r.text());
  return r;
}

export async function tgJson(env, method, body) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) console.log('Telegram error', method, r.status, j.description);
    return j;
  } catch (e) {
    return { ok: false, description: e.message };
  }
}

let BOT_USER = '';

export async function botUsername(env) {
  if (BOT_USER) return BOT_USER;
  const j = await tgJson(env, 'getMe', {});
  if (j.ok && j.result) BOT_USER = j.result.username || '';
  return BOT_USER;
}

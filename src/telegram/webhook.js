import { LINK_LIFETIME_HOURS } from '../config.js';
import { isAllowed, isOwner } from './access.js';
import { ownerCommand } from './admin/commands.js';
import { menuDone, setMenus } from './admin/menus.js';
import { handleCallback, handleStranger } from './approvals.js';
import { sendLinks } from './delivery.js';
import { fullName, userLine } from './format.js';
import { handleGroupMessage } from './group-messages.js';
import { handleMyChatMember } from './groups.js';
import { checkLimits, commitLimits, getLimits } from './limits.js';
import { ZIP_CMDS, ZIP_USAGE, allLinks, validateLinks } from './link-commands.js';

export async function handleTelegram(req, env, url, ctx) {
  if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  const update = await req.json();
  if (update.callback_query) {
    await handleCallback(update.callback_query, env).catch((e) =>
      console.log('callback', e.message),
    );
    return new Response('ok');
  }
  if (update.my_chat_member) {
    await handleMyChatMember(update.my_chat_member, env).catch((e) =>
      console.log('my_chat_member', e.message),
    );
    return new Response('ok');
  }
  const msg = update.message;
  if (!msg || !msg.chat) return new Response('ok');
  if (msg.chat.type !== 'private') {
    await handleGroupMessage(msg, env, url, ctx).catch((e) => console.log('group', e.message));
    return new Response('ok');
  }

  const reply = async (text, html) => {
    const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: msg.chat.id,
        text,
        parse_mode: html ? 'HTML' : undefined,
        disable_web_page_preview: true,
      }),
    });
    if (!r.ok) console.log('Telegram error', r.status, await r.text());
    return r.ok;
  };

  const userId = String(msg.from ? msg.from.id : msg.chat.id);
  const cm = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec((msg.text || '').trim());
  const cmd = cm ? cm[1].toLowerCase() : '';
  if (cmd === 'id') {
    await reply('Your Telegram ID is ' + userId);
    return new Response('ok');
  }
  const owner = isOwner(env, userId);
  if (
    owner &&
    cmd !== 'menu' &&
    (cmd === 'start' || cmd === 'help' || cmd === 'admin' || !menuDone.has(String(msg.chat.id)))
  )
    ctx.waitUntil(setMenus(env, msg.chat.id));
  if (cm && owner && (await ownerCommand(cmd, cm[2] || '', env, reply, msg.chat.id)))
    return new Response('ok');
  if (!(await isAllowed(env, userId, true))) {
    if (cmd === 'start' && (cm[2] || '').trim() === 'g') {
      if (env.USERS && (await env.USERS.get('b:' + userId)) !== null)
        await reply('You have been blocked from using this bot.');
      else
        await reply(
          '✅ Done. Go back to the group and send /zipparts or /zipextracted followed by your links. I will send the download links in the group.\n\nTo also use me directly in this chat, send me any message and I will ask the owner for access.',
        );
      return new Response('ok');
    }
    await handleStranger(msg, userId, env, reply);
    return new Response('ok');
  }

  const mode = ZIP_CMDS[cmd];
  const links = allLinks(msg);
  if (!mode || !links.length) {
    await reply(ZIP_USAGE + (owner ? '\n\nAdmin commands: /help' : ''));
    return new Response('ok');
  }
  if (!(await validateLinks(links, reply))) return new Response('ok');

  let hours = LINK_LIFETIME_HOURS;
  if (!owner) {
    const r = await checkLimits(
      env,
      [{ id: userId, lim: await getLimits(env, userId), label: 'You' }],
      links,
    );
    if (!r.ok) {
      await reply(r.msg);
      return new Response('ok');
    }
    await commitLimits(env, r.bumps);
    hours = r.hours;
  }

  const from = msg.from || {};
  const opts = {
    hours,
    separate: mode === 'each',
    who: userLine(userId, fullName(from), from.username),
    where: 'Private chat',
  };

  ctx.waitUntil(
    sendLinks(reply, links, env, url, ctx, userId, opts).catch((e) =>
      console.log('sendLinks', e.message),
    ),
  );
  return new Response('ok');
}

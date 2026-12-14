import { LINK_LIFETIME_HOURS } from '../config.js';
import { ensureGroupUser, isOwner } from './access.js';
import { botUsername, tg, tgJson } from './api.js';
import { sendLinks } from './delivery.js';
import { escapeHtml, fullName, userLine } from './format.js';
import { ensureGroup, groupWelcome } from './groups.js';
import { checkLimits, commitLimits, getLimits } from './limits.js';
import { ZIP_CMDS, ZIP_USAGE, allLinks, validateLinks } from './link-commands.js';

const GROUP_CMDS = ['zipparts', 'zipextracted', 'zip', 'id', 'start', 'help'];

export async function handleGroupMessage(msg, env, url, ctx) {
  if (!env.USERS) return;
  const chat = msg.chat,
    from = msg.from;
  const text = (msg.text || msg.caption || '').trim();
  const bot = await botUsername(env);
  const cm = /^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(text);
  if (cm && cm[2] && bot && cm[2].toLowerCase() !== bot.toLowerCase()) return;
  const cmd = cm ? cm[1].toLowerCase() : '';
  const mentioned = !!bot && text.toLowerCase().includes('@' + bot.toLowerCase());
  if (!GROUP_CMDS.includes(cmd) && !mentioned) return;
  if (!from || from.is_bot) return;

  const reply = (t, html, extra) =>
    tg(
      env,
      'sendMessage',
      Object.assign(
        {
          chat_id: chat.id,
          text: t,
          parse_mode: html ? 'HTML' : undefined,
          disable_web_page_preview: true,
          reply_to_message_id: msg.message_id,
          allow_sending_without_reply: true,
        },
        extra || {},
      ),
    ).catch(() => {});

  if (cmd === 'id') {
    await reply('Chat ID: ' + chat.id + '\nYour ID: ' + from.id);
    return;
  }
  if (msg.sender_chat) {
    await reply(
      'Anonymous admin messages cannot be used. Turn off "Remain anonymous" or send it from your own account.',
    );
    return;
  }

  const state = await ensureGroup(env, chat, from);
  if (state === 'blocked' || state === 'requested') return;
  if (state === 'pending') {
    await reply("⏳ This group is still waiting for the owner's approval.");
    return;
  }
  if (cmd === 'start' || cmd === 'help') {
    await groupWelcome(env, chat.id);
    return;
  }

  const uid = String(from.id);
  const owner = isOwner(env, uid);
  const mention = '<a href="tg://user?id=' + uid + '">' + escapeHtml(fullName(from)) + '</a>';
  if (!owner && (await env.USERS.get('b:' + uid)) !== null) {
    await reply('You have been blocked from using this bot.');
    return;
  }

  if (!ZIP_CMDS[cmd]) {
    await reply(ZIP_USAGE);
    return;
  }
  const links = allLinks(msg);
  if (!links.length) {
    await reply(ZIP_USAGE);
    return;
  }
  if (!(await validateLinks(links, reply))) return;

  let hours = LINK_LIFETIME_HOURS,
    bumps = [];
  if (!owner) {
    const [ul, gl] = await Promise.all([getLimits(env, uid), getLimits(env, chat.id)]);
    const r = await checkLimits(
      env,
      [
        { id: uid, lim: ul, label: 'You' },
        { id: chat.id, lim: gl, label: 'This group' },
      ],
      links,
    );
    if (!r.ok) {
      await reply(r.msg);
      return;
    }
    hours = r.hours;
    bumps = r.bumps;
  }

  await commitLimits(env, bumps);
  if (!owner) await ensureGroupUser(env, uid, chat.id);
  await reply('⏳ ' + mention + ', preparing your links...', true);

  const groupReply = async (t, html) =>
    (
      await tgJson(env, 'sendMessage', {
        chat_id: chat.id,
        text: t,
        parse_mode: html ? 'HTML' : undefined,
        disable_web_page_preview: true,
        reply_to_message_id: msg.message_id,
        allow_sending_without_reply: true,
      })
    ).ok;
  const opts = {
    hours,
    separate: ZIP_CMDS[cmd] === 'each',
    who: userLine(uid, fullName(from), from.username),
    where: 'Group: ' + escapeHtml(chat.title || 'group') + ' · <code>' + chat.id + '</code>',
  };
  ctx.waitUntil(
    sendLinks(groupReply, links, env, url, ctx, uid, opts).catch((e) =>
      console.log('sendLinks', e.message),
    ),
  );
}

import { MAX_IDS_PER_COMMAND } from '../../config.js';
import { isOwner, listKeys, ownerIds, pendingInfo, setAllowed, setBlocked } from '../access.js';
import { groupAdminCommand } from './groups-and-limits.js';
import { setMenus } from './menus.js';
import { tg, tgJson } from '../api.js';
import { notifyApproved, requestKeyboard } from '../approvals.js';
import { getLinkMode } from '../delivery.js';
import { plainLine, userLine } from '../format.js';
import { groupLine, groupRequestKeyboard } from '../groups.js';

const parseIds = (text) => [...new Set(text.match(/\b\d{5,15}\b/g) || [])];

const ADMIN_HELP = [
  'Admin commands:',
  '/pending - people waiting for your approval',
  '/allow 123456789 - allow one or more users',
  '/block 123456789 - block one or more users',
  '/unblock 123456789 - remove a block (does not allow them)',
  '/list - allowed users',
  '/blocked - blocked users',
  '',
  'Groups:',
  '/groups - allowed, blocked and waiting groups',
  '/allowgroup -100123456789 - allow a group',
  '/blockgroup -100123456789 - block a group',
  '(send /id inside a group to see its ID)',
  '',
  'Limits (owners are never limited):',
  '/limit - list all limits',
  '/limit 123456789 links=3 hours=2 daily=5 hosts=a.com,b.com',
  '/limit -100123456789 daily=20   (a group: starts with -)',
  '/limit 123456789 off   (remove all limits of that user or group)',
  '  links = max links per request, hours = how long links work,',
  '  daily = requests per day (UTC), hosts = only these hosts. Use key=0 to clear one.',
  '',
  '/dump - test the dump channel',
  '/linkmode - how download links are sent: /linkmode together (few messages) or /linkmode each (one message per link)',
  '/menu - refresh the / command menu',
  '/help - show this list',
  '',
  'When someone new starts the bot, you get a message with Allow / Block buttons.',
].join('\n');

const KV_HELP =
  'The users list is not set up yet. In Cloudflare open your worker > Settings > Bindings > Add > KV namespace, and name the variable USERS. Until then only the owners can use the bot.';

const ADMIN_CMDS = [
  'allow',
  'block',
  'unblock',
  'list',
  'blocked',
  'pending',
  'help',
  'admin',
  'menu',
  'groups',
  'allowgroup',
  'blockgroup',
  'limit',
  'dump',
  'linkmode',
];

async function sendList(reply, head, rows) {
  if (!rows.length) {
    await reply(head + ' none');
    return;
  }
  let chunk = head;
  for (const r of rows) {
    const line = plainLine(r.id, r.meta);
    if (chunk.length + line.length + 1 > 3500) {
      await reply(chunk);
      chunk = '';
    }
    chunk += (chunk ? '\n' : '') + line;
  }
  if (chunk) await reply(chunk);
}

export async function ownerCommand(cmd, arg, env, reply, chatId) {
  if (!ADMIN_CMDS.includes(cmd)) return false;
  if (cmd === 'help' || cmd === 'admin') {
    await reply(ADMIN_HELP + (env.USERS ? '' : '\n\n' + KV_HELP));
    return true;
  }
  if (cmd === 'menu') {
    const res = await setMenus(env, chatId);
    await reply(
      res.ok
        ? 'Command menu updated ✅\nNow close this chat and open it again (or restart Telegram), then type / to see the commands.'
        : 'Telegram did not accept the menu: ' + (res.description || 'unknown error'),
    );
    return true;
  }
  if (cmd === 'dump') {
    if (!env.DUMP_CHAT_ID) {
      await reply(
        'The secret DUMP_CHAT_ID is not set. Add it in Cloudflare (Settings > Variables and Secrets): the id of your channel, like -1001234567890. The bot must be an admin of that channel.',
      );
      return true;
    }
    const j = await tgJson(env, 'sendMessage', {
      chat_id: env.DUMP_CHAT_ID,
      text: '✅ Dump channel test. Source links and generated links will appear here.',
    });
    await reply(
      j.ok
        ? 'Dump channel works ✅'
        : 'Could not post to the dump channel: ' +
            (j.description || 'unknown error') +
            '\nCheck the ID and make the bot an admin of the channel.',
    );
    return true;
  }
  if (cmd === 'linkmode') {
    const want = (arg || '').trim().toLowerCase();
    if (!env.USERS) {
      await reply(KV_HELP);
      return true;
    }
    if (want === 'each' || want === 'together') {
      await env.USERS.put('cfg:linkmode', want);
      await reply(
        want === 'each'
          ? 'Done ✅ Every download link now comes in its own message.'
          : 'Done ✅ Download links are now packed into as few messages as possible.',
      );
    } else {
      await reply(
        'Current mode: ' +
          (await getLinkMode(env)) +
          '\n/linkmode together - as few messages as possible\n/linkmode each - one message per download link',
      );
    }
    return true;
  }
  if (!env.USERS) {
    await reply(KV_HELP);
    return true;
  }
  if (['groups', 'allowgroup', 'blockgroup', 'limit'].includes(cmd))
    return await groupAdminCommand(cmd, arg, env, reply, chatId);

  if (cmd === 'list') {
    const owners = ownerIds(env);
    const rows = await listKeys(env, 'u:');
    await reply('Owners (' + owners.length + '): ' + (owners.join(', ') || 'none'));
    await sendList(reply, 'Allowed users (' + rows.length + '):', rows);
    return true;
  }
  if (cmd === 'blocked') {
    const rows = await listKeys(env, 'b:');
    await sendList(reply, 'Blocked users (' + rows.length + '):', rows);
    return true;
  }
  if (cmd === 'pending') {
    const rows = await listKeys(env, 'r:');
    const grows = await listKeys(env, 'gr:');
    if (!rows.length && !grows.length) {
      await reply('No one is waiting for approval.');
      return true;
    }
    for (const r of grows.slice(0, 10)) {
      await tg(env, 'sendMessage', {
        chat_id: chatId,
        text: '🔔 <b>Group waiting for approval</b>\n' + groupLine(r.id, r.meta),
        parse_mode: 'HTML',
        reply_markup: groupRequestKeyboard(r.id),
      });
    }
    for (const r of rows.slice(0, 10)) {
      await tg(env, 'sendMessage', {
        chat_id: chatId,
        text: '🔔 <b>Waiting for approval</b>\n' + userLine(r.id, r.meta.n, r.meta.un),
        parse_mode: 'HTML',
        reply_markup: requestKeyboard(r.id),
      });
    }
    if (rows.length > 10)
      await reply(
        '…and ' + (rows.length - 10) + ' more. Handle these first, then send /pending again.',
      );
    return true;
  }

  const ids = parseIds(arg);
  if (!ids.length) {
    await reply(
      'Send the IDs after the command, one or many (spaces, commas or new lines):\n/' +
        cmd +
        ' 123456789 987654321',
    );
    return true;
  }
  if (ids.length > MAX_IDS_PER_COMMAND) {
    await reply('Please send at most ' + MAX_IDS_PER_COMMAND + ' IDs at a time.');
    return true;
  }
  let done = 0;
  const skipped = [];
  for (const id of ids) {
    if (cmd === 'allow') {
      await setAllowed(env, id, await pendingInfo(env, id));
      await notifyApproved(env, id);
      done++;
    } else if (cmd === 'block') {
      if (isOwner(env, id)) {
        skipped.push(id);
        continue;
      }
      await setBlocked(env, id, await pendingInfo(env, id));
      done++;
    } else {
      await env.USERS.delete('b:' + id);
      done++;
    }
  }
  let text =
    (cmd === 'allow' ? 'Allowed ' : cmd === 'block' ? 'Blocked ' : 'Removed the block for ') +
    done +
    ' ID(s).';
  if (skipped.length)
    text += '\nOwners cannot be blocked here (remove them from ALLOWED_IDS): ' + skipped.join(', ');
  if (cmd === 'block') text += '\nTheir links stop working within a couple of minutes.';
  if (cmd === 'unblock') text += '\nUse /allow to let them back in.';
  await reply(text);
  return true;
}

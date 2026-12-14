import { MAX_IDS_PER_COMMAND } from '../../config.js';
import { isOwner, listKeys } from '../access.js';
import { groupInfo, groupLine, groupWelcome, setGroupAllowed, setGroupBlocked } from '../groups.js';
import { getLimits, limitSummary } from '../limits.js';

const parseGroupIds = (text) => [...new Set(text.match(/-\d{6,20}/g) || [])];

export async function groupAdminCommand(cmd, arg, env, reply, chatId) {
  if (cmd === 'groups') {
    for (const [title, prefix] of [
      ['Allowed groups', 'g:'],
      ['Blocked groups', 'gb:'],
      ['Waiting for approval', 'gr:'],
    ]) {
      const rows = await listKeys(env, prefix);
      let chunk = '<b>' + title + ' (' + rows.length + ')</b>';
      for (const r of rows) {
        const line = groupLine(r.id, r.meta);
        if (chunk.length + line.length + 1 > 3500) {
          await reply(chunk, true);
          chunk = '<b>' + title + '</b>';
        }
        chunk += '\n' + line;
      }
      await reply(chunk, true);
    }
    return true;
  }
  if (cmd === 'allowgroup' || cmd === 'blockgroup') {
    const ids = parseGroupIds(arg);
    if (!ids.length) {
      await reply(
        'Send the group ID after the command. It starts with -100. Send /id inside the group to see it:\n/' +
          cmd +
          ' -100123456789',
      );
      return true;
    }
    if (ids.length > MAX_IDS_PER_COMMAND) {
      await reply('Please send at most ' + MAX_IDS_PER_COMMAND + ' IDs at a time.');
      return true;
    }
    for (const id of ids) {
      const info = await groupInfo(env, id);
      if (cmd === 'allowgroup') {
        await setGroupAllowed(env, id, info);
        await groupWelcome(env, id);
      } else await setGroupBlocked(env, id, info);
    }
    await reply(
      (cmd === 'allowgroup' ? 'Allowed ' : 'Blocked ') +
        ids.length +
        ' group(s).' +
        (cmd === 'blockgroup'
          ? '\nLinks made in those groups stop working within a couple of minutes.'
          : ''),
    );
    return true;
  }

  const toks = arg.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) {
    const rows = await listKeys(env, 'l:');
    if (!rows.length) {
      await reply(
        'No limits are set. Example:\n/limit 123456789 links=3 daily=5\n/limit -100123456789 hours=2',
      );
      return true;
    }
    let chunk = 'Limits:';
    for (const r of rows) {
      const line =
        r.id + (r.id.startsWith('-') ? ' (group)' : ' (user)') + ': ' + limitSummary(r.meta);
      if (chunk.length + line.length + 1 > 3500) {
        await reply(chunk);
        chunk = '';
      }
      chunk += (chunk ? '\n' : '') + line;
    }
    await reply(chunk);
    return true;
  }
  const id = toks.find((t) => /^-?\d{5,20}$/.test(t));
  if (!id) {
    await reply('Start with the user ID or group ID:\n/limit 123456789 links=3 daily=5');
    return true;
  }
  const who = id.startsWith('-') ? 'group' : 'user';
  if (who === 'user' && isOwner(env, id)) {
    await reply('Owners have no limits.');
    return true;
  }
  let lim = await getLimits(env, id);
  let changed = false;
  for (const t of toks) {
    if (t === id) continue;
    if (/^(off|clear|reset|none)$/i.test(t)) {
      lim = {};
      changed = true;
      continue;
    }
    const m = /^(links|hours|daily|hosts)=(.*)$/i.exec(t);
    if (!m) {
      await reply('I did not understand: ' + t + '\nUse links=, hours=, daily=, hosts= or off.');
      return true;
    }
    const key = m[1].toLowerCase(),
      val = m[2].trim().toLowerCase();
    changed = true;
    if (!val || val === '0' || val === 'off' || val === 'none') {
      delete lim[key];
      continue;
    }
    if (key === 'hosts') {
      const hosts = [
        ...new Set(
          val
            .split(',')
            .map((h) => h.trim())
            .filter(Boolean),
        ),
      ];
      if (
        !hosts.length ||
        hosts.length > 10 ||
        hosts.some((h) => !/^[a-z0-9.-]+$/.test(h)) ||
        hosts.join(',').length > 300
      ) {
        await reply(
          'hosts must be up to 10 host names separated by commas, like hosts=files.example.com,cdn.example.org',
        );
        return true;
      }
      lim.hosts = hosts;
      continue;
    }
    const n = Number(val),
      max = { links: 10, hours: 720, daily: 10000 }[key];
    if (!Number.isInteger(n) || n < 1 || n > max) {
      await reply(key + ' must be a whole number from 1 to ' + max + ' (or 0 to remove it).');
      return true;
    }
    lim[key] = n;
  }
  if (changed) {
    if (Object.keys(lim).length)
      await env.USERS.put('l:' + id, JSON.stringify(lim), { metadata: lim });
    else await env.USERS.delete('l:' + id);
  }
  await reply(
    'Limits for ' +
      who +
      ' ' +
      id +
      ': ' +
      limitSummary(lim) +
      (changed ? '\nSaved. It takes up to a minute to apply everywhere.' : ''),
  );
  return true;
}

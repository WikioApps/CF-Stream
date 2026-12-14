import { CACHE_DAYS, owners } from './config.js';
import { accessHelp, button, edit, menu, send, telegram } from './bot-api.js';
import { html } from './util.js';

const idOf = (s) => /^-?\d{1,19}$/.test(s);
const cacheText =
  '<b>Archive cache</b>\nAn archive index is kept for up to ' +
  CACHE_DAYS +
  ' days. A new deployment starts a fresh cache. Media is read from the source when someone opens a file.';
function summary(p) {
  return (
    Object.entries(p)
      .map(([k, v]) => k + '=' + v)
      .join(' · ') || 'No custom limits'
  );
}
async function list(store, kind, page, reply) {
  const labels = {
    pending: 'Pending requests',
    allowed: 'Allowed users',
    blocked: 'Blocked users',
    groups: 'Groups',
    limits: 'Usage limits',
  };
  const items = await store.list(kind, page * 10),
    rows = [];
  let text = '<b>' + labels[kind] + '</b>';
  for (const item of items.slice(0, 10)) {
    text += '\n' + html((item.label || item.id).slice(0, 32)) + ' · <code>' + html(item.id) + '</code>';
    if (kind === 'groups') text += ' · ' + html(item.status);
    if (kind === 'limits') text += ' · ' + html(summary(JSON.parse(item.policy)));
    if (kind === 'pending')
      rows.push([button('Allow ' + item.id, 'allow:' + item.id), button('Block', 'block:' + item.id)]);
  }
  if (!items.length) text += '\nNothing here yet.';
  const nav = [];
  if (page > 0) nav.push(button('Previous', 'page:' + kind + ':' + (page - 1)));
  if (items.length > 10) nav.push(button('Next', 'page:' + kind + ':' + (page + 1)));
  if (nav.length) rows.push(nav);
  await reply(text, rows);
}
export async function admin(command, arg, env, store, chat, reply) {
  const lists = { pending: 'pending', list: 'allowed', blocked: 'blocked', groups: 'groups' };
  if (Object.hasOwn(lists, command)) {
    await list(store, lists[command], 0, reply);
    return true;
  }
  if (command === 'admin') {
    await reply(accessHelp);
    return true;
  }
  if (command === 'cache') {
    await reply(cacheText);
    return true;
  }
  if (['resetcache', 'restart'].includes(command)) {
    await reply(
      '<b>Reset this deployment?</b>\nCurrent archive links, temporary approvals, blocks and limits will be cleared. Owners keep access.',
      [
        [
          button('Reset cache', 'reset:' + (await store.value('generation'))),
          button('Cancel', 'cancel'),
        ],
      ],
    );
    return true;
  }
  if (command === 'menu') {
    await menu(env, chat);
    await reply('Your Telegram command menu is up to date.');
    return true;
  }
  if (command === 'dump') {
    if (env.DUMP_CHAT_ID) await send(env, env.DUMP_CHAT_ID, 'CF Stream activity logging is connected.');
    await reply(
      env.DUMP_CHAT_ID
        ? 'Activity log delivered.'
        : 'Activity logging is off. Set DUMP_CHAT_ID to enable it.',
    );
    return true;
  }
  if (command === 'linkmode') {
    const mode = { compact: 'compact', details: 'details', together: 'compact', each: 'details' }[arg];
    if (typeof mode === 'string') await store.set('mode', mode);
    await reply(
      'Link summaries use <b>' +
        html(mode && typeof mode === 'string' ? mode : (await store.value('mode')) || 'compact') +
        '</b> mode. Each request gets one message.',
    );
    return true;
  }
  if (['allow', 'block', 'unblock', 'allowgroup', 'blockgroup'].includes(command)) {
    const group = command.endsWith('group'),
      ids = [...new Set(arg.split(/[\s,]+/).filter(Boolean))];
    if (!ids.length || ids.length > 8 || ids.some((id) => !idOf(id) || id.startsWith('-') !== group)) {
      await reply(
        'Use <code>/' +
          command +
          ' ' +
          (group ? '-100123456789' : '123456789') +
          '</code>. You can include up to eight IDs.',
      );
      return true;
    }
    const status = command === 'unblock' ? '' : command.startsWith('allow') ? 'allowed' : 'blocked';
    const lines = [];
    for (const id of ids) {
      if (owners(env).includes(id)) {
        lines.push(id + ' · owner');
        continue;
      }
      const current = await store.profile(id);
      if (command === 'unblock' && current.status !== 'blocked') {
        lines.push(id + ' · already unblocked');
        continue;
      }
      await store.decide(id, status);
      lines.push(id + ' · ' + (status || 'unblocked'));
      if (status === 'allowed' && current.status === 'pending')
        await send(
          env,
          id,
          group
            ? 'This group is approved. Send /help for the archive commands.'
            : 'Your access is ready. Send an archive link to get started.',
        ).catch(() => {});
    }
    await reply(lines.map(html).join('\n'));
    return true;
  }
  if (command !== 'limit') return false;
  if (!arg) {
    await list(store, 'limits', 0, reply);
    return true;
  }
  const [id, ...tokens] = arg.split(/\s+/);
  if (!idOf(id) || owners(env).includes(id)) {
    await reply('Enter a user or group ID. Owners always have full access.');
    return true;
  }
  if (tokens.length === 1 && /^(off|reset|clear)$/i.test(tokens[0])) {
    await store.limits(id, null);
    await reply('Custom limits cleared for <code>' + id + '</code>.');
    return true;
  }
  const changes = {};
  for (const token of tokens) {
    const m = /^(links|hours|daily|hosts)=(.*)$/.exec(token);
    if (!m) {
      await reply('Use links=, hours=, daily= or hosts=. Set a value to 0 to clear it.');
      return true;
    }
    const [, key, value] = m;
    if (['0', 'off', ''].includes(value)) {
      changes[key] = null;
      continue;
    }
    if (key === 'hosts') {
      const hosts = [...new Set(value.toLowerCase().split(','))];
      if (
        hosts.length > 10 ||
        hosts.some((h) => !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(h) || h.length > 200)
      ) {
        await reply('Enter up to ten hostnames, separated by commas.');
        return true;
      }
      changes.hosts = hosts;
      continue;
    }
    const max = { hours: CACHE_DAYS * 24, links: 10, daily: 10000 }[key],
      n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > max) {
      await reply(key + ' must be between 1 and ' + max + '.');
      return true;
    }
    changes[key] = n;
  }
  await reply(
    '<b>Limits for ' +
      id +
      '</b>\n' +
      html(summary(await store.limits(id, tokens.length ? changes : undefined))),
  );
  return true;
}

export async function callback(env, store, cq) {
  const chat = cq.message?.chat;
  const owner = owners(env).includes(String(cq.from?.id)) && chat?.type === 'private';
  await telegram(env, 'answerCallbackQuery', {
    callback_query_id: cq.id,
    ...(!owner ? { text: 'Only a bot owner can use this button.' } : {}),
  });
  if (!owner) return;
  const reply = (text, rows = []) => edit(env, chat.id, cq.message.message_id, text, rows);
  const [action, id, page] = String(cq.data || '').split(':');
  if (action === 'cancel') {
    await reply('Cache reset cancelled.');
    return;
  }
  if (action === 'reset') {
    await reply(
      (await store.reset(id))
        ? 'Cache reset. Send a source link to start again.'
        : 'This reset request has already expired.',
    );
    return;
  }
  if (
    action === 'page' &&
    ['pending', 'allowed', 'blocked', 'groups', 'limits'].includes(id) &&
    /^\d{1,5}$/.test(page)
  ) {
    await list(store, id, Number(page), reply);
    return;
  }
  if (!['allow', 'block', 'gallow', 'gblock'].includes(action) || !idOf(id) || owners(env).includes(id))
    return;
  const status = action.endsWith('allow') ? 'allowed' : 'blocked',
    old = await store.profile(id);
  await store.decide(id, status);
  await reply('<b>Access ' + status + '</b>\n' + html(old.label || id) + ' · <code>' + id + '</code>', [
    [
      button(
        status === 'allowed' ? 'Block' : 'Allow',
        (status === 'allowed' ? 'block:' : 'allow:') + id,
      ),
    ],
  ]);
  if (status === 'allowed' && old.status === 'pending')
    await send(env, id, 'Access approved. Send /help to see how to open an archive.').catch(() => {});
}

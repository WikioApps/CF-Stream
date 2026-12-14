import { REQUEST_DAYS } from '../config.js';
import { cleanMeta, isOwner, ownerIds } from './access.js';
import { botUsername, tg } from './api.js';
import { escapeHtml, fullName, userLine } from './format.js';

export const groupLine = (id, meta) =>
  '<b>' +
  escapeHtml((meta && meta.n) || 'Group') +
  '</b>' +
  (meta && meta.un ? ' (@' + escapeHtml(meta.un) + ')' : '') +
  ' · <code>' +
  id +
  '</code>';

export const groupRequestKeyboard = (id) => ({
  inline_keyboard: [
    [
      { text: '✅ Allow group', callback_data: 'gallow:' + id },
      { text: '🚫 Block group', callback_data: 'gblock:' + id },
    ],
  ],
});

export const groupDecidedKeyboard = (id, allowed) => ({
  inline_keyboard: [
    [
      allowed
        ? { text: '🚫 Block group', callback_data: 'gblock:' + id }
        : { text: '✅ Allow group', callback_data: 'gallow:' + id },
    ],
  ],
});

export async function setGroupAllowed(env, id, info) {
  await Promise.all([
    env.USERS.put('g:' + id, String(Date.now()), { metadata: cleanMeta(info) }),
    env.USERS.delete('gb:' + id),
    env.USERS.delete('gr:' + id),
  ]);
}

export async function setGroupBlocked(env, id, info) {
  await Promise.all([
    env.USERS.put('gb:' + id, String(Date.now()), { metadata: cleanMeta(info) }),
    env.USERS.delete('g:' + id),
    env.USERS.delete('gr:' + id),
  ]);
}

export async function groupInfo(env, id) {
  for (const p of ['gr:', 'g:', 'gb:']) {
    try {
      const r = await env.USERS.getWithMetadata(p + id);
      if (r && r.value !== null && r.metadata) return r.metadata;
    } catch (_) {}
  }
  return {};
}

export async function groupWelcome(env, chatId) {
  const bot = await botUsername(env);
  await tg(env, 'sendMessage', {
    chat_id: chatId,
    text: '✅ This group is approved.\n\nSend here:\n/zipparts link1 link2 ... - the links are parts of one split archive\n/zipextracted link1 link2 ... - every link is a separate archive\nWorks with zip, 7z, rar and tar.\nYou can also reply to a message that has links with the command. I send the download and player links here in the group.',
  }).catch(() => {});
}

export async function ensureGroup(env, chat, from) {
  const id = String(chat.id);
  const info = { n: chat.title, un: chat.username };
  if ((await env.USERS.get('gb:' + id)) !== null) return 'blocked';
  if ((await env.USERS.get('g:' + id)) !== null) return 'allowed';
  if (from && isOwner(env, from.id)) {
    await setGroupAllowed(env, id, info);
    await groupWelcome(env, id);
    return 'allowed';
  }
  if ((await env.USERS.get('gr:' + id)) !== null) return 'pending';
  await env.USERS.put('gr:' + id, String(Date.now()), {
    expirationTtl: REQUEST_DAYS * 86400,
    metadata: cleanMeta(info),
  });
  const text =
    '🔔 <b>The bot was added to a group</b>\n' +
    groupLine(id, info) +
    (from ? '\nAdded by ' + userLine(from.id, fullName(from), from.username) : '');
  await Promise.all(
    ownerIds(env).map((o) =>
      tg(env, 'sendMessage', {
        chat_id: o,
        text,
        parse_mode: 'HTML',
        reply_markup: groupRequestKeyboard(id),
      }).catch(() => {}),
    ),
  );
  await tg(env, 'sendMessage', {
    chat_id: id,
    text: '⏳ Waiting for the bot owner to approve this group. Nobody can use me here until then.',
  }).catch(() => {});
  return 'requested';
}

export async function handleMyChatMember(m, env) {
  const chat = m.chat || {};
  if ((chat.type !== 'group' && chat.type !== 'supergroup') || !env.USERS) return;
  const inChat = (st) => st === 'member' || st === 'administrator';
  const joined =
    inChat((m.new_chat_member || {}).status) && !inChat((m.old_chat_member || {}).status);
  if (joined) await ensureGroup(env, chat, m.from);
}

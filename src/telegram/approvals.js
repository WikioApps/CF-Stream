import { REQUEST_ACCESS, REQUEST_DAYS } from '../config.js';
import { cleanMeta, isOwner, ownerIds, pendingInfo, setAllowed, setBlocked } from './access.js';
import { tg } from './api.js';
import { escapeHtml, fullName, userLine } from './format.js';
import {
  groupDecidedKeyboard,
  groupInfo,
  groupLine,
  groupWelcome,
  setGroupAllowed,
  setGroupBlocked,
} from './groups.js';

export const requestKeyboard = (id) => ({
  inline_keyboard: [
    [
      { text: '✅ Allow', callback_data: 'allow:' + id },
      { text: '🚫 Block', callback_data: 'block:' + id },
    ],
  ],
});

const decidedKeyboard = (id, allowed) => ({
  inline_keyboard: [
    [
      allowed
        ? { text: '🚫 Block', callback_data: 'block:' + id }
        : { text: '✅ Allow', callback_data: 'allow:' + id },
    ],
  ],
});

export const notifyApproved = (env, id) =>
  tg(env, 'sendMessage', {
    chat_id: id,
    text: '✅ You have been approved. Send /zipparts link1 link2 ... (parts of one split archive) or /zipextracted link1 link2 ... (separate archives). Works with zip, 7z, rar and tar. and I will give you the download links.',
  }).catch(() => {});

async function notifyOwners(env, id, from) {
  const text = '🔔 <b>New access request</b>\n' + userLine(id, fullName(from), from.username);
  await Promise.all(
    ownerIds(env).map((o) =>
      tg(env, 'sendMessage', {
        chat_id: o,
        text,
        parse_mode: 'HTML',
        reply_markup: requestKeyboard(id),
      }).catch(() => {}),
    ),
  );
}

export async function handleCallback(cq, env) {
  const answer = (text, alert) =>
    tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text, show_alert: !!alert }).catch(
      () => {},
    );
  const from = cq.from || {};
  if (!isOwner(env, from.id)) {
    await answer('Only the bot owner can do this.', true);
    return;
  }
  if (!env.USERS) {
    await answer('Add the KV binding USERS first (send /help).', true);
    return;
  }
  const gm = /^(gallow|gblock):(-\d{5,20})$/.exec(cq.data || '');
  if (gm) {
    const gid = gm[2],
      allow = gm[1] === 'gallow';
    const ginfo = await groupInfo(env, gid);
    if (allow) {
      await setGroupAllowed(env, gid, ginfo);
      await groupWelcome(env, gid);
    } else await setGroupBlocked(env, gid, ginfo);
    await answer(allow ? 'Group allowed' : 'Group blocked');
    if (cq.message && cq.message.chat) {
      await tg(env, 'editMessageText', {
        chat_id: cq.message.chat.id,
        message_id: cq.message.message_id,
        text:
          (allow ? '✅ <b>Group allowed</b>' : '🚫 <b>Group blocked</b>') +
          ' by ' +
          escapeHtml(fullName(from)) +
          '\n' +
          groupLine(gid, ginfo),
        parse_mode: 'HTML',
        reply_markup: groupDecidedKeyboard(gid, allow),
      }).catch(() => {});
    }
    return;
  }
  const m = /^(allow|block):(\d{5,15})$/.exec(cq.data || '');
  if (!m) {
    await answer();
    return;
  }
  const action = m[1],
    id = m[2];
  if (action === 'block' && isOwner(env, id)) {
    await answer('Owners cannot be blocked.', true);
    return;
  }

  const info = await pendingInfo(env, id);
  if (action === 'allow') {
    await setAllowed(env, id, info);
    await notifyApproved(env, id);
  } else {
    await setBlocked(env, id, info);
  }
  await answer(action === 'allow' ? 'Allowed' : 'Blocked');
  if (cq.message && cq.message.chat) {
    await tg(env, 'editMessageText', {
      chat_id: cq.message.chat.id,
      message_id: cq.message.message_id,
      text:
        (action === 'allow' ? '✅ <b>Allowed</b>' : '🚫 <b>Blocked</b>') +
        ' by ' +
        escapeHtml(fullName(from)) +
        '\n' +
        userLine(id, info.n, info.un),
      parse_mode: 'HTML',
      reply_markup: decidedKeyboard(id, action === 'allow'),
    }).catch(() => {});
  }
}

export async function handleStranger(msg, userId, env, reply) {
  const plain =
    'You are not allowed to use this bot yet. Your Telegram ID is ' +
    userId +
    ' - send this number to the owner.';
  if (!env.USERS || !REQUEST_ACCESS) {
    await reply(plain);
    return;
  }
  try {
    if ((await env.USERS.get('b:' + userId)) !== null) {
      await reply('You have been blocked from using this bot.');
      return;
    }
    if ((await env.USERS.get('r:' + userId)) !== null) {
      await reply(
        "Your request is waiting for the owner's approval. You will get a message here when it is approved.",
      );
      return;
    }
    const from = msg.from || {};
    await env.USERS.put('r:' + userId, String(Date.now()), {
      expirationTtl: REQUEST_DAYS * 86400,
      metadata: cleanMeta({ n: fullName(from), un: from.username }),
    });
    await notifyOwners(env, userId, from);
    await reply(
      'Your request was sent to the owner. You will get a message here when it is approved.',
    );
  } catch (e) {
    console.log('request error', e.message);
    await reply(plain);
  }
}

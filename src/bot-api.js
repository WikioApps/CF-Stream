import { html, sleep } from './util.js';
import { botToken, owners } from './config.js';

export async function telegram(env, method, body, retry = true) {
  if (!botToken(env)) throw new Error('Telegram credentials are missing');
  let response;
  try {
    response = await fetch('https://api.telegram.org/bot' + botToken(env) + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6500),
    });
  } catch {
    throw new Error('Telegram could not be reached');
  }
  const answer = await response.json().catch(() => ({ ok: false }));
  if (answer.ok) return answer.result;
  if (answer.error_code === 429 && retry && answer.parameters?.retry_after <= 3) {
    await sleep((answer.parameters.retry_after + 0.05) * 1000);
    return telegram(env, method, body, false);
  }
  if (method === 'editMessageText' && /message is not modified/i.test(answer.description || ''))
    return true;
  const error = new Error('Telegram ' + method + ' failed');
  error.status = answer.error_code || response.status;
  error.wait = answer.parameters?.retry_after;
  throw error;
}
export const keyboard = (rows) => ({ inline_keyboard: rows });
export const button = (text, callback_data) => ({ text, callback_data });
export const webButton = (text, url) => ({ text, url });
export function send(env, chat, text, rows = [], msg) {
  const payload = {
    chat_id: chat,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: keyboard(rows),
  };
  if (msg && msg.chat.type !== 'private') {
    payload.reply_parameters = { message_id: msg.message_id, allow_sending_without_reply: true };
    if (msg.message_thread_id) payload.message_thread_id = msg.message_thread_id;
  }
  return telegram(env, 'sendMessage', payload);
}
export const edit = (env, chat, id, text, rows = []) =>
  telegram(env, 'editMessageText', {
    chat_id: chat,
    message_id: id,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: keyboard(rows),
  });
export const welcome =
  '<b>CF Stream</b>\nOpen a file from inside an archive, or download it straight to your device.\n\nSend a direct archive link in this chat. For a split archive, put all the parts after <code>/zipparts</code>.';
export const help =
  '<b>Working with archives</b>\n\n<code>/zipparts link1 link2</code> — parts of one archive.\n<code>/zipextracted link1 link2</code> — separate archives.\n\nYou can also reply to a message containing links. The file host must support byte ranges. Files inside ZIP, 7z or RAR must use Store. Plain TAR also works.\n\n<code>/id</code> shows your user and chat IDs.';
export const accessHelp =
  '<b>Owner commands</b>\n\n<code>/pending</code> · <code>/list</code> · <code>/blocked</code> · <code>/groups</code>\n<code>/allow ID</code> · <code>/block ID</code> · <code>/unblock ID</code>\n<code>/allowgroup -ID</code> · <code>/blockgroup -ID</code>\n<code>/limit ID links=3 hours=12 daily=5</code>\n<code>/limit ID hosts=example.com</code> · <code>/limit ID off</code>\n<code>/linkmode compact</code> or <code>/linkmode details</code>\n<code>/cache</code> · <code>/resetcache</code> · <code>/menu</code> · <code>/dump</code>';
export async function notifyOwners(env, id, name) {
  await Promise.allSettled(
    owners(env).map((owner) =>
      send(env, owner, '<b>Access request</b>\n' + html(name) + ' · <code>' + html(id) + '</code>', [
        [button('Allow', 'allow:' + id), button('Block', 'block:' + id)],
      ]),
    ),
  );
}
let who;
export async function botName(env) {
  if (env.BOT_USERNAME && /^[a-z0-9_]{5,32}$/i.test(env.BOT_USERNAME)) return env.BOT_USERNAME;
  if (who && who.key === botToken(env) && who.until > Date.now()) return who.name;
  const me = await telegram(env, 'getMe', {});
  who = { key: botToken(env), name: me.username, until: Date.now() + 86400000 };
  return who.name;
}
const menuItems = [
  ['start', 'Open CF Stream'],
  ['help', 'Archive commands and supported files'],
  ['zipparts', 'Open a split archive'],
  ['zipextracted', 'Open separate archives'],
  ['id', 'Show your account and chat IDs'],
];
export async function menu(env, owner) {
  const convert = (items) => items.map(([command, description]) => ({ command, description }));
  await telegram(env, 'setMyCommands', { commands: convert(menuItems) });
  await telegram(env, 'setMyCommands', {
    scope: { type: 'chat', chat_id: owner },
    commands: convert([
      ...menuItems,
      ['admin', 'Manage users and groups'],
      ['pending', 'Review access requests'],
      ['limit', 'Manage usage limits'],
      ['cache', 'Archive cache information'],
    ]),
  });
}

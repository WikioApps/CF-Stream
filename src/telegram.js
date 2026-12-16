import { attachArchive } from './access.js';
import { nameFromUrl } from './archives/index.js';
import { botToken, desk, MAX_LINKS } from './config.js';
import { enc, leaf, Problem, sourceUrl } from './util.js';
import { botName, telegram, webhookSecret } from './webhook.js';

const commands = new Set(['start', 'help', 'open', 'parts']);
const md = (text) => String(text).replace(/[\\_*\[\]()~`>#+\-=|{}.!]/g, '\\$&');
const link = (text, url, style) => ({ text, url, style });
const card = (text, ...rows) => ({
  text,
  parse_mode: 'MarkdownV2',
  link_preview_options: { is_disabled: true },
  reply_markup: { inline_keyboard: rows },
});

function send(env, msg, content) {
  const payload = { chat_id: msg.chat.id, ...content };
  if (msg.chat.type !== 'private') {
    payload.reply_parameters = { message_id: msg.message_id, allow_sending_without_reply: true };
    if (msg.is_topic_message && msg.message_thread_id)
      payload.message_thread_id = msg.message_thread_id;
  }
  return telegram(env, 'sendMessage', payload);
}

function edit(env, msg, content) {
  return telegram(env, 'editMessageText', {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    ...content,
  });
}

function guide(base, group, help) {
  const sample = link('Open sample', base + '/demo', 'primary');
  const instruction = group
    ? 'Reply to an archive link with /open.'
    : 'Send a direct link to a ZIP, 7z, RAR or TAR file.';
  if (!help)
    return card(
      '*CF Stream*\n\n' +
        md(instruction) +
        '\n' +
        md('Play a video or download a file without saving the whole archive.'),
      [sample, { text: 'How it works', callback_data: 'help' }],
    );
  return card(
    '*Opening links*\n' +
      md(
        group
          ? 'Use /open followed by up to ' + MAX_LINKS + ' links.'
          : 'Send up to ' + MAX_LINKS + ' links together, or reply to a link with /open.',
      ) +
      '\n\n*One split archive*\n' +
      md('Send all the links in order, in one message.') +
      '\n`/parts link1 link2`' +
      '\n\n*Supported files*\n' +
      md(
        'Use plain TAR or unencrypted files stored without compression in ZIP, RAR or 7z. The host must support byte ranges.',
      ),
    [{ text: 'Back', callback_data: 'start' }, sample],
  );
}

function messageLinks(msg) {
  if (!msg) return [];
  const text = msg.text || msg.caption || '';
  const links = [];
  for (const entity of msg.entities || msg.caption_entities || []) {
    if (entity.type === 'text_link') links.push(entity.url);
    if (entity.type === 'url') links.push(text.slice(entity.offset, entity.offset + entity.length));
  }
  if (links.length) return links;
  return (text.match(/https?:\/\/[^\s<>]+/gi) || []).map((s) => s.replace(/[.,;]+$/, ''));
}

function label(name, max = 100) {
  const chars = [
    ...leaf(name || 'Archive')
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
      .trim(),
  ];
  if (chars.length > max) chars.splice(max - 10, chars.length - max + 1, '…');
  return chars.join('') || 'Archive';
}

function size(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return (i ? bytes.toFixed(1) : bytes) + ' ' + units[i];
}

function expiry(timestamp) {
  // Telegram renders the date in the reader's time zone. Older clients get UTC.
  const utc = new Date(timestamp * 1000).toUTCString().slice(5, 22) + ' UTC';
  return 'Expires ![' + utc + '](tg://time?unix=' + timestamp + '&format=dt)';
}

function fileActions(url, name) {
  const player = new URL(url);
  player.searchParams.set('file', name);
  const download = new URL(player);
  download.pathname = '/download/' + encodeURIComponent(leaf(name));
  if (download.href.length > 1800) return [];
  if (/\.(mp4|m4v|mkv|webm|mov|ogv)$/i.test(name))
    return [link('Play', player.href, 'primary'), link('Download', download.href)];
  return [link('Download', download.href, 'primary')];
}

function archiveCard(item, index) {
  const title = '*' + md(label(index?.title || item.name)) + '*\n';
  if (index?.error) {
    const error = title + md(index.error);
    return index.status >= 500
      ? card(error, [link('Try again', item.url, 'primary')])
      : card(error);
  }
  if (index?.count === 0) {
    const reason =
      index.skipped || index.partial
        ? 'No files could be opened. Use an unencrypted archive with compression set to Store.'
        : 'This archive is empty.';
    return card(title + md(reason));
  }

  const file = index?.count === 1 && !index.partial && index.files[0]?.name;
  const actions = file ? fileActions(item.url, file) : [];
  const browse = actions.length
    ? link('View archive', item.url)
    : link('Browse files', item.url, 'primary');
  const rows = [[browse]];
  if (item.url.length <= 256) rows[0].push({ text: 'Copy link', copy_text: { text: item.url } });
  if (actions.length) rows.unshift(actions);

  let summary = '';
  if (index) {
    const details = [
      file ? label(file) : index.count + (index.count === 1 ? ' file' : ' files'),
      size(index.total),
    ];
    if (index.skipped) details.push(index.skipped + ' skipped');
    if (index.partial) details.push('Partial list');
    summary = md(details.join(' · ')) + '\n';
  }
  return card(title + summary + expiry(item.expires), ...rows);
}

async function publish(env, ctx, msg, base, sets) {
  const items = await Promise.all(
    sets.map(async (parts) => {
      const archive = await attachArchive(env, parts);
      return { ...archive, name: nameFromUrl(parts[0]), url: base + archive.url };
    }),
  );
  if (items.length > 1) {
    const choices = items.map((item, i) => [link(i + 1 + '. ' + label(item.name, 38), item.url)]);
    await send(
      env,
      msg,
      card('*' + items.length + ' archives*\n' + expiry(items[0].expires), ...choices),
    );
    return;
  }
  // Deliver a working link immediately, then update the same message when the index is ready.
  const [item] = items;
  const sent = await send(env, msg, archiveCard(item));
  ctx.waitUntil(
    item.stub
      .page(0, '')
      .then((index) => edit(env, sent, archiveCard(item, index)))
      .catch(() => console.warn('archive_card_update_failed')),
  );
}

async function processUpdate(env, ctx, update, base) {
  const callback = update.callback_query;
  if (callback) {
    await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id });
    const msg = callback.message;
    if (msg?.chat && ['help', 'start'].includes(callback.data))
      await edit(env, msg, guide(base, msg.chat.type !== 'private', callback.data === 'help'));
    return;
  }
  const msg = update.message;
  if (!msg?.chat || msg.from?.is_bot || !['private', 'group', 'supergroup'].includes(msg.chat.type))
    return;
  const group = msg.chat.type !== 'private';
  const raw = (msg.text || msg.caption || '').trim();
  const match = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s|$)/i.exec(raw);
  const command = match?.[1].toLowerCase();
  if (group && !commands.has(command)) return;
  if (match?.[2] && match[2].toLowerCase() !== (await botName(env)).toLowerCase()) return;
  if (!group && command === 'start') {
    // An old chat-specific menu takes priority over the new private menu.
    const scope = { type: 'chat', chat_id: msg.chat.id };
    ctx.waitUntil(
      telegram(env, 'deleteMyCommands', { scope }).catch(() =>
        console.warn('telegram_menu_refresh_failed'),
      ),
    );
  }
  if (command === 'start' || command === 'help')
    return send(env, msg, guide(base, group, command === 'help'));
  const hint = (text) => send(env, msg, card(md(text)));
  if (command && !commands.has(command))
    return hint('Send an archive link or use /help for examples.');

  let links = messageLinks(msg);
  if (!links.length && command) links = messageLinks(msg.reply_to_message);
  if (!links.length)
    return hint(
      command
        ? 'Add the links after /' + command + ' or reply to a message with links.'
        : 'Send a direct download link to a ZIP, 7z, RAR or TAR archive.',
    );
  if (links.length > MAX_LINKS) return hint('Send up to ' + MAX_LINKS + ' links at a time.');
  let sources;
  try {
    sources = [...new Set(links.map(sourceUrl))];
  } catch (error) {
    if (error instanceof Problem) return hint(error.message);
    throw error;
  }
  if (command === 'parts' && sources.length < 2)
    return hint('Send /parts followed by at least two different links, one per part.');
  await publish(env, ctx, msg, base, command === 'parts' ? [sources] : sources.map((url) => [url]));
}

export async function webhook(req, env, ctx) {
  if (!botToken(env)) return new Response('Telegram is not configured.', { status: 503 });
  const provided = req.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (
    !provided ||
    provided.length > 256 ||
    !crypto.subtle.timingSafeEqual(
      await crypto.subtle.digest('SHA-256', enc.encode(provided)),
      await crypto.subtle.digest('SHA-256', enc.encode(await webhookSecret(env))),
    )
  )
    return new Response('Forbidden', { status: 403 });
  let update;
  try {
    update = await req.json();
  } catch {
    return new Response('Invalid update', { status: 400 });
  }
  if (!Number.isSafeInteger(update?.update_id)) return new Response('ok');
  const store = desk(env),
    id = String(update.update_id);
  const claim = await store.claim(id);
  if (claim === 'done') return new Response('ok');
  if (claim === 'pending')
    return new Response('Processing', { status: 503, headers: { 'Retry-After': '5' } });
  try {
    await processUpdate(env, ctx, update, new URL(req.url).origin);
  } catch (e) {
    if ([400, 403].includes(e.status)) {
      console.warn('telegram_delivery_rejected', e.status);
    } else {
      await store.retry(id);
      console.warn('telegram_update_retry');
      return new Response('Retry later', {
        status: 503,
        headers: { 'Retry-After': String(e.wait || 3) },
      });
    }
  }
  await store.finish(id);
  return new Response('ok');
}

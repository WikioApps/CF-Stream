import { attachArchive } from './access.js';
import { nameFromUrl } from './archives/index.js';
import { botToken, desk, MAX_LINKS } from './config.js';
import { enc, leaf, Problem, sleep, sourceUrl } from './util.js';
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
  }
  if (msg.is_topic_message && msg.message_thread_id)
    payload.message_thread_id = msg.message_thread_id;
  return telegram(env, 'sendMessage', payload);
}

function edit(env, msg, content) {
  return telegram(env, 'editMessageText', {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    ...content,
  });
}

const website = (base) => link('Open website', base + '/', 'primary');
const helpButton = { text: 'Help', callback_data: 'help' };
const actions = (base) => [website(base), helpButton];

function guide(base, group, help) {
  if (!help) {
    const instruction = group
      ? 'Reply to an archive link with /open. Anyone in this chat can browse the files.'
      : 'Send a direct ZIP, 7z, RAR or TAR link to play a video or download individual files.';
    return card('*CF Stream*\n\n' + md(instruction), actions(base));
  }
  const open = group
    ? 'Reply to an archive link with /open, or send /open followed by the links.'
    : 'Paste a direct download link or reply to it with /open.';
  return card(
    [
      '*Open files*',
      md(open + ' Send up to ' + MAX_LINKS + ' links together for separate archives.'),
      '',
      '*Split archives*',
      md(
        'Send /parts followed by all the links in order. If they’re already in one message, reply to it with /parts.',
      ),
      '',
      '*Supported formats*',
      md(
        'Use plain TAR or an unencrypted ZIP, RAR or 7z archive in Store mode. The host must support byte ranges.',
      ),
    ].join('\n'),
    [website(base), { text: 'Back', callback_data: 'start' }],
  );
}

// ForceReply lets someone tap a menu command first, then paste the links in a new message.
const prompts = {
  open: 'Reply with a direct download link to a ZIP, 7z, RAR or TAR archive.',
  parts:
    'Reply with all the parts in order, one link per line. Include 2 to ' + MAX_LINKS + ' links.',
};

async function replyCommand(env, reply) {
  if (!reply?.from?.is_bot || !reply.from.username) return;
  const command = Object.keys(prompts).find((key) => prompts[key] === reply.text);
  if (command && reply.from.username.toLowerCase() === (await botName(env))?.toLowerCase())
    return command;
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

function mediaActions(url, index) {
  const solo = index.count === 1 && !index.partial;
  const videos = index.files.filter((file) => /\.(mp4|m4v|mkv|webm|mov|ogv)$/i.test(file.name));
  const play = (file, text, style) => {
    const player = new URL(url);
    player.searchParams.set('file', file.name);
    return player.href.length <= 1800 ? link(text, player.href, style) : null;
  };
  if (solo || (videos.length === 1 && !index.next && !index.partial)) {
    const file = solo ? index.files[0] : videos[0];
    const download = new URL(url);
    download.pathname = '/download/' + encodeURIComponent(leaf(file.name));
    download.searchParams.set('file', file.name);
    const row = [];
    if (videos.length) row.push(play(file, 'Play', 'primary'));
    if (download.href.length <= 1800)
      row.push(
        link(
          solo ? 'Download' : 'Download video',
          download.href,
          videos.length ? undefined : 'primary',
        ),
      );
    return { file, buttons: row.filter(Boolean) };
  }
  const shortcuts = videos
    .slice(0, 3)
    .map((file, i) => play(file, 'Play ' + (i + 1) + ' · ' + label(file.name, 32)));
  return { shortcuts: shortcuts.filter(Boolean) };
}

function archiveCard(base, item) {
  const { url, index, expires, name, parts } = item;
  const title = '*' + md(label(index?.title || name)) + '*';
  if (index?.error) {
    const retry = index.status >= 500 || [409, 429].includes(index.status);
    return card(title + '\n\n' + md(index.error), [
      retry ? link('Retry in browser', url, 'primary') : website(base),
      { text: 'Help', callback_data: 'formats' },
    ]);
  }
  const lines = [title];
  const rows = [];
  const { file, buttons, shortcuts } = index ? mediaActions(url, index) : {};
  if (index) {
    const details = [index.count + (index.count === 1 ? ' file' : ' files'), size(index.total)];
    if (parts > 1) details.unshift(parts + ' parts');
    if (index.skipped) details.push(index.skipped + ' skipped');
    if (index.partial) details.push('Partial list');
    lines.push(md(details.join(' · ')));
    if (file) lines.push(md(label(file.name)));
  } else {
    lines.push(parts > 1 ? 'Checking ' + parts + ' parts…' : 'Reading the file list…');
  }
  lines.push(expiry(expires));
  if (buttons?.length) rows.push(buttons);
  const browse = [link('Browse files', url, rows.length ? undefined : 'primary')];
  if (url.length <= 256) browse.push({ text: 'Copy link', copy_text: { text: url } });
  rows.push(browse);
  for (const shortcut of shortcuts || []) rows.push([shortcut]);
  return card(lines.join('\n'), ...rows);
}

function results(base, items) {
  if (items.length === 1) return archiveCard(base, items[0]);
  const choices = [],
    failures = [];
  for (const [i, item] of items.entries()) {
    const title = i + 1 + '. ' + label(item.index?.title || item.name, 36);
    if (item.index?.error) failures.push('*' + md(title) + '*\n' + md(item.index.error));
    else choices.push([link(title, item.url)]);
  }
  const heading = !failures.length
    ? items.length + ' archives'
    : choices.length
      ? choices.length + ' of ' + items.length + ' archives ready'
      : 'Couldn’t open these archives';
  const lines = ['*' + heading + '*'];
  if (!items[0].index) lines.push('Reading the file lists…');
  if (choices.length) lines.push(expiry(items[0].expires));
  else choices.push(actions(base));
  if (failures.length) lines.push('', failures.join('\n\n'));
  return card(lines.join('\n'), ...choices);
}

async function readArchive(item) {
  let index;
  try {
    index = await item.stub.page(0, '');
  } catch {
    index = { status: 503, error: 'The file list could not be loaded. Try again in your browser.' };
  }
  if (index.count === 0) {
    const error =
      index.skipped || index.partial
        ? 'Use an unencrypted archive saved in Store mode (no compression). For split archives, include every part.'
        : 'This archive is empty. Send a different link.';
    index = { status: 422, error };
  }
  return { ...item, index };
}

async function publish(env, ctx, msg, base, sets) {
  const items = await Promise.all(
    sets.map(async (parts) => {
      const archive = await attachArchive(env, parts);
      return {
        ...archive,
        name: nameFromUrl(parts[0]),
        url: base + archive.url,
        parts: parts.length,
      };
    }),
  );
  // Fast results need a single API call. Slow sources keep their working links while scanning.
  const scan = Promise.all(items.map(readArchive));
  const ready = await Promise.race([scan, sleep(650)]);
  const sent = await send(env, msg, results(base, ready || items));
  if (!ready)
    ctx.waitUntil(
      scan
        .then((complete) => edit(env, sent, results(base, complete)))
        .catch(() => console.warn('archive_card_update_failed')),
    );
}

async function processUpdate(env, ctx, update, base) {
  const callback = update.callback_query;
  if (callback) {
    // Leave the retry link in place when someone asks about a rejected source.
    if (callback.data === 'formats')
      return telegram(env, 'answerCallbackQuery', {
        callback_query_id: callback.id,
        show_alert: true,
        text: 'Send a direct link that works without signing in. Use plain TAR or an unencrypted ZIP, RAR or 7z archive in Store mode. Send all parts together with /parts.',
      });
    await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id });
    const msg = callback.message;
    if (msg?.chat && ['help', 'start'].includes(callback.data))
      await edit(env, msg, guide(base, msg.chat.type !== 'private', callback.data === 'help'));
    return;
  }
  const msg = update.message;
  if (!msg?.chat || !['private', 'group', 'supergroup'].includes(msg.chat.type)) return;
  if (msg.from?.is_bot && msg.sender_chat?.id !== msg.chat.id) return;
  const group = msg.chat.type !== 'private';
  const raw = (msg.text || msg.caption || '').trim();
  const match = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s|$)/i.exec(raw);
  const command = match?.[1].toLowerCase() || (await replyCommand(env, msg.reply_to_message));
  if (group && !commands.has(command)) return;
  if (match?.[2] && match[2].toLowerCase() !== (await botName(env))?.toLowerCase()) return;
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
  const hint = (text) => send(env, msg, card(md(text), actions(base)));
  if (command && !commands.has(command))
    return hint('Send a direct archive link. Use /parts for a split archive.');

  let links = messageLinks(msg);
  if (!links.length && command) links = messageLinks(msg.reply_to_message);
  if (!links.length && command)
    return send(env, msg, {
      ...card(md(prompts[command])),
      reply_markup: {
        force_reply: true,
        selective: group,
        input_field_placeholder:
          command === 'parts' ? 'One link per part' : 'Paste an archive link',
      },
    });
  if (!links.length) return hint('Paste the direct download link for a ZIP, 7z, RAR or TAR file.');
  if (links.length > MAX_LINKS) return hint('Send up to ' + MAX_LINKS + ' links at a time.');
  let sources;
  try {
    sources = [...new Set(links.map(sourceUrl))];
  } catch (error) {
    if (error instanceof Problem) return hint(error.message);
    throw error;
  }
  if (command === 'parts' && (sources.length < 2 || sources.length !== links.length))
    return hint('Send /parts with at least two different links. Include each part only once.');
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

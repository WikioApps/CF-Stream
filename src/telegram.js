import { resolveArchive } from './access.js';
import { botToken, desk, LINK_HOURS, MAX_LINKS } from './config.js';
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

async function edit(env, msg, content) {
  const payload = { chat_id: msg.chat.id, message_id: msg.message_id, ...content };
  try {
    return await telegram(env, 'editMessageText', payload);
  } catch (error) {
    // Repeating an edit is safe even if the first response got lost.
    if (error.status && error.status < 500) throw error;
    await sleep(350);
    return telegram(env, 'editMessageText', payload, false);
  }
}

const website = (base) => link('Open website', base + '/', 'primary');
const button = (text, callback_data) => ({ text, callback_data });
const actions = (base) => [website(base), button('Help', 'help')];
const section = (heading, body) => '*' + md(heading) + '*\n' + md(body);

function guide(base, group, page) {
  const back = [button('Back to help', 'help'), website(base)];
  if (page === 'links')
    return card(
      [
        section(
          'Direct downloads',
          'Open it in a private browser tab. The file should download without a sign-in or preview page.',
        ),
        section(
          'Byte ranges',
          'The server must accept byte ranges so the player can read one part of the file at a time.',
        ),
        section(
          'Supported archives',
          'Use ZIP (Store or Deflate), plain TAR, or RAR and 7z in Store mode. Compressed ZIP videos play from the start. Password-protected files are skipped.',
        ),
      ].join('\n\n'),
      back,
    );
  if (page === 'playback')
    return card(
      [
        section(
          'No Play button?',
          'Tap Browse files. Look for Play beside an MP4, M4V, MOV, MKV, WebM or OGV video.',
        ),
        section(
          'Video won’t start?',
          'Change Player from Browser to Movi below the video. If neither works, save the file and open it in your usual player.',
        ),
        section(
          'Audio and subtitles',
          'Choose a language below the video. Switch to Movi to look for more tracks, or tap Add subtitles to use a file from your device.',
        ),
        section(
          'Link expired?',
          'Send the original archive link again. If that link has also expired, ask the sender for a fresh one.',
        ),
      ].join('\n\n'),
      back,
    );
  if (page === 'help') {
    const open = group
      ? 'Reply to the message with /open, or type /open before the link.'
      : 'Paste a direct download link or reply to one with /open.';
    return card(
      [
        section(
          'Open an archive',
          open + ' You can send up to ' + MAX_LINKS + ' separate links together.',
        ),
        section(
          'Split archives',
          'Tap /parts and send the links in order, one per line. Already sent them together? Reply to that message with /parts.',
        ),
        section(
          'Sharing',
          'Anyone with a result link can open the whole archive for up to ' +
            LINK_HOURS +
            ' hours.',
        ),
      ].join('\n\n'),
      [button('Which links work?', 'links'), button('Playback help', 'playback')],
      [button('Back', 'start'), website(base)],
    );
  }
  const open = group
    ? 'Reply to a ZIP, RAR, 7z or TAR link with /open. Everyone here can then browse the files.'
    : 'Send me a ZIP, RAR, 7z or TAR download link. I’ll list the files so you can play a video or save just the file you need.';
  return card(
    '*CF Stream*\n\n' +
      md(open) +
      '\n\n' +
      md('If the archive has several parts, start with /parts.'),
    actions(base),
  );
}

// ForceReply lets someone tap a menu command first, then paste the links in a new message.
const prompts = {
  open: 'Reply with the direct download link. It should open without signing in.',
  parts:
    'Reply with all the parts in order, one link per line. Send 2 to ' +
    MAX_LINKS +
    ' links together.',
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
  let entities = (msg.entities || msg.caption_entities || []).filter(
    ({ type }) => type === 'text_link' || type === 'url',
  );
  if (!entities.length) {
    for (const match of text.matchAll(/https?:\/\/[^\s<>]+/gi))
      entities.push({ offset: match.index, length: match[0].replace(/[.,;]+$/, '').length });
  }
  // A pasted [URL](URL) may produce two partial entities. Keep the destination
  // once, preserving the order of split parts and explicit Telegram links.
  const markdown = /\[(?:https?:\/\/[^\s<>]*?|(?:\\.|[^\[\]\\\r\n])*)\]\((https?:\/\/[^\s<>]+)\)/gi;
  for (const match of text.matchAll(markdown)) {
    const start = match.index;
    const end = start + match[0].length;
    const overlaps = (e) => e.offset < end && e.offset + e.length > start;
    if (entities.some((e) => e.type === 'text_link' && overlaps(e))) continue;
    entities = entities.filter((e) => !overlaps(e));
    entities.push({ offset: start, length: match[0].length, url: match[1] });
  }
  return entities.sort((a, b) => a.offset - b.offset).map(({ offset, length, url }) => {
    if (url) return url;
    const end = offset + length;
    // Telegram can stop a URL entity just before or after a Markdown backslash.
    const rest = /\\[()[\]_&]/.test(text.slice(end - 1, end + 2))
      ? text.slice(end).match(/^[^\s<>]*/)[0]
      : '';
    return text.slice(offset, end) + rest;
  });
}

function label(name, max = 58) {
  const chars = [
    ...leaf(name || 'Archive')
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
      .trim(),
  ];
  if (chars.length > max) chars.splice(max - 13, chars.length - max + 1, '…');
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
  return '![' + utc + '](tg://time?unix=' + timestamp + '&format=dt)';
}

function episode(name) {
  const match =
    /(?:^|[^a-z0-9])(?:s(\d{1,3})[ ._-]*)?e(?:p(?:isode)?)?[ ._-]*(\d{1,4})(?!\d)/i.exec(
      leaf(name),
    );
  if (!match) return;
  const season = match[1] ? 'S' + match[1].padStart(2, '0') : '';
  return season + 'E' + match[2].padStart(2, '0');
}

function mediaActions(url, index) {
  const solo = index.count === 1 && !index.partial;
  const videos = index.files.filter(
    (file) => file.size !== 0 && /\.(mp4|m4v|mkv|webm|mov|ogv)$/i.test(file.name),
  );
  // Long encoded folder names can exhaust Telegram's inline keyboard budget.
  let remaining = 7600;
  function play(file, text, style) {
    const player = new URL(url);
    player.searchParams.set('file', file.name);
    if (player.href.length > Math.min(1800, remaining)) return null;
    remaining -= player.href.length;
    return link(text, player.href, style);
  }
  if (solo || (videos.length === 1 && !index.next && !index.partial)) {
    const file = solo ? index.files[0] : videos[0];
    const download = new URL(url);
    download.pathname = '/download/' + encodeURIComponent(leaf(file.name));
    download.searchParams.set('file', file.name);
    const row = [];
    if (videos.length) row.push(play(file, 'Play', 'primary'));
    if (!file.deflated && download.href.length <= 1800)
      row.push(
        link(
          solo ? 'Download' : 'Download video',
          download.href,
          videos.length ? undefined : 'primary',
        ),
      );
    return { file, buttons: row.filter(Boolean) };
  }

  // A common show name can fill a button before the episode number appears.
  const episodes = videos.map((file) => episode(file.name));
  const series =
    videos.length > 1 && episodes.every(Boolean) && new Set(episodes).size === videos.length;
  const shortcuts = [];
  if (series) {
    const order = new Intl.Collator('en', { numeric: true });
    const sorted = videos
      .map((file, i) => ({ file, id: episodes[i] }))
      .sort((a, b) => order.compare(a.id, b.id));
    const buttons = sorted
      .slice(0, 10)
      .map(({ file, id }) => play(file, 'Play ' + id))
      .filter(Boolean);
    for (let i = 0; i < buttons.length; i += 2) shortcuts.push(buttons.slice(i, i + 2));
  } else {
    for (const [i, file] of videos.slice(0, 3).entries()) {
      const title = episodes[i] || label(file.name, 28);
      const shortcut = play(file, 'Play ' + (i + 1) + ' · ' + title);
      if (shortcut) shortcuts.push([shortcut]);
    }
  }
  return { shortcuts };
}

function archiveCard(base, item) {
  const { url, index, expires, parts } = item;
  if (index.pixel)
    return card(
      section('Pixeldrain ZIP', 'Open in your browser to check access and read the file list directly from Pixeldrain.') +
        '\n\nExpires ' + expiry(expires),
      [link('Open in browser', url, 'primary')],
    );
  if (index.error) {
    const retry = url && (index.status >= 500 || [409, 429].includes(index.status));
    return card(
      section('Couldn’t open the archive', index.error),
      [retry ? link('Retry in browser', url, 'primary') : website(base), button('Link help', 'formats')],
      [link('Open a saved ZIP', base + '/local')],
    );
  }

  const { file, buttons, shortcuts } = mediaActions(url, index);
  const details = [index.count + (index.count === 1 ? ' file' : ' files'), size(index.total)];
  if (parts > 1) details.unshift(parts + ' parts');
  const lines = [section(label(index.title), details.join(' · '))];
  if (file && label(file.name) !== label(index.title)) lines.push(md(label(file.name)));
  if (file?.size === 0) lines.push(md('This file is empty.'));
  if (index.deflated) lines.push(md('Compressed videos play from the start. Download a video to skip ahead.'));
  if (index.skipped) {
    const reasons = Object.entries(index.omitted || {})
      .filter(([, count]) => count)
      .map(([reason, count]) => count + ' ' + reason);
    lines.push(md([index.skipped + ' skipped', reasons.join(', ')].filter(Boolean).join(' · ')));
  }
  if (index.partial) lines.push(md('The scan stopped early. Some files may be missing.'));
  lines.push('Expires ' + expiry(expires));
  const rows = [];
  if (buttons?.length) rows.push(buttons);
  const browse = [link('Browse files', url, rows.length ? undefined : 'primary')];
  if (url.length <= 256) browse.push({ text: 'Copy link', copy_text: { text: url } });
  rows.push(browse, ...(shortcuts || []));
  return card(lines.join('\n'), ...rows);
}

function results(base, items) {
  if (items.length === 1) return archiveCard(base, items[0]);
  const choices = [],
    failures = new Map(),
    expiries = [];
  for (const { number, index, url, expires } of items) {
    if (index.error) {
      const numbers = failures.get(index.error) || [];
      numbers.push(number);
      failures.set(index.error, numbers);
    } else {
      choices.push([link(number + '. ' + (index.pixel ? 'Pixeldrain · Open in browser' : label(index.title, 36)), url)]);
      expiries.push(expires);
    }
  }
  const count = choices.length;
  const heading = !failures.size
    ? count + ' archives'
    : count
      ? count + ' of ' + items.length + ' archives ready'
      : 'Couldn’t open these archives';
  const lines = ['*' + heading + '*'];
  if (count) {
    const earliest = Math.min(...expiries);
    lines.push(
      (earliest < Math.max(...expiries) ? 'Earliest expiry ' : 'Expires ') + expiry(earliest),
    );
  } else choices.push(actions(base));
  for (const [reason, numbers] of failures) {
    const ids = (numbers.length === 1 ? 'Link ' : 'Links ') + numbers.join(', ');
    lines.push('', section(ids, reason));
  }
  return card(lines.join('\n'), ...choices);
}

async function readArchive(env, base, { number, parts, index }) {
  if (index) return { number, index };
  const item = { number, parts: parts.length };
  try {
    const archive = await resolveArchive(env, parts, base);
    item.url = base + archive.url;
    item.expires = archive.expires;
    item.index = await archive.stub.page(0, '');
    if (item.expires <= Date.now() / 1000)
      throw new Problem(
        410,
        'The link expired while I was reading it. Send a fresh download link.',
      );
    if (!item.index.pixel && !item.index.error && !item.index.count)
      throw new Problem(
        422,
        item.index.skipped
          ? 'Use plain TAR or a password-free archive in Store mode (no compression).'
          : 'This archive is empty. Send a different link.',
      );
  } catch (error) {
    item.index =
      error instanceof Problem
        ? { status: error.status, error: error.message }
        : { status: 503, error: 'I couldn’t get the file list. Try again in a moment.' };
  }
  return item;
}

async function publish(env, ctx, msg, base, items) {
  // Only offer actions after the catalog confirms which files are available.
  const scan = Promise.all(items.map((item) => readArchive(env, base, item)));
  const ready = await Promise.race([scan, sleep(650)]);
  if (ready) return send(env, msg, results(base, ready));
  const progress =
    items.length > 1 ? 'Checking ' + items.length + ' links…' : 'Reading the file list…';
  const sent = await send(env, msg, { text: progress });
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
        text: 'Try the download in a private tab. It should start without signing in. Use plain TAR or an unencrypted ZIP, RAR or 7z in Store mode. The host must support byte ranges.',
      });
    await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id });
    const msg = callback.message;
    if (msg?.chat && ['help', 'start', 'links', 'playback'].includes(callback.data))
      await edit(env, msg, guide(base, msg.chat.type !== 'private', callback.data));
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
  if (command === 'start' || command === 'help') return send(env, msg, guide(base, group, command));
  const hint = (text) => send(env, msg, card(md(text), actions(base)));
  if (command && !commands.has(command))
    return hint(
      'I don’t recognize that command. Send the archive link directly, or tap /parts for a split archive.',
    );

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
  if (!links.length) {
    if (msg.document || msg.video)
      return hint('I can only read files from a public download link. Send the archive URL here.');
    return hint('Paste a direct download link to a ZIP, RAR, 7z or TAR file.');
  }
  const split = command === 'parts';
  const sources = new Set(),
    items = [];
  for (const [i, value] of links.entries()) {
    const number = i + 1;
    try {
      const url = sourceUrl(value);
      if (sources.has(url)) {
        if (split)
          return hint(
            'Part ' +
              number +
              ' repeats a link. Send /parts with at least two different links, one per part.',
          );
        continue;
      }
      sources.add(url);
      if (!split) items.push({ number, parts: [url] });
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      if (split) return hint('Check part ' + number + '. ' + error.message);
      items.push({ number, index: { status: error.status, error: error.message } });
    }
  }
  if (Math.max(sources.size, items.length) > MAX_LINKS)
    return hint('Send up to ' + MAX_LINKS + ' links at a time.');
  if (split) {
    if (sources.size < 2)
      return hint('A split archive needs at least two links. For one archive, use /open.');
    items.push({ number: 1, parts: [...sources] });
  }
  await publish(env, ctx, msg, base, items);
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

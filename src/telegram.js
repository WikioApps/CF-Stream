import { admin, callback } from './admin.js';
import { botName, edit, help, notifyOwners, send, welcome, webButton } from './bot-api.js';
import { ticket } from './access.js';
import { botToken, desk, MAX_LINKS, owners, room } from './config.js';
import { nameFromUrl } from './archives/parts.js';
import { enc, html, leaf, Problem, sourceUrl } from './util.js';
import { webhookSecret } from './webhook.js';

function messageLinks(msg) {
  if (!msg) return [];
  const text = msg.text || msg.caption || '',
    entities = msg.entities || msg.caption_entities || [];
  const found = entities.flatMap((e) =>
    e.type === 'text_link'
      ? [e.url]
      : e.type === 'url'
        ? [text.slice(e.offset, e.offset + e.length)]
        : [],
  );
  if (!found.length)
    found.push(...(text.match(/https?:\/\/[^\s<>]+/gi) || []).map((s) => s.replace(/[.,;]+$/, '')));
  return found;
}
function resultCard(items, base, details, index) {
  const rows = [],
    single = items.length === 1,
    first = items[0];
  let text = single
    ? '<b>' + html(first.name) + '</b>'
    : '<b>' + items.length + ' archives ready to open</b>';
  if (single && index?.error) text += '\n' + html(index.error);
  else if (single && index)
    text +=
      '\n' +
      index.count +
      ' available ' +
      (index.count === 1 ? 'file' : 'files') +
      (index.skipped ? ' · ' + index.skipped + ' unavailable' : '') +
      (index.partial ? ' · partial list' : '') +
      '.';
  else text += single ? '\nOpen the archive to choose a file.' : '\nChoose an archive below.';
  for (const [i, item] of items.entries()) {
    const link = base + '/archive?' + item.query;
    rows.push([webButton(single ? 'Open archive' : i + 1 + '. ' + item.name.slice(0, 38), link)]);
    if (single && index?.files?.length)
      for (const f of index.files.slice(0, details ? 5 : 1)) {
        const link =
          base +
          '/download/' +
          encodeURIComponent(leaf(f.name)) +
          '?file=' +
          encodeURIComponent(f.name) +
          '&' +
          item.query;
        if (link.length <= 1800) rows.push([webButton('Download ' + leaf(f.name).slice(0, 42), link)]);
      }
  }
  text +=
    '\nLinks expire at ' +
    new Date(first.exp * 1000).toISOString().slice(11, 16) +
    ' UTC on ' +
    new Date(first.exp * 1000).toISOString().slice(0, 10) +
    '.';
  return { text, rows };
}
async function publish(env, ctx, store, msg, source, mode, base, id) {
  const uid = String(msg.from.id),
    gid = msg.chat.type === 'private' ? '' : String(msg.chat.id);
  const reply = (text, rows = []) => send(env, msg.chat.id, text, rows, msg);
  const grants = await store.grant(uid, gid, source, id);
  if (grants.error) {
    await reply(html(grants.error));
    return;
  }
  const sets = mode === 'each' ? source.map((s) => [s]) : [source],
    items = [];
  for (const parts of sets) {
    const query = await ticket(env, parts, uid, gid, grants);
    const stub = room(env, grants.generation, query.get('k'));
    await stub.attach(parts, Number(query.get('exp')) * 1000);
    const name = nameFromUrl(parts[0]) || 'Archive';
    items.push({
      stub,
      query: query.toString(),
      exp: Number(query.get('exp')),
      name: name.slice(0, 120),
    });
  }
  const details = grants.mode === 'details',
    card = resultCard(items, base, details);
  const sent = await reply(card.text, card.rows);
  if (items.length === 1) {
    ctx.waitUntil(
      (async () => {
        const result = await items[0].stub.page(0, '');
        const ready = resultCard(items, base, details, result);
        await edit(env, msg.chat.id, sent.message_id, ready.text, ready.rows);
      })().catch(() => console.warn('archive_card_update_failed')),
    );
  }
  if (env.DUMP_CHAT_ID)
    ctx.waitUntil(
      send(
        env,
        env.DUMP_CHAT_ID,
        '<b>Archive request</b>\nFrom <code>' +
          uid +
          '</code> · ' +
          source.length +
          ' source links\n' +
          source.map((s, i) => '<a href="' + html(s) + '">Source ' + (i + 1) + '</a>').join(' · '),
        card.rows,
      ).catch(() => console.warn('activity_log_failed')),
    );
}
const groupCommands = new Set(['id', 'help', 'start', 'zip', 'zipparts', 'zipextracted']);
async function processUpdate(env, ctx, store, update, base) {
  if (update.callback_query) {
    await callback(env, store, update.callback_query);
    return;
  }
  const member = update.my_chat_member;
  if (member) {
    if (!owners(env).length) return;
    if (
      !['group', 'supergroup'].includes(member.chat?.type) ||
      !['member', 'administrator'].includes(member.new_chat_member?.status) ||
      ['member', 'administrator'].includes(member.old_chat_member?.status)
    )
      return;
    const id = String(member.chat.id),
      name = member.chat.title || 'Telegram group';
    const state = await store.request(id, name);
    if (state === 'new' && owners(env).includes(String(member.from?.id))) {
      await store.decide(id, 'allowed', name);
      await send(env, id, 'CF Stream is ready. Send /help for the archive commands.');
    } else if (state === 'new') await notifyOwners(env, id, name);
    return;
  }
  const msg = update.message;
  if (
    !msg?.chat ||
    !msg.from ||
    msg.from.is_bot ||
    !['private', 'group', 'supergroup'].includes(msg.chat.type)
  )
    return;
  const group = msg.chat.type !== 'private',
    uid = String(msg.from.id),
    gid = group ? String(msg.chat.id) : '';
  const raw = (msg.text || msg.caption || '').trim(),
    match = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(raw);
  const command = match?.[1].toLowerCase() || '',
    arg = match?.[3]?.trim() || '';
  if (group && !groupCommands.has(command)) return;
  if (match?.[2] && (await botName(env)).toLowerCase() !== match[2].toLowerCase()) return;
  const reply = (text, rows = []) => send(env, msg.chat.id, text, rows, msg);
  if (command === 'id') {
    await reply(
      '<b>Your Telegram ID</b>\n<code>' +
        uid +
        '</code>' +
        (group ? '\nGroup · <code>' + gid + '</code>' : ''),
    );
    return;
  }
  if (!owners(env).length) {
    if (!group) await reply(
      'Archive access is waiting for an owner to be configured. Your Telegram ID is <code>' +
      uid + '</code>.', [[webButton('Explore the sample', base + '/demo')]]);
    return;
  }
  if (group && msg.sender_chat) {
    await reply('Send the command from your personal account so your access can be checked.');
    return;
  }
  if (!group && owners(env).includes(uid) && (await admin(command, arg, env, store, msg.chat.id, reply)))
    return;
  const state = await store.context(uid, gid);
  if (!state.allowed) {
    if (state.blocked) {
      if (!group)
        await reply('Access to this bot is blocked. Contact the owner if this needs to change.');
      return;
    }
    const id = gid || uid,
      label = group
        ? msg.chat.title
        : [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ');
    const requested = await store.request(id, label || id);
    if (group && state.owner && requested !== 'blocked') {
      await store.decide(gid, 'allowed', label || id);
    } else {
      if (requested === 'new') await notifyOwners(env, id, label || id);
      if (!group || requested === 'new')
        await reply(
          (!group
            ? '<b>Welcome to CF Stream</b>\nOpen files from a remote archive, right in your browser.\n\n'
            : '') +
            (group ? 'This group' : 'Your account') +
            ' is waiting for owner approval. ' +
            (requested === 'new'
              ? 'The request has been sent.'
              : 'Your request is already on the list.'),
          !group ? [[webButton('Explore the sample', base + '/demo')]] : [],
        );
      return;
    }
  }
  if (command === 'start') {
    await reply(
      group
        ? '<b>CF Stream</b>\nSend /zipparts for a split archive or /zipextracted for separate archives. I’ll reply here with one archive card.'
        : welcome,
      [[webButton('See how it works', base + '/')]],
    );
    return;
  }
  if (command === 'help') {
    await reply(help + (state.owner && !group ? '\n\nUse /admin for access and settings.' : ''));
    return;
  }
  if (command && !['zip', 'zipparts', 'zipextracted'].includes(command)) {
    await reply('That command is not available here. Send /help for the commands you can use.');
    return;
  }
  const rawLinks = [...new Set([...messageLinks(msg), ...messageLinks(msg.reply_to_message)])];
  if (!rawLinks.length) {
    await reply(
      command
        ? 'Add the source link after the command, or reply to a message containing it.'
        : 'Send a direct archive link, or use /help for split archives.',
    );
    return;
  }
  if (rawLinks.length > MAX_LINKS) {
    await reply('Send up to ' + MAX_LINKS + ' links in one request.');
    return;
  }
  const links = rawLinks.map(sourceUrl);
  if (!command && links.length > 1) {
    await reply(
      'Use /zipparts if these links belong to one archive, or /zipextracted for separate archives.',
    );
    return;
  }
  await publish(
    env,
    ctx,
    store,
    msg,
    links,
    command === 'zipextracted' ? 'each' : 'parts',
    base,
    String(update.update_id),
  );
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
    await processUpdate(env, ctx, store, update, new URL(req.url).origin);
  } catch (e) {
    if (e instanceof Problem && update.message) {
      await send(env, update.message.chat.id, html(e.message), [], update.message);
    } else if ([400, 403].includes(e.status)) {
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

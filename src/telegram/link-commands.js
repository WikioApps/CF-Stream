import { ALLOWED_HOSTS } from '../config.js';

function extractLinks(m) {
  if (!m) return [];
  const text = m.text || m.caption || '';
  const out = text.split(/\s+/).filter((l) => /^https?:\/\//i.test(l));
  for (const e of m.entities || m.caption_entities || []) {
    if (e.type === 'text_link' && /^https?:\/\//i.test(e.url || '')) out.push(e.url);
  }
  return out;
}

export async function validateLinks(links, reply) {
  if (links.length > 10) {
    await reply('Too many links (maximum 10).');
    return false;
  }
  for (const l of links) {
    let u;
    try {
      u = new URL(l);
    } catch {
      await reply('Bad link: ' + l);
      return false;
    }
    if (ALLOWED_HOSTS.length && !ALLOWED_HOSTS.includes(u.hostname)) {
      await reply('This host is not allowed: ' + u.hostname);
      return false;
    }
  }
  return true;
}

export const ZIP_CMDS = { zipparts: 'parts', zipextracted: 'each', zip: 'parts' };

export const ZIP_USAGE =
  'Send the links with a command (zip, 7z, rar or tar):\n/zipparts link1 link2 ... - the links are parts of ONE split archive\n/zipextracted link1 link2 ... - every link is a separate complete archive\nYou can also reply to a message that has links with the command.';

export const allLinks = (msg) => [
  ...new Set(extractLinks(msg).concat(extractLinks(msg.reply_to_message))),
];

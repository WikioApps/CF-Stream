import { tgJson } from './api.js';
import { escapeHtml } from './format.js';

export function dumper(env) {
  if (!env.DUMP_CHAT_ID) return null;
  return async (text, html) =>
    (
      await tgJson(env, 'sendMessage', {
        chat_id: env.DUMP_CHAT_ID,
        text,
        parse_mode: html ? 'HTML' : undefined,
        disable_web_page_preview: true,
      })
    ).ok;
}

export async function dumpRequest(dump, who, where, links) {
  let chunk = '📥 <b>New request</b>\n👤 ' + who + '\n📍 ' + where + '\n\n🔗 Source links:';
  for (let i = 0; i < links.length; i++) {
    const line = i + 1 + '. ' + escapeHtml(links[i]);
    if (chunk.length + line.length + 1 > 3500) {
      await dump(chunk, true);
      chunk = '🔗 Source links (continued):';
    }
    chunk += '\n' + line;
  }
  await dump(chunk, true);
}

import { tgJson } from '../api.js';

export const menuDone = new Set();

export async function setMenus(env, chatId) {
  menuDone.add(String(chatId));
  const base = [
    { command: 'start', description: 'Start the bot' },
    { command: 'zipparts', description: 'Parts of one split archive' },
    { command: 'zipextracted', description: 'Separate archives, one by one' },
    { command: 'id', description: 'Show your Telegram ID' },
  ];
  const everyone = await tgJson(env, 'setMyCommands', { commands: base });
  await tgJson(env, 'setMyCommands', {
    scope: { type: 'all_group_chats' },
    commands: [
      { command: 'zipparts', description: 'Parts of one split archive: /zipparts link1 link2' },
      { command: 'zipextracted', description: 'Separate archives: /zipextracted link1 link2' },
      { command: 'id', description: 'Show IDs' },
      { command: 'help', description: 'How to use the bot here' },
    ],
  });
  const owner = await tgJson(env, 'setMyCommands', {
    scope: { type: 'chat', chat_id: Number(chatId) },
    commands: base.concat([
      { command: 'pending', description: 'People waiting for approval' },
      { command: 'allow', description: 'Allow users: /allow 123456789' },
      { command: 'block', description: 'Block users: /block 123456789' },
      { command: 'unblock', description: 'Remove a block' },
      { command: 'list', description: 'Allowed users' },
      { command: 'blocked', description: 'Blocked users' },
      { command: 'groups', description: 'Groups: allowed, blocked, waiting' },
      { command: 'allowgroup', description: 'Allow a group: /allowgroup -100123' },
      { command: 'blockgroup', description: 'Block a group' },
      { command: 'limit', description: 'Limits for users and groups' },
      { command: 'dump', description: 'Test the dump channel' },
      { command: 'linkmode', description: 'Links: together or each (one per message)' },
      { command: 'menu', description: 'Refresh this command menu' },
      { command: 'help', description: 'Admin commands' },
    ]),
  });
  return {
    ok: !!(everyone.ok && owner.ok),
    description: (!owner.ok && owner.description) || (!everyone.ok && everyone.description) || '',
  };
}

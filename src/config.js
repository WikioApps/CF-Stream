export const DAY = 86_400_000;
export const CACHE_DAYS = 28;
export const LINK_HOURS = 12;
export const MAX_LINKS = 10;
export const PAGE_SIZE = 60;
export const botToken = (env) => env.TELEGRAM_TOKEN?.trim() || env.BOT_TOKEN?.trim();
export const owners = (env) =>
  String(env.OWNER_IDS || env.ALLOWED_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^\d+$/.test(id));
export const release = (env) => env.RELEASE?.id || 'local';
export const desk = (env) => env.DESK.getByName('access/' + release(env));
export const room = (env, generation, key) =>
  env.ARCHIVES.getByName([release(env), generation, key].join('/'));

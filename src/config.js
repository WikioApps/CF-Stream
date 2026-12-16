export const DAY = 86_400_000;
export const CACHE_DAYS = 1;
export const LINK_HOURS = 12;
export const MAX_LINKS = 10;
export const PAGE_SIZE = 60;
export const botToken = (env) => env.TELEGRAM_TOKEN?.trim() || env.BOT_TOKEN?.trim();
export const release = (env) => env.RELEASE?.id || 'local';
export const desk = (env) => env.DESK.getByName('access/' + release(env));
export const room = (env, generation, key) =>
  env.ARCHIVES.getByName([release(env), generation, key].join('/'));

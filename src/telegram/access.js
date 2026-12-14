export const ownerIds = (env) =>
  (env.ALLOWED_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const isOwner = (env, id) => ownerIds(env).includes(String(id));

export const cleanMeta = (info) => ({
  n: String((info && info.n) || '').slice(0, 100),
  un: String((info && info.un) || '').slice(0, 64),
});

export async function isAllowed(env, id, fresh) {
  id = String(id);
  if (isOwner(env, id)) return true;
  if (!env.USERS) return false;
  try {
    return (await env.USERS.get('u:' + id, fresh ? undefined : { cacheTtl: 60 })) !== null;
  } catch (e) {
    console.log('KV error', e.message);
    return !fresh;
  } // A transient KV error must not interrupt an already signed download.
}

export async function listKeys(env, prefix) {
  const rows = [];
  let cursor;
  do {
    const r = await env.USERS.list({ prefix, cursor });
    r.keys.forEach((k) => rows.push({ id: k.name.slice(prefix.length), meta: k.metadata || {} }));
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return rows;
}

export async function pendingInfo(env, id) {
  try {
    const r = await env.USERS.getWithMetadata('r:' + id);
    if (r && r.metadata) return r.metadata;
  } catch (_) {}
  return {};
}

export async function setAllowed(env, id, info) {
  await Promise.all([
    env.USERS.put('u:' + id, String(Date.now()), { metadata: cleanMeta(info) }),
    env.USERS.delete('b:' + id),
    env.USERS.delete('r:' + id),
  ]);
}

export async function setBlocked(env, id, info) {
  await Promise.all([
    env.USERS.put('b:' + id, String(Date.now()), { metadata: cleanMeta(info) }),
    env.USERS.delete('u:' + id),
    env.USERS.delete('gu:' + id),
    env.USERS.delete('r:' + id),
  ]);
}

export async function ensureGroupUser(env, uid, gid) {
  try {
    if ((await env.USERS.get('gu:' + uid, { cacheTtl: 60 })) !== String(gid))
      await env.USERS.put('gu:' + uid, String(gid));
  } catch (e) {
    console.log('gu error', e.message);
  }
}

export async function canStream(env, uid) {
  if (await isAllowed(env, uid, false)) return true;
  if (!env.USERS) return false;
  try {
    const [b, gid] = await Promise.all([
      env.USERS.get('b:' + uid, { cacheTtl: 60 }),
      env.USERS.get('gu:' + uid, { cacheTtl: 60 }),
    ]);
    if (b !== null || gid === null) return false;
    return (await env.USERS.get('g:' + gid, { cacheTtl: 60 })) !== null;
  } catch (e) {
    return true;
  }
}

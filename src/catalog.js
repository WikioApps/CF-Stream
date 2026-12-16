import { DurableObject } from 'cloudflare:workers';
import { CACHE_DAYS, DAY, MAX_LINKS, PAGE_SIZE } from './config.js';
import { scanArchive, orderParts, originName } from './archives/index.js';
import { zipDataStart, ZipEntryError } from './archives/zip.js';
import { inspectParts, readSpan } from './origin.js';
import { MB, publicIssue, Problem } from './util.js';

// Only the public identifier is passed to the official Pixeldrain file API.
// Never forward a mirror's query string, credentials or redirect destinations.
function publicPixelId(parts) {
  if (parts.length !== 1) return;
  const url = new URL(parts[0]);
  if (url.search && url.search !== '?download') return;
  if (url.origin === 'https://cdn.pixeldrain.eu.cc')
    return /^\/([a-zA-Z0-9]{8})\/?$/.exec(url.pathname)?.[1];
  if (url.origin === 'https://pixeldrain.com')
    return /^\/(?:u|api\/file)\/([a-zA-Z0-9]{8})\/?$/.exec(url.pathname)?.[1];
}

function unavailable(name, entry) {
  if (entry.encrypted) return 'encrypted';
  if (entry.incomplete) return 'incomplete';
  if (entry.method !== 0 && entry.packed == null) return 'compressed';
  if (entry.packed != null && (entry.size > 4096 * MB || entry.size > entry.packed * 200 + MB))
    return 'oversized';
  if (!Number.isSafeInteger(entry.size) || entry.size < 0 ||
      !name || name.length > 4096 || !name.isWellFormed() ||
      /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(name))
    return 'invalid';
}

function emptyArchive(omitted, truncated) {
  if (truncated) return 'No readable files were found before the scan limit. Try a smaller archive.';
  if (omitted.incomplete) return 'The archive is incomplete. Include all the parts in order, or get a fresh copy.';
  if (omitted.encrypted) return 'The files are encrypted. Ask for an archive without a password, saved in Store mode.';
  if (omitted.oversized) return 'These files expand beyond the browser extraction limit. Use a ZIP saved in Store mode.';
  if (omitted.compressed) return 'Unsupported compression. Use a ZIP with Deflate or Store, or a RAR or 7z in Store mode.';
  if (omitted.invalid) return 'The files have unreadable names or sizes. Try a new copy of the archive.';
  return 'This archive is empty. Choose one that contains files.';
}

async function resolveEntry(source, entry) {
  const start = await zipDataStart(source, entry);
  if (!Number.isSafeInteger(start) || start + (entry.packed ?? entry.size) > source.dataEnd)
    throw new ZipEntryError('This file is incomplete. Include every part of the archive.');
  entry.data = start;
}

export class ArchiveRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS archive (id INTEGER PRIMARY KEY, sources TEXT, expires INTEGER, info TEXT)',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, position INTEGER, detail TEXT)',
    );
    this.sql.exec('CREATE INDEX IF NOT EXISTS file_order ON files(position)');
  }
  record() {
    return this.sql.exec('SELECT * FROM archive WHERE id=1').toArray()[0];
  }
  async attach(parts, minExpiry = 0) {
    if (!Array.isArray(parts) || !parts.length || parts.length > MAX_LINKS)
      throw new Problem(400, 'Choose between 1 and ' + MAX_LINKS + ' archive parts.');
    const now = Date.now(),
      old = this.record();
    if (old && old.expires > now && old.expires >= minExpiry) return;
    if (!old || old.expires <= now) this.sql.exec('DELETE FROM files');
    const expiry = now + CACHE_DAYS * DAY;
    this.sql.exec(
      'INSERT OR REPLACE INTO archive VALUES(1,?,?,?)',
      JSON.stringify(parts),
      expiry,
      old && old.expires > now ? old.info : null,
    );
    await this.ctx.storage.setAlarm(expiry);
  }
  async alarm() {
    const record = this.record();
    if (record && record.expires > Date.now()) {
      await this.ctx.storage.setAlarm(record.expires);
      return;
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM files');
      this.sql.exec('DELETE FROM archive');
    });
  }
  async scan(record) {
    // Leave room for the Telegram response within the background task window.
    const deadline = AbortSignal.timeout(22_000);
    const sources = JSON.parse(record.sources);
    const samples = await inspectParts(sources, deadline);
    const parts = await orderParts(sources, samples, deadline);
    const index = await scanArchive(parts, samples, deadline);
    const files = [];
    const omitted = { encrypted: 0, compressed: 0, incomplete: 0, invalid: 0, oversized: 0 };
    let skipped = 0,
      total = 0;
    for (const [name, en] of index.entries) {
      const reason = unavailable(name, en);
      if (reason) {
        omitted[reason]++;
        skipped++;
        continue;
      }
      files.push([name, en]);
      total += en.size;
      if (!Number.isSafeInteger(total)) throw new Problem(422, 'This archive is too large.');
    }
    if (files.length > 8000)
      throw new Problem(422, 'This archive has over 8,000 files. Try a smaller archive.');
    if (!files.length) throw new Problem(422, emptyArchive(omitted, index.truncated));
    // A central directory can be intact even if the host cannot serve the media.
    // Check one video before advertising playback. Other offsets resolve on demand.
    const first = files.find(([name, en]) => en.size && /\.(mp4|m4v|mkv|webm|mov|ogv)$/i.test(name));
    if (first && first[1].data === null) {
      const source = { ...index, parts, signal: deadline };
      const entry = first[1];
      try {
        await resolveEntry(source, entry);
        await readSpan(source, entry.data, entry.data);
      } catch (error) {
        if (files.length === 1 || !(error instanceof ZipEntryError)) throw error;
        files.splice(files.indexOf(first), 1);
        omitted[error.reason]++;
        skipped++;
        total -= entry.size;
      }
    }
    const info = {
      parts,
      sizes: index.sizes,
      identities: index.identities,
      dataEnd: index.dataEnd,
      title: originName(samples.get(parts[0]), parts[0]) || 'Archive',
      count: files.length,
      deflated: files.filter(([, entry]) => entry.packed != null).length,
      skipped,
      omitted,
      partial: !!index.truncated,
      total,
      stamp: crypto.randomUUID(),
      checked: Date.now(),
    };
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM files');
      for (let i = 0; i < files.length; i += 28) {
        const group = files.slice(i, i + 28);
        this.sql.exec(
          'INSERT INTO files VALUES ' + group.map(() => '(?,?,?)').join(','),
          ...group.flatMap(([n, e], j) => [n, i + j, JSON.stringify(e)]),
        );
      }
      this.sql.exec('UPDATE archive SET info=? WHERE id=1', JSON.stringify(info));
    });
    return info;
  }
  async ready() {
    const record = this.record();
    if (!record || record.expires <= Date.now())
      throw new Problem(410, 'This archive expired. Open the original download link again.');
    const pixel = publicPixelId(JSON.parse(record.sources));
    if (pixel) return { pixel };
    const saved = record.info && JSON.parse(record.info);
    if (
      saved &&
      (!saved.omitted?.compressed || saved.deflated != null) &&
      (saved.identities.every((x) => x.etag || x.modified) || Date.now() - saved.checked < 3_600_000)
    )
      return saved;
    if (!this.loading)
      this.loading = this.scan(record).finally(() => {
        this.loading = null;
      });
    return this.loading;
  }
  async page(offset = 0, search = '') {
    try {
      const i = await this.ready();
      if (i.pixel) return i;
      const filter = search ? 'WHERE instr(lower(name), lower(?))>0' : '',
        args = search ? [search] : [];
      const rows = this.sql
        .exec(
          'SELECT name,detail FROM files ' + filter + ' ORDER BY position LIMIT ? OFFSET ?',
          ...args,
          PAGE_SIZE + 1,
          offset,
        )
        .toArray();
      return {
        title: i.title,
        deflated: i.deflated || 0,
        count: i.count,
        skipped: i.skipped,
        omitted: i.omitted,
        partial: i.partial,
        total: i.total,
        files: rows.slice(0, PAGE_SIZE).map((r) => {
          const { size, packed } = JSON.parse(r.detail);
          return { name: r.name, size, ...(packed != null ? { deflated: true } : {}) };
        }),
        next: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null,
      };
    } catch (e) {
      return issue(e);
    }
  }
  async locate(name) {
    let i;
    try {
      i = await this.ready();
      if (i.pixel) throw new Problem(422, 'Open this Pixeldrain link in the archive browser.');
      const row = this.sql.exec('SELECT detail FROM files WHERE name=?', name).toArray()[0];
      if (!row)
        throw new Problem(
          404,
          'This file is no longer in the archive. Choose another file from the list.',
        );
      const entry = JSON.parse(row.detail);
      if (entry.data === null) {
        await resolveEntry(i, entry);
        this.sql.exec(
          'UPDATE files SET detail=? WHERE name=? AND EXISTS(SELECT 1 FROM archive WHERE json_extract(info,?)=?)',
          JSON.stringify(entry),
          name,
          '$.stamp',
          i.stamp,
        );
      }
      return { parts: i.parts, sizes: i.sizes, identities: i.identities, entry, stamp: i.stamp };
    } catch (e) {
      if (e.status === 409 && i) this.invalidate(i.stamp);
      return issue(e);
    }
  }
  invalidate(stamp) {
    this.sql.exec('UPDATE archive SET info=NULL WHERE json_extract(info,?)=?', '$.stamp', stamp);
  }
}
function issue(error) {
  const e = publicIssue(error);
  return { error: e.message, status: e.status };
}

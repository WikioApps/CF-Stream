import { scanZip, zipDataStart } from '../archives/zip.js';
import { PAGE_SIZE } from '../config.js';
import { MB, mime, Problem } from '../util.js';

// Both local files and public byte ranges can expose a stored entry without copying it.
export async function storedZip(source, read) {
  const { entries, dataEnd } = await scanZip(source, read);
  const omitted = { encrypted: 0, compressed: 0, incomplete: 0, invalid: 0 };
  const count = entries.size;
  let total = 0;
  for (const [name, entry] of entries) {
    let reason;
    if (entry.encrypted) reason = 'encrypted';
    else if (entry.incomplete) reason = 'incomplete';
    else if (entry.method !== 0) reason = 'compressed';
    else if (!name || name.length > 4096 || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(name))
      reason = 'invalid';
    if (reason) {
      entries.delete(name);
      omitted[reason]++;
    } else total += entry.size;
  }
  if (!entries.size) {
    if (omitted.compressed)
      throw new Problem(422, 'These files are compressed. Extract the ZIP with an archive app on your device.');
    if (omitted.encrypted)
      throw new Problem(422, 'This ZIP is encrypted. Extract it with the password in an archive app.');
    throw new Problem(422, 'No readable files were found. Check that the ZIP is complete.');
  }
  if (entries.size > 8000 || !Number.isSafeInteger(total))
    throw new Problem(422, 'This ZIP is too large. Try a smaller archive.');

  const summary = { title: source.title, total, count: entries.size, skipped: count - entries.size, omitted, partial: false };
  function page(offset = 0, search = '') {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 8000)
      throw new Problem(400, 'This page number is invalid.');
    const query = search.slice(0, 180).toLowerCase();
    const names = [...entries.keys()].filter((name) => name.toLowerCase().includes(query));
    const files = names.slice(offset, offset + PAGE_SIZE)
      .map((name) => ({ name, size: entries.get(name).size }));
    const next = names.length > offset + PAGE_SIZE ? offset + PAGE_SIZE : null;
    return { ...summary, files, next };
  }
  async function locate(name) {
    const entry = entries.get(name);
    if (!entry) throw new Problem(404, 'Choose a file from the archive.');
    entry.data ??= await zipDataStart(source, entry, read);
    if (!Number.isSafeInteger(entry.data) || entry.data < 0 || entry.data + entry.size > dataEnd)
      throw new Problem(422, 'This archived file is incomplete. Try a fresh copy.');
    return entry;
  }
  return { page, locate, entries };
}

export async function openZip(file) {
  if (!Number.isSafeInteger(file.size) || file.size < 22)
    throw new Problem(422, 'Choose a complete ZIP file.');
  const source = { title: file.name, total: file.size, sizes: [file.size] };
  async function read(_, start, end) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || end < start || end >= file.size || end - start + 1 > 4 * MB)
      throw new Problem(422, 'The ZIP contains an invalid file offset.');
    return new Uint8Array(await file.slice(start, end + 1).arrayBuffer());
  }
  const { page, locate } = await storedZip(source, read);
  async function blob(name) {
    const { data, size } = await locate(name);
    return file.slice(data, data + size, mime(name));
  }
  return { page, blob };
}

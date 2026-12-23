const { mkdir, readdir, rename, rm, stat, writeFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

// The editor keeps a copy of each take it opens (with the latest edit) in the app's data folder, newest first.
const RECENT_TAKE_LIMIT = 12;
const MAX_TAKE_BYTES = 128 * 1024 ** 2;
const validRecentName = name => typeof name === 'string' && /^[a-z0-9-]{1,80}$/.test(name);

/**
 * The take files in `folder`, newest first, as `{ path, name, size, modified }`. With `anyJson` also those saved under a name
 * without `.take`: they are marked `plain`, because only their contents tell whether they are takes.
 */
async function listTakeFiles(folder, { anyJson = false } = {}) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const plain = !/\.take\.json$/i.test(entry.name);
    if (!entry.isFile() || (plain && !(anyJson && /\.json$/i.test(entry.name)))) continue;
    const filePath = path.join(folder, entry.name);
    try {
      const info = await stat(filePath);
      if (!info.isFile() || info.size === 0 || info.size > MAX_TAKE_BYTES) continue;
      files.push({ path: filePath, name: entry.name.replace(/(\.take)?\.json$/i, ''), size: info.size, modified: info.mtimeMs, ...(plain && { plain }) });
    } catch { /* Skip unreadable takes. */ }
  }
  return files.sort((a, b) => b.modified - a.modified);
}

/**
 * Writes `text` as `<name>.take.json` in `folder` (through a temporary file, so a crash never leaves half a take),
 * then removes all but the newest `limit` takes there and tells `onRemoved` their names.
 */
async function writeRecentTake(folder, name, text, limit = RECENT_TAKE_LIMIT, onRemoved = () => {}) {
  if (!validRecentName(name)) throw new Error('Invalid take name.');
  if (typeof text !== 'string' || !text.length || Buffer.byteLength(text) > MAX_TAKE_BYTES) throw new Error('Invalid take.');
  await mkdir(folder, { recursive: true });
  const target = path.join(folder, `${name}.take.json`);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
  const old = (await listTakeFiles(folder)).slice(limit);
  await Promise.all(old.map(file => rm(file.path, { force: true }).catch(() => {})));
  if (old.length) onRemoved(old.map(file => file.name));
  return target;
}

module.exports = { listTakeFiles, writeRecentTake, validRecentName, RECENT_TAKE_LIMIT };

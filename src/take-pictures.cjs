const { mkdir, readdir, readFile, rename, rm, stat, writeFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { validRecentName } = require('./recent-takes.cjs');

// A small picture of each take for the take menu, `<key>.jpg` in the app's data folder. The key is the name of the take's
// recording (take-key.cjs), so a saved copy and the automatic one share a picture.
const PICTURE_LIMIT = 240;
const MAX_PICTURE_BYTES = 200 * 1024;

/** A whole JPEG file of a sensible size. */
const validPicture = bytes => bytes instanceof Uint8Array && bytes.length > 100 && bytes.length <= MAX_PICTURE_BYTES &&
  bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;

const pictureFile = (folder, key) => {
  if (!validRecentName(key)) throw new Error('Invalid picture name.');
  return path.join(folder, `${key}.jpg`);
};

/** The names of the pictures too many, oldest first to go. `files` are `{ name, modified }`. */
const picturesToDrop = (files, limit = PICTURE_LIMIT) => [...files].sort((a, b) => b.modified - a.modified).slice(limit).map(file => file.name);

/** Keeps `bytes` as the picture of `key`. Without `replace` one that is there already stays. True when it was written. */
async function savePicture(folder, key, bytes, { replace = false, limit = PICTURE_LIMIT } = {}) {
  const target = pictureFile(folder, key);
  if (!validPicture(bytes)) throw new Error('Invalid picture.');
  if (!replace && await stat(target).then(() => true, () => false)) return false;
  await mkdir(folder, { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, target);
  } finally { await rm(temporary, { force: true }).catch(() => {}); }
  const names = (await readdir(folder)).filter(name => /^[a-z0-9-]{1,80}\.jpg$/.test(name));
  if (names.length > limit) {
    const files = await Promise.all(names.map(async name => ({ name, modified: (await stat(path.join(folder, name)).catch(() => null))?.mtimeMs ?? 0 })));
    await Promise.all(picturesToDrop(files, limit).map(name => rm(path.join(folder, name), { force: true }).catch(() => {})));
  }
  return true;
}

/** The picture of `key`, or null. */
async function readPicture(folder, key) {
  const bytes = await readFile(pictureFile(folder, key)).catch(() => null);
  return bytes && validPicture(bytes) ? bytes : null;
}

const removePicture = (folder, key) => rm(pictureFile(folder, key), { force: true }).catch(() => {});

module.exports = { picturesToDrop, readPicture, removePicture, savePicture, validPicture };

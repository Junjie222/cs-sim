// Reads and writes the index of Valve's VPK archives. Only bytes, no files: steam-fetch.cjs has the pieces and makes an ordinary VPK of the wanted files
// from them, which Source 2 Viewer and tools/cs2/source2.py open like the game's own.
const SIGNATURE = 0x55aa1234;
/** The archive number of files that lie behind the index in pak01_dir.vpk itself. A map's .vpk has all its files there. */
const EMBEDDED = 0x7fff;

const lower = name => name.replaceAll('\\', '/').toLowerCase();

/** How many bytes the index takes, from the first 12 bytes of the file: { header, size }. */
function indexSize(head) {
  const version = head.length >= 12 ? head.readUInt32LE(4) : 0;
  if (![1, 2].includes(version) || head.readUInt32LE(0) !== SIGNATURE) throw new Error('This is not a VPK file.');
  return { header: version === 2 ? 28 : 12, size: head.readUInt32LE(8) };
}

/**
 * The files of a VPK, by their name in lower-case letters: { extension, folder, stem, crc, head, archive, start, length }. `head` holds the
 * first bytes of a file when the index keeps them, `start` counts from the beginning of its archive, also for files behind the index.
 */
function readIndex(data) {
  const { header, size } = indexSize(data), end = header + size;
  if (data.length < end) throw new Error('The index of a VPK file is cut off.');
  const entries = new Map();
  let at = header;
  const word = () => {
    const stop = data.indexOf(0, at);
    if (stop < 0 || stop >= end) throw new Error('The index of a VPK file is damaged.');
    const text = data.toString('utf8', at, stop);
    at = stop + 1;
    return text;
  };
  for (let extension; (extension = word());) for (let folder; (folder = word());) for (let stem; (stem = word());) {
    if (at + 18 > end) throw new Error('The index of a VPK file is damaged.');
    const early = data.readUInt16LE(at + 4), archive = data.readUInt16LE(at + 6);
    const entry = { extension, folder, stem, crc: data.readUInt32LE(at), head: data.subarray(at + 18, at + 18 + early), archive,
      start: data.readUInt32LE(at + 8) + (archive === EMBEDDED ? end : 0), length: data.readUInt32LE(at + 12) };
    at += 18 + early;
    // A space stands for "none".
    entries.set(lower(`${folder === ' ' ? '' : `${folder}/`}${stem === ' ' ? '' : stem}${extension === ' ' ? '' : `.${extension}`}`), entry);
  }
  return entries;
}

/** The index of a VPK whose files all lie in numbered archives. Version 1 has no checksums over itself, and every reader knows it. */
function writeIndex(entries) {
  const tree = new Map();
  for (const entry of entries) {
    if (!tree.has(entry.extension)) tree.set(entry.extension, new Map());
    const folders = tree.get(entry.extension);
    if (!folders.has(entry.folder)) folders.set(entry.folder, []);
    folders.get(entry.folder).push(entry);
  }
  const parts = [], word = text => parts.push(Buffer.from(`${text}\0`));
  for (const [extension, folders] of tree) {
    word(extension);
    for (const [folder, list] of folders) {
      word(folder);
      for (const { stem, crc, head, archive, start, length } of list) {
        word(stem);
        const row = Buffer.alloc(18);
        row.writeUInt32LE(crc, 0);
        row.writeUInt16LE(head.length, 4);
        row.writeUInt16LE(archive, 6);
        row.writeUInt32LE(start, 8);
        row.writeUInt32LE(length, 12);
        row.writeUInt16LE(0xffff, 16);
        parts.push(row, head);
      }
      word('');
    }
    word('');
  }
  word('');
  const body = Buffer.concat(parts), top = Buffer.alloc(12);
  top.writeUInt32LE(SIGNATURE, 0);
  top.writeUInt32LE(1, 4);
  top.writeUInt32LE(body.length, 8);
  return Buffer.concat([top, body]);
}

module.exports = { EMBEDDED, indexSize, lower, readIndex, writeIndex };

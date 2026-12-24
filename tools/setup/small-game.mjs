// Makes a small game folder out of an installed Counter-Strike 2: only the files src/setup-needs.cjs names, in ordinary VPK archives. It is what the
// set-up fetches from Steam, made without the network, to check that the steps make the same maps from it.
//
//   node tools/setup/small-game.mjs --cs2 <Counter-Strike 2> --out <folder> [--maps de_mirage,de_dust2] [--weapon 53[,...]] [--sizes <manifest.json>] [--list <file.json>]
//
// --cs2     the installed game, the folder that holds game/csgo. It is only read.
// --out     gets game/csgo/pak01_dir.vpk, pak01_000.vpk ..., maps/<code>.vpk and game/core. Without it nothing is written.
// --maps    any map of the game (default: those of the set-up); an empty text for none
// --weapon  only these weapons, by their slots, and no maps
// --sizes   Steam's list of the game's pieces, as { files: [{ n: name, c: [[sha1, offset, size, packed size], ...] }] }: says what each group is to download
// --list    writes the names of each group
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, writeFileSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { crc32 } from 'node:zlib';

const require = createRequire(import.meta.url);
const { SETUP_MAPS } = require('../../src/setup-steps.cjs');
const { further, mapNeeds, needsReader, setupNeeds, weaponNeeds } = require('../../src/setup-needs.cjs');
const { EMBEDDED, readIndex, writeIndex } = require('../../src/small-vpk.cjs');

const ARCHIVE_BYTES = 200 << 20;
const { values } = parseArgs({ options: { cs2: { type: 'string' }, out: { type: 'string' }, maps: { type: 'string' }, weapon: { type: 'string' }, sizes: { type: 'string' }, list: { type: 'string' } } });
const stop = text => { console.error(text); process.exit(1); };
if (!values.cs2 || !existsSync(path.join(values.cs2, 'game/csgo/pak01_dir.vpk'))) stop('usage: node tools/setup/small-game.mjs --cs2 <Counter-Strike 2> --out <folder> [--maps de_mirage] [--weapon 53] [--sizes <manifest.json>] [--list <file.json>]');
const game = path.resolve(values.cs2);
const codes = (values.maps ?? (values.weapon ? '' : SETUP_MAPS.map(map => map.code).join())).split(',').filter(Boolean);
const known = codes.filter(code => SETUP_MAPS.some(map => map.code === code));
if (values.out) {
  const way = path.relative(game, path.resolve(values.out));
  if (!way.startsWith('..') && !path.isAbsolute(way)) stop('The small folder must not be inside the game.');
  if (existsSync(values.out) && readdirSync(values.out).length) stop(`${values.out} is not empty.`);
}

// Where a name is looked for, in this order. The shaders go into pak01 too: Source 2 Viewer finds them there.
const ROOTS = ['csgo/pak01', 'csgo/shaders_vulkan', 'core/pak01', 'core/shaders_vulkan'];
const files = new Map();
const open = file => { if (!files.has(file)) files.set(file, openSync(path.join(game, 'game', file), 'r')); return files.get(file); };
const archive = (root, number) => number !== EMBEDDED ? `${root}_${String(number).padStart(3, '0')}.vpk` : ROOTS.includes(root) ? `${root}_dir.vpk` : `${root}.vpk`;
const index = root => ({ root, entries: readIndex(readFileSync(path.join(game, 'game', archive(root, EMBEDDED)))) });
function contents({ root, entries }, name) {
  const entry = entries.get(name), data = Buffer.alloc(entry.head.length + entry.length);
  entry.head.copy(data);
  if (entry.length && readSync(open(archive(root, entry.archive)), data, entry.head.length, entry.length, entry.start) !== entry.length) throw new Error(`${name} is cut off in the game's files.`);
  if (crc32(data) !== entry.crc) throw new Error(`${name} is damaged in the game's files.`);
  return data;
}

const paks = ROOTS.filter(root => existsSync(path.join(game, 'game', archive(root, EMBEDDED)))).map(index);
const pakOf = name => paks.find(({ entries }) => entries.has(name));
const groups = values.weapon ? values.weapon.split(',').map(slot => weaponNeeds(Number(slot)))
  : [...setupNeeds({ maps: known, library: path.resolve('not-a-library') }), ...codes.filter(code => !known.includes(code)).flatMap(code => mapNeeds(code))];
const reader = needsReader(groups, paks.flatMap(({ entries }) => [...entries.keys()]));
const wanted = new Set(), todo = [];
const add = names => { for (const name of names) { wanted.add(name); if (further(name)) todo.push(name); } };
add(reader.first());
for (const code of codes) {
  const map = index(`csgo/maps/${code}`);
  add(reader.takeMap(code, map.entries.keys(), name => contents(map, name)));
}
// Of the large shaders only the parts that are opened. The rest is zeros.
const partsOf = (name, id) => {
  const pak = pakOf(name), { length } = pak.entries.get(name), start = count => { const data = Buffer.alloc(count); readSync(open(archive(pak.root, pak.entries.get(name).archive)), data, 0, count, pak.entries.get(name).start); return data; };
  let answer = { head: 4 };
  while (answer.head) answer = reader.parts(name, start(answer.head), length, id);
  return answer.ranges;
};
while (todo.length) { const name = todo.pop(); add(reader.take(name, contents(pakOf(name), name))); }

const parted = new Set(reader.parted());
for (const name of parted) wanted.add(name);

const mega = bytes => (bytes / 2 ** 20).toFixed(1).padStart(8);
const steam = values.sizes && new Map(JSON.parse(readFileSync(values.sizes, 'utf8')).files.map(file => [file.n.toLowerCase(), file.c.toSorted((a, b) => a[1] - b[1])]));
/** What names take as files, and the pieces Steam would send for them. */
function measure(names, maps, id, pieces = new Map()) {
  let bytes = 0;
  const cover = (file, start, end) => { for (const piece of steam?.get(`game/${file}`) ?? []) if (piece[1] < end && piece[1] + piece[2] > start) pieces.set(piece[0], piece[3]); };
  for (const name of names) {
    const { root, entries } = pakOf(name), entry = entries.get(name);
    const ranges = parted.has(name) ? partsOf(name, id) : [[0, entry.length]];
    bytes += ranges.reduce((sum, [from, to]) => sum + to - from, entry.head.length);
    if (entry.length) for (const [from, to] of ranges) cover(archive(root, entry.archive), entry.start + from, entry.start + to);
  }
  for (const code of maps) cover(`csgo/maps/${code}.vpk`, 0, Infinity);
  return { bytes, pieces, download: [...pieces.values()].reduce((sum, size) => sum + size, 0) };
}
console.log(`${'group'.padEnd(20)}   files  MB as files${steam ? '  MB to download   MB on top of those above' : ''}`);
const together = new Map();
for (const { id, maps } of groups) {
  const names = reader.of(id), { bytes, pieces, download } = measure(names, maps, id);
  const before = together.size ? [...together.values()].reduce((sum, size) => sum + size, 0) : 0;
  for (const [sha, size] of pieces) together.set(sha, size);
  console.log(`${id.padEnd(20)}${String(names.size).padStart(8)}  ${mega(bytes)}${steam ? `     ${mega(download)}        ${mega([...together.values()].reduce((sum, size) => sum + size, 0) - before)}` : ''}`);
}
const all = measure(wanted, codes);
console.log(`${'all'.padEnd(20)}${String(wanted.size).padStart(8)}  ${mega(all.bytes)}${steam ? `     ${mega(all.download)}   ${all.pieces.size} pieces` : ''}`);
if (reader.missing().length) console.log(`Not in this version of the game: ${reader.missing().join(', ')}`);
if (values.list) writeFileSync(values.list, JSON.stringify(Object.fromEntries(groups.map(({ id }) => [id, [...reader.of(id)].sort()])), null, 1));
if (!values.out) process.exit(0);

const target = path.join(path.resolve(values.out), 'game');
for (const part of ['csgo', 'core']) {
  mkdirSync(path.join(target, part), { recursive: true });
  const entries = [];
  let number = 0, at = 0, file = null;
  for (const name of [...wanted].sort()) {
    const pak = pakOf(name);
    if (!pak.root.startsWith(`${part}/`)) continue;
    const { extension, folder, stem } = pak.entries.get(name);
    let data = contents(pak, name);
    if (parted.has(name)) { const whole = data; data = Buffer.alloc(whole.length); for (const [from, to] of partsOf(name)) whole.copy(data, from, from, to); }
    if (file !== null && at + data.length > ARCHIVE_BYTES) { closeSync(file); file = null; number++; at = 0; }
    file ??= openSync(path.join(target, archive(`${part}/pak01`, number)), 'w');
    if (data.length) writeSync(file, data);
    entries.push({ extension, folder, stem, crc: crc32(data), head: Buffer.alloc(0), archive: number, start: at, length: data.length });
    at += data.length;
  }
  if (file !== null) closeSync(file);
  // Both are opened by the steps, so both are there even when one holds nothing.
  writeFileSync(path.join(target, part, 'pak01_dir.vpk'), writeIndex(entries));
  for (const name of ['gameinfo.gi', 'steam.inf']) if (existsSync(path.join(game, 'game', part, name))) copyFileSync(path.join(game, 'game', part, name), path.join(target, part, name));
}
for (const code of codes) {
  mkdirSync(path.join(target, 'csgo/maps'), { recursive: true });
  copyFileSync(path.join(game, `game/csgo/maps/${code}.vpk`), path.join(target, `csgo/maps/${code}.vpk`));
}
console.log(`Written to ${path.dirname(target)}`);

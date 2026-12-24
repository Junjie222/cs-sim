// The fetcher against a made-up game on a made-up Steam: names, bytes and errors, never the network and never a file of the game.
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { crc32, deflateRawSync, zstdCompressSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { unpackLzma } = require('../src/lzma.cjs');
const { SetupError } = require('../src/setup-tools.cjs');
const { readIndex, writeIndex } = require('../src/small-vpk.cjs');
const { createFetcher, openSession, receive } = require('../src/steam-fetch.cjs');
const { createSteamSource } = require('../src/steam-source.cjs');

const KEY = createHash('sha256').update('a made-up key').digest();
const sha1 = data => createHash('sha1').update(data).digest('hex');
/** Bytes that look like nothing, the same each time. */
const noise = (length, seed) => { const parts = []; for (let size = 0, step = 0; size < length; size += 64, step++) parts.push(createHash('sha512').update(`${seed} ${step}`).digest()); return Buffer.concat(parts).subarray(0, length); };
const packLzma = data => new Promise((resolve, reject) => require('lzma').compress(data, 1, (result, error) => error ? reject(error) : resolve(Buffer.from(result))));

/** The three ways Steam packs a piece, then its encryption. */
const packings = {
  zstd: async data => { const size = Buffer.alloc(8); size.writeUInt32LE(data.length, 4); return Buffer.concat([Buffer.from('VSZa\0\0\0\0'), zstdCompressSync(data), size, Buffer.from('\0\0\0\0zsv')]); },
  lzma: async data => { const packed = await packLzma(data), size = Buffer.alloc(8); size.writeUInt32LE(data.length, 4); return Buffer.concat([Buffer.from('VZa\0\0\0\0'), packed.subarray(0, 5), packed.subarray(13), size, Buffer.from('zv')]); },
  zip: async data => { const head = Buffer.alloc(30); head.write('PK\x03\x04'); head.writeUInt16LE(8, 8); head.writeUInt16LE(1, 26); return Buffer.concat([head, Buffer.from('z'), deflateRawSync(data), Buffer.from('PK\x01\x02 and more')]); },
};
function encrypt(data) {
  const start = randomBytes(16), first = createCipheriv('aes-256-ecb', KEY, null).setAutoPadding(false), rest = createCipheriv('aes-256-cbc', KEY, start);
  return Buffer.concat([first.update(start), first.final(), rest.update(data), rest.final()]);
}

/** An archive: { name: bytes } to its index and one or more archives. A name in `inside` lies behind the index, one in `early` has its first 5 bytes in it. */
function vpk(files, { archives = 1, inside = [], early = [] } = {}) {
  const bodies = Array.from({ length: archives }, () => []), sizes = Array(archives).fill(0), behind = [];
  let behindSize = 0, turn = 0;
  const entries = Object.entries(files).map(([name, data]) => {
    const [, folder = ' ', stem, extension] = /^(?:(.+)\/)?([^/]*)\.([^./]+)$/.exec(name);
    const head = early.includes(name) ? data.subarray(0, 5) : Buffer.alloc(0), rest = data.subarray(head.length), crc = crc32(data);
    if (inside.includes(name)) { behind.push(rest); behindSize += rest.length; return { folder, stem, extension, crc, head, archive: 0x7fff, start: behindSize - rest.length, length: rest.length }; }
    const archive = turn++ % archives, start = sizes[archive];
    bodies[archive].push(rest);
    sizes[archive] += rest.length;
    return { folder, stem, extension, crc, head, archive, start, length: rest.length };
  });
  return { index: Buffer.concat([writeIndex(entries), ...behind]), archives: bodies.map(parts => Buffer.concat(parts)) };
}

/** A Steam that has these files of the game, in pieces of `size` bytes. */
async function steam(depot, { size = 1000, manifestId = '1', hosts = ['https://one.invalid', 'https://two.invalid', 'https://three.invalid'] } = {}) {
  const packed = new Map(), files = new Map();
  const kinds = Object.values(packings);
  for (const [name, data] of Object.entries(depot)) {
    const pieces = [];
    for (let offset = 0; offset < data.length; offset += size) {
      const part = data.subarray(offset, offset + size), sha = sha1(part);
      if (!packed.has(sha)) packed.set(sha, encrypt(await kinds[packed.size % 3](part)));
      pieces.push({ sha, offset, size: part.length, packed: packed.get(sha).length });
    }
    files.set(name.toLowerCase(), { name, size: data.length, sha: sha1(data), pieces });
  }
  const made = { packed, asked: [], most: 0, trouble: null, session: { buildId: `b${manifestId}`, manifestId, bytes: 1e6, files, key: KEY, servers: hosts } };
  let open = 0;
  made.receive = async (url, { signal, onBytes }) => {
    const [, host, sha] = /^(https:\/\/[^/]+)\/depot\/2347770\/chunk\/(\w{40})$/.exec(url);
    made.asked.push({ host, sha });
    made.most = Math.max(made.most, ++open);
    try {
      await new Promise(resolve => setImmediate(resolve));
      signal.throwIfAborted();
      const wrong = made.trouble?.({ host, sha, turn: made.asked.filter(row => row.sha === sha).length });
      if (wrong instanceof Error) throw wrong;
      const data = wrong ?? packed.get(sha);
      onBytes(data.length);
      return data;
    } finally { open--; }
  };
  return made;
}

/** Follows ".refs" files, whose text is the names of others. This stands for needsReader() of setup-needs.cjs. */
function reader(groups, names) {
  const index = new Set(names), seen = new Set(), missing = new Set();
  const want = list => list.flatMap(name => { name = name.toLowerCase(); if (!index.has(name)) { missing.add(name); return []; } return seen.has(name) ? [] : (seen.add(name), [name]); });
  const inside = data => data.toString().split('\n').filter(Boolean);
  return {
    first: () => want(groups.flatMap(group => [...group.files, ...group.prefixes.flatMap(prefix => names.filter(name => name.startsWith(prefix)))])),
    take: (name, data) => name.endsWith('.refs') ? want(inside(data)) : [],
    takeMap: (code, own, read) => want([...own].filter(name => name.endsWith('.refs')).flatMap(name => inside(read(name)))),
    missing: () => [...missing],
  };
}
const group = more => ({ files: [], prefixes: [], maps: [], follow: true, ...more });

const GAME = {
  'Weapons/Gun.refs': Buffer.from('materials/gun.refs\nmaterials/engine.vtex_c\nnowhere/lost.vmat_c'),
  'materials/gun.refs': Buffer.from('Textures/Gun_Color.vtex_c\ntextures/small.vtex_c\nshaders/skin.vcs'),
  'textures/gun_color.vtex_c': noise(4321, 'colour'),
  'textures/small.vtex_c': noise(40, 'small'),
  'textures/other.vtex_c': noise(9000, 'other'),
  'textures/map.vtex_c': noise(2500, 'map'),
  'sounds/a.vsnd_c': noise(700, 'a'), 'sounds/b.vsnd_c': noise(1300, 'b'), 'sounds/empty.vsnd_c': Buffer.alloc(0),
  'scripts/list.txt': Buffer.from('in the index itself'), 'root.txt': Buffer.from('has no folder'),
};
const MAP = vpk({ 'maps/de_test/world.refs': Buffer.from('textures/map.vtex_c'), 'maps/de_test/big.vmdl_c': noise(3500, 'mesh') }, { archives: 1, inside: ['maps/de_test/world.refs', 'maps/de_test/big.vmdl_c'] }).index;
function depotOf(game = GAME) {
  const csgo = vpk(game, { archives: 2, inside: ['scripts/list.txt'], early: ['textures/small.vtex_c', 'sounds/b.vsnd_c'] });
  const shaders = vpk({ 'shaders/skin.vcs': noise(1500, 'shader') }), core = vpk({ 'materials/engine.vtex_c': noise(1200, 'engine'), 'materials/unused.vtex_c': noise(5000, 'unused') });
  return { 'game/csgo/pak01_dir.vpk': csgo.index, 'game/csgo/pak01_000.vpk': csgo.archives[0], 'game/csgo/pak01_001.vpk': csgo.archives[1], 'game/csgo/shaders_vulkan_dir.vpk': shaders.index,
    'game/csgo/shaders_vulkan_000.vpk': shaders.archives[0], 'game/core/pak01_dir.vpk': core.index, 'game/core/pak01_000.vpk': core.archives[0], 'game/csgo/maps/de_test.vpk': MAP,
    'game/csgo/gameinfo.gi': Buffer.from('"GameInfo" {}'), 'game/csgo/steam.inf': Buffer.from('PatchVersion=1.0') };
}
const GROUPS = [group({ files: ['weapons/gun.refs', 'scripts/list.txt', 'root.txt'] }), group({ prefixes: ['sounds/'] }), group({ maps: ['de_test'] })];

async function scratch(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'cs-sim-steam-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  return path.join(root, 'Игры ü', 'game files');
}
const fetcher = (from, more = {}) => createFetcher({ session: async () => from.session, receive: from.receive, reader, wait: 1, ...more });
/** All files of a small archive, read the ordinary way: { name: bytes }. */
function contents(folder, root) {
  const at = path.join(folder, 'game', root);
  return Object.fromEntries([...readIndex(readFileSync(path.join(at, 'pak01_dir.vpk')))].map(([name, { head, archive, start, length }]) => {
    const file = length ? readFileSync(path.join(at, `pak01_${String(archive).padStart(3, '0')}.vpk`)) : Buffer.alloc(0);
    const data = Buffer.concat([head, file.subarray(start, start + length)]);
    assert.equal(data.length, head.length + length, name);
    return [name, data];
  }));
}
const everything = async folder => (await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])).filter(entry => entry.isFile()).map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();

test('the small game folder holds the wanted files byte for byte, and what they name, wherever that lies', async t => {
  const folder = await scratch(t), from = await steam(depotOf()), seen = [];
  const result = await fetcher(from).fetch({ folder, groups: GROUPS, onProgress: now => seen.push(now) });
  const csgo = contents(folder, 'csgo');
  const wanted = ['materials/gun.refs', 'root.txt', 'scripts/list.txt', 'sounds/a.vsnd_c', 'sounds/b.vsnd_c', 'sounds/empty.vsnd_c', 'textures/gun_color.vtex_c', 'textures/map.vtex_c', 'textures/small.vtex_c'];
  assert.deepEqual(Object.keys(csgo).sort(), [...wanted, 'shaders/skin.vcs', 'weapons/gun.refs'].sort());
  for (const name of wanted) assert.deepEqual(csgo[name], GAME[name], name);
  assert.deepEqual(csgo['weapons/gun.refs'], GAME['Weapons/Gun.refs']);
  assert.deepEqual(csgo['shaders/skin.vcs'], noise(1500, 'shader'));
  assert.deepEqual(contents(folder, 'core'), { 'materials/engine.vtex_c': noise(1200, 'engine') });
  assert.deepEqual(await readFile(path.join(folder, 'game/csgo/maps/de_test.vpk')), MAP);
  assert.equal(await readFile(path.join(folder, 'game/csgo/steam.inf'), 'utf8'), 'PatchVersion=1.0');
  assert.deepEqual(result, { folder, buildId: 'b1', manifestId: '1', files: 15, bytes: result.bytes, missing: ['nowhere/lost.vmat_c'] });
  assert.equal(existsSync(path.join(folder, 'pieces')), false, 'the pieces are gone');
  assert.ok(from.most <= 4, `${from.most} at the same time`);
  assert.equal(new Set(from.asked.map(row => row.sha)).size, from.asked.length, 'no piece came twice');
  const unused = sha1(noise(5000, 'unused').subarray(1000, 2000));
  assert.equal(from.asked.some(row => row.sha === unused), false);
  assert.deepEqual([...new Set(seen.map(now => now.phase))], ['connecting', 'looking', 'downloading', 'writing']);
  const last = seen.filter(now => now.phase === 'downloading').at(-1);
  assert.equal(last.done, last.total);
  assert.deepEqual({ ...seen.at(-1) }, { phase: 'writing', done: result.bytes, total: result.bytes });

  // The second time nothing is asked, not even who is there.
  const again = createFetcher({ session: async () => assert.fail('Steam was asked'), reader });
  assert.deepEqual(await again.fetch({ folder, groups: GROUPS }), result);
  // A changed list, another version of the app or a lost file make it anew.
  await rm(path.join(folder, 'game/core/pak01_dir.vpk'));
  await assert.rejects(again.fetch({ folder, groups: GROUPS }), /Steam was asked/);
  const fewer = await fetcher(from).fetch({ folder, groups: [group({ files: ['root.txt'] })] });
  assert.deepEqual([Object.keys(contents(folder, 'csgo')), contents(folder, 'core'), fewer.missing], [['root.txt'], {}, []]);
  assert.equal(existsSync(path.join(folder, 'game/csgo/maps')), false, 'what the last one had and this one has not is gone');
});

test('of a large shader only the parts that are opened come, and the rest is zeros', async t => {
  const big = noise(20000, 'programs'), game = { ...GAME, 'shaders/big.vcs': big }, asked = [];
  const parted = ranges => (...args) => ({ ...reader(...args), parted: () => ['shaders/big.vcs'],
    parts: (name, start, size) => { asked.push([start.length, size]); return start.length < 600 ? { head: start.length ? 600 : 4 } : { ranges }; } });
  const folder = await scratch(t), from = await steam(depotOf(game)), groups = [group({ files: ['root.txt'] })];
  const { bytes } = await fetcher(from, { reader: parted([[0, 600], [7100, 7300], [15000, 15001]]) }).fetch({ folder, groups });
  assert.deepEqual(asked, [[0, 20000], [4, 20000], [600, 20000]]);
  const expected = Buffer.alloc(20000);
  for (const [start, end] of [[0, 600], [7100, 7300], [15000, 15001]]) big.copy(expected, start, start, end);
  assert.deepEqual(contents(folder, 'csgo')['shaders/big.vcs'], expected);
  const entry = readIndex(readFileSync(path.join(folder, 'game/csgo/pak01_dir.vpk'))).get('shaders/big.vcs');
  assert.equal(entry.crc, crc32(expected), 'a reader that checks finds no fault');
  assert.ok(bytes > 20000);
  const wanted = from.asked.length;
  const other = await scratch(t), all = await steam(depotOf(game));
  await fetcher(all, { reader: parted([[0, 20000]]) }).fetch({ folder: other, groups });
  assert.deepEqual(contents(other, 'csgo')['shaders/big.vcs'], big);
  assert.ok(all.asked.length > wanted + 10, `${wanted} and ${all.asked.length} pieces`);
});

test('a plan says what there is to fetch, and the fetch then gets only the rest', async t => {
  const folder = await scratch(t), from = await steam(depotOf());
  const plan = await fetcher(from).plan({ folder, groups: GROUPS });
  assert.equal(plan.pieces, plan.openPieces + from.asked.length);
  assert.ok(plan.haveBytes > 0 && plan.haveBytes < plan.downloadBytes);
  assert.equal(plan.haveBytes, from.asked.reduce((sum, { sha }) => sum + from.packed.get(sha).length, 0));
  assert.ok(plan.diskBytes > plan.bytes);
  const before = from.asked.length, told = [], result = await fetcher(from).fetch({ folder, groups: GROUPS, onPlan: now => told.push(now) });
  assert.equal(from.asked.length - before, plan.openPieces);
  assert.deepEqual(told, [plan]);
  assert.equal(result.bytes, plan.bytes);
});

test('a stop or a crash keeps the pieces that are whole, and only those', async t => {
  const folder = await scratch(t), from = await steam(depotOf()), stop = new AbortController();
  from.trouble = () => { if (from.asked.length >= 18) stop.abort(); };
  await assert.rejects(fetcher(from).fetch({ folder, groups: GROUPS, signal: stop.signal }), { name: 'AbortError' });
  from.trouble = null;
  const pieces = path.join(folder, 'pieces'), kept = await readdir(pieces), asked = from.asked.length;
  assert.ok(kept.length > 5 && kept.every(name => /^[0-9a-f]{40}$/.test(name)), kept.join());
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(from.asked.length, asked, 'nothing goes on after a stop');
  // The power went: one piece was half written, one has its size but not its bytes, one is too short.
  const [damaged, short] = kept;
  await writeFile(path.join(pieces, damaged), Buffer.alloc((await readFile(path.join(pieces, damaged))).length));
  await writeFile(path.join(pieces, short), 'x');
  await writeFile(path.join(pieces, `${'0'.repeat(40)}.7.part`), 'half');
  from.asked.length = 0;
  await fetcher(from).fetch({ folder, groups: GROUPS });
  const second = from.asked.map(row => row.sha);
  assert.deepEqual(kept.filter(sha => second.includes(sha)).sort(), [damaged, short].sort());
  assert.deepEqual(contents(folder, 'csgo')['textures/gun_color.vtex_c'], GAME['textures/gun_color.vtex_c']);
  assert.deepEqual(await everything(folder), ['game/core/pak01_000.vpk', 'game/core/pak01_dir.vpk', 'game/csgo/gameinfo.gi', 'game/csgo/maps/de_test.vpk', 'game/csgo/pak01_000.vpk', 'game/csgo/pak01_dir.vpk', 'game/csgo/steam.inf', 'steam-game.json']);
});

test('after an update of the game the pieces that did not change are used again', async t => {
  const folder = await scratch(t), from = await steam(depotOf());
  await fetcher(from).plan({ folder, groups: GROUPS });
  const old = new Set(from.asked.map(row => row.sha));
  const now = await steam(depotOf({ ...GAME, 'textures/small.vtex_c': noise(40, 'new') }), { manifestId: '2' });
  const result = await fetcher(now).fetch({ folder, groups: GROUPS });
  assert.equal(result.buildId, 'b2');
  assert.deepEqual(contents(folder, 'csgo')['textures/small.vtex_c'], noise(40, 'new'));
  assert.equal(now.asked.some(row => old.has(row.sha)), false);
});

test('an error is tried again on another server, but not for ever', async t => {
  const folder = await scratch(t), groups = [group({ prefixes: ['sounds/'] })];
  const from = await steam(depotOf());
  // The first server is broken, and each piece arrives damaged once.
  from.trouble = ({ host, turn }) => host.includes('one') ? Object.assign(new Error('HTTP 503'), { status: 503 }) : turn === 2 ? Buffer.from('0'.repeat(64)) : null;
  await fetcher(from).fetch({ folder, groups });
  assert.deepEqual(contents(folder, 'csgo')['sounds/b.vsnd_c'], GAME['sounds/b.vsnd_c']);
  const first = from.asked[0].sha;
  assert.equal(new Set(from.asked.filter(row => row.sha === first).map(row => row.host)).size, from.asked.filter(row => row.sha === first).length, 'each time another server');

  const cases = [
    [Object.assign(new Error('HTTP 500'), { status: 500 }), 'steam-down', /cannot be reached right now/],
    [Object.assign(new Error('getaddrinfo ENOTFOUND one.invalid'), { code: 'ENOTFOUND' }), 'offline', /no internet connection/],
    [Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }), 'steam-down', /date and time of Windows/],
    [Object.assign(new Error('HTTP 403'), { status: 403 }), 'steam-refused', /without an account/],
  ];
  for (const [wrong, reason, message] of cases) {
    const lost = await steam(depotOf());
    lost.trouble = () => wrong;
    await assert.rejects(fetcher(lost).fetch({ folder: await scratch(t), groups }), error => error instanceof SetupError && error.reason === reason && message.test(error.message) && error.cause === wrong);
    assert.ok(lost.asked.length <= 24, `${lost.asked.length} requests`);
  }
});

test('a piece Steam no longer has means an update when its list is another one by now', async t => {
  for (const [id, reason] of [['2', 'game-changed'], ['1', 'steam-down']]) {
    const from = await steam(depotOf());
    from.trouble = () => from.asked.length > 6 ? Object.assign(new Error('HTTP 404'), { status: 404 }) : null;
    let asked = 0;
    const work = fetcher(from, { session: async ({ short }) => { asked++; assert.equal(Boolean(short), asked > 1); return { ...from.session, manifestId: asked > 1 ? id : '1' }; } });
    await assert.rejects(work.fetch({ folder: await scratch(t), groups: GROUPS }), error => error.forPlayer && error.reason === reason);
    assert.equal(asked, 2);
  }
});

test('a full disk and a locked folder are said, and a wrong checksum never becomes a file', async t => {
  const from = await steam(depotOf());
  for (const [code, reason] of [['ENOSPC', 'disk-full'], ['EACCES', 'no-access']]) {
    const onProgress = ({ phase }) => { if (phase === 'writing') throw Object.assign(new Error(code), { code }); };
    await assert.rejects(fetcher(from).fetch({ folder: await scratch(t), groups: GROUPS, onProgress }), error => error.forPlayer && error.reason === reason);
  }
  const folder = await scratch(t), depot = depotOf();
  // The index promises other bytes than the archive has.
  depot['game/csgo/pak01_000.vpk'] = noise(depot['game/csgo/pak01_000.vpk'].length, 'something else');
  await assert.rejects(fetcher(await steam(depot), { reader: () => ({ ...reader([], []), first: () => ['textures/gun_color.vtex_c', 'textures/other.vtex_c'] }) }).fetch({ folder, groups: GROUPS }), /checksum of the game's index/);
  assert.equal(existsSync(path.join(folder, 'game/csgo/pak01_dir.vpk')), false);
});

test('remove() takes away what was made here and nothing else', async t => {
  const folder = await scratch(t), from = await steam(depotOf()), work = fetcher(from);
  await work.fetch({ folder, groups: GROUPS });
  await work.plan({ folder, groups: [group({ files: ['textures/other.vtex_c'] })] });
  await writeFile(path.join(folder, 'game/csgo/mine.txt'), 'the player put this here');
  await writeFile(path.join(folder, 'pieces/readme.txt'), 'this too');
  const outside = path.join(folder, '..', 'outside.txt');
  await writeFile(outside, 'not in the folder');
  const note = JSON.parse(await readFile(path.join(folder, 'steam-game.json'), 'utf8'));
  note.files.push({ name: '../outside.txt' }, { name: 'game/../../outside.txt' }, { name: 'game\\..\\..\\outside.txt' });
  await writeFile(path.join(folder, 'steam-game.json'), JSON.stringify(note));
  await work.remove({ folder });
  assert.deepEqual(await everything(folder), ['game/csgo/mine.txt', 'pieces/readme.txt']);
  assert.ok(existsSync(outside));
  // Without the note the folder is not ours: it is left alone, and nothing is put into it.
  await work.remove({ folder });
  await assert.rejects(work.fetch({ folder, groups: GROUPS }), error => error.reason === 'not-ours');
  assert.deepEqual(await everything(folder), ['game/csgo/mine.txt', 'pieces/readme.txt']);
  const other = await scratch(t);
  await work.fetch({ folder: other, groups: GROUPS });
  await work.remove({ folder: other });
  assert.equal(existsSync(other), false);
});

test('a link in the folder never leads a fetch or a clean-up to other files', async t => {
  const folder = await scratch(t), from = await steam(depotOf()), work = fetcher(from), installed = path.join(folder, '..', 'installed');
  await work.fetch({ folder, groups: GROUPS });
  // Somebody saves room: the small folder's place is taken by a link to the installed game, whose files have the same names.
  await mkdir(path.join(installed, 'maps'), { recursive: true });
  for (const name of ['pak01_dir.vpk', 'pak01_000.vpk', 'maps/de_test.vpk']) await writeFile(path.join(installed, name), 'the game of the player');
  await rm(path.join(folder, 'game', 'csgo'), { recursive: true });
  await symlink(installed, path.join(folder, 'game', 'csgo'), 'junction');
  const refused = error => error.forPlayer && error.reason === 'not-ours' && /is a link/.test(error.message);
  await assert.rejects(work.fetch({ folder, groups: [group({ prefixes: ['sounds/'] })] }), refused);
  await assert.rejects(work.remove({ folder }), refused);
  assert.deepEqual(await everything(installed), ['maps/de_test.vpk', 'pak01_000.vpk', 'pak01_dir.vpk']);
  for (const name of await everything(installed)) assert.equal(await readFile(path.join(installed, name), 'utf8'), 'the game of the player');
  await rm(path.join(folder, 'game', 'csgo'));
  await work.remove({ folder });
  assert.equal(existsSync(folder), false);
});

test('the connections of the session are closed before the first piece, and one to a broken server too', async t => {
  const from = await steam(depotOf()), closed = [];
  let agent;
  const idle = name => { agent.freeSockets[name] = [{ destroy() { closed.push(name); delete agent.freeSockets[name]; } }]; };
  const work = fetcher(from, { session: async given => { ({ agent } = given); idle('login'); return from.session; } });
  from.trouble = ({ host }) => {
    assert.ok(closed.includes('login'), 'the login would be a fifth connection');
    if (from.asked.length > 1) return null;
    idle(host);
    return Object.assign(new Error('HTTP 503'), { status: 503 });
  };
  await work.fetch({ folder: await scratch(t), groups: GROUPS });
  assert.deepEqual(closed, ['login', from.asked[0].host]);
});

/** A steam-user that answers from a table. An Error as an answer is thrown. */
function fakeUser(answers = {}) {
  const calls = [];
  const answer = (name, usual) => async (...args) => { calls.push([name, ...args]); const value = name in answers ? answers[name] : usual; if (value instanceof Error) throw value; return value; };
  class SteamUser extends (require('node:events')) {
    constructor(options) { super(); calls.push(['new', options]); }
    logOn(details) { calls.push(['logOn', details]); setTimeout(() => answers.logOn ? answers.logOn(this) : this.emit('loggedOn'), 1); }
    logOff() { calls.push(['logOff']); this.emit('error', new Error('comes after the end')); }
    getProductInfo = answer('getProductInfo', { apps: { 730: { appinfo: { depots: { 2347770: { manifests: { public: { gid: '77', size: '1234' } } }, branches: { public: { buildid: '9' } } } } } } });
    getContentServers = answer('getContentServers', { servers: [{ Host: 'plain.invalid', https_support: 'unavailable' }, { Host: 'a.invalid', vhost: 'b.invalid', https_support: 'mandatory' }] });
    getManifestRequestCode = answer('getManifestRequestCode', { requestCode: '42' });
    getDepotDecryptionKey = answer('getDepotDecryptionKey', { key: KEY });
  }
  return { calls, load: () => ({ SteamUser, parse: data => JSON.parse(data), decryptFilenames() {} }) };
}
const refusal = eresult => Object.assign(new Error(`answer ${eresult}`), { eresult });

test('the session is anonymous, saves nothing, uses https and is always closed', async () => {
  const chunk = { sha: 'AB'.repeat(20), offset: '0', cb_original: 5, cb_compressed: 9 };
  const manifest = { depot_id: 2347770, gid_manifest: '77', files: [{ filename: 'game\\csgo\\Pak01_dir.vpk', size: '5', sha_content: 'c', chunks: [chunk] }, { filename: '..\\..\\evil.exe', size: '1', sha_content: 'c', chunks: [] }] };
  const asked = [], { calls, load } = fakeUser();
  const session = await openSession({ load, receive: async url => { asked.push(url); return packings.zip(Buffer.from(JSON.stringify(manifest))); } });
  assert.deepEqual(asked, ['https://b.invalid/depot/2347770/manifest/77/5/42']);
  assert.deepEqual({ ...session, files: [...session.files] }, { buildId: '9', manifestId: '77', bytes: 1234, key: KEY, servers: ['https://b.invalid'],
    files: [['game/csgo/pak01_dir.vpk', { name: 'game/csgo/Pak01_dir.vpk', size: 5, sha: 'c', pieces: [{ sha: 'ab'.repeat(20), offset: 0, size: 5, packed: 9 }] }]] });
  assert.deepEqual(calls.find(call => call[0] === 'logOn')[1], { anonymous: true });
  assert.equal(calls[0][1].dataDirectory, null);
  assert.equal(calls.at(-1)[0], 'logOff');
  const short = fakeUser();
  assert.deepEqual(await openSession({ load: short.load, short: true }), { buildId: '9', manifestId: '77', bytes: 1234 });
  assert.equal(short.calls.some(call => call[0] === 'getDepotDecryptionKey'), false);
  await assert.rejects(openSession({ load: fakeUser().load, receive: async () => packings.zip(Buffer.from(JSON.stringify({ ...manifest, gid_manifest: '78' }))) }), error => error.reason === 'steam-down');
});

test('a no of Steam can be told from a line that is down', async () => {
  const cases = [
    [{ logOn: user => user.emit('error', refusal(5)) }, 'steam-refused'],
    [{ logOn: user => user.emit('steamGuard', null, () => assert.fail('no code is ever given')) }, 'steam-refused'],
    [{ getDepotDecryptionKey: refusal(15) }, 'steam-refused'], [{ getManifestRequestCode: refusal(15) }, 'steam-refused'], [{ getManifestRequestCode: { requestCode: '0' } }, 'steam-refused'],
    [{ getProductInfo: { apps: {} } }, 'steam-refused'],
    [{ logOn: user => user.emit('error', refusal(84)) }, 'steam-down'], [{ getContentServers: new Error('Malformed response') }, 'steam-down'], [{ getDepotDecryptionKey: new Error('Request timed out') }, 'steam-down'],
    [{ logOn() {} }, 'steam-down'],
    [{ logOn: user => user.emit('error', Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })) }, 'offline'],
  ];
  for (const [answers, reason] of cases) {
    const { calls, load } = fakeUser(answers);
    await assert.rejects(openSession({ load, patience: 60, receive: async () => assert.fail('nothing to fetch') }), error => error instanceof SetupError && error.reason === reason, `${Object.keys(answers)} ${reason}`);
    assert.equal(calls.at(-1)[0], 'logOff');
  }
  const stop = new AbortController(), { calls, load } = fakeUser({ logOn: () => stop.abort() });
  await assert.rejects(openSession({ load, signal: stop.signal }), { name: 'AbortError' });
  assert.equal(calls.at(-1)[0], 'logOff');
});

test('an answer that is cut off, silent or an error is not taken for a piece', async t => {
  const server = http.createServer((request, response) => {
    if (request.url === '/whole') response.end('whole');
    else if (request.url === '/cut') { response.writeHead(200, { 'content-length': 100 }); response.write('ten bytes.'); setTimeout(() => response.destroy(), 10); }
    else if (request.url === '/busy') { response.writeHead(429, { 'retry-after': '7' }); response.end(); }
    else if (request.url === '/away') { response.writeHead(302, { location: '/whole' }); response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const at = name => `http://127.0.0.1:${server.address().port}/${name}`;
  let bytes = 0;
  assert.equal(String(await receive(at('whole'), { onBytes: count => { bytes += count; } })), 'whole');
  assert.equal(bytes, 5);
  await assert.rejects(receive(at('cut'), {}));
  await assert.rejects(receive(at('busy'), {}), { status: 429, retryAfter: 7 });
  await assert.rejects(receive(at('away'), {}), { status: 302 });
  await assert.rejects(receive(at('silent'), { idle: 50 }), /No data arrived/);
  await assert.rejects(receive(at('silent'), { signal: AbortSignal.timeout(20) }));
});

test('LZMA data is unpacked, and a damaged one ends with an error', async () => {
  const text = Buffer.from('the same words again and the same words again, '.repeat(400));
  for (const data of [Buffer.from('a'), Buffer.alloc(5000), text, noise(20000, 'lzma'), Buffer.concat([text, noise(3000, 'x'), text])]) {
    const packed = await packLzma(data);
    assert.deepEqual(unpackLzma(packed.subarray(0, 5), packed.subarray(13), data.length), data);
    if (data.length > 1000) assert.throws(() => unpackLzma(packed.subarray(0, 5), packed.subarray(13, 13 + Math.floor((packed.length - 13) / 3)), data.length));
  }
  assert.throws(() => unpackLzma(Buffer.from([255, 0, 0, 0, 0]), Buffer.alloc(10), 5), /not LZMA/);
});

test('an index is read as it was written, and a damaged one is not read on for ever', () => {
  const row = { crc: 1, head: Buffer.from('ab'), archive: 3, start: 9, length: 7 };
  const data = writeIndex([{ ...row, folder: 'A/b', stem: 'C.d', extension: 'Vmat_c' }, { ...row, folder: ' ', stem: 'x', extension: ' ' }]);
  const entries = readIndex(data);
  assert.deepEqual([...entries.keys()], ['a/b/c.d.vmat_c', 'x']);
  assert.deepEqual({ ...entries.get('x') }, { ...row, folder: ' ', stem: 'x', extension: ' ' });
  assert.throws(() => readIndex(data.subarray(0, 30)), /cut off/);
  assert.throws(() => readIndex(noise(100, 'no index')), /not a VPK/);
  const wrong = Buffer.from(data);
  wrong.writeUInt32LE(20, 8);
  assert.throws(() => readIndex(wrong), /damaged/);
});

test('the thread gives its answers and its errors on', async t => {
  const folder = await scratch(t);
  await mkdir(path.join(folder, 'game'), { recursive: true });
  const source = createSteamSource(), work = source.fetch({ folder, groups: GROUPS });
  await assert.rejects(source.remove(folder), /being fetched already/);
  await assert.rejects(work, error => error instanceof SetupError && error.reason === 'not-ours' && error.message.includes(folder));
  await source.remove(folder);
  assert.ok(existsSync(path.join(folder, 'game')), 'it was not ours');
  await assert.rejects(source.fetch({ folder, groups: GROUPS, signal: AbortSignal.abort() }), { name: 'AbortError' });

  // A thread that reports, hears a stop, or dies.
  const start = code => () => new Worker(`const { parentPort } = require('node:worker_threads'); ${code}`, { eval: true });
  const seen = [], stop = new AbortController();
  const slow = createSteamSource({ start: start("parentPort.postMessage({ progress: { phase: 'looking', done: 1, total: 2 } }); parentPort.once('message', () => parentPort.postMessage({ error: { message: 'stopped' } }));") });
  await assert.rejects(slow.fetch({ folder, groups: GROUPS, signal: stop.signal, onProgress: now => { seen.push(now); stop.abort(); } }), { name: 'AbortError' });
  assert.deepEqual(seen, [{ phase: 'looking', done: 1, total: 2 }]);
  const planned = createSteamSource({ start: start("parentPort.postMessage({ plan: { diskBytes: 5 } }); setTimeout(() => {}, 1e6);") });
  await assert.rejects(planned.fetch({ folder, groups: GROUPS, onPlan: ({ diskBytes }) => { throw new SetupError(`no room for ${diskBytes}`); } }), /no room for 5/);
  await assert.rejects(createSteamSource({ start: start('process.exit(3);') }).version(), /code 3/);
});

test('the file for the package starts by itself, and every package in it is in the notices', async t => {
  const folder = await scratch(t), { bundle } = require('../tools/bundle-steam.cjs');
  await mkdir(path.join(folder, 'game'), { recursive: true });
  const packages = await bundle(path.join(folder, 'steam-fetch.cjs'));
  const notices = readFileSync(new URL('../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8');
  for (const { name, version } of packages) {
    const row = notices.split('\n').find(line => line.startsWith(`| [${name}](`));
    assert.ok(row?.split('|')[2].split(',').some(text => text.trim() === version.replace(/^v/, '')), `${name} ${version}`);
  }
  // As in the package: from its text, with nothing beside it.
  const text = readFileSync(path.join(folder, 'steam-fetch.cjs'), 'utf8');
  const source = createSteamSource({ start: data => new Worker(text, { eval: true, workerData: data }) });
  await assert.rejects(source.plan({ folder, groups: GROUPS }), error => error.reason === 'not-ours');
});

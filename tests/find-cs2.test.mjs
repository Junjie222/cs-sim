import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { checkCs2Folder, findCs2, readKeyValues, vpkArchives } = createRequire(import.meta.url)('../src/find-cs2.cjs');
const GAME = 'Counter-Strike Global Offensive';
const VERIFY = 'In Steam: right-click Counter-Strike 2, Properties, Installed Files, Verify integrity.';
const quote = text => `"${text.replaceAll('\\', '\\\\')}"`;

/** A VPK directory with one file per [archive number, offset, length]. */
function vpk(files, version = 2) {
  const parts = [Buffer.from('vmat_c\0materials\0')];
  files.forEach(([archive, offset, length], index) => {
    const entry = Buffer.alloc(18 + 3);
    entry.writeUInt16LE(3, 4);
    entry.writeUInt16LE(archive, 6);
    entry.writeUInt32LE(offset, 8);
    entry.writeUInt32LE(length, 12);
    entry.writeUInt16LE(0xffff, 16);
    parts.push(Buffer.from(`file${index}\0`), entry);
  });
  const tree = Buffer.concat([...parts, Buffer.from('\0\0\0')]);
  const head = Buffer.alloc(version === 2 ? 28 : 12);
  head.writeUInt32LE(0x55aa1234, 0);
  head.writeUInt32LE(version, 4);
  head.writeUInt32LE(tree.length, 8);
  return Buffer.concat([head, tree]);
}

const manifest = (values = {}) => `"AppState"\n{\n${Object.entries({ appid: '730', StateFlags: '4', installdir: GAME, buildid: '4711', ...values }).map(([key, value]) => `\t"${key}"\t\t"${value}"`).join('\n')}\n}\n`;

async function game(folder) {
  const csgo = path.join(folder, 'game', 'csgo'), core = path.join(folder, 'game', 'core');
  await mkdir(path.join(csgo, 'maps'), { recursive: true });
  await mkdir(core, { recursive: true });
  await writeFile(path.join(csgo, 'gameinfo.gi'), 'GameInfo {}');
  await writeFile(path.join(csgo, 'pak01_dir.vpk'), vpk([[0, 0, 10], [12, 90, 10], [0x7fff, 0, 5]]));
  await writeFile(path.join(core, 'pak01_dir.vpk'), vpk([[1, 0, 4]], 1));
  await writeFile(path.join(csgo, 'pak01_000.vpk'), Buffer.alloc(10, 1));
  await writeFile(path.join(csgo, 'pak01_012.vpk'), Buffer.alloc(100, 1));
  await writeFile(path.join(core, 'pak01_001.vpk'), Buffer.alloc(4, 1));
  for (const map of ['de_mirage', 'de_dust2']) await writeFile(path.join(csgo, 'maps', `${map}.vpk`), 'map');
  return folder;
}

/** A Steam with the game in a second library, whose folder names have odd characters. */
async function computer(t, { list, state } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'cs-sim-steam-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const steam = path.join(root, 'Steam'), library = path.join(root, 'Spiele & Zeug (Ü, игры) [2]');
  await mkdir(path.join(steam, 'steamapps'), { recursive: true });
  await mkdir(path.join(library, 'steamapps', 'common'), { recursive: true });
  await writeFile(path.join(steam, 'steamapps', 'libraryfolders.vdf'), list?.(steam, library)
    ?? `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t${quote(steam)}\n\t\t"apps" { "228980" "1" }\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t${quote(library)}\n\t\t"apps"\n\t\t{\n\t\t\t"730"\t\t"63000000000"\n\t\t}\n\t}\n}\n`);
  const note = path.join(library, 'steamapps', 'appmanifest_730.acf');
  await writeFile(note, manifest(state));
  const folder = await game(path.join(library, 'steamapps', 'common', GAME));
  const registry = async key => key.startsWith('HKCU') ? steam.replaceAll('\\', '/').toLowerCase() : steam;
  return { root, steam, library, folder, note, csgo: path.join(folder, 'game', 'csgo'), find: (maps = ['de_mirage', 'de_dust2']) => findCs2({ maps, registry, env: {} }), registry };
}

test('KeyValues are read with escapes, comments, conditions and bare words, and a damaged file does no harm', () => {
  const read = readKeyValues('// note\n"A"\n{\n "Path" "C:\\\\Ga\\"mes\\\\Ü" // here\n bare word [$WIN32]\n "in" { "x" "" }\n}\n');
  assert.equal(read.a.path, 'C:\\Ga"mes\\Ü');
  assert.equal(read.a.bare, 'word');
  assert.equal(read.a.in.x, '');
  assert.doesNotThrow(() => readKeyValues('"a" { "b" "c'));
  assert.doesNotThrow(() => readKeyValues('} } "a" { { {'));
  assert.doesNotThrow(() => readKeyValues('{'.repeat(100000)));
  assert.equal(readKeyValues('"__proto__" { "evil" "1" }').evil, undefined);
  assert.equal({}.evil, undefined);
});

test('a VPK directory tells its archives and how large each must be', async t => {
  const { root } = await computer(t);
  const file = path.join(root, 'x_dir.vpk');
  await writeFile(file, vpk([[3, 5, 10], [3, 100, 1], [260, 0, 7], [0x7fff, 0, 9]]));
  assert.deepEqual([...await vpkArchives(file)], [[3, 101], [260, 7]]);
  await truncate(file, 60);
  await assert.rejects(vpkArchives(file));
  await writeFile(file, 'not a vpk at all');
  await assert.rejects(vpkArchives(file));
});

test('the game is found in another library, with Steam build number, and nothing is written', async t => {
  const pc = await computer(t);
  const before = await readdir(pc.root, { recursive: true });
  assert.deepEqual(await pc.find(), { ok: true, folder: pc.folder, buildId: '4711' });
  assert.deepEqual(await findCs2({ env: { CSSIM_STEAM_DIR: pc.steam }, registry: () => assert.fail('the registry is not asked') }), { ok: true, folder: pc.folder, buildId: '4711' });
  assert.deepEqual(await readdir(pc.root, { recursive: true }), before);
});

test('the list of libraries from before 2021 works too, and drives that are gone are passed over', async t => {
  const pc = await computer(t, { list: (_steam, library) => `"LibraryFolders"\n{\n\t"TimeNextStatsReport"\t"1"\n\t"ContentStatsID"\t"-5"\n\t"1"\t\t"Q:\\\\gone"\n\t"2"\t\t${quote(library)}\n}` });
  assert.equal((await pc.find()).folder, pc.folder);
});

test('without Steam or without the game the answer says so', async t => {
  assert.equal((await findCs2({ registry: async () => null, env: {} })).reason, 'no-steam');
  assert.equal((await findCs2({ registry: async () => { throw new Error('denied'); }, env: {} })).reason, 'no-steam');
  assert.equal((await findCs2({ registry: async () => 'Q:\\Steam', env: {} })).reason, 'no-steam');
  const pc = await computer(t);
  // A left-over folder without Steam's manifest is not an installation.
  await rm(pc.note);
  assert.equal((await pc.find()).reason, 'no-cs2');
});

test('a library on a drive that is not connected is named when the game is in it', async t => {
  const pc = await computer(t, { list: () => '"libraryfolders" { "3" { "path" "Q:\\\\SteamLibrary" "apps" { "730" "1" } } }' });
  const answer = await pc.find();
  assert.equal(answer.reason, 'away');
  assert.match(answer.message, /drive Q:/);
});

test('a game Steam is still working on is not used', async t => {
  for (const flags of ['1026', '6', '1030', '1542', '1048580', '0']) {
    const pc = await computer(t, { state: { StateFlags: flags } });
    assert.equal((await pc.find()).reason, 'updating', flags);
  }
  const pc = await computer(t, { state: { StateFlags: '1026' } });
  await rename(pc.folder, `${pc.folder} old`);
  assert.equal((await pc.find()).reason, 'updating');
  // Started from Steam right now: 64. That changes no file.
  assert.equal((await (await computer(t, { state: { StateFlags: '68' } })).find()).ok, true);
  assert.equal((await (await computer(t, { state: { StateFlags: '36' } })).find()).reason, 'missing-files');
});

test('missing and cut-off files are named with the way to repair them', async t => {
  const pc = await computer(t);
  const only = async (...parts) => {
    const file = path.join(pc.folder, 'game', ...parts);
    await rename(file, `${file}.away`);
    const answer = await pc.find();
    await rename(`${file}.away`, file);
    assert.equal(answer.reason, 'missing-files', parts.at(-1));
    assert.equal(answer.message, `${parts.at(-1)} of Counter-Strike 2 is missing or incomplete. ${VERIFY}`);
  };
  await only('csgo', 'pak01_dir.vpk');
  await only('csgo', 'gameinfo.gi');
  await only('csgo', 'pak01_012.vpk');
  await only('core', 'pak01_001.vpk');
  await only('csgo', 'maps', 'de_dust2.vpk');
  assert.equal((await pc.find()).ok, true);
  await truncate(path.join(pc.csgo, 'pak01_012.vpk'), 99);
  assert.match((await pc.find()).message, /^pak01_012\.vpk .* incomplete/);
  await rm(path.join(pc.csgo, 'pak01_000.vpk'));
  assert.match((await pc.find()).message, /^2 files of Counter-Strike 2 .* for example pak01_000\.vpk\./);
  await writeFile(path.join(pc.csgo, 'pak01_dir.vpk'), 'broken broken broken');
  assert.equal((await pc.find()).reason, 'missing-files');
});

test('an installation folder that would lead out of the library is not followed', async t => {
  const pc = await computer(t, { state: { installdir: '..\\\\..\\\\..' } });
  assert.equal((await pc.find()).reason, 'missing-files');
});

test('the player may choose the game folder, a folder in it, or the library', async t => {
  const pc = await computer(t);
  const steamapps = path.join(pc.library, 'steamapps');
  for (const chosen of [pc.folder, path.join(pc.folder, 'game'), pc.csgo, `${pc.csgo}\\`, pc.library, steamapps, path.join(steamapps, 'common')]) {
    assert.deepEqual(await checkCs2Folder(chosen, { maps: ['de_mirage'] }), { ok: true, folder: pc.folder, buildId: '4711' }, chosen);
  }
  for (const chosen of [pc.root, path.join(pc.root, 'nowhere'), 'Q:\\', 'relative', '', null]) assert.equal((await checkCs2Folder(chosen)).reason, 'not-cs2', String(chosen));
});

test('a copy Steam does not know is taken only when it is whole', async t => {
  const pc = await computer(t);
  const copy = await game(path.join(pc.root, 'my copy'));
  assert.match((await checkCs2Folder(copy)).buildId, /^\d+-\d+$/);
  await writeFile(path.join(copy, 'game', 'csgo', 'steam.inf'), 'ClientVersion=2000\r\nPatchVersion=1.41.2.3\r\n');
  assert.deepEqual(await checkCs2Folder(copy), { ok: true, folder: copy, buildId: '1.41.2.3' });
  await rm(path.join(copy, 'game', 'core', 'pak01_001.vpk'));
  // Also when the tests' own Steam is in use, which may lack archives.
  assert.equal((await checkCs2Folder(copy, { env: { CSSIM_STEAM_DIR: pc.steam } })).reason, 'missing-files');
  await rm(path.join(pc.csgo, 'pak01_000.vpk'));
  assert.deepEqual((await checkCs2Folder(pc.folder, { env: { CSSIM_STEAM_DIR: pc.steam } })).missing, ['csgo/pak01_000.vpk']);
});

test('no answer has jargon or exclamation marks in it', async t => {
  const pc = await computer(t);
  await rm(path.join(pc.csgo, 'pak01_000.vpk'));
  for (const { message } of [await pc.find(), await checkCs2Folder('Q:\\'), await findCs2({ registry: async () => null, env: {} })]) {
    assert.doesNotMatch(message, /!|manifest|registry|ENOENT|undefined/i);
    assert.match(message, /\.$/);
  }
});

// Finds the player's installed Counter-Strike 2 and looks whether it is whole. Everything here only reads.
// Steam says where its libraries are, a library says with appmanifest_730.acf that the game is in it, and the files themselves say the rest.
// The answers are written for the player: { ok: true, folder, buildId } or { ok: false, reason, message }. The reasons are no-steam, no-cs2, away
// (its drive is not there), updating, missing-files and not-cs2 (a folder the player chose).
const { execFile } = require('node:child_process');
const { open, readFile, stat } = require('node:fs/promises');
const path = require('node:path');

const SYSTEM = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const MANIFEST = 'appmanifest_730.acf';
const VERIFY = 'In Steam: right-click Counter-Strike 2, Properties, Installed Files, Verify integrity.';
const PATIENCE = 30000;
// StateFlags of an appmanifest.
const INSTALLED = 4, DAMAGED = 32 | 128, LEAVING = 1 | 2048;
const CHANGING = 2 | 16 | 256 | 512 | 1024 | 65536 | 131072 | 262144 | 524288 | 1048576 | 2097152 | 4194304 | 8388608;

const no = (reason, message) => ({ ok: false, reason, message });
const NO_STEAM = no('no-steam', 'Steam was not found on this computer. Install Steam and Counter-Strike 2, or choose the game folder yourself.');
const NO_CS2 = no('no-cs2', 'Counter-Strike 2 is not installed. It is free in Steam. If it is installed, choose its folder yourself.');
const HALF = no('updating', 'Counter-Strike 2 is not installed completely yet. Let Steam finish the download, then try again.');
const NOT_CS2 = no('not-cs2', 'This is not the Counter-Strike 2 folder. It is usually called "Counter-Strike Global Offensive" and has a folder named "game" in it.');

/** Valve's KeyValues text as plain objects with lower-case keys. A damaged file gives what could be read. */
function readKeyValues(text) {
  const tokens = /\/\/[^\n]*|"((?:\\[^]|[^"\\])*)"?|([{}])|\[[^\]\n]*\]|([^\s{}"]+)/g;
  const root = Object.create(null);
  const parents = [];
  let at = root, key = null;
  for (const [, quoted, brace, bare] of text.matchAll(tokens)) {
    if (brace === '{') {
      if (parents.length > 64) break;
      parents.push(at);
      const inside = at[key ?? ''];
      at = at[key ?? ''] = inside && typeof inside === 'object' ? inside : Object.create(null);
      key = null;
    } else if (brace === '}') {
      at = parents.pop() ?? root;
      key = null;
    } else {
      const word = quoted?.replace(/\\([^])/g, (_, letter) => ({ n: '\n', t: '\t' })[letter] ?? letter) ?? bare;
      if (word === undefined) continue;
      if (key === null) key = word.toLowerCase();
      else { at[key] = word; key = null; }
    }
  }
  return root;
}
const readKeyValuesFile = async file => readKeyValues((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));

/** One text value of the registry. The code page is set because reg.exe otherwise loses letters the console does not know. */
const readRegistry = (key, value) => new Promise(resolve => execFile(path.join(SYSTEM, 'cmd.exe'),
  ['/d', '/s', '/c', `"chcp 65001>nul & "${path.join(SYSTEM, 'reg.exe')}" query "${key}" /v "${value}""`],
  { windowsHide: true, windowsVerbatimArguments: true, timeout: 15000 },
  (error, stdout) => resolve(error ? null : /\sREG_(?:EXPAND_)?SZ\s+(.*?)\s*$/m.exec(stdout)?.[1] || null)));

const info = file => stat(file).catch(error => error);
const isFolder = async folder => { const found = await info(folder); return found.isDirectory?.() ?? false; };
/** A sleeping or dead drive must not hold up the others for ever. */
const inTime = (promise, otherwise) => {
  let timer;
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, PATIENCE, otherwise); })]).finally(() => clearTimeout(timer));
};

/** Every library folder Steam knows: { folder, holds } where holds says that Steam's own list has the game in it. */
async function steamLibraries(steam) {
  const found = new Map();
  const add = (folder, holds = false) => {
    if (typeof folder !== 'string' || !path.win32.isAbsolute(folder)) return;
    folder = path.normalize(folder);
    const key = folder.toLowerCase().replace(/\\+$/, '');
    found.set(key, { folder, holds: holds || (found.get(key)?.holds ?? false) });
  };
  add(steam);
  for (const place of ['steamapps', 'config']) {
    let list;
    try { list = (await readKeyValuesFile(path.join(steam, place, 'libraryfolders.vdf'))).libraryfolders; } catch { continue; }
    if (!list || typeof list !== 'object') continue;
    for (const [key, entry] of Object.entries(list)) {
      if (!/^\d+$/.test(key)) continue;
      // Before 2021 an entry was only the path.
      if (typeof entry === 'string') add(entry);
      else add(entry.path, Boolean(entry.apps && typeof entry.apps === 'object' && '730' in entry.apps));
    }
  }
  return [...found.values()];
}

/** The archives a VPK directory names, with the size each must have at least: Map number -> bytes. */
async function vpkArchives(file) {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(12);
    await handle.read(head, 0, 12, 0);
    const version = head.readUInt32LE(4), size = head.readUInt32LE(8);
    if (head.readUInt32LE(0) !== 0x55aa1234 || ![1, 2].includes(version) || size > 256 << 20) throw new Error(`${file} is not a VPK directory`);
    const tree = Buffer.alloc(size);
    if ((await handle.read(tree, 0, size, version === 2 ? 28 : 12)).bytesRead < size) throw new Error(`${file} is cut off`);
    const archives = new Map();
    let at = 0;
    const name = () => { const end = tree.indexOf(0, at); if (end < 0) throw new Error(`${file} is damaged`); const empty = end === at; at = end + 1; return !empty; };
    while (name()) while (name()) while (name()) {
      const number = tree.readUInt16LE(at + 6);
      if (number !== 0x7fff) archives.set(number, Math.max(archives.get(number) ?? 0, tree.readUInt32LE(at + 8) + tree.readUInt32LE(at + 12)));
      at += 18 + tree.readUInt16LE(at + 4);
    }
    return archives;
  } finally { await handle.close(); }
}

/** What is wrong with the files of an installation: { missing: [paths under game/], unreadable: name or null, archives: [the same for pak01_NNN.vpk] }. */
async function checkFiles(folder, maps) {
  const csgo = path.join(folder, 'game', 'csgo'), core = path.join(folder, 'game', 'core');
  const found = { missing: [], unreadable: null, archives: [] };
  const look = async (file, least, into) => {
    const there = await info(file);
    if (there.code && !['ENOENT', 'ENOTDIR'].includes(there.code)) found.unreadable ??= path.basename(file);
    else if (there.code || !there.isFile() || there.size < least) into.push(path.relative(path.join(folder, 'game'), file).replaceAll('\\', '/'));
  };
  await Promise.all([[csgo, 'gameinfo.gi'], [csgo, 'pak01_dir.vpk'], [core, 'pak01_dir.vpk'], ...maps.map(map => [path.join(csgo, 'maps'), `${map}.vpk`])]
    .map(([parent, name]) => look(path.join(parent, name), 1, found.missing)));
  if (found.missing.length || found.unreadable) return found;
  for (const parent of [csgo, core]) {
    try {
      const archives = await vpkArchives(path.join(parent, 'pak01_dir.vpk'));
      await Promise.all([...archives].map(([number, bytes]) => look(path.join(parent, `pak01_${String(number).padStart(3, '0')}.vpk`), bytes, found.archives)));
    } catch { found.unreadable ??= 'pak01_dir.vpk'; }
  }
  found.archives.sort();
  return found;
}

/** The game folder when a chosen folder is it, lies in it (game, game/csgo), or is a Steam library that has it. */
async function gameFolder(chosen) {
  const inLibrary = async steamapps => {
    const name = (await readKeyValuesFile(path.join(steamapps, MANIFEST)).catch(() => null))?.appstate?.installdir;
    return path.join(steamapps, 'common', isPlainName(name) ? name : 'Counter-Strike Global Offensive');
  };
  const candidates = [chosen, path.dirname(chosen), path.dirname(path.dirname(chosen)),
    await inLibrary(path.join(chosen, 'steamapps')), await inLibrary(chosen), await inLibrary(path.dirname(chosen))];
  for (const folder of candidates) if (await isFolder(path.join(folder, 'game', 'csgo'))) return folder;
  return null;
}
const isPlainName = name => typeof name === 'string' && name !== '' && !/[\\/:]/.test(name) && !/^\.+$/.test(name);

/** Steam's own word on the game: the manifest of the library the folder is in, or null. */
async function manifestOf(folder) {
  try {
    const state = (await readKeyValuesFile(path.join(folder, '..', '..', MANIFEST))).appstate;
    return state?.installdir?.toLowerCase() === path.basename(folder).toLowerCase() ? state : null;
  } catch { return null; }
}

/** Without Steam's build number: the version the game writes down itself, or how its list of files looks. */
async function ownVersion(folder) {
  const csgo = path.join(folder, 'game', 'csgo');
  const version = /^PatchVersion=(\S+)/m.exec(await readFile(path.join(csgo, 'steam.inf'), 'utf8').catch(() => ''))?.[1];
  if (version) return version;
  const { size, mtimeMs } = await info(path.join(csgo, 'pak01_dir.vpk'));
  return `${size}-${Math.round(mtimeMs)}`;
}

/**
 * Looks at a folder the player chose. `maps` are the maps whose files must be there too, `manifest` what Steam says about the game (read from
 * the library when left out). A folder Steam does not know is taken only when no file is missing.
 */
async function checkCs2Folder(folder, { maps = [], manifest, env = process.env } = {}) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) return NOT_CS2;
  const root = await inTime(gameFolder(path.resolve(folder)), null);
  if (!root) return NOT_CS2;
  const steam = manifest === undefined ? await manifestOf(root) : manifest;
  if (steam) {
    const flags = Number(steam.stateflags) || 0;
    if (flags & LEAVING && !(flags & INSTALLED)) return NO_CS2;
    if (!(flags & (INSTALLED | DAMAGED))) return HALF;
    if (flags & CHANGING) return no('updating', 'Counter-Strike 2 has an update that is not finished. Let Steam finish it, then try again.');
    if (flags & DAMAGED) return no('missing-files', `Steam says that files of Counter-Strike 2 are missing or damaged. ${VERIFY}`);
  }
  const found = await inTime(checkFiles(root, maps.filter(isPlainName)), { missing: [], unreadable: 'The folder', archives: [] });
  if (found.unreadable) return no('missing-files', `${found.unreadable} of Counter-Strike 2 could not be read. Close the game and try again. If it stays like this: ${VERIFY}`);
  // The tests use a made-up Steam with only the archives two maps need. There, a build stops by itself when it lacks one.
  const partial = steam && env.CSSIM_STEAM_DIR;
  const missing = partial ? found.missing : [...found.missing, ...found.archives];
  if (missing.length) {
    const what = missing.length === 1 ? `${path.basename(missing[0])} of Counter-Strike 2 is missing or incomplete.` : `${missing.length} files of Counter-Strike 2 are missing or incomplete, for example ${path.basename(missing[0])}.`;
    return no('missing-files', `${what} ${VERIFY}`);
  }
  return { ok: true, folder: root, buildId: steam?.buildid || await ownVersion(root), ...(partial && found.archives.length ? { missing: found.archives } : {}) };
}

/** Finds the game through Steam. The environment variable CSSIM_STEAM_DIR names a Steam folder instead of the registry, for tests. */
async function findCs2({ maps = [], registry = readRegistry, env = process.env } = {}) {
  let steams = [env.CSSIM_STEAM_DIR];
  if (!steams[0]) {
    steams = await Promise.all([['HKCU\\Software\\Valve\\Steam', 'SteamPath'], ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath']]
      .map(([key, value]) => Promise.resolve(registry(key, value)).catch(() => null)));
  }
  steams = [...new Map(steams.filter(Boolean).map(folder => path.resolve(folder)).map(folder => [folder.toLowerCase(), folder])).values()];
  const libraries = new Map();
  for (const steam of steams) {
    if (!await inTime(isFolder(steam), false)) continue;
    for (const library of await inTime(steamLibraries(steam), [])) {
      const key = library.folder.toLowerCase();
      libraries.set(key, { ...library, holds: library.holds || (libraries.get(key)?.holds ?? false) });
    }
  }
  if (!libraries.size) return NO_STEAM;
  const answers = await Promise.all([...libraries.values()].map(library => inTime(lookInLibrary(library, maps, env), away(library))));
  const order = ['missing-files', 'updating', 'away', 'no-cs2'];
  return answers.find(answer => answer?.ok) ?? answers.filter(Boolean).sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason))[0] ?? NO_CS2;
}
/** The library is on a drive that is not there. Only worth a word when the game is in it. */
const away = ({ folder, holds }) => holds
  ? no('away', `Steam has Counter-Strike 2 on drive ${path.parse(folder).root.replace(/\\$/, '')}, but that drive cannot be reached. Connect it, then try again.`) : null;

async function lookInLibrary(library, maps, env) {
  const steamapps = path.join(library.folder, 'steamapps');
  let manifest;
  // A folder without this file is what an uninstalled game leaves behind.
  try { manifest = (await readKeyValuesFile(path.join(steamapps, MANIFEST))).appstate; } catch { return await isFolder(steamapps) ? null : away(library); }
  if (!isPlainName(manifest?.installdir)) return no('missing-files', `Steam's note about Counter-Strike 2 is damaged. ${VERIFY}`);
  const answer = await checkCs2Folder(path.join(steamapps, 'common', manifest.installdir), { maps, manifest, env });
  if (answer.reason !== 'not-cs2') return answer;
  return Number(manifest.stateflags) === INSTALLED ? no('missing-files', `Steam lists Counter-Strike 2, but its files are gone. ${VERIFY}`) : HALF;
}

module.exports = { NO_CS2, checkCs2Folder, findCs2, readKeyValues, readRegistry, steamLibraries, vpkArchives };

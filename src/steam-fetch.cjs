// The work behind steam-source.cjs, which runs this file in a thread of its own: the session with Steam, what has to be fetched, and the small game
// folder. Only public things are asked for, in an anonymous session: there is no Steam name and no password anywhere in here.
//
// Steam keeps a file as pieces of at most 1 MB, named by their SHA-1. Its list of all files (the manifest) says which pieces make up which file.
// pak01_dir.vpk says where in the big archives a game file lies, and so which pieces are needed. Those are kept in <folder>/pieces until the small
// game folder is whole: a start after a stop, a crash or an update of the game takes what is there and gets only the rest.
const { createDecipheriv, createHash } = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { readFileSync } = require('node:fs');
const { lstat, mkdir, open, readFile, readdir, rename, rm, rmdir, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const tls = require('node:tls');
const { promisify } = require('node:util');
const { parentPort, workerData } = require('node:worker_threads');
const zlib = require('node:zlib');
const { unpackLzma } = require('./lzma.cjs');
const { further, needsReader } = require('./setup-needs.cjs');
const { SetupError, diskFull } = require('./setup-tools.cjs');
const { EMBEDDED, indexSize, lower, readIndex, writeIndex } = require('./small-vpk.cjs');

const APP = 730, DEPOT = 2347770;
const CONNECTIONS = 4, TRIES = 6;
// An archive of the game itself is no longer than this.
const ARCHIVE_BYTES = 200 << 20;
const ZEROS = Buffer.alloc(1 << 20);
// Where a name is looked for, in this order. In the small folder the shaders lie in pak01 too: Source 2 Viewer finds them there.
const ROOTS = ['game/csgo/pak01', 'game/csgo/shaders_vulkan', 'game/core/pak01', 'game/core/shaders_vulkan'];
/** What readers of the game folder look for beside the archives. */
const LOOSE = ['game/csgo/gameinfo.gi', 'game/csgo/steam.inf', 'game/core/gameinfo.gi'];
const NOTE = 'steam-game.json';
const PIECE = /^[0-9a-f]{40}(\.\d+\.part)?$/;

/** An error for the player with a `reason` the panel can go by: offline, steam-down, steam-refused, game-changed, not-ours, no-access, disk-full. */
const trouble = (reason, message, cause) => Object.assign(new SetupError(message, cause), { reason });
const refused = cause => trouble('steam-refused', 'Steam does not hand out the files of Counter-Strike 2 without an account at the moment. Install Counter-Strike 2 in Steam, it is free, and use that instead.', cause);
const down = cause => trouble('steam-down', 'Steam cannot be reached right now. Check the internet connection, or try again later. What is already there is kept.', cause);
const changed = cause => trouble('game-changed', 'Counter-Strike 2 was updated while its files were being fetched. Start again. What did not change is kept.', cause);

/** What went wrong on the way to Steam, for the player. `eresult` is Steam's own error number. */
function netTrouble(error) {
  if (error.forPlayer) return error;
  const told = `${error.code} ${error.cause?.code} ${error.message}`;
  if (error.status === 401 || error.status === 403) return refused(error);
  // Fail, NoConnection, Busy, Timeout, ServiceUnavailable, TryAnotherCM, RateLimitExceeded: this passes. Any other answer is a no.
  if (error.eresult && ![2, 3, 10, 16, 20, 48, 84].includes(error.eresult)) return refused(error);
  if (/CERT_|CERTIFICATE|SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)/.test(told))
    return trouble('steam-down', 'A secure connection to Steam could not be made. Check the date and time of Windows, and whether a virus scanner or a network filter looks into secure connections.', error);
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EADDRNOTAVAIL/.test(told)) return trouble('offline', 'There is no internet connection. Connect to the internet, then start again. What is already there is kept.', error);
  return down(error);
}

/** What went wrong with the disk, for the player. Anything else is given back as it is. */
function diskTrouble(error, folder) {
  if (error?.code === 'ENOSPC') return Object.assign(diskFull(folder, error), { reason: 'disk-full' });
  if (['EPERM', 'EACCES', 'EROFS', 'EBUSY'].includes(error?.code)) return trouble('no-access', `This folder cannot be written to: ${folder}`, error);
  return error;
}

/** The connections to Steam. A certificate counts when Node or Windows trusts it, because some virus scanners put in their own. */
function connections() {
  let ca;
  try { ca = [...tls.getCACertificates('default'), ...tls.getCACertificates('system')]; } catch { /* an older Node goes by its own list */ }
  return new https.Agent({ keepAlive: true, maxSockets: CONNECTIONS, maxFreeSockets: 1, ca });
}

/** Closes connections that wait for more to do, so that they do not come on top of the four. */
const closeIdle = agent => { for (const socket of Object.values(agent.freeSockets).flat()) socket.destroy(); };

/** Gets one address whole. onBytes gets the length of what came in. No redirect is followed. */
const receive = (url, { agent, signal, idle = 30000, onBytes = () => {} }) => new Promise((resolve, reject) => {
  const { host, protocol } = new URL(url);
  const request = (protocol === 'https:' ? https : http).get(url, { agent, signal, headers: { 'User-Agent': 'cs-sim' } }, response => {
    if (response.statusCode !== 200) {
      response.resume();
      return reject(Object.assign(new Error(`HTTP ${response.statusCode} from ${host}`), { status: response.statusCode, retryAfter: Number(response.headers['retry-after']) || 0 }));
    }
    const parts = [];
    response.on('data', part => { parts.push(part); onBytes(part.length); });
    response.on('error', reject);
    response.on('end', () => response.complete ? resolve(Buffer.concat(parts)) : reject(new Error(`The answer of ${host} was cut off.`)));
  });
  request.setTimeout(idle, () => request.destroy(new Error(`No data arrived from ${host}.`)));
  request.on('error', reject);
});

const unzstd = promisify(zlib.zstdDecompress);
/** What Steam sends is packed in one of three ways, told by the first letters. `size` is the most it may become. */
async function unpack(data, size) {
  const kind = data.toString('latin1', 0, 3);
  // Zstandard behind a head of 8 and before a foot of 15 bytes.
  if (kind === 'VSZ') return unzstd(data.subarray(8, -15), { maxOutputLength: size });
  // LZMA, still about half of the game: head of 7, settings of 5, foot of 10 bytes with the length in it.
  if (kind === 'VZa') return unpackLzma(data.subarray(7, 12), data.subarray(12, -10), Math.min(size, data.readUInt32LE(data.length - 6)));
  // A zip with one file, as the manifest comes.
  if (kind === 'PK\x03') {
    const body = data.subarray(30 + data.readUInt16LE(26) + data.readUInt16LE(28));
    return data.readUInt16LE(8) === 8 ? zlib.inflateRawSync(body, { maxOutputLength: size }) : body.subarray(0, data.readUInt32LE(18));
  }
  throw new Error(`Steam packed something in an unknown way: ${data.toString('hex', 0, 4)}.`);
}
/** A piece as Steam sends it: encrypted with the key of the depot (AES-256, the first block holds the start value), then packed. */
async function unpackPiece(data, key, { sha, size }) {
  const first = createDecipheriv('aes-256-ecb', key, null).setAutoPadding(false);
  const start = Buffer.concat([first.update(data.subarray(0, 16)), first.final()]);
  const rest = createDecipheriv('aes-256-cbc', key, start);
  const plain = await unpack(Buffer.concat([rest.update(data.subarray(16)), rest.final()]), size);
  if (plain.length !== size || sha1(plain) !== sha) throw new Error(`Piece ${sha} arrived damaged.`);
  return plain;
}
const sha1 = data => createHash('sha1').update(data).digest('hex');

/** steam-user, and two functions of it that are not in its documentation. That is why package.json pins its version. */
function loadSteamUser() {
  const { decryptFilenames, parse } = require('steam-user/components/content_manifest.js');
  return { SteamUser: require('steam-user'), decryptFilenames, parse };
}

/**
 * Asks Steam for its present list of the game's files: { buildId, manifestId, bytes, files, key, servers }. `files` maps the name in lower-case
 * letters to { name, size, sha, pieces: [{ sha, offset, size, packed }] }. With `short` it is only the first three. The session is closed when this
 * returns; the pieces come over plain https.
 */
async function openSession({ signal = new AbortController().signal, load = loadSteamUser, patience = 60000, agent, short = false, receive: get = receive }) {
  signal.throwIfAborted();
  const { SteamUser, decryptFilenames, parse } = load();
  // Nothing is saved on the disk, and the session goes over port 443, which every network lets through.
  const user = new SteamUser({ dataDirectory: null, autoRelogin: false, enablePicsCache: false, saveAppTickets: false, webCompatibilityMode: true });
  user._getProxyAgent = () => agent;
  let fail;
  const broken = new Promise((_, reject) => { fail = reject; });
  broken.catch(() => {});
  user.on('error', fail);
  // Without a listener steam-user would ask for a code on the command line.
  user.on('steamGuard', () => fail(refused()));
  const stop = () => fail(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => fail(down(new Error(`no answer within ${patience / 1000} s`))), patience);
  const step = work => Promise.race([work, broken]);
  try {
    const ready = new Promise(resolve => { user.once('loggedOn', resolve); });
    user.logOn({ anonymous: true });
    await step(ready);
    const depots = (await step(user.getProductInfo([APP], [], true))).apps[APP]?.appinfo?.depots;
    const now = depots?.[DEPOT]?.manifests?.public, manifestId = now?.gid;
    if (!manifestId) throw refused(new Error('Steam names no public manifest of the depot'));
    const game = { buildId: String(depots.branches?.public?.buildid ?? manifestId), manifestId, bytes: Number(now.size) || 0 };
    if (short) return game;
    const { servers: all } = await step(user.getContentServers(APP));
    const servers = all.filter(server => server.https_support === 'mandatory' || server.https_support === 'optional');
    if (!servers.length) throw down(new Error('no content server with https'));
    const [{ requestCode }, { key }] = [await step(user.getManifestRequestCode(APP, DEPOT, manifestId, 'public')), await step(user.getDepotDecryptionKey(APP, DEPOT))];
    if (!key?.length || !requestCode || String(requestCode) === '0') throw refused(new Error('Steam gives no key or no code for the manifest'));
    const hosts = servers.map(server => `https://${server.vhost || server.Host}`);
    let packed;
    // A slow line may take longer for the list. It ends by itself when nothing arrives.
    clearTimeout(timer);
    for (let turn = 0; ; turn++) {
      try { packed = await get(`${hosts[turn]}/depot/${DEPOT}/manifest/${manifestId}/5/${requestCode}`, { agent, signal }); break; } catch (error) {
        signal.throwIfAborted();
        if (turn === Math.min(3, hosts.length) - 1) throw error;
      }
      await pause(1000 * (turn + 1), null, { signal });
    }
    const manifest = parse(await unpack(packed, 256 << 20));
    decryptFilenames(manifest, key);
    if (manifest.gid_manifest !== undefined && String(manifest.gid_manifest) !== manifestId || manifest.depot_id !== undefined && manifest.depot_id !== DEPOT)
      throw down(new Error(`the answer is manifest ${manifest.gid_manifest} of depot ${manifest.depot_id}`));
    return { ...game, files: fileList(manifest.files), key, servers: hosts };
  } catch (error) {
    signal.throwIfAborted();
    throw netTrouble(error);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    // logOn begins one tick later, and what it began must be over. Errors that come after this are nobody's business any more.
    await new Promise(setImmediate);
    user.removeAllListeners('error');
    user.on('error', () => {});
    user.logOff();
  }
}

function fileList(files) {
  const found = new Map();
  for (const file of files) {
    const name = file.filename.replaceAll('\\', '/');
    // Names become paths, so one that leads out of the folder is left out.
    if (/[:\0]/.test(name) || name.split('/').some(part => part === '' || part === '.' || part === '..')) continue;
    found.set(lower(name), { name, size: Number(file.size), sha: file.sha_content, pieces: file.chunks.map(chunk => ({ sha: chunk.sha.toLowerCase(), offset: Number(chunk.offset), size: chunk.cb_original, packed: chunk.cb_compressed }))
      .sort((a, b) => a.offset - b.offset) });
  }
  return found;
}

/** The pieces that hold these bytes of a file. */
function covering({ name, size, pieces }, start, length) {
  if (start + length > size) throw new Error(`${name} is shorter than its index says.`);
  let low = 0, high = pieces.length;
  while (low < high) { const middle = (low + high) >> 1; if (pieces[middle].offset + pieces[middle].size <= start) low = middle + 1; else high = middle; }
  const found = [];
  for (let at = start; at < start + length; at = found.at(-1).offset + found.at(-1).size, low++) {
    if (!pieces[low] || pieces[low].offset > at) throw new Error(`Steam's list has a gap in ${name}.`);
    found.push(pieces[low]);
  }
  return found;
}

/** A virus scanner or a backup program may hold a new file for a moment. */
async function replace(from, to) {
  for (let turn = 1; ; turn++) {
    try { return await rename(from, to); } catch (error) { if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || turn === 8) throw error; await pause(50 * turn); }
  }
}

/** Runs `work` over a list, some at a time. The first failure ends it, and nothing is under way any more when this returns. */
async function each(list, count, work) {
  let next = 0, failed = null;
  await Promise.all(Array.from({ length: count }, async () => {
    while (!failed && next < list.length) {
      try { await work(list[next++]); } catch (error) { failed ??= { error }; }
    }
  }));
  if (failed) throw failed.error;
}

/** The pieces on the disk and on their way. A piece counts only under its final name, and is checked again whenever it is read. */
function pieceStore({ folder, session, signal, stop, receive: get, agent, wait, onChange }) {
  const servers = session.servers.map(host => ({ host, busy: 0, errors: 0 }));
  const known = new Map(), have = new Set(), coming = new Map(), recent = new Map(), waiting = [];
  let sizes = null, done = 0, total = 0, moving = 0, open = 0, count = 0;

  async function list() {
    await mkdir(folder, { recursive: true });
    const names = (await readdir(folder)).filter(name => PIECE.test(name));
    // What was being written when the last run ended.
    await Promise.all(names.filter(name => name.endsWith('.part')).map(name => rm(path.join(folder, name), { force: true }).catch(() => {})));
    sizes = new Map(await Promise.all(names.filter(name => name.length === 40).map(async name => [name, await stat(path.join(folder, name)).then(info => info.size, () => -1)])));
  }
  const tell = () => onChange(done + moving, total);
  function got(piece) { if (!have.has(piece.sha)) { have.add(piece.sha); done += piece.packed; } }

  /** Adds pieces to what is needed. */
  function need(pieces) {
    for (const piece of pieces) {
      if (known.has(piece.sha)) continue;
      known.set(piece.sha, piece);
      total += piece.packed;
      if (sizes.get(piece.sha) === piece.size) got(piece);
    }
    tell();
  }

  async function download(piece) {
    const tried = new Set();
    let gone = 0;
    for (let turn = 1; ; turn++) {
      signal.throwIfAborted();
      // The server with the fewest errors, then the one with the least to do, then the one Steam named first. After an error it is another one.
      const left = servers.filter(server => !tried.has(server));
      const server = (left.length ? left : servers).reduce((best, other) => (other.errors - best.errors || other.busy - best.busy) < 0 ? other : best);
      let came = 0, problem;
      server.busy++;
      try {
        const data = await get(`${server.host}/depot/${DEPOT}/chunk/${piece.sha}`, { agent, signal, onBytes: bytes => { came += bytes; moving += bytes; tell(); } });
        const plain = await unpackPiece(data, session.key, piece);
        server.errors = Math.max(0, server.errors - 1);
        // It counts as on its way until it is on the disk.
        moving += piece.packed - came;
        return plain;
      } catch (error) {
        signal.throwIfAborted();
        moving -= came;
        problem = error;
        server.errors++;
        tried.add(server);
        // The next try goes to another server.
        closeIdle(agent);
      } finally { server.busy--; }
      if (problem.status === 404) gone++;
      // An old version of the game goes from Steam's servers some time after an update.
      if (gone >= Math.min(3, servers.length) || turn === TRIES) {
        // The other downloads end with it.
        stop.abort(Object.assign(problem, { net: true, gone: problem.status === 404 }));
        throw problem;
      }
      await pause(Math.max(Math.min(problem.retryAfter ?? 0, 60) * 1000, Math.min(wait * 2 ** (turn - 1), 15 * wait) * (0.8 + Math.random() * 0.4)), null, { signal });
    }
  }

  async function turnOf(work) {
    if (open >= CONNECTIONS) await new Promise(resolve => { waiting.push(resolve); });
    else open++;
    try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else open--; }
  }

  /** Downloads a piece and puts it on the disk. Two that want the same one share it. */
  function bring(piece) {
    let work = coming.get(piece.sha);
    if (!work) {
      work = turnOf(async () => {
        signal.throwIfAborted();
        const plain = await download(piece), file = path.join(folder, piece.sha), part = `${file}.${++count}.part`;
        await writeFile(part, plain);
        await replace(part, file);
        moving -= piece.packed;
        got(piece);
        tell();
        return plain;
      }).finally(() => coming.delete(piece.sha));
      coming.set(piece.sha, work);
    }
    return work;
  }

  /** The bytes of a piece, from the last ones used, the disk or Steam. */
  async function read(piece) {
    let work = recent.get(piece.sha);
    if (work) recent.delete(piece.sha);
    else {
      need([piece]);
      work = (async () => {
        if (have.has(piece.sha)) {
          const data = await readFile(path.join(folder, piece.sha)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
          if (data && data.length === piece.size && sha1(data) === piece.sha) return data;
          // Damaged, or cut short when the power went.
          have.delete(piece.sha);
          done -= piece.packed;
        }
        return bring(piece);
      })();
      work.catch(() => recent.delete(piece.sha));
    }
    recent.set(piece.sha, work);
    if (recent.size > 24) recent.delete(recent.keys().next().value);
    return work;
  }

  /** The same at once, for a piece that read() has looked at before. */
  let last = {};
  function readNow({ sha }) {
    if (last.sha !== sha) last = { sha, data: readFileSync(path.join(folder, sha)) };
    return last.data;
  }

  return { bring, have, known, list, need, read, readNow };
}

/**
 * version, plan, fetch and remove as steam-source.cjs describes them. `pieces` puts the pieces somewhere else and keeps them there. Another
 * `version` of the app may want other files for the same groups. `session`, `receive`, `reader` and `wait` are for the tests.
 */
function createFetcher({ pieces: shared = null, version: app = '', session: begin = openSession, receive: get = receive, reader: readerOf = needsReader, wait = 1000 } = {}) {
  const never = new AbortController().signal;

  /** One call with its own connections. Whatever goes wrong comes out as an error for the player, and nothing runs on after it. */
  async function call(signal, folder, work) {
    const agent = connections();
    try { return await work(agent); } catch (error) {
      signal.throwIfAborted();
      throw folder ? diskTrouble(error, folder) : error;
    } finally { agent.destroy(); }
  }

  const version = ({ signal = never } = {}) => call(signal, null, agent => begin({ signal, agent, short: true })).then(({ buildId, manifestId, bytes }) => ({ buildId, manifestId, bytes }));

  /** Goes from the wanted names to files and pieces. It fetches the index of the archives and the files that name others. */
  async function look({ folder, groups, signal, onProgress, agent }) {
    if (!groups?.length) throw new Error('Nothing was asked for.');
    signal.throwIfAborted();
    onProgress({ phase: 'connecting', done: 0, total: 0 });
    const session = await begin({ signal, agent });
    closeIdle(agent);
    const stop = new AbortController(), both = AbortSignal.any([signal, stop.signal]);
    let phase = 'looking';
    const store = pieceStore({ folder: shared ?? path.join(folder, 'pieces'), session, signal: both, stop, receive: get, agent, wait, onChange: (done, total) => { if (phase !== 'writing') onProgress({ phase, done, total }); } });
    await store.list();
    const { files } = session, paks = [], wanted = new Map(), whole = new Map(), missing = [];

    const readAt = async ({ file, start }, length) => {
      const parts = [];
      for (const piece of covering(file, start, length)) parts.push(part(await store.read(piece), piece, start, length));
      return parts.length === 1 ? parts[0] : Buffer.concat(parts);
    };
    /** The index of an archive: { root, file, entries }, or null when Steam has no such file. */
    async function indexOf(root) {
      const file = files.get(`${root}${ROOTS.includes(root) ? '_dir' : ''}.vpk`);
      if (!file) return null;
      const { header, size } = indexSize(await readAt({ file, start: 0 }, 12));
      await each(covering(file, 0, header + size), CONNECTIONS, store.read);
      return { root, file, entries: readIndex(await readAt({ file, start: 0 }, header + size)) };
    }
    /** Where the bytes of a file lie, but for those in the index. */
    const place = (pak, { archive, start }) => {
      const name = `${pak.root}_${String(archive).padStart(3, '0')}.vpk`, file = archive === EMBEDDED ? pak.file : files.get(name);
      if (!file) throw new Error(`Steam's list has no ${name}.`);
      return { file, start };
    };
    const add = name => {
      const pak = paks.find(({ entries }) => entries.has(name)), entry = pak.entries.get(name), from = entry.length ? place(pak, entry) : null;
      const item = { name, entry, from, part: pak.root.split('/')[1] };
      wanted.set(name, item);
      return item;
    };
    const needAll = ({ entry, from }) => { if (from) store.need(covering(from.file, from.start, entry.length)); };
    const want = name => { const item = add(name); needAll(item); return item; };
    /** Of the large shaders only a few parts are ever opened. `ranges` says which; the rest of the file is written as zeros. */
    async function wantParts(name) {
      const item = add(name), { entry, from } = item;
      if (!from || entry.head.length) return needAll(item);
      let answer = { head: 0 };
      do { answer = reader.parts(name, await readAt(from, Math.min(answer.head, entry.length)), entry.length); } while (answer.head);
      if (answer.ranges.some(([start, end]) => start === 0 && end === entry.length)) return needAll(item);
      item.ranges = answer.ranges;
      for (const [start, end] of item.ranges) store.need(covering(from.file, from.start + start, end - start));
    }
    let reader;
    const wantWhole = file => { whole.set(file.name, file); store.need(file.pieces); };

    async function search() {
      for (const name of LOOSE) if (files.has(name)) wantWhole(files.get(name));
      for (const root of ROOTS) { const pak = await indexOf(root); if (pak) paks.push(pak); }
      if (paks[0]?.root !== ROOTS[0]) throw new Error(`Steam's list has no ${ROOTS[0]}_dir.vpk.`);
      const maps = [...new Set(groups.flatMap(group => group.maps))].map(code => ({ code, file: files.get(`game/csgo/maps/${lower(code)}.vpk`) }));
      for (const { file } of maps) if (file) wantWhole(file);
      reader = readerOf(groups, paks.flatMap(({ entries }) => [...entries.keys()]));
      let round = reader.first().map(want);
      for (const { code, file } of maps) {
        if (!file) { missing.push(`maps/${code}.vpk`); continue; }
        // The reader wants to look into the files of a map at once, so all of it is on the disk before. They come in the order they lie there.
        await each(file.pieces, CONNECTIONS, store.read);
        const { entries } = await indexOf(`game/csgo/maps/${lower(code)}`);
        const names = [...entries].sort(([, a], [, b]) => a.start - b.start).map(([name]) => name);
        round.push(...reader.takeMap(code, names, name => {
          const { head, start, length } = entries.get(name);
          return Buffer.concat([head, ...length ? covering(file, start, length).map(piece => part(store.readNow(piece), piece, start, length)) : []]);
        }).map(want));
      }
      // Round by round, until no file names a new one. Files that lie side by side are read together.
      while (round.length) {
        const now = round.filter(({ name }) => further(name)).sort(byPlace);
        round = [];
        await each(now, 16, async ({ name, entry, from }) => {
          both.throwIfAborted();
          const data = from ? await readAt(from, entry.length) : entry.head;
          round.push(...reader.take(name, from && entry.head.length ? Buffer.concat([entry.head, data]) : data).map(want));
        });
      }
      await each(reader.parted?.() ?? [], CONNECTIONS, wantParts);
      missing.push(...reader.missing());
    }
    /** What is known by now, for whoever asks for a plan. */
    function summary() {
      let bytes = 0, rest = 0, there = 0, packed = 0, open = 0;
      for (const { entry } of wanted.values()) bytes += entry.head.length + entry.length;
      for (const file of whole.values()) bytes += file.size;
      for (const piece of store.known.values()) {
        packed += piece.packed;
        if (store.have.has(piece.sha)) there += piece.packed; else { open++; rest += piece.size; }
      }
      return { buildId: session.buildId, manifestId: session.manifestId, files: wanted.size + whole.size, missing, pieces: store.known.size, openPieces: open,
        downloadBytes: packed, haveBytes: there, bytes, diskBytes: rest + bytes + (64 << 20) };
    }
    try { await search(); } catch (error) { stop.abort(); throw await gone(error, session, signal, stop, agent); }
    return { session, wanted, whole, store, summary, both, stop, setPhase: next => { phase = next; } };
  }

  /** An error of the network, for the player. When Steam no longer has a piece, that is usually because the game was updated. */
  async function gone(error, session, signal, stop, agent) {
    signal.throwIfAborted();
    // The download that gave up ended the others, and one of those may have been heard first.
    if (stop.signal.reason?.net) error = stop.signal.reason;
    if (!error.net) return error;
    if (!error.gone) return netTrouble(error);
    try { return (await begin({ signal, agent, short: true })).manifestId === session.manifestId ? down(error) : changed(error); } catch (problem) { signal.throwIfAborted(); return problem; }
  }

  const plan = ({ folder, groups, signal = never, onProgress = () => {} }) => call(signal, folder, async agent => {
    folder = path.resolve(folder);
    await claim(folder);
    const found = await look({ folder, groups, signal, onProgress, agent });
    found.stop.abort();
    return found.summary();
  });

  const fetch = ({ folder, groups, signal = never, onProgress = () => {}, onPlan = () => {} }) => call(signal, folder, async agent => {
    folder = path.resolve(folder);
    const note = await claim(folder);
    const key = sha1(JSON.stringify([app, groups]));
    if (note.done?.key === key && await whole(folder, note)) return { folder, ...note.done.result };
    const { session, wanted, whole: loose, store, summary, both, stop, setPhase } = await look({ folder, groups, signal, onProgress, agent });
    try {
      onPlan(summary());
      setPhase('downloading');
      // In the order of the archives, so that a run that is stopped leaves few gaps.
      await each([...store.known.values()].filter(piece => !store.have.has(piece.sha)), CONNECTIONS, store.bring);
      await build();
    } catch (error) { stop.abort(); throw await gone(error, session, signal, stop, agent); }

    async function build() {
      const target = path.join(folder, 'game');
      setPhase('writing');
      await unmake(folder, note);
      const { bytes } = summary(), paks = [];
      let written = 0;
      const tell = count => { written += count; onProgress({ phase: 'writing', done: Math.min(written, bytes), total: bytes }); };
      // Both are opened by the steps, so both are there even when nothing in one of them is wanted.
      for (const folder of ['csgo', 'core']) {
        // As in the game's own archives, so each piece is read once.
        const list = [...wanted.values()].filter(item => item.part === folder).sort(byPlace);
        let archive = 0, at = 0, last = null;
        for (const item of list) {
          const { entry, from } = item;
          if (last && !item.ranges && !last.ranges && from?.file === last.from.file && from.start === last.from.start && entry.length === last.entry.length) item.to = { ...last.to, same: true };
          else {
            if (at && at + entry.length > ARCHIVE_BYTES) { archive++; at = 0; }
            item.to = { archive, start: at };
            at += entry.length;
          }
          if (entry.length) last = item;
        }
        paks.push({ root: `game/${folder}/pak01`, list, archives: at || archive ? archive + 1 : 0 });
      }
      // Written down before the first file is made, so that remove() knows them after a crash too.
      const names = [...paks.flatMap(pak => [...Array.from({ length: pak.archives }, (_, index) => `${pak.root}_${String(index).padStart(3, '0')}.vpk`), `${pak.root}_dir.vpk`]), ...[...loose.values()].map(file => file.name)];
      Object.assign(note, { files: names.map(name => ({ name, size: 0 })), done: undefined });
      await saveNote(folder, note);
      await mkdir(target, { recursive: true });
      const sizes = new Map();
      const make = async (name, fill) => {
        both.throwIfAborted();
        const file = path.join(folder, ...name.split('/'));
        await mkdir(path.dirname(file), { recursive: true });
        const handle = await openFile(`${file}.part`, 'w');
        try {
          let size = 0;
          await fill(async data => { both.throwIfAborted(); await writeAll(handle, data); size += data.length; });
          await handle.sync();
          sizes.set(name, size);
        } finally { await handle.close(); }
        await replace(`${file}.part`, file);
      };
      for (const pak of paks) {
        for (let archive = 0; archive < pak.archives; archive++) {
          await make(`${pak.root}_${String(archive).padStart(3, '0')}.vpk`, async write => {
            for (const item of pak.list) {
              const { name, entry, from, to, ranges = [[0, entry.length]] } = item;
              if (to.archive !== archive) continue;
              tell(entry.length + entry.head.length);
              if (to.same || !entry.length) continue;
              let crc = zlib.crc32(entry.head), at = 0;
              const put = async data => { crc = zlib.crc32(data, crc); at += data.length; await write(data); };
              const zerosTo = async end => { while (at < end) await put(ZEROS.subarray(0, end - at)); };
              for (const [first, end] of ranges) {
                await zerosTo(first);
                const start = from.start + at, length = end - at;
                for (const piece of length > 0 ? covering(from.file, start, length) : []) await put(part(await store.read(piece), piece, start, length));
              }
              await zerosTo(entry.length);
              // A file with zeros in it cannot have the game's checksum. Its pieces were checked one by one.
              if (item.ranges) item.crc = crc;
              else if (crc !== entry.crc) throw new Error(`${name} does not have the checksum of the game's index.`);
            }
          });
        }
        await make(`${pak.root}_dir.vpk`, write => write(writeIndex(pak.list.map(({ entry, to, crc = entry.crc }) => ({ ...entry, crc, archive: to.archive, start: to.start })))));
      }
      for (const file of loose.values()) {
        await make(file.name, async write => {
          const hash = createHash('sha1');
          for (const piece of file.size ? covering(file, 0, file.size) : []) { const data = await store.read(piece); hash.update(data); await write(data); tell(data.length); }
          if (file.size && hash.digest('hex') !== file.sha) throw new Error(`${file.name} does not have the checksum of Steam's list.`);
        });
      }
      const { buildId, manifestId } = session, { files, missing } = summary();
      Object.assign(note, { files: names.map(name => ({ name, size: sizes.get(name) })), done: { key, result: { buildId, manifestId, files, bytes, missing } } });
      await saveNote(folder, note);
    }
    // The folder is whole. Pieces that will not go now go with remove().
    if (!shared) await dropPieces(folder).catch(() => {});
    return { folder, ...note.done.result };
  });

  const remove = ({ folder }) => call(never, folder, async () => {
    folder = path.resolve(folder);
    const note = await readNote(folder);
    if (!note) return;
    await noLinks(folder);
    await unmake(folder, note);
    await dropPieces(folder);
    await rm(path.join(folder, NOTE), { force: true });
    await rm(path.join(folder, `${NOTE}.new`), { force: true });
    await rmdir(folder).catch(() => {});
  });

  return { fetch, plan, remove, version };
}

/** What a piece has of these bytes of its file. */
const part = (data, { offset }, start, length) => data.subarray(Math.max(0, start - offset), start + length - offset);
/** In the order of the game's archives. What is empty or lies in the index comes first. */
const byPlace = (a, b) => !a.from || !b.from ? (a.from ? 1 : 0) - (b.from ? 1 : 0) : a.from.file === b.from.file ? a.from.start - b.from.start : a.from.file.name < b.from.file.name ? -1 : 1;
async function writeAll(handle, data) {
  for (let at = 0; at < data.length;) at += (await handle.write(data, at, data.length - at)).bytesWritten;
}
const openFile = open;

// The note says that a folder is ours and which files in it are. `done` is there when the small game folder is whole.
const readNote = folder => readFile(path.join(folder, NOTE), 'utf8').then(JSON.parse).then(note => note?.madeBy === 'cs-sim' && Array.isArray(note.files) ? note : null, () => null);
async function saveNote(folder, note) {
  const file = path.join(folder, NOTE), handle = await open(`${file}.new`, 'w');
  try { await writeAll(handle, Buffer.from(JSON.stringify(note, null, 1))); await handle.sync(); } finally { await handle.close(); }
  await replace(`${file}.new`, file);
}
/** Behind a link the files are not ours, and in an installed game they have the same names. */
async function noLinks(folder) {
  for (const name of ['game', 'game/csgo', 'game/csgo/maps', 'game/core']) {
    const place = path.join(folder, ...name.split('/'));
    if ((await lstat(place).catch(() => null))?.isSymbolicLink()) throw trouble('not-ours', `This folder is a link to another place, so cs-sim leaves it alone: ${place}. Remove the link, then start again.`);
  }
}
async function claim(folder) {
  await noLinks(folder);
  const note = await readNote(folder);
  if (note) return note;
  // An installed game or anything else of the player must not be mixed with ours.
  if (await stat(path.join(folder, 'game')).catch(() => null)) throw trouble('not-ours', `There is a folder named "game" in ${folder} already that cs-sim did not make. Move it away, then start again.`);
  const fresh = { madeBy: 'cs-sim', files: [] };
  await mkdir(folder, { recursive: true });
  await saveNote(folder, fresh);
  return fresh;
}
const whole = async (folder, note) => (await Promise.all(note.files.map(({ name, size }) => stat(path.join(folder, ...name.split('/'))).then(info => info.size === size, () => false)))).every(Boolean);

/** Deletes the files the note names, then the folders that are empty without them. */
async function unmake(folder, note) {
  const parents = new Set();
  for (const { name } of note.files) {
    // The note is a file anybody could change. Only what lies in game/ and has a name like ours goes.
    const parts = String(name).split('/');
    if (parts[0] !== 'game' || parts.some(part => ['', '.', '..'].includes(part) || /[\\:]/.test(part))) continue;
    for (const end of ['', '.part']) await rm(path.join(folder, ...parts) + end, { force: true, maxRetries: 5 });
    for (let depth = parts.length - 1; depth > 0; depth--) parents.add(parts.slice(0, depth).join('/'));
  }
  for (const parent of [...parents].sort((a, b) => b.length - a.length)) await rmdir(path.join(folder, ...parent.split('/'))).catch(() => {});
}
async function dropPieces(folder) {
  const pieces = path.join(folder, 'pieces');
  for (const name of await readdir(pieces).catch(() => [])) if (PIECE.test(name)) await rm(path.join(pieces, name), { force: true, maxRetries: 5 });
  await rmdir(pieces).catch(() => {});
}

/** As a thread: does the one thing it was started for and tells how it went. */
if (parentPort && workerData?.steamFetch) {
  const { what, folder, groups, pieces, version, every = 100 } = workerData.steamFetch, stop = new AbortController();
  parentPort.once('message', () => stop.abort());
  let sent = 0, phase = '';
  const onProgress = now => {
    if (now.phase === phase && Date.now() - sent < every && Date.now() >= sent) return;
    ({ phase } = now);
    sent = Date.now();
    parentPort.postMessage({ progress: now });
  };
  createFetcher({ pieces, version })[what]({ folder, groups, signal: stop.signal, onProgress, onPlan: plan => parentPort.postMessage({ plan }) }).then(result => parentPort.postMessage({ result }), error => parentPort.postMessage({ error:
    { message: error.message, stack: error.stack, reason: error.reason, forPlayer: error.forPlayer === true, cause: error.cause && { message: error.cause.message, stack: error.cause.stack, code: error.cause.code, eresult: error.cause.eresult } } }));
}

module.exports = { createFetcher, openSession, receive };

// The free tools the set-up needs (setup-tools.json): downloaded from their own project pages, checked, and unpacked into the player's library.
// Nothing is installed in Windows. A download is only unpacked when its SHA-256 is the pinned one.
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream, statSync } = require('node:fs');
const { mkdir, readFile, readdir, rename, rm, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { setTimeout: pause } = require('node:timers/promises');
const { tools: PINNED } = require('./setup-tools.json');

const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const READY = '.ready.json';
const PACKAGES = path.join('tools', 'Lib', 'site-packages');

/** An error whose message is written for the player. What really happened is in `cause` and goes to the log. */
class SetupError extends Error {
  constructor(message, cause) { super(message, { cause }); this.name = 'SetupError'; this.forPlayer = true; }
}
const diskFull = (folder, cause) => new SetupError(`Drive ${path.parse(path.resolve(folder)).root.slice(0, 2)} is full. Make some room, then try again.`, cause);
const blocked = (name, folder, cause) => new SetupError(`${name} could not be used. A virus scanner may have blocked it. Allow this folder in the virus scanner, then try again: ${folder}`, cause);
const isFull = error => error?.code === 'ENOSPC' || /no space left|not enough space/i.test(error?.detail ?? '');

const sizeOf = file => stat(file).then(info => info.isFile() ? info.size : -1, () => -1);
const folderOf = (folder, tool) => path.join(folder, `${tool.id}-${tool.version}`);

async function sha256(file, signal) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file, { highWaterMark: 1 << 20 }), hash, { signal });
  return hash.digest('hex');
}

/** Electron's own fetch knows the proxy and the certificates of Windows. Plain Node has only its own. */
function systemFetch() {
  try { const { net } = require('electron'); if (net?.fetch) return net.fetch.bind(net); } catch { /* plain Node */ }
  return globalThis.fetch;
}

/** One request that adds to the part file. Resolves when the answer ended, whole or not. */
async function receive(tool, part, { fetch, signal, idle, progress }) {
  let have = Math.max(0, await sizeOf(part));
  const stalled = new AbortController();
  const both = AbortSignal.any([signal, stalled.signal]);
  let timer = setTimeout(() => stalled.abort(new Error('no data arrived')), idle);
  try {
    // Cancelled while the part was looked at: the event of that is over, so a request would not hear of it.
    both.throwIfAborted();
    const response = await fetch(tool.url, { signal: both, headers: { 'User-Agent': 'cs-sim', ...(have ? { Range: `bytes=${have}-` } : {}) } });
    if (!response.ok) { await response.body?.cancel(); throw Object.assign(new Error(`HTTP ${response.status} from ${tool.url}`), { status: response.status }); }
    const goesOn = response.status === 206 && (response.headers.get('content-range') ?? '').startsWith(`bytes ${have}-`);
    if (response.status === 206 && !goesOn) throw Object.assign(new Error('the answer is another part of the file'), { status: 416 });
    if (!goesOn) have = 0;
    const count = new Transform({
      transform(chunk, _encoding, done) {
        timer.refresh();
        have += chunk.length;
        if (have > tool.bytes) return done(Object.assign(new Error('the file is longer than expected'), { status: 416 }));
        progress(have);
        done(null, chunk);
      }
    });
    await pipeline(Readable.fromWeb(response.body), count, createWriteStream(part, { flags: goesOn ? 'a' : 'w' }), { signal: both });
  } finally { clearTimeout(timer); }
}

async function download(tool, file, options) {
  const { signal, progress, folder, wait } = options;
  const part = `${file}.part`;
  let last;
  for (let failures = 0, damaged = 0; ; ) {
    signal.throwIfAborted();
    const before = Math.max(0, await sizeOf(part));
    try {
      if (before < tool.bytes) await receive(tool, part, options);
      const size = await sizeOf(part);
      if (size < tool.bytes) throw new Error(`the download ended after ${size} of ${tool.bytes} bytes`);
      if (size === tool.bytes && await sha256(part, signal) === tool.sha256) { await rename(part, file); return; }
      await rm(part, { force: true });
      progress(0);
      if (++damaged === 2) throw new SetupError(`${tool.name} was downloaded, but the file is not the expected one, so it was not used. Try again later.`);
    } catch (error) {
      signal.throwIfAborted();
      if (error.forPlayer) throw error;
      if (isFull(error)) throw diskFull(folder, error);
      if (['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw blocked(tool.name, folder, error);
      last = error;
      if (error.status === 416) await rm(part, { force: true });
      else if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status))
        throw new SetupError(`${tool.name} is no longer offered at its download page. Look for a newer version of cs-sim.`, error);
      // A connection that breaks off but got further each time may go on.
      failures = await sizeOf(part) > before ? 1 : failures + 1;
      // A busy line can take several tries. Without any network the answer comes sooner.
      const offline = /ENOTFOUND|EAI_AGAIN|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED/.test(`${error.cause?.code} ${error.message}`);
      if (failures >= (offline ? 3 : 6)) {
        throw last.status ? new SetupError(`The website that offers ${tool.name} does not answer right now. Try again later.`, last)
          : new SetupError(`${tool.name} could not be downloaded. Check the internet connection, then try again. What is already there is kept.`, last);
      }
      await pause(wait * failures, null, { signal });
    }
  }
}

/** Runs a program and gives its output. Some reasons not to start are thrown and not told to the callback, so both are caught. */
const runFile = (program, args, options) => new Promise((resolve, reject) => execFile(program, args, { windowsHide: true, ...options },
  (error, stdout, stderr) => error ? reject(Object.assign(error, { detail: stderr })) : resolve(stdout)));

/** Windows' own tar reads zip files. The names are relative because it cannot take every letter a user name can have. */
const tar = (args, cwd, signal) => runFile(TAR, args, { cwd, signal, maxBuffer: 64 << 20 });

const outside = name => path.win32.isAbsolute(name) || /^[a-z]:/i.test(name) || name.split(/[\\/]/).includes('..');

/** A virus scanner holds new files for a moment, so moving or removing a folder is tried for a while. */
async function patiently(action, signal, wait) {
  for (let turn = 1; ; turn++) {
    try { return await action(); } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes(error.code) || turn === 8) throw error;
      await pause(wait * turn, null, { signal });
    }
  }
}

async function unpack(tool, file, folder, { signal, wait }) {
  const target = folderOf(folder, tool);
  const staging = `${target}.part`;
  try {
    for (const old of [staging, target]) await patiently(() => rm(old, { recursive: true, force: true }), signal, wait);
    await mkdir(staging, { recursive: true });
    const archive = path.relative(staging, file).replaceAll('\\', '/');
    const names = (await tar(['-tf', archive], staging, signal)).split(/\r?\n/).filter(Boolean);
    const links = (await tar(['-tvf', archive], staging, signal)).split(/\r?\n/).filter(line => /^[lh]/.test(line));
    if (!names.length || links.length || names.some(outside)) throw new SetupError(`${tool.name} holds files that do not belong there, so it was not used.`, new Error(names.find(outside) ?? links[0] ?? 'empty archive'));
    await tar(['-xf', archive], staging, signal);
    if (tool.rename) await rename(path.join(staging, tool.rename[0]), path.join(staging, tool.rename[1]));
    if (!await complete(staging, tool)) throw blocked(tool.name, folder);
    await writeFile(path.join(staging, READY), JSON.stringify({ tool: tool.id, version: tool.version, sha256: tool.sha256 }));
    await patiently(() => rename(staging, target), signal, wait);
  } catch (error) {
    signal.throwIfAborted();
    if (error.forPlayer) throw error;
    if (isFull(error)) throw diskFull(folder, error);
    if (error.code === 'ENOENT' && error.path === TAR) throw new SetupError('Windows is too old for the set-up. It needs Windows 10 version 1803 or newer.', error);
    throw blocked(tool.name, folder, error);
  }
}

const complete = async (folder, tool) => (await Promise.all(tool.needs.map(name => sizeOf(path.join(folder, name))))).every(size => size > 0);
async function ready(folder, tool) {
  const target = folderOf(folder, tool);
  try { return JSON.parse(await readFile(path.join(target, READY), 'utf8')).sha256 === tool.sha256 && await complete(target, tool); } catch { return false; }
}

/** Folders of versions this app no longer uses. Only what was unpacked here carries the ready file. */
async function removeOld(folder, tools) {
  const current = new Set(tools.map(tool => path.basename(folderOf(folder, tool))));
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || current.has(entry.name) || !tools.some(tool => entry.name.startsWith(`${tool.id}-`))) continue;
    if (await sizeOf(path.join(folder, entry.name, READY)) > 0) await rm(path.join(folder, entry.name), { recursive: true, force: true }).catch(() => {});
  }
}

/** The environment a tool starts with: another Python on this computer must not reach into ours, and no folder set for the scripts by hand may turn them elsewhere. */
function toolEnvironment(env = process.env) {
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !/^(PYTHON|NODE_OPTIONS$|NODE_PATH$|ELECTRON_|VIRTUAL_ENV$|DOTNET_|CSSIM_|CS2_DIR$|VALORANT_SOURCE_MAPS$)/i.test(key)));
  return { ...clean, PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' };
}

/** Starts each program once, so a blocked one is found now and not in the middle of a map. */
async function tryTools(paths, folder, signal) {
  const start = async (name, program, args) => {
    try { await runFile(program, args, { cwd: folder, env: toolEnvironment(), signal, timeout: 180000 }); } catch (error) { signal.throwIfAborted(); throw blocked(name, folder, error); }
  };
  await start('Python', paths.python, ['-I', '-c', 'import numpy, PIL.Image, cv2, lz4.block, texture2ddecoder']);
  await start('Source 2 Viewer', paths.s2v, ['--version']);
  await start('FFmpeg', paths.ffmpeg, ['-version']);
}

/**
 * Makes the tools ready in `folder` and answers where they are: { python, s2v, addon, ffmpeg }. What is there already is used without a network.
 * onProgress gets { file, done, total, doing }: the tool's name, the bytes of all downloads together, and 'checking', 'downloading' or 'unpacking'.
 * Archives are kept in <folder>/downloads until they are unpacked. One that was put there by hand is used when its hash is right.
 */
async function prepareTools({ folder, onProgress = () => {}, signal = new AbortController().signal, tools = PINNED, fetch = systemFetch(), check = tryTools, idle = 60000, wait = 1000 }) {
  signal.throwIfAborted();
  folder = path.resolve(folder);
  const downloads = path.join(folder, 'downloads');
  try { await mkdir(downloads, { recursive: true }); } catch (error) {
    if (isFull(error)) throw diskFull(folder, error);
    throw new SetupError(`This folder cannot be written to: ${folder}`, error);
  }
  const total = toolsSize(null, tools);
  const got = new Map(tools.map(tool => [tool.id, 0]));
  const report = (tool, bytes, doing) => {
    got.set(tool.id, bytes);
    onProgress({ file: tool.name, done: [...got.values()].reduce((sum, value) => sum + value, 0), total, doing });
  };
  // The first failure ends the other downloads too.
  const stop = new AbortController();
  const both = AbortSignal.any([signal, stop.signal]);
  let fresh = false;
  const prepare = async tool => {
    if (await ready(folder, tool)) return report(tool, tool.bytes, 'checking');
    fresh = true;
    const file = path.join(downloads, tool.file);
    let ours = false;
    if (await sizeOf(file) !== tool.bytes || await sha256(file, both) !== tool.sha256) {
      await rm(file, { force: true });
      await download(tool, file, { fetch, signal: both, idle, wait, folder, progress: bytes => report(tool, bytes, 'downloading') });
      ours = true;
    }
    report(tool, tool.bytes, 'unpacking');
    await unpack(tool, file, folder, { signal: both, wait: wait / 4 });
    if (ours) await rm(file, { force: true }).catch(() => {});
  };
  // The largest first, three at a time.
  const queue = [...tools].sort((a, b) => b.bytes - a.bytes);
  const failures = [];
  await Promise.all([1, 2, 3].map(async () => {
    try { while (queue.length && !both.aborted) await prepare(queue.shift()); } catch (error) { failures.push(error); stop.abort(error); }
  }));
  signal.throwIfAborted();
  if (failures.length) throw failures[0];

  const at = id => { const tool = tools.find(entry => entry.id === id); return tool ? folderOf(folder, tool) : null; };
  const paths = { python: path.join(at('python'), 'tools', 'python.exe'), s2v: path.join(at('s2v'), 'Source2Viewer-CLI.exe'), addon: at('sourceio'), ffmpeg: path.join(at('ffmpeg'), 'ffmpeg.exe') };
  // Python finds each package in its own folder through this file. The lines are relative, so the library can be moved.
  const packages = path.join(at('python'), PACKAGES);
  await mkdir(packages, { recursive: true });
  await writeFile(path.join(packages, 'cs-sim.pth'), tools.filter(tool => tool.python).map(tool => `${path.relative(packages, folderOf(folder, tool))}\n`).join(''));
  const checked = path.join(folder, 'checked.txt');
  const key = tools.map(tool => tool.sha256).join('\n');
  if (check && (fresh || await readFile(checked, 'utf8').catch(() => '') !== key)) { await rm(checked, { force: true }); await check(paths, folder, signal); await writeFile(checked, key); }
  await removeOld(folder, tools);
  return paths;
}

/** Bytes to download. With a folder, only what is not prepared there yet. */
function toolsSize(folder, tools = PINNED) {
  const there = tool => folder && statSync(path.join(folderOf(folder, tool), READY), { throwIfNoEntry: false });
  return tools.reduce((sum, tool) => sum + (there(tool) ? 0 : tool.bytes), 0);
}

module.exports = { PINNED, SetupError, blocked, diskFull, prepareTools, toolEnvironment, toolsSize };

// Runs the steps of setup-steps.cjs one after another: gets the tools ready, fetches the files of the game from Steam when it is not installed,
// starts each step as a child process, tells how far it is, and remembers what is finished so that a later start goes on from there.
// Everything it keeps is in <library>/setup:
//   tools/         the prepared tools          work/       scratch files of the steps        steam/      the fetched files of the game
//   setup.log      all output                  done.json   the finished steps and maps       lock.json   the running job
// steam/ goes when no map needs it any more. Finished steps still count then, and also when it is made again from the same version of the game.
const child_process = require('node:child_process');
const { createHash } = require('node:crypto');
const { closeSync, createWriteStream, existsSync, openSync, rmSync, statSync } = require('node:fs');
const { mkdir, open, readFile, readdir, rename, rm, stat, statfs, utimes, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { version } = require('../package.json');
const { SetupError, blocked, diskFull, toolEnvironment, toolsSize } = require('./setup-tools.cjs');

const SYSTEM = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const VERIFY = 'In Steam: right-click Counter-Strike 2, Properties, Installed Files, Verify integrity.';
const GB = 1024 ** 3;
const BEAT = 10000;
const TAIL = 65536;
const gigabytes = bytes => (bytes / GB).toFixed(bytes < 9.95 * GB ? 1 : 0).replace(/\.0$/, '');
const inside = (folder, file) => { const way = path.relative(folder, file); return way !== '' && !way.startsWith('..') && !path.isAbsolute(way); };
const filled = file => stat(file).then(info => info.isFile() && info.size > 0, () => false);

/** One hash over the names and contents of the scripts, so a new version of the app does not go on with files an old one made. */
async function scriptsHash(folder) {
  const hash = createHash('sha256');
  const names = (await readdir(folder, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile() && !/__pycache__|node_modules/.test(entry.parentPath) && !/\.(pyc|md)$/i.test(entry.name))
    .map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  for (const name of names) hash.update(`${name}\n`).update(await readFile(path.join(folder, name))).update('\n');
  return hash.digest('hex');
}

/** Bytes free on the drive a folder is on, or will be on. */
async function freeOn(folder) {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    const info = await statfs(at).catch(() => null);
    if (info) return info.bavail * info.bsize;
    if (path.dirname(at) === at) return Infinity;
  }
}

/** The size of what lies in a folder. Links are not followed. */
async function folderSize(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const sizes = await Promise.all(entries.filter(entry => entry.isFile()).map(entry => stat(path.join(entry.parentPath, entry.name)).then(info => info.size, () => 0)));
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** Windows keeps variable names without regard to case, plain objects do not. */
function mergeEnvironment(base, extra = {}) {
  const names = new Set(Object.keys(extra).map(name => name.toLowerCase()));
  return { ...Object.fromEntries(Object.entries(base).filter(([name]) => !names.has(name.toLowerCase()))), ...extra };
}

/** What a failed command's last output means, as a sentence for the player, or null when it is nothing known. `steam`: the files are fetched ones. */
function knownFailure(text, code, command = {}, steam = false) {
  const missing = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (/missing|not find|not found|FileNotFound|No such file/i.test(line)) for (const [name] of line.matchAll(/pak01_\d{3}\.vpk/g)) missing.add(name);
  }
  // Of fetched files none can be missing. A program that says so has another trouble, and Steam's own check would not help.
  if (missing.size && !steam) {
    if (command.missing) return command.missing;
    const names = [...missing].sort();
    const list = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ').replace(/, ([^,]*)$/, ' and $1');
    return `${list} ${names.length > 1 ? 'are' : 'is'} missing. ${VERIFY}`;
  }
  if (outOfMemory(text, code)) return 'The computer ran out of memory. Close other programs, then try again. It goes on where it stopped.';
  // What tools/setup/work.py says when the app has the map open.
  return /^\S.* is in use\. Leave the map in cs-sim, then try again\.\s*$/m.exec(text)?.[0].trim() ?? null;
}
// 0xC0000017 and 0xC000012D: Windows had no memory left to give.
const outOfMemory = (text, code) => [0xc0000017, 0xc000012d].includes(code >>> 0)
  || /MemoryError|Unable to allocate|bad.?alloc|OutOfMemory|out of memory|Insufficient memory|WinError 1455|paging file is too small/i.test(text);
const FULL = /No space left on device|ENOSPC|not enough space on the disk|WinError 112/i;

/** Ends a process with everything it started. */
const treeKill = pid => [path.join(SYSTEM, 'taskkill.exe'), ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10000 }];

/** Programs of our own tools folder that a crashed run left behind. Found by where they are, never by number alone. */
const endLeftovers = tools => new Promise(resolve => child_process.execFile(path.join(SYSTEM, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-Command', "Get-Process python, Source2Viewer-CLI, ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($env:CSSIM_TOOLS + '\\', 'OrdinalIgnoreCase') } | Stop-Process -Force"],
  { windowsHide: true, timeout: 30000, env: { ...process.env, CSSIM_TOOLS: tools } }, () => resolve()));

/** The share of a step that is probably done after `spent` of the `expected` seconds: straight at first, then ever slower, never whole. */
const guess = (spent, expected) => { const part = spent / Math.max(expected, 0.001); return part < 0.8 ? part : 0.8 + 0.19 * (1 - Math.exp(-(part - 0.8) / 0.2)); };

// In place of the tools' paths, for what is only counted: which version they are in is part of the hash.
const NO_TOOLS = { python: '<python>', s2v: '<s2v>', addon: '<addon>', ffmpeg: '<ffmpeg>' };
// A map that can be played, but some of the pictures and sounds all maps share are not made yet.
const EXTRAS = 'extras';
const UNFINISHED = ['building', EXTRAS];
// What a fetch from Steam is counted with until the line and the disk have shown how fast they are, in bytes a second.
const LINE_SPEED = 8e6, WRITE_SPEED = 20e6;

/**
 * `steps` is setupSteps of setup-steps.cjs, `freeBytes` its setupFreeBytes, `steamBytes` too, `installed` its mapInstalled, `ours` its madeBySetup,
 * `blocking` its mapInTheWay, `node` the program that runs Node scripts. `source` is createSteamSource() of steam-source.cjs and `needs` the
 * setupNeeds of setup-needs.cjs; without them only an installed game can be used.
 * onState gets the state() whenever it changes, about once a second while something runs:
 *   phase        'idle', 'tools', 'fetching' (from Steam), 'building', 'done', 'cancelled' or 'failed'
 *   reason       with 'failed': what the panel can go by, for example 'steam-refused'
 *   steam        whether the files of the game come from Steam
 *   bytes        while they come: { done, total }, the total null as long as it still grows
 *   raw          whether fetched files of the game are kept for the next start
 */
function createSetupJob({ library, scripts, node = process.execPath, steps, prepareTools, source = null, needs = null, freeBytes = () => 0, steamBytes = () => ({ download: 0, folder: 0 }), spawn = child_process.spawn, onState = () => {},
  installed = (...args) => require('./setup-steps.cjs').mapInstalled(...args), ours = (...args) => require('./setup-steps.cjs').madeBySetup(...args),
  blocking = (...args) => require('./setup-steps.cjs').mapInTheWay(...args), toolsBytes = toolsSize, diskFree = freeOn, tick = 1000 }) {
  const home = path.join(library, 'setup');
  const work = path.join(home, 'work'), toolsFolder = path.join(home, 'tools'), logFile = path.join(home, 'setup.log');
  const doneFile = path.join(home, 'done.json'), lockFile = path.join(home, 'lock.json'), fetched = path.join(home, 'steam');
  let now = { phase: 'idle', map: null, label: '', progress: 0, secondsLeft: null, message: '', reason: '', log: existsSync(logFile) ? logFile : '', steam: false, bytes: null, raw: false, maps: {} };
  let run = null, tidying = null;

  const state = () => ({ ...now, maps: { ...now.maps } });
  function change(next) {
    now = { ...now, ...next };
    onState(state());
  }

  /** Makes the maps from the game in the folder `game`, or without one from files it fetches from Steam. */
  async function start({ game = null, buildId, maps }) {
    if (run) throw new Error('The maps are being made already.');
    if (!game && !(source && needs)) throw new Error('Fetching from Steam is not available.');
    const mine = run = { control: new AbortController(), child: null, log: null };
    process.once('exit', stopSync);
    // Set at once, so that nothing can start a second time while the disk is looked at.
    change({ phase: 'tools', map: null, label: 'Getting ready', progress: 0, secondsLeft: null, message: '', reason: '', log: logFile, steam: !game, bytes: null, raw: false, maps: Object.fromEntries(maps.map(code => [code, 'waiting'])) });
    let end;
    mine.over = new Promise(resolve => { end = resolve; });
    let last;
    try {
      await build(mine, { game, buildId: String(buildId ?? ''), maps });
      last = { phase: 'done', map: null, label: '', progress: 1, secondsLeft: 0, message: maps.length > 1 ? 'The maps are ready.' : 'The map is ready.' };
    } catch (error) {
      if (mine.control.signal.aborted) last = { phase: 'cancelled', secondsLeft: null, bytes: null, message: 'Stopped. The next start goes on from here.' };
      else {
        mine.log?.write(`\n${error.stack}\n${error.cause ? `${error.cause.stack ?? error.cause}\n${error.cause.detail ?? ''}\n` : ''}`);
        // With the drive gone, what the error says is only what came of that.
        const gone = mine.locked && !existsSync(home);
        last = { phase: 'failed', secondsLeft: null, bytes: null, reason: error.reason ?? '', message: gone ? `This folder cannot be reached any more: ${library}. Look whether its drive is connected, then try again.` : error.forPlayer ? error.message : error.code === 'ENOSPC' ? diskFull(library).message
          : 'Something went wrong. Try again. If it happens again, the log says what it was.' };
        if (!error.forPlayer) console.error('Setting up maps:', error);
      }
    } finally {
      clearInterval(mine.beat);
      clearInterval(mine.clock);
      process.removeListener('exit', stopSync);
      if (mine.locked) await dropFetched(text => mine.log?.write(`${text}\n`));
      last.raw = existsSync(fetched);
      if (mine.log) await new Promise(resolve => { mine.log.end(`\n[${new Date().toISOString()}] ${last?.phase}\n`, resolve); mine.log.once('error', resolve); });
      if (mine.locked) await rm(lockFile, { force: true }).catch(() => {});
      run = null;
      end();
    }
    change(last);
    return state();
  }

  /** Holds the setup folder for this run. A lock whose program is gone, or that was not renewed for a minute, is from a crash. */
  async function lock(mine) {
    for (let turn = 0; ; turn++) {
      try {
        const handle = await open(lockFile, 'wx');
        await handle.writeFile(JSON.stringify({ pid: process.pid }));
        await handle.close();
        break;
      } catch (error) {
        if (error.code !== 'EEXIST' || turn === 3) throw error;
        const { pid } = await readFile(lockFile, 'utf8').then(JSON.parse).catch(() => ({}));
        const age = Date.now() - (await stat(lockFile).catch(() => ({ mtimeMs: 0 }))).mtimeMs;
        let alive = Number.isInteger(pid) && pid > 0 && pid !== process.pid;
        if (alive) try { process.kill(pid, 0); } catch (problem) { alive = problem.code === 'EPERM'; }
        // A lock without a number was only just made, or its writer died in that moment.
        if (age < BEAT * 6 && (alive || pid === undefined && age < 2000)) throw new SetupError('Another cs-sim window is already setting up maps. Close it, or wait until it is done.');
        await rm(lockFile, { force: true });
      }
    }
    mine.locked = true;
    mine.beat = setInterval(() => utimes(lockFile, new Date(), new Date()).catch(() => {}), BEAT);
    mine.beat.unref();
    // The lock is ours, so whatever still runs in our tools folder is from a crash, or was started in the moment an earlier job was stopped.
    if (existsSync(toolsFolder)) await endLeftovers(toolsFolder);
  }

  async function saveDone(done) {
    const next = `${doneFile}.new`;
    await writeFile(next, JSON.stringify(done, null, 1), { flush: true });
    // A virus scanner or a backup program may be reading the old one.
    for (let turn = 1; ; turn++) {
      try { return await rename(next, doneFile); } catch (error) { if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || turn === 8) throw error; await pause(50 * turn); }
    }
  }

  const readDone = async () => { const saved = await readFile(doneFile, 'utf8').then(JSON.parse).catch(() => null); return { ...saved, steps: { ...saved?.steps }, maps: { ...saved?.maps } }; };

  /** Deletes what was fetched from Steam when no map it was fetched for is unfinished. What cannot be deleted now is tried again at the next start. */
  async function dropFetched(say = () => {}, always = false) {
    const done = await readDone();
    if (!always && [done.steam, done.fetch].some(kept => kept?.maps.some(code => UNFINISHED.includes(done.maps[code])))) return;
    if (source && existsSync(fetched)) try { await source.remove(fetched); } catch (error) { say(`could not remove ${fetched}: ${error.message}`); return; }
    if (!done.steam && !done.fetch) return;
    delete done.steam;
    delete done.fetch;
    await saveDone(done).catch(() => {});
  }
  /** The same when the app starts, for a run that was cut off just before its end. */
  const tidy = () => tidying ??= run || !existsSync(fetched) ? Promise.resolve() : dropFetched();

  /** Gives up unfinished maps: what was fetched and half made for them goes. What is in the library stays. */
  async function discard() {
    if (run) throw new Error('The maps are being made.');
    const mine = {};
    await (tidying = (async () => {
      try {
        await mkdir(home, { recursive: true });
        await lock(mine);
        const done = await readDone();
        for (const [code, state] of Object.entries(done.maps)) {
          if (state === EXTRAS) done.maps[code] = 'done';
          else if (state === 'building' && !await ours(library, code)) delete done.maps[code];
        }
        await saveDone(done);
        await dropFetched(undefined, true);
        await rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      } finally {
        clearInterval(mine.beat);
        if (mine.locked) await rm(lockFile, { force: true }).catch(() => {});
      }
    })()).finally(() => { tidying = null; });
    change({ phase: 'idle', map: null, label: '', progress: 0, message: '', reason: '', raw: existsSync(fetched), maps: {} });
  }

  /** The steps that still have to run: those without a valid mark, and those whose files are gone although something still needs them. */
  async function openSteps(list, done, keys) {
    const open = new Set();
    for (;;) {
      const before = open.size;
      // What a finished step cleaned away is not missed. When that step has to run again, it is.
      const gone = list.flatMap(step => !open.has(step) && done.steps[step.id]?.key === keys.get(step.id) ? step.cleanup ?? [] : []);
      for (const step of list) {
        // The map itself is whole when only the shared pictures and sounds are missing.
        if (open.has(step) || done.maps[step.map] === EXTRAS) continue;
        const there = await Promise.all(step.outputs.map(async file => await filled(file) || gone.some(folder => inside(folder, file))));
        if (done.steps[step.id]?.key !== keys.get(step.id) || there.includes(false)) open.add(step);
      }
      if (open.size === before) return open;
    }
  }

  /** The steps for these maps, which of them are open, and the key each gets when it is finished. */
  async function survey(done, { game, buildId, maps, tools = NO_TOOLS }) {
    const list = await steps({ game, library, work, scripts, tools, maps });
    // What the steps are and which tools they use is part of the app, not of the scripts.
    const hash = createHash('sha256').update(await scriptsHash(scripts));
    for (const name of ['setup-steps.cjs', 'setup-tools.json']) hash.update(await readFile(path.join(__dirname, name)).catch(() => ''));
    const made = hash.digest('hex');
    // Where things are does not count, only what they are: the portable app unpacks its scripts into another folder each time, and the game may be
    // the installed one or come from Steam.
    const places = [...Object.entries(tools).map(([name, file]) => [file, `<${name}>`]), [scripts, '<scripts>'], [path.resolve(scripts), '<scripts>'], [game, '<game>']].map(([file, name]) => [JSON.stringify(file).slice(1, -1), name]);
    const plain = value => places.reduce((text, [file, name]) => text.replaceAll(file, name), JSON.stringify(value));
    const keysFor = shared => new Map(list.map(step => [step.id, createHash('sha256').update(JSON.stringify([step.id, step.once ? shared : buildId, made, plain(step.commands), step.outputs])).digest('hex')]));
    // The weapons and sounds of the maps that are finished do for a new map too, although the game has been updated since.
    const settled = done.shared?.hash === made ? done.shared.build : buildId;
    let shared = settled, keys = keysFor(shared), left = await openSteps(list, done, keys);
    if (settled !== buildId && [...left].some(step => step.once)) { shared = buildId; keys = keysFor(shared); left = await openSteps(list, done, keys); }
    return { list, keys, left, shared: { hash: made, build: shared } };
  }
  /** Whether the small game folder is there and was made for all of these steps. Another version of the app may read other files. */
  const covers = (kept, left, maps) => kept?.app === version && maps.every(code => kept.maps.includes(code)) && [...left].every(step => kept.steps.includes(step.id)) && existsSync(path.join(fetched, 'game', 'csgo', 'pak01_dir.vpk'));

  /**
   * What is still to do for these maps, without doing any of it: { shared, kept, seconds, fetched }. `shared`: the weapons, players and sounds have to
   * be made too; `kept`: the files of the game were fetched already; `fetched`: { done, total } of a fetch that was stopped, or null.
   */
  async function outlook(maps) {
    const done = await readDone(), kept = done.steam;
    const { left } = await survey(done, { game: fetched, buildId: kept?.buildId ?? done.build ?? '', maps });
    return { shared: [...left].some(step => step.once), kept: covers(kept, left, maps), seconds: [...left].reduce((sum, step) => sum + step.weight, 0),
      fetched: existsSync(fetched) && done.fetch?.total && done.fetch.maps.join() === maps.join() ? { done: done.fetch.done, total: done.fetch.total } : null };
  }

  async function build(mine, { game: chosen, buildId, maps }) {
    const { signal } = mine.control, steam = !chosen, game = chosen ?? fetched;
    if (inside(game, home)) throw new SetupError(`The maps cannot be saved inside the game folder: ${library}`);
    try { await mkdir(work, { recursive: true }); } catch (error) {
      if (error.code === 'ENOSPC') throw diskFull(library, error);
      throw new SetupError(`This folder cannot be written to: ${home}`, error);
    }
    await tidying?.catch(() => {});
    await lock(mine);
    if (statSync(logFile, { throwIfNoEntry: false })?.size > 20 << 20) await rename(logFile, path.join(home, 'setup-before.log')).catch(() => {});
    mine.log = createWriteStream(logFile, { flags: 'a' });
    // A full disk must end the step, not the app.
    mine.log.on('error', () => {});
    const say = text => mine.log.write(`[${new Date().toISOString()}] ${text}\n`);
    say(`start: ${maps.join(', ')}, ${steam ? 'files from Steam' : `game build ${buildId}`}, Windows ${os.release()}, ${gigabytes(os.totalmem())} GB of memory, ${gigabytes(os.freemem())} GB free`);

    const done = await readDone(), wanted = [];
    for (const code of maps) {
      // An installed map is left alone unless this set-up put it there and did not finish.
      const whole = await installed(library, code), half = UNFINISHED.includes(done.maps[code]) && await ours(library, code);
      if (!whole || half) wanted.push(code);
      else {
        say(`${code} is installed already`);
        if (UNFINISHED.includes(done.maps[code])) { done.maps[code] = 'done'; await saveDone(done); }
      }
      if (whole && done.maps[code] !== 'building') change({ maps: { ...now.maps, [code]: 'done' } });
      else if (!whole && done.maps[code] === EXTRAS) done.maps[code] = 'building';
    }
    if (!wanted.length) return;
    // Said now, not after the map is made.
    for (const code of wanted) {
      const folder = await blocking(library, code);
      if (folder) throw new SetupError(`There is already something in this folder, but it is not a complete map: ${folder}. Move the folder somewhere else, then try again.`);
    }

    const missingTools = toolsBytes(toolsFolder);
    const ahead = await outlook(wanted), fromSteam = steam && !ahead.kept;
    const need = await freeBytes(wanted, { ...ahead, steam }) + missingTools * 4;
    const [free, used] = [await diskFree(library), await folderSize(work) + (fromSteam ? await folderSize(fetched) : 0)];
    signal.throwIfAborted();
    if (free + used < need) {
      throw new SetupError(`This needs ${gigabytes(need - used)} GB of free space on drive ${path.parse(path.resolve(library)).root.replace(/\\$/, '')}, but only ${gigabytes(free)} GB are free. Make some room, then try again.`);
    }

    // The weights are seconds on the computer they were measured on. The first steps show how this one compares.
    const speed = { spent: 0, weight: 0, get factor() { return (this.spent + 60) / (this.weight + 60); } };
    const all = (await steps({ game, library, work, scripts, maps: wanted, tools: NO_TOOLS })).reduce((sum, step) => sum + step.weight, 0);
    const toolsWeight = missingTools ? missingTools / 4e6 + 20 : 3;
    const expected = fromSteam ? steamBytes(wanted, ahead) : null;
    const fetchWeight = expected ? expected.download / LINE_SPEED + expected.folder / WRITE_SPEED + 5 : 0;
    const total = toolsWeight + fetchWeight + all;
    let passed = 0;
    const move = (weight, part, left) => change({ progress: Math.max(now.progress, Math.min(1, (passed + weight * part) / total)), secondsLeft: left === null ? null : Math.max(1, Math.round(left)) });

    // Asked first: without Steam's yes there is no need to wait for the tools.
    if (steam) {
      const kept = ahead.kept && done.steam;
      if (!kept) { change({ phase: 'fetching', label: 'Connecting to Steam' }); say('connecting to Steam'); }
      buildId = String(kept ? kept.buildId : (await source.version({ signal })).buildId);
      say(kept ? `the files of game build ${buildId} are here already` : `Steam has game build ${buildId}`);
    }

    const began = Date.now();
    change({ phase: 'tools', label: missingTools ? 'Downloading the tools' : 'Checking the tools' });
    let from = null;
    const tools = await prepareTools({ folder: toolsFolder, signal, onProgress: ({ file, done: have, total: all, doing }) => {
      if (signal.aborted) return;
      const part = all ? have / all : 1;
      from ??= { part, at: Date.now() };
      // Three tools at a time: as long as one is still coming down, that is what it says.
      const label = doing === 'downloading' ? 'Downloading the tools' : doing === 'unpacking' && (part === 1 || now.label !== 'Downloading the tools') ? 'Unpacking the tools' : now.label;
      if (label !== now.label) { say(`${label} (${file})`); change({ label }); }
      const seconds = (Date.now() - from.at) / 1000;
      move(toolsWeight, part * 0.85, seconds > 3 && part > from.part ? seconds / (part - from.part) * (1 - part) + 20 + fetchWeight + ahead.seconds : null);
    } });
    signal.throwIfAborted();
    say(`the tools are ready after ${Math.round((Date.now() - began) / 1000)} s: ${JSON.stringify(tools)}`);
    passed = toolsWeight;

    let found = await survey(done, { game, buildId, maps: wanted, tools });
    // Steam may update the game while its files come. Then they are those of the new version, and other steps may be open.
    for (let turn = 1; steam && found.left.size; turn++) {
      const want = covers(done.steam, found.left, wanted) ? done.steam : { maps: wanted, steps: [...found.left].map(step => step.id) };
      const got = await fetchGame(mine, want, { done, say, move, expected, weight: fetchWeight, after: ahead.seconds });
      if (got) { done.steam = { app: version, buildId: got, maps: want.maps, steps: want.steps }; delete done.fetch; await saveDone(done); }
      if (got === buildId) break;
      if (turn === 3) throw new SetupError('Counter-Strike 2 is being updated right now. Try again later. What did not change is kept.');
      buildId = got ?? String((await source.version({ signal })).buildId);
      say(`the game was updated to build ${buildId}`);
      found = await survey(done, { game, buildId, maps: wanted, tools });
    }
    passed += fetchWeight;
    const { list, keys, left, shared } = found;
    const stamp = await gameStamp(game, wanted);
    for (const step of left) delete done.steps[step.id];
    done.build = buildId;
    await saveDone(done);

    const temp = path.join(work, 'temp');
    const base = toolEnvironment();
    const PATH = Object.entries(base).find(([name]) => name.toLowerCase() === 'path')?.[1] ?? '';
    const env = mergeEnvironment(base, { TEMP: temp, TMP: temp, PATH: `${path.dirname(tools.ffmpeg)};${PATH}`, PYTHONPYCACHEPREFIX: path.join(home, 'pycache') });
    const finishMaps = async () => {
      for (const code of wanted) {
        if (done.maps[code] === 'done' || [...left].some(step => step.map === code)) continue;
        // Shared steps that come later may still belong to the first map, so a map counts only when nothing before the next map is open.
        const lastOwn = list.findLastIndex(step => step.map === code);
        if ([...left].some(step => !step.map && list.indexOf(step) < lastOwn)) continue;
        const state = [...left].some(step => step.once) ? EXTRAS : 'done';
        if (done.maps[code] !== state) { done.maps[code] = state; await saveDone(done); }
        if (now.maps[code] !== 'done') change({ maps: { ...now.maps, [code]: 'done' } });
      }
    };
    const checkGame = async () => {
      const seen = await gameStamp(game, wanted);
      if (seen === stamp) return;
      if (steam) throw new SetupError('The files from Steam were changed or removed while the maps were being made. Try again. What is missing is fetched again.');
      throw new SetupError(seen === null ? 'The Counter-Strike 2 folder cannot be reached any more. Look whether its drive is connected, then try again.'
        : 'Counter-Strike 2 was updated in the meantime. Try again to make the maps from the new version.');
    };

    for (const step of list) {
      // A step that ran again may have cleared away what this one had made.
      if (!left.has(step) && (await openSteps(list, done, keys)).has(step)) { left.add(step); delete done.steps[step.id]; }
      if (!left.has(step)) { say(`${step.id}: done earlier`); passed += step.weight; continue; }
      signal.throwIfAborted();
      await checkGame();
      // What the steps before it left in the work folder is part of what a step counts on.
      const [room, there] = step.freeBytes ? [await diskFree(library), await folderSize(work)] : [0, 0];
      if (room + there < (step.freeBytes ?? 0)) throw new SetupError(`"${step.label}" needs ${gigabytes(step.freeBytes - there)} GB of free space, but only ${gigabytes(room)} GB are free. Make some room, then try again.`);
      const low = step.heavy && os.freemem() < 2.5 * GB;
      change({ phase: 'building', map: step.map ?? null, label: step.label, message: low ? 'Little memory is free. Closing other programs makes this faster.' : '',
        maps: step.map && now.maps[step.map] === 'waiting' ? { ...now.maps, [step.map]: 'building' } : now.maps });
      say(`${step.id}: ${step.label}`);
      // From here on the map in the library is ours, whole or not.
      if (step.map && done.maps[step.map] !== 'building') { done.maps[step.map] = 'building'; await saveDone(done); }
      const at = Date.now();
      const show = () => {
        const spent = (Date.now() - at) / 1000, expected = step.weight * speed.factor;
        const after = [...left].reduce((sum, other) => other === step ? sum : sum + other.weight, 0) * speed.factor;
        const part = guess(spent, expected);
        move(step.weight, part, expected * (1 - part) + after);
      };
      show();
      mine.clock = setInterval(show, tick);
      try {
        await rm(temp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
        await mkdir(temp, { recursive: true });
        // Files of an earlier try must not pass for this one's.
        for (const file of step.outputs) if (inside(work, file)) await rm(file, { force: true });
        let output = '', code = 0, command;
        for (command of step.commands) {
          ({ code, output } = await runCommand(mine, command, { env, tools, say }));
          signal.throwIfAborted();
          // A part that may be left out is left out for good, so a full disk or too little memory is no reason for that.
          if (code !== 0 && (!command.allowFail || FULL.test(output) || outOfMemory(output, code))) break;
          code = 0;
        }
        const lost = [];
        for (const file of step.outputs) if (!await filled(file)) lost.push(file);
        if (code !== 0 || lost.length) {
          if (lost.length) say(`${step.id}: not there: ${lost.join(', ')}`);
          await checkGame();
          if (FULL.test(output) || await diskFree(library) < 200 << 20) throw diskFull(library);
          throw new SetupError(knownFailure(output, code, command, steam) ?? `"${step.label}" did not work. Try again. If it fails again, the log says why.`);
        }
      } finally { clearInterval(mine.clock); }
      const seconds = (Date.now() - at) / 1000;
      say(`${step.id}: finished in ${seconds.toFixed(1)} s, expected ${step.weight}`);
      speed.spent += seconds;
      speed.weight += step.weight;
      passed += step.weight;
      left.delete(step);
      done.steps[step.id] = { key: keys.get(step.id), seconds: Math.round(seconds) };
      await saveDone(done);
      for (const folder of step.cleanup ?? []) {
        if (inside(work, folder)) await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(error => say(`could not remove ${folder}: ${error.message}`));
      }
      await finishMaps();
    }
    await finishMaps();
    if (list.some(step => step.once)) { done.shared = shared; await saveDone(done); }
    // The portable app has its scripts in another folder each time, so what Python keeps of them would pile up.
    for (const folder of [temp, path.join(home, 'pycache')]) await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }

  /** Fetches the files these steps read into <library>/setup/steam. Answers the build they are of, or null when the game was updated on the way. */
  async function fetchGame(mine, { maps, steps: wanted }, { done, say, move, expected, weight, after }) {
    const { signal } = mine.control, groups = needs({ maps, library, steps: wanted });
    // Known as begun before the first byte, so that a later start of the app goes on with it and does not take the files for left behind.
    const before = { maps: { ...done.maps }, steam: done.steam, fetch: done.fetch };
    for (const code of maps) if (!UNFINISHED.includes(done.maps[code])) done.maps[code] = 'building';
    // The folder is made for these maps now, so what it held for others does not count any more.
    if (done.fetch?.maps.join() !== maps.join()) done.fetch = { maps, done: 0, total: 0 };
    delete done.steam;
    await saveDone(done);
    let from = null, phase = '', last = { done: 0, total: 0 };
    const began = Date.now(), guessed = expected ?? { download: 0, folder: 0 }, share = weight ? 5 / weight : 0, writing = weight ? guessed.folder / WRITE_SPEED / weight : 0.2;
    const onProgress = next => {
      if (signal.aborted) return;
      if (next.phase !== phase) { phase = next.phase; from = null; say(`from Steam: ${phase}`); }
      if (phase === 'connecting') return change({ phase: 'fetching', label: 'Connecting to Steam', bytes: null });
      from ??= { done: next.done, at: Date.now() };
      const looking = phase === 'looking', full = looking ? Math.max(next.total, guessed.download) : next.total;
      const seconds = (Date.now() - from.at) / 1000, came = next.done - from.done;
      const rest = seconds > 3 && came > 0 ? seconds / came * (full - next.done) : null, part = full ? Math.min(1, next.done / full) : 1;
      if (phase === 'writing') {
        change({ phase: 'fetching', label: 'Putting the files together', bytes: null });
        return move(weight, 1 - writing * (1 - part), (rest ?? guessed.folder / WRITE_SPEED * (1 - part)) + after);
      }
      last = { done: next.done, total: next.total };
      change({ phase: 'fetching', label: 'Downloading from Steam', bytes: { done: next.done, total: looking ? null : next.total } });
      move(weight, share + (1 - writing - share) * part, rest === null ? null : rest + guessed.folder / WRITE_SPEED + after);
    };
    const onPlan = async plan => {
      const free = await diskFree(library);
      say(`from Steam: ${plan.files} files, ${plan.downloadBytes} bytes, ${plan.haveBytes} of them are here already`);
      if (plan.missing.length) say(`not in this version of the game: ${plan.missing.join(', ')}`);
      if (free < plan.diskBytes) throw Object.assign(new SetupError(`The files from Steam need ${gigabytes(plan.diskBytes)} GB of free space, but only ${gigabytes(free)} GB are free. Make some room, then try again.`), { reason: 'disk-full' });
    };
    try {
      const { buildId, files, bytes } = await source.fetch({ folder: fetched, groups, signal, onProgress, onPlan });
      say(`from Steam: ${files} files, ${bytes} bytes, game build ${buildId}, after ${Math.round((Date.now() - began) / 1000)} s`);
      change({ bytes: null });
      return String(buildId);
    } catch (error) {
      if (last.done) done.fetch = { maps, ...last };
      // Nothing came, so all is as it was before.
      else Object.assign(done, before);
      await saveDone(done).catch(() => {});
      if (error.reason !== 'game-changed' || signal.aborted) throw error;
      return null;
    }
  }

  /** Runs one command to its end: { code, output } with the last part of what it wrote. */
  async function runCommand(mine, command, { env, tools, say }) {
    const program = command.program === 'node' ? node : tools[command.program];
    if (!program) throw new Error(`Unknown program: ${command.program}`);
    const cwd = command.cwd ?? work;
    await mkdir(cwd, { recursive: true });
    if (command.stdout) await mkdir(path.dirname(command.stdout), { recursive: true });
    mine.control.signal.throwIfAborted();
    say(`> ${command.program} ${command.args.map(arg => /[\s"]/.test(arg) ? JSON.stringify(arg) : arg).join(' ')}`);
    const file = command.stdout ? openSync(command.stdout, 'w') : null;
    const own = mergeEnvironment(env, { ...(command.program === 'node' ? { ELECTRON_RUN_AS_NODE: '1' } : {}), ...command.env });
    try {
      return await new Promise((resolve, reject) => {
        const notStarted = error => reject(command.program === 'node' ? error : blocked({ python: 'Python', s2v: 'Source 2 Viewer' }[command.program] ?? command.program, toolsFolder, error));
        let child;
        try { child = spawn(program, command.args, { cwd, env: own, shell: false, windowsHide: true, stdio: ['ignore', file ?? 'pipe', 'pipe'] }); } catch (error) { return notStarted(error); }
        mine.child = child;
        // What it starts itself gets the same priority from Windows.
        if (child.pid) try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it has ended already */ }
        let tail = Buffer.alloc(0);
        const take = chunk => {
          mine.log.write(chunk);
          tail = Buffer.concat([tail, chunk]);
          if (tail.length > TAIL * 2) tail = tail.subarray(-TAIL);
        };
        child.stdout?.on('data', take);
        child.stderr?.on('data', take);
        child.on('error', error => { mine.child = null; notStarted(error); });
        const ended = (code, signal) => {
          clearTimeout(wait);
          if (mine.child === child && code !== 0) say(`exit code ${code ?? signal}`);
          mine.child = null;
          resolve({ code: code ?? 1, output: tail.toString('utf8') });
        };
        let wait;
        child.on('close', ended);
        // Something it started may live on and keep the pipe open. That must not hold up the job.
        child.on('exit', (code, signal) => { wait = setTimeout(ended, 5000, code, signal); });
      });
    } finally { if (file !== null) closeSync(file); }
  }

  /** Stops the job. Resolves when nothing of it runs any more. */
  async function cancel() {
    const mine = run;
    if (!mine) return;
    mine.control.abort();
    if (mine.child?.pid) await new Promise(resolve => child_process.execFile(...treeKill(mine.child.pid), () => resolve()));
    // If the program outlived that, its own handle still can end it.
    mine.child?.kill?.();
    await mine.over;
  }

  /** The same for the moment the app quits: done when it returns, without waiting for anything. */
  function stopSync() {
    if (!run) return;
    run.control.abort();
    if (run.child?.pid) child_process.spawnSync(...treeKill(run.child.pid));
    if (run.locked) try { rmSync(lockFile, { force: true }); } catch { /* the next start sees that it is old */ }
  }

  return { start, cancel, discard, outlook, state, stopSync, tidy };
}

/** Changes when Steam changes the game. null when the folder is gone. */
async function gameStamp(game, maps) {
  const files = ['pak01_dir.vpk', ...maps.map(code => `maps/${code}.vpk`)].map(name => stat(path.join(game, 'game', 'csgo', name)).then(info => `${info.size}-${info.mtimeMs}`, () => 'gone'));
  const found = await Promise.all(files);
  return found.every(entry => entry === 'gone') ? null : found.join(' ');
}

module.exports = { createSetupJob, folderSize, knownFailure, scriptsHash };

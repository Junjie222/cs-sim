// Runs the steps of setup-steps.cjs one after another: gets the tools ready, fetches the files of the game from Steam when it is not installed,
// starts each step as a child process, tells how far it is, and remembers what is finished so that a later start goes on from there.
// Everything it keeps is in <library>/setup:
//   tools/         the prepared tools          work/       scratch files of the steps        steam/      the fetched files of the game
//   setup.log      all output                  done.json   the finished steps and maps,      lock.json   the running job
//                                                          the maps that wait and the weapons that are begun
// Maps are made one after the other, each from its own files: with several from Steam, those of one are fetched, used and deleted before the next.
// steam/ goes when no map and no weapon needs it any more. Finished steps still count then, and also when it is made again from the same version of the game.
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
/** What a map is called in the lobby. */
const nameOf = code => require('./setup-steps.cjs').SETUP_MAPS.find(map => map.code === code)?.name ?? code;
const gunName = slot => require('./setup-steps.cjs').LATER_WEAPONS.find(row => row.slot === slot)?.name ?? `Weapon ${slot}`;
const listed = names => names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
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
 * `blocking` its mapInTheWay, `weaponsIn` its laterInstalled, `takes` its takesWeapons, `node` the program that runs Node scripts. `source` is createSteamSource() of steam-source.cjs and `needs` the
 * setupNeeds of setup-needs.cjs; without them only an installed game can be used.
 * onState gets the state() whenever it changes, about once a second while something runs:
 *   phase        'idle', 'tools', 'fetching' (from Steam), 'building', 'done', 'cancelled' or 'failed'
 *   reason       with 'failed': what the panel can go by, for example 'steam-refused'
 *   steam        whether the files of the game come from Steam
 *   bytes        while they come: { done, total }, the total null as long as it still grows
 *   raw          whether fetched files of the game are kept for the next start
 *   maps         { code: 'waiting', 'building', 'done' or 'failed' }. One that fails is left out and the others are made. When only one fails and none
 *                comes after it, it stays 'building', and what is finished of it is kept
 *   weapons      { slot: 'waiting', 'building', 'done' or 'failed' }. One that fails is left out, the others are made
 *   held         a weapon waits until the player is back in the lobby
 *   extras       the pictures and sounds all maps share are being made
 */
function createSetupJob({ library, scripts, node = process.execPath, steps, prepareTools, source = null, needs = null, freeBytes = () => 0, steamBytes = () => ({ download: 0, folder: 0 }), spawn = child_process.spawn, onState = () => {},
  installed = (...args) => require('./setup-steps.cjs').mapInstalled(...args), ours = (...args) => require('./setup-steps.cjs').madeBySetup(...args),
  blocking = (...args) => require('./setup-steps.cjs').mapInTheWay(...args), weaponsIn = (...args) => require('./setup-steps.cjs').laterInstalled(...args), takes = (...args) => require('./setup-steps.cjs').takesWeapons(...args), toolsBytes = toolsSize, diskFree = freeOn, tick = 1000 }) {
  const home = path.join(library, 'setup');
  const work = path.join(home, 'work'), toolsFolder = path.join(home, 'tools'), logFile = path.join(home, 'setup.log');
  const doneFile = path.join(home, 'done.json'), lockFile = path.join(home, 'lock.json'), fetched = path.join(home, 'steam');
  let now = { phase: 'idle', map: null, label: '', progress: 0, secondsLeft: null, message: '', reason: '', log: existsSync(logFile) ? logFile : '', steam: false, bytes: null, raw: false, held: false, extras: false, maps: {}, weapons: {} };
  let run = null, tidying = null;
  // Whether a round is played, or a take is open: anything but the lobby.
  let playing = false, wake = () => {};

  const state = () => ({ ...now, maps: { ...now.maps }, weapons: { ...now.weapons } });
  function change(next) {
    now = { ...now, ...next };
    onState(state());
  }

  const setWeapon = (slot, step) => change({ weapons: { ...now.weapons, [slot]: step } });

  /** Makes the maps, then the weapons, from the game in the folder `game`, or without one from files it fetches from Steam. */
  async function start({ game = null, buildId, maps = [], weapons = [] }) {
    if (run) throw new Error('The maps are being made already.');
    if (!game && !(source && needs)) throw new Error('Fetching from Steam is not available.');
    const mine = run = { control: new AbortController(), child: null, log: null, queue: [], more: [], several: maps.length > 1, done: null, step: null, note: '', passed: 0, later: null, speed: { spent: 0, weight: 0 } };
    process.once('exit', stopSync);
    // Set at once, so that nothing can start a second time while the disk is looked at.
    change({ phase: 'tools', map: null, label: 'Getting ready', progress: 0, secondsLeft: null, message: '', reason: '', log: logFile, steam: !game, bytes: null, raw: false, held: false, extras: false, maps: Object.fromEntries(maps.map(code => [code, 'waiting'])),
      weapons: Object.fromEntries(weapons.map(slot => [slot, 'waiting'])) });
    let end;
    mine.over = new Promise(resolve => { end = resolve; });
    let last;
    try {
      const lost = [];
      mine.queue.unshift(...entries(inOrder(await readDone(), maps), weapons));
      for (let next; next = mine.queue.shift() ?? (mine.more.length ? { maps: [], weapons: mine.more.splice(0) } : null);) {
        // Weapons that were added on the way are a work of their own.
        if (mine.begun) change({ phase: 'tools', map: null, label: 'Getting ready', extras: false, ...(!next.maps.length && { progress: mine.passed = 0, secondsLeft: null }) });
        mine.begun = true;
        try { await build(mine, { game, buildId: String(buildId ?? ''), ...next }); }
        catch (error) {
          if (!error.ofMap || mine.control.signal.aborted) throw error;
          // The trouble of this one map. The others are made, and what is left of this one makes room for them.
          const [code] = next.maps;
          if (next.weapons.length && await takes(library)) mine.queue.push({ maps: [], weapons: next.weapons });
          lost.push({ code, error });
          if (!mine.queue.length && !mine.more.length && lost.length === 1) throw error;
          mine.log.write(`\n${error.stack}\n[${new Date().toISOString()}] ${code}: left out\n`);
          change({ maps: { ...now.maps, [code]: 'failed' } });
          for (const step of await steps({ game: fetched, library, work, scripts, tools: NO_TOOLS, maps: [code], weapons: [] })) if (step.map === code) await tidyUp(step);
          await dropFetched(undefined, true);
        }
        // What came for this map is not kept for the time the next one takes.
        if (!game && next.maps.length && mine.queue.length) await dropFetched();
      }
      mine.closed = true;
      const of = state => Object.keys(now.weapons).filter(slot => now.weapons[slot] === state).map(slot => gunName(Number(slot))), missed = of('failed');
      const text = missed.length ? `${listed(missed)} could not be made. ${mine.note || 'The log says why.'}` : '';
      const without = lost.filter(({ code }) => now.maps[code] === 'failed');
      if (without.length) {
        const [why, ...others] = new Set(without.map(({ error }) => error.message));
        const told = without.length === 1 ? why : `${listed(without.map(({ code }) => nameOf(code)))} could not be made. ${others.length ? 'The log says why.' : why}`;
        last = { phase: 'failed', map: null, secondsLeft: null, bytes: null, reason: '', message: [told, text].filter(Boolean).join(' ') };
      }
      else if (missed.length && !of('done').length && !Object.values(now.maps).includes('done')) last = { phase: 'failed', secondsLeft: null, bytes: null, reason: '', message: text };
      else last = { phase: 'done', map: null, label: '', progress: 1, secondsLeft: 0, message: text || (Object.keys(now.maps).length > 1 ? 'The maps are ready.' : maps.length ? 'The map is ready.' : 'The weapons are ready.') };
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
      mine.closed = true;
      clearInterval(mine.beat);
      clearInterval(mine.clock);
      process.removeListener('exit', stopSync);
      // Those that were added on the way are remembered too.
      const waiting = mine.several ? Object.keys(now.maps).filter(code => ['waiting', 'building'].includes(now.maps[code])) : [];
      if (mine.locked && mine.done && (mine.more.length || mine.done.waiting.join() !== waiting.join())) { mine.done.waiting = waiting; await saveDone(mine.done).catch(() => {}); }
      if (mine.locked) await dropFetched(text => mine.log?.write(`${text}\n`));
      Object.assign(last, { raw: existsSync(fetched), held: false, extras: false });
      if (mine.log) await new Promise(resolve => { mine.log.end(`\n[${new Date().toISOString()}] ${last?.phase}\n`, resolve); mine.log.once('error', resolve); });
      if (mine.locked) await rm(lockFile, { force: true }).catch(() => {});
      run = null;
      end();
    }
    change(last);
    return state();
  }

  /** More weapons and maps for the running job: they come after what it is making. False when none runs, then start() is right. */
  async function add(slots, codes = []) {
    if (run?.closed) await run.over;
    if (!run || run.control.signal.aborted) return false;
    const mine = run, open = step => !['waiting', 'building', 'done'].includes(step);
    const fresh = slots.filter(slot => open(now.weapons[slot])), maps = codes.filter(code => open(now.maps[code]));
    mine.more.push(...fresh);
    mine.queue.push(...entries(maps, []));
    if (maps.length) mine.several = true;
    // Written down with the next step that ends, or when the job does.
    if (mine.done) {
      mine.done.weapons = [...new Set([...mine.done.weapons, ...fresh])];
      mine.done.waiting = [...new Set([...mine.done.waiting, ...maps])];
    }
    change({ maps: { ...now.maps, ...Object.fromEntries(maps.map(code => [code, 'waiting'])) }, weapons: { ...now.weapons, ...Object.fromEntries(fresh.map(slot => [slot, 'waiting'])) } });
    if (maps.length && mine.done) await weigh(mine);
    return true;
  }

  /** One map after the other: { maps: [code], weapons }. The weapons come with the last one. */
  const entries = (maps, weapons) => maps.length ? maps.map((code, index) => ({ maps: [code], weapons: index === maps.length - 1 ? weapons : [] })) : weapons.length ? [{ maps: [], weapons }] : [];
  /** The maps as they are made: the one that files were fetched for already comes first. */
  const inOrder = (done, maps) => { const mine = done.steam?.maps ?? done.fetch?.maps ?? []; return [...maps.filter(code => mine.includes(code)), ...maps.filter(code => !mine.includes(code))]; };
  /** Whether a map still has to be made: { whole, open }. An installed one is left alone unless this set-up put it there and did not finish. */
  async function look(done, code) {
    const whole = await installed(library, code);
    return { whole, open: !whole || UNFINISHED.includes(done.maps[code]) && await ours(library, code) };
  }
  const fetchSeconds = ({ download, folder }) => download / LINE_SPEED + folder / WRITE_SPEED + 5;
  /** What the maps after this one take: { steps, fetch } in seconds, as measured. */
  async function weigh(mine) {
    const later = { steps: 0, fetch: 0 };
    for (const { maps, weapons } of [...mine.queue]) {
      if (maps.length && !(await look(mine.done, maps[0])).open) continue;
      later.steps += (await steps({ game: fetched, library, work, scripts, tools: NO_TOOLS, maps, weapons })).reduce((sum, step) => step.once ? sum : sum + step.weight, 0);
      if (now.steam) later.fetch += fetchSeconds(steamBytes(maps, { shared: false, weapons }));
    }
    mine.later = later;
  }

  /**
   * Told when the player leaves the lobby and when they are back. Weapons are made in the lobby only: reading one from the game takes all cores and
   * up to a gigabyte for a while, and a map that is open does not see it anyway. What is being made is stopped and begun again later. A download goes
   * on, and so does a map, as the panel says before it starts.
   */
  function hold(on) {
    playing = on;
    if (!on) wake();
    // Kept with the run: they may be back in the lobby before the program is gone, and it did not fail.
    else if (run?.step?.weapon && run.child) { run.broken = true; end(run.child); }
  }
  async function lobby(mine, step) {
    if (!playing) return;
    const back = new Promise(resolve => { wake = resolve; mine.control.signal.addEventListener('abort', resolve, { once: true }); });
    change({ phase: 'building', map: null, label: step.label, secondsLeft: null, message: '', held: true, weapons: { ...now.weapons, [step.weapon]: 'waiting' } });
    await back;
    change({ held: false });
  }

  /** Holds the setup folder for this run. A lock whose program is gone, or that was not renewed for a minute, is from a crash. */
  async function lock(mine) {
    if (mine.locked) return;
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

  const readDone = async () => { const saved = await readFile(doneFile, 'utf8').then(JSON.parse).catch(() => null); return { ...saved, steps: { ...saved?.steps }, maps: { ...saved?.maps }, weapons: [...saved?.weapons ?? []], waiting: [...saved?.waiting ?? []] }; };

  /** Whether something was fetched for just these maps and weapons. */
  const isFor = (kept, maps, weapons) => kept?.maps.join() === maps.join() && (kept.weapons ?? []).join() === weapons.join();
  /** Deletes what was fetched from Steam when nothing it was fetched for is unfinished. What cannot be deleted now is tried again at the next start. */
  async function dropFetched(say = () => {}, always = false) {
    const done = await readDone();
    if (!always && [done.steam, done.fetch].some(kept => kept?.maps.some(code => UNFINISHED.includes(done.maps[code])) || kept?.weapons?.some(slot => done.weapons.includes(slot)))) return;
    if (source && existsSync(fetched)) try { await source.remove(fetched); } catch (error) { say(`could not remove ${fetched}: ${error.message}`); return; }
    if (!done.steam && !done.fetch) return;
    delete done.steam;
    delete done.fetch;
    await saveDone(done).catch(() => {});
  }
  const tidyUp = async (step, say = () => {}) => {
    for (const folder of step.cleanup ?? []) {
      if (inside(work, folder)) await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(error => say(`could not remove ${folder}: ${error.message}`));
    }
  };
  /** The same when the app starts, for a run that was cut off just before its end: a weapon that is in the library by then is not begun any more. */
  const tidy = () => tidying ??= run ? Promise.resolve() : (async () => {
    const done = await readDone(), there = done.weapons.length ? await weaponsIn(library) : [], made = done.weapons.filter(slot => there.includes(slot));
    // Unless another window is at it.
    if (made.length && Date.now() - (statSync(lockFile, { throwIfNoEntry: false })?.mtimeMs ?? 0) > BEAT * 6) {
      for (const step of await steps({ game: fetched, library, work, scripts, tools: NO_TOOLS, maps: [], weapons: made })) await tidyUp(step);
      done.weapons = done.weapons.filter(slot => !made.includes(slot));
      await saveDone(done);
    }
    if (existsSync(fetched)) await dropFetched();
  })();

  /** Gives up unfinished maps and weapons: what was fetched and half made for them goes. What is in the library stays. */
  async function discard() {
    if (run) throw new Error('Something is being made.');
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
        done.weapons = [];
        done.waiting = [];
        await saveDone(done);
        await dropFetched(undefined, true);
        // The notes of finished pictures and sounds lie beside the scratch folders. Without them the next map would make those again.
        for (const entry of await readdir(work, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) await rm(path.join(work, entry.name), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      } finally {
        clearInterval(mine.beat);
        if (mine.locked) await rm(lockFile, { force: true }).catch(() => {});
      }
    })()).finally(() => { tidying = null; });
    change({ phase: 'idle', map: null, label: '', progress: 0, message: '', reason: '', raw: existsSync(fetched), maps: {}, weapons: {} });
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

  /** The steps for these maps and weapons, which of them are open, and the key each gets when it is finished. */
  async function survey(done, { game, buildId, maps, weapons = [], tools = NO_TOOLS }) {
    const list = await steps({ game, library, work, scripts, tools, maps, weapons });
    // What the steps are and which tools they use is part of the app, not of the scripts.
    const hash = createHash('sha256').update(await scriptsHash(scripts));
    for (const name of ['setup-steps.cjs', 'setup-tools.json']) hash.update(await readFile(path.join(__dirname, name)).catch(() => ''));
    const made = hash.digest('hex');
    // Where things are does not count, only what they are: the portable app unpacks its scripts into another folder each time, and the game may be
    // the installed one or come from Steam.
    const places = [...Object.entries(tools).map(([name, file]) => [file, `<${name}>`]), [scripts, '<scripts>'], [path.resolve(scripts), '<scripts>'], [game, '<game>']].map(([file, name]) => [JSON.stringify(file).slice(1, -1), name]);
    const plain = value => places.reduce((text, [file, name]) => text.replaceAll(file, name), JSON.stringify(value));
    // Which map lends its weapons to a shared step does not count either, or every new map would have it made again.
    const words = step => step.any ? plain(step.commands).replaceAll(JSON.stringify(step.any), '"<map>"') : plain(step.commands);
    const keysFor = shared => new Map(list.map(step => [step.id, createHash('sha256').update(JSON.stringify([step.id, step.once ? shared : buildId, made, words(step), step.outputs])).digest('hex')]));
    // The weapons and sounds of the maps that are finished do for a new map too, although the game has been updated since.
    const settled = done.shared?.hash === made ? done.shared.build : buildId;
    let shared = settled, keys = keysFor(shared), left = await openSteps(list, done, keys);
    if (settled !== buildId && [...left].some(step => step.once)) { shared = buildId; keys = keysFor(shared); left = await openSteps(list, done, keys); }
    return { list, keys, left, shared: { hash: made, build: shared } };
  }
  /** Whether the small game folder is there and was made for all of these steps. Another version of the app may read other files. */
  const covers = (kept, left, maps) => kept?.app === version && maps.every(code => kept.maps.includes(code)) && [...left].every(step => kept.steps.includes(step.id)) && existsSync(path.join(fetched, 'game', 'csgo', 'pak01_dir.vpk'));

  /**
   * What is still to do for these maps and weapons, without doing any of it: { shared, kept, rest, seconds, fetched, own }. `shared`: the weapons, players and sounds have
   * to be made too; `kept`: the files of the game were fetched already, those of the first map when there are several, and `rest` are the maps they are
   * not for; `fetched`: { done, total } of a fetch that was stopped, or null; `own`: what lies in steam/ is for these maps. What was fetched for others
   * makes no room and is no start for them.
   */
  async function outlook(maps, weapons = []) {
    const done = await readDone(), kept = done.steam;
    const { left } = await survey(done, { game: fetched, buildId: kept?.buildId ?? done.build ?? '', maps, weapons });
    // They are fetched one after the other.
    const [first = { maps: [], weapons }, ...others] = entries(inOrder(done, maps), weapons), own = isFor(done.fetch, first.maps, first.weapons);
    const ofFirst = others.length ? [...left].filter(step => !step.map && !step.weapon || first.maps.includes(step.map)) : left, here = covers(kept, ofFirst, first.maps);
    return { shared: [...left].some(step => step.once), kept: here, rest: others.flatMap(next => next.maps), seconds: [...left].reduce((sum, step) => sum + step.weight, 0),
      fetched: existsSync(fetched) && own && done.fetch.total ? { done: done.fetch.done, total: done.fetch.total } : null, own: own || Boolean(kept) && first.maps.every(code => kept.maps.includes(code)) && first.weapons.every(slot => kept.weapons?.includes(slot)) };
  }

  async function build(mine, { game: chosen, buildId, maps, weapons }) {
    const { signal } = mine.control, steam = !chosen, game = chosen ?? fetched;
    if (inside(game, home)) throw new SetupError(`The maps cannot be saved inside the game folder: ${library}`);
    try { await mkdir(work, { recursive: true }); } catch (error) {
      if (error.code === 'ENOSPC') throw diskFull(library, error);
      throw new SetupError(`This folder cannot be written to: ${home}`, error);
    }
    await tidying?.catch(() => {});
    await lock(mine);
    if (!mine.log && statSync(logFile, { throwIfNoEntry: false })?.size > 20 << 20) await rename(logFile, path.join(home, 'setup-before.log')).catch(() => {});
    if (!mine.log) {
      mine.log = createWriteStream(logFile, { flags: 'a' });
      // A full disk must end the step, not the app.
      mine.log.on('error', () => {});
    }
    const say = text => mine.log.write(`[${new Date().toISOString()}] ${text}\n`);
    say(`start: ${[...maps, ...weapons.map(gunName)].join(', ')}, ${steam ? 'files from Steam' : `game build ${buildId}`}, Windows ${os.release()}, ${gigabytes(os.totalmem())} GB of memory, ${gigabytes(os.freemem())} GB free`);

    const first = !mine.done, done = mine.done = await readDone(), wanted = [];
    // Remembered before anything is made, so that a later start of the app knows of all of them.
    const waiting = mine.several ? [...maps, ...mine.queue.flatMap(next => next.maps)] : [];
    if (maps.length && done.waiting.join() !== waiting.join()) { done.waiting = waiting; await saveDone(done); }
    for (const code of maps) {
      const { whole, open } = await look(done, code);
      if (open) wanted.push(code);
      else {
        say(`${code} is installed already`);
        if (UNFINISHED.includes(done.maps[code])) { done.maps[code] = 'done'; await saveDone(done); }
      }
      if (whole && done.maps[code] !== 'building') change({ maps: { ...now.maps, [code]: 'done' } });
      else if (!whole && done.maps[code] === EXTRAS) done.maps[code] = 'building';
    }
    const there = weapons.length ? await weaponsIn(library) : [], guns = weapons.filter(slot => !there.includes(slot));
    // A gun that is made, or that failed, is not begun any more.
    const ended = (slot, state) => { done.weapons = done.weapons.filter(other => other !== slot); setWeapon(slot, state); };
    if (guns.length < weapons.length) {
      // A run that was cut off just before its end may have left its scratch files.
      for (const step of await steps({ game, library, work, scripts, tools: NO_TOOLS, maps: [], weapons: weapons.filter(slot => there.includes(slot)) })) { ended(step.weapon, 'done'); await tidyUp(step, say); }
      await saveDone(done);
    }
    if (!wanted.length && !guns.length) return;
    if (!wanted.length && !await takes(library)) throw new SetupError('Weapons can be added when cs-sim has made a map. Set up a map first.');
    // Said now, not after the first map is made: what is in the way of any of them, and the room for all of them.
    const all = [...wanted];
    if (first) for (const code of mine.queue.flatMap(next => next.maps)) if ((await look(done, code)).open) all.push(code);
    for (const code of all) {
      const folder = await blocking(library, code);
      if (folder) throw new SetupError(`There is already something in this folder, but it is not a complete map: ${folder}. Move the folder somewhere else, then try again.`);
    }

    const missingTools = toolsBytes(toolsFolder);
    const ahead = await outlook(wanted, guns), fromSteam = steam && !ahead.kept;
    const need = await freeBytes(all, { ...ahead, steam, weapons: guns }) + missingTools * 4;
    const [free, used] = [await diskFree(library), await folderSize(work) + (fromSteam && ahead.own ? await folderSize(fetched) : 0)];
    signal.throwIfAborted();
    if (free + used < need) {
      throw new SetupError(`This needs ${gigabytes(need - used)} GB of free space on drive ${path.parse(path.resolve(library)).root.replace(/\\$/, '')}, but only ${gigabytes(free)} GB are free. Make some room, then try again.`);
    }

    // The weights are seconds on the computer they were measured on. The first steps show how this one compares.
    const speed = { get factor() { return (mine.speed.spent + 60) / (mine.speed.weight + 60); } };
    const making = (await steps({ game, library, work, scripts, maps: wanted, weapons: guns, tools: NO_TOOLS })).reduce((sum, step) => sum + step.weight, 0);
    const toolsWeight = missingTools ? missingTools / 4e6 + 20 : 3;
    const expected = fromSteam ? steamBytes(wanted, { ...ahead, weapons: guns }) : null;
    const fetchWeight = expected ? fetchSeconds(expected) : 0;
    const total = toolsWeight + fetchWeight + making, before = mine.passed;
    let passed = 0;
    await weigh(mine);
    const move = (weight, part, left) => {
      const { steps: more, fetch } = mine.later;
      change({ progress: Math.max(now.progress, Math.min(1, (before + passed + weight * part) / (before + total + more + fetch))), secondsLeft: left === null ? null : Math.max(1, Math.round(left + more * speed.factor + fetch)) });
    };
    mine.passed += total;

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

    let found = await survey(done, { game, buildId, maps: wanted, weapons: guns, tools });
    // Steam may update the game while its files come. Then they are those of the new version, and other steps may be open.
    for (let turn = 1; steam && found.left.size; turn++) {
      const want = covers(done.steam, found.left, wanted) ? done.steam : { maps: wanted, weapons: guns, steps: [...found.left].map(step => step.id) };
      const got = await fetchGame(mine, want, { done, say, move, expected, weight: fetchWeight, after: ahead.seconds, open: [...wanted, ...guns] });
      if (got) { done.steam = { app: version, buildId: got, maps: want.maps, weapons: want.weapons, steps: want.steps }; delete done.fetch; await saveDone(done); }
      if (got === buildId) break;
      if (turn === 3) throw new SetupError('Counter-Strike 2 is being updated right now. Try again later. What did not change is kept.');
      buildId = got ?? String((await source.version({ signal })).buildId);
      say(`the game was updated to build ${buildId}`);
      found = await survey(done, { game, buildId, maps: wanted, weapons: guns, tools });
    }
    passed += fetchWeight;
    const { list, keys, left, shared } = found;
    const stamp = await gameStamp(game, wanted), whole = await gameStamp(game, []);
    // Between two maps too: the later ones would be taken for those of the version it began with.
    if (!steam && whole !== (mine.stamp ??= whole)) throw new SetupError('Counter-Strike 2 was updated in the meantime. Try again to go on with the new version.');
    for (const step of left) delete done.steps[step.id];
    done.build = buildId;
    done.weapons = [...new Set([...done.weapons, ...guns])];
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
      // The shared pictures and sounds an earlier map was left without are there now too.
      const waiting = Object.keys(done.maps).filter(code => done.maps[code] === EXTRAS && !wanted.includes(code));
      if (!waiting.length || !list.some(step => step.once) || [...left].some(step => step.once)) return;
      for (const code of waiting) done.maps[code] = 'done';
      await saveDone(done);
    };
    const checkGame = async () => {
      const seen = await gameStamp(game, wanted);
      if (seen === stamp) return;
      if (steam) throw new SetupError('The files from Steam were changed or removed in the meantime. Try again. What is missing is fetched again.');
      throw new SetupError(seen === null ? 'The Counter-Strike 2 folder cannot be reached any more. Look whether its drive is connected, then try again.'
        : 'Counter-Strike 2 was updated in the meantime. Try again to go on with the new version.');
    };

    /** Runs the commands of a step: { seconds }, { again } when the player began to play, or { lost, why } for a weapon that does not work out. */
    const attempt = async step => {
      await checkGame();
      // What the steps before it left in the work folder is part of what a step counts on.
      const [room, there] = step.freeBytes ? [await diskFree(library), await folderSize(work)] : [0, 0];
      if (room + there < (step.freeBytes ?? 0)) throw new SetupError(`"${step.label}" needs ${gigabytes(step.freeBytes - there)} GB of free space, but only ${gigabytes(room)} GB are free. Make some room, then try again.`);
      const low = step.heavy && os.freemem() < 2.5 * GB;
      change({ phase: 'building', map: step.map ?? null, extras: Boolean(step.once) && Object.values(now.maps).includes('done'), label: step.label, ...(step.weapon && { weapons: { ...now.weapons, [step.weapon]: 'building' } }), message: low ? 'Little memory is free. Closing other programs makes this faster.' : '',
        maps: step.map && now.maps[step.map] === 'waiting' ? { ...now.maps, [step.map]: 'building' } : now.maps });
      say(`${step.id}: ${step.label}`);
      // From here on the map in the library is ours, whole or not.
      if (step.map && done.maps[step.map] !== 'building') { done.maps[step.map] = 'building'; await saveDone(done); }
      const at = Date.now();
      mine.step = step;
      mine.broken = false;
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
          if (step.weapon && playing) return { again: true };
          ({ code, output } = await runCommand(mine, command, { env, tools, say }));
          signal.throwIfAborted();
          if (mine.broken && code !== 0) return { again: true };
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
          const known = knownFailure(output, code, command, steam);
          // Too little memory or a map that is open would stop the next one too. Anything else is the trouble of this one weapon.
          if (step.weapon && !outOfMemory(output, code) && !/ is in use\./.test(known ?? '')) return { lost: true, why: known ?? '' };
          // Files that are missing in the game would stop the next map too. Anything else is the trouble of this one, also that it took too much memory.
          throw Object.assign(new SetupError(known ?? `"${step.label}" did not work. Try again. If it fails again, the log says why.`), { ofMap: Boolean(step.map) && (!known || outOfMemory(output, code)) });
        }
      } finally { clearInterval(mine.clock); mine.step = null; }
      return { seconds: (Date.now() - at) / 1000 };
    };

    for (const step of list) {
      // A step that ran again may have cleared away what this one had made.
      if (!left.has(step) && (await openSteps(list, done, keys)).has(step)) { left.add(step); delete done.steps[step.id]; }
      if (!left.has(step)) { say(`${step.id}: done earlier`); passed += step.weight; continue; }
      let went;
      do {
        signal.throwIfAborted();
        if (step.weapon) await lobby(mine, step);
        signal.throwIfAborted();
        went = await attempt(step);
        if (went.again) say(`${step.id}: stopped, the player left the lobby`);
      } while (went.again);
      if (went.lost) {
        say(`${step.id}: left out`);
        mine.note = went.why;
        passed += step.weight;
        left.delete(step);
        ended(step.weapon, 'failed');
        await saveDone(done);
        await tidyUp(step, say);
        continue;
      }
      const { seconds } = went;
      say(`${step.id}: finished in ${seconds.toFixed(1)} s, expected ${step.weight}`);
      mine.speed.spent += seconds;
      mine.speed.weight += step.weight;
      passed += step.weight;
      left.delete(step);
      // Whether a weapon is there the library says itself.
      if (step.weapon) ended(step.weapon, 'done');
      else done.steps[step.id] = { key: keys.get(step.id), seconds: Math.round(seconds) };
      await saveDone(done);
      await tidyUp(step, say);
      await finishMaps();
    }
    await finishMaps();
    if (list.some(step => step.once)) { done.shared = shared; await saveDone(done); }
    // The portable app has its scripts in another folder each time, so what Python keeps of them would pile up.
    for (const folder of [temp, path.join(home, 'pycache')]) await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }

  /** Fetches the files these steps read into <library>/setup/steam. Answers the build they are of, or null when the game was updated on the way. */
  async function fetchGame(mine, { maps, weapons = [], steps: wanted }, { done, say, move, expected, weight, after, open }) {
    const { signal } = mine.control, groups = needs({ maps, weapons, library, steps: wanted });
    // Known as begun before the first byte, so that a later start of the app goes on with it and does not take the files for left behind. What they were
    // fetched for may be finished in part: that is not begun again.
    const before = { maps: { ...done.maps }, weapons: done.weapons, steam: done.steam, fetch: done.fetch };
    for (const code of maps) if (open.includes(code) && !UNFINISHED.includes(done.maps[code])) done.maps[code] = 'building';
    done.weapons = [...new Set([...done.weapons, ...weapons.filter(slot => open.includes(slot))])];
    // The folder is made for these now, so what it held for others does not count any more.
    if (!isFor(done.fetch, maps, weapons)) done.fetch = { maps, weapons, done: 0, total: 0 };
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
      const without = maps.find(code => plan.missing.includes(`maps/${code}.vpk`));
      if (without) throw Object.assign(new SetupError(`This version of Counter-Strike 2 does not have ${nameOf(without)}. Choose another map.`), { reason: 'no-map', ofMap: true });
      if (free < plan.diskBytes) throw Object.assign(new SetupError(`The files from Steam need ${gigabytes(plan.diskBytes)} GB of free space, but only ${gigabytes(free)} GB are free. Make some room, then try again.`), { reason: 'disk-full' });
    };
    try {
      const { buildId, files, bytes } = await source.fetch({ folder: fetched, groups, signal, onProgress, onPlan });
      say(`from Steam: ${files} files, ${bytes} bytes, game build ${buildId}, after ${Math.round((Date.now() - began) / 1000)} s`);
      change({ bytes: null });
      return String(buildId);
    } catch (error) {
      if (last.done && error.reason !== 'no-map') done.fetch = { maps, weapons, ...last };
      // Nothing came that is of any use, so all is as it was before.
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

  /** Ends a program with all it started. If it outlives that, its own handle still can end it. */
  async function end(child) {
    if (child.pid) await new Promise(resolve => child_process.execFile(...treeKill(child.pid), () => resolve()));
    child.kill?.();
  }

  /** Stops the job. Resolves when nothing of it runs any more. */
  async function cancel() {
    const mine = run;
    if (!mine) return;
    mine.control.abort();
    if (mine.child) await end(mine.child);
    await mine.over;
  }

  /** The same for the moment the app quits: done when it returns, without waiting for anything. */
  function stopSync() {
    if (!run) return;
    run.control.abort();
    if (run.child?.pid) child_process.spawnSync(...treeKill(run.child.pid));
    if (run.locked) try { rmSync(lockFile, { force: true }); } catch { /* the next start sees that it is old */ }
  }

  return { add, start, cancel, discard, hold, outlook, state, stopSync, tidy };
}

/** Changes when Steam changes the game. null when the folder is gone. */
async function gameStamp(game, maps) {
  const files = ['pak01_dir.vpk', ...maps.map(code => `maps/${code}.vpk`)].map(name => stat(path.join(game, 'game', 'csgo', name)).then(info => `${info.size}-${info.mtimeMs}`, () => 'gone'));
  const found = await Promise.all(files);
  return found.every(entry => entry === 'gone') ? null : found.join(' ');
}

module.exports = { createSetupJob, folderSize, knownFailure, scriptsHash };

// Making maps and more weapons from Counter-Strike 2, for the set-up panel (setup-panel.mjs) in the lobby and in the buy menu. This only connects the parts: where the installed game is
// (find-cs2.cjs), its files from Steam when there is none (steam-source.cjs, setup-needs.cjs), the free tools (setup-tools.cjs), what is made
// (setup-steps.cjs) and the job that makes it (setup-job.cjs). The page names a folder this process has offered it, map codes and weapon
// slots from the lists, never a program or a file to run. Nothing is asked of Steam before the player starts it.
const { access, readFile, statfs } = require('node:fs/promises');
const path = require('node:path');
const { libraryFolder } = require('./app-folders.cjs');

const loadParts = () => ({ ...require('./find-cs2.cjs'), ...require('./steam-source.cjs'), ...require('./setup-needs.cjs'), ...require('./setup-tools.cjs'), ...require('./setup-steps.cjs'), ...require('./setup-job.cjs') });
/** The parts with only the maps and weapons that are offered. */
const onlyOffered = parts => ({ ...parts, ...(parts.OFFERED_MAPS && { SETUP_MAPS: parts.OFFERED_MAPS }), ...(parts.OFFERED_WEAPONS && { LATER_WEAPONS: parts.OFFERED_WEAPONS }) });
const SEND_EVERY_MS = 250;
// What the tools take when they are unpacked, for each byte of their download.
const UNPACKED = 3.3;
const IDLE = { phase: 'idle', map: null, label: '', progress: 0, secondsLeft: null, message: '', reason: '', log: '', steam: false, bytes: null, raw: false, held: false, maps: {}, weapons: {} };
const running = state => ['tools', 'fetching', 'building'].includes(state.phase);
const sameFolder = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Bytes free on the drive a folder is on, or will be on. */
async function freeDisk(folder) {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    const info = await statfs(at).catch(() => null);
    if (info) return info.bavail * info.bsize;
    if (path.dirname(at) === at) return null;
  }
}

/**
 * What the job remembers (setup-job.cjs). Of the maps, 'building' was begun and its pack is not whole, of 'extras' only shared pictures and sounds are
 * missing. The weapons are those that were begun, and `waiting` the maps that were picked and had not had their turn when the work stopped.
 */
const remembered = async library => { const { maps, weapons, waiting } = await readFile(path.join(library, 'setup', 'done.json'), 'utf8').then(JSON.parse).catch(() => null) ?? {}; return { maps: maps ?? {}, weapons: weapons ?? [], waiting: waiting ?? [] }; };

/**
 * Registers the handlers of window.studio.setup. `scripts` is the folder with the tools, `quiet` an automated check (nothing opens on the
 * desktop), `keepAwake(on)` holds off the computer's sleep. Returns { stop() }: ends a running job, for when the app quits.
 */
function registerSetup({ app, ipcMain, dialog, shell, fromStudio, windowOf, scripts, node = process.execPath, quiet = false, keepAwake = () => {}, load = loadParts }) {
  let parts;
  let job;
  let page;
  let failure = null;
  let starting = false;
  // Where the files of the last start came from: { folder } or { steam: true }.
  let last = null;
  let began = () => {};
  // The page says when the player leaves the lobby: then no weapon is made.
  let playing = false;
  // The game folders this process found itself or the player picked in its dialog.
  const offered = [];

  function modules() {
    if (parts === undefined) {
      // While developing, CSSIM_SETUP_ALL=1 also offers what has not been tried from start to finish.
      try { parts = process.platform !== 'win32' ? null : !app.isPackaged && process.env.CSSIM_SETUP_ALL === '1' ? load() : onlyOffered(load()); }
      catch (error) { parts = null; console.warn('Setting up maps is not available:', error.message); }
    }
    return parts;
  }
  const needed = () => { if (!modules()) throw new Error('Setting up maps is not available in this version.'); return parts; };
  const library = () => libraryFolder(app.getPath('documents'));
  const codes = maps => {
    const known = needed().SETUP_MAPS.map(row => row.code);
    return Array.isArray(maps) ? known.filter(code => maps.includes(code)) : [];
  };
  const slots = weapons => Array.isArray(weapons) ? (needed().LATER_WEAPONS ?? []).map(row => row.slot).filter(slot => weapons.includes(slot)) : [];
  const state = () => failure ?? job?.state() ?? IDLE;

  let sent = 0, sentKey = '', timer = null;
  function send() {
    clearTimeout(timer);
    timer = null;
    sent = Date.now();
    if (page && !page.isDestroyed()) page.send('setup-state', state());
  }
  function changed() {
    const now = state();
    keepAwake(running(now) && !now.held);
    if (running(now)) began();
    // A new step is told at once, the moving bar a few times a second.
    const key = JSON.stringify([now.phase, now.map, now.label, now.message, now.maps, now.weapons, now.held]);
    const wait = key !== sentKey ? 0 : SEND_EVERY_MS - (Date.now() - sent);
    sentKey = key;
    if (wait <= 0) send();
    else timer ??= setTimeout(send, wait);
  }

  async function getJob() {
    const { createSetupJob, createSteamSource, setupNeeds, setupSteps, prepareTools, setupFreeBytes, steamBytes, mapInstalled, madeBySetup, mapInTheWay } = needed();
    const folder = await library();
    if (job) return job;
    job = createSetupJob({ library: folder, scripts, node, steps: setupSteps, prepareTools, source: createSteamSource(), needs: setupNeeds, freeBytes: setupFreeBytes, steamBytes,
      installed: mapInstalled, ...(madeBySetup && { ours: madeBySetup }), ...(mapInTheWay && { blocking: mapInTheWay }), onState: changed });
    if (playing) job.hold?.(true);
    return job;
  }
  /** The installed game. While developing, CSSIM_NO_CS2=1 acts as if there was none. */
  const find = options => !app.isPackaged && process.env.CSSIM_NO_CS2 === '1' ? needed().NO_CS2 : needed().findCs2(options);

  const handle = (name, run) => ipcMain.handle(name, async (event, ...args) => {
    if (!fromStudio(event)) throw new Error('Setting up maps is not available.');
    page = event.sender;
    return run(event, ...args);
  });

  handle('setup-info', async (_event, chosen, chosenWeapons) => {
    if (!modules()) return { available: false, bytes: 0, freeBytes: 0, maps: [], weapons: [] };
    const folder = await library(), work = await getJob();
    // What an earlier run could not delete any more.
    void work.tidy().catch(() => {});
    const { maps: saved, weapons: begun, waiting } = await remembered(folder);
    const maps = await Promise.all(parts.SETUP_MAPS.map(async ({ code, id, name }) => {
      const there = Boolean(await parts.mapInstalled(folder, code));
      // A whole map the player put there in the meantime is no half-made one.
      const own = there && parts.madeBySetup?.(folder, code) === false, unfinished = saved[code] === 'building' && !own || waiting.includes(code) && !there;
      return { code, id, name, ...parts.mapCosts?.(code), unfinished, installed: there && !unfinished, extras: saved[code] === 'extras' && there && !own,
        // Weapons are only added to maps the set-up made.
        takes: there && Boolean(parts.madeBySetup?.(folder, code)) };
    }));
    const have = parts.takesWeapons?.(folder) ? parts.laterInstalled(folder) : null;
    const weapons = have ? parts.LATER_WEAPONS.map(row => ({ ...row, installed: have.includes(row.slot), unfinished: begun.includes(row.slot) && !have.includes(row.slot) })) : [];
    // Without a choice: the map the panel begins with.
    const first = maps.find(row => row.unfinished) ?? maps.find(row => !row.installed), wanted = Array.isArray(chosen) ? codes(chosen) : first ? [first.code] : [], guns = have ? slots(chosenWeapons).filter(slot => !have.includes(slot)) : [];
    // As the job counts it: the tools take about four times their download, and what an earlier start left to go on from is there already.
    const setup = path.join(folder, 'setup');
    const bytes = await parts.toolsSize(path.join(setup, 'tools'));
    const costs = { available: true, maps, weapons, wanted, guns, bytes, diskFree: await freeDisk(folder) };
    if (!wanted.length && !guns.length) return { ...costs, freeBytes: 0, seconds: null, steam: null };
    // What a running job has yet to make for all maps does not count for those that come after it.
    const live = running(state()), ahead = await work.outlook(wanted, guns), shared = ahead.shared && !(live && wanted.length), { kept, rest = [], fetched, own = true } = ahead;
    const [scratch, raw] = await Promise.all(['work', 'steam'].map(name => parts.folderSize(path.join(setup, name))));
    const need = async more => Math.max(0, await parts.setupFreeBytes(wanted, { shared, weapons: guns, ...more }) + bytes * 4 - scratch);
    return { ...costs, freeBytes: await need(), seconds: live && wanted.length && parts.mapCosts ? wanted.reduce((sum, code) => sum + parts.mapCosts(code).seconds, 0) : ahead.seconds,
      // The same with the files of the game from Steam. Measured sizes: the exact ones are only known when the first files are here.
      // `other`: what lies there was fetched for something else.
      steam: { bytes: kept ? parts.steamBytes(rest, { shared: false, weapons: rest.length ? guns : [] }).download : parts.steamBytes(wanted, { shared, weapons: guns }).download, have: kept ? 0 : fetched?.done ?? 0, raw: raw > 0, other: raw > 0 && !own, shared,
        freeBytes: Math.max(0, await need({ steam: true, kept }) - (kept || !own ? 0 : raw)), keptBytes: parts.setupKeptBytes(wanted, { shared, weapons: guns }) + bytes * UNPACKED } };
  });
  /** `absent`: the maps this version of the game does not have, so nobody is offered them. */
  const offer = async found => {
    if (!found.ok) return found;
    offered.push(found.folder);
    const there = await Promise.all(parts.SETUP_MAPS.map(({ code }) => access(path.join(found.folder, 'game', 'csgo', 'maps', `${code}.vpk`)).then(() => true, () => false)));
    return { ...found, absent: parts.SETUP_MAPS.filter((_, index) => !there[index]).map(row => row.code) };
  };
  handle('setup-find', async (_event, maps) => offer(await find(codes(maps).length ? { maps: codes(maps) } : {})));
  handle('setup-choose-folder', async (event, maps) => {
    const { checkCs2Folder } = needed();
    if (quiet) return null;
    const result = await dialog.showOpenDialog(windowOf(event), { title: 'Choose the Counter-Strike 2 folder', properties: ['openDirectory'],
      ...(offered.length && { defaultPath: offered.at(-1) }) });
    if (result.canceled || !result.filePaths[0]) return null;
    return offer(await checkCs2Folder(result.filePaths[0], codes(maps).length ? { maps: codes(maps) } : {}));
  });
  // With `steam` the files of the game are fetched. With neither: as at the last start, or from the game Steam has installed.
  handle('setup-start', async (_event, { folder, steam, maps, weapons } = {}) => {
    const { checkCs2Folder } = needed();
    const wanted = codes(maps), guns = slots(weapons);
    if (!wanted.length && !guns.length) throw new Error('Choose at least one map or weapon.');
    if (guns.length && !needed().takesWeapons(await library())) throw new Error('Weapons can be added when cs-sim has made a map. Set up a map first.');
    if (typeof folder === 'string' && !offered.some(known => sameFolder(known, folder))) throw new Error('Choose the Counter-Strike 2 folder again.');
    if (starting) return { ok: true };
    // More can be picked while something is made: it comes after that, from the same game.
    if (running(state()) && await job.add(guns, wanted)) return { ok: true };
    starting = true;
    try {
      const from = steam === true ? { steam: true } : typeof folder === 'string' ? { folder } : last;
      let found = null;
      if (!from?.steam) {
        found = await offer(from ? await checkCs2Folder(from.folder, { maps: wanted }) : await find({ maps: wanted }));
        if (!found.ok) return found;
      }
      last = found ? { folder: found.folder } : from;
      failure = null;
      const work = await getJob();
      // The answer waits until the job runs or has given up, not for the maps: the job tells how far it is.
      const underWay = new Promise(resolve => { began = resolve; });
      const ended = Promise.resolve(work.start({ ...(found && { game: found.folder, buildId: found.buildId }), maps: wanted, ...(guns.length && { weapons: guns }) })).catch(error => {
        console.error('Setting up maps:', error);
        if (!running(work.state())) failure = { ...work.state(), phase: 'failed', message: error.message };
      }).finally(changed);
      await Promise.race([underWay, ended]);
      return { ok: true };
    } finally { starting = false; }
  });
  handle('setup-playing', async (_event, on) => { playing = on === true; job?.hold?.(playing); });
  handle('setup-cancel', async () => { await job?.cancel(); });
  // The player does not want to go on: the fetched files of the game go.
  handle('setup-discard', async () => {
    if (starting || running(state())) return;
    failure = null;
    await (await getJob()).discard();
  });
  handle('setup-state', () => state());
  handle('setup-open-log', async () => {
    const { log } = state();
    if (!log) return false;
    if (quiet) return true;
    const problem = await shell.openPath(log);
    if (problem) throw new Error('The log could not be opened.');
    return true;
  });

  return {
    busy: () => starting || running(state()),
    async stop() {
      clearTimeout(timer);
      page = null;
      if (job && running(job.state())) await job.cancel();
    },
  };
}

module.exports = { freeDisk, registerSetup };

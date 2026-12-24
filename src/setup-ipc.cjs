// Making maps from Counter-Strike 2, for the lobby's set-up panel (setup-panel.mjs). This only connects the parts: where the installed game is
// (find-cs2.cjs), its files from Steam when there is none (steam-source.cjs, setup-needs.cjs), the free tools (setup-tools.cjs), what is made
// (setup-steps.cjs) and the job that makes it (setup-job.cjs). The page names a folder this process has offered it and map codes from the list,
// never a program or a file to run. Nothing is asked of Steam before the player starts it.
const { readFile, statfs } = require('node:fs/promises');
const path = require('node:path');
const { libraryFolder } = require('./app-folders.cjs');

const loadParts = () => ({ ...require('./find-cs2.cjs'), ...require('./steam-source.cjs'), ...require('./setup-needs.cjs'), ...require('./setup-tools.cjs'), ...require('./setup-steps.cjs'), ...require('./setup-job.cjs') });
const SEND_EVERY_MS = 250;
// What the tools take when they are unpacked, for each byte of their download.
const UNPACKED = 3.3;
const IDLE = { phase: 'idle', map: null, label: '', progress: 0, secondsLeft: null, message: '', reason: '', log: '', steam: false, bytes: null, raw: false, maps: {} };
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

/** The maps as the job remembers them (setup-job.cjs): 'building' was begun and its pack is not whole, of 'extras' only shared pictures and sounds are missing. */
const rememberedMaps = async library => (await readFile(path.join(library, 'setup', 'done.json'), 'utf8').then(JSON.parse).catch(() => null))?.maps ?? {};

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
  // The game folders this process found itself or the player picked in its dialog.
  const offered = [];

  function modules() {
    if (parts === undefined) {
      try { parts = process.platform === 'win32' ? load() : null; }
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
    keepAwake(running(now));
    if (running(now)) began();
    // A new step is told at once, the moving bar a few times a second.
    const key = JSON.stringify([now.phase, now.map, now.label, now.message, now.maps]);
    const wait = key !== sentKey ? 0 : SEND_EVERY_MS - (Date.now() - sent);
    sentKey = key;
    if (wait <= 0) send();
    else timer ??= setTimeout(send, wait);
  }

  async function getJob() {
    const { createSetupJob, createSteamSource, setupNeeds, setupSteps, prepareTools, setupFreeBytes, steamBytes, mapInstalled, madeBySetup, mapInTheWay } = needed();
    const folder = await library();
    return job ??= createSetupJob({ library: folder, scripts, node, steps: setupSteps, prepareTools, source: createSteamSource(), needs: setupNeeds, freeBytes: setupFreeBytes, steamBytes,
      installed: mapInstalled, ...(madeBySetup && { ours: madeBySetup }), ...(mapInTheWay && { blocking: mapInTheWay }), onState: changed });
  }
  /** The installed game. While developing, CSSIM_NO_CS2=1 acts as if there was none. */
  const find = options => !app.isPackaged && process.env.CSSIM_NO_CS2 === '1' ? needed().NO_CS2 : needed().findCs2(options);

  const handle = (name, run) => ipcMain.handle(name, async (event, ...args) => {
    if (!fromStudio(event)) throw new Error('Setting up maps is not available.');
    page = event.sender;
    return run(event, ...args);
  });

  handle('setup-info', async (_event, chosen) => {
    if (!modules()) return { available: false, bytes: 0, freeBytes: 0, maps: [] };
    const folder = await library(), work = await getJob();
    // What an earlier run could not delete any more.
    void work.tidy().catch(() => {});
    const saved = await rememberedMaps(folder);
    const maps = await Promise.all(parts.SETUP_MAPS.map(async ({ code, id, name }) => {
      const there = Boolean(await parts.mapInstalled(folder, code));
      // A whole map the player put there in the meantime is no half-made one.
      const own = there && parts.madeBySetup?.(folder, code) === false, unfinished = saved[code] === 'building' && !own;
      return { code, id, name, unfinished, installed: there && !unfinished, extras: saved[code] === 'extras' && there && !own };
    }));
    const wanted = Array.isArray(chosen) ? codes(chosen) : maps.filter(row => !row.installed).map(row => row.code);
    // As the job counts it: the tools take about four times their download, and what an earlier start left to go on from is there already.
    const setup = path.join(folder, 'setup');
    const bytes = await parts.toolsSize(path.join(setup, 'tools'));
    const costs = { available: true, maps, wanted, bytes, diskFree: await freeDisk(folder) };
    if (!wanted.length) return { ...costs, freeBytes: 0, seconds: null, steam: null };
    const ahead = await work.outlook(wanted), { shared, kept, fetched } = ahead;
    const [scratch, raw] = await Promise.all(['work', 'steam'].map(name => parts.folderSize(path.join(setup, name))));
    const need = async more => Math.max(0, await parts.setupFreeBytes(wanted, { shared, ...more }) + bytes * 4 - scratch);
    return { ...costs, freeBytes: await need(), seconds: ahead.seconds,
      // The same with the files of the game from Steam. Measured sizes: the exact ones are only known when the first files are here.
      steam: { bytes: kept ? 0 : parts.steamBytes(wanted, { shared }).download, have: kept ? 0 : fetched?.done ?? 0, raw: raw > 0, shared,
        freeBytes: Math.max(0, await need({ steam: true, kept }) - (kept ? 0 : raw)), keptBytes: parts.setupKeptBytes(wanted, { shared }) + bytes * UNPACKED } };
  });
  const offer = found => {
    if (found.ok) offered.push(found.folder);
    return found;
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
  handle('setup-start', async (_event, { folder, steam, maps } = {}) => {
    const { checkCs2Folder } = needed();
    const wanted = codes(maps);
    if (!wanted.length) throw new Error('Choose at least one map.');
    if (typeof folder === 'string' && !offered.some(known => sameFolder(known, folder))) throw new Error('Choose the Counter-Strike 2 folder again.');
    if (starting || running(state())) return { ok: true };
    starting = true;
    try {
      const from = steam === true ? { steam: true } : typeof folder === 'string' ? { folder } : last;
      let found = null;
      if (!from?.steam) {
        found = offer(from ? await checkCs2Folder(from.folder, { maps: wanted }) : await find({ maps: wanted }));
        if (!found.ok) return found;
      }
      last = found ? { folder: found.folder } : from;
      failure = null;
      const work = await getJob();
      // The answer waits until the job runs or has given up, not for the maps: the job tells how far it is.
      const underWay = new Promise(resolve => { began = resolve; });
      const ended = Promise.resolve(work.start({ ...(found && { game: found.folder, buildId: found.buildId }), maps: wanted })).catch(error => {
        console.error('Setting up maps:', error);
        if (!running(work.state())) failure = { ...work.state(), phase: 'failed', message: error.message };
      }).finally(changed);
      await Promise.race([underWay, ended]);
      return { ok: true };
    } finally { starting = false; }
  });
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
    async stop() {
      clearTimeout(timer);
      page = null;
      if (job && running(job.state())) await job.cancel();
    },
  };
}

module.exports = { freeDisk, registerSetup };

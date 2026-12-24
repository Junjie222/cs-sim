// Gets the files the set-up needs of Counter-Strike 2 from Steam, for players who have not installed the game. The result is a small game folder,
//   <folder>/game/csgo/pak01_dir.vpk, pak01_000.vpk ..., maps/<code>.vpk, gameinfo.gi and <folder>/game/core/pak01_dir.vpk ...
// with ordinary VPK archives that hold only the wanted files, so the steps of the set-up read it like an installed game.
//
// Each call runs in a thread of its own (steam-fetch.cjs): unpacking would hold up the window, and the memory is free again when the call is over.
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { version } = require('../package.json');
const { SetupError } = require('./setup-tools.cjs');

// The package has no node_modules. There, tools/bundle-steam.cjs has put that file and all it needs into one.
const SOURCE = path.join(__dirname, 'steam-fetch.cjs'), BUNDLE = path.join(__dirname, '..', 'build', 'steam-fetch.cjs');

// With little room for new objects it tidies up more often. Measured: Mirage with all it needs takes less than 300 MB, a fetch without these limits a third more.
const LIMITS = { maxYoungGenerationSizeMb: 8, maxOldGenerationSizeMb: 300 };

/** Starts the thread. The file is read here, because a thread may not see into the archive of the packaged app. */
const startThread = data => existsSync(SOURCE) ? new Worker(SOURCE, { workerData: data, resourceLimits: LIMITS }) : new Worker(readFileSync(BUNDLE, 'utf8'), { eval: true, workerData: data, resourceLimits: LIMITS });

/**
 * { version, plan, fetch, remove }, one call at a time. `groups` is a list as setupNeeds() of setup-needs.cjs makes it: { files, prefixes, maps, follow },
 * exact names, beginnings of names, map codes, and whether the files that those name (a model its materials, a material its textures) are wanted
 * too. Its other fields are for needsReader(). A `signal` stops a call; what was fetched stays for the next one.
 *
 * Errors are SetupErrors whose message is for the player, with a `reason`: offline, steam-down, steam-refused (then only an installed game helps),
 * game-changed (start again), not-ours, no-access, disk-full. `pieces` is another folder for the pieces, which are kept there then.
 */
function createSteamSource({ pieces = null, start = startThread } = {}) {
  let busy = false;

  async function run(what, { folder, groups, signal, onProgress = () => {}, onPlan = () => {} }) {
    signal?.throwIfAborted();
    if (busy) throw new Error('The files of Counter-Strike 2 are being fetched already.');
    busy = true;
    let thread, stop, late;
    try {
      return await new Promise((resolve, reject) => {
        thread = start({ steamFetch: { what, folder, groups, pieces, version } });
        // It ends by itself in a moment. If it hangs, it is ended.
        stop = () => { thread.postMessage('stop'); late = setTimeout(reject, 5000, signal.reason); };
        signal?.addEventListener('abort', stop, { once: true });
        thread.on('message', ({ progress, plan, result, error }) => {
          if (progress) { if (!signal?.aborted) onProgress(progress); } else if (plan) Promise.resolve(plan).then(onPlan).catch(reject); else if (error) reject(known(error)); else resolve(result);
        });
        thread.on('error', reject);
        thread.on('exit', code => reject(new Error(`The thread that fetches from Steam ended with code ${code}.`)));
      });
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(late);
      signal?.removeEventListener('abort', stop);
      await thread?.terminate();
      busy = false;
    }
  }

  return {
    /** Steam's present version of the game: { buildId, manifestId, bytes }, the last for the whole game. */
    version: ({ signal } = {}) => run('version', { signal }),
    /**
     * What the groups need: { buildId, manifestId, files, missing, pieces, openPieces, downloadBytes, haveBytes, bytes, diskBytes }: `haveBytes` of the
     * `downloadBytes` are there already, `bytes` is the size of the small folder, `diskBytes` the space a fetch still needs. To know that, the index
     * of the archives, the maps and the files that name others are fetched. They are needed anyway, and kept.
     */
    plan: ({ folder, groups, signal, onProgress }) => run('plan', { folder, groups, signal, onProgress }),
    /**
     * Makes <folder>/game: { folder, buildId, manifestId, files, bytes, missing }. When it is there already, whole and for the same groups, nothing
     * is asked. onProgress gets { phase, done, total } in bytes: connecting, looking (the total still grows), downloading, writing. onPlan gets what
     * plan() answers as soon as it is known. When it throws, for example because the disk has too little room, the fetch ends with that error.
     */
    fetch: ({ folder, groups, signal, onProgress, onPlan }) => run('fetch', { folder, groups, signal, onProgress, onPlan }),
    /** Deletes the pieces and the small game folder, and nothing that did not come from here. The folder itself goes when it is empty then. */
    remove: folder => run('remove', { folder })
  };
}

/** An error of the thread, as the class the rest of the set-up knows. */
function known({ message, stack, reason, forPlayer, cause }) {
  const from = cause && Object.assign(new Error(cause.message), cause);
  return Object.assign(forPlayer ? new SetupError(message, from) : new Error(message, { cause: from }), { stack, ...(reason && { reason }) });
}

module.exports = { createSteamSource };

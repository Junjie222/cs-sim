// Where cs-sim keeps things on this computer. The project had other names before, and what was saved then stays where it is: a folder
// with an old name is used as long as it exists, and only a computer without one gets the new name. Nothing is moved, copied or linked.
const { stat } = require('node:fs/promises');
const path = require('node:path');

const NAME = 'cs-sim';
/** The earlier folder names: under Documents (map packs, weapons), Videos (exports) and %APPDATA% (settings, takes). */
const EARLIER = { library: 'Valorant-Source', videos: 'Strafe Studio', profile: 'valorant-source', takes: path.join('VALORANT Movie Maker', 'Projects') };

const isFolder = folder => stat(folder).then(info => info.isDirectory(), () => false);
async function named(parent, earlier) {
  const old = path.join(parent, earlier);
  return await isFolder(old) ? old : path.join(parent, NAME);
}

/** The folder in Documents with the map packs, weapons and game files. */
const libraryFolder = documents => named(documents, EARLIER.library);
/**
 * The pictures, sounds and finishes taken from the player's own Counter-Strike 2, under the names the page asks for them by
 * (asset-folders.json). They are never part of the app. CSSIM_GAME_FILES names another folder, for tests and builders.
 */
const gameFilesFolder = async documents => process.env.CSSIM_GAME_FILES || path.join(await libraryFolder(documents), 'game-files');
/** The folder in Videos exports go to until another one is chosen. */
const videosFolder = videos => named(videos, EARLIER.videos);

/** The folder in Documents with the saved takes. The first ones were kept beside the projects of another program. `exists` answers at once. */
function takesFolder(documents, exists) {
  const old = path.join(documents, EARLIER.takes);
  return exists(old) ? old : path.join(documents, NAME, 'Takes');
}

/** The profile folder for `appData`. `exists` answers at once: it is chosen before anything else of the app starts. */
function profileFolder(appData, exists) {
  const old = path.join(appData, EARLIER.profile);
  return exists(old) ? old : path.join(appData, NAME);
}

module.exports = { NAME, EARLIER, gameFilesFolder, libraryFolder, profileFolder, takesFolder, videosFolder };

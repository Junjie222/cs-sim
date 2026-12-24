// Where the app keeps its map packs, for the tools (library_path.py is the same for Python, src/app-folders.cjs the app's own):
// Documents/cs-sim/maps, or Documents/Valorant-Source/maps on a computer that has the folder of the earlier name.
// CSSIM_LIBRARY names another library folder, which the app's own set-up (src/setup-steps.cjs) uses.
import { statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function libraryFolder(documents) {
  if (documents === undefined && process.env.CSSIM_LIBRARY) return path.resolve(process.env.CSSIM_LIBRARY);
  documents ??= path.join(process.env.USERPROFILE || os.homedir(), 'Documents');
  const earlier = path.join(documents, 'Valorant-Source');
  return statSync(earlier, { throwIfNoEntry: false })?.isDirectory() ? earlier : path.join(documents, 'cs-sim');
}

export const mapsFolder = documents => path.join(libraryFolder(documents), 'maps');

/** Where pictures, sounds and finishes taken from the game go: the app reads them from here, never from the repository. */
export const gameFiles = (...parts) => path.join(process.env.CSSIM_GAME_FILES || path.join(libraryFolder(), 'game-files'), ...parts);

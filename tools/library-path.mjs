// Where the app keeps its map packs, for the tools (library_path.py is the same for Python, src/app-folders.cjs the app's own):
// Documents/cs-sim/maps, or Documents/Valorant-Source/maps on a computer that has the folder of the earlier name.
// CSSIM_LIBRARY names another library folder, which the app's own set-up (src/setup-steps.cjs) uses.
// Windows is asked where Documents is, as the app does: OneDrive or the player can have moved it out of the user's folder.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const askWindows = () => process.platform !== 'win32' ? '' : spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments', 'DoNotVerify')"],
  { encoding: 'utf8', windowsHide: true }).stdout?.replace(/^\uFEFF/, '').trim();
let known;
/** The player's Documents folder. `ask` is only for tests. */
export function documentsFolder(ask) {
  const answer = ask ? ask() : known ??= askWindows() || '';
  return answer || path.join(process.env.USERPROFILE || os.homedir(), 'Documents');
}

export function libraryFolder(documents) {
  if (documents === undefined && process.env.CSSIM_LIBRARY) return path.resolve(process.env.CSSIM_LIBRARY);
  documents ??= documentsFolder();
  const earlier = path.join(documents, 'Valorant-Source');
  return statSync(earlier, { throwIfNoEntry: false })?.isDirectory() ? earlier : path.join(documents, 'cs-sim');
}

export const mapsFolder = documents => path.join(libraryFolder(documents), 'maps');

/** Where pictures, sounds and finishes taken from the game go: the app reads them from here, never from the repository. */
export const gameFiles = (...parts) => path.join(process.env.CSSIM_GAME_FILES || path.join(libraryFolder(), 'game-files'), ...parts);

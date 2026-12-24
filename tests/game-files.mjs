// Where the tests find files that come from the games and are not in the repository: extracted textures, sounds and maps.
// A test that needs one asks for it here and skips when the answer is null.
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { documentsFolder } from '../tools/library-path.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The folders a game file is looked for in, first match first. Each mirrors the repository, so a file keeps its path. */
export function gameFileFolders(env = process.env) {
  const inside = documents => ['Valorant-Source', 'cs-sim'].map(name => path.join(documents, name, 'game-files'));
  let library = inside(path.join(env.USERPROFILE || os.homedir(), 'Documents'));
  // Asking Windows takes a moment, so it is only asked when the usual place has nothing.
  if (env === process.env && !library.some(existsSync)) library = inside(documentsFolder());
  return [env.CSSIM_GAME_FILES, ...library, repo].filter(Boolean);
}

/** The full path of a game file or folder such as 'assets/glove-skins/x.png', or null when it is not on this PC. */
export function gameFile(relativePath, folders = gameFileFolders()) {
  for (const folder of folders) {
    const file = path.join(folder, relativePath);
    if (existsSync(file)) return file;
  }
  return null;
}

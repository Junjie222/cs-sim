// The installed Counter-Strike 2 the tools read (cs2_game.py is the same for Python). Nothing is ever written into it.
// The folder comes from --cs2 or the environment variable CS2_DIR: the one that holds game/csgo.
import { existsSync } from 'node:fs';
import path from 'node:path';

/** game/csgo of the installation. */
export function gameFolder(folder = process.env.CS2_DIR) {
  if (!folder) throw new Error('Where is Counter-Strike 2? Pass --cs2 <folder> or set CS2_DIR, the folder that holds game/csgo.');
  const found = [path.join(folder, 'game', 'csgo'), folder].find(candidate => existsSync(path.join(candidate, 'pak01_dir.vpk')));
  if (!found) throw new Error(`${folder} holds no game/csgo/pak01_dir.vpk. Pass the folder of the installed Counter-Strike 2.`);
  return path.resolve(found);
}

export const gameVpk = folder => path.join(gameFolder(folder), 'pak01_dir.vpk');

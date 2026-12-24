import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as tools from '../tools/library-path.mjs';

const require = createRequire(import.meta.url);
const { gameFilesFolder, libraryFolder, profileFolder, takesFolder, videosFolder } = require('../src/app-folders.cjs');
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

async function computer(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'cs-sim-folders-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('a computer without the earlier folders gets the new name, and asking makes nothing', async t => {
  const root = await computer(t);
  assert.equal(await libraryFolder(root), path.join(root, 'cs-sim'));
  assert.equal(await videosFolder(root), path.join(root, 'cs-sim'));
  assert.equal(profileFolder(root, existsSync), path.join(root, 'cs-sim'));
  assert.equal(takesFolder(root, existsSync), path.join(root, 'cs-sim', 'Takes'));
  assert.deepEqual(await readdir(root), []);
});

test('what was saved under the earlier names stays in use where it is, also beside a new folder', async t => {
  const root = await computer(t);
  for (const name of ['Valorant-Source', 'Strafe Studio']) await mkdir(path.join(root, name));
  await mkdir(path.join(root, 'cs-sim'));
  await mkdir(path.join(root, 'VALORANT Movie Maker', 'Projects'), { recursive: true });
  assert.equal(takesFolder(root, existsSync), path.join(root, 'VALORANT Movie Maker', 'Projects'));
  assert.equal(await libraryFolder(root), path.join(root, 'Valorant-Source'));
  assert.equal(await videosFolder(root), path.join(root, 'Strafe Studio'));
  assert.equal(profileFolder(root, folder => folder === path.join(root, 'valorant-source')), path.join(root, 'valorant-source'));
});

test('the tools use the same folders as the app', async t => {
  const root = await computer(t);
  assert.equal(tools.libraryFolder(root), await libraryFolder(root));
  await mkdir(path.join(root, 'Valorant-Source'));
  assert.equal(tools.libraryFolder(root), await libraryFolder(root));
  assert.equal(tools.mapsFolder(root), path.join(root, 'Valorant-Source', 'maps'));
  const before = process.env.CSSIM_GAME_FILES;
  t.after(() => { if (before === undefined) delete process.env.CSSIM_GAME_FILES; else process.env.CSSIM_GAME_FILES = before; });
  delete process.env.CSSIM_GAME_FILES;
  assert.equal(await gameFilesFolder(root), path.join(root, 'Valorant-Source', 'game-files'));
  assert.equal(tools.gameFiles('assets'), path.join(tools.libraryFolder(), 'game-files', 'assets'));
  process.env.CSSIM_GAME_FILES = path.join(root, 'elsewhere');
  assert.equal(await gameFilesFolder(root), path.join(root, 'elsewhere'));
  assert.equal(tools.gameFiles('assets'), path.join(root, 'elsewhere', 'assets'));
});

test('a file with an earlier name is not a folder to use', async t => {
  const root = await computer(t);
  await writeFile(path.join(root, 'Valorant-Source'), 'not a folder');
  assert.equal(await libraryFolder(root), path.join(root, 'cs-sim'));
});

test('the profile is chosen before the instance lock and the settings are opened, and a given profile wins', () => {
  const main = read('src/main.cjs');
  const chosen = main.indexOf("if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', profileFolder(app.getPath('appData'), existsSync));");
  assert.ok(chosen > 0 && chosen < main.indexOf('app.requestSingleInstanceLock()') && chosen < main.indexOf('app.whenReady()'));
  // The Tauri build follows the same rule for the profile and for what the page stores itself.
  const tauri = read('src-tauri/src/main.rs');
  assert.match(tauri, /kept_folder\(&app_data, "valorant-source", "cs-sim"\)/);
  assert.match(tauri, /kept_folder\(&paths\.local_data_dir\(\)\?, "local\.valorantsource\.sandbox", &app\.config\(\)\.identifier\)/);
  assert.match(tauri, /\.data_directory\(page_data\)/);
});

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GLOVE_SKINS } from '../src/glove-skins.mjs';
import { LEGACY_SHEET_FOLDER } from '../src/legacy-pov.mjs';
import { gameFile } from './game-files.mjs';

// The game's pictures, sounds and finishes are the player's own files, in folders src/asset-folders.json lists. This reads the paths
// out of the renderer's own source and fails when one of them is not listed, and when a package would carry any of those files.
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFileSync(path.join(root, file), 'utf8');
const folders = require('../src/asset-folders.json');
const sheets = require('../src/legacy-pov-maps.json');
const packaged = JSON.parse(read('package.json')).build.files;

// The page and the files it is made of: listed one by one in main.cjs and package.json, and written by build-tauri-web.cjs.
const shell = new Set(['assets/icon.svg', 'build/renderer.js']);
// Path prefixes of the unpackaged finish workspace that finish-library.mjs and app.mjs map onto assets/finishes.
const workspace = /^build\/finishes(?:\/|$)/;

const globPattern = glob => new RegExp(`^${glob.replace(/[.+^$()|[\]\\]/g, '\\$&')
  .replace(/\*\*\//g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '(?:.*/)?')}$`);
const listed = file => folders.some(({ folder, files }) =>
  file.startsWith(`${folder}/`) && files.some(glob => globPattern(glob).test(file.slice(folder.length + 1))));

function sourceFiles(folder = 'src') {
  return readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap(entry => {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'tauri' ? [] : sourceFiles(file);
    return /\.(?:mjs|css)$/.test(entry.name) ? [file] : [];
  });
}

// Paths written as a string, a template or a CSS url(). `${...}` parts become a plain name; a path that ends in one, or
// in a slash, is a folder something is appended to.
export function requestedPaths(text) {
  const code = text.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '');
  const paths = new Set();
  for (const [, found] of code.matchAll(/["'`(](?:\.{0,2}\/)*((?:assets|build)\/(?:\$\{[^}]*\}|[\w./-])*)/g)) paths.add(found);
  return [...paths];
}

test('the scan finds plain, templated and stylesheet paths, and leaves comments and other tools\' paths alone', () => {
  assert.deepEqual(requestedPaths([
    'fetch("assets/scaleform/overviews/callouts.json")', 'img.src = `assets/map-thumbs/${row.code}.jpg`;',
    "new URL('build/export/' + file, document.baseURI)", '  background: url(../assets/scaleform/fonts/a-b.ttf);',
    "// reads 'assets/comment/x.png'", " * `assets/comment/y.png`", '"items/assets/paintkits/z.vtex"',
  ].join('\n')), ['assets/scaleform/overviews/callouts.json', 'assets/map-thumbs/${row.code}.jpg', 'build/export/', 'assets/scaleform/fonts/a-b.ttf']);
  assert.equal(listed('assets/audio/steps/a.mp3'), true);
  assert.equal(listed('assets/audio/steps/a.wav') || listed('assets/audio/other/a.mp3') || listed('assets/finishes-extra/a.png'), false);
});

test('every asset path the page asks for is in a listed folder, and in a form that folder holds', () => {
  const found = new Set();
  for (const file of ['index.html', ...sourceFiles()]) {
    for (const requested of requestedPaths(read(file))) {
      if (shell.has(requested) || workspace.test(requested)) continue;
      const sample = requested.replace(/\$\{[^}]*\}/g, 'name');
      const known = folders.find(({ folder }) => `${sample}/`.startsWith(`${folder}/`));
      assert.ok(known, `${file} asks for ${requested}, which src/asset-folders.json does not list`);
      found.add(known.folder);
      if (!path.posix.extname(sample)) continue;
      assert.ok(listed(sample), `${file} asks for ${requested}, but ${known.folder} holds only ${known.files.join(', ')}`);
      if (!requested.includes('${') && gameFile(known.folder)) assert.ok(gameFile(requested), `${file} asks for ${requested}, which does not exist`);
    }
  }
  assert.deepEqual(folders.map(({ folder }) => folder).filter(folder => !found.has(folder)), [], 'every listed folder is still asked for');
});

test('the glove and stock weapon tables name only files their folders hold', () => {
  const files = [...GLOVE_SKINS.flatMap(skin => [skin.previewColorTexture, skin.previewNormalTexture]).filter(Boolean),
    ...Object.values(sheets).flat().flatMap(Object.values).map(file => LEGACY_SHEET_FOLDER + file)];
  assert.ok(files.length > 200);
  for (const file of files) {
    assert.ok(listed(file), `${file} is not in a listed folder`);
    // The folders are made from a local CS2, so a computer without them has none.
    const folder = file.split('/').slice(0, 2).join('/');
    if (gameFile(folder)) assert.ok(gameFile(file), `${file} is missing: run the tool that builds ${folder}`);
  }
});

test('no package carries a game file, and the Electron one holds every module the main process requires', () => {
  assert.deepEqual(packaged.filter(entry => /^(?!!).*\*/.test(entry)), [], 'files are listed one by one, so nothing extracted slips in');
  assert.deepEqual(packaged.filter(entry => entry.startsWith('assets/') && !shell.has(entry)), []);
  for (const file of shell) assert.ok(packaged.includes(file), `package.json build.files misses ${file}`);
  for (const file of packaged) assert.ok(!listed(file), `${file} is a game file`);
  for (const file of ['tools/build-tauri-web.cjs', 'tools/package-tauri.cjs']) assert.doesNotMatch(read(file), /asset-folders|finishes|scaleform/, file);
  const seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.ok(packaged.includes(file), `package.json build.files misses ${file}`);
    if (!file.endsWith('.cjs')) return;
    for (const [, id] of read(file).matchAll(/(?:require|path\.join)\((?:__dirname, )?'(\.\/[\w.-]+|preload\.cjs)'\)/g)) {
      visit(path.posix.join(path.posix.dirname(file), id));
    }
  };
  visit('src/main.cjs');
  assert.ok(seen.has('src/preload.cjs') && seen.has('src/located-pack.cjs') && seen.has('src/asset-folders.json'));
});

test('the Tauri build serves the same folders from the same place', () => {
  assert.match(read('src-tauri/src/assets.rs'), /include_str!\("\.\.\/\.\.\/src\/asset-folders\.json"\)/);
  assert.match(read('src-tauri/src/assets.rs'), /"Valorant-Source", "cs-sim"\)\.join\("game-files"\)/);
  assert.match(read('src-tauri/src/main.rs'), /assets::with_game_files\(tauri::generate_context!\(\)\)/);
  // The command line's own dev server knows only the embedded page, so the app has to serve its page in development too.
  assert.match(JSON.parse(read('package.json')).scripts['tauri:dev'], /--no-dev-server\b/);
});

test('git holds no game file', () => {
  const ignored = read('.gitignore').split(/\r?\n/);
  for (const { folder } of folders) {
    assert.ok(ignored.some(line => line.startsWith('/assets/') && `/${folder}/`.startsWith(line)), `.gitignore misses /${folder}/`);
  }
});

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GLOVE_SKINS } from '../src/glove-skins.mjs';
import { LEGACY_SHEET_FOLDER } from '../src/legacy-pov.mjs';

// Every file the page asks for by path has to be in both packages. src/asset-folders.json lists the asset folders; this
// reads the paths out of the renderer's own source and fails when one of them is not listed, not allowed by the desktop
// shell or not shipped, so a new asset folder cannot work in the checkout and be missing from a build.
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

test('every asset path the page asks for is in a packaged folder, and in a form that folder ships', () => {
  const found = new Set();
  for (const file of ['index.html', ...sourceFiles()]) {
    for (const requested of requestedPaths(read(file))) {
      if (shell.has(requested) || workspace.test(requested)) continue;
      const sample = requested.replace(/\$\{[^}]*\}/g, 'name');
      const known = folders.find(({ folder }) => `${sample}/`.startsWith(`${folder}/`));
      assert.ok(known, `${file} asks for ${requested}, which src/asset-folders.json does not list`);
      found.add(known.folder);
      if (!path.posix.extname(sample)) continue;
      assert.ok(listed(sample), `${file} asks for ${requested}, but ${known.folder} ships only ${known.files.join(', ')}`);
      if (!requested.includes('${') && existsSync(path.join(root, known.folder))) {
        assert.ok(existsSync(path.join(root, requested)), `${file} asks for ${requested}, which does not exist`);
      }
    }
  }
  assert.deepEqual(folders.map(({ folder }) => folder).filter(folder => !found.has(folder)), [], 'every listed folder is still asked for');
});

test('the glove and stock weapon tables name only files their folders ship', () => {
  const files = [...GLOVE_SKINS.flatMap(skin => [skin.previewColorTexture, skin.previewNormalTexture]).filter(Boolean),
    ...Object.values(sheets).flat().flatMap(Object.values).map(file => LEGACY_SHEET_FOLDER + file)];
  assert.ok(files.length > 200);
  for (const file of files) {
    assert.ok(listed(file), `${file} is not in a packaged folder`);
    // The folders are generated from a local CS2 export, so a clean checkout has none of them.
    const folder = path.join(root, ...file.split('/').slice(0, 2));
    if (existsSync(folder)) assert.ok(existsSync(path.join(root, file)), `${file} is missing: run the tool that builds ${folder}`);
  }
});

test('the Electron package holds every listed folder and every module the main process requires', () => {
  for (const { folder, files } of folders) {
    for (const glob of files) assert.ok(packaged.includes(`${folder}/${glob}`), `package.json build.files misses ${folder}/${glob}`);
  }
  for (const file of shell) assert.ok(packaged.includes(file), `package.json build.files misses ${file}`);
  // And the other way round: a folder or a kind of file added to package.json alone would be missing from the Tauri build.
  for (const glob of packaged.filter(entry => entry.startsWith('assets/') && !shell.has(entry))) {
    assert.ok(folders.some(({ folder, files }) => files.some(file => `${folder}/${file}` === glob)), `src/asset-folders.json misses ${glob}`);
  }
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

test('the Tauri package embeds the same folders and puts the ones too large for an exe beside it', async t => {
  const { copyAssetFolders } = require('../tools/build-tauri-web.cjs');
  const { placeFoldersBesideExe } = require('../tools/package-tauri.cjs');
  const work = mkdtempSync(path.join(tmpdir(), 'strafe-assets-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const from = path.join(work, 'checkout'), web = path.join(work, 'web'), release = path.join(work, 'release');
  for (const { folder } of folders) {
    mkdirSync(path.join(from, folder, 'part'), { recursive: true });
    writeFileSync(path.join(from, folder, 'part', 'file.bin'), folder);
  }
  await copyAssetFolders(from, web);
  placeFoldersBesideExe(from, release);
  // A second build replaces what the first one placed.
  placeFoldersBesideExe(from, release);
  for (const { folder, besideExe } of folders) {
    const place = besideExe ? release : web, other = besideExe ? web : release;
    assert.equal(readFileSync(path.join(place, folder, 'part', 'file.bin'), 'utf8'), folder);
    assert.equal(existsSync(path.join(other, folder)), false, `${folder} is shipped once`);
  }
  const optional = folders.filter(entry => entry.optional), required = folders.find(entry => !entry.optional && !entry.besideExe);
  for (const { folder } of optional) rmSync(path.join(from, folder), { recursive: true });
  await copyAssetFolders(from, path.join(work, 'again'));
  rmSync(path.join(from, required.folder), { recursive: true });
  await assert.rejects(copyAssetFolders(from, path.join(work, 'broken')), { code: 'ENOENT' });
  // The exe serves exactly the folders this list marks.
  assert.match(read('src-tauri/src/assets.rs'), /include_str!\("\.\.\/\.\.\/src\/asset-folders\.json"\)/);
  assert.match(read('src-tauri/src/main.rs'), /assets::with_folders_beside_exe\(tauri::generate_context!\(\)\)/);
  // The command line's own dev server knows only the embedded folders, so the app has to serve its page in development too.
  assert.match(JSON.parse(read('package.json')).scripts['tauri:dev'], /--no-dev-server\b/);
});

test('every file in a listed folder is shipped', () => {
  // The page also builds names out of a folder and a table, which the scan above cannot follow: what lies there must ship.
  const filesUnder = folder => readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? filesUnder(`${folder}/${entry.name}`) : [`${folder}/${entry.name}`]);
  const left = folders.filter(({ folder }) => existsSync(path.join(root, folder))).flatMap(({ folder }) => filesUnder(folder)).filter(file => !listed(file));
  // The step samples' own list: step-sounds.mjs carries its numbers.
  assert.deepEqual(left.filter(file => file !== 'assets/audio/steps/index.json'), []);
});

test('folders embedded in the Tauri exe stay small enough to embed', () => {
  const bytes = folder => existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).reduce((sum, entry) =>
    sum + (entry.isDirectory() ? bytes(path.join(folder, entry.name)) : statSync(path.join(folder, entry.name)).size), 0) : 0;
  for (const { folder, besideExe } of folders) {
    if (!besideExe) assert.ok(bytes(path.join(root, folder)) < 512 * 1024 ** 2, `${folder} is too large to embed: mark it besideExe`);
  }
});

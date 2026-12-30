import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { folderForVideo, outputFolder, registerExportFiles, validFrameFile } = createRequire(import.meta.url)('../src/export-files.cjs');

async function setup(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'strafe-export-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = new Map();
  const app = { isPackaged: true, getPath: name => path.join(root, name) };
  const picked = [];
  let last;
  const event = { sender: { id: 1 }, ok: true };
  const files = registerExportFiles({ app, ipcMain: { handle: (name, run) => calls.set(name, run) }, dialog: { showOpenDialog: async () => picked.shift() ?? { canceled: true, filePaths: [] } },
    clipboard: {}, nativeImage: {}, windowOf: () => null, fromStudio: event => event.ok, saved: file => { last = file; } });
  return { root, app, picked, event, files, last: () => last, call: (name, ...args) => calls.get(name)(event, ...args) };
}

test('only frames, layers, sound and timing files can be named', () => {
  for (const name of ['frame_000001.png', 'depth/depth_000001.png', 'timing.json', 'sound.wav']) assert.equal(validFrameFile(name), true, name);
  for (const name of ['../a.png', 'a/b/c.png', 'a\\b.png', 'C:/a.png', 'run.exe', '/a.png', '', 'depth/../a.png']) assert.equal(validFrameFile(name), false, name);
});

test('a folder of frames is written, kept apart from the last one, and removed on cancel', async t => {
  const app = await setup(t);
  const first = await app.call('export-folder-open', { name: 'clip', quick: true });
  assert.equal(first.folder, 'clip');
  await app.call('export-folder-write', first.token, 'frame_000001.png', new Uint8Array([1, 2]).buffer);
  await Promise.all([1, 2, 3].map(n => app.call('export-folder-write', first.token, `matte/matte_00000${n}.png`, new Uint8Array([3]))));
  await assert.rejects(app.call('export-folder-write', first.token, '../escape.png', new Uint8Array([3])), /Invalid/);
  assert.equal(await app.call('export-folder-close', first.token, true), 'clip');
  assert.equal(path.basename(app.last()), 'frame_000001.png');
  const second = await app.call('export-folder-open', { name: 'clip', quick: true });
  assert.equal(second.folder, 'clip-2');
  await app.call('export-folder-write', second.token, 'depth/depth_000001.png', new Uint8Array([1]));
  await app.call('export-folder-close', second.token, false);
  assert.deepEqual(await readdir(path.join(app.root, 'videos', 'cs-sim')), ['clip']);
  await assert.rejects(app.call('export-folder-write', second.token, 'frame_000002.png', new Uint8Array([1])), /no longer open/);
});

test('a cancel leaves files alone that something else put there', async t => {
  const app = await setup(t);
  const open = await app.call('export-folder-open', { name: 'clip', quick: true });
  await app.call('export-folder-write', open.token, 'frame_000001.png', new Uint8Array([1]));
  const folder = path.join(app.root, 'videos', 'cs-sim', 'clip');
  await writeFile(path.join(folder, 'notes.txt'), 'mine');
  app.files.abandon(1);
  for (let i = 0; i < 100 && (await readdir(folder)).length > 1; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(await readdir(folder), ['notes.txt']);
});

test('the output folder is the one chosen, while it exists', async t => {
  const app = await setup(t);
  const standard = path.join(app.root, 'videos', 'cs-sim');
  assert.equal(await outputFolder(app.app), standard);
  const other = await mkdtemp(path.join(app.root, 'other-'));
  app.picked.push({ canceled: false, filePaths: [other] });
  await rm(path.join(app.root, 'userData'), { recursive: true, force: true });
  await (await import('node:fs/promises')).mkdir(path.join(app.root, 'userData'));
  const chosen = await app.call('export-output-folder', 'choose');
  assert.deepEqual([chosen.folder, chosen.custom, chosen.freeBytes > 0], [other, true, true]);
  assert.match(await readFile(path.join(app.root, 'userData', 'output-folder.json'), 'utf8'), /other-/);
  await rm(other, { recursive: true });
  assert.equal(await outputFolder(app.app), standard);
  assert.equal((await app.call('export-output-folder', 'reset')).custom, false);
});

test('each video gets a folder of its own while that is on, whatever happens to the output folder', async t => {
  const app = await setup(t), standard = path.join(app.root, 'videos', 'cs-sim');
  await mkdir(path.join(app.root, 'userData'));
  const other = await mkdtemp(path.join(app.root, 'other-'));
  assert.equal((await app.call('export-output-folder', 'get')).separate, false);
  assert.equal(await folderForVideo(app.app, standard, 'clip', 'mp4'), null);
  assert.equal((await app.call('export-output-folder', 'separate')).separate, true);
  assert.deepEqual(await folderForVideo(app.app, standard, 'clip', 'mp4'), { folder: path.join(standard, 'clip'), filePath: path.join(standard, 'clip', 'clip.mp4') });
  // The second of a name is named like its folder, so the two can be told apart anywhere.
  assert.equal((await folderForVideo(app.app, standard, 'clip', 'mp4')).filePath, path.join(standard, 'clip-2', 'clip-2.mp4'));
  app.picked.push({ canceled: false, filePaths: [other] });
  const chosen = await app.call('export-output-folder', 'choose');
  assert.deepEqual([chosen.folder, chosen.separate], [other, true]);
  const back = await app.call('export-output-folder', 'reset');
  assert.deepEqual([back.folder, back.custom, back.separate], [standard, false, true]);
  assert.equal((await app.call('export-output-folder', 'together')).separate, false);
  assert.equal(await folderForVideo(app.app, standard, 'clip', 'mp4'), null);
});

test('only the app itself may call', async t => {
  const app = await setup(t);
  app.event.ok = false;
  await assert.rejects(app.call('export-folder-open', { name: 'clip', quick: true }), /unavailable/);
  await assert.rejects(app.call('export-output-folder', 'get'), /unavailable/);
});

test('one folder per take keeps different scenes and repeated names without overwriting', async t => {
  const api = await setup(t);
  await mkdir(path.join(api.root, 'userData'));
  const root = await outputFolder(api.app);
  const key = 'local-csgo-overpass-11s-02d0f170';
  await api.call('export-output-folder', 'byTake');
  const file = async (name, id = key) => (await folderForVideo(api.app, root, name, 'mp4', id)).filePath;
  const first = await file('scene');
  await writeFile(first, 'original');
  assert.equal(await file('angle'), path.join(root, key, 'angle.mp4'));
  assert.equal(await file('scene'), path.join(root, key, 'scene (2).mp4'));
  assert.notEqual(path.dirname(await file('scene', 'local-csgo-overpass-11s-12345678')), path.dirname(first));
  assert.equal(await readFile(first, 'utf8'), 'original');
  await assert.rejects(file('scene', '../bad'));
  assert.equal((await api.call('export-output-folder', 'separate')).byTake, false);
});

// Videos made by an installed ffmpeg: what it is told, what the page may ask for, and what is left behind.
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { exportBlocked, FFMPEG_FORMATS } from '../src/export-spec.mjs';
import { encodeWav } from '../src/png-encode.mjs';

const { ffmpegArgs, formatsOf, FFMPEG_FORMATS: MADE, places, registerFfmpegExport } = createRequire(import.meta.url)('../src/ffmpeg-export.cjs');

test('the page and the main process know the same formats', () => assert.deepEqual(Object.keys(FFMPEG_FORMATS), Object.keys(MADE)));
test('frames come in raw at their rate, with the sound beside them, and the colours say what they are', () => {
  const args = ffmpegArgs('prores', { width: 1920, height: 1080, rate: [60000, 1001], sound: 'C:/a b.wav', out: 'C:/out.tmp' });
  const after = flag => args[args.indexOf(flag) + 1];
  assert.equal(after('-r'), '60000/1001');
  assert.equal(after('-s'), '1920x1080');
  assert.equal(args.lastIndexOf('-i') > args.indexOf('-i'), true);
  assert.ok(args.includes('C:/a b.wav'), 'a path is one argument, never a piece of a command line');
  assert.equal(after('-colorspace'), 'bt709');
  assert.equal(args.at(-1), 'C:/out.tmp');
  assert.ok(ffmpegArgs('hevc', { width: 2, height: 2, rate: [1, 1], sound: null, out: 'x' }).includes('-an'));
});
test('only encoders that are there are offered', () => {
  assert.deepEqual(formatsOf(' V....D libx265              libx265 H.265\n VFS... prores_ks            Apple ProRes\n A..... dnxhd  not a video\n'), ['prores', 'hevc']);
  const spec = { format: 'prores', width: 1920, height: 1080, fps: 60, seconds: 10, layers: [] };
  assert.match(exportBlocked(spec, { ffmpeg: null }), /needs ffmpeg/);
  assert.match(exportBlocked(spec, {}), /Looking/);
  assert.match(exportBlocked(spec, { ffmpeg: { formats: ['hevc'] } }), /cannot save/);
  assert.equal(exportBlocked(spec, { ffmpeg: { formats: ['prores'] } }), null);
});
test('a relative folder on the search path is never looked into', async () => {
  const found = [];
  for await (const file of places({ PATH: ['.', 'bin', path.resolve('tools')].join(path.delimiter) })) found.push(file);
  assert.equal(found.length, 1);
  assert.ok(path.isAbsolute(found[0]));
});

let real = null;
for await (const file of places()) if (await access(file).then(() => true, () => false)) { real = file; break; }
async function setup(t, destination) {
  const root = await mkdtemp(path.join(tmpdir(), 'strafe-ffmpeg-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = new Map(), open = new Set();
  let last = null;
  const event = { sender: { id: 1 }, ok: true };
  const made = registerFfmpegExport({ app: { getPath: () => root }, ipcMain: { handle: (name, run) => calls.set(name, run) }, dialog: {}, windowOf: () => null, fromStudio: event => event.ok,
    destination: destination ?? (async (_event, { name, extension, beside }) => ({ filePath: path.join(root, `${name}.${extension}`), layer: beside !== undefined })),
    opened(file, on) { open[on ? 'add' : 'delete'](file); }, saved: file => { last = file; }, sidecar: async () => {} });
  return { root, open, event, made, last: () => last, call: (name, ...args) => calls.get(name)(event, ...args) };
}
const details = { name: 'clip', format: 'prores', width: 320, height: 180, rate: [30, 1], quick: true };
const frameOf = shade => new Uint8Array(320 * 180 * 4).fill(shade);

test('a render through ffmpeg ends as a file, and a canceled one leaves nothing', { skip: real ? false : 'no ffmpeg on this computer' }, async t => {
  const app = await setup(t);
  const info = await app.call('ffmpeg-info', 'get');
  assert.ok(info.formats.includes('prores'));
  const audio = { numberOfChannels: 1, sampleRate: 48000, length: 9600, getChannelData: () => new Float32Array(9600) };
  for (const format of info.formats) {
    const file = await app.call('ffmpeg-open', { ...details, name: `clip-${format}`, format, sound: encodeWav(audio) });
    assert.equal(app.open.size, 1);
    for (let i = 0; i < 6; i++) await app.call('ffmpeg-write', file.token, frameOf(i * 40));
    const saved = await app.call('ffmpeg-close', file.token, true);
    assert.equal(saved, `clip-${format}.${MADE[format].extension}`);
    assert.ok((await stat(app.last())).size > 1000, format);
  }
  assert.equal(app.open.size, 0);
  const file = await app.call('ffmpeg-open', { ...details, name: 'gone' });
  await assert.rejects(app.call('ffmpeg-write', file.token, new Uint8Array(12)), /Invalid/);
  await app.call('ffmpeg-write', file.token, frameOf(9));
  assert.equal(await app.call('ffmpeg-close', file.token, false), null);
  assert.deepEqual((await readdir(app.root)).sort(), info.formats.map(format => `clip-${format}.${MADE[format].extension}`).sort());
});
test('the folder made for one video goes again when it is canceled, and stays with it when it is saved', { skip: real ? false : 'no ffmpeg on this computer' }, async t => {
  let folder;
  const app = await setup(t, async (_event, { name, extension }) => { await mkdir(folder); return { filePath: path.join(folder, `${name}.${extension}`), folder, layer: false }; });
  for (const commit of [false, true]) {
    folder = path.join(app.root, commit ? 'kept' : 'gone');
    const file = await app.call('ffmpeg-open', details);
    await app.call('ffmpeg-write', file.token, frameOf(9));
    await app.call('ffmpeg-close', file.token, commit);
  }
  assert.deepEqual(await readdir(app.root), ['kept']);
  assert.equal((await readdir(path.join(app.root, 'kept'))).length, 1);
});
test('a page cannot ask for anything else', async t => {
  const app = await setup(t);
  for (const wrong of [{ format: 'gif' }, { format: 'constructor' }, { width: 3 }, { height: 9000 }, { rate: ['30', 1] }, { sound: 'C:/secret.wav' }]) await assert.rejects(app.call('ffmpeg-open', { ...details, ...wrong }), /unavailable/, JSON.stringify(wrong));
  app.event.ok = false;
  await assert.rejects(app.call('ffmpeg-info', 'get'), /unavailable/);
});

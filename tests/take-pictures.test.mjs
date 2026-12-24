import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import pictures from '../src/take-pictures.cjs';
import takeFiles from '../src/take-files.cjs';
import recentTakes from '../src/recent-takes.cjs';
import { autosaveName } from '../src/take-autosave.mjs';
import { takeKills } from '../src/kill-feed.mjs';
import { createTakePicture, pictureCrop } from '../src/take-picture.mjs';

const jpeg = (size = 400, fill = 7) => { const bytes = new Uint8Array(size).fill(fill); bytes.set([0xff, 0xd8, 0xff]); bytes.set([0xff, 0xd9], size - 2); return bytes; };
async function inFolder(run) {
  const folder = await mkdtemp(path.join(tmpdir(), 'strafe-take-pictures-'));
  try { await run(folder); } finally { await rm(folder, { recursive: true, force: true, maxRetries: 5 }); }
}

test('only whole JPEG files of a small size are pictures', () => {
  assert.equal(pictures.validPicture(jpeg()), true);
  assert.equal(pictures.validPicture(jpeg(201 * 1024)), false, 'too large');
  assert.equal(pictures.validPicture(jpeg().subarray(0, 300)), false, 'cut short');
  assert.equal(pictures.validPicture(new Uint8Array(400)), false);
  assert.equal(pictures.validPicture('\xff\xd8\xff'), false);
});

test('a picture is kept under its take, replaced only when asked, and leaves with it', () => inFolder(async folder => {
  const name = 'local-nuke-29s-c431189e';
  assert.equal(await pictures.savePicture(folder, name, jpeg(400, 1)), true);
  assert.equal(await pictures.savePicture(folder, name, jpeg(400, 2)), false);
  assert.equal((await pictures.readPicture(folder, name))[50], 1);
  assert.equal(await pictures.savePicture(folder, name, jpeg(400, 3), { replace: true }), true);
  assert.equal((await pictures.readPicture(folder, name))[50], 3);
  assert.deepEqual(await readdir(folder), [`${name}.jpg`], 'no temporary files stay');
  await pictures.removePicture(folder, name);
  assert.equal(await pictures.readPicture(folder, name), null);
  for (const bad of ['../escape', 'a/b', 'A.jpg', '', null]) await assert.rejects(pictures.savePicture(folder, bad, jpeg()), /Invalid picture name/);
  await assert.rejects(pictures.savePicture(folder, name, new Uint8Array(400)), /Invalid picture\./);
}));

test('the oldest pictures go when there are too many', () => inFolder(async folder => {
  assert.deepEqual(pictures.picturesToDrop([{ name: 'a', modified: 1 }, { name: 'b', modified: 3 }, { name: 'c', modified: 2 }], 2), ['a']);
  for (const [index, name] of ['one', 'two', 'three'].entries()) {
    await pictures.savePicture(folder, name, jpeg(), { limit: 3 });
    await utimes(path.join(folder, `${name}.jpg`), new Date(1e12 + index * 1e6), new Date(1e12 + index * 1e6));
  }
  await pictures.savePicture(folder, 'four', jpeg(), { limit: 3 });
  assert.deepEqual((await readdir(folder)).sort(), ['four.jpg', 'three.jpg', 'two.jpg']);
}));

// Six people: one teammate and five enemies.
function takeWithKills(count = 700) {
  const row = hp => [1, 0, 1, 0, 0, hp, false];
  const frames = Array.from({ length: count }, (_, tick) => ({ x: tick / 10, y: 0, z: 2, yaw: tick / 100, shot: tick === 300 || tick === 520,
    boostTeammate: { x: 4, y: 0, z: 1 },
    // The teammate falls at 100, an enemy at 300, two of them together at 520.
    bots: [row(tick >= 100 ? 0 : 100), row(tick >= 300 ? 0 : 100), row(tick >= 520 ? 0 : 60), row(tick >= 520 ? 0 : 20), row(100), row(100)] }));
  return { format: 'valorant-source-replay', version: 1, mapId: 'local-nuke', checkpointId: 'spawn', tickRate: 128, frames, events: [{ tick: 4, type: 'jump' }, { tick: 9, type: 'bhop' }], team: 'ct' };
}

test('a take read in slices has the kills and the key the editor gives it', async () => {
  for (const count of [530, 700, 1024]) {
    const take = takeWithKills(count);
    const details = await takeFiles.describeTake(JSON.stringify(take));
    assert.equal(details.frames, count);
    assert.equal(details.kills, takeKills(take).length);
    assert.equal(details.kills, 3);
    assert.equal(details.key, autosaveName(take, (count - 1) / 128));
  }
  assert.deepEqual(await takeFiles.describeTake('{"format":"x"}'), { valid: false });
});

test('details of a take file are read once, one file at a time, and kept between starts', () => inFolder(async folder => {
  const cache = path.join(folder, 'take-details.json');
  let reads = 0, open = 0;
  const read = async file => { reads++; assert.equal(++open, 1, 'one at a time'); await new Promise(resolve => setTimeout(resolve, 5)); open--; if (file === 'bad') throw new Error('gone'); return { valid: true, mapId: file }; };
  const file = name => ({ path: name, size: 5, modified: 9 });
  const details = takeFiles.createTakeDetails(cache, { read, writeDelay: 0 });
  const rows = await Promise.all([file('a'), file('b'), file('a'), file('bad')].map(details.of));
  assert.deepEqual(rows.map(row => row.mapId ?? row.valid), ['a', 'b', 'a', undefined]);
  assert.equal(reads, 3);
  assert.equal(details.peek({ ...file('a'), modified: 10 }), undefined, 'a changed file is read again');
  for (let tries = 0; tries < 100 && !(await readFile(cache, 'utf8').catch(() => '')).includes('b|5|9'); tries++) await new Promise(resolve => setTimeout(resolve, 10));
  const later = takeFiles.createTakeDetails(cache, { read });
  assert.deepEqual(await later.of(file('b')), { valid: true, mapId: 'b' });
  assert.equal(reads, 3);
}));

test('a take that cannot be read for a moment is not remembered as a bad one', () => inFolder(async folder => {
  const file = { path: 'a.json', size: 1, modified: 1 };
  let locked = true;
  const details = takeFiles.createTakeDetails(path.join(folder, 'details.json'), { writeDelay: 0, read: async () => { if (locked) throw new Error('EBUSY'); return { valid: true, kills: 2 }; } });
  assert.notEqual((await details.of(file)).valid, false);
  assert.equal(details.peek(file), undefined);
  locked = false;
  assert.deepEqual(await details.of(file), { valid: true, kills: 2 });
}));

test('takes saved under a name of their own are listed when asked for, and marked', () => inFolder(async folder => {
  for (const name of ['Scene1.json', 'clip.take.json', 'notes.txt']) await writeFile(path.join(folder, name), '{}');
  assert.deepEqual((await recentTakes.listTakeFiles(folder)).map(file => file.name), ['clip']);
  const all = await recentTakes.listTakeFiles(folder, { anyJson: true });
  assert.deepEqual(all.map(file => [file.name, file.plain === true]).sort(), [['Scene1', true], ['clip', false]]);
}));

test('the picture is the 16:9 middle of the canvas', () => {
  assert.deepEqual(pictureCrop(1600, 900), { x: 0, y: 0, width: 1600, height: 900 });
  assert.deepEqual(pictureCrop(1000, 900), { x: 0, y: 169, width: 1000, height: 563 });
  assert.deepEqual(pictureCrop(3000, 900), { x: 700, y: 0, width: 1600, height: 900 });
});

test('a picture waits for its moment, an edit replaces it, and a closed take has none taken', async () => {
  let fire;
  const saved = [], waits = [];
  const picture = createTakePicture({ save: async (...args) => { saved.push(args); return true; }, setTimer: (fn, ms) => { fire = fn; waits.push(ms); return 1; }, clearTimer() { fire = null; },
    grab: async (_canvas, crop) => crop.width, shrink: async bitmap => bitmap, idle: fn => fn() });
  const canvas = { width: 1600, height: 900 };
  picture.want('a');
  assert.equal(picture.due, false);
  fire();
  assert.equal(picture.due, true);
  await picture.take(canvas);
  assert.equal(picture.due, false);
  assert.deepEqual(saved, [['a', 1600, false]]);
  picture.want('a', { replace: true });
  assert.ok(waits[1] > waits[0], 'edits come one after the other');
  fire();
  await picture.take(canvas);
  assert.deepEqual(saved[1], ['a', 1600, true]);
  picture.want('b');
  picture.cancel();
  assert.equal(await picture.take(canvas), false);
  assert.equal(saved.length, 2);
});

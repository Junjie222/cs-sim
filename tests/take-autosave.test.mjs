import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { autosaveName, createAutosaver, parseAutosaveName, takeFingerprint } from '../src/take-autosave.mjs';
import recentTakes from '../src/recent-takes.cjs';

const take = (overrides = {}) => ({
  format: 'take', version: 1, mapId: 'local-mirage', checkpointId: 'start', tickRate: 64,
  frames: Array.from({ length: 40 }, (_, tick) => ({ x: tick * 0.1, y: 1.5, z: -tick * 0.05, yaw: tick / 40 })),
  events: [{ tick: 3, type: 'bhop' }],
  ...overrides,
});

test('a take keeps its fingerprint through edits and a save and load, and another take gets its own', () => {
  const original = take();
  const edited = { ...original, edit: { cameraKeys: [{ t: 1, x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }] } };
  const reloaded = JSON.parse(JSON.stringify(edited));
  assert.match(takeFingerprint(original), /^[0-9a-f]{8}$/);
  assert.equal(takeFingerprint(edited), takeFingerprint(original));
  assert.equal(takeFingerprint(reloaded), takeFingerprint(original));
  const moved = take();
  moved.frames[39] = { ...moved.frames[39], x: 9 };
  assert.notEqual(takeFingerprint(moved), takeFingerprint(original));
  assert.notEqual(takeFingerprint(take({ mapId: 'local-dust2' })), takeFingerprint(original));
  assert.match(takeFingerprint({}), /^[0-9a-f]{8}$/, 'an empty take still gets a name');
});

test('autosave names carry the map and length and read back', () => {
  const name = autosaveName(take(), 26.6);
  assert.equal(name, `local-mirage-27s-${takeFingerprint(take())}`);
  assert.deepEqual(parseAutosaveName(name), { mapId: 'local-mirage', seconds: 27, fingerprint: takeFingerprint(take()) });
  assert.match(autosaveName(take({ mapId: 'Weird Map!' }), 3), /^weird-map-3s-[0-9a-f]{8}$/);
  assert.match(autosaveName(take({ mapId: undefined }), NaN), /^take-0s-[0-9a-f]{8}$/);
  assert.ok(recentTakes.validRecentName(autosaveName(take({ mapId: 'x'.repeat(200) }), 9999)), 'names fit the main process check');
  assert.equal(parseAutosaveName('my-saved-take'), null);
  assert.equal(parseAutosaveName(undefined), null);
});

function fakeTimers() {
  const timers = new Map();
  let next = 1;
  return {
    setTimer: (fn, delay) => { timers.set(next, { fn, delay }); return next++; },
    clearTimer: id => timers.delete(id),
    run() { const due = [...timers.values()]; timers.clear(); for (const { fn } of due) fn(); },
    get count() { return timers.size; },
  };
}

test('the autosaver waits for edits to pause, writes the latest edit once and flushes on demand', async () => {
  const timers = fakeTimers();
  const writes = [];
  const saver = createAutosaver((name, text) => { writes.push([name, text]); }, { delay: 1500, ...timers });
  let edit = 1;
  saver.schedule('take-a', () => `edit ${edit}`);
  edit = 2;
  saver.schedule('take-a', () => `edit ${edit}`);
  assert.equal(timers.count, 1, 'a later edit restarts the wait');
  assert.equal(saver.pending, true);
  edit = 3;
  timers.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [['take-a', 'edit 3']], 'the text is built when the save happens');
  assert.equal(saver.pending, false);

  saver.schedule('take-a', () => 'edit 4');
  assert.equal(await saver.flush(), true);
  assert.equal(timers.count, 0);
  assert.equal(await saver.flush(), false, 'nothing left to write');
  assert.deepEqual(writes.at(-1), ['take-a', 'edit 4']);

  saver.schedule('take-a', () => 'edit 5');
  saver.schedule('take-b', () => 'other take');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes.at(-1), ['take-a', 'edit 5'], 'switching takes saves the previous one first');
  await saver.flush();
  assert.deepEqual(writes.at(-1), ['take-b', 'other take']);

  saver.schedule('take-c', () => null);
  assert.equal(await saver.flush(), false, 'a closed take writes nothing');
  saver.schedule('take-c', () => 'dropped');
  saver.cancel();
  assert.equal(await saver.flush(), false);
  assert.equal(writes.length, 4);
});

test('autosave failures are reported, not thrown', async () => {
  const errors = [];
  const saver = createAutosaver(() => { throw new Error('disk full'); }, { onError: error => errors.push(error.message), ...fakeTimers() });
  saver.schedule('take', () => 'text');
  assert.equal(await saver.flush(), false);
  saver.schedule('take', () => { throw new Error('bad edit'); });
  assert.equal(await saver.flush(), false);
  assert.deepEqual(errors, ['disk full', 'bad edit']);
});

test('recent takes are written whole, replaced in place and capped at the newest few', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'strafe-recent-takes-'));
  try {
    await recentTakes.writeRecentTake(folder, 'local-mirage-27s-aaaaaaaa', '{"v":1}', 3);
    await recentTakes.writeRecentTake(folder, 'local-mirage-27s-aaaaaaaa', '{"v":2}', 3);
    assert.equal(await readFile(path.join(folder, 'local-mirage-27s-aaaaaaaa.take.json'), 'utf8'), '{"v":2}');
    for (const [index, name] of ['b', 'c', 'd'].entries()) {
      await recentTakes.writeRecentTake(folder, `local-dust2-5s-${name.repeat(8)}`, '{}', 3);
      const when = new Date(Date.now() + (index + 1) * 1000);
      await utimes(path.join(folder, `local-dust2-5s-${name.repeat(8)}.take.json`), when, when);
    }
    await recentTakes.writeRecentTake(folder, 'local-dust2-5s-dddddddd', '{"newest":true}', 3);
    const files = (await readdir(folder)).sort();
    assert.deepEqual(files, ['local-dust2-5s-bbbbbbbb.take.json', 'local-dust2-5s-cccccccc.take.json', 'local-dust2-5s-dddddddd.take.json'],
      'the oldest take is dropped and no temporary files remain');
    const listed = await recentTakes.listTakeFiles(folder);
    assert.equal(listed.length, 3);
    assert.ok(listed.every((file, index) => index === 0 || listed[index - 1].modified >= file.modified), 'newest first');
    await assert.rejects(recentTakes.writeRecentTake(folder, '../escape', '{}'), /Invalid take name/);
    await assert.rejects(recentTakes.writeRecentTake(folder, 'ok-name', ''), /Invalid take/);
    assert.deepEqual(await recentTakes.listTakeFiles(path.join(folder, 'missing')), []);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

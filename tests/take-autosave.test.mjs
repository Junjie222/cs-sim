import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AUTOSAVE_READY_POLL_MS, autosaveName, createAutosaver, createTakeTextCache, parseAutosaveName, takeFingerprint, takeTextWithEdit } from '../src/take-autosave.mjs';
import { createRecorder, parseReplay, takeRecordedFramesJson } from '../src/replay.mjs';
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
    delays: () => [...timers.values()].map(({ delay }) => delay),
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

test('cached take text matches a full stringify, with and without an edit, sliced or all at once', () => {
  const edit = { cameraKeys: [{ t: 1, x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }], trimIn: 0.25 };
  const recorded = take({ frames: Array.from({ length: 700 }, (_, tick) => ({ x: tick * 0.1, y: 1.5, z: -tick, yaw: tick / 7, bots: [[1, 2, 3, 0, 0, 100, false]] })) });
  const loaded = { ...recorded, mapProps: [{ id: 1 }], edit: { trimOut: 3 } };
  for (const source of [recorded, loaded]) {
    const { edit: _old, ...plain } = source;
    const timers = fakeTimers();
    let clock = 0;
    // Each clock read moves 2.5 ms, so a 4 ms budget writes two 256-frame slices per task.
    const cache = createTakeTextCache({ queueTask: timers.setTimer, now: () => (clock += 2.5), sliceFrames: 256 });
    assert.equal(cache.prepare(source), false);
    assert.equal(timers.count, 1, 'the rest of the frames wait for a later task');
    assert.equal(cache.prepare(source), false, 'preparing again queues nothing more');
    assert.equal(timers.count, 1);
    timers.run();
    assert.equal(timers.count, 0, 'all 700 frames are written in two tasks');
    assert.equal(cache.prepare(source), true);
    assert.equal(cache.text(source, undefined), JSON.stringify(plain));
    assert.equal(cache.text(source, edit), JSON.stringify({ ...source, edit }));
    const direct = createTakeTextCache();
    assert.equal(direct.text(source, edit), JSON.stringify({ ...source, edit }), 'text() finishes the frames at once');
  }
  assert.equal(takeTextWithEdit('{"a":1}', { b: 2 }), '{"a":1,"edit":{"b":2}}');
});

test('a recorder that keeps its text gives the same take text and stops at its text limit', () => {
  const pose = { x: 1, y: 0, z: 2, vx: 0, vy: 0, vz: 0, yaw: 0.5, pitch: 0, grounded: true, crouched: false };
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128, keepText: true });
  for (let tick = 0; tick < 2100; tick++) {
    recorder.capture({ ...pose, x: tick / 100 }, tick % 300 === 0 ? ['jump'] : [], { weapon: 0, health: 100, bots: [[tick / 50, 0, 3, 0.25, 0, 100, false]] });
  }
  const recording = recorder.finish();
  const cache = createTakeTextCache({ framesJson: takeRecordedFramesJson });
  assert.equal(cache.prepare(recording), true, 'a recording that kept its text is ready at once');
  const text = cache.text(recording, { trimIn: 1 });
  assert.equal(text, JSON.stringify({ ...recording, edit: { trimIn: 1 } }));
  assert.equal(parseReplay(text, ['local-mirage']).frames.length, 2100);
  assert.equal(takeRecordedFramesJson(recording), undefined, 'the recorded text is handed over once, not kept twice');
  assert.equal(cache.text(recording, undefined), JSON.stringify(recording));
  assert.equal(takeRecordedFramesJson(createRecorder({ mapId: 'local-mirage', tickRate: 128 }).finish()), undefined);

  const capped = createRecorder({ mapId: 'local-mirage', tickRate: 128, keepText: true, maxTextLength: 2000 });
  let kept = 0;
  while (capped.capture({ ...pose, x: kept / 100 })) kept++;
  assert.equal(capped.full, true);
  assert.ok(kept > 5 && kept < 40, `${kept} frames fill 2000 characters`);
  assert.ok(takeRecordedFramesJson(capped.finish()).length < 2200);

  // Events and map props count against the same limit, so a take with busy props still fits.
  let step = 0;
  const props = createRecorder({ mapId: 'local-mirage', sceneSha256: 'b'.repeat(64), tickRate: 128, keepText: true, maxTextLength: 2000,
    readMapProps: () => [{ id: 'door', meshSha256: 'a'.repeat(64), p: [(step++ * 37) % 11, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], visible: true }] });
  let propKept = 0;
  while (props.capture({ ...pose, x: propKept / 100 }, ['jump'])) propKept++;
  assert.ok(propKept < kept, `${propKept} frames with a moving prop and an event each fill 2000 characters, fewer than ${kept} without`);
  const propTake = props.finish();
  const header = JSON.stringify({ ...propTake, frames: [], events: [], mapProps: [] }).length;
  assert.ok(JSON.stringify(propTake).length < header + 2000 + 400, 'the take passes the limit by one tick at most');
  assert.ok(JSON.stringify([propTake.mapProps, propTake.events]).length > 500, 'props and events took a real share');
});

test('a debounced autosave waits for the take text to finish writing; a flush does not', async () => {
  const timers = fakeTimers();
  const queued = [];
  let clock = 0;
  const cache = createTakeTextCache({ queueTask: fn => queued.push(fn), now: () => (clock += 5), sliceFrames: 10 });
  const loaded = take({ frames: Array.from({ length: 35 }, (_, tick) => ({ x: tick, y: 1, z: 0, yaw: 0 })) });
  const writes = [];
  let built = 0;
  const saver = createAutosaver((name, text) => { writes.push([name, text]); }, { delay: 1500, ...timers });
  const build = () => { built++; return cache.text(loaded, { trimIn: 1 }); };
  cache.prepare(loaded);
  saver.schedule('take', build, { ready: () => cache.prepare(loaded) });
  timers.run();
  assert.equal(built, 0, 'the save does not build the text while slices remain');
  assert.equal(timers.count, 1);
  assert.equal([...timers.delays()][0], AUTOSAVE_READY_POLL_MS, 'it checks again shortly');
  while (queued.length) queued.shift()();
  timers.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(built, 1);
  assert.deepEqual(writes, [['take', JSON.stringify({ ...loaded, edit: { trimIn: 1 } })]]);

  // Closing the take cannot wait: flush writes it now, finishing the frames in one go.
  const other = take({ frames: Array.from({ length: 35 }, (_, tick) => ({ x: -tick, y: 1, z: 0, yaw: 0 })) });
  cache.prepare(other);
  saver.schedule('other', () => cache.text(other, undefined), { ready: () => cache.prepare(other) });
  assert.equal(await saver.flush(), true);
  assert.deepEqual(writes.at(-1), ['other', JSON.stringify(other)]);
  assert.equal(timers.count, 0);
});

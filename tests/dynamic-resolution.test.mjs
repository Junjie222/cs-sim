import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDynamicResolution, createLiveResolution, DEFAULT_MINIMUM_SCALE, gpuBudgetMs, predictGpuMs, validMinimumScale, validResolutionMode,
} from '../src/dynamic-resolution.mjs';
import { createGpuTimer } from '../src/gpu-timer.mjs';

// A GPU whose frame takes `cost(now)` ms at full resolution, drawn as fast as it can and timed three frames late.
function play(controller, { seconds, cost, budgetMs, minScale = 0.5, from = 0 }) {
  const late = [];
  const changes = [];
  const times = [];
  let now = from;
  let scale = controller.scale;
  while (now < from + seconds * 1000) {
    const ms = predictGpuMs(cost(now), 1, scale);
    late.push([ms, scale]);
    times.push([now, ms]);
    now += Math.max(2, ms);
    if (late.length > 3) {
      const next = controller.sample(...late.shift(), { now, budgetMs, minScale });
      if (next !== scale) changes.push([now, next]);
      scale = next;
    }
  }
  return { changes, times, now, scale };
}

test('the settings drop junk, and off is the default', () => {
  assert.equal(validResolutionMode('auto'), 'auto');
  assert.equal(validResolutionMode(undefined), 'off');
  assert.equal(validResolutionMode('on'), 'off');
  assert.equal(validMinimumScale('0.5'), 0.5);
  assert.equal(validMinimumScale(0.1), DEFAULT_MINIMUM_SCALE);
  assert.equal(validMinimumScale(undefined), DEFAULT_MINIMUM_SCALE);
});

test('the budget is 120 frames a second, or a lower frame rate limit, and never more', () => {
  assert.ok(gpuBudgetMs(0) < 1000 / 120 && gpuBudgetMs(0) > 7);
  assert.equal(gpuBudgetMs(0), gpuBudgetMs(120));
  assert.ok(gpuBudgetMs(60) > 14 && gpuBudgetMs(60) < 1000 / 60);
  // A limit of 240 is a ceiling: the picture is not made softer to reach it.
  assert.equal(gpuBudgetMs(240), gpuBudgetMs(120));
});

test('a GPU with room keeps full resolution', () => {
  const { changes } = play(createDynamicResolution(), { seconds: 5, cost: () => 5, budgetMs: 7.5 });
  assert.deepEqual(changes, []);
});

test('a GPU that is too slow is brought under the budget within a second and stays there', () => {
  const { changes, times, scale } = play(createDynamicResolution(), { seconds: 20, cost: () => 11, budgetMs: 7.5 });
  assert.ok(changes[0][0] < 400, `first change after ${changes[0][0]} ms`);
  assert.ok(scale < 0.85 && scale >= 0.5);
  assert.ok(times.filter(([at]) => at > 1000).every(([, ms]) => ms <= 7.5), 'the budget holds');
  assert.ok(changes.length <= 3, `${changes.length} changes in 20 s of the same load`);
});

test('a GPU that is far too slow does not have to draw a whole window first', () => {
  const { changes } = play(createDynamicResolution(), { seconds: 5, cost: () => 150, budgetMs: 7.5 });
  assert.ok(changes[0][0] < 2000, `first change after ${changes[0][0]} ms`);
});

test('a GPU just over the budget loses only a little resolution', () => {
  const { scale } = play(createDynamicResolution(), { seconds: 10, cost: () => 7.6, budgetMs: 7.5 });
  assert.ok(scale >= 0.85 && scale < 1, `${scale}`);
});

test('a few long frames change nothing: a smoke going up, a texture arriving', () => {
  const spikes = new Set([40, 41, 200, 300, 301, 302, 303, 304, 305]);
  let frame = 0;
  const { changes } = play(createDynamicResolution(), { seconds: 6, cost: () => spikes.has(frame++) ? 60 : 6, budgetMs: 7.5 });
  assert.deepEqual(changes, []);
});

test('the first slow frames after a map has loaded change nothing', () => {
  let frame = 0;
  const { changes } = play(createDynamicResolution(), { seconds: 4, cost: () => frame++ < 7 ? 40 : 5, budgetMs: 7.5, from: 100_000 });
  assert.deepEqual(changes, []);
});

test('time another program has the GPU for does not lower the resolution', () => {
  // As measured beside a game: most frames take 1 to 6 ms, every third is held up for 9 to 16 ms.
  let frame = 0;
  const { changes } = play(createDynamicResolution(), { seconds: 30, cost: () => ++frame % 3 ? 5 : 9 + frame * 5 % 8, budgetMs: 7.5 });
  assert.deepEqual(changes, []);
});

test('frames that wait for the CPU, or that already come at the target, keep full resolution', () => {
  const run = (ms, frameMs, budgetMs = 7.5) => {
    const controller = createDynamicResolution();
    for (let now = 0; now < 20_000; now += frameMs) controller.sample(predictGpuMs(ms, 1, controller.scale), controller.scale, { now, budgetMs, minScale: 0.7, frameMs });
    return controller.scale;
  };
  assert.equal(run(9, 16), 1, 'the CPU takes 16 ms');
  assert.equal(run(7.4, 8.2), 1, '122 frames a second');
  assert.equal(run(14.6, 1000 / 60, 15), 1, 'held at a limit of 60');
  assert.ok(run(15, 15.2) < 1, 'the GPU is the limit');
});

test('the resolution comes back when the CPU has become the limit', () => {
  const controller = createDynamicResolution();
  const busy = play(controller, { seconds: 3, cost: () => 14, budgetMs: 7.5 });
  assert.ok(busy.scale < 0.75);
  let { now } = busy;
  for (const end = now + 5000; now < end; now += 20) controller.sample(predictGpuMs(11, 1, controller.scale), controller.scale, { now, budgetMs: 7.5, minScale: 0.5, frameMs: 20 });
  assert.equal(controller.scale, 1);
});

test('the resolution goes back up soon after there is room, in few changes', () => {
  const controller = createDynamicResolution();
  const busy = play(controller, { seconds: 3, cost: () => 14, budgetMs: 7.5 });
  assert.ok(busy.scale < 0.75);
  const calm = play(controller, { seconds: 10, cost: () => 4, budgetMs: 7.5, from: busy.now });
  assert.equal(calm.scale, 1);
  const gaps = calm.changes.map(([at], i) => i ? at - calm.changes[i - 1][0] : at - busy.now);
  assert.ok(gaps.every(gap => gap >= 490), `never faster than twice a second: ${gaps.map(Math.round)}`);
  assert.ok(calm.changes.length <= 2 && calm.changes.at(-1)[0] - busy.now < 1500, `full again after ${calm.changes.at(-1)[0] - busy.now} ms`);
});

test('a load between two steps does not make the resolution swing', () => {
  // The real cost grows faster with the pixels than the model expects, so a step up that looks fine is too much.
  const controller = createDynamicResolution();
  const budgetMs = 7.5;
  const late = [];
  let now = 0, scale = 1, changes = 0;
  while (now < 60_000) {
    const ms = 11.5 * scale ** 2.6;
    late.push([ms, scale]);
    now += ms;
    if (late.length <= 3) continue;
    const next = controller.sample(...late.shift(), { now, budgetMs, minScale: 0.5 });
    if (next !== scale) changes++;
    scale = next;
  }
  assert.ok(changes <= 14, `${changes} changes in a minute`);
});

test('when fewer pixels do not make frames faster, the resolution goes back up and is left alone for a while', () => {
  // The GPU waits for the CPU inside the frame: about 10 ms at any resolution, with some noise and a long frame now and then.
  const controller = createDynamicResolution();
  const late = [];
  let now = 0, scale = 1, index = 0;
  let lowMs = 0, firstLow = Infinity;
  const run = (until, cost) => {
    while (now < until) {
      index += 1;
      const ms = cost(scale) * (0.8 + index * 7 % 5 / 10) * (index % 97 ? 1 : 5);
      late.push([ms, scale]);
      now += ms;
      if (scale < 1) { lowMs += ms; firstLow = Math.min(firstLow, now); }
      if (late.length > 3) scale = controller.sample(...late.shift(), { now, budgetMs: 7.5, minScale: 0.5 });
    }
  };
  run(60_000, () => 10);
  assert.ok(firstLow < 500, 'it is tried');
  assert.ok(lowMs < 60_000 * 0.03, `${lowMs} ms of a minute at a low resolution for nothing`);
  // A load that pixels do make a difference to is met soon all the same.
  firstLow = Infinity;
  const before = now;
  run(now + 3000, share => predictGpuMs(20, 1, share));
  assert.ok(firstLow < before + 1000 && scale < 0.7, `after ${firstLow - before} ms, ${scale}`);
});

test('a resolution that helps but is not enough is kept, and compared less and less often', () => {
  const { changes, scale } = play(createDynamicResolution(), { seconds: 240, cost: () => 20, budgetMs: 7.5 });
  assert.equal(scale, 0.5);
  const comparisons = changes.filter(([, to]) => to === 0.75).map(([at]) => at);
  assert.ok(comparisons.length >= 2 && comparisons.length <= 5, `${comparisons.length} comparisons in four minutes`);
  assert.ok(comparisons[2] - comparisons[1] > (comparisons[1] - comparisons[0]) * 1.8);
  // Each lasts a fraction of a second.
  const back = changes.filter(([, to]) => to === 0.5).map(([at]) => at).slice(1);
  comparisons.forEach((at, i) => assert.ok(back[i] - at < 700));
});

test('the minimum holds, whatever the load, and a raised minimum applies at once', () => {
  const controller = createDynamicResolution();
  const { scale } = play(controller, { seconds: 3, cost: () => 60, budgetMs: 7.5, minScale: 0.7 });
  assert.equal(scale, 0.7);
  assert.equal(controller.sample(60, 0.7, { now: 4000, budgetMs: 7.5, minScale: 0.8 }), 0.8);
  controller.reset();
  assert.equal(controller.scale, 1);
});

test('frames drawn before the last change do not count toward the next', () => {
  const controller = createDynamicResolution();
  const options = { now: 0, budgetMs: 7.5, minScale: 0.5 };
  for (let i = 0; i < 24; i++) controller.sample(12, 1, { ...options, now: i * 12 });
  const { scale } = controller;
  assert.ok(scale < 1);
  for (let i = 24; i < 60; i++) controller.sample(12, 1, { ...options, now: i * 12 });
  assert.equal(controller.scale, scale);
});

function timerGl({ extension = true } = {}) {
  const queries = [];
  const gl = {
    QUERY_RESULT_AVAILABLE: 'available', QUERY_RESULT: 'result', disjoint: false, lost: false, open: null, queries,
    isContextLost: () => gl.lost,
    getExtension: () => extension ? { TIME_ELAPSED_EXT: 'elapsed', GPU_DISJOINT_EXT: 'disjoint' } : null,
    createQuery() { const query = { ns: null }; queries.push(query); return query; },
    deleteQuery(query) { query.deleted = true; },
    beginQuery(_, query) { assert.equal(gl.open, null, 'timer queries cannot nest'); gl.open = query; query.ns = null; },
    endQuery() { gl.open = null; },
    getQueryParameter(query, name) {
      if (name === 'available') return query.ns !== null;
      assert.notEqual(query.ns, null, 'a result is never asked for before it is there: that would wait for the GPU');
      return query.ns;
    },
    getParameter: name => name === 'disjoint' && gl.disjoint,
  };
  return gl;
}

test('the GPU timer reports finished frames only, reuses its queries and drops times from a changed clock', () => {
  const gl = timerGl();
  const timer = createGpuTimer({ frames: 3 });
  const results = [];
  const record = (ms, tag) => results.push([ms, tag]);
  for (let i = 0; i < 3; i++) { assert.equal(timer.begin(gl, i), true); timer.end(); }
  assert.equal(timer.begin(gl, 3), false, 'no more than three outstanding');
  timer.end();
  timer.poll(record);
  assert.deepEqual(results, []);
  gl.queries[0].ns = 4e6;
  gl.queries[1].ns = 5.5e6;
  timer.poll(record);
  assert.deepEqual(results, [[4, 0], [5.5, 1]]);
  assert.equal(timer.begin(gl, 4), true);
  timer.end();
  assert.equal(gl.queries.length, 3);
  gl.disjoint = true;
  for (const query of gl.queries) query.ns = 9e6;
  timer.poll(record);
  assert.equal(results.length, 2);
  gl.lost = true;
  assert.equal(timer.begin(gl, 5), false);
  timer.poll(record);
  gl.lost = false;
  assert.equal(timer.begin(gl, 6), true, 'a restored context is timed again');
  timer.end();
  // Lost with every result in: the queries kept for reuse are gone as well.
  gl.disjoint = false;
  gl.queries.at(-1).ns = 1e6;
  timer.poll(record);
  const made = gl.queries.length;
  gl.lost = true;
  timer.poll(record);
  gl.lost = false;
  assert.equal(timer.begin(gl, 7), true);
  timer.end();
  assert.equal(gl.queries.length, made + 1, 'a query of the lost context is not used again');
  timer.dispose();
});

test('live resolution is 1 unless it may adapt, and falls back to fence times without timer queries', () => {
  const gl = timerGl();
  const live = createLiveResolution();
  const adaptive = { adaptive: true, limit: 0, minScale: 0.5 };
  let now = 0;
  const frame = (full, options) => {
    const scale = live.next(now, options), ms = predictGpuMs(full, 1, scale);
    if (live.begin(gl)) { live.end(); gl.queries.at(-1).ns ??= ms * 1e6; }
    for (const query of gl.queries) query.ns ??= ms * 1e6;
    now += ms;
    return scale;
  };
  for (let i = 0; i < 10; i++) assert.equal(frame(20, { adaptive: false }), 1);
  assert.equal(gl.queries.length, 0, 'nothing is timed while it is off');
  for (let i = 0; i < 80; i++) frame(20, adaptive);
  assert.ok(live.scale < 0.8);
  assert.equal(live.needsFences(), false);
  assert.equal(frame(20, { adaptive: false }), 1, 'a paused or exported frame is whole');
  assert.ok(frame(20, adaptive) < 0.8, 'and play goes on where it was');
  now += 5000;
  assert.equal(frame(20, adaptive), 1, 'play after a long pause starts at full resolution');
  for (let i = 0; i < 80; i++) frame(20, adaptive);
  assert.ok(live.scale < 0.8);
  live.reset();
  assert.equal(frame(3, adaptive), 1);
  live.hold(0.9);
  assert.equal(frame(3, { adaptive: false }), 0.9, 'held for a picture check');
  live.hold();
  assert.equal(frame(3, { adaptive: false }), 1);

  const bare = timerGl({ extension: false });
  const fenced = createLiveResolution();
  fenced.next(0, adaptive);
  assert.equal(fenced.begin(bare), false);
  assert.equal(fenced.needsFences(), true);
  for (let i = 1; i < 90; i++) { fenced.finished(predictGpuMs(20, 1, fenced.scale), fenced.scale); fenced.next(i * 20, adaptive); }
  assert.ok(fenced.scale < 0.8);
});

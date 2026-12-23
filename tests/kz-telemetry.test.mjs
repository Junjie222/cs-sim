import assert from 'node:assert/strict';
import test from 'node:test';
import { HULL_EDGE_BONUS, createJumpstatTracker, stepJumpstatTracker } from '../src/kz-jumpstats.mjs';
import {
  createSpeedSparkline, formatJumpStats, jumpBests, jumpRecord, parseJumpPbs, pushSpeedSparkline, resetSpeedSparkline,
} from '../src/kz-telemetry.mjs';
import { SOURCE_UNITS_PER_METER, TICK } from '../src/movement.mjs';

test('stored jump records keep the tracker\'s own keys and drop what is not a record', () => {
  const store = parseJumpPbs({
    'local-mirage': { 'KZT:LJ': 268.4213, 'VNL:MBH': 251.5, 'KZT:XX': 400, 'KZT:JB': -5, bad: 99 },
    'bad id!': { 'KZT:LJ': 260 }, 'local-nuke': { 'KZT:LJ': 'far' }, 'local-dust2': null,
  });
  assert.deepEqual(store, { 'local-mirage': { 'KZT:LJ': 268.4213, 'VNL:MBH': 251.5 } });
  assert.deepEqual(parseJumpPbs([]), {});
  assert.deepEqual(parseJumpPbs(null), {});
});

test('records from the old tracker move over with the hull width added, drops and edgebugs do not', () => {
  const old = parseJumpPbs({
    'local-mirage': { LJ: 245, BHOP: 301, JB: 260, EB: 512 },
    // 340 centre to centre is a jump off a ledge; only a drop gets there.
    'local-vertigo': { LJ: 340, BHOP: 700 },
    'local-train': { LJ: 240, 'KZT:LJ': 262.5 },
  });
  assert.deepEqual(Object.keys(old), ['local-mirage', 'local-train']);
  assert.deepEqual(old['local-mirage'], { 'KZT:LJ': 245 + HULL_EDGE_BONUS, 'KZT:BH': 301 + HULL_EDGE_BONUS, 'KZT:JB': 260 + HULL_EDGE_BONUS });
  assert.deepEqual(old['local-train'], { 'KZT:LJ': 262.5 });
  assert.deepEqual(parseJumpPbs(old), old, 'and are stable from then on');
});

test('the map page shows the best jump of each kind over every movement preset', () => {
  assert.deepEqual(jumpRecord({ m: { 'KZT:LJ': 262.4, 'VNL:LJ': 243, 'KZT:BH': 290.6, 'VNL:MBH': 301.2, 'KZT:LAJ': 150 } }, 'm'), { LJ: 262, BHOP: 301 });
  assert.deepEqual(jumpRecord({}, 'm'), {});
});

test('the tracker raises the stored records itself, and the toast reads the same jump', () => {
  const store = {};
  const tracker = createJumpstatTracker();
  tracker.personalBests = jumpBests(store, 'local-mirage');
  const jump = (speed, options = {}) => {
    const v = speed / SOURCE_UNITS_PER_METER;
    const settings = { modeLabel: 'KZT', ...options };
    let x = 0;
    for (let i = 0; i < 12; i++) stepJumpstatTracker(tracker, { x, y: 0, z: 0, vx: v, vy: 0, vz: 0, grounded: true }, {}, 0, [], settings);
    for (let i = 0; i < 96; i++) {
      x += v * TICK;
      stepJumpstatTracker(tracker, { x, y: 0.4, z: 0, vx: v, vy: 0, vz: 0, grounded: false }, {}, 0, i ? [] : ['jump'], settings);
    }
    return stepJumpstatTracker(tracker, { x: x + v * TICK, y: 0, z: 0, vx: v, vy: 0, vz: 0, grounded: true }, {}, 0, [], settings);
  };
  const first = jump(290);
  assert.equal(first.newBest, true);
  assert.equal(first.isPB, false, 'there was nothing to beat');
  assert.equal(store['local-mirage']['KZT:LJ'], first.distance);
  const shorter = jump(285);
  assert.equal(shorter.newBest, false);
  const longer = jump(300);
  assert.equal(longer.isPB && longer.newBest, true);
  assert.equal(store['local-mirage']['KZT:LJ'], longer.distance);
  assert.deepEqual(formatJumpStats(longer), { headline: `LJ ${longer.distance.toFixed(1)} u`, detail: 'PRE 300 · PEAK 300 · 0% SYNC · 1 STR', isNewPb: true });

  assert.equal(jump(200), null, 'a short jump is not reported');
  const minor = jump(200, { minorDistance: 100 });
  assert.equal(minor.minor, true);
  assert.equal(minor.isPB || minor.newBest, false);
  assert.equal(minor.sound, null);
  assert.equal(store['local-mirage']['KZT:LJ'], longer.distance);
});

test('velocity sparkline ring buffer wraps cleanly without allocating', () => {
  const buf = createSpeedSparkline(8);
  for (let i = 1; i <= 10; i += 1) pushSpeedSparkline(buf, i * 30);
  assert.equal(buf.count, 8);
  assert.equal(buf.head, 2);
  assert.equal(buf.values[(buf.head - 1 + buf.capacity) % buf.capacity], 300);
  resetSpeedSparkline(buf);
  assert.equal(buf.count, 0);
  assert.equal(buf.head, 0);
});

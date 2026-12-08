import assert from 'node:assert/strict';
import test from 'node:test';
import { applySpeedRamp, applySpeedRampAt, createTimeMap, normalizeSpeedKeys, removeSpeedKey, SPEED_RAMPS, speedAt, upsertSpeedKey } from '../src/speed-ramp.mjs';
import { exportCueTimes } from '../src/take-audio.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';

const close = (actual, expected, epsilon = 1e-3) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);

test('speed keys sort, clamp and drop invalid rows; a later key at the same time wins', () => {
  const keys = normalizeSpeedKeys([{ t: 2, speed: 1 }, { t: 1, speed: 0.001 }, { t: NaN, speed: 1 }, { t: 3, speed: -1 },
    { t: 2.0004, speed: 9 }]);
  assert.deepEqual(keys, [{ t: 1, speed: 0.05 }, { t: 2.0004, speed: 4 }]);
  assert.deepEqual(normalizeSpeedKeys('nope'), []);
  const updated = upsertSpeedKey(keys, { t: 1.01, speed: 0.5 });
  assert.deepEqual(updated, [{ t: 1.01, speed: 0.5 }, { t: 2.0004, speed: 4 }]);
  assert.deepEqual(removeSpeedKey(updated, 2), [{ t: 1.01, speed: 0.5 }]);
});

test('speed eases between keys and holds outside them', () => {
  const keys = normalizeSpeedKeys([{ t: 1, speed: 0.25 }, { t: 3, speed: 1 }]);
  assert.equal(speedAt([], 5, 2), 2);
  assert.equal(speedAt(keys, 0), 0.25);
  assert.equal(speedAt(keys, 9), 1);
  close(speedAt(keys, 2), 0.625);
  assert.ok(speedAt(keys, 1.2) < 0.3, 'the ramp leaves a key gently');
  assert.equal(speedAt(keys, 2, 2), 1.25, 'the export speed multiplies the ramp');
});

test('a time map without keys is linear at the export speed', () => {
  const map = createTimeMap([], 2, 6, 0.5);
  assert.equal(map.duration, 8);
  assert.equal(map.replayTimeAt(4), 4);
  assert.equal(map.replayTimeAt(99), 6);
  assert.equal(map.outputTimeAt(3), 2);
});

test('a time map stretches slow stretches and round-trips output and take time', () => {
  // 1 s at 0.25x, then 1 s at 1x (with a 0.5 s ease between them).
  const map = createTimeMap(normalizeSpeedKeys([{ t: 1, speed: 0.25 }, { t: 1.5, speed: 1 }]), 0, 2.5);
  // 1 s at 0.25x = 4 s, the eased 0.5 s, then 1 s at 1x.
  assert.ok(map.duration > 5 + 0.5 && map.duration < 5 + 2, `${map.duration}`);
  close(map.outputTimeAt(1), 4);
  close(map.replayTimeAt(4), 1);
  for (const t of [0, 0.3, 1.2, 1.4, 2, 2.5]) close(map.replayTimeAt(map.outputTimeAt(t)), t);
  assert.equal(map.replayTimeAt(-1), 0);
  assert.equal(map.replayTimeAt(map.duration + 1), 2.5);
  // Lead-in before the in mark continues at the in mark's speed.
  close(map.outputTimeAt(-0.5), -2);
});

test('export sound cues land where the ramp puts their shots', () => {
  const cues = [{ t: 0.5, action: 'fire' }, { t: 2, action: 'fire' }, { t: -1, action: 'equip' }];
  const map = createTimeMap(normalizeSpeedKeys([{ t: 0, speed: 0.5 }]), 0, 3);
  const placed = exportCueTimes(cues, 0, 3, map);
  close(placed[0].at, 1);
  close(placed[1].at, 4);
  assert.deepEqual(placed[2], { cue: cues[2], at: 0, offset: 1 }, 'a sound from before the in mark starts part way in');
  assert.deepEqual(exportCueTimes(cues, 0, 3, 0.5).map(row => row.at), [1, 4, 0]);
});

test('speed keys travel with the take edit', () => {
  const edit = normalizeTakeEdit({ speedKeys: [{ t: 3, speed: 1 }, { t: 1, speed: 0.25 }, { t: 'x', speed: 2 }] });
  assert.deepEqual(edit.speedKeys, [{ t: 1, speed: 0.25 }, { t: 3, speed: 1 }]);
  assert.deepEqual(normalizeTakeEdit({}).speedKeys, []);
});

test('a ready-made ramp sits around the playhead and replaces the keys it spans', () => {
  const before = [{ t: 0.5, speed: 2 }, { t: 3, speed: 0.5 }, { t: 9, speed: 1 }];
  const keys = applySpeedRamp(before, 'slowmo', 3, 20);
  assert.deepEqual(keys.map(key => key.t), [0.5, 2.65, 3, 3.6, 4, 9]);
  assert.equal(speedAt(keys, 3.3), 0.25);
  assert.equal(speedAt(keys, 4), 1);
  // Every ready-made ramp slows the moment itself.
  for (const ramp of Object.keys(SPEED_RAMPS)) assert.ok(speedAt(applySpeedRamp([], ramp, 5, 20), 5) <= 1, ramp);
  assert.ok(speedAt(applySpeedRamp([], 'velocity', 5, 20), 4.7) > 1.5, 'velocity speeds up into the hit');
});

test('a ramp near the start or end of the take keeps only the keys inside it', () => {
  const early = applySpeedRamp([], 'velocity', 0.1, 20);
  assert.deepEqual(early.map(key => Math.round(key.t * 100) / 100), [0.1, 0.55, 0.95, 1.35]);
  assert.equal(early[0].speed, 0.2);
  assert.ok(applySpeedRamp([], 'slowmo', 19.5, 20).every(key => key.t <= 20));
  assert.deepEqual(applySpeedRamp([{ t: 1, speed: 2 }], 'nope', 3), [{ t: 1, speed: 2 }]);
});

test('a ramp at every kill slows each one and keeps the keys away from them', () => {
  const kept = { t: 15, speed: 2 };
  const keys = applySpeedRampAt([kept, { t: 3.2, speed: 3 }], 'slowmo', [8, 3, Number.NaN], 20);
  assert.ok(speedAt(keys, 3) <= 0.25 && speedAt(keys, 8) <= 0.25, 'both kills are slowed');
  assert.ok(keys.some(key => key.t === kept.t && key.speed === kept.speed), 'keys outside the ramps stay');
  assert.ok(!keys.some(key => key.speed === 3), 'a key inside a ramp is replaced');
  assert.ok(speedAt(keys, 5.5) === 1, 'back to full speed between kills');
  // Kills close together: the later ramp wins the overlap, and both moments are still slow.
  const close = applySpeedRampAt([], 'velocity', [10, 11.4], 20);
  assert.ok(speedAt(close, 10) <= 0.25 && speedAt(close, 11.4) <= 0.25);
  assert.deepEqual(close, normalizeSpeedKeys(close), 'the result is sorted and valid');
  assert.deepEqual(applySpeedRampAt([kept], 'slowmo', [], 20), [kept]);
});

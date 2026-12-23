import assert from 'node:assert/strict';
import test from 'node:test';
import { SOURCE_UNITS_PER_METER } from '../src/movement.mjs';
import { jumpShown, jumpText, takeJumps } from '../src/take-jumps.mjs';

/** A run along x with a jump of `air` ticks at tick 20, landing `drop` metres lower. */
function take({ speed = 250, air = 60, drop = 0, teleport } = {}) {
  const step = speed / SOURCE_UNITS_PER_METER / 128, frames = [];
  for (let i = 0; i < 400; i++) {
    const u = (i - 20) / air, up = u > 0 && u < 1;
    frames.push({ x: i * step, y: up ? 4 * u * (1 - u) * 1.4 - drop * u : u >= 1 ? -drop : 0, z: 0, vx: step * 128, vy: up ? (4 * (1 - 2 * u) * 1.4 - drop) * 128 / air : 0, vz: 0,
      yaw: 0, pitch: 0, grounded: !up, crouched: false, keys: 1, ...(i === teleport && { teleport: true }) });
  }
  return { tickRate: 128, frames, events: [{ tick: 21, type: 'jump' }] };
}

test('a jump has the speed it began with and, on level ground, its distance', () => {
  const replay = take(), [jump] = takeJumps(replay);
  assert.equal(takeJumps(replay).length, 1);
  assert.equal(jump.speed, 250);
  assert.ok(Math.abs(jump.start - 21 / 128) < 1e-9 && Math.abs(jump.end - 80 / 128) < 1e-9);
  // 60 ticks at 250 units a second, and the width of the player.
  assert.ok(Math.abs(jump.distance - (250 * 60 / 128 + 25.2)) < 3, String(jump.distance));
  assert.equal(takeJumps(replay), takeJumps(replay));
});
test('a jump that lands lower has no distance, and one cut by a teleport none either', () => {
  assert.equal(takeJumps(take({ drop: 1 }))[0].distance, null);
  assert.equal(takeJumps(take({ teleport: 50 }))[0].distance, null);
  assert.deepEqual(takeJumps({ tickRate: 128, frames: [], events: [] }), []);
  assert.deepEqual(takeJumps(null), []);
});
test('the line shows the take-off at once, the distance after the landing, and goes after a moment', () => {
  const jumps = [{ start: 1, end: 1.7, speed: 250, distance: 230.5 }, { start: 5, end: 6, speed: 270, distance: null }];
  assert.equal(jumpShown(jumps, 0.9), null);
  assert.equal(jumpText(jumpShown(jumps, 1.2)), 'Take-off 250');
  assert.equal(jumpText(jumpShown(jumps, 1.7)), 'Take-off 250 · 230.5 units');
  assert.equal(jumpShown(jumps, 3.3), null);
  assert.equal(jumpText(jumpShown(jumps, 6.5)), 'Take-off 270');
});

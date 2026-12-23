import assert from 'node:assert/strict';
import test from 'node:test';
import { createFlickFollow, humanFlickAngles } from '../src/aim-humanize.mjs';

const TICK = 1 / 64;

test('a humanized flick lands inside the bone, not always on its centre', () => {
  const target = { bone: 'head', distance: 10, targetYaw: 0.5, targetPitch: -0.1 };
  const values = [0, 1, 0.5, 0.5, 0.9, 0.2];
  let i = 0;
  const random = () => values[i++ % values.length];
  const edge = humanFlickAngles(target, random);
  assert.ok(Math.abs(edge.yaw - (0.5 + Math.atan2(-0.035, 10))) < 1e-12);
  assert.ok(Math.abs(edge.pitch - (-0.1 + Math.atan2(0.03, 10))) < 1e-12);
  const centre = humanFlickAngles(target, random);
  assert.deepEqual(centre, { yaw: 0.5, pitch: -0.1 });
  for (let n = 0; n < 200; n++) {
    const { yaw, pitch } = humanFlickAngles(target);
    // Within the head's 3.5 cm x 3 cm landing area at 10 m.
    assert.ok(Math.abs(Math.tan(yaw - 0.5) * 10) <= 0.035 + 1e-9);
    assert.ok(Math.abs(Math.tan(pitch + 0.1) * 10) <= 0.03 + 1e-9);
  }
});

test('the follow-through overshoots, settles back most of the way and ends', () => {
  const follow = createFlickFollow(() => 0.5);
  assert.equal(follow.start(0.2, 0), true);
  let yaw = 0, peak = 0, ticks = 0, step;
  while ((step = follow.step(TICK))) { yaw += step.yaw; peak = Math.max(peak, yaw); ticks++; }
  const overshoot = Math.min(0.02, 0.2 * (0.05 + 0.5 * 0.07));
  assert.ok(Math.abs(peak - overshoot) < 1e-3, `peak ${peak}`);
  assert.ok(Math.abs(yaw - overshoot * 0.3) < 1e-9, `rest ${yaw}`);
  assert.ok(ticks <= Math.ceil(0.22 / TICK) + 1);
  assert.equal(follow.active, false);
});

test('small corrections get no follow-through, and the overshoot is capped', () => {
  const small = createFlickFollow(() => 1);
  assert.equal(small.start(0.005, 0.003), false);
  assert.equal(small.step(TICK), null);
  const big = createFlickFollow(() => 1);
  big.start(Math.PI * 0.9, 0);
  let yaw = 0, peak = 0, step;
  while ((step = big.step(TICK))) { yaw += step.yaw; peak = Math.max(peak, yaw); }
  assert.ok(peak <= 0.02 + 1e-9);
});

test('cancel stops the follow-through', () => {
  const follow = createFlickFollow(() => 0.5);
  follow.start(-0.1, 0.05);
  assert.ok(follow.step(TICK));
  follow.cancel();
  assert.equal(follow.step(TICK), null);
});

test('the flick travels over several ticks, arrives exactly and bows off the straight line', async () => {
  const { createFlickTravel } = await import('../src/aim-humanize.mjs');
  const travel = createFlickTravel(() => 1);
  assert.equal(travel.start(0.2, 0.05), true);
  let yaw = 0, pitch = 0, ticks = 0, step, last, offLine = 0;
  while ((step = travel.step(TICK))) {
    yaw += step.yaw; pitch += step.pitch; ticks++; last = step;
    // Distance from the straight line (0.2, 0.05).
    offLine = Math.max(offLine, Math.abs(yaw * 0.05 - pitch * 0.2) / Math.hypot(0.2, 0.05));
  }
  assert.ok(ticks >= 3 && ticks <= Math.ceil(0.14 / TICK), `ticks ${ticks}`);
  assert.ok(last.finished);
  assert.ok(Math.abs(yaw - 0.2) < 1e-9 && Math.abs(pitch - 0.05) < 1e-9);
  assert.ok(offLine > 0.001, `bow ${offLine}`);
  const tiny = createFlickTravel();
  assert.equal(tiny.start(0.004, 0.002), false);
});

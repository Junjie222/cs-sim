import assert from 'node:assert/strict';
import test from 'node:test';
import { aimWithRecoil, compensateRecoil, createRecoil, stepRecoil } from '../src/recoil.mjs';
import { TICK, TICK_RATE } from '../src/movement.mjs';
import { OPERATOR_SLOT } from '../src/match.mjs';

test('shots kick the camera and change the aim without editing raw mouse angles', () => {
  const pose = { yaw: 0.4, pitch: 0.1 };
  const rifle = createRecoil();
  const pistol = createRecoil();
  stepRecoil(rifle, 0, true);
  stepRecoil(pistol, 1, true);
  assert.ok(aimWithRecoil(pose, rifle).pitch > pose.pitch + 0.01);
  assert.ok(aimWithRecoil(pose, pistol).pitch > aimWithRecoil(pose, rifle).pitch);
  assert.deepEqual(pose, { yaw: 0.4, pitch: 0.1 });
});

test('an automatic burst climbs, adds horizontal recoil, and settles after release', () => {
  const state = createRecoil();
  stepRecoil(state, 0, true);
  const firstKick = state.pitch;
  for (let tick = 1; tick < TICK_RATE; tick += 1) stepRecoil(state, 0, tick % 16 === 0);
  assert.ok(state.pitch > firstKick * 2);
  assert.notEqual(state.yaw, 0);
  for (let tick = 0; tick < 2 * TICK_RATE; tick += 1) stepRecoil(state, 0, false, TICK);
  assert.deepEqual(aimWithRecoil({ yaw: 0, pitch: 0 }, state), { yaw: 0, pitch: 0 });
});

test('Operator recoil rises through the 25 ms pop and settles during the bolt cycle', () => {
  const state = createRecoil(OPERATOR_SLOT);
  stepRecoil(state, OPERATOR_SLOT, true, 0.01);
  assert.ok(state.pitch > 0);
  stepRecoil(state, OPERATOR_SLOT, false, 0.015);
  assert.ok(Math.abs(state.pitch - 3.75 * Math.PI / 180) < 1e-10);
  stepRecoil(state, OPERATOR_SLOT, false, 0.2);
  assert.ok(state.pitch > 0 && state.pitch < 3.75 * Math.PI / 180);
  stepRecoil(state, OPERATOR_SLOT, false, 0.3);
  assert.equal(state.pitch, 0);
});

test('Vandal recoil tapers through a spray and keeps its initial lateral direction for six shots', () => {
  const state = createRecoil();
  const shots = [];
  for (let tick = 0; tick <= 16 * 24; tick += 1) {
    const fired = tick % 16 === 0;
    stepRecoil(state, 0, fired);
    if (fired) shots.push({ pitch: state.pitch, yaw: state.yaw });
  }

  assert.ok(shots[2].pitch > shots[0].pitch * 2);
  assert.ok(shots[5].pitch > shots[2].pitch);
  assert.ok(shots[9].pitch - shots[8].pitch < shots[3].pitch - shots[2].pitch);
  assert.ok(shots[24].pitch < 0.17);
  assert.equal(shots[1].yaw, 0);
  assert.ok(shots[5].yaw > 0);
  assert.ok(shots.slice(0, 6).every(({ yaw }) => yaw >= 0));
  assert.ok(shots.slice(6).some(({ yaw }) => yaw < 0));
});

test('Vandal recenters after its recovery interval and the next tap starts a fresh burst', () => {
  const state = createRecoil();
  stepRecoil(state, 0, true);
  const firstKick = state.pitch;
  for (let tick = 1; tick <= 16 * 5; tick += 1) stepRecoil(state, 0, tick % 16 === 0);
  const burstKick = state.pitch;

  stepRecoil(state, 0, false, 0.20);
  assert.ok(state.pitch < burstKick && state.pitch > 0);
  stepRecoil(state, 0, false, 0.175);
  assert.equal(state.pitch, 0);
  assert.equal(state.yaw, 0);
  stepRecoil(state, 0, true);
  assert.equal(state.pitch, firstKick);
});

test('Sheriff taps recover substantially between shots at the normal firing cadence', () => {
  const state = createRecoil(1);
  stepRecoil(state, 1, true);
  const firstKick = state.pitch;
  for (let tick = 1; tick <= 30 * 5; tick += 1) stepRecoil(state, 1, tick % 30 === 0);
  assert.ok(state.pitch >= firstKick && state.pitch < firstKick * 1.25);
});

test('changing weapons clears recoil and a knife does not kick the camera', () => {
  const state = createRecoil();
  stepRecoil(state, 0, true);
  stepRecoil(state, 12, true);
  assert.equal(state.pitch, 0);
  assert.equal(state.yaw, 0);
});

test('pulling mouse down during spray compensates climb without diving below aim on release', () => {
  const state = createRecoil(0);
  const player = { yaw: 0, pitch: 0 };
  for (let i = 0; i < 6; i += 1) {
    stepRecoil(state, 0, true);
    for (let t = 0; t < 15; t += 1) stepRecoil(state, 0, false);
  }
  const climbed = state.climb;
  assert.ok(climbed > 0.05);
  // Player pulls down exactly by climbed amount to hold crosshair on target.
  player.pitch -= climbed;
  compensateRecoil(state, player, -climbed, 0);
  assert.ok(state.climb < 1e-9);
  assert.ok(Math.abs(player.pitch) < 1e-9);
  // Classic (14) and Phantom (13) kick strictly less than Sheriff (1) / Vandal (0).
  const classic = createRecoil(14);
  const sheriff = createRecoil(1);
  const phantom = createRecoil(13);
  const vandal = createRecoil(0);
  stepRecoil(classic, 14, true);
  stepRecoil(sheriff, 1, true);
  stepRecoil(phantom, 13, true);
  stepRecoil(vandal, 0, true);
  assert.ok(classic.pitch < sheriff.pitch);
  assert.ok(phantom.pitch < vandal.pitch);
});

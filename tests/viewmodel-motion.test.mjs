import assert from 'node:assert/strict';
import test from 'node:test';
import { createViewmodelState, csgoOffsetToMeters, metersToCsgoOffset, readCustomViewmodel, stepViewmodelState, stepViewmodelSway, viewmodelMotion, weaponFireKick } from '../src/viewmodel-motion.mjs';
import { FIREFLY_SLOT, WEAPONS } from '../src/match.mjs';

test('a saved viewmodel owns a copy of its sliders and handedness', () => {
  const controls = { fov: 61, offset: [0.12, -0.06, 0.17], motion: [0, 0.2, 0.98, 0.7], leftHand: true, strafeTilt: 0.2 };
  const saved = readCustomViewmodel(controls);
  const expected = structuredClone(controls);
  controls.offset[0] = 0;
  controls.motion[2] = 1.5;
  assert.deepEqual(readCustomViewmodel(JSON.parse(JSON.stringify(saved))), expected);
  assert.equal(readCustomViewmodel({ ...saved, offset: [0, 0, null] }), null);
  assert.equal(readCustomViewmodel({ ...saved, fov: 200 }), null);
});

test('bob and sway controls can zero the viewmodel motion without editing aim', () => {
  const sway = [0, 0];
  stepViewmodelSway(sway, 0.2 - Math.PI * 2, 0.1, 1 / 128);
  assert.ok(sway[0] > 0 && sway[1] > 0);
  const pose = { yaw: 1.2, grounded: true, vx: 6.25, sway };
  const motion = viewmodelMotion(pose, 0.2);
  assert.ok(motion.x > 0 && motion.y > 0 && motion.yaw < 0);
  assert.equal(motion.roll, 0);
  assert.ok(Math.abs(motion.x) < 0.006 && Math.abs(motion.yaw) < 0.01);
  const disabled = viewmodelMotion({ ...pose, viewmodelMotion: [0, 0, 0.78, 0] }, 0.2);
  assert.ok(Object.values(disabled).every(value => value === 0));
  assert.equal(pose.yaw, 1.2);
  for (let i = 0; i < 128; i++) stepViewmodelSway(sway, 0, 0, 1 / 128);
  assert.deepEqual(sway, [0, 0]);
});

test('viewmodel state smooths airborne bob transitions, turn sway, and landing dip', () => {
  const state = createViewmodelState();
  for (let i = 0; i < 32; i++) stepViewmodelState(state, { grounded: true, vx: 6.25, vy: 0, vz: 0 }, 0, 0, 1 / 128);
  const runningBob = state.bobBlend;
  assert.ok(runningBob > 0.8);
  // Leaving the ground eases bob out instead of snapping to zero on the first tick.
  stepViewmodelState(state, { grounded: false, vx: 6.25, vy: 4.5, vz: 0 }, 0.05, 0, 1 / 128);
  assert.ok(state.bobBlend > 0.5 && state.bobBlend < runningBob);
  assert.ok(state.sway[0] > 0 && state.sway[0] < state.swayTarget[0]);
  // Landing triggers a smooth downward dip that settles back to rest.
  stepViewmodelState(state, { grounded: true, vx: 0, vy: -5, vz: 0 }, 0, 0, 1 / 128);
  for (let i = 0; i < 6; i++) stepViewmodelState(state, { grounded: true, vx: 0, vy: 0, vz: 0 }, 0, 0, 1 / 128);
  assert.ok(state.airY < -0.0005 && state.airY > -0.003);
  for (let i = 0; i < 128; i++) stepViewmodelState(state, { grounded: true, vx: 0, vy: 0, vz: 0 }, 0, 0, 1 / 128);
  assert.equal(state.airY, 0);
  assert.equal(state.bobBlend, 0);
});

test('weaponFireKick punches rearward and pitches up smoothly on shots and stays zero for melee', () => {
  const start = weaponFireKick({ fireAge: 0 }, WEAPONS[0]);
  const peak = weaponFireKick({ fireAge: 0.016 }, WEAPONS[0]);
  const mid = weaponFireKick({ fireAge: 0.09 }, WEAPONS[0]);
  const settled = weaponFireKick({ fireAge: 0.8 }, WEAPONS[0]);
  assert.equal(start.z, 0);
  assert.ok(peak.z > 0.025 && peak.pitch > 0.03);
  assert.ok(mid.z > 0 && mid.z < peak.z);
  assert.equal(settled.z, 0);
  const sustained = weaponFireKick({ fireAge: 0.8, recoilPitch: 0.1, recoilYaw: 0.02 }, WEAPONS[0]);
  assert.ok(sustained.z > 0.01 && sustained.pitch > 0.01 && sustained.yaw > 0);
  const melee = weaponFireKick({ fireAge: 0.02, recoilPitch: 0.1 }, WEAPONS[FIREFLY_SLOT]);
  assert.ok(Object.values(melee).every(value => value === 0));
});

test('CS:GO offset units convert accurately and cl_bob_lower_amt pulls weapon back while running', () => {
  const meters = csgoOffsetToMeters(2.5, 2.0, -2.0);
  assert.deepEqual(metersToCsgoOffset(meters), [2.5, 2.0, -2.0]);
  assert.deepEqual(metersToCsgoOffset(csgoOffsetToMeters(4, 2.0, -2.0)), [4, 2.0, -2.0]);
  const runningHigh = viewmodelMotion({ grounded: true, vx: 6.25, viewmodelMotion: [0.4, 0.25, 0.98, 0.65, 21] }, 0.2);
  const runningLow = viewmodelMotion({ grounded: true, vx: 6.25, viewmodelMotion: [0.1, 0.1, 0.98, 0.3, 5] }, 0.2);
  const airborne = viewmodelMotion({ grounded: false, vx: 6.25, viewmodelMotion: [0.4, 0.25, 0.98, 0.65, 21] }, 0.2);
  assert.ok(runningHigh.z > 0.035, 'cl_bob_lower_amt 21 must pull weapon back along +Z while running');
  assert.ok(runningLow.z > 0.005 && runningLow.z < runningHigh.z * 0.4, 'cl_bob_lower_amt 5 must pull back proportionally less');
  assert.equal(airborne.z, 0, 'pull-back must return to 0 while airborne');
});

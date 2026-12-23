import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleCsTurn, createViewmodelState, csgoOffsetToMeters, metersToCsgoOffset, readCustomViewmodel, stepViewmodelState, stepViewmodelSway, viewmodelMotion, VIEWMODEL_PRESETS, weaponFireKick } from '../src/viewmodel-motion.mjs';
import { FIREFLY_SLOT, WEAPONS } from '../src/match.mjs';
import { MOVEMENT } from '../src/movement.mjs';

test('custom shift leaves idle centered and visual recoil respects its multiplier', () => {
  const pose = { csTurn: [0, 0], weapon: 0, grounded: true, viewmodelShiftLeftAmt: 0.5,
    viewmodelShiftRightAmt: 0.25, viewmodelMotion: [0.1, 0.1, 0.98, 0.15, 5] };
  const motion = extra => viewmodelMotion({ ...pose, ...extra }, 0, true, WEAPONS[0]);
  assert.equal(motion({}).x, 0);
  assert.ok(motion({ stanceBlend: 1 }).x < 0);
  assert.ok(motion({ lowerBlend: 1 }).x > 0);
  const kick = extra => weaponFireKick({ recoilYaw: 0.1, recoilPitch: 0.1, ...extra }, WEAPONS[0]);
  assert.deepEqual(kick({ viewmodelRecoil: 1 }), kick({}));
  assert.deepEqual(kick({ viewmodelRecoil: 0 }), kick({ recoilYaw: 0, recoilPitch: 0 }));
});

test('a saved viewmodel owns a copy of its sliders and handedness', () => {
  const controls = { fov: 61, offset: [0.12, -0.06, 0.17], motion: [0, 0.2, 0.98, 0.7], leftHand: true, strafeTilt: 0.2 };
  const saved = readCustomViewmodel(controls);
  const expected = structuredClone(controls);
  delete expected.strafeTilt;
  controls.offset[0] = 0;
  controls.motion[2] = 1.5;
  assert.deepEqual(saved, expected);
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
  assert.ok(motion.x > 0 && motion.y < 0 && motion.yaw < 0);
  assert.equal(motion.roll, 0);
  assert.ok(Math.abs(motion.x) < 0.03 && Math.abs(motion.yaw) < 0.06);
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
  stepViewmodelState(state, { grounded: false, vx: 4, vy: -5, vz: 0 }, 0, 0, 1 / 128);
  stepViewmodelState(state, { grounded: true, vx: 0, vy: 0, vz: 0 }, 0, 0, 1 / 128);
  for (let i = 0; i < 6; i++) stepViewmodelState(state, { grounded: true, vx: 0, vy: 0, vz: 0 }, 0, 0, 1 / 128);
  assert.ok(state.airY < -0.002 && state.airY > -0.008);
  for (let i = 0; i < 128; i++) stepViewmodelState(state, { grounded: true, vx: 0, vy: 0, vz: 0 }, 0, 0, 1 / 128);
  assert.equal(state.airY, 0);
  assert.equal(state.bobBlend, 0);
});

test('landing moves the held weapon in proportion to the fall, with no dip from a tiny step', () => {
  function dip(vy) {
    const state = createViewmodelState();
    stepViewmodelState(state, { grounded: false, vy }, 0, 0, 1 / 128);
    for (let i = 0; i < 6; i++) stepViewmodelState(state, { grounded: true, vy: 0 }, 0, 0, 1 / 128);
    return viewmodelMotion({ grounded: true, airY: state.airY }, 0);
  }
  assert.ok(dip(-9).y < dip(-4).y);
  assert.ok(dip(-4).y < -0.0015);
  assert.equal(dip(-0.2).y, 0);
  assert.equal(dip(-9).roll, 0);
});

test('forward takeoff keeps the running lower offset and dips the weapon', () => {
  const state = createViewmodelState();
  const run = { grounded: true, vy: 0, vz: -MOVEMENT.runSpeed };
  for (let i = 0; i < 128; i++) stepViewmodelState(state, run, 0, 0, 1 / 128);
  const runningOffset = viewmodelMotion({ ...run, ...state, bobPhase: 0 }, 0).y;
  const jump = { ...run, grounded: false, vy: 7 };
  for (let i = 0; i < 8; i++) stepViewmodelState(state, jump, 0, 0, 1 / 128);
  const jumpingOffset = viewmodelMotion({ ...jump, ...state, bobPhase: 0 }, 0).y;
  assert.ok(jumpingOffset < runningOffset - 0.001);
});

test('Counter-Strike can keep speed lowering and landing motion without cyclic bob', () => {
  const running = { grounded: true, vz: -MOVEMENT.runSpeed, airY: -0.004 };
  const first = viewmodelMotion({ ...running, bobPhase: 0 }, 0, false);
  const second = viewmodelMotion({ ...running, bobPhase: Math.PI / 2 }, 0, false);
  assert.deepEqual(first, second);
  assert.ok(first.y < -0.02);
  assert.ok(viewmodelMotion({ ...running, bobPhase: Math.PI / 2 }, 0).y > first.y);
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

test('CS:GO offset units convert accurately and cl_bob_lower_amt lowers the weapon while running', () => {
  const meters = csgoOffsetToMeters(2.5, 2.0, -2.0);
  assert.deepEqual(metersToCsgoOffset(meters), [2.5, 2.0, -2.0]);
  assert.deepEqual(metersToCsgoOffset(csgoOffsetToMeters(4, 2.0, -2.0)), [4, 2.0, -2.0]);
  const runningHigh = viewmodelMotion({ grounded: true, vx: 6.25, viewmodelMotion: [0.4, 0.25, 0.98, 0.65, 21] }, 0.2);
  const runningLow = viewmodelMotion({ grounded: true, vx: 6.25, viewmodelMotion: [0.4, 0.25, 0.98, 0.65, 5] }, 0.2);
  const airborne = viewmodelMotion({ grounded: false, vx: 6.25, viewmodelMotion: [0.4, 0.25, 0.98, 0.65, 21] }, 0.2);
  assert.ok(runningHigh.y < runningLow.y && runningHigh.y < 0);
  assert.ok(airborne.y < 0, 'the running lower offset stays in place while moving through the air');
  assert.equal(airborne.z, 0);
});

test('a native attack keeps camera recoil and avoids stacking the fallback viewmodel impulse', () => {
  const rifle = { name: 'AK-47', category: 'Rifle' };
  const pose = { fireAge: 0.025, recoilPitch: 0.045, recoilYaw: -0.01 };
  const native = weaponFireKick(pose, rifle, true);
  const fallback = weaponFireKick(pose, rifle);
  assert.deepEqual(native, weaponFireKick({ ...pose, fireAge: Infinity }, rifle));
  assert.ok(fallback.z > native.z);
  assert.ok(fallback.pitch > native.pitch);
  assert.ok(native.z > 0 && native.pitch > 0);
});

test('Desktop and Classic apply their own Counter-Strike framing values', () => {
  assert.equal(VIEWMODEL_PRESETS['cs-desktop'].fov, 60);
  assert.deepEqual(metersToCsgoOffset(VIEWMODEL_PRESETS['cs-desktop'].offset), [1, 1, -1]);
  assert.equal(VIEWMODEL_PRESETS['cs-classic'].fov, 68);
  assert.deepEqual(metersToCsgoOffset(VIEWMODEL_PRESETS['cs-classic'].offset), [2.5, 0, -1.5]);
});

test('ladders ease viewmodel height smoothly without popping on attach or strafe changes', () => {
  const state = createViewmodelState();
  const run = { grounded: true, vx: MOVEMENT.runSpeed, vy: 0, vz: 0 };
  for (let i = 0; i < 64; i++) stepViewmodelState(state, run, 0, 0, 1 / 128);
  const before = viewmodelMotion({ ...run, ...state }, 0, false).y;
  // Grabbing a ladder while running eases lowerBlend smoothly instead of jumping 2cm in one tick.
  stepViewmodelState(state, { grounded: false, ladder: {}, vx: 0, vy: 5.08, vz: 0 }, 0, 0, 1 / 128);
  const afterOneTick = viewmodelMotion({ grounded: false, ladder: {}, vx: 0, vy: 5.08, vz: 0, ...state }, 0, false).y;
  assert.ok(Math.abs(afterOneTick - before) < 0.004, `Expected smooth ladder attach, got jump ${Math.abs(afterOneTick - before)}`);
  // Once settled on the ladder, sudden lateral strafe velocity changes keep the viewmodel rock-steady.
  for (let i = 0; i < 128; i++) stepViewmodelState(state, { grounded: false, ladder: {}, vx: 0, vy: 5.08, vz: 0 }, 0, 0, 1 / 128);
  const steadyClimb = viewmodelMotion({ grounded: false, ladder: {}, vx: 0, vy: 5.08, vz: 0, ...state }, 0, false).y;
  stepViewmodelState(state, { grounded: false, ladder: {}, vx: 5.08, vy: 5.08, vz: 0 }, 0, 0, 1 / 128);
  const strafeClimb = viewmodelMotion({ grounded: false, ladder: {}, vx: 5.08, vy: 5.08, vz: 0, ...state }, 0, false).y;
  assert.equal(strafeClimb, steadyClimb);
});

test('a fast turn gives tight, rotation-led CS:GO viewmodel lag at sway 1 and the slider scales it up to 4', () => {
  const state = createViewmodelState();
  const player = { grounded: true, vx: 0, vz: 0 };
  for (let i = 0; i < 32; i++) stepViewmodelState(state, player, 0.08, 0, 1 / 128);
  const pose = { grounded: true, vx: 0, vz: 0, sway: state.sway };
  const at = scale => viewmodelMotion({ ...pose, viewmodelMotion: [0, 0, 0.98, scale, 0] }, 0);
  const one = at(1);
  // Turning left shifts the gun slightly right and rotates the muzzle right, without sliding the sleeves off-screen.
  assert.ok(one.x > 0.002 && one.x < 0.005, `lag ${one.x}`);
  assert.ok(-one.yaw > 0.01 && -one.yaw < 0.025, `turn ${one.yaw}`);
  assert.ok(Math.abs(at(4).x - one.x * 4) < 1e-9);
  assert.equal(at(0).x, 0);
  assert.equal(readCustomViewmodel({ fov: 68, offset: [0, 0, 0], motion: [0.4, 0.25, 0.98, 4, 21], leftHand: false }).motion[3], 4);
  assert.equal(readCustomViewmodel({ fov: 68, offset: [0, 0, 0], motion: [0.4, 0.25, 0.98, 4.5, 21], leftHand: false }), null);
});

test('CS lag samples the last 100 ms and settles at any pitch', () => {
  for (const rate of [64, 128]) {
    const state = createViewmodelState();
    const step = dx => stepViewmodelState(state, { grounded: true }, dx, 0, 1 / rate, 0.98, true);
    for (let i = 0; i < rate; i++) step(1 / rate);
    const pose = { csTurn: state.csTurn, pitch: 0 };
    const lag = viewmodelMotion(pose, 0);
    assert.ok(Math.abs(lag.x - 1.6 * 0.0254 * 0.98 * Math.sin(0.1)) < 1e-10);
    assert.equal(lag.yaw, 0);
    for (let i = 0; i < Math.ceil(rate / 10); i++) step(0);
    assert.deepEqual(state.csTurn, [0, 0]);
    assert.equal(viewmodelMotion({ ...pose, pitch: -Math.PI / 4 }, 1).x, 0);
  }
});

test('live CS sway includes the latest mouse preview once and expires the oldest fractional tick', () => {
  const state = createViewmodelState();
  for (let i = 0; i < 16; i++) stepViewmodelState(state, { grounded: true }, 1 / 128, -1 / 128, 1 / 128, 0.98, true);
  const snapshot = structuredClone(state);
  for (const hz of [144, 240, 360, 540]) {
    const [yaw, pitch] = sampleCsTurn(state.turnHistory, 1 / hz, 1 / hz - 2 * Math.PI, -1 / hz);
    assert.ok(Math.abs(yaw - 0.1) < 1e-10);
    assert.ok(Math.abs(pitch + 0.1) < 1e-10);
  }
  assert.deepEqual(state, snapshot);
});

test('CS bob follows horizontal speed, weapon cadence and a controlled stop', () => {
  const state = createViewmodelState();
  const step = vx => stepViewmodelState(state, { grounded: true, vx }, 0, 0, 1 / 128, 0.98, true);
  step(6);
  assert.equal(state.csBobSpeed, 5);
  for (let i = 0; i < 40; i++) step(6);
  const pose = { ...state, grounded: true, weapon: 43, viewmodelMotion: VIEWMODEL_PRESETS['cs-custom-68'].motion };
  const awp = viewmodelMotion(pose, 0);
  assert.notEqual(awp.x, viewmodelMotion({ ...pose, weapon: 36 }, 0).x);
  assert.ok(awp.y < 0 && awp.z > 0 && awp.pitch < 0);
  for (let i = 0; i < 41; i++) step(0);
  assert.equal(state.csBobSpeed, 0);
  const idle = viewmodelMotion({ ...pose, ...state }, 1);
  assert.ok(Object.values(idle).every(v => v === 0));
});

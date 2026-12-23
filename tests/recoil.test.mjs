import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { aimWithRecoil, cameraRecoilPitch, cameraWithRecoil, compensateRecoil, createRecoil, shotWithRecoil, stepRecoil } from '../src/recoil.mjs';
import { TICK, TICK_RATE } from '../src/movement.mjs';
import { createMouseLook } from '../src/mouse-look.mjs';
import { createPracticeRange, DEAGLE_SLOT, equipWeapon, OPERATOR_SLOT, USP_SLOT, placePracticeBot, shotAim, stepPracticeRange, WEAPONS } from '../src/match.mjs';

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

test('a second steady scoped Outlaw shot follows the visible recovering camera angle', () => {
  const weapon = WEAPONS.findIndex(({ name }) => name === 'Outlaw');
  const state = createRecoil(weapon);
  const range = createPracticeRange({ solids: [] });
  equipWeapon(range, weapon);
  placePracticeBot(range, { x: 10, y: 0, z: -10, yaw: 0 });
  const player = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, grounded: true, scopeLevel: 1 };
  let shots = 0;
  for (let tick = 0; tick < TICK_RATE; tick += 1) {
    const visiblePitch = aimWithRecoil(player, state).pitch;
    compensateRecoil(state, player, 0, 0);
    const fire = tick === 0 || tick === Math.ceil(WEAPONS[weapon].interval * TICK_RATE);
    stepPracticeRange(range, aimWithRecoil(player, state), { fire }, false);
    if (range.shot) {
      const { from, to } = range.shotTrace;
      const rayPitch = Math.atan2(to[1] - from[1], Math.hypot(to[0] - from[0], to[2] - from[2]));
      if (shots === 1) assert.ok(visiblePitch > 0.001);
      assert.ok(Math.abs(rayPitch - visiblePitch) < 1e-9);
      shots += 1;
    }
    stepRecoil(state, weapon, range.shot);
  }
  assert.equal(shots, 2);
});

test('countering all visible recoil only moves resting aim by the excess mouse travel', () => {
  for (const weapon of [0, 1, OPERATOR_SLOT]) {
    const state = createRecoil(weapon);
    const player = { yaw: 0, pitch: 0.1 };
    stepRecoil(state, weapon, true, 0.025);
    const pull = -(state.pitch + 0.02);
    player.pitch += pull;
    compensateRecoil(state, player, pull);
    for (let tick = 0; tick < TICK_RATE; tick++) {
      assert.ok(Math.abs(aimWithRecoil(player, state).pitch - 0.08) < 1e-9, WEAPONS[weapon].name);
      stepRecoil(state, weapon, false);
    }
  }
});

test('mouse input can lower the visible kick when the resting aim is at its lower limit', () => {
  const state = createRecoil(0);
  const player = { yaw: 0, pitch: -1.53 };
  stepRecoil(state, 0, true);
  const look = createMouseLook();
  look.add(0, 100);
  const before = player.pitch;
  look.apply(player, 1, TICK, false, Infinity, state.pitch);
  compensateRecoil(state, player, player.pitch - before);
  assert.equal(aimWithRecoil(player, state).pitch, -1.53);
  assert.equal(player.pitch, -1.53);
});

test('counter-steering across the yaw wrap preserves the resting direction', () => {
  const state = createRecoil(0);
  const player = { yaw: Math.PI - 0.001, pitch: 0 };
  const turn = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
  for (let tick = 0; tick <= 80; tick++) stepRecoil(state, 0, tick % 16 === 0);
  assert.ok(aimWithRecoil(player, state).yaw < 0);
  const desiredYaw = turn(player.yaw - 0.01);
  const input = -state.yaw - 0.01;
  player.yaw = turn(player.yaw + input);
  compensateRecoil(state, player, 0, input);
  assert.ok(Math.abs(turn(aimWithRecoil(player, state).yaw - desiredYaw)) < 1e-9);
  for (let tick = 0; tick < TICK_RATE; tick++) stepRecoil(state, 0, false);
  assert.ok(Math.abs(turn(aimWithRecoil(player, state).yaw - desiredYaw)) < 1e-9);
});

test('the first stationary tap after pistol recovery regains center accuracy', () => {
  const weapon = 14;
  const state = createRecoil(weapon);
  const range = createPracticeRange({ solids: [] });
  equipWeapon(range, weapon);
  const player = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, grounded: true };
  for (let tick = 0; tick < 36; tick++) {
    stepPracticeRange(range, player, { fire: tick === 0 }, false);
    stepRecoil(state, weapon, range.shot);
  }
  assert.equal(state.pitch, 0);
  stepPracticeRange(range, player, { fire: true }, false);
  assert.ok(range.shot);
  assert.equal(shotAim(player, range).pitch, 0);
  assert.equal(shotAim(player, range).yaw, 0);
});

test('an uninterrupted automatic spray holds its climb through the last round', () => {
  for (const name of ['Stave', 'Warden', 'Frenzy']) {
    const weapon = WEAPONS.findIndex(definition => definition.name === name);
    const state = createRecoil(weapon);
    const range = createPracticeRange({ solids: [] });
    equipWeapon(range, weapon);
    const player = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, grounded: true };
    let highest = 0;
    while (range.ammo > 0) {
      stepPracticeRange(range, player, { fire: true }, false);
      stepRecoil(state, weapon, range.shot);
      if (range.shot) highest = Math.max(highest, state.pitch);
    }
    assert.ok(state.pitch >= highest - 1e-9, name);
  }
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

test('camera gets partial visual recoil while bullets climb higher above the crosshair', () => {
  const pose = { yaw: 0.2, pitch: 0.05 };
  const rifle = createRecoil(0);
  for (let tick = 0; tick <= 16 * 8; tick += 1) stepRecoil(rifle, 0, tick % 16 === 0);
  const cam = cameraWithRecoil(pose, rifle);
  const bullet = aimWithRecoil(pose, rifle);
  // Camera visibly kicks upward & slightly laterally (so live play & playback move naturally),
  // while bullets climb significantly higher and sway wider above the crosshair.
  assert.ok(cam.pitch > pose.pitch + 0.03, 'expected visible camera recoil pitch climb');
  assert.ok(bullet.pitch > cam.pitch + 0.03, 'expected bullets to climb clearly above camera crosshair');
  assert.ok(Math.abs(cam.yaw - pose.yaw) > 0 && Math.abs(bullet.yaw - pose.yaw) > Math.abs(cam.yaw - pose.yaw) * 1.5);
  assert.ok(Math.abs((cam.pitch - pose.pitch) - cameraRecoilPitch(rifle)) < 1e-9);

  // Sheriff (Revolver) delivers a crisp, controllable upward camera punch (~2.2 deg).
  const sheriff = createRecoil(1);
  stepRecoil(sheriff, 1, true);
  const sheriffCam = cameraWithRecoil(pose, sheriff);
  const sheriffDeg = (sheriffCam.pitch - pose.pitch) * 180 / Math.PI;
  assert.ok(sheriffDeg > 1.8 && sheriffDeg < 3.0, `expected balanced Sheriff camera punch, got ${sheriffDeg.toFixed(2)}°`);

  // Scoped bolt sniper keeps 1:1 visual pop on camera.
  const op = createRecoil(OPERATOR_SLOT);
  stepRecoil(op, OPERATOR_SLOT, true, 0.025);
  assert.equal(cameraWithRecoil(pose, op).pitch, aimWithRecoil(pose, op).pitch);

  const source = fs.readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bcompensateRecoil\b/);
  const poseMatch = source.match(/function gameplayPose\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(poseMatch, 'expected gameplayPose() in src/app.mjs');
  assert.match(poseMatch[0], /\bcameraWithRecoil\(basePose\(\), recoil\)/);
  assert.match(source, /const shotPose = shotWithRecoil\(rawAim, recoil, prefs\.shotAccuracy === 'exact'\);/);
  assert.match(source, /stepMatch\(match, shotPose,/);
  assert.match(source, /stepPracticeRange\(practiceLoadout, shotPose,/);
  assert.match(source, /trace(?:PracticeShot|BulletSurface)\(map, shotAim\(shotPose, loadout(?:\s*,\s*\w+)?\)/);
});

test('the Desert Eagle kicks harder than the Glock and the USP, and settles more slowly', () => {
  const kick = slot => {
    const state = createRecoil(slot);
    stepRecoil(state, slot, true);
    return { first: cameraRecoilPitch(state), state };
  };
  const deagle = kick(DEAGLE_SLOT);
  for (const slot of [1, USP_SLOT]) assert.ok(deagle.first > kick(slot).first * 1.8, `slot ${slot}`);
  assert.ok(deagle.first * 180 / Math.PI > 2.2, 'about a 3 degree camera punch');
  // 0.3 s after the tap the Deagle is still well off target.
  for (let tick = 0; tick < 0.3 * TICK_RATE; tick += 1) stepRecoil(deagle.state, DEAGLE_SLOT, false);
  assert.ok(deagle.state.pitch > 0.01);
});

test('an exact shot leaves where the camera looks, however the spray has kicked; the game sends it higher', () => {
  const pose = { yaw: 0.3, pitch: -0.1 };
  for (const [slot, csName] of [[0, 'AK-47'], [0, null], [DEAGLE_SLOT, 'Desert Eagle'], [OPERATOR_SLOT, null]]) {
    const recoil = createRecoil(slot, csName);
    for (let shot = 0; shot < 8; shot += 1) {
      for (let tick = 0; tick < 13; tick += 1) stepRecoil(recoil, slot, tick === 0, 1 / 128, { csName });
      const camera = cameraWithRecoil(pose, recoil), exact = shotWithRecoil(pose, recoil, true);
      assert.deepEqual([exact.yaw, exact.pitch], [camera.yaw, camera.pitch]);
      assert.deepEqual(shotWithRecoil(pose, recoil, false), aimWithRecoil(pose, recoil));
    }
    if (csName) assert.ok(aimWithRecoil(pose, recoil).pitch - shotWithRecoil(pose, recoil, true).pitch > 0.005, `${csName} bullets rise above the crosshair`);
  }
});

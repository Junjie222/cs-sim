import assert from 'node:assert/strict';
import test from 'node:test';
import { createCrouchView, defaultEyeY, stepCrouchView } from '../src/crouch-view.mjs';
import { AIR_DUCK_LIFT, CROUCH_HEIGHT, MOVEMENT, SOURCE_UNITS_PER_METER, STAND_HEIGHT, TICK, createPlayer, stepPlayer } from '../src/movement.mjs';

const floor = { x: 0, y: -1, z: 0, w: 10, h: 2, d: 10 };
const EYE = 8 / SOURCE_UNITS_PER_METER;

test('smooths a grounded crouch and release while the movement hull changes on its original ticks', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  stepPlayer(player, {}, [floor]);
  const camera = createCrouchView(player);
  const stand = camera.eyeY;
  stepPlayer(player, { crouch: true }, [floor]);
  stepCrouchView(camera, player, [floor]);
  assert.ok(player.crouched);
  assert.ok(camera.eyeY < stand && camera.eyeY > CROUCH_HEIGHT);
  assert.ok(camera.stanceBlend > 0 && camera.stanceBlend < 1);

  for (let tick = 0; tick < 95; tick++) {
    const before = camera.eyeY;
    stepPlayer(player, { crouch: true }, [floor]);
    stepCrouchView(camera, player, [floor]);
    assert.ok(camera.eyeY <= before);
  }
  assert.ok(Math.abs(camera.eyeY - (CROUCH_HEIGHT - EYE)) < 0.001);
  stepPlayer(player, {}, [floor]);
  stepCrouchView(camera, player, [floor]);
  assert.ok(!player.crouched);
  assert.ok(camera.eyeY > CROUCH_HEIGHT - EYE && camera.eyeY < stand);
  assert.ok(camera.stanceBlend > 0 && camera.stanceBlend < 1);
});

test('airborne crouch and release ease the head by what the 9-unit feet lift leaves over', () => {
  const player = createPlayer({ x: 0, y: 5, z: 0 });
  player.vy = -1.5;
  const camera = createCrouchView(player);
  const headTravel = STAND_HEIGHT - CROUCH_HEIGHT - AIR_DUCK_LIFT;
  for (const crouch of [true, false]) {
    const before = camera.eyeY;
    const travel = (player.vy - MOVEMENT.gravity * TICK / 2) * TICK;
    stepPlayer(player, { crouch }, []);
    stepCrouchView(camera, player, []);
    assert.equal(player.crouched, crouch);
    // The first frame moves only a small part of the head travel, then settles on the hull eye.
    assert.ok(Math.abs(camera.eyeY - before - travel) < headTravel * 0.2);
    for (let i = 0; i < 128; i++) {
      stepPlayer(player, { crouch }, []);
      stepCrouchView(camera, player, []);
    }
    assert.ok(Math.abs(camera.eyeY - defaultEyeY(player)) < 1e-4);
  }
});

test('keeps the camera below an overhang as the crouched hull enters', () => {
  const ceiling = { x: 2, y: 1.55, z: 0, w: 1, h: 0.5, d: 1 };
  const player = { x: 1.47, y: 0, z: 0, grounded: true, crouched: false };
  const camera = createCrouchView(player);
  player.x = 1.52;
  player.crouched = true;
  stepCrouchView(camera, player, [floor, ceiling]);
  assert.ok(camera.eyeY < ceiling.y - ceiling.h / 2);
  assert.ok(camera.eyeY >= CROUCH_HEIGHT - EYE);
  assert.deepEqual(player, { x: 1.52, y: 0, z: 0, grounded: true, crouched: true });
});

test('applies a floor-height change while the camera is settling into crouch', () => {
  const player = { x: 0, y: 0, z: 0, grounded: true, crouched: false };
  const camera = createCrouchView(player);
  player.crouched = true;
  stepCrouchView(camera, player, []);
  const standInPlace = { ...camera };
  stepCrouchView(standInPlace, player, []);
  player.y = MOVEMENT.stepHeight;
  stepCrouchView(camera, player, []);
  assert.ok(Math.abs(camera.eyeY - standInPlace.eyeY - MOVEMENT.stepHeight) < 1e-10);
  assert.ok(camera.eyeY < player.y + STAND_HEIGHT);
});

test('damps staircase treads in both directions without moving the collision hull', () => {
  const player = { x: 0, y: 0, z: 0, grounded: true, crouched: false };
  const camera = createCrouchView(player);
  const initial = camera.eyeY;
  for (const rise of [0.24, -0.24]) {
    const before = camera.eyeY;
    player.y += rise;
    player.stepOffset = rise;
    stepCrouchView(camera, player, []);
    assert.ok(Math.sign(camera.eyeY - before) === Math.sign(rise));
    assert.ok(Math.abs(camera.eyeY - before) < 0.012);
    player.stepOffset = 0;
    for (let tick = 0; tick < 65; tick++) stepCrouchView(camera, player, []);
    assert.ok(Math.abs(camera.eyeY - initial - player.y) < 0.001);
  }
});

test('smooths consecutive full-height steps without snapping the view', () => {
  for (const direction of [1, -1]) {
    const player = { x: 0, y: 0, z: 0, grounded: true, crouched: false };
    const camera = createCrouchView(player);
    for (let i = 0; i < 26; i++) {
      player.stepOffset = i === 0 || i === 7 ? direction * MOVEMENT.stepHeight : 0;
      player.y += player.stepOffset;
      const before = camera.eyeY;
      stepCrouchView(camera, player, []);
      assert.ok(Math.abs(camera.eyeY - before) < 0.065, `camera snapped on tick ${i}`);
    }
    assert.ok(Math.abs(camera.eyeY - defaultEyeY(player)) < 0.1);
  }
});

test('grounded straight walking does not add camera wall correction on a wall seam', () => {
  const wall = { x: 1.5, y: 1.5, z: 0, w: 1, h: 3, d: 4 };
  const lip = { ...wall, x: 1.32, z: -4 };
  const start = { x: 0.68, y: 0, z: -1.66 };
  const player = createPlayer(start);
  player.grounded = true;
  player.vz = -MOVEMENT.runSpeed;
  const camera = createCrouchView(player);
  stepPlayer(player, { forward: 1 }, [floor, wall, lip]);
  stepCrouchView(camera, player, [floor, wall, lip]);
  assert.equal(camera.wallCorrectionX, 0);
  assert.ok(Math.abs(player.x - start.x) < 1e-7);
});

test('eye heights match CS:GO: 64 units standing and 46 crouched', () => {
  assert.ok(Math.abs(defaultEyeY({ y: 0, crouched: false }) * SOURCE_UNITS_PER_METER - 64) < 1e-9);
  assert.ok(Math.abs(defaultEyeY({ y: 0, crouched: true }) * SOURCE_UNITS_PER_METER - 46) < 1e-9);
});

test('Overpass surf clears stacked slivers in one shift and eases both sides of the lip', () => {
  const wall = { x: 1.5, y: 3, z: 0, w: 1, h: 6, d: 10 };
  const solids = [wall, ...[0.06, 0.14, 0.24].map(w => ({ ...wall, x: 1 - w / 2, w, d: 0.02 }))];
  const p = createPlayer({ x: 0.68, y: 2, z: 1 });
  p.vy = -1;
  p.vz = -6;
  const view = createCrouchView(p);
  let last = p.x, crossed = false;
  for (let i = 0; i < 64; i++) {
    const before = p.x;
    stepPlayer(p, { pixelSurf: true, pixelSurfMode: 'creative', roughSurf: true }, solids);
    assert.ok(p.x - before <= 0.03001, 'no snap back after clearing the trim');
    stepCrouchView(view, p, solids);
    const eye = p.x + view.wallCorrectionX;
    assert.ok(Math.abs(eye - last) < 0.05, 'no single-tick camera snap');
    assert.ok(p.pixelSurfing && p.vz === -6);
    if (Math.abs(p.z) < 0.33) {
      assert.ok(p.x <= 0.441);
      crossed = true;
    }
    last = eye;
  }
  assert.ok(crossed && p.z < -1 && Math.abs(last - 0.68) < 0.001);
});

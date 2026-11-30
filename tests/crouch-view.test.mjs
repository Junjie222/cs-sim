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

test('eases grounded wall seam shifts on either axis while keeping the hull clear', () => {
  const wall = { x: 1.5, y: 1.5, z: 0, w: 1, h: 3, d: 4 };
  const lip = { ...wall, x: 1.375, z: -4 };
  const rotate = ({ x, z, ...point }) => point.w === undefined
    ? { ...point, x: z, z: x }
    : { ...point, x: z, z: x, w: point.d, d: point.w };
  for (const turn of [false, true]) {
    const start = { x: 0.68, y: 0, z: -1.66 };
    const player = createPlayer(turn ? rotate(start) : start);
    player.grounded = true;
    player[turn ? 'vx' : 'vz'] = -MOVEMENT.runSpeed;
    const camera = createCrouchView(player);
    const solids = turn ? [floor, wall, lip].map(rotate) : [floor, wall, lip];
    const axis = turn ? 'z' : 'x';
    const key = turn ? 'wallCorrectionZ' : 'wallCorrectionX';
    const input = turn ? { strafe: -1 } : { forward: 1 };
    stepPlayer(player, input, solids);
    stepCrouchView(camera, player, solids);
    assert.ok(player[axis] <= 0.555 && Math.abs(player[turn ? 'vx' : 'vz']) > 6);
    assert.ok(player[axis] + camera[key] > 0.64 && player[axis] + camera[key] < 0.68);
    for (let tick = 0; tick < 60; tick++) {
      stepPlayer(player, input, solids);
      stepCrouchView(camera, player, solids);
    }
    assert.ok(Math.abs(camera[key]) < 0.001);
  }
});

test('eye heights match CS:GO: 64 units standing and 46 crouched', () => {
  assert.ok(Math.abs(defaultEyeY({ y: 0, crouched: false }) * SOURCE_UNITS_PER_METER - 64) < 1e-9);
  assert.ok(Math.abs(defaultEyeY({ y: 0, crouched: true }) * SOURCE_UNITS_PER_METER - 46) < 1e-9);
});

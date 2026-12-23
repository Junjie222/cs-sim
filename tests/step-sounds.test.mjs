import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFootsteps, deriveSurfaceMap, LADDER_STEP_SECONDS, LAND_VARIANTS, STEP_VARIANTS, stepBank, stepVariant, surfaceAt, surfaceForMaterial } from '../src/step-sounds.mjs';

const TICK = 1 / 64;

test('material names pick a surface, with concrete as the fallback', () => {
  assert.equal(surfaceForMaterial('wood_plank_floor01'), 'wood');
  assert.equal(surfaceForMaterial('metal_corrugated03a'), 'metal');
  assert.equal(surfaceForMaterial('metal_grate_floor'), 'grate');
  assert.equal(surfaceForMaterial('sandstone_wall'), 'concrete');
  assert.equal(surfaceForMaterial('sand_dune_02'), 'sand');
  assert.equal(surfaceForMaterial('bathroom_tile'), 'tile');
  assert.equal(surfaceForMaterial('plaster_wall'), 'concrete');
  assert.equal(surfaceForMaterial(undefined), 'concrete');
});

test('the surface map answers with the box whose top is under the feet', () => {
  const scene = new THREE.Scene();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(20, 1, 20), new THREE.MeshBasicMaterial());
  floor.material.name = 'concrete_floor';
  floor.position.set(0, -0.5, 0);
  const crate = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 2), new THREE.MeshBasicMaterial());
  crate.material.name = 'wood_crate';
  crate.position.set(3, 0.5, 0);
  scene.add(floor, crate);
  const index = deriveSurfaceMap(scene);
  assert.equal(surfaceAt(index, -5, 0, 5), 'concrete');
  assert.equal(surfaceAt(index, 3, 1, 0), 'wood');
  assert.equal(surfaceAt(index, 3, 0.8, 0), 'wood'); // the nearest top wins
  assert.equal(surfaceAt(index, 3, 0, 0), 'concrete'); // the crate top is out of reach
  assert.equal(surfaceAt(index, 100, 0, 100), 'concrete');
  assert.equal(surfaceAt(undefined, 0, 0, 0), 'concrete');
});

test('running steps once per stride; walking and crouching are silent; landings and ladders sound', () => {
  const steps = createFootsteps();
  const player = { x: 0, y: 0, z: 0, vx: 6.3, vy: 0, vz: 0, grounded: true };
  const run = options => {
    const out = [];
    for (let t = 0; t < 2 * 64; t++) out.push(...steps.update({ dt: TICK, player, climbing: false, surface: 'wood', walking: false, crouched: false, active: true, ...options }));
    return out;
  };
  const running = run({});
  assert.ok(running.length >= 4 && running.length <= 7, `steps ${running.length}`);
  assert.ok(running.every(event => event.kind === 'step' && event.surface === 'wood'));
  assert.equal(run({ walking: true }).length, 0);
  assert.equal(run({ crouched: true }).length, 0);

  player.grounded = false; player.vy = -8;
  steps.update({ dt: TICK, player, climbing: false, surface: 'wood', walking: false, crouched: false, active: true });
  player.grounded = true;
  const landing = steps.update({ dt: TICK, player, climbing: false, surface: 'metal', walking: false, crouched: false, active: true });
  assert.ok(landing.some(event => event.kind === 'land' && event.surface === 'metal' && event.gain > 0.6));

  const ladder = createFootsteps();
  const climber = { y: 0, vx: 0, vy: 3, vz: 0, grounded: false, ladder: {} };
  let rungs = 0;
  for (let t = 0; t < 64; t++) {
    climber.y += 3 * TICK;
    rungs += ladder.update({ dt: TICK, player: climber, climbing: true, surface: 'concrete', walking: false, crouched: false, active: true }).length;
  }
  assert.ok(rungs >= 1, `ladder steps ${rungs}`);
});

// Climbs for `seconds` at `speed` m/s; on(t) says whether the player is on the ladder at a tick.
function ladderTimes({ seconds, speed, rate = 128, on = () => true, dy = 1 }) {
  const steps = createFootsteps();
  const dt = 1 / rate, times = [];
  const player = { x: 0, y: 0, z: 0, vx: 0, vy: speed, vz: 0, grounded: false, ladder: null };
  for (let t = 0; t < seconds * rate; t++) {
    const climbing = on(t * dt);
    player.y += speed * dt * dy;
    player.ladder = climbing ? {} : null;
    for (const event of steps.update({ dt, player, climbing, surface: 'concrete', walking: false, crouched: false, active: true })) {
      if (event.kind === 'ladder') times.push(t * dt);
    }
  }
  return times;
}

test('a ladder sounds every 0.45 s however fast it is climbed, as in Source', () => {
  for (const speed of [156 * 0.0254, 200 * 0.0254, 283 * 0.0254]) {
    const times = ladderTimes({ seconds: 5, speed });
    assert.ok(times.length >= 11 && times.length <= 12, `${times.length} sounds in 5 s at ${speed} m/s`);
    assert.ok(times.every((t, i) => !i || Math.abs(t - times[i - 1] - LADDER_STEP_SECONDS) < 1.5 / 128));
  }
  assert.equal(ladderTimes({ seconds: 3, speed: 4, rate: 64 }).length, ladderTimes({ seconds: 3, speed: 4 }).length, 'the tick rate does not change the pace');
  assert.equal(ladderTimes({ seconds: 3, speed: 0 }).length, 0, 'hanging still is silent');
  assert.equal(ladderTimes({ seconds: 3, speed: 50 * 0.0254 }).length, 0, 'so is creeping, under 60 u/s');
});

test('letting go of a ladder and grabbing it again does not start the sound over', () => {
  // Off the ladder for a quarter of a second, four times in two seconds, as when bobbing at its top.
  const bobbing = ladderTimes({ seconds: 4, speed: 4, on: t => t % 0.5 >= 0.25 });
  assert.ok(bobbing.length <= Math.floor(4 / LADDER_STEP_SECONDS) + 1, `${bobbing.length} sounds`);
  assert.ok(bobbing.every((t, i) => !i || t - bobbing[i - 1] >= LADDER_STEP_SECONDS - 1 / 128));
});

test('a jump sounds the surface it leaves, and feet alternate', () => {
  const steps = createFootsteps();
  const state = { dt: TICK, player: { x: 0, y: 0, z: 0, vx: 6, vy: 0, vz: 0, grounded: true }, climbing: false, walking: false, crouched: false, active: true };
  const feet = [];
  for (let t = 0; t < 128; t++) for (const event of steps.update({ ...state, surface: 'wood' })) feet.push(event.foot);
  assert.ok(feet.length > 3 && feet.every((foot, i) => i === 0 || foot !== feet[i - 1]));
  state.player.grounded = false;
  state.player.vy = 7;
  const [jump, ...rest] = steps.update({ ...state, surface: 'metal', jumped: true });
  assert.deepEqual([jump.kind, jump.surface, jump.gain, rest.length], ['jump', 'metal', 1, 0]);
  // A bunny hop lands and leaves in one tick: only the jump is heard, as in Source.
  state.player.vy = 7;
  assert.deepEqual(steps.update({ ...state, surface: 'metal', jumped: true }).map(event => event.kind), ['jump']);
});

test('nothing sounds when the player is put somewhere else, and quiet ticks make no garbage', () => {
  const steps = createFootsteps();
  const player = { x: 0, y: 9, z: 0, vx: 0, vy: -9, vz: 0, grounded: false };
  const state = { dt: TICK, player, climbing: false, surfaces: null, walking: false, crouched: false, active: true };
  const quiet = steps.update(state);
  Object.assign(player, { y: 0, vy: 0, grounded: true });
  assert.equal(steps.update({ ...state, teleport: true }), quiet, 'the fall before the teleport does not land after it');
  assert.equal(steps.update({ ...state, active: false }), quiet);
});

test('the sample of a sound follows from its place in the take', () => {
  assert.equal(stepBank('jump', 'wood'), 'wood-step');
  assert.equal(stepBank('land', 'wood'), 'wood-land');
  assert.equal(stepBank('ladder', 'wood'), 'ladder');
  assert.equal(stepBank('step', 'lava'), 'concrete-step', 'a surface without samples is concrete');
  for (const [bank, count] of [['wood-step', STEP_VARIANTS], ['wood-land', LAND_VARIANTS]]) {
    const variants = Array.from({ length: 40 }, (_, index) => stepVariant(bank, index));
    assert.deepEqual(new Set(variants.map(({ sample }) => sample)).size, count, 'every sample is used');
    assert.ok(variants.every(({ sample }, i) => sample >= 1 && sample <= count && sample !== variants[i - 1]?.sample));
    assert.ok(variants.every(({ rate }) => rate >= 0.96 && rate < 1.04));
  }
});

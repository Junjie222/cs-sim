import assert from 'node:assert/strict';
import test from 'node:test';
import {
  airBlend, CADENCE, createGaitTracker, CROUCH_U, DIRECTIONS, gaitClipTime, gaitRate, GRAVITY, groundBelow, KEY_JUMP, KEY_WALK,
  ladderBlend, LADDER_CYCLE_FAST, LADDER_CYCLE_SLOW, LADDER_FADE, landingScrub, localVelocity, locomotionBlend, PHASE_OFFSET, RUN_U, slowInAirWeight, U, WALK_U, wrapDegrees,
} from '../src/anim-gait.mjs';
import { KEY_BITS, keyBits } from '../src/clip-hud.mjs';
import { createPlayer, stepPlayer, TICK, TICK_RATE } from '../src/movement.mjs';

const floor = { x: 0, y: -0.5, z: 0, w: 160, h: 1, d: 160 };
const near = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`);
const total = blend => blend.idle + blend.idleCrouch + DIRECTIONS.reduce((sum, key) => sum + blend.run[key] + blend.walk[key] + blend.crouch[key], 0);
const dominant = family => DIRECTIONS.reduce((best, key) => (family[key] > family[best] ? key : best), 'n');

test('constants follow the CS2 graph numbers and the replay key bits', () => {
  assert.equal(U, 0.0254);
  assert.deepEqual([RUN_U, WALK_U, CROUCH_U], [225, 136, 96]);
  assert.deepEqual(CADENCE, { run: 0.733, walk: 1.0, crouch: 0.8 });
  assert.deepEqual(DIRECTIONS, ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']);
  for (const family of ['run', 'walk', 'crouch']) {
    assert.deepEqual(Object.keys(PHASE_OFFSET[family]).sort(), [...DIRECTIONS].sort());
    for (const key of DIRECTIONS) assert.ok(PHASE_OFFSET[family][key] > 0 && PHASE_OFFSET[family][key] < 1);
  }
  assert.equal(PHASE_OFFSET.run.n, 0.35);
  assert.equal(PHASE_OFFSET.crouch.nw, 0.51);
  assert.equal(KEY_JUMP, KEY_BITS.jump);
  assert.equal(KEY_WALK, KEY_BITS.walk);
  near(GRAVITY, 800 * 0.0254);
  near(gaitClipTime('run', 'n', 0.8), 0.15);
  near(gaitClipTime('walk', 'e', -0.5), 0.84);
});

test('weights sum to one and every key is present for any velocity, stance and walk state', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 400; i++) {
    const blend = locomotionBlend((random() - 0.5) * 14, (random() - 0.5) * 14, random(), random() < 0.5);
    near(total(blend), 1);
    assert.deepEqual(Object.keys(blend).sort(), ['crouch', 'idle', 'idleCrouch', 'run', 'walk']);
    for (const family of [blend.run, blend.walk, blend.crouch]) assert.deepEqual(Object.keys(family).sort(), [...DIRECTIONS].sort());
    for (const value of [blend.idle, blend.idleCrouch, ...DIRECTIONS.flatMap(key => [blend.run[key], blend.walk[key], blend.crouch[key]])]) {
      assert.ok(value >= 0 && value <= 1 + 1e-12);
    }
  }
  near(total(locomotionBlend(NaN, undefined)), 1);
});

test('the ground grid blends idle, walk and run radially and by compass sector', () => {
  const rest = locomotionBlend(0, 0, 0);
  assert.equal(rest.idle, 1);
  const crouchRest = locomotionBlend(0, 0, 1);
  assert.equal(crouchRest.idleCrouch, 1);

  const run = locomotionBlend(RUN_U * U, 0, 0);
  near(run.run.n, 1);
  const faster = locomotionBlend(400 * U, 0, 0);
  near(faster.run.n, 1);
  const walk = locomotionBlend(WALK_U * U, 0, 0);
  near(walk.walk.n, 1);
  const half = locomotionBlend(WALK_U / 2 * U, 0, 0);
  near(half.idle, 0.5);
  near(half.walk.n, 0.5);
  const between = locomotionBlend((WALK_U + RUN_U) / 2 * U, 0, 0);
  near(between.walk.n, 0.5);
  near(between.run.n, 0.5);
  const crouch = locomotionBlend(CROUCH_U * U, 0, 1);
  near(crouch.crouch.n, 1);
  const crouchHalf = locomotionBlend(CROUCH_U / 2 * U, 0, 0.5);
  near(crouchHalf.crouch.n, 0.25);
  near(crouchHalf.idleCrouch, 0.25);
  near(crouchHalf.walk.n, 0.5 * (CROUCH_U / 2) / WALK_U);

  // Between two compass points the two neighbours share the weight linearly.
  const mix = locomotionBlend(RUN_U * U * Math.cos(Math.PI / 8), RUN_U * U * Math.sin(Math.PI / 8), 0);
  near(mix.run.n, 0.5);
  near(mix.run.nw, 0.5);
});

test('shift caps the blend at the walk ring', () => {
  const sprinting = locomotionBlend(RUN_U * U, 0, 0, false);
  near(sprinting.run.n, 1);
  const shifted = locomotionBlend(RUN_U * U, 0, 0, true);
  near(shifted.walk.n, 1);
  near(shifted.run.n, 0);
  const slow = locomotionBlend(WALK_U / 2 * U, 0, 0, true);
  near(slow.walk.n, 0.5);
  near(gaitRate(RUN_U * U, 0, 0, true), 1 / CADENCE.walk);
});

test('compass directions: n forward, e right, s back, w left, with the diagonals between', () => {
  const speed = RUN_U * U;
  const expectations = [
    [speed, 0, 'n'], [speed * Math.SQRT1_2, -speed * Math.SQRT1_2, 'ne'], [0, -speed, 'e'], [-speed * Math.SQRT1_2, -speed * Math.SQRT1_2, 'se'],
    [-speed, 0, 's'], [-speed * Math.SQRT1_2, speed * Math.SQRT1_2, 'sw'], [0, speed, 'w'], [speed * Math.SQRT1_2, speed * Math.SQRT1_2, 'nw'],
  ];
  for (const [fwd, left, direction] of expectations) {
    const blend = locomotionBlend(fwd, left, 0);
    assert.equal(dominant(blend.run), direction);
    near(blend.run[direction], 1, 1e-9);
    assert.equal(dominant(locomotionBlend(fwd, left, 1).crouch), direction);
  }
});

test('driving the movement code: each key lands on its own compass clip', () => {
  // [forward, strafe, expected direction]. strafe > 0 is right in the movement code, so left is strafe -1.
  const cases = [[1, 0, 'n'], [-1, 0, 's'], [0, -1, 'w'], [0, 1, 'e'], [1, -1, 'nw'], [1, 1, 'ne'], [-1, -1, 'sw'], [-1, 1, 'se']];
  for (const yaw of [0, 1.1, -2.4, Math.PI * 0.99]) {
    for (const [forward, strafe, expected] of cases) {
      const player = createPlayer({ x: 0, y: 0, z: 0, yaw });
      const input = { forward, strafe, yaw };
      for (let i = 0; i < TICK_RATE; i++) stepPlayer(player, input, [floor], { physics: undefined });
      const { fwd, left } = localVelocity(player.vx, player.vz, yaw);
      const blend = locomotionBlend(fwd, left, 0);
      assert.equal(dominant(blend.run), expected, `yaw ${yaw} keys ${forward},${strafe}`);
      assert.ok(blend.run[expected] > 0.97, `${expected} weight ${blend.run[expected]}`);
      if (forward > 0) assert.ok(fwd > 0); else if (forward < 0) assert.ok(fwd < 0); else assert.ok(Math.abs(fwd) < 1e-6);
      if (strafe < 0) assert.ok(left > 0); else if (strafe > 0) assert.ok(left < 0); else assert.ok(Math.abs(left) < 1e-6);
    }
  }
});

test('key bits map to the same directions as the movement input', () => {
  assert.equal(keyBits({ forward: 1 }) & KEY_BITS.forward, KEY_BITS.forward);
  assert.equal(keyBits({ strafe: -1 }) & KEY_BITS.left, KEY_BITS.left);
  assert.equal(keyBits({ walk: true }) & KEY_WALK, KEY_WALK);
  assert.equal(keyBits({ jump: true }) & KEY_JUMP, KEY_JUMP);
});

test('walking with shift in the movement code gives the walk clips', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0.4 });
  for (let i = 0; i < TICK_RATE; i++) stepPlayer(player, { forward: 1, walk: true, yaw: 0.4 }, [floor], {});
  const { fwd, left } = localVelocity(player.vx, player.vz, 0.4);
  const blend = locomotionBlend(fwd, left, 0, true);
  assert.ok(blend.walk.n > 0.9 && blend.run.n === 0);
});

test('gait rate is the mean clip cadence and zero when standing', () => {
  assert.equal(gaitRate(0, 0, 0), 0);
  assert.equal(gaitRate(0, 0, 1), 0);
  assert.equal(gaitRate(4 * U, 0, 0), 0);
  near(gaitRate(RUN_U * U, 0, 0), 1 / CADENCE.run);
  near(gaitRate(0, RUN_U * U, 0), 1 / CADENCE.run);
  near(gaitRate(WALK_U * U, 0, 0), 1 / CADENCE.walk);
  near(gaitRate(CROUCH_U * U, 0, 1), 1 / CADENCE.crouch);
  const mixed = gaitRate((WALK_U + RUN_U) / 2 * U, 0, 0);
  near(mixed, 1 / ((CADENCE.walk + CADENCE.run) / 2));
  assert.ok(mixed > 1 / CADENCE.walk && mixed < 1 / CADENCE.run);
});

test('air blend uses a five point grid and sums to one', () => {
  near(airBlend(0, 0).stand, 1);
  const speed = RUN_U * U;
  const forward = airBlend(speed, 0);
  near(forward.n, 1);
  near(airBlend(-speed, 0).s, 1);
  near(airBlend(0, speed).w, 1);
  near(airBlend(0, -speed).e, 1);
  const half = airBlend(speed / 2, 0);
  near(half.stand, 0.5);
  near(half.n, 0.5);
  const diagonal = airBlend(speed * 0.4, speed * 0.4);
  near(diagonal.n, 0.4);
  near(diagonal.w, 0.4);
  near(diagonal.stand, 0.2);
  const clamped = airBlend(speed, speed);
  near(clamped.stand, 0);
  near(clamped.n, 0.5);
  near(clamped.w, 0.5);
  const crouchRing = airBlend(CROUCH_U * U, 0, CROUCH_U);
  near(crouchRing.n, 1);
  for (const [fwd, left] of [[1, 2], [-3, 0.2], [5, -7], [0.01, 0.02]]) {
    const blend = airBlend(fwd, left);
    near(blend.stand + blend.n + blend.e + blend.s + blend.w, 1);
  }
});

test('landing scrub follows the CS2 height curves in Source units', () => {
  near(landingScrub(0, 0), 1);
  near(landingScrub(5.8129 * U, 0), 1);
  near(landingScrub(50 * U, 0), 0);
  near(landingScrub(200 * U, 0), 0);
  near(landingScrub((5.8129 + 50) / 2 * U, 0), 0.5);
  near(landingScrub(-1, 0), 1);
  near(landingScrub(0, 1), 1);
  near(landingScrub(2.54 * U, 1), 1);
  near(landingScrub(4.27 * U, 1), 0.92);
  near(landingScrub(9.25 * U, 1), 0.83);
  near(landingScrub(15.53 * U, 1), 0.66);
  near(landingScrub(50 * U, 1), 0);
  near(landingScrub((15.53 + 50) / 2 * U, 1), 0.33);
  near(landingScrub(9.25 * U, 0.5), (landingScrub(9.25 * U, 0) + 0.83) / 2);
  near(landingScrub(9.25 * U, true), 0.83);
  near(slowInAirWeight(0), 0);
  near(slowInAirWeight(16 * U), 0);
  near(slowInAirWeight(28 * U), 0.5);
  near(slowInAirWeight(40 * U), 1);
  near(slowInAirWeight(3), 1);
});

test('ladder clips are chosen from the view yaw relative to the ladder', () => {
  const sumOf = blend => [...blend.stand, ...blend.crouch].reduce((sum, [, weight]) => sum + weight, 0);
  assert.deepEqual(ladderBlend(0, 0), { branch: 'front', stand: [['', 1]], crouch: [] });
  assert.deepEqual(ladderBlend(45, 0).stand, [['neg45', 1]]); // turned left: the ladder is on the right, so are the hips
  assert.deepEqual(ladderBlend(-90, 0).stand, [['90', 1]]);
  assert.deepEqual(ladderBlend(135, 1, false).crouch, [['neg135', 1]]);
  assert.deepEqual(ladderBlend(135, 1, false).stand, []);
  const between = ladderBlend(22.5, 0);
  assert.deepEqual(between.stand.map(([suffix]) => suffix), ['neg45', '']);
  near(between.stand[0][1], 0.5);
  const mixed = ladderBlend(-67.5, 0.25);
  assert.deepEqual(mixed.stand.map(([suffix]) => suffix), ['45', '90']);
  assert.deepEqual(mixed.crouch.map(([suffix]) => suffix), ['45', '90']);
  near(sumOf(mixed), 1);
  for (const angle of [-180, -170, -125, -60, 0, 33, 90, 124, 130, 180]) {
    for (const crouch of [0, 0.3, 1]) near(sumOf(ladderBlend(angle, crouch)), 1);
  }

  // Past 125 degrees the back branch takes over; its key is the yaw from straight away and its suffix sign flips.
  assert.equal(ladderBlend(125, 0).branch, 'front');
  assert.equal(ladderBlend(126, 0).branch, 'back');
  assert.deepEqual(ladderBlend(180, 0), { branch: 'back', stand: [['', 1]], crouch: [] });
  assert.deepEqual(ladderBlend(-180, 0).stand, [['', 1]]);
  assert.deepEqual(ladderBlend(135, 0).stand, [['neg45', 1]]); // the ladder is behind on the right
  assert.deepEqual(ladderBlend(-135, 0).stand, [['45', 1]]);
  const backMix = ladderBlend(-170, 0);
  assert.deepEqual(backMix.stand.map(([suffix]) => suffix), ['45', '']);
  near(backMix.stand[1][1], 1 - 10 / 45);
  // The engine's hysteresis (from the track) can hold either branch.
  assert.equal(ladderBlend(100, 0, true).branch, 'back');
  assert.equal(ladderBlend(170, 0, false).branch, 'front');
  assert.deepEqual(ladderBlend(170, 0, false).stand.map(([suffix]) => suffix), ['neg135']);
  assert.equal(wrapDegrees(190), -170);
  assert.equal(wrapDegrees(-180), 180);
});

test('ground height finds the highest top under the feet', () => {
  const solids = [floor, { x: 0, y: 0.5, z: 0, w: 1, h: 1, d: 1 }, { x: 5, y: 1, z: 0, w: 1, h: 2, d: 1 }];
  near(groundBelow(solids, 0, 3, 0), 1);
  near(groundBelow(solids, 0.7, 3, 0), 1);
  near(groundBelow(solids, 3, 3, 0), 0);
  near(groundBelow(solids, 5, 2.5, 0), 2);
  near(groundBelow(solids, 5, 1.5, 0), 0);
  assert.equal(groundBelow(solids, 5, 1.5, 3), 0);
  assert.equal(groundBelow([], 0, 1, 0), null);
  assert.equal(groundBelow([{ ...floor, y: 10 }], 0, 1, 0), null);
});

function runTracker(frames, dt = TICK) {
  const tracker = createGaitTracker();
  return frames.map((frame, i) => ({ ...tracker.step({ ...frame, teleport: i === 0 || frame.teleport }, dt) }));
}

test('the tracker integrates the gait phase with the gait rate while grounded', () => {
  const speed = RUN_U * U;
  const frames = Array.from({ length: TICK_RATE * 2 }, () => ({ vx: 0, vz: -speed, yaw: 0, y: 0 }));
  const anims = runTracker(frames);
  assert.equal(anims[0].phase, 0);
  near(anims.at(-1).phase, (frames.length - 1) / TICK_RATE / CADENCE.run, 1e-9);
  assert.ok(anims.every(anim => anim.fwd > 0 && Math.abs(anim.left) < 1e-9 && anim.speed > 0 && !anim.air && !anim.walk));
  assert.equal('ladder' in anims[0], false);
  const still = runTracker(Array.from({ length: 20 }, () => ({ vx: 0, vz: 0, yaw: 1, y: 0 })));
  assert.equal(still.at(-1).phase, 0);
  // Walking by key bit, moving backwards: the phase runs at the walk cadence and fwd is negative.
  const walking = runTracker(Array.from({ length: TICK_RATE }, () => ({ vx: 0, vz: WALK_U * U, yaw: 0, y: 0, keys: KEY_WALK })));
  assert.ok(walking.every(anim => anim.walk && anim.fwd < 0));
  near(walking.at(-1).phase, (TICK_RATE - 1) / TICK_RATE / CADENCE.walk, 1e-9);
  // The phase holds in the air and on ladders.
  const hold = runTracker([
    { vx: 0, vz: -speed, yaw: 0, y: 0 }, { vx: 0, vz: -speed, yaw: 0, y: 0 },
    { vx: 0, vz: -speed, vy: 3, yaw: 0, y: 0.1, grounded: false }, { vx: 0, vz: -speed, vy: 3, yaw: 0, y: 0.2, grounded: false },
  ]);
  assert.equal(hold[3].phase, hold[1].phase);
});

test('crouch is eased from a boolean and taken as is from an amount', () => {
  const eased = runTracker(Array.from({ length: 40 }, (_, i) => ({ vx: 0, vz: 0, yaw: 0, y: 0, crouched: i >= 5 })));
  assert.equal(eased[4].crouch, 0);
  assert.ok(eased[6].crouch > 0 && eased[6].crouch < 0.5);
  assert.ok(eased.at(-1).crouch > 0.99);
  assert.ok(eased.every((anim, i) => i === 0 || anim.crouch >= eased[i - 1].crouch));
  const amount = runTracker([{ vx: 0, vz: 0, yaw: 0, y: 0, crouch: 0.37 }, { vx: 0, vz: 0, yaw: 0, y: 0, stanceBlend: 0.8 }]);
  assert.deepEqual(amount.map(anim => anim.crouch), [0.37, 0.8]);
});

test('yaw rate is smoothed and positive when turning left', () => {
  const left = runTracker(Array.from({ length: 60 }, (_, i) => ({ vx: 0, vz: 0, yaw: i * 90 * Math.PI / 180 / TICK_RATE, y: 0 })));
  assert.equal(left[0].yawRate, 0);
  assert.ok(left[5].yawRate > 0 && left[5].yawRate < 90);
  near(left.at(-1).yawRate, 90, 5);
  const right = runTracker(Array.from({ length: 60 }, (_, i) => ({ vx: 0, vz: 0, yaw: -i * 0.01, y: 0 })));
  assert.ok(right.at(-1).yawRate < 0);
  // Crossing the +-pi seam is not a spike.
  const seam = runTracker([{ vx: 0, vz: 0, yaw: Math.PI - 0.01, y: 0 }, { vx: 0, vz: 0, yaw: -Math.PI + 0.01, y: 0 }]);
  assert.ok(seam[1].yawRate > 0 && seam[1].yawRate < 90);
});

// Drives the movement code through a flat-ground jump (or a walk-off) and steps the tracker with what the app records.
function simulate(setup, input, ticks, solids = [floor]) {
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 });
  Object.assign(player, setup);
  const tracker = createGaitTracker();
  const anims = [];
  for (let i = 0; i < ticks; i++) {
    const events = stepPlayer(player, typeof input === 'function' ? input(i, player) : input, solids, {});
    anims.push({ ...tracker.step({
      vx: player.vx, vy: player.vy, vz: player.vz, yaw: player.yaw, y: player.y, grounded: player.grounded,
      keys: 0, jump: events.some(type => ['jump', 'bhop', 'jumpbug', 'edgejump'].includes(type)), teleport: i === 0,
    }, TICK) });
  }
  return anims;
}

test('a jump is told from a walk-off, airtime counts from takeoff and touchdown resets the landing age', () => {
  const jumpAt = 20;
  const anims = simulate({ grounded: true }, i => ({ forward: 1, jump: i === jumpAt }), 160);
  assert.ok(anims.slice(0, jumpAt).every(anim => !anim.air && anim.airTime === 0 && !anim.jumped));
  assert.equal(anims[jumpAt].air, true);
  assert.equal(anims[jumpAt].jumped, true);
  assert.equal(anims[jumpAt].airTime, 0);
  near(anims[jumpAt + 10].airTime, 10 / TICK_RATE, 1e-9);
  assert.ok(anims.slice(jumpAt, jumpAt + 60).every(anim => anim.air && anim.jumped && !anim.riding));
  const touchdown = anims.findIndex((anim, i) => i > jumpAt && !anim.air);
  assert.ok(touchdown > jumpAt + 80 && touchdown < jumpAt + 110);
  assert.equal(anims[touchdown].landAge, 0);
  near(anims[touchdown + 5].landAge, 5 / TICK_RATE, 1e-9);
  assert.equal(anims[touchdown + 5].jumped, true);
  assert.equal(anims[touchdown].airTime, 0);
  // Free fall under sv_gravity never counts as riding.
  assert.ok(anims.every(anim => !anim.riding));

  // Walking off a ledge: no jump key, vy <= 0 at the first airborne tick.
  const ledge = { x: 0, y: -0.5, z: 5, w: 4, h: 1, d: 10 }; // top at 0 for z in [0, 10]
  const walkOff = simulate({ grounded: true, z: 8 }, { forward: -1 }, 120, [{ ...ledge }]);
  const off = walkOff.findIndex(anim => anim.air);
  assert.ok(off > 0);
  assert.equal(walkOff[off].jumped, false);
  assert.ok(walkOff[off + 10].air && !walkOff[off + 10].jumped);
});

test('height above the ground uses the supplied ground height and ignores it while riding', () => {
  const tracker = createGaitTracker();
  const base = { vx: 0, vz: 0, yaw: 0, grounded: false };
  tracker.step({ ...base, y: 2, vy: 0, grounded: true, teleport: true }, TICK);
  const rising = tracker.step({ ...base, y: 2.4, vy: 5, jump: true, groundY: 2 }, TICK);
  near(rising.height, 0.4);
  const falling = tracker.step({ ...base, y: 2.3, vy: 4.9, groundY: -1 }, TICK);
  near(falling.height, 3.3);
  const noWorld = createGaitTracker();
  noWorld.step({ ...base, y: 2, grounded: true, teleport: true }, TICK);
  near(noWorld.step({ ...base, y: 2.5, vy: 4 }, TICK).height, 0.5);
  assert.equal(noWorld.step({ ...base, y: 1, vy: -4 }, TICK).height, 0);
});

test('a sustained non-ballistic fall reads as riding (surf or ramp), a free fall does not', () => {
  const vy0 = -4;
  const slide = runTracker(Array.from({ length: 40 }, (_, i) => ({ vx: 5, vz: -9, vy: -0.5, yaw: 0, y: 20 - i * 0.004, grounded: false })));
  assert.equal(slide[1].riding, false);
  assert.ok(slide.slice(15).every(anim => anim.riding && anim.height === 0));
  const free = runTracker(Array.from({ length: 40 }, (_, i) => ({ vx: 5, vz: -9, vy: vy0 - GRAVITY * TICK * i, yaw: 0, y: 20 + vy0 * i * TICK, grounded: false })));
  assert.ok(free.every(anim => !anim.riding));
  // A single bump (head bonk) does not flip it, and landing clears it.
  const bonk = runTracker(Array.from({ length: 40 }, (_, i) => ({
    vx: 0, vz: 0, vy: i === 20 ? 0 : 3 - GRAVITY * TICK * i, yaw: 0, y: 20, grounded: false,
  })));
  assert.ok(bonk.every(anim => !anim.riding));
  const ended = runTracker([...slide.map(() => ({ vx: 5, vz: -9, vy: -0.5, yaw: 0, y: 20, grounded: false })), { vx: 0, vz: 0, yaw: 0, y: 20, grounded: true }]);
  assert.equal(ended.at(-2).riding, true);
  assert.equal(ended.at(-1).riding, false);
});

test('ladder angle, branch hysteresis, phase and the circular-mean fallback', () => {
  const into = 0.8;
  const climb = (yawOffset, extra = {}) => ({ vx: 0, vz: 0, vy: 1, yaw: into + yawOffset * Math.PI / 180, y: 3, ladder: true, ladderYaw: into, ...extra });
  const angles = [0, 30, 100, 130, 170, 100, 80, 60, 20, -100, -130, -80, -60];
  const anims = runTracker(angles.map(angle => climb(angle)));
  near(anims[1].ladderAngle, 30, 1e-6);
  near(anims[11].ladderAngle, -80, 1e-6);
  assert.ok(anims.every(anim => anim.ladder));
  const back = anims.map(anim => anim.ladderBack);
  // Front leaves at |a| >= 125; back returns to front only for a in [-67.5, 125] (the graph's asymmetric hysteresis, whose own
  // angle is the ladder seen from the view: the other sign).
  //                      0      30     100    130   170   100    80     60     20     -100   -130  -80   -60
  assert.deepEqual(back, [false, false, false, true, true, false, false, false, false, false, true, true, false]);
  // Facing away when mounting starts on the back branch.
  assert.equal(runTracker([climb(160)])[0].ladderBack, true);
  assert.equal(runTracker([climb(125)])[0].ladderBack, false);
  // Without a recorded direction the climber is assumed to face the ladder (running mean of the yaw).
  const guessed = runTracker([climb(0, { ladderYaw: undefined }), climb(10, { ladderYaw: undefined }), climb(-10, { ladderYaw: undefined })]);
  near(guessed[0].ladderAngle, 0, 1e-6);
  near(guessed[1].ladderAngle, 5, 0.05);
  near(guessed[2].ladderAngle, -10, 0.05);
  // Off the ladder every ladder field is neutral.
  const ground = { vx: 0, vz: 0, yaw: 1, y: 3, grounded: true, ladder: false };
  const off = runTracker([climb(40), ...Array(Math.ceil(LADDER_FADE / TICK) + 1).fill(ground)]).at(-1);
  assert.deepEqual([off.ladder, off.ladderWeight, off.ladderPhase, off.ladderAngle, off.ladderBack], [false, 0, 0, 0, false]);
});

test('a ladder grab and release fade over a few ticks, holding the pose from before the grab', () => {
  const into = 0.8, n = Math.round(LADDER_FADE / TICK) + 2;
  const air = { vx: 0, vz: -4, vy: 1, yaw: into, y: 3, grounded: false, ladder: false };
  const climb = { vx: 0, vz: 0, vy: 5, yaw: into, y: 3, ladder: true, ladderYaw: into, grounded: false };
  const anims = runTracker([air, air, air, ...Array.from({ length: 40 }, (_, i) => ({ ...climb, y: 3 + i * 5 * TICK })), ...Array(n).fill({ ...air, y: 5 })]);
  const grab = anims.slice(3, 43), before = anims[2];
  near(grab[0].ladderWeight, TICK / LADDER_FADE);
  for (let i = 1; i < grab.length; i += 1) assert.ok(grab[i].ladderWeight >= grab[i - 1].ladderWeight && grab[i].ladderWeight - grab[i - 1].ladderWeight < 0.1);
  assert.equal(grab.at(-1).ladderWeight, 1);
  assert.deepEqual([grab[0].ladderUnder.air, grab[0].ladderUnder.airTime, grab[0].ladderUnder.fwd], [true, before.airTime, before.fwd]);
  assert.equal(grab.at(-1).ladderUnder, null, 'nothing shows under a full climb');
  const release = anims.slice(43);
  assert.equal(release[0].ladder, false);
  near(release[0].ladderWeight, 1 - TICK / LADDER_FADE);
  assert.equal(release.at(-1).ladderWeight, 0);
  assert.ok(release.every(anim => anim.air && anim.ladderExit), 'the air pose takes over at once, without the ground pose in between');
});

test('the climb cycle takes longer steps the faster the climb (CS:GO\'s own rates), so a fast ladder is no blur of legs', () => {
  const cycles = speed => {
    const anims = runTracker(Array.from({ length: 129 }, (_, i) => ({ vx: 0, vz: 0, vy: speed, yaw: 0, y: i * speed * TICK, ladder: true, ladderYaw: 0, grounded: false })));
    return (anims.at(-1).ladderPhase - anims[0].ladderPhase) / (128 * speed * TICK / U);
  };
  near(cycles(150 * U), LADDER_CYCLE_FAST, 1e-9);
  near(cycles(300 * U), LADDER_CYCLE_FAST, 1e-9);
  near(cycles(1e-6), LADDER_CYCLE_SLOW, 1e-6);
  near(cycles(-150 * U), LADDER_CYCLE_FAST, 1e-9); // downwards it runs backwards at the same rate
});

test('a teleport resets the air, landing and turn state', () => {
  const tracker = createGaitTracker();
  tracker.step({ vx: 3, vz: 0, yaw: 0, y: 5, grounded: false, vy: 2, teleport: true }, TICK);
  tracker.step({ vx: 3, vz: 0, yaw: 0, y: 5.1, grounded: false, vy: 1.9 }, TICK);
  const landed = tracker.step({ vx: 3, vz: 0, yaw: 3, y: 0, grounded: true }, TICK);
  assert.equal(landed.landAge, 0);
  const respawn = tracker.step({ vx: 0, vz: 0, yaw: -3, y: 9, grounded: true, teleport: true }, TICK);
  assert.equal(respawn.landAge, 99);
  assert.equal(respawn.yawRate, 0);
  assert.equal(respawn.air, false);
  assert.equal(respawn.crouch, 0);
});

test('a ladder let go of before its fade-in is done hands the held pose over gradually', () => {
  const run = { vx: 0, vz: -5.7, yaw: 0, y: 3, grounded: true, ladder: false };
  const climb = { vx: 0, vz: 0, vy: 2, yaw: 0, y: 3, ladder: true, ladderYaw: 0, grounded: false };
  const n = Math.ceil(LADDER_FADE / TICK) + 1;
  for (const ticks of [1, 3, 8]) {
    const anims = runTracker([...Array(20).fill(run), ...Array(ticks).fill(climb), ...Array(n).fill({ ...run, vy: -1, grounded: false })]);
    const release = anims.slice(20 + ticks);
    near(release[0].ladderHeld, 1 - ticks * TICK / LADDER_FADE - TICK / LADDER_FADE);
    near(release[0].ladderUnder.fwd, 5.7);
    for (let i = 1; i < release.length; i += 1) assert.ok(release[i].ladderHeld <= release[i - 1].ladderHeld);
    assert.deepEqual([release.at(-1).ladderHeld, release.at(-1).ladderUnder], [0, null]);
  }
});

test('turning past straight away from the ladder keeps the side the climber turned from', () => {
  const into = angle => ({ vx: 0, vz: 0, vy: 2, yaw: angle * Math.PI / 180, y: 3, ladder: true, ladderYaw: 0, grounded: false });
  const turn = degrees => runTracker(degrees.map(into)).at(-1);
  assert.deepEqual([turn([100, 130, 175, 190]).ladderSide, turn([-100, -130, -175, -190]).ladderSide], [1, -1]);
  assert.equal(turn([180, 100, 20, -10]).ladderSide, 1);
});

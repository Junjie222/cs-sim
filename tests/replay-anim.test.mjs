import assert from 'node:assert/strict';
import test from 'node:test';
import { keyBits } from '../src/clip-hud.mjs';
import { BOT_FALL_SECONDS } from '../src/match.mjs';
import { createPlayer, stepPlayer, TICK_RATE } from '../src/movement.mjs';
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs';
import { CADENCE, GRAVITY, LADDER_CYCLE_FAST, LADDER_CYCLE_SLOW, locomotionBlend, U } from '../src/anim-gait.mjs';

const MAPS = ['harbor'];
const floor = { x: 0, y: -0.5, z: 0, w: 160, h: 1, d: 160 };
const stand = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };
const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`);
const roundTrip = recorder => parseReplay(JSON.stringify(recorder.finish()), MAPS);
const recorder = (tickRate = TICK_RATE) => createRecorder({ mapId: 'harbor', tickRate });
const secondsOf = tick => tick / TICK_RATE;

/** Records a take by driving the app's own movement code, so velocities, grounding and events are the real ones. */
function recordMovement(inputs, { solids = [floor], start = {}, combat = () => ({}) } = {}) {
  const take = recorder();
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 });
  Object.assign(player, { grounded: true }, start);
  inputs.forEach((input, i) => {
    const events = stepPlayer(player, input, solids, {});
    take.capture({ ...player }, events, { keys: keyBits(input), ...combat(i, player) });
  });
  return roundTrip(take);
}

function frames(count, make) {
  return Array.from({ length: count }, (_, i) => ({ ...stand, ...make(i) }));
}

function recordFrames(list, combat = () => ({}), markers = () => []) {
  const take = recorder();
  list.forEach((frame, i) => take.capture(frame, markers(i), combat(i)));
  return roundTrip(take);
}

test('a forward run records fwd > 0 and the right compass clip, a strafe left records left > 0', () => {
  const inputs = [...Array(60).fill({ forward: 1, yaw: 0.7 }), ...Array(60).fill({ strafe: -1, yaw: 0.7 })];
  const replay = recordMovement(inputs);
  const run = sampleReplay(replay, secondsOf(55)).anim;
  assert.ok(run.fwd > 5 && Math.abs(run.left) < 0.01);
  assert.equal(run.speed, Math.hypot(run.fwd, run.left));
  assert.equal(run.walk, false);
  const forward = locomotionBlend(run.fwd, run.left, run.crouch, run.walk);
  assert.ok(forward.run.n > 0.99);
  const strafe = sampleReplay(replay, secondsOf(119)).anim;
  assert.ok(strafe.left > 5 && Math.abs(strafe.fwd) < 1); // friction is still bleeding off the old forward speed
  assert.ok(locomotionBlend(strafe.fwd, strafe.left, 0, false).run.w > 0.85);
  assert.ok(strafe.phase > run.phase);
  // Gait phase integrates at the cadence of the clips blended.
  const a = sampleReplay(replay, secondsOf(40)).anim.phase, b = sampleReplay(replay, secondsOf(50)).anim.phase;
  near(b - a, 10 / TICK_RATE / CADENCE.run, 0.002);
  const backwards = recordMovement(Array(40).fill({ forward: -1, walk: true }));
  const walk = sampleReplay(backwards, secondsOf(39)).anim;
  assert.equal(walk.walk, true);
  assert.ok(walk.fwd < 0 && walk.fwd > -4);
  assert.ok(locomotionBlend(walk.fwd, walk.left, 0, walk.walk).walk.s > 0.9);
});

test('a jump is told from a walk-off and height comes from where the airborne stretch lands', () => {
  const jumpAt = 30;
  const inputs = Array.from({ length: 200 }, (_, i) => ({ forward: 1, jump: i === jumpAt }));
  const replay = recordMovement(inputs);
  const before = sampleReplay(replay, secondsOf(jumpAt - 1)).anim;
  assert.deepEqual([before.air, before.jumped, before.airTime, before.height, before.landAge], [false, false, 0, 0, 99]);
  const takeoff = sampleReplay(replay, secondsOf(jumpAt)).anim;
  assert.deepEqual([takeoff.air, takeoff.jumped, takeoff.airTime], [true, true, 0]);
  near(sampleReplay(replay, secondsOf(jumpAt + 10)).anim.airTime, 10 / TICK_RATE, 1e-5);
  // The apex of a 301.99 u/s jump at 800 u/s^2 is about 57 units.
  const apexTick = replay.frames.reduce((best, frame, i) => (frame.y > replay.frames[best].y ? i : best), 0);
  near(sampleReplay(replay, secondsOf(apexTick)).anim.height, 57 * 0.0254, 0.03);
  const landTick = replay.frames.findIndex((frame, i) => i > jumpAt && frame.grounded);
  assert.ok(landTick > apexTick);
  const heights = [];
  for (let i = jumpAt; i < landTick; i++) heights.push(sampleReplay(replay, secondsOf(i)).anim.height);
  assert.ok(heights.every(h => h >= 0));
  assert.ok(heights.at(-1) < 0.35);
  near(sampleReplay(replay, secondsOf(landTick)).anim.height, 0);
  assert.equal(sampleReplay(replay, secondsOf(landTick)).anim.air, false);
  assert.equal(sampleReplay(replay, secondsOf(landTick)).anim.landAge, 0);
  const later = sampleReplay(replay, secondsOf(landTick + 12)).anim;
  near(later.landAge, 12 / TICK_RATE, 1e-5);
  assert.equal(later.jumped, true);
  // Sub-tick samples interpolate the continuous values and keep exact timers.
  const half = sampleReplay(replay, secondsOf(jumpAt + 10.5)).anim;
  near(half.airTime, 10.5 / TICK_RATE, 1e-5);
  const lo = sampleReplay(replay, secondsOf(jumpAt + 10)).anim.height, hi = sampleReplay(replay, secondsOf(jumpAt + 11)).anim.height;
  near(half.height, (lo + hi) / 2, 1e-5);
  assert.equal(sampleReplay(replay, secondsOf(landTick - 0.5)).anim.air, true);
  near(sampleReplay(replay, secondsOf(landTick - 0.5)).anim.landAge, 99);

  // Walking off a 3 m ledge is a fall, not a jump, and starts at the full drop height.
  const lower = { x: 0, y: -0.5, z: 0, w: 60, h: 1, d: 60 };
  const ledge = { x: 0, y: 1.5, z: 0, w: 4, h: 3, d: 4 }; // top at 3, z in [-2, 2]
  const walkOff = recordMovement(Array(200).fill({ forward: 1 }), { solids: [lower, ledge], start: { y: 3, z: 0 } });
  const off = walkOff.frames.findIndex(frame => !frame.grounded);
  assert.ok(off > 0);
  const offAnim = sampleReplay(walkOff, secondsOf(off)).anim;
  assert.equal(offAnim.jumped, false);
  assert.equal(offAnim.air, true);
  near(offAnim.height, 3, 0.1);
  assert.ok(sampleReplay(walkOff, secondsOf(off + 20)).anim.height < offAnim.height);
});

test('a jump onto a ledge does not start in the landing pose', () => {
  const ledge = { x: 0, y: 0.5, z: -5, w: 6, h: 1, d: 4 }; // top at 1 m, its face is 3 m ahead
  const inputs = Array.from({ length: 240 }, (_, i) => ({ forward: 1, jump: i === 20 }));
  const replay = recordMovement(inputs, { solids: [floor, ledge] });
  const landTick = replay.frames.findIndex((frame, i) => i > 20 && frame.grounded);
  assert.ok(replay.frames[landTick].y > 0.95);
  const early = sampleReplay(replay, secondsOf(24)).anim;
  // Measured against the plain landing height it would be 0 all the way up to the ledge's level.
  assert.ok(early.height > 0.04 && early.height < 0.3, `height ${early.height}`);
  near(sampleReplay(replay, secondsOf(landTick)).anim.height, 0);
});

test('riding a surf ramp is airborne without free fall: height 0 and flagged', () => {
  const list = frames(120, i => (i < 10 ? {} : {
    y: 30 - (i - 10) * 0.004, vy: -0.5, vx: 6, vz: -8, grounded: false,
  }));
  const replay = recordFrames(list);
  const mid = sampleReplay(replay, secondsOf(80)).anim;
  assert.equal(mid.air, true);
  assert.equal(mid.riding, true);
  assert.equal(mid.height, 0);
  assert.equal(mid.jumped, false);
  assert.equal(sampleReplay(replay, secondsOf(11)).anim.riding, false);
  // A free fall of the same length is not riding and keeps its height above where it lands.
  const fall = recordFrames(frames(150, i => (i < 10 ? { y: 10 } : i < 140
    ? { y: 10 - 0.5 * GRAVITY * ((i - 10) / TICK_RATE) ** 2, vy: -GRAVITY * (i - 10) / TICK_RATE, grounded: false } : { y: 0 })));
  const freeFall = sampleReplay(fall, secondsOf(60)).anim;
  assert.equal(freeFall.riding, false);
  assert.ok(freeFall.height > 3);
});

test('ladder fields come from the recorded ladder yaw, with a fallback for older takes', () => {
  const into = 0.5;
  const climb = (i, yawOffset) => ({ y: i * 0.02, vy: 2.5, grounded: false, ladder: true, yaw: into + yawOffset });
  const withYaw = recordFrames(frames(60, i => ({ ...climb(i, i < 30 ? 0.3 : 3.0), ladderYaw: into })));
  const front = sampleReplay(withYaw, secondsOf(10)).anim;
  assert.equal(front.ladder, true);
  assert.equal(front.air, false);
  near(front.ladderAngle, 0.3 * 180 / Math.PI, 0.001);
  const cycles = (sampleReplay(withYaw, secondsOf(29)).anim.ladderPhase - sampleReplay(withYaw, secondsOf(20)).anim.ladderPhase) / (9 * 0.02 / U);
  assert.ok(cycles >= LADDER_CYCLE_FAST - 1e-6 && cycles <= LADDER_CYCLE_SLOW + 1e-6, `${cycles}`);
  assert.equal(front.ladderBack, false);
  const back = sampleReplay(withYaw, secondsOf(50)).anim;
  assert.equal(back.ladderBack, true);
  near(back.ladderAngle, 3.0 * 180 / Math.PI, 0.01);
  // Takes without ladderYaw assume the climber faces the ladder (circular mean of the yaw over the climb) ...
  const legacy = recordFrames(frames(60, i => climb(i, i % 2 ? 0.2 : -0.2)));
  near(sampleReplay(legacy, secondsOf(10)).anim.ladderAngle, -0.2 * 180 / Math.PI, 0.001);
  near(sampleReplay(legacy, secondsOf(11)).anim.ladderAngle, 0.2 * 180 / Math.PI, 0.001);
  // ... and sliding sideways along the rungs reveals the ladder face: into the ladder is perpendicular to the slide.
  const sliding = recordFrames(frames(60, i => ({ ...climb(i, 0), yaw: 0.6, vx: 1.5, vz: 0 })));
  near(sampleReplay(sliding, secondsOf(20)).anim.ladderAngle, 0.6 * 180 / Math.PI, 0.01);
  // Off the ladder the ladder fields are neutral.
  const idle = sampleReplay(recordFrames([stand, stand]), 0).anim;
  assert.deepEqual([idle.ladder, idle.ladderPhase, idle.ladderAngle, idle.ladderBack], [false, 0, 0, false]);
});

test('a ladder grab in a take fades in between ticks too, over the pose of the last tick before it, the same from any seek', () => {
  const replay = recordFrames(frames(80, i => (i < 30 ? { y: 5 + i * 0.01, vy: 1.2, vz: -4, grounded: false }
    : i < 60 ? { y: 5.3 + i * 0.03, vy: 4, grounded: false, ladder: true, ladderYaw: 0.4, yaw: 0.4 } : { y: 7, vy: -1, grounded: false, yaw: 0.4 })));
  const animAt = tick => sampleReplay(replay, secondsOf(tick)).anim;
  let last = 0;
  for (let tick = 29; tick <= 45; tick += 0.25) {
    const { ladderWeight } = animAt(tick);
    assert.ok(ladderWeight >= last - 1e-6 && ladderWeight - last < 0.05, `${tick}: ${last} -> ${ladderWeight}`);
    last = ladderWeight;
  }
  near(last, 1);
  const under = animAt(32).ladderUnder, before = animAt(29);
  near(under.airTime, before.airTime, 1e-6);
  near(under.height, before.height, 1e-6);
  near(under.fwd, before.fwd, 1e-6);
  assert.deepEqual(animAt(32), animAt(32));
  near(animAt(29.5).ladderAngle, (sampleReplay(replay, secondsOf(29.5)).yaw - 0.4) * 180 / Math.PI, 1e-3); // already on its way in
  assert.ok(animAt(62).ladderWeight > 0 && animAt(62).ladderExit);
  // Just before a tick the body is where it is on the tick: held as it was before the grab, and already in the air at the release.
  const grab = animAt(29.98);
  near(grab.ladderUnder.fwd, before.fwd, 1e-6);
  near(grab.ladderHeld, 1 - grab.ladderWeight, 1e-6);
  const off = animAt(59.98), on = animAt(60);
  assert.deepEqual([off.air, off.ladderExit, on.air, on.ladderExit], [true, true, true, true]);
  near(off.height, on.height, 1e-6);
  near(off.airTime, on.airTime, 1e-6);
  assert.equal(animAt(78).ladderWeight, 0);
});

test('a teleport cuts every continuous value instead of blending through it', () => {
  const replay = recordFrames(frames(4, i => ({ x: i < 2 ? 0 : 50, vz: -6, teleport: i === 2, y: i < 2 ? 0 : 5 })));
  const before = sampleReplay(replay, secondsOf(1.5)).anim;
  const at = sampleReplay(replay, secondsOf(1)).anim;
  assert.deepEqual(before, at);
});

test('scrubbing forwards, backwards and at sub-ticks gives identical animation data', () => {
  const bots = (i, hp = 100) => [[1 + i * 0.01, 0, 2, 0.5, 0, hp, false], [3, 0, 2 - i * 0.03, 0, 0, i < 40 ? 100 : 0, false]];
  const take = recorder();
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 });
  player.grounded = true;
  for (let i = 0; i < 160; i++) {
    const input = { forward: 1, strafe: i > 90 ? -1 : 0, jump: i === 30 || i === 100, crouch: i > 130, walk: i > 70 && i < 90 };
    const events = stepPlayer(player, { ...input, yaw: i * 0.01 }, [floor], {});
    take.capture({ ...player }, events, {
      keys: keyBits(input), bots: bots(i), botCrouch: i > 20 ? 1 : 0,
      ...(i >= 40 && { botDeathYaws: [null, 1.2] }), ...(i >= 40 && { botDeathZones: [null, 'head'] }),
    });
  }
  const replay = roundTrip(take);
  const times = [];
  for (let tick = 0; tick <= 159; tick += 0.37) times.push(secondsOf(tick));
  const forward = times.map(seconds => structuredClone(sampleReplay(replay, seconds)));
  const backward = [...times].reverse().map(seconds => structuredClone(sampleReplay(replay, seconds))).reverse();
  assert.deepEqual(backward, forward);
  // A freshly parsed copy (no cache) agrees too.
  const copy = parseReplay(JSON.stringify(replay), MAPS);
  assert.deepEqual(times.map(seconds => structuredClone(sampleReplay(copy, seconds))), forward);
  assert.ok(forward.every(sample => sample.anim && sample.botAnim));
});

test('bot gait is derived from the bot rows and the crouch mask', () => {
  const row = (i, x, z, yaw = 0, hp = 100) => [x, 0, z, yaw, 0, hp, false];
  const list = frames(200, () => ({}));
  const take = recorder();
  list.forEach((frame, i) => take.capture(frame, [], {
    bots: [
      row(i, 0, -i * 0.046875, 0, i < 150 ? 100 : 0), // 6 m/s forward (yaw 0 faces -z), dies at tick 150
      row(i, i * 0.046875, 0, 0), // 6 m/s to the right
      row(i, 5, 5, i * 0.01), // standing, turning left
    ],
    botCrouch: i >= 50 ? 0b100 : 0,
  }));
  const replay = roundTrip(take);
  const sample = sampleReplay(replay, secondsOf(100));
  assert.equal(sample.botAnim.length, 3);
  const [forward, right, turning] = sample.botAnim;
  near(forward.fwd, 6, 0.03);
  near(forward.left, 0, 0.03);
  near(right.left, -6, 0.03);
  near(right.fwd, 0, 0.03);
  assert.ok(locomotionBlend(right.fwd, right.left, right.crouch, false).run.e > 0.99);
  assert.ok(forward.phase > 0 && turning.phase === 0);
  assert.ok(turning.yawRate > 70 && turning.yawRate < 76, `yaw rate ${turning.yawRate}`); // 0.01 rad per tick is 73 deg/s
  near(turning.crouch, 1, 1e-3);
  assert.equal(forward.crouch, 0);
  assert.deepEqual(Object.keys(forward).sort(), ['air', 'airTime', 'crouch', 'fwd', 'height', 'jumped', 'landAge', 'left', 'phase', 'riding', 'speed', 'walk', 'yawRate']);
  assert.deepEqual([forward.walk, forward.air, forward.jumped, forward.height, forward.riding], [false, false, false, 0, false]);
  // The crouch eases in over a few ticks after the mask bit is set.
  const easing = sampleReplay(replay, secondsOf(53)).botAnim[2].crouch;
  assert.ok(easing > 0.2 && easing < 0.9);
  assert.equal(sampleReplay(replay, secondsOf(49)).botAnim[2].crouch, 0);
  // Dead bots have no gait.
  assert.equal(sampleReplay(replay, secondsOf(160)).botAnim[0], null);
});

test('impact lookup preserves order and ages across backwards seeks and round boundaries', () => {
  const take = recorder();
  for (let i = 0; i < 60; i++) {
    const tracer = { start: [0, 0, 0], end: [i, 0, 0], impacts: [{ kind: 'wall', pos: [i, 0, 0] }] };
    take.capture({ ...stand, teleport: i === 25 || i === 50 }, [], [0, 8, 25, 40].includes(i) ? { tracer } : {});
  }
  const replay = roundTrip(take);
  const at = i => sampleReplay(replay, secondsOf(i)).impacts?.map(ev => [ev.pos[0], ev.age * TICK_RATE]);
  assert.equal(at(51), undefined);
  assert.deepEqual(at(43), [[40, 3], [25, 18]]);
  assert.deepEqual(at(10), [[8, 2], [0, 10]]);
  assert.deepEqual(at(25), [[25, 0]]);
});

test('a running bot carries momentum to the last living sample without borrowing another life or a teleport', () => {
  const take = recorder();
  for (let i = 0; i < 42; i++) {
    const alive = i < 20 || i >= 22;
    // Positions are stored to millimetres. Use exact millimetre steps.
    const z = i < 22 ? -0.032 * i : i < 32 ? 15 + 0.016 * (i - 22) : -30;
    take.capture({ ...stand, teleport: i === 32 }, [], { bots: [[0, 0, z, 0, 0, alive ? 100 : 0, false]] });
  }
  const replay = roundTrip(take);
  const at = i => sampleReplay(replay, secondsOf(i));
  near(at(20).botDeathAnim[0].fwd, 0.032 * TICK_RATE);
  near(at(19).botSpeeds[0], 0.032 * TICK_RATE);
  near(at(22).botAnim[0].fwd, -0.016 * TICK_RATE);
  near(at(31).botAnim[0].fwd, -0.016 * TICK_RATE);
  near(at(32).botSpeeds[0], 0);
  assert.deepEqual(at(21).botDeathAnim[0], at(19).botAnim[0]);
});

test('recording mid-fall preserves the physics clock beyond the legacy animation limit', () => {
  const take = recorder();
  const bots = [[0, 0, 0, 0, 0, 0, false]];
  for (let i = 0; i < 10; i++) take.capture(stand, [], { bots, botDeathAges: [BOT_FALL_SECONDS], botDeathElapsed: [1.75 + i / TICK_RATE] });
  const replay = roundTrip(take);
  assert.equal(replay.frames[1].botDeathElapsed, undefined);
  near(sampleReplay(replay, secondsOf(5)).botDeathElapsed[0], 1.75 + 5 / TICK_RATE);
  assert.equal(sampleReplay(replay, 0).botDeathAges[0], BOT_FALL_SECONDS);
  replay.frames[0].botDeathElapsed = [-1];
  assert.throws(() => parseReplay(JSON.stringify(replay), MAPS));
});

test('bot deaths expose an uncapped clock, the stance at death and the bullet yaw', () => {
  const live = [0, 0, 0, 0, 0, 100, false];
  const dead = [0, 0, 0, 0, 0, 0, false];
  const take = recorder();
  for (let i = 0; i < 700; i++) {
    const first = i >= 100, second = i >= 300 && i < 520;
    take.capture(stand, [], {
      bots: [first ? dead : live, second ? dead : live],
      botCrouch: (i === 100 ? 0 : i > 100 && i < 110 ? 1 : 0) | (i >= 300 ? 2 : 0),
      ...((first || second) && { botDeathZones: [first ? 'body' : null, second ? 'head' : null] }),
      ...((first || second) && { botDeathYaws: [first ? -2 : null, second ? 3 : null] }),
      ...((first || second) && { botDeathPoints: [first ? [1, 2, 3] : null, second ? [4, 5, 6] : null] }),
      ...((first || second) && { botDeathPitches: [first ? 0.21 : null, second ? -0.3 : null] }),
    });
  }
  const replay = roundTrip(take);
  assert.equal(sampleReplay(replay, secondsOf(99)).botDeathElapsed, undefined);
  const start = sampleReplay(replay, secondsOf(100));
  assert.deepEqual(start.botDeathElapsed, [0, null]);
  assert.deepEqual(start.botDeathCrouched, [false, null]);
  assert.deepEqual(start.botDeathYaws, [-2, null]);
  assert.equal(start.botAnim[0], null);
  // The capped fall age stops at 1.2 s while the uncapped clock goes on.
  const long = sampleReplay(replay, secondsOf(100 + 3.5 * TICK_RATE));
  assert.equal(long.botDeathAges[0], BOT_FALL_SECONDS);
  near(long.botDeathElapsed[0], 3.5, 1e-4);
  assert.deepEqual(long.botDeathCrouched, [false, null]);
  // The second bot died crouching (its mask bit is set at the death tick).
  const second = sampleReplay(replay, secondsOf(320));
  near(second.botDeathElapsed[1], 20 / TICK_RATE, 1e-4);
  assert.deepEqual(second.botDeathCrouched, [false, true]);
  assert.deepEqual(second.botDeathYaws, [-2, 3]);
  assert.deepEqual(second.botDeathPoints, [[1, 2, 3], [4, 5, 6]]);
  assert.equal(replay.frames[301].botDeathPoints, undefined);
  assert.deepEqual(sampleReplay(replay, secondsOf(105)).botDeathPoints, [[1, 2, 3], null]);
  assert.deepEqual(second.botDeathPitches, [0.21, -0.3]);
  assert.equal(replay.frames[301].botDeathPitches, undefined);
  assert.deepEqual(sampleReplay(replay, secondsOf(105)).botDeathPitches, [0.21, null]);
  // The gait data of the last living tick travels with the death: the pose the corpse ragdoll starts from (a pure function of the take).
  const gait = sampleReplay(replay, secondsOf(99)).botAnim[0];
  assert.deepEqual(start.botDeathAnim[0], long.botDeathAnim[0], 'the same object content however late it is read');
  assert.equal(start.botDeathAnim[1], null);
  assert.equal(start.botDeathAnim[0], long.botDeathAnim[0], 'a stable object per death (the view keys its cache on it)');
  for (const key of ['fwd', 'left', 'crouch', 'phase']) near(start.botDeathAnim[0][key], gait[key], 1e-6);
  assert.equal(second.botDeathAnim[1].crouch >= 0, true);
  assert.equal(sampleReplay(replay, secondsOf(99)).botDeathAnim, undefined);
  // Back alive: a fresh clock for the next death, and no stale data while alive.
  const revived = sampleReplay(replay, secondsOf(530));
  assert.equal(revived.botDeathElapsed[1], null);
  assert.equal(revived.botDeathCrouched[1], null);
  assert.equal(revived.botDeathYaws[1], null);
  assert.equal(revived.botDeathAnim[1], null);
  assert.ok(revived.botAnim[1]);
});

test('takes that open on a dead bot start its clock from the recorded age, or long ago when it is saturated', () => {
  const dead = [0, 0, 0, 0, 0, 0, false];
  const live = [0, 0, 0, 0, 0, 100, false];
  const take = recorder();
  for (let i = 0; i < 10; i++) take.capture(stand, [], { bots: [dead, dead, live], ...(i === 0 && { botDeathAges: [0.5, BOT_FALL_SECONDS, null] }) });
  const replay = roundTrip(take);
  const sample = sampleReplay(replay, secondsOf(4));
  near(sample.botDeathElapsed[0], 0.5 + 4 / TICK_RATE, 1e-4);
  assert.ok(sample.botDeathElapsed[1] > 30);
  assert.equal(sample.botDeathElapsed[2], null);
  assert.deepEqual(sample.botDeathCrouched, [false, false, null]);
  assert.deepEqual(sample.botDeathYaws, [null, null, null]);
  assert.deepEqual(sample.botDeathAnim, [null, null, null], 'a take that opens on a corpse has no last living tick');
  delete replay.frames[0].botDeathAges;
  assert.ok(sampleReplay(parseReplay(JSON.stringify(replay), MAPS), 0).botDeathElapsed[0] >= 30);
});

test('runner deaths report stance, zone and bullet yaw; older takes fall back to the death tick', () => {
  const list = frames(40, i => ({ crouched: i >= 20 && i < 30, stanceBlend: i >= 20 && i < 30 ? 1 : 0 }));
  const take = recorder();
  list.forEach((frame, i) => take.capture(frame, [], {
    health: i >= 25 ? 0 : 100,
    ...(i >= 25 && { deathZone: 'head', deathYaw: 2.5, deathPitch: -0.18 }),
  }));
  const raw = take.finish();
  assert.equal(raw.frames[25].deathZone, 'head');
  assert.equal(raw.frames[26].deathPitch, undefined);
  assert.equal(raw.frames[26].deathZone, undefined); // only the first health 0 frame carries it
  const replay = parseReplay(JSON.stringify(raw), MAPS);
  const alive = sampleReplay(replay, secondsOf(24));
  assert.equal(alive.deathZone, undefined);
  assert.equal(alive.deathCrouched, undefined);
  const dead = sampleReplay(replay, secondsOf(28));
  assert.deepEqual([dead.deathZone, dead.deathYaw, dead.deathCrouched], ['head', 2.5, true]);
  assert.equal(dead.deathPitch, -0.18);
  near(dead.deathAge, 3 / TICK_RATE, 1e-9);
  assert.equal(alive.deathAnim, undefined);
  assert.deepEqual(dead.deathAnim, sampleReplay(replay, secondsOf(27)).deathAnim, 'the runner ragdoll starts from the last living tick of the take');
  assert.equal(dead.deathAnim.crouch, 1);
  assert.equal(dead.deathAnim.air, false);
  const legacy = recordFrames(list, i => ({ health: i >= 25 ? 0 : 100 }));
  const old = sampleReplay(legacy, secondsOf(35));
  assert.deepEqual([old.deathZone, old.deathYaw, old.deathCrouched], [null, null, true]);
  const stood = recordFrames(list, i => ({ health: i >= 32 ? 0 : 100 }));
  assert.equal(sampleReplay(stood, secondsOf(35)).deathCrouched, false);
});

test('the new optional fields are emitted only when set and survive a round trip', () => {
  const plain = recorder();
  plain.capture(stand, [], { bots: [[0, 0, 0, 0, 0, 100, false]], botCrouch: 0 });
  plain.capture({ ...stand, ladder: false }, [], { bots: [[0, 0, 0, 0, 0, 0, false]], botDeathYaws: [null], health: 100 });
  const text = JSON.stringify(plain.finish());
  for (const key of ['botCrouch', 'botDeathYaws', 'ladderYaw', 'deathZone', 'deathYaw']) assert.equal(text.includes(key), false, key);

  const rich = recorder();
  rich.capture({ ...stand, ladder: true, ladderYaw: 1.23456 }, [], { bots: [[0, 0, 0, 0, 0, 100, false], [1, 0, 1, 0, 0, 100, false]], botCrouch: 2 });
  rich.capture({ ...stand, ladder: false, ladderYaw: 1 }, [], { bots: [[0, 0, 0, 0, 0, 0, false], [1, 0, 1, 0, 0, 100, false]], botDeathYaws: [-7.5, null], botDeathZones: ['leg', null], botDeathWall: [true, false] });
  const raw = rich.finish();
  assert.equal(raw.version, 1);
  assert.equal(raw.frames[0].ladderYaw, 1.235);
  assert.equal(raw.frames[0].botCrouch, 2);
  assert.equal(raw.frames[1].ladderYaw, undefined);
  assert.equal(raw.frames[1].botCrouch, undefined);
  near(raw.frames[1].botDeathYaws[0], -7.5 + 2 * Math.PI, 0.001);
  assert.equal(raw.frames[1].botDeathYaws[1], null);
  assert.deepEqual(raw.frames[1].botDeathWall, [true, false]);
  const parsed = parseReplay(JSON.stringify(raw), MAPS);
  assert.deepEqual(parsed.frames, raw.frames);
  assert.deepEqual(Object.keys(parsed.frames[0]).filter(key => !(key in stand)).sort(), ['bots', 'botCrouch', 'ladder', 'ladderYaw'].sort());
});

test('older takes without any of the new fields play with defaults', () => {
  const take = recordFrames(frames(30, i => ({ vz: -5, z: -i * 5 / TICK_RATE })), () => ({ bots: [[0, 0, 0, 0, 0, 100, false]] }));
  for (const frame of take.frames) {
    for (const key of ['botCrouch', 'botDeathYaws', 'ladderYaw', 'deathZone', 'deathYaw']) assert.equal(frame[key], undefined);
  }
  const sample = sampleReplay(take, secondsOf(15));
  assert.ok(sample.anim.fwd > 4.9);
  assert.equal(sample.botAnim[0].crouch, 0);
  assert.equal(sample.botDeathElapsed, undefined);
  // And a replay without bots has no botAnim at all.
  assert.equal(sampleReplay(recordFrames(frames(3, () => ({}))), 0).botAnim, undefined);
});

test('malformed animation fields are rejected while recording and while loading', () => {
  const bots = [[0, 0, 0, 0, 0, 100, false], [0, 0, 0, 0, 0, 0, false]];
  const capture = combat => recorder().capture(stand, [], { bots, ...combat });
  for (const combat of [
    { botCrouch: 1.5 }, { botCrouch: -1 }, { botCrouch: 512 }, { botCrouch: 4 }, { botCrouch: '1' },
    { botDeathYaws: [null] }, { botDeathYaws: [1, null] }, { botDeathYaws: [null, 'x'] }, { botDeathYaws: [null, NaN] },
    { botDeathYaws: [null, 1e9] }, { botDeathYaws: 5 },
    { botDeathPoints: [null] }, { botDeathPoints: [null, [1, 2]] }, { health: 0, deathPoint: [1, '2', 3] },
    { botDeathPitches: [null, 2] }, { botDeathPitches: [0, null] }, { health: 0, deathPitch: -2 },
    { health: 100, deathZone: 'head' }, { health: 0, deathZone: 'arm' }, { health: 0, deathYaw: 'x' }, { health: 0, deathYaw: NaN },
    { deathYaw: 1 }, { health: 0, deathZone: 1 },
  ]) {
    assert.throws(() => capture(combat), /Invalid combat data/, JSON.stringify(combat));
  }
  assert.throws(() => recorder().capture(stand, [], { botCrouch: 1 }), /Invalid combat data/);
  assert.throws(() => recorder().capture({ ...stand, ladder: true, ladderYaw: 'x' }), /Invalid replay frame/);
  assert.throws(() => recorder().capture({ ...stand, ladder: true, ladderYaw: Infinity }), /Invalid replay frame/);
  assert.doesNotThrow(() => capture({ botCrouch: 3, botDeathYaws: [null, 1] }));
  assert.doesNotThrow(() => recorder().capture(stand, [], { health: 0, deathZone: 'leg', deathYaw: 0 }));

  const good = recorder();
  good.capture(stand, [], { bots });
  good.capture(stand, [], { bots, botCrouch: 1 });
  const raw = JSON.parse(JSON.stringify(good.finish()));
  for (const patch of [{ botCrouch: 7 }, { botCrouch: 0.5 }, { botDeathYaws: [0, 1] }, { botDeathYaws: ['a', null] }, { deathZone: 'head' },
    { health: 0, deathZone: 'x' }, { ladder: true, ladderYaw: 'x' }, { ladderYaw: {} }]) {
    const broken = structuredClone(raw);
    Object.assign(broken.frames[1], patch);
    assert.throws(() => parseReplay(JSON.stringify(broken), MAPS), /Invalid (combat data|replay frame)/, JSON.stringify(patch));
  }
  // A ladder yaw on a frame that is not climbing is dropped (never an error mid-recording).
  const dropped = recorder();
  dropped.capture({ ...stand, ladder: false, ladderYaw: 1 });
  assert.equal(dropped.finish().frames[0].ladderYaw, undefined);
});

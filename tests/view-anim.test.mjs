import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { keyBits } from '../src/clip-hud.mjs';
import { createPlayer, stepPlayer, TICK_RATE } from '../src/movement.mjs';
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs';
import { gaitClipTime, U } from '../src/anim-gait.mjs';
import { BOT_FALL_SECONDS } from '../src/match.mjs';
import { DEATH_CLIPS, deathLift } from '../src/death-clips.mjs';
import { createView } from '../src/view.mjs';
import { cs2Rig, total, weightsOf } from './cs2-fixture.mjs';

const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`);
const RUN = 225 * U;
const floor = { x: 0, y: -0.5, z: 0, w: 160, h: 1, d: 160 };
const renderer = {
  domElement: { width: 1280, height: 720 },
  render(scene) { scene.updateMatrixWorld(true); },
  clearDepth() {},
};
const base = { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, health: 100, weapon: 0, team: 'ct' };

function createCs2View(rigOptions) {
  const world = new THREE.Scene();
  const teamModels = new Map([['t', cs2Rig('t-rig', rigOptions)], ['ct', cs2Rig('ct-rig', rigOptions)]]);
  const view = createView(world, { solids: [], teamModels });
  const actors = () => world.children.filter(child => child.userData.vest);
  return { world, view, runner: () => actors()[0], bot: (i = 0) => actors()[1 + i], teammate: () => world.getObjectByName('RunboostTeammate'), draw: (pose, time = 0, mode = 'follow') => view.draw(renderer, pose, mode, time) };
}

/** Records a take by driving the app's own movement code, so velocities and keys are the real ones. */
function recordMovement(inputs, { solids = [floor], start = {}, bots } = {}) {
  const take = createRecorder({ mapId: 'harbor', tickRate: TICK_RATE });
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 });
  Object.assign(player, { grounded: true }, start);
  inputs.forEach((input, i) => {
    const events = stepPlayer(player, input, solids, {});
    take.capture({ ...player }, events, { keys: keyBits(input), ...(bots && bots(i)) });
  });
  return parseReplay(JSON.stringify(take.finish()), ['harbor']);
}
const at = tick => tick / TICK_RATE;

test('the replay runner blends the 8-way clips from its gait data and keeps their feet in phase', () => {
  const replay = recordMovement([...Array(60).fill({ forward: 1, yaw: 0.7 }), ...Array(60).fill({ strafe: -1, yaw: 0.7 })]);
  const { runner, draw } = createCs2View();
  let sample = sampleReplay(replay, at(55));
  draw(sample, 1);
  let used = weightsOf(runner());
  assert.ok(used.run_n[0] > 0.98, JSON.stringify(used));
  near(total(used), 1, 1e-6);
  near(used.run_n[1], gaitClipTime('run', 'n', sample.anim.phase) * 0.7332, 1e-4);
  sample = sampleReplay(replay, at(119));
  draw(sample, 2);
  used = weightsOf(runner());
  assert.ok(used.run_w[0] > 0.8, `strafe left must weigh run_w: ${JSON.stringify(used)}`);
  // Walking backwards with shift is the walk ring, direction s.
  const back = recordMovement(Array(40).fill({ forward: -1, walk: true }));
  draw(sampleReplay(back, at(39)), 3);
  used = weightsOf(runner());
  assert.ok(used.walk_s[0] > 0.9, JSON.stringify(used));
  assert.equal(runner().userData.localActor.actions.run, null, 'the legacy run action is not left playing at full weight');
});

test('poses are a pure function of the sample: scrubbing backwards and sub-frame times repeat exactly', () => {
  const replay = recordMovement(Array.from({ length: 260 }, (_, i) => ({ forward: 1, strafe: i > 100 ? 1 : 0, jump: i === 150, yaw: 0.3 })));
  const { runner, draw } = createCs2View();
  const pelvis = () => runner().getObjectByName('pelvis').position.toArray().join(',');
  const times = [at(40), at(152.5), at(200), at(70.3), at(152.5), at(40)];
  const seen = new Map();
  for (const time of times) {
    draw(sampleReplay(replay, time), time);
    const state = JSON.stringify([weightsOf(runner()), pelvis(), runner().rotation.y]);
    if (seen.has(time)) assert.equal(state, seen.get(time), `time ${time}`);
    seen.set(time, state);
  }
  assert.notEqual(seen.get(at(40)), seen.get(at(200)));
});

test('a jump plays jump_*, a walk-off from a ledge does not, and landing returns to the ground blend', () => {
  const jump = recordMovement(Array.from({ length: 200 }, (_, i) => ({ forward: 1, jump: i === 30 })));
  const { runner, draw } = createCs2View();
  draw(sampleReplay(jump, at(30 + 13)), 1); // 0.1 s after takeoff
  let used = weightsOf(runner());
  assert.ok(used.jump_n?.[0] > 0.3, JSON.stringify(used));
  near(used.jump_n[1], 13 / TICK_RATE, 2e-3);
  draw(sampleReplay(jump, at(30 + 80)), 2); // after the jump clip: the height scrub / slow clip
  used = weightsOf(runner());
  assert.ok(Object.keys(used).every(name => name.startsWith('inair_')), JSON.stringify(used));
  draw(sampleReplay(jump, at(190)), 3);
  assert.deepEqual(Object.keys(weightsOf(runner())), ['run_n']);
  // Walk off a ledge: airborne, never a jump clip, ground legs first.
  const ledge = { x: 0, y: -0.5, z: 0, w: 4, h: 1, d: 4 };
  const walkOff = recordMovement(Array(80).fill({ forward: 1 }), { solids: [ledge, { x: 0, y: -3, z: 0, w: 160, h: 1, d: 160 }] });
  const first = walkOff.frames.findIndex(frame => !frame.grounded);
  assert.ok(first > 0);
  draw(sampleReplay(walkOff, at(first + 6)), 4);
  used = weightsOf(runner());
  assert.equal(Object.keys(used).some(name => name.startsWith('jump_')), false, JSON.stringify(used));
  assert.ok(used.run_n[0] > 0.6, JSON.stringify(used));
});

test('crouch-walking and idle-crouch come from the stance blend of the sample', () => {
  const replay = recordMovement([...Array(50).fill({ forward: 1, crouch: true }), ...Array(120).fill({ crouch: true })]);
  const { runner, draw } = createCs2View();
  draw(sampleReplay(replay, at(45)), 1);
  const walking = weightsOf(runner());
  assert.ok(Object.keys(walking).some(name => name.startsWith('crouch_')), JSON.stringify(walking));
  draw(sampleReplay(replay, at(169)), 2);
  assert.deepEqual(Object.keys(weightsOf(runner())), ['crouch']);
});

test('ladders: the climb pose follows the replay ladder fields and the body faces the ladder', () => {
  const sample = { ...base, y: 3.4, ladder: true, anim: { ...fakeAnim(), ladder: true, ladderPhase: 2.25, ladderAngle: 45, ladderBack: false, crouch: 0 }, yaw: 1.2 };
  const { runner, draw } = createCs2View();
  draw(sample, 1);
  const used = weightsOf(runner());
  assert.deepEqual(Object.keys(used), ['ladder_facing_fast_45']);
  near(used.ladder_facing_fast_45[1], 0.25 * 1.6, 1e-3);
  near(runner().rotation.y, 1.2 - 45 * Math.PI / 180, 1e-9);
  draw({ ...base, anim: fakeAnim() }, 2);
  assert.equal(runner().rotation.y, 0);
});

function fakeAnim(over = {}) {
  return {
    fwd: 0, left: 0, speed: 0, walk: false, crouch: 0, phase: 0, air: false, jumped: false, airTime: 0, height: 0, landAge: 99,
    riding: false, ladder: false, ladderPhase: 0, ladderAngle: 0, ladderBack: false, yawRate: 0, ...over,
  };
}

test('live bots derive their gait from their velocity: forward -> run_n, sideways -> run_w, standing -> idle, crouch bit -> crouch pose', () => {
  const { bot, draw } = createCs2View();
  const row = (x = 0, z = 0) => [x, 0, z, 0, 0, 100, false];
  // The bot faces yaw 0 (-z). One tick of motion towards -z is forward.
  draw({ ...base, bots: [row()], botVelocities: [[0, -RUN]] }, 0);
  for (let i = 1; i <= 10; i++) draw({ ...base, bots: [row(0, -RUN * i / 60)], botVelocities: [[0, -RUN]] }, i / 60);
  let used = weightsOf(bot());
  assert.ok(used.run_n[0] > 0.98, JSON.stringify(used));
  // Strafing to its left (-x when facing -z) is w.
  draw({ ...base, bots: [row()], botVelocities: [[-RUN, 0]] }, 2);
  draw({ ...base, bots: [row()], botVelocities: [[-RUN, 0]] }, 2.016);
  used = weightsOf(bot());
  assert.ok(used.run_w[0] > 0.98, JSON.stringify(used));
  draw({ ...base, bots: [row()], botVelocities: [[0, 0]] }, 3);
  draw({ ...base, bots: [row()], botVelocities: [[0, 0]] }, 3.016);
  assert.deepEqual(Object.keys(weightsOf(bot())), ['idle']);
  // Crouch bit: eased in over a few draws, then idle-crouch only.
  for (let i = 0; i < 40; i++) draw({ ...base, bots: [row()], botVelocities: [[0, 0]], botCrouch: 1 }, 4 + i / 60);
  used = weightsOf(bot());
  assert.ok(used.crouch[0] > 0.99, JSON.stringify(used));
});

test('live bots without botVelocities fall back to the position change between draws; practice targets stand still', () => {
  const { bot, draw } = createCs2View();
  const row = (x, z) => [x, 0, z, 0, 0, 100, false];
  for (let i = 0; i <= 40; i++) draw({ ...base, bots: [row(0, -RUN * i / 60)] }, i / 60);
  const used = weightsOf(bot());
  assert.ok(used.run_n[0] > 0.9, JSON.stringify(used));
  const practice = createCs2View();
  for (let i = 0; i <= 10; i++) practice.draw({ ...base, practiceBots: true, bots: [row(0, -RUN * i / 60)] }, i / 60);
  assert.deepEqual(Object.keys(weightsOf(practice.bot())), ['idle']);
  // A teleport (new round) does not smear a huge speed over the next frames.
  draw({ ...base, bots: [row(30, 30)] }, 5);
  draw({ ...base, bots: [row(30, 30)] }, 5.016);
  assert.deepEqual(Object.keys(weightsOf(bot())), ['idle']);
});

test('replay bots use their precomputed botAnim, dead or hidden bots drop it', () => {
  const { bot, draw } = createCs2View();
  const rows = [[0, 0, 0, 0, 0, 100, false], [1, 0, 0, 0, 0, 100, false]];
  draw({ ...base, bots: rows, botAnim: [fakeAnim({ fwd: RUN }), fakeAnim({ left: RUN })] }, 1);
  assert.ok(weightsOf(bot(0)).run_n[0] > 0.98);
  assert.ok(weightsOf(bot(1)).run_w[0] > 0.98);
  draw({ ...base, bots: rows, botAnim: [null, null] }, 1.1);
  assert.deepEqual(Object.keys(weightsOf(bot(0))), ['idle'], 'a missing botAnim entry shows the idle pose');
});

test('the runboost teammate runs forward at its speed', () => {
  const { teammate, draw } = createCs2View();
  draw({ ...base, boostTeammate: { x: 2, y: 0, z: -4, yaw: 0.5, speed: RUN, crouched: false } }, 1.3);
  assert.ok(weightsOf(teammate()).run_n[0] > 0.98);
  draw({ ...base, boostTeammate: { x: 2, y: 0, z: -4, yaw: 0.5, speed: 0, crouched: true, stanceBlend: 1 } }, 1.4);
  assert.deepEqual(Object.keys(weightsOf(teammate())), ['crouch']);
});

test('bot deaths play the real clip in real time, never stretched to the 1.2 s fall, then hold the last pose', () => {
  const { bot, draw } = createCs2View();
  const row = [3, 1, -4, 0.5, 0, 0, false];
  const dead = (elapsed, extra = {}) => draw({ ...base, bots: [row], botDeathAges: [Math.min(elapsed, BOT_FALL_SECONDS)], botDeathElapsed: [elapsed],
    botDeathZones: ['head'], botDeathCrouched: [false], ...extra }, 50 + elapsed);
  const at = elapsed => { dead(elapsed); return weightsOf(bot()); };
  // head shot on bot 0 -> death_chest_a (2.5 s)
  near(at(0.3).death_chest_a[1], 0.3);
  near(at(1.0).death_chest_a[1], 1.0);
  near(at(2.5).death_chest_a[1], 2.5, 1e-3);
  near(at(40).death_chest_a[1], rigDuration(bot(), 'death_chest_a'));
  assert.equal(bot().visible, true);
  // Scrubbing back gives the same pose as going there directly.
  const forward = JSON.stringify([at(0.3), bot().rotation.y, bot().position.y]);
  at(2.0);
  assert.equal(JSON.stringify([at(0.3), bot().rotation.y, bot().position.y]), forward);
  // Lifted so no vertex is below the floor, with the lift of the clip at that time.
  near(at(1.0) && bot().position.y, 1 + deathLift('death_chest_a', 1.0), 1e-9);
  near(at(40) && bot().position.y, 1 + DEATH_CLIPS.death_chest_a.lift.at(-1), 1e-9);
  // The weapon socket hides while dead; the bot returns to a living gait when it respawns.
  draw({ ...base, bots: [[3, 1, -4, 0.5, 0, 100, false]], botAnim: [fakeAnim()] }, 60);
  assert.deepEqual(Object.keys(weightsOf(bot())), ['idle']);
  near(bot().position.y, 1, 1e-9);
});

function rigDuration(actor, name) {
  return actor.userData.localActor.cs2.entries.get(name).duration;
}

test('death clip choice: zone, bot index, stance and a shot from behind', () => {
  const { bot, draw } = createCs2View();
  const rows = Array.from({ length: 6 }, (_, i) => [i, 0, -4, 0, 0, 0, false]);
  const clips = (zones, extra = {}) => {
    draw({ ...base, bots: rows, botDeathAges: rows.map(() => 1.2), botDeathElapsed: rows.map(() => 0.5), botDeathZones: zones,
      botDeathCrouched: rows.map(() => false), ...extra }, 1);
    return rows.map((_, i) => Object.keys(weightsOf(bot(i))).find(name => name.startsWith('death_')));
  };
  assert.deepEqual(clips(['head', 'head', 'body', 'body', 'leg', 'leg']),
    ['death_chest_a', 'death_rshoulder', 'death_chest_b', 'death_gut_a', 'death_rknee_a', 'death_rknee_b']);
  // A shot from behind (bullet yaw ~ victim yaw 0) always falls forward.
  assert.deepEqual(clips(['head', 'head', 'body', 'body', 'leg', 'leg'], { botDeathYaws: rows.map(() => 0.2) }), rows.map(() => 'death_gut_a'));
  // From the front the body falls back with the corpse facing the shooter (bullet yaw pi -> victim yaw 0).
  assert.deepEqual(clips(['head', 'head', 'body', 'body', 'leg', 'leg'], { botDeathYaws: rows.map(() => Math.PI) }),
    ['death_chest_a', 'death_rshoulder', 'death_chest_b', 'death_gut_a', 'death_rknee_a', 'death_rknee_b']);
  near(bot(0).rotation.y, 0);
  // No zone recorded (old takes): body.
  assert.deepEqual(clips([null, null, null, null, null, null]).slice(0, 2), ['death_chest_b', 'death_gut_a']);
});

test('crouching victims ramp from the crouch pose over 0.12 s; standing victims from idle over 0.08 s', () => {
  const { bot, draw } = createCs2View();
  const rows = [[0, 0, 0, 0, 0, 0, false], [2, 0, 0, 0, 0, 0, false]];
  draw({ ...base, bots: rows, botDeathAges: [0.06, 0.06], botDeathElapsed: [0.06, 0.04], botDeathZones: ['body', 'body'], botDeathCrouched: [true, false] }, 1);
  const crouching = weightsOf(bot(0)), standing = weightsOf(bot(1));
  assert.deepEqual(Object.keys(crouching).sort(), ['crouch', 'death_chest_b']);
  near(crouching.crouch[0], 0.5, 1e-6);
  assert.deepEqual(Object.keys(standing).sort(), ['death_gut_a', 'idle']); // bot 1: odd index
  near(standing.idle[0], 0.5, 1e-6);
});

test('the corpse yaw turns towards the bullet over 0.15 s and stays', () => {
  const { bot, draw } = createCs2View();
  const row = [0, 0, 0, 0.2, 0, 0, false];
  const turn = elapsed => {
    draw({ ...base, bots: [row], botDeathAges: [Math.min(1.2, elapsed)], botDeathElapsed: [elapsed], botDeathZones: ['body'], botDeathCrouched: [false],
      botDeathYaws: [-Math.PI / 2 - 0.3] }, 1);
    return bot().rotation.y;
  };
  near(turn(0), 0.2);
  const target = 0.2 + (Math.PI / 2 - 0.3 - 0.2);
  near(turn(0.075), 0.2 + (target - 0.2) / 2, 1e-9);
  near(turn(0.15), target, 1e-9);
  near(turn(5), target, 1e-9);
});

test('a settled corpse is not re-posed: the mixer is untouched while its inputs repeat', () => {
  const { bot, draw } = createCs2View();
  const pose = elapsed => ({ ...base, bots: [[0, 0, 0, 0, 0, 0, false]], botDeathAges: [BOT_FALL_SECONDS], botDeathElapsed: [elapsed], botDeathZones: ['leg'], botDeathCrouched: [false] });
  draw(pose(10), 1);
  const { mixer } = bot().userData.localActor;
  let updates = 0;
  const update = mixer.update.bind(mixer);
  mixer.update = delta => { updates += 1; return update(delta); };
  for (let i = 0; i < 5; i++) draw(pose(10 + i), 2 + i);
  assert.equal(updates, 0);
  draw(pose(0.5), 8);
  assert.equal(updates, 1);
});

test('old takes that only know the capped death age treat a saturated age as long settled', () => {
  const { bot, draw } = createCs2View();
  draw({ ...base, bots: [[0, 0, 0, 0, 0, 0, false]], botDeathAges: [BOT_FALL_SECONDS], botDeathZones: ['head'] }, 1);
  near(weightsOf(bot()).death_chest_a[1], rigDuration(bot(), 'death_chest_a'));
  draw({ ...base, bots: [[0, 0, 0, 0, 0, 0, false]], botDeathAges: [0.6], botDeathZones: ['head'] }, 1);
  near(weightsOf(bot()).death_chest_a[1], 0.6);
  // And without any death age at all a defeated bot is long dead.
  draw({ ...base, bots: [[0, 0, 0, 0, 0, 0, false]] }, 2);
  near(weightsOf(bot()).death_chest_b[1], rigDuration(bot(), 'death_chest_b'));
});

test('the runner dies with the same clips (zone, stance, bullet) and is no longer tipped over', () => {
  const { runner, draw } = createCs2View();
  const dead = (elapsed, extra = {}) => draw({ ...base, y: 0.5, health: 0, deathAge: elapsed, deathZone: 'leg', deathCrouched: false, deathYaw: undefined, ...extra }, 3);
  dead(0.4);
  const used = weightsOf(runner());
  assert.ok(used.death_rknee_a, JSON.stringify(used));
  near(used.death_rknee_a[1], 0.4);
  assert.equal(runner().rotation.z, 0);
  near(runner().position.y, 0.5 + deathLift('death_rknee_a', 0.4), 1e-9);
  dead(2, { deathZone: 'head', deathCrouched: true, deathYaw: 0.1 });
  assert.ok(weightsOf(runner()).death_gut_a, 'shot from behind falls forward');
  draw({ ...base, anim: fakeAnim() }, 4);
  assert.deepEqual(Object.keys(weightsOf(runner())), ['idle']);
  assert.equal(runner().position.y, 0);
});

test('the legacy rig (no CS2 clips) keeps the old behaviour: three clips, death stretched over the fall, no lift', () => {
  const native = new THREE.Group();
  const head = new THREE.Bone();
  head.name = 'Head';
  native.add(head);
  const clip = (name, heights, duration = 2) => new THREE.AnimationClip(name, duration, [new THREE.NumberKeyframeTrack('Head.position[y]', [0, duration], heights)]);
  const asset = { scene: native, skinned: true, animations: { idle: clip('idle', [1.6, 1.6]), run: clip('run', [1.5, 1.7]), death: clip('death', [1.6, 0.15]) } };
  const world = new THREE.Scene();
  const view = createView(world, { solids: [] }, { localPlayers: new Map([['Wushu', asset]]) });
  view.draw(renderer, { ...base, bots: [[2, 1, -4, 0.5, 0, 0, true]], botDeathAges: [0.6], botDeathZones: ['body'] }, 'pov', 3);
  const bot = world.children.find(child => child.visible && child.userData.vest);
  const local = bot.userData.localActor;
  assert.equal(local.cs2, null);
  assert.ok(local.actions.run, 'the run action exists for the legacy path');
  near(local.actions.death.time, 0.5 * 2, 1e-9); // age / BOT_FALL_SECONDS of the clip: stretched
  assert.equal(bot.position.y, 1);
  assert.equal(bot.rotation.y, 0.5);
  // A rig with the CS2 clips but no death clips is also treated as a legacy rig.
  const partial = cs2Rig('partial', { only: name => !name.startsWith('death') });
  const secondWorld = new THREE.Scene();
  const second = createView(secondWorld, { solids: [], teamModels: new Map([['t', partial], ['ct', partial]]) });
  second.draw(renderer, { ...base, bots: [[2, 1, -4, 0.5, 0, 100, true]] }, 'pov', 1);
  assert.equal(secondWorld.children.find(child => child.visible && child.userData.vest).userData.localActor.cs2, null);
  second.dispose();
  view.dispose();
});

test('the mixer weights of every action always sum to 1: no construction-time weight is left on the legacy idle / run actions', () => {
  const { runner, bot, draw } = createCs2View();
  const row = [3, 0, -4, 0.5, 0, 100, false];
  const dead = [3, 0, -4, 0.5, 0, 0, false];
  const states = [
    { ...base },
    { ...base, anim: fakeAnim({ fwd: RUN, phase: 1.3 }) },
    { ...base, anim: fakeAnim({ air: true, jumped: true, airTime: 0.1, fwd: RUN, height: 0.3 }) },
    { ...base, anim: fakeAnim({ ladder: true, ladderPhase: 2.2, ladderAngle: 20 }) },
    { ...base, bots: [row], botAnim: [fakeAnim({ left: RUN })] },
    { ...base, bots: [dead], botDeathAges: [1.2], botDeathElapsed: [9], botDeathZones: ['leg'], botDeathCrouched: [true] },
    { ...base, health: 0, deathAge: 3, deathZone: 'head' },
  ];
  states.forEach((state, i) => {
    draw(state, i + 1);
    for (const actor of [runner(), bot()]) {
      if (!actor.visible) continue;
      near(total(weightsOf(actor)), 1, 1e-6);
    }
  });
});

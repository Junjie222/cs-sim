import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { keyBits } from '../src/clip-hud.mjs';
import { createPlayer, stepPlayer, TICK_RATE } from '../src/movement.mjs';
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs';
import { gaitClipTime, U } from '../src/anim-gait.mjs';
import { BOT_FALL_SECONDS } from '../src/match.mjs';
import { REST_SECONDS } from '../src/ragdoll.mjs';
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

// Corpse ragdolls need the skeleton: these tests use the fixture rig with the real bones (cs2Rig({ skeleton: true })).
const deadPose = (elapsed, extra = {}, row = [3, 1, -4, 0.5, 0, 0, false]) => ({ ...base, bots: [row], botDeathAges: [Math.min(elapsed, BOT_FALL_SECONDS)], botDeathElapsed: [elapsed],
  botDeathZones: ['head'], botDeathCrouched: [false], ...extra });
const boneDump = actor => JSON.stringify(['pelvis', 'spine_2', 'head_0', 'arm_lower_L', 'leg_lower_R', 'ankle_L'].map(name => {
  const bone = actor.getObjectByName(name);
  return [...bone.position.toArray(), ...bone.quaternion.toArray()].map(v => Math.round(v * 1e6) / 1e6);
}));
const worldPelvis = actor => actor.getObjectByName('pelvis').getWorldPosition(new THREE.Vector3());
/** Two bone dumps agree to `epsilon` (the fixture's rest quaternions are rounded to 4 decimals, the ragdoll normalises them). */
const sameDump = (a, b, epsilon = 2e-4) => JSON.parse(a).flat().every((v, i) => Math.abs(v - JSON.parse(b).flat()[i]) <= epsilon);

test('bot deaths are ragdolls: a pure function of the time since the kill, starting in the living pose and settling for good', () => {
  const { bot, draw } = createCs2View({ skeleton: true });
  const at = elapsed => { draw(deadPose(elapsed), 50 + elapsed); return boneDump(bot()); };
  draw({ ...base, bots: [[3, 1, -4, 0.5, 0, 100, false]], botAnim: [fakeAnim()] }, 49);
  const alive = boneDump(bot());
  const pelvisAlive = worldPelvis(bot());
  const start = at(0);
  assert.ok(sameDump(start, alive), 'the fall starts in the pose of the last living moment');
  const moving = at(0.3), later = at(1.0);
  assert.notEqual(moving, start);
  assert.notEqual(later, moving);
  // Scrubbing back gives the same pose as going there directly (sub-frame times included).
  at(2.0);
  assert.equal(at(0.3), moving);
  assert.equal(at(1.0), later);
  assert.equal(at(0.3001), at(0.3001));
  // The actor itself stays where it died (the ragdoll carries the pelvis), turned the way it was; it is not lifted or yawed any more.
  assert.deepEqual(bot().position.toArray(), [3, 1, -4]);
  near(bot().rotation.y, 0.5);
  assert.equal(bot().rotation.x, 0);
  // Settled: constant from REST_SECONDS on (this is what the practice range's hold time relies on) and the same for a take that opens on an old corpse.
  const settled = at(REST_SECONDS + 0.5);
  assert.equal(at(REST_SECONDS + 3), settled);
  assert.equal(at(40), settled);
  assert.notEqual(settled, moving);
  // The corpse ended up somewhere else than the standing pose (the fixture rig's pelvis is a stand-in, so only the distance is checked).
  const pelvis = worldPelvis(bot());
  assert.ok(pelvis.distanceTo(pelvisAlive) > 0.15, `${JSON.stringify(pelvis)} vs ${JSON.stringify(pelvisAlive)}`);
  // Alive again (respawn): the living pose is rewritten over the ragdoll bones, exactly the same as before the death.
  draw({ ...base, bots: [[3, 1, -4, 0.5, 0, 100, false]], botAnim: [fakeAnim()] }, 60);
  assert.equal(boneDump(bot()), alive, 'the living pose is rewritten exactly');
  assert.equal(bot().visible, true);
});

test('where and how a victim was hit shapes the fall: zone, stance, shot direction, speed', () => {
  const lines = (extra, elapsed = 0.4) => {
    const { bot, draw } = createCs2View({ skeleton: true });
    draw(deadPose(0, extra), 1);
    const start = worldPelvis(bot());
    draw(deadPose(elapsed, extra), 1);
    return { dump: boneDump(bot()), pelvis: worldPelvis(bot()), start, moved: worldPelvis(bot()).sub(start) };
  };
  const head = lines({}).dump, body = lines({ botDeathZones: ['body'] }).dump, leg = lines({ botDeathZones: ['leg'] }).dump;
  assert.equal(new Set([head, body, leg]).size, 3, 'each zone falls differently');
  // the bullet: a shot from +x pushes the body to +x, from -x to -x (relative to where it stood)
  const pushed = bullet => lines({ botDeathYaws: [bullet] }, 3.5).moved;
  const fromLeft = pushed(-Math.PI / 2), fromRight = pushed(Math.PI / 2); // yaw -pi/2 travels along +x
  assert.ok(fromLeft.x > 0.05 && fromRight.x < -0.05, `${fromLeft.x} ${fromRight.x}`);
  // a crouching victim starts lower than a standing one
  const crouchDeath = { fwd: 0, left: 0, speed: 0, walk: false, crouch: 1, phase: 0, air: false, jumped: false, airTime: 0, height: 0, landAge: 99, riding: false, yawRate: 0 };
  const standing = lines({ botDeathAnim: [fakeAnim()] }, 0).start, crouching = lines({ botDeathCrouched: [true], botDeathAnim: [crouchDeath] }, 0).start;
  assert.ok(standing.distanceTo(crouching) > 0.1, 'a crouching victim starts in the crouch pose');
  // a runner keeps his speed (the gait data of the last living tick is part of the death)
  const runner = lines({ botDeathAnim: [fakeAnim({ fwd: RUN, speed: RUN, phase: 1.2 })] }, 3.5).moved;
  assert.ok(runner.length() > 0.5, `a running victim keeps a moving fall (${runner.length()})`);
});

test('the live view remembers the pose of the last living tick of a bot and the fall starts from it', () => {
  const { bot, draw } = createCs2View({ skeleton: true });
  const row = [0, 0, 0, 0, 0, 100, false];
  draw({ ...base, bots: [row], botVelocities: [[0, -RUN]] }, 1);
  draw({ ...base, bots: [[0, 0, -0.05, 0, 0, 100, false]], botVelocities: [[0, -RUN]] }, 1.01);
  const alive = boneDump(bot());
  draw({ ...base, bots: [[0, 0, -0.05, 0, 0, 0, false]], botDeathAges: [0], botDeathElapsed: [0], botDeathZones: ['body'], botDeathCrouched: [false] }, 1.02);
  assert.ok(sameDump(boneDump(bot()), alive), 'no pop at the moment of the kill, in a running pose');
  assert.ok(bot().userData.localActor.ragdoll.key.includes('|'), 'the ragdoll is keyed by its inputs');
});

test('a seek to a take that starts dead never borrows a later running pose or another team rig', () => {
  const { bot, draw } = createCs2View({ skeleton: true });
  const initial = deadPose(0.2, { botDeathAnim: [null] });
  draw(initial);
  const original = boneDump(bot());
  const sim = bot().userData.localActor.ragdoll.sim;
  draw({ ...base, bots: [[3, 1, -4, 0.5, 0, 100, false]], botAnim: [fakeAnim({ fwd: RUN, speed: RUN, phase: 0.4 })] }, 10);
  draw(initial);
  assert.equal(boneDump(bot()), original);
  assert.equal(bot().userData.localActor.ragdoll.sim, sim);
  draw({ ...initial, team: 't' });
  assert.notEqual(bot().userData.localActor.ragdoll.sim, sim);
});

test('an off-camera bot retains live gait and reappears in the correct pose after a camera turn', () => {
  const { view, bot } = createCs2View({ skeleton: true });
  const webgl = { ...renderer, isWebGLRenderer: true };
  const pose = { ...base, bots: [[0, 0, 10, 0, 0, 100, false]], botVelocities: [[0, -RUN]] };
  view.draw(webgl, pose, 'pov', 1);
  view.draw(webgl, pose, 'pov', 1.05);
  assert.equal(bot().visible, false);
  assert.ok(bot().userData.lastAnim.speed > 5);
  view.draw(webgl, { ...pose, yaw: Math.PI }, 'pov', 1.1);
  assert.equal(bot().visible, true);
  assert.ok(weightsOf(bot()).run_n[0] > 0.98);
});

test('a fallen bot casts contacts on its supporting floor and keeps the same shadows after a seek', () => {
  const world = new THREE.Scene();
  const teamModels = new Map([['t', cs2Rig('t-rig', { skeleton: true })]]);
  const view = createView(world, { solids: [{ ...floor, y: 0.5 }], teamModels });
  const shadows = world.getObjectByName('ActorContactShadows');
  const at = elapsed => {
    view.draw(renderer, deadPose(elapsed), 'pov', elapsed);
    return Array.from(shadows.instanceMatrix.array.slice(0, 16 * shadows.count));
  };
  const settled = at(4);
  assert.ok(shadows.count >= 2);
  for (let i = 0; i < shadows.count; i++) near(settled[16 * i + 13], 1.012);
  assert.notDeepEqual(at(0.1), settled);
  assert.deepEqual(at(4), settled);
});

test('a settled corpse is not re-posed: the mixer and the bones are untouched while its inputs repeat', () => {
  const { bot, draw } = createCs2View({ skeleton: true });
  draw(deadPose(10), 1);
  const { mixer } = bot().userData.localActor;
  const settled = boneDump(bot());
  let updates = 0;
  const update = mixer.update.bind(mixer);
  mixer.update = delta => { updates += 1; return update(delta); };
  for (let i = 0; i < 5; i++) draw(deadPose(10 + i), 2 + i);
  assert.equal(updates, 0);
  assert.equal(boneDump(bot()), settled);
  draw(deadPose(0.5), 8);
  assert.notEqual(boneDump(bot()), settled);
  assert.equal(updates, 0, 'the fall does not run through the mixer (only the capture of the living pose does, once per death)');
});

test('old takes that only know the capped death age treat a saturated age as long settled', () => {
  const { bot, draw } = createCs2View({ skeleton: true });
  const pose = extra => ({ ...base, bots: [[0, 0, 0, 0, 0, 0, false]], botDeathZones: ['head'], ...extra });
  draw(pose({ botDeathAges: [BOT_FALL_SECONDS] }), 1);
  const settled = boneDump(bot());
  draw(deadPose(40, {}, [0, 0, 0, 0, 0, 0, false]), 2);
  assert.equal(boneDump(bot()), settled, 'a saturated age is a corpse that has long come to rest');
  draw(pose({ botDeathAges: [0.6] }), 3);
  assert.notEqual(boneDump(bot()), settled);
  // And without any death age at all a defeated bot is long dead.
  draw({ ...base, bots: [[0, 0, 0, 0, 0, 0, false]] }, 4);
  assert.equal(boneDump(bot()), boneDump(bot()));
});

test('the runner dies as a ragdoll too (zone, stance, bullet) and is no longer tipped over', () => {
  const { runner, draw } = createCs2View({ skeleton: true });
  const dead = (elapsed, extra = {}) => draw({ ...base, y: 0.5, health: 0, deathAge: elapsed, deathZone: 'leg', deathCrouched: false, deathYaw: undefined, ...extra }, 3);
  dead(0.4);
  const leg = boneDump(runner());
  assert.equal(runner().rotation.z, 0);
  assert.equal(runner().position.y, 0.5, 'the corpse is not lifted');
  dead(0.4, { deathZone: 'head' });
  assert.notEqual(boneDump(runner()), leg);
  dead(2, { deathZone: 'head', deathCrouched: true, deathYaw: 0.1 });
  assert.notEqual(boneDump(runner()), leg);
  draw({ ...base, anim: fakeAnim() }, 4);
  assert.deepEqual(Object.keys(weightsOf(runner())), ['idle']);
  assert.equal(runner().position.y, 0);
});

test('a runner falling from a ladder keeps the body facing and airborne momentum survives a seek', () => {
  const { runner, draw } = createCs2View({ skeleton: true });
  const ladder = fakeAnim({ ladder: true, ladderAngle: 45, ladderPhase: 0.15, ladderBack: false });
  draw({ ...base, anim: ladder }, 1);
  const yaw = runner().rotation.y;
  near(yaw, -Math.PI / 4);
  draw({ ...base, health: 0, deathAge: 0, deathAnim: ladder }, 1.1);
  near(runner().rotation.y, yaw);
  const airborne = vy => {
    draw({ ...base, health: 0, deathAge: 0.06, deathAnim: fakeAnim({ air: true, jumped: true, airTime: 0.2, height: 1, vy }) }, 2);
    return worldPelvis(runner()).y;
  };
  assert.ok(airborne(3) > airborne(-3) + 0.05);
  draw({ ...base, health: 0, deathAge: 0.12, deathAnim: ladder }, 1.22);
  near(runner().rotation.y, yaw);
});

test('a rig without the full skeleton cannot ragdoll: it keeps its pose and tips over like a box actor', () => {
  const { bot, draw } = createCs2View();
  draw(deadPose(2), 2);
  assert.equal(bot().userData.localActor.ragdoll, undefined);
  near(bot().rotation.x, Math.PI / 2, 1e-9);
  near(bot().position.y, 1 + 0.19, 1e-9);
  assert.equal(bot().rotation.y, 0.5);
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

test('third-person CS2 actors aim with the view pitch: the spine bends, the gun stays in the right hand, and frames never stack', () => {
  const { bot, draw } = createCs2View({ skeleton: true, weapon: true });
  const row = pitch => ({ ...base, bots: [[3, 0, -4, 0.5, pitch, 100, false]] });
  const sample = () => {
    const actor = bot();
    actor.updateMatrixWorld(true);
    const hand = actor.getObjectByName('hand_R').matrixWorld;
    const socket = actor.getObjectByName('ThirdPersonWeaponSocket').matrixWorld;
    const grip = hand.clone().invert().multiply(socket).elements;
    const headUp = actor.getObjectByName('head_0').getWorldPosition(new THREE.Vector3());
    const chest = actor.getObjectByName('spine_3').getWorldPosition(new THREE.Vector3());
    return { grip, lean: headUp.sub(chest).normalize() };
  };
  draw(row(0), 1);
  const level = sample();
  draw(row(0.6), 1);
  const up = sample();
  draw(row(0.6), 1);
  const again = sample();
  draw(row(-0.6), 1);
  const down = sample();
  up.grip.forEach((v, i) => near(v, level.grip[i], 1e-4));
  down.grip.forEach((v, i) => near(v, level.grip[i], 1e-4));
  again.grip.forEach((v, i) => near(v, up.grip[i], 1e-9));
  near(again.lean.x, up.lean.x, 1e-9);
  // Yaw 0.5 faces (-sin 0.5, 0, -cos 0.5): aiming up tips the head back against it, aiming down tips it forward.
  const forward = new THREE.Vector3(-Math.sin(0.5), 0, -Math.cos(0.5));
  assert.ok(up.lean.dot(forward) < level.lean.dot(forward) - 0.1, `up ${up.lean.dot(forward)} level ${level.lean.dot(forward)}`);
  assert.ok(down.lean.dot(forward) > level.lean.dot(forward) + 0.1, `down ${down.lean.dot(forward)}`);
  draw(row(0), 1);
  sample().grip.forEach((v, i) => near(v, level.grip[i], 1e-4));
  near(sample().lean.x, level.lean.x, 1e-6);
});

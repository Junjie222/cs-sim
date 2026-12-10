import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createCs2Rig, detectCs2Clips, planDeath, poseCs2Alive, poseCs2Dead, syntheticAnim } from '../src/actor-anim.mjs';
import { airBlend, CROUCH_U, gaitClipTime, landingScrub, U } from '../src/anim-gait.mjs';
import { DEATH_CLIPS, deathLift } from '../src/death-clips.mjs';
import { cs2Rig, total } from './cs2-fixture.mjs';

const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`);
const RUN = 225 * U, WALK = 136 * U, CROUCH = 96 * U;

function setup(options) {
  const source = cs2Rig('rig', options);
  const model = source.scene.clone();
  const mixer = new THREE.AnimationMixer(model);
  const updates = { count: 0 };
  const update = mixer.update.bind(mixer);
  mixer.update = delta => { updates.count += 1; return update(delta); };
  const flags = detectCs2Clips(source.animations);
  const rig = createCs2Rig(mixer, source.animations, flags);
  const pelvis = model.getObjectByName('pelvis');
  // Every action of the mixer, not just the rig's own entries: a stray construction-time weight must show up here.
  const weights = () => Object.fromEntries(mixer._actions.filter(action => action.getEffectiveWeight() > 1e-6)
    .map(action => [action.getClip().name, [action.getEffectiveWeight(), action.time]]));
  return { rig, mixer, pelvis, weights, updates, flags, animations: source.animations };
}
const anim = (over = {}) => ({
  fwd: 0, left: 0, speed: 0, walk: false, crouch: 0, phase: 0, air: false, jumped: false, airTime: 0, height: 0, landAge: 99,
  riding: false, ladder: false, ladderPhase: 0, ladderAngle: 0, ladderBack: false, ...over,
});

test('rigs are detected by clip name: full CS2 set, partial sets and the legacy three clips', () => {
  const full = setup();
  assert.deepEqual(full.flags, { locomotion: true, air: true, ladder: true, death: true });
  const noLadders = setup({ only: name => !name.startsWith('ladder_') });
  assert.deepEqual(noLadders.flags, { locomotion: true, air: true, ladder: false, death: true });
  assert.equal(detectCs2Clips(cs2Rig('legacy', { only: name => ['idle', 'run', 'crouch', 'death', 'deathHead'].includes(name) }).animations), null);
  assert.equal(detectCs2Clips(undefined), null);
  assert.equal(detectCs2Clips({}), null);
});

test('ground weights follow the velocity direction: forward -> run_n, strafe left -> run_w, back -> run_s, right -> run_e', () => {
  const { rig, weights } = setup();
  const cases = [[RUN, 0, 'run_n'], [0, RUN, 'run_w'], [-RUN, 0, 'run_s'], [0, -RUN, 'run_e'],
    [RUN * Math.SQRT1_2, RUN * Math.SQRT1_2, 'run_nw'], [RUN * Math.SQRT1_2, -RUN * Math.SQRT1_2, 'run_ne'],
    [-RUN * Math.SQRT1_2, RUN * Math.SQRT1_2, 'run_sw'], [-RUN * Math.SQRT1_2, -RUN * Math.SQRT1_2, 'run_se']];
  for (const [fwd, left, clip] of cases) {
    poseCs2Alive(rig, anim({ fwd, left, phase: 3.2 }));
    const used = weights();
    assert.deepEqual(Object.keys(used), [clip], clip);
    near(used[clip][0], 1);
    near(used[clip][1], gaitClipTime('run', clip.slice(4), 3.2) * rig.duration(clip));
  }
});

test('weights always sum to 1: idle, walk <-> run, shift-walk, crouch and idle-crouch', () => {
  const { rig, weights } = setup();
  const sample = [anim(), anim({ fwd: WALK }), anim({ fwd: (WALK + RUN) / 2, left: 1 }), anim({ fwd: RUN * 1.4 }), anim({ fwd: RUN, walk: true }),
    anim({ crouch: 1 }), anim({ crouch: 0.4, fwd: 2 }), anim({ crouch: 1, fwd: CROUCH * 0.5, left: -CROUCH * 0.3 })];
  for (const a of sample) {
    poseCs2Alive(rig, a);
    near(total(weights()), 1);
  }
  poseCs2Alive(rig, anim());
  assert.deepEqual(Object.keys(weights()), ['idle']);
  poseCs2Alive(rig, anim({ fwd: RUN, walk: true }));
  assert.deepEqual(Object.keys(weights()), ['walk_n'], 'shift-walk caps at the walk ring');
  poseCs2Alive(rig, anim({ fwd: CROUCH, crouch: 1 }));
  assert.deepEqual(Object.keys(weights()), ['crouch_n']);
  poseCs2Alive(rig, anim({ crouch: 1 }));
  assert.deepEqual(Object.keys(weights()), ['crouch']);
  poseCs2Alive(rig, anim({ fwd: RUN * 0.4 }));
  const half = weights();
  assert.deepEqual(Object.keys(half).sort(), ['idle', 'walk_n']);
  // The stale clips from the previous pose are zeroed, not left running.
  poseCs2Alive(rig, anim());
  assert.deepEqual(Object.keys(weights()), ['idle']);
});

test('jump and walk-off: a jump plays jump_*, a ledge walk-off ramps the in-air pose in over a second', () => {
  const { rig, weights } = setup();
  const jump = anim({ fwd: RUN, air: true, jumped: true, airTime: 0.1, height: 0.2 });
  poseCs2Alive(rig, jump);
  let used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['jump_n', 'run_n']);
  near(used.jump_n[0], 0.5);
  near(used.jump_n[1], 0.1);
  near(total(used), 1);
  poseCs2Alive(rig, { ...jump, airTime: 0.25 });
  used = weights();
  near(used.jump_n[0], 1);
  assert.equal(used.run_n, undefined);
  // The same moment of a walk-off (not a jump): mostly ground legs, a little reaching pose.
  poseCs2Alive(rig, { ...jump, jumped: false, airTime: 0.1, height: 0.05 });
  used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['inair_n', 'run_n']);
  near(used.run_n[0], 0.9);
  near(used.inair_n[0], 0.1);
  near(used.inair_n[1], landingScrub(0.05) * rig.duration('inair_n'));
  poseCs2Alive(rig, { ...jump, jumped: false, airTime: 1.2, height: 0.05 });
  assert.deepEqual(Object.keys(weights()), ['inair_n']);
});

test('in the air after the jump clip: the height scrub of inair_*, the slow clip high up, the 5-way direction blend', () => {
  const { rig, weights } = setup();
  const high = anim({ fwd: RUN, air: true, jumped: true, airTime: 0.6, height: 1.3 });
  poseCs2Alive(rig, high);
  let used = weights();
  assert.deepEqual(Object.keys(used), ['inair_n_slow']);
  near(used.inair_n_slow[1], (0.6 - rig.duration('jump_stand')) * 0.5);
  // Below 16 u (0.41 m) it is the pure scrub, in between both.
  poseCs2Alive(rig, { ...high, height: 0.3 });
  used = weights();
  assert.deepEqual(Object.keys(used), ['inair_n']);
  near(used.inair_n[1], landingScrub(0.3) * rig.duration('inair_n'));
  poseCs2Alive(rig, { ...high, height: 0.7 });
  used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['inair_n', 'inair_n_slow']);
  near(total(used), 1);
  // Sideways flight blends the stand pose with the strafe clip (diamond grid).
  poseCs2Alive(rig, { ...high, fwd: 0, left: RUN * 0.5, height: 0.3 });
  used = weights();
  const grid = airBlend(0, RUN * 0.5);
  near(used.inair_w[0], grid.w);
  near(used.inair_stand[0], grid.stand);
  // Back flight uses the s clip, right flight the e clip.
  poseCs2Alive(rig, { ...high, fwd: -RUN, height: 0.3 });
  assert.deepEqual(Object.keys(weights()), ['inair_s']);
  poseCs2Alive(rig, { ...high, fwd: 0, left: -RUN, height: 0.3 });
  assert.deepEqual(Object.keys(weights()), ['inair_e']);
});

test('crouch jumps use the crouch grid at 96 u/s and the crouch height curve; the stand and crouch poses mix by stance', () => {
  const { rig, weights } = setup();
  const base = anim({ fwd: CROUCH, crouch: 1, air: true, jumped: true, airTime: 0.3, height: 0.3 });
  poseCs2Alive(rig, base);
  assert.deepEqual(Object.keys(weights()), ['jump_crouch_n']);
  poseCs2Alive(rig, { ...base, airTime: 0.8 });
  const used = weights();
  assert.deepEqual(Object.keys(used), ['inair_crouch_n']);
  near(used.inair_crouch_n[1], landingScrub(0.3, 1) * rig.duration('inair_crouch_n'));
  poseCs2Alive(rig, { ...base, airTime: 0.8, crouch: 0.5, fwd: CROUCH });
  const mixed = weights();
  assert.deepEqual(Object.keys(mixed).sort(), ['inair_crouch_n', 'inair_n', 'inair_stand']);
  near(total(mixed), 1);
  near(mixed.inair_crouch_n[0], 0.5);
  void CROUCH_U;
});

test('surf and ramp riding keep the legs-down pose: inair_* at its last frame, no jump clip, no slow clip', () => {
  const { rig, weights } = setup();
  poseCs2Alive(rig, anim({ fwd: RUN, air: true, jumped: true, airTime: 3, height: 4, riding: true }));
  const used = weights();
  assert.deepEqual(Object.keys(used), ['inair_n']);
  near(used.inair_n[1], rig.duration('inair_n'));
  // Right after a jump that turns into a surf, the ground legs do not come back for a second.
  poseCs2Alive(rig, anim({ fwd: RUN, air: true, jumped: false, airTime: 0.05, height: 0, riding: true }));
  assert.deepEqual(Object.keys(weights()), ['inair_n']);
});

test('touchdown fades the air pose out over about a tenth of a second, then it is the ground pose', () => {
  const { rig, weights } = setup();
  const landed = anim({ fwd: RUN, jumped: true, landAge: 0.03 });
  poseCs2Alive(rig, landed);
  let used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['inair_n', 'run_n']);
  assert.ok(used.inair_n[0] > 0.7);
  near(used.inair_n[1], rig.duration('inair_n'));
  poseCs2Alive(rig, { ...landed, landAge: 0.2 });
  assert.deepEqual(Object.keys(weights()), ['run_n']);
  poseCs2Alive(rig, { ...landed, landAge: 0 });
  assert.deepEqual(Object.keys(weights()), ['inair_n']);
});

test('rigs without the air clips stay on the ground pose', () => {
  const { rig, weights, flags } = setup({ only: name => !name.startsWith('jump') && !name.startsWith('inair') });
  assert.equal(flags.air, false);
  poseCs2Alive(rig, anim({ fwd: RUN, air: true, jumped: true, airTime: 0.1, height: 1 }));
  assert.deepEqual(Object.keys(weights()), ['run_n']);
});

test('ladders blend the facing / back clips from the view yaw relative to the ladder and scrub them by climb phase', () => {
  const { rig, weights } = setup();
  const climb = anim({ ladder: true, ladderPhase: 2.25 });
  poseCs2Alive(rig, climb);
  let used = weights();
  assert.deepEqual(Object.keys(used), ['ladder_facing_fast']);
  near(used.ladder_facing_fast[1], 0.25 * 1.6, 1e-3);
  near(rig.bodyYaw, 0);
  poseCs2Alive(rig, { ...climb, ladderPhase: -0.75 });
  near(weights().ladder_facing_fast[1], 0.25 * 1.6, 1e-3); // negative phase (climbing down) wraps
  poseCs2Alive(rig, { ...climb, ladderAngle: 45 });
  assert.deepEqual(Object.keys(weights()), ['ladder_facing_fast_45']);
  poseCs2Alive(rig, { ...climb, ladderAngle: -67.5 });
  used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['ladder_facing_fast_neg45', 'ladder_facing_fast_neg90']);
  near(used.ladder_facing_fast_neg45[0], 0.5);
  poseCs2Alive(rig, { ...climb, crouch: 1 });
  assert.deepEqual(Object.keys(weights()), ['ladder_facing_crouch']);
  poseCs2Alive(rig, { ...climb, crouch: 0.25 });
  near(total(weights()), 1);
  // The body is aligned with the ladder: the view yaw minus the angle is the ladder direction.
  poseCs2Alive(rig, { ...climb, ladderAngle: 90 });
  near(rig.bodyYaw, -Math.PI / 2);
  // Facing away: the back clips, with the suffix sign flip (turned 45 degrees right of straight-away needs the 45 suffix).
  poseCs2Alive(rig, { ...climb, ladderAngle: 135, ladderBack: true });
  assert.deepEqual(Object.keys(weights()), ['ladder_back_fast_45']);
  near(rig.bodyYaw, -135 * Math.PI / 180 + Math.PI);
  poseCs2Alive(rig, { ...climb, ladderAngle: -135, ladderBack: true });
  assert.deepEqual(Object.keys(weights()), ['ladder_back_fast_neg45']);
  poseCs2Alive(rig, { ...climb, ladderAngle: 180, ladderBack: true, crouch: 1 });
  assert.deepEqual(Object.keys(weights()), ['ladder_back_crouch']);
  // Leaving the ladder resets the body yaw.
  poseCs2Alive(rig, anim());
  assert.equal(rig.bodyYaw, 0);
});

test('poses are pure: A, B, A gives the identical pelvis and weights, whatever happened in between', () => {
  const { rig, pelvis, weights } = setup();
  const a = anim({ fwd: RUN * 0.7, left: RUN * 0.3, phase: 5.31, crouch: 0.3 });
  const b = anim({ air: true, jumped: true, airTime: 0.2, fwd: RUN, height: 0.4 });
  const c = anim({ ladder: true, ladderPhase: 3.3, ladderAngle: 30 });
  const snapshot = () => JSON.stringify([pelvis.position.toArray(), weights()]);
  poseCs2Alive(rig, a);
  const first = snapshot();
  for (const other of [b, c, anim()]) poseCs2Alive(rig, other);
  poseCs2Alive(rig, a);
  assert.equal(snapshot(), first);
  // Death and back to alive.
  const plan = planDeath(rig, { elapsed: 0.8, zone: 'leg', crouched: false, index: 0, yaw: 0, bulletYaw: NaN });
  poseCs2Dead(rig, plan);
  poseCs2Alive(rig, a);
  assert.equal(snapshot(), first);
  // The pelvis shows the blended clip time (fixture: y = clip time), so a wrong time would change it.
  assert.ok(pelvis.position.y > 0);
});

test('teammate / old callers get a forward-moving synthetic gait from the speed alone', () => {
  const out = syntheticAnim({}, RUN, 0, 2);
  assert.equal(out.fwd, RUN);
  assert.equal(out.left, 0);
  assert.ok(out.phase > 0);
  assert.equal(syntheticAnim({}, 0, 0, 5).phase, 0);
  assert.equal(syntheticAnim({}, -3, 7, 1).crouch, 1);
  const { rig, weights } = setup();
  poseCs2Alive(rig, out);
  assert.deepEqual(Object.keys(weights()), ['run_n']);
});

test('a death plan picks the clip, plays it in real time, ramps in from the alive pose and turns the corpse', () => {
  const { rig } = setup();
  const base = { elapsed: 0.3, zone: 'head', crouched: false, index: 0, yaw: 0, bulletYaw: Math.PI };
  let plan = planDeath(rig, base, {});
  assert.equal(plan.clip, 'death_chest_a');
  near(plan.time, 0.3);
  near(plan.blend, 1);
  near(plan.yaw, 0);
  near(plan.lift, deathLift('death_chest_a', 0.3));
  // Real time, not stretched to the 1.2 s fall: at 1.2 s a 2.5 s clip is at 1.2 s.
  near(planDeath(rig, { ...base, elapsed: 1.2 }, {}).time, 1.2);
  // Held on its last pose, with the last lift.
  plan = planDeath(rig, { ...base, elapsed: 40 }, {});
  near(plan.time, 2.5, 1e-3);
  near(plan.lift, DEATH_CLIPS.death_chest_a.lift.at(-1));
  // The ramp from the alive pose is 0.08 s standing, 0.12 s crouching.
  near(planDeath(rig, { ...base, elapsed: 0.04 }, {}).blend, 0.5);
  near(planDeath(rig, { ...base, elapsed: 0.06, crouched: true }, {}).blend, 0.5);
  assert.equal(planDeath(rig, { ...base, elapsed: 0 }, {}).blend, 0);
  // Zone / parity / behind choices and the turn towards the bullet over 0.15 s.
  assert.equal(planDeath(rig, { ...base, zone: 'body', index: 1 }, {}).clip, 'death_gut_a');
  assert.equal(planDeath(rig, { ...base, zone: 'leg', index: 3 }, {}).clip, 'death_rknee_b');
  assert.equal(planDeath(rig, { ...base, zone: 'leg', index: 3, bulletYaw: 0.3 }, {}).clip, 'death_gut_a');
  const side = { ...base, bulletYaw: -Math.PI / 2 - 0.3 }; // from the victim's right side, slightly from the front
  const turned = Math.PI / 2 - 0.3;
  near(planDeath(rig, { ...side, elapsed: 0.075 }, {}).yaw, turned / 2);
  near(planDeath(rig, { ...side, elapsed: 0.15 }, {}).yaw, turned);
  near(planDeath(rig, { ...side, elapsed: 9 }, {}).yaw, turned);
  assert.equal(planDeath(rig, { ...base, bulletYaw: NaN, yaw: 1.1, elapsed: 5 }, {}).yaw, 1.1);
});

test('dead poses blend from the idle (or crouch) pose, hold their last frame and skip the mixer once settled', () => {
  const { rig, weights, updates, mixer } = setup();
  const death = { elapsed: 0.04, zone: 'body', crouched: false, index: 0, yaw: 0, bulletYaw: NaN };
  assert.equal(poseCs2Dead(rig, planDeath(rig, death, {})), true);
  let used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['death_chest_b', 'idle']);
  near(used.idle[0], 0.5);
  poseCs2Dead(rig, planDeath(rig, { ...death, crouched: true, elapsed: 0.06 }, {}));
  used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['crouch', 'death_chest_b']);
  near(used.crouch[0], 0.5);
  // Mid clip the pose follows the real time.
  poseCs2Dead(rig, planDeath(rig, { ...death, elapsed: 1 }, {}));
  assert.deepEqual(Object.keys(weights()), ['death_chest_b']);
  near(weights().death_chest_b[1], 1);
  // After the clip: held on its last frame, and an identical repeat does not touch the mixer.
  poseCs2Dead(rig, planDeath(rig, { ...death, elapsed: 3 }, {}));
  near(weights().death_chest_b[1], rig.duration('death_chest_b'));
  const calls = updates.count;
  assert.equal(poseCs2Dead(rig, planDeath(rig, { ...death, elapsed: 3.5 }, {})), false);
  assert.equal(poseCs2Dead(rig, planDeath(rig, { ...death, elapsed: 99 }, {})), false);
  assert.equal(updates.count, calls);
  // A living pose in between invalidates the settled key.
  poseCs2Alive(rig, anim());
  assert.equal(poseCs2Dead(rig, planDeath(rig, { ...death, elapsed: 99 }, {})), true);
  assert.ok(mixer);
});

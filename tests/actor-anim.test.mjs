import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createCs2Rig, detectCs2Clips, poseCs2Alive, syntheticAnim } from '../src/actor-anim.mjs';
import { airBlend, CROUCH_U, gaitClipTime, landingScrub, U } from '../src/anim-gait.mjs';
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
  poseCs2Alive(rig, { ...climb, ladderPhase: -0.75 });
  near(weights().ladder_facing_fast[1], 0.25 * 1.6, 1e-3); // negative phase (climbing down) wraps
  poseCs2Alive(rig, { ...climb, ladderAngle: 45 });
  assert.deepEqual(Object.keys(weights()), ['ladder_facing_fast_neg45']);
  poseCs2Alive(rig, { ...climb, ladderAngle: -67.5 });
  used = weights();
  assert.deepEqual(Object.keys(used).sort(), ['ladder_facing_fast_45', 'ladder_facing_fast_90']);
  near(used.ladder_facing_fast_45[0], 0.5);
  poseCs2Alive(rig, { ...climb, crouch: 1 });
  assert.deepEqual(Object.keys(weights()), ['ladder_facing_crouch']);
  poseCs2Alive(rig, { ...climb, crouch: 0.25 });
  near(total(weights()), 1);
  // Facing away: the back clips, whose suffixes run the other way.
  poseCs2Alive(rig, { ...climb, ladderAngle: 135, ladderBack: true });
  assert.deepEqual(Object.keys(weights()), ['ladder_back_fast_neg45']);
  poseCs2Alive(rig, { ...climb, ladderAngle: -135, ladderBack: true });
  assert.deepEqual(Object.keys(weights()), ['ladder_back_fast_45']);
  poseCs2Alive(rig, { ...climb, ladderAngle: 180, ladderBack: true, crouch: 1 });
  assert.deepEqual(Object.keys(weights()), ['ladder_back_crouch']);
  // Turning round on the ladder blends the two sides.
  poseCs2Alive(rig, { ...climb, ladderAngle: 180, ladderBack: true, ladderTurn: 0.25 });
  used = weights();
  near(used.ladder_back_fast[0], 0.25);
  near(total(used), 1);
});

test('a ladder fades over the pose from before the grab, and hands over to the air pose on release', () => {
  const { rig, weights } = setup();
  const under = anim({ air: true, jumped: true, airTime: 0.5, height: 2 });
  poseCs2Alive(rig, under);
  const air = weights();
  poseCs2Alive(rig, anim({ ladder: true, ladderWeight: 0.25, ladderUnder: under }));
  let used = weights();
  near(used.ladder_facing_fast[0], 0.25);
  for (const [name, [weight, time]] of Object.entries(air)) { near(used[name][0], weight * 0.75); near(used[name][1], time); }
  poseCs2Alive(rig, anim({ air: true, airTime: 0, height: 2, ladderExit: true, ladderWeight: 0.9 }));
  used = weights();
  near(used.ladder_facing_fast[0], 0.9);
  assert.ok(!Object.keys(used).some(name => /^(idle|run|walk)/.test(name)), 'no ground pose in mid-air: ' + JSON.stringify(used));
  near(total(used), 1);
});

test('the outgoing side of a fast turn on a ladder never swaps left for right', () => {
  const { rig, weights } = setup();
  const turning = { ladder: true, ladderBack: true, ladderTurn: 0.25, ladderSide: 1 };
  for (const angle of [140, 179, -179, -160]) {
    poseCs2Alive(rig, anim({ ...turning, ladderAngle: angle }));
    near(weights().ladder_facing_fast_neg135[0], 0.75);
  }
  poseCs2Alive(rig, anim({ ...turning, ladderBack: false, ladderTurn: 0.75, ladderAngle: -10 }));
  assert.ok(weights().ladder_back_fast_neg135[0] > 0.74, JSON.stringify(weights()));
});

test('after an early release the held pose, the ladder and the air pose share the body', () => {
  const { rig, weights } = setup();
  const under = anim({ fwd: RUN });
  poseCs2Alive(rig, under);
  const run = weights().run_n[0];
  poseCs2Alive(rig, anim({ air: true, height: 2, ladderExit: true, ladderWeight: 0.2, ladderHeld: 0.7, ladderUnder: under }));
  const used = weights();
  near(used.run_n[0], run * 0.7);
  near(used.ladder_facing_fast[0], 0.2);
  near(total(used), 1);
});

test('a weapon hold is added on top of the stance pose with its whole weight, and leaves with the weapon', () => {
  const { rig, pelvis, animations } = setup();
  const lift = (name, z) => { animations[name] = new THREE.AnimationClip(name, 1 / 30, [new THREE.NumberKeyframeTrack('pelvis.position[x]', [0, 1 / 30], [z, z])]); };
  lift('hold_m9', 100);
  lift('hold_crouch_m9', 200);
  const pose = anim({ fwd: RUN, phase: 1.1, crouch: 0.25 });
  poseCs2Alive(rig, pose);
  const plain = pelvis.position.x;
  rig.hold = { stand: 'hold_m9', crouch: 'hold_crouch_m9' };
  poseCs2Alive(rig, pose);
  near(pelvis.position.x - plain, 125, 1e-3);
  poseCs2Alive(rig, pose);
  near(pelvis.position.x - plain, 125, 1e-3); // never stacks
  rig.hold = null;
  poseCs2Alive(rig, pose);
  near(pelvis.position.x, plain, 1e-3);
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

test('a repeated pose costs no mixer updates until the weights, clip time or bones change', () => {
  const { rig, updates } = setup();
  const gait = anim({ fwd: RUN, phase: 0.2 });
  for (let i = 0; i < 10; i++) poseCs2Alive(rig, gait);
  assert.equal(updates.count, 1);
  poseCs2Alive(rig, { ...gait, phase: 0.6 });
  poseCs2Alive(rig, { ...gait, phase: 0.6, crouch: 0.5 });
  rig.invalidate();
  poseCs2Alive(rig, { ...gait, phase: 0.6, crouch: 0.5 });
  assert.equal(updates.count, 4);
});

test('after the bones were posed from outside the mixer, invalidate() makes the next pose rewrite every bone', () => {
  const { rig, pelvis } = setup();
  const walk = anim({ fwd: RUN, phase: 2.2 });
  const xy = () => [pelvis.position.x, pelvis.position.y]; // (the fixture clips key x and y of the pelvis)
  poseCs2Alive(rig, walk);
  const posed = xy();
  // the corpse ragdoll writes the bones directly
  pelvis.position.set(7, 7, 7);
  poseCs2Alive(rig, walk);
  assert.deepEqual(xy(), [7, 7], 'the mixer skips a blend that did not change (the reason for invalidate)');
  rig.invalidate();
  poseCs2Alive(rig, walk);
  assert.deepEqual(xy(), posed);
  // it is a one-shot: a following identical pose is skipped again
  pelvis.position.set(7, 7, 7);
  poseCs2Alive(rig, walk);
  assert.deepEqual(xy(), [7, 7]);
});

test('a knife stance poses the knife_ clips and falls back to the rifle clip a rig lacks', () => {
  const { rig, weights, animations } = setup();
  // The CS2 knife stance: knife_<clip> twins of the moves (this fixture carries no knife ladder clips).
  for (const name of Object.keys(animations)) {
    if (/^(idle|crouch|run_|walk_|crouch_|jump_|inair_)/.test(name)) {
      const clip = animations[name].clone();
      clip.name = `knife_${name}`;
      animations[clip.name] = clip;
    }
  }
  rig.stance = 'knife';
  poseCs2Alive(rig, anim({ fwd: RUN, phase: 1.1 }));
  assert.deepEqual(Object.keys(weights()), ['knife_run_n']);
  poseCs2Alive(rig, anim());
  assert.deepEqual(Object.keys(weights()), ['knife_idle']);
  poseCs2Alive(rig, anim({ air: true, jumped: true, airTime: 0.5, height: 2 }));
  assert.ok(Object.keys(weights()).every(name => name.startsWith('knife_')), JSON.stringify(weights()));
  poseCs2Alive(rig, anim({ ladder: true, ladderPhase: 0.3 }));
  assert.deepEqual(Object.keys(weights()), ['ladder_facing_fast'], 'no knife ladder clip: the rifle one');
  rig.stance = 'rifle';
  poseCs2Alive(rig, anim({ fwd: RUN, phase: 1.1 }));
  assert.deepEqual(Object.keys(weights()), ['run_n']);
});

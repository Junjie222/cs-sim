// THREE side of the corpse ragdoll (ragdoll.mjs): reads the alive pose of a skinned CS2 team rig, runs / looks up the
// pre-computed fall and writes the sampled bone orientations back. The result is a pure function of (death inputs,
// seconds since death): the simulation is cached per death and the pose at any time is an interpolation of stored steps.
import * as THREE from 'three';
import { ragdollTuningKey } from './ragdoll-tuning.mjs';
import { createRagdoll, RAGDOLL_BONES, RAGDOLL_PARENTS, ragdollSettled, REST_SECONDS, sampleRagdoll, STEP } from './ragdoll.mjs';

const CACHE_LIMIT = 48;
const caches = new WeakMap();
const noWorld = {};

const _q = new THREE.Quaternion();
const _p = new THREE.Quaternion();
const _root = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** The driven bones of a rig model (parents first), or null when it lacks any of them. */
export function findRagdollBones(model) {
  const bones = RAGDOLL_BONES.map(name => model.getObjectByName(name));
  return bones.every(Boolean) ? bones : null;
}

/** World pose of every driven bone: { bone: [x, y, z, qx, qy, qz, qw] }. The model's matrices must be current. */
export function captureRest(bones) {
  const rest = {};
  bones.forEach((bone, index) => {
    bone.getWorldPosition(_v);
    bone.getWorldQuaternion(_q);
    rest[RAGDOLL_BONES[index]] = [_v.x, _v.y, _v.z, _q.x, _q.y, _q.z, _q.w];
  });
  return rest;
}

const SKIN_SAMPLES = 6000;
const SOCKET_NAME = /^ThirdPerson.*Socket$/;
const _w = new THREE.Vector3();

/**
 * Points of the rig's skin in the current (alive) pose, with the driven bone each one belongs to: { points, owner }.
 * Weapons held in the hand sockets are left out; vertices of helper bones (twist, fingers, jiggle) follow the nearest driven ancestor.
 */
export function captureSkin(model, bones) {
  const driven = new Map(bones.map((bone, index) => [bone, index]));
  const owners = new Map();
  const ownerOf = bone => {
    let owner = owners.get(bone);
    if (owner === undefined) {
      let node = bone;
      while (node && !driven.has(node)) node = node.parent;
      owner = node ? driven.get(node) : -1;
      owners.set(bone, owner);
    }
    return owner;
  };
  const meshes = [];
  model.traverse(object => {
    if (!object.isSkinnedMesh) return;
    for (let node = object; node && node !== model; node = node.parent) if (SOCKET_NAME.test(node.name) || /^weapon/i.test(node.name)) return;
    meshes.push(object);
  });
  const total = meshes.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0);
  const stride = Math.max(1, Math.ceil(total / SKIN_SAMPLES));
  const points = [], owner = [];
  for (const mesh of meshes) {
    mesh.skeleton.update();
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i += stride) {
      let best = 0;
      for (let k = 1; k < 4; k += 1) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
      const who = ownerOf(mesh.skeleton.bones[skinIndex.getComponent(i, best)]);
      if (who < 0) continue;
      mesh.getVertexPosition(i, _w).applyMatrix4(mesh.matrixWorld);
      points.push([_w.x, _w.y, _w.z]);
      owner.push(who);
    }
  }
  return { points, owner };
}

const rigIds = new WeakMap();
let nextRigId = 1;
const rigId = rig => {
  if (!rig) return 0;
  if (!rigIds.has(rig)) rigIds.set(rig, nextRigId++);
  return rigIds.get(rig);
};
/** Everything the fall depends on, as a string (equal strings give identical simulations). */
function keyOf(input, rig) {
  const a = input.anim;
  const gait = a ? [a.fwd, a.left, a.speed, a.vy, a.crouch, a.phase, a.walk, a.air, a.jumped, a.airTime, a.height,
    a.landAge, a.riding, a.ladder, a.ladderPhase, a.ladderAngle, a.ladderBack, a.ladderWeight, a.ladderTurn, a.ladderExit, a.ladderHeld, a.ladderSide].join(',') : '-';
  return [rigId(rig), input.x, input.y, input.z, input.yaw, input.zone, input.crouched ? 1 : 0, input.bulletYaw, input.bulletPitch, input.hitPoint, input.index, gait, ragdollTuningKey(input.tuning)].join('|');
}

const GAIT_FIELDS = ['fwd', 'left', 'speed', 'vy', 'crouch', 'phase', 'walk', 'air', 'jumped', 'airTime', 'height', 'landAge',
  'riding', 'ladder', 'ladderPhase', 'ladderAngle', 'ladderBack', 'ladderWeight', 'ladderTurn', 'ladderExit', 'ladderHeld', 'ladderSide'];
/**
 * The values keyOf is built from, in a reused array. A corpse is drawn every frame with the same death, so comparing
 * these spares building its key string each frame; equal values always give the equal key.
 */
function readFacts(input, rig, out) {
  const hit = input.hitPoint, a = input.anim;
  out.length = 0;
  out.push(rigId(rig), input.x, input.y, input.z, input.yaw, input.zone, input.crouched ? 1 : 0, input.bulletYaw, input.bulletPitch,
    input.index, ragdollTuningKey(input.tuning), hit ? hit.length : -1, a ? 1 : 0);
  if (hit) for (let k = 0; k < hit.length; k += 1) out.push(hit[k]);
  if (a) for (const field of GAIT_FIELDS) out.push(a[field]);
  return out;
}
const sameFacts = (a, b) => a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
const facts = [];

function cacheFor(world, store = caches) {
  const owner = world ?? noWorld;
  let cache = store.get(owner);
  if (!cache) store.set(owner, cache = new Map());
  return cache;
}

// The final pose of each death that has come to rest, far smaller than its simulation, so many more are kept. A seek
// to a corpse already at rest (scrubbing a take with more deaths than CACHE_LIMIT back and forth) applies it instead
// of simulating the whole fall again.
const SETTLED_LIMIT = 1024;
const settledCaches = new WeakMap();

/**
 * Poses a dead actor. `death` = { elapsed, zone, crouched, index, yaw, bulletYaw, anim, x, y, z } (anim: the gait data of
 * the last living moment, or null for the idle / crouch pose); `world.solids(x, z, radius, low, high)` the map's boxes;
 * `poseAlive(anim)` puts the living pose into the model (the mixer). Returns false when nothing had to change.
 */
export function poseRagdoll(local, death, world, poseAlive) {
  const model = local.model;
  const bones = local.ragdollBones ??= findRagdollBones(model);
  if (!bones) return null;
  let state = local.ragdoll;
  const rig = local.source ?? model;
  const unchanged = state && sameFacts(readFacts(death, rig, facts), state.facts);
  const key = unchanged ? state.key : keyOf(death, rig);
  const seconds = Math.max(0, death.elapsed);
  // A corpse shown from its stored rest pose builds its simulation once it is shown still falling.
  if (!state || state.key !== key || (!state.sim && !(seconds >= state.settled.seconds))) {
    // The living pose the fall starts from, and the simulation (cached per death).
    poseAlive(death.anim);
    // The solver drives the arms, but the living clip still curls the fingers
    // around the grip. Sample only the hand channels of the rig's relaxed pose.
    const relaxed = local.source?.animations?.death_chest_a;
    const grip = [];
    if (relaxed) {
      const byName = new Map();
      model.traverse(node => { if (node.isBone) byName.set(node.name, node); });
      for (const track of relaxed.tracks) {
        const match = /^(finger_\w+)\.quaternion$/.exec(track.name);
        const bone = match && byName.get(match[1]);
        if (!bone) continue;
        grip.push({ bone, from: bone.quaternion.clone(), to: new THREE.Quaternion().fromArray(track.values).normalize() });
      }
    }
    const cache = cacheFor(world);
    const settledCache = cacheFor(world, settledCaches);
    const settled = settledCache.get(key);
    let sim = cache.get(key);
    if (sim) { cache.delete(key); cache.set(key, sim); } else if (!(seconds >= settled?.seconds)) {
      // SkinnedMesh refreshes its inverse bind transform in updateMatrixWorld only.
      // A seek can move the actor between renders. Stale transforms offset the skin
      // from its bones and turn that displacement into oversized collision capsules.
      model.parent?.updateWorldMatrix(true, false);
      // Size the hand collision capsules for extended fingers at landing.
      for (const { bone, to } of grip) bone.quaternion.copy(to);
      model.updateMatrixWorld(true);
      sim = createRagdoll({ ...simulationInput(death, captureRest(bones)), skin: captureSkin(model, bones) }, world);
      cache.set(key, sim);
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    }
    if (settled) { settledCache.delete(key); settledCache.set(key, settled); }
    state = local.ragdoll = { key, sim, settled, settledCache, grip, time: -1, facts: [],
      out: { pelvis: [0, 0, 0], quats: new Float32Array(RAGDOLL_BONES.length * 4) } };
  }
  if (!unchanged || !state.facts.length) readFacts(death, rig, state.facts);
  const { sim } = state;
  // The fall is simulated only as far as it is looked at; a settled corpse is a constant and costs nothing.
  sim?.advance(Math.ceil(seconds / STEP) + 1);
  const time = !sim || ragdollSettled(sim, seconds) ? Infinity : seconds;
  if (state.time === time) return false;
  state.time = time;
  if (sim) sampleRagdoll(sim, seconds, state.out);
  else copyPose(state.settled.pose, state.out);
  if (sim && time === Infinity && !state.settled) {
    state.settled = { seconds: sim.restStep * STEP, pose: copyPose(state.out, { pelvis: [0, 0, 0], quats: new Float32Array(state.out.quats.length) }) };
    state.settledCache.set(key, state.settled);
    if (state.settledCache.size > SETTLED_LIMIT) state.settledCache.delete(state.settledCache.keys().next().value);
  }
  apply(bones, state.out);
  const release = THREE.MathUtils.smoothstep(seconds, 0.025, 0.21);
  for (const { bone, from, to } of state.grip) {
    bone.quaternion.slerpQuaternions(from, to, release);
  }
  return true;
}

function copyPose(from, to) {
  to.pelvis[0] = from.pelvis[0]; to.pelvis[1] = from.pelvis[1]; to.pelvis[2] = from.pelvis[2];
  to.quats.set(from.quats);
  return to;
}

// Steps of the throwaway fall in warmRagdoll: enough for V8 to optimise the solver's loops, a fraction of a full fall.
const WARM_STEPS = 60;
let warmed = false;

/**
 * Runs one throwaway corpse through the skin capture and the solver, once per session, so the first real death does not
 * build its ragdoll on cold code (on the CT rig: a 40-60 ms kill frame instead of 100-280 ms, for about 0.2 s of
 * loading). `makeModel()` returns a spare copy of a team rig, placed at `at` on the map; nothing is cached and no real
 * corpse changes.
 */
export function warmRagdoll(makeModel, world, at) {
  if (warmed) return false;
  const model = makeModel();
  const bones = findRagdollBones(model);
  if (!bones) return false;
  warmed = true;
  model.position.set(at.x, at.y, at.z);
  model.updateMatrixWorld(true);
  const death = { yaw: 0, zone: 'head', index: 0, bulletYaw: Math.PI, bulletPitch: 0, y: at.y, anim: null, hitPoint: null };
  createRagdoll({ ...simulationInput(death, captureRest(bones)), skin: captureSkin(model, bones) }, world).advance(WARM_STEPS);
  model.traverse(object => { if (object.isSkinnedMesh) object.skeleton?.dispose(); });
  return true;
}

function simulationInput(death, rest) {
  const yaw = death.yaw;
  const forward = [-Math.sin(yaw), -Math.cos(yaw)], left = [-Math.cos(yaw), Math.sin(yaw)];
  const a = death.anim;
  const fwd = a?.fwd ?? 0, side = a?.left ?? 0;
  return {
    rest, zone: death.zone, index: death.index, airborne: Boolean(a?.air), hitPoint: death.hitPoint,
    velocity: [forward[0] * fwd + left[0] * side, a?.air ? a.vy ?? 0 : 0, forward[1] * fwd + left[1] * side],
    shotPitch: death.bulletPitch ?? 0,
    tuning: death.tuning,
    shot: Number.isFinite(death.bulletYaw) ? [-Math.sin(death.bulletYaw), -Math.cos(death.bulletYaw)] : null,
    facing: forward, floorY: death.y,
  };
}

const PARENT_INDEX = RAGDOLL_BONES.map(name => (RAGDOLL_PARENTS[name] ? RAGDOLL_BONES.indexOf(RAGDOLL_PARENTS[name]) : -1));
function apply(bones, pose) {
  const root = bones[0];
  root.parent.updateWorldMatrix(true, false);
  root.position.copy(root.parent.worldToLocal(_v.set(pose.pelvis[0], pose.pelvis[1], pose.pelvis[2])));
  root.parent.getWorldQuaternion(_root).invert();
  for (let b = 0; b < bones.length; b += 1) {
    _q.set(pose.quats[b * 4], pose.quats[b * 4 + 1], pose.quats[b * 4 + 2], pose.quats[b * 4 + 3]);
    const parent = PARENT_INDEX[b] * 4;
    if (parent < 0) _p.copy(_root);
    else _p.set(-pose.quats[parent], -pose.quats[parent + 1], -pose.quats[parent + 2], pose.quats[parent + 3]);
    bones[b].quaternion.copy(_p).multiply(_q);
  }
}

/** Seconds a corpse is simulated for (the pose is constant after this). */
export const RAGDOLL_SECONDS = REST_SECONDS;

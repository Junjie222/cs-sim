// A fake CS2 team rig for headless animation tests: a pelvis bone and every clip name of the real rigs (91 clips, the real
// durations). Each clip drives pelvis.position.x = its id (a constant) and pelvis.position.y = its own clip time, so the
// blended pelvis reveals the weights and times; the tests mostly read the mixer actions through `weightsOf`.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { RAGDOLL_BONES, RAGDOLL_PARENTS } from '../src/ragdoll.mjs';

/** World pose of the 23 ragdoll bones of the real CS2 team rig in four alive poses (idle, crouch, run_n, inair_n): { pose: { bone: [x, y, z, qx, qy, qz, qw] } }. */
export const REST_POSES = JSON.parse(readFileSync(new URL('./ragdoll-rest.json', import.meta.url), 'utf8'));

/** Adds the ragdoll skeleton (real rest pose, bind-pose local transforms) under `scene`; the pelvis stays a direct child. */
export function addRagdollSkeleton(scene, pose = 'idle') {
  const rest = REST_POSES[pose];
  const bones = new Map();
  for (const name of RAGDOLL_BONES) {
    const bone = name === 'pelvis' && scene.getObjectByName('pelvis') ? scene.getObjectByName('pelvis') : new THREE.Bone();
    bone.name = name;
    const parentName = RAGDOLL_PARENTS[name];
    const [x, y, z, qx, qy, qz, qw] = rest[name];
    const world = new THREE.Quaternion(qx, qy, qz, qw);
    if (parentName) {
      const parent = rest[parentName];
      const parentQuat = new THREE.Quaternion(parent[3], parent[4], parent[5], parent[6]);
      bone.position.set(x - parent[0], y - parent[1], z - parent[2]).applyQuaternion(parentQuat.clone().invert());
      bone.quaternion.copy(parentQuat.invert().multiply(world));
      bones.get(parentName).add(bone);
    } else {
      bone.position.set(x, y, z);
      bone.quaternion.copy(world);
      if (!bone.parent) scene.add(bone);
    }
    bones.set(name, bone);
  }
  return bones;
}

export const DIRECTIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const AIR = ['stand', 'n', 'e', 's', 'w'];
const LADDER = ['', '_neg135', '_neg90', '_neg45', '_45', '_90', '_135'];
export const DEATHS = {
  death_chest_a: 2.5, death_chest_b: 1.4666, death_gut_a: 2.3666, death_gut_b: 3, death_rknee_a: 1.5, death_rknee_b: 1.2999,
  death_rshoulder: 3, death_lowviolence: 3.1999,
};

/** name -> duration in seconds for every clip the real team rigs carry (the legacy death aliases included). */
export function cs2ClipDurations({ legacyDeaths = true } = {}) {
  const clips = new Map([['idle', 0.7299], ['run', 0.7332], ['crouch', 0.7299]]);
  for (const d of DIRECTIONS) {
    clips.set(`run_${d}`, 0.7332);
    clips.set(`walk_${d}`, 1);
    clips.set(`crouch_${d}`, 0.8);
  }
  for (const a of AIR) for (const prefix of ['jump', 'inair']) {
    clips.set(`${prefix}_${a}`, 0.3333);
    clips.set(`${prefix}_crouch_${a}`, 0.4);
  }
  for (const side of ['facing', 'back']) for (const kind of ['fast', 'crouch']) for (const suffix of LADDER) clips.set(`ladder_${side}_${kind}${suffix}`, 1.6);
  for (const [name, duration] of Object.entries(DEATHS)) clips.set(name, duration);
  if (legacyDeaths) for (const [alias, target] of Object.entries({ death: 'death_chest_b', deathHead: 'death_chest_a', deathHeadAlt: 'death_rshoulder', deathLeg: 'death_rknee_a' })) clips.set(alias, clips.get(target));
  return clips;
}

/** Fixture team rig { scene, native, skinned, animations } as the app builds them (`animations` is name -> clip). */
const { VectorKeyframeTrack, QuaternionKeyframeTrack } = THREE;
export function cs2Rig(name = 'cs2-fixture', { only, skeleton = false, weapon = false, grips = false } = {}) {
  const scene = new THREE.Group();
  scene.name = name;
  const pelvis = new THREE.Bone();
  pelvis.name = 'pelvis';
  scene.add(pelvis);
  if (skeleton) addRagdollSkeleton(scene);
  if (weapon) {
    // The real rigs hang the gun off wpnPivot, a root-level bone the clips move with the right hand.
    const pivot = new THREE.Bone();
    pivot.name = 'wpnPivot';
    scene.updateMatrixWorld(true);
    scene.getObjectByName('hand_R').getWorldPosition(pivot.position);
    const socket = new THREE.Object3D();
    socket.name = 'ThirdPersonWeaponSocket';
    socket.position.set(0, 0, 0.3);
    pivot.add(socket);
    if (grips) {
      // Where the hands sit on the gun, as the real rigs carry it since the weapon holds.
      // (The rest pose is rounded: unit quaternions here, or the grips would be a hair off the hands.)
      scene.traverse(node => node.quaternion.normalize());
      scene.add(pivot);
      scene.updateMatrixWorld(true);
      for (const side of ['R', 'L']) {
        const grip = new THREE.Bone();
        grip.name = `wpnHand_${side}`;
        socket.matrixWorld.clone().invert().multiply(scene.getObjectByName(`hand_${side}`).matrixWorld).decompose(grip.position, grip.quaternion, grip.scale);
        socket.add(grip);
      }
    }
    scene.add(pivot);
  }
  const animations = {};
  let id = 0;
  // With the skeleton every clip also holds all the other bones in their rest pose (like the real clips, which key every driven bone).
  const holds = [];
  if (skeleton) {
    scene.updateMatrixWorld(true);
    scene.traverse(bone => {
      if (!bone.isBone) return;
      if (bone.name !== 'pelvis') holds.push([`${bone.name}.position`, bone.position.toArray(), VectorKeyframeTrack]);
      else holds.push(['pelvis.position[z]', [bone.position.z], THREE.NumberKeyframeTrack]);
      holds.push([`${bone.name}.quaternion`, bone.quaternion.toArray(), QuaternionKeyframeTrack]);
    });
  }
  for (const [clip, duration] of cs2ClipDurations()) {
    id += 1;
    if (only && !only(clip)) continue;
    animations[clip] = new THREE.AnimationClip(clip, duration, [
      new THREE.NumberKeyframeTrack('pelvis.position[x]', [0, duration], [id, id]),
      new THREE.NumberKeyframeTrack('pelvis.position[y]', [0, duration], [0, duration]),
      ...holds.map(([name, value, Track]) => new Track(name, [0, duration], [...value, ...value])),
    ]);
  }
  return { scene, native: true, skinned: true, animations };
}

/** Effective weights of ALL mixer actions of an actor rig (also any the rig does not know about): { clipName: [weight, time] }. */
export function weightsOf(actor) {
  const out = {};
  for (const action of actor.userData.localActor.mixer._actions) {
    const weight = action.getEffectiveWeight();
    if (weight > 1e-6) out[action.getClip().name] = [weight, action.time];
  }
  return out;
}

export const total = weights => Object.values(weights).reduce((sum, [w]) => sum + w, 0);

// A fake CS2 team rig for headless animation tests: a pelvis bone and every clip name of the real rigs (91 clips, the real
// durations). Each clip drives pelvis.position.x = its id (a constant) and pelvis.position.y = its own clip time, so the
// blended pelvis reveals the weights and times; the tests mostly read the mixer actions through `weightsOf`.
import * as THREE from 'three';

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
export function cs2Rig(name = 'cs2-fixture', { only } = {}) {
  const scene = new THREE.Group();
  scene.name = name;
  const pelvis = new THREE.Bone();
  pelvis.name = 'pelvis';
  scene.add(pelvis);
  const animations = {};
  let id = 0;
  for (const [clip, duration] of cs2ClipDurations()) {
    id += 1;
    if (only && !only(clip)) continue;
    animations[clip] = new THREE.AnimationClip(clip, duration, [
      new THREE.NumberKeyframeTrack('pelvis.position[x]', [0, duration], [id, id]),
      new THREE.NumberKeyframeTrack('pelvis.position[y]', [0, duration], [0, duration]),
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

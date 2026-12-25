// What a drawn CS2 rig tells the game or takes from it beyond its animation: the capsules on a bot's bones, a gun's silencer,
// and the revolver's speedloader.
import { Vector3 } from 'three';
import { CS2_HITBOXES } from './cs2-hitbox-data.mjs';
import { HITBOX_FLOATS, readHitboxPose } from './cs2-hitboxes.mjs';

/**
 * The hitboxes of drawn agents. `drawn` is called where a bot is posed and `skipped` where it is not; `read` then gives the
 * capsules on its bones as they were last drawn, in the agent's own frame, or null. The game asks for `live` ones only: the
 * bots of a take being watched are not its own. Nothing is worked out until it is asked for, which is when a shot is fired.
 */
export function createRigHitboxes() {
  const rigs = new WeakMap();
  return {
    drawn(model, rig, row, live) {
      let entry = rigs.get(model);
      if (!entry) rigs.set(model, entry = { rig: null, matrices: null, ends: new Float32Array(HITBOX_FLOATS), actor: { x: 0, y: 0, z: 0, yaw: 0 }, stale: true, shown: false, live: false });
      if (entry.rig !== rig) {
        const bones = CS2_HITBOXES.map(({ bone }) => rig.getObjectByName(bone));
        entry.rig = rig;
        entry.matrices = bones.every(Boolean) ? bones.map(bone => bone.matrixWorld.elements) : null;
      }
      entry.actor.x = row[0]; entry.actor.y = row[1]; entry.actor.z = row[2]; entry.actor.yaw = row[3];
      entry.stale = entry.shown = true;
      entry.live = live;
    },
    skipped(model) {
      const entry = rigs.get(model);
      if (entry) entry.shown = false;
    },
    read(model, live = false) {
      const entry = rigs.get(model);
      if (!entry?.shown || !entry.matrices || (live && !entry.live)) return null;
      if (entry.stale) { readHitboxPose(entry.matrices, entry.actor, entry.ends); entry.stale = false; }
      return entry.ends;
    },
  };
}

/** The silencer of a USP-S or M4A1-S model, with the muzzle flash that moves to the barrel when it is off. */
export function findSilencer(model, muzzle, flash) {
  const bone = model.getObjectByName('Weapon_silencer') ?? model.getObjectByName('silencer');
  return bone?.parent && muzzle ? { bone, muzzle, flash, off: false } : null;
}

/** Shows or removes the silencer. Call it after the rig's animation, which may write the bone. */
export function poseSilencer(silencer, off) {
  if (!silencer) return;
  const { bone, muzzle, flash } = silencer;
  // The bone sits on the barrel's thread, so the silencer shrinks into the barrel's end.
  bone.scale.setScalar(off ? 1e-4 : 1);
  if (silencer.off === off) return;
  silencer.off = off;
  if (!flash) return;
  if (off) { bone.parent.add(flash); flash.position.copy(bone.position); } else { muzzle.add(flash); flash.position.set(0, 0, 0); }
}

// The tip of the R8's barrel in the frame of its `weapon` bone, in metres.
const R8_MUZZLE = Object.freeze([0.1866, 0, 0.0405]);
const findSpeedloader = model => model.getObjectByName('Weapon_loader_handle') ?? model.getObjectByName('loader_handle');

/**
 * The R8's model carries its speedloader, resting in the air in front of the barrel. Only the reload uses it, so it shrinks away
 * on a loaded model, and the muzzle, which packs measured at the loader, goes to the tip of the barrel. Other guns stay as they are.
 */
export function fitSpeedloader(model) {
  const loader = findSpeedloader(model);
  if (!loader) return false;
  const muzzle = model.getObjectByName('Muzzle');
  const weapon = model.getObjectByName('Weapon_weapon') ?? model.getObjectByName('weapon');
  if (muzzle?.parent && weapon) {
    model.updateMatrixWorld(true);
    muzzle.position.copy(muzzle.parent.worldToLocal(weapon.localToWorld(new Vector3(...R8_MUZZLE))));
  }
  showSpeedloader(loader, false);
  return true;
}

// The tip of a Dual Berettas barrel in the frame of that pistol's own bone, in metres.
const PAIR_MUZZLE = Object.freeze([0.169, 0, 0.0247]);
/** The hands hold the Dual Berettas far from the bone other guns hang on, so in first person the muzzle rides on the right pistol. */
export function fitPairMuzzle(model) {
  const muzzle = model.getObjectByName('Muzzle'), right = model.getObjectByName('Weapon_weapon_r');
  if (!muzzle || !right || !model.getObjectByName('Weapon_weapon_l')) return false;
  right.add(muzzle);
  muzzle.position.set(...PAIR_MUZZLE);
  muzzle.quaternion.identity();
  return true;
}
/** The speedloader's bone of a model, or null. */
export const speedloaderOf = model => findSpeedloader(model) ?? null;
/** Shows the speedloader while the gun reloads. Call it after the rig's animation. */
export function showSpeedloader(loader, shown) {
  if (loader) loader.scale.setScalar(shown ? 1 : 1e-4);
}

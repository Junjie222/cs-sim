// Draws the people of a film's scene (staged-scene.mjs, `pose.staged`): actors and stand-ins, on the same rigs, clips, ragdolls, guns and
// muzzle flashes as the recorded player, which view.mjs lends as `tools`. A body is made when somebody is first drawn, shares its
// geometry and textures with every other one of its team, and goes a while after nobody needs it. Without a staged scene nothing here
// runs.
import * as THREE from 'three';
import { LONG_DEAD_SECONDS } from './death-clips.mjs';
import { AWP_SLOT, P250_SLOT, WEAPONS } from './match.mjs';
import { paintRig } from './weapon-finish.mjs';

/** Draws without anybody staged after which the bodies are let go. */
const IDLE_DRAWS = 600;
const FLASH_LIGHTS = 8;
const box = new THREE.Box3();

/**
 * `sourceFor(entry, pose)` is the rig of somebody and `team` how it is dressed ({ source, side }); `weaponAt(slot)` a loaded gun;
 * `finishFor(slot, id)` the paint of a gun ({ colorTexture, normalTexture }, null for the plain gun), or undefined while it loads.
 */
export function createStagedActors({ scene, tools, sourceFor, weaponAt, finishFor = () => undefined, ragdollWorld }) {
  const { actorModel, useLocalActor, setActorHeldWeapon, poseActor, actorGunFlash, poseActorMuzzleFlash, attachActorMuzzleFlash, poseSilencer, flashShare, fillDeath, settle } = tools;
  const bodies = new Map();      // entry index -> model
  const shown = [];              // the models drawn this frame
  const guns = [];               // muzzle flashes that nobody holds
  let idle = 0;

  function bodyOf(index) {
    let model = bodies.get(index);
    if (!model) {
      model = actorModel(0x8d9a86);
      model.name = 'StagedActor';
      model.visible = false;
      bodies.set(index, model);
      scene.add(model);
    }
    return model;
  }
  function release(index) {
    const model = bodies.get(index);
    setActorHeldWeapon(model);
    useLocalActor(model);
    model.userData.fallback.traverse(node => { if (node.isMesh) { node.geometry.dispose(); node.material.dispose(); } });
    model.removeFromParent();
    bodies.delete(index);
  }
  /** Poses somebody's body; also for a camera fixed to a part of it. */
  function pose(model, entry, framePose, time) {
    const { source, side } = sourceFor(entry, framePose);
    useLocalActor(model, source, side);
    const local = model.userData.localActor, dead = entry.health === 0;
    const row = WEAPONS[entry.weapon], melee = Boolean(row?.melee);
    model.userData.weapon.visible = !local && !dead;
    if (local) {
      // The rig carries its own rifle; any other gun, and one that was chosen for him, is the armory's.
      const asset = Number.isInteger(entry.weapon) && (melee || entry.weapon >= P250_SLOT || entry.weapon === AWP_SLOT || entry.armed || entry.finish !== undefined) ? weaponAt(entry.weapon) : undefined;
      setActorHeldWeapon(model, asset, melee, entry.weapon);
      paint(local, entry);
    }
    const extra = model.userData.poseExtra ??= { anim: null, death: null, world: ragdollWorld };
    extra.anim = dead ? null : entry.anim ?? null;
    extra.death = dead && local?.cs2 ? fillDeath(model.userData.deathInput ??= {}, entry.deathAge ?? LONG_DEAD_SECONDS, entry.deathZone, entry.deathCrouched ?? entry.crouched, entry.index,
      entry.deathYaw, entry.deathAnim, entry.deathPitch, entry.deathPoint) : null;
    poseActor(model, entry, entry.swing ?? time, Math.hypot(entry.vx, entry.vz), extra);
    if (!local?.cs2) {
      const fall = dead ? THREE.MathUtils.smoothstep(entry.deathAge ?? Infinity, 0, 0.48) : 0;
      model.rotation.z = fall * 1.45;
      model.position.y += fall * 0.19;
    }
    return local;
  }
  // The gun in his hand in the finish he was given. The rig's clone shares the armory's materials, so it gets its own binding of them.
  function paint(local, entry) {
    if (!local.knife || entry.finish === undefined) { if (local.painted) { paintRig(local.painted, undefined); local.painted = null; } return; }
    const finish = entry.finish === 'stock' ? null : finishFor(entry.weapon, entry.finish);
    if (finish === undefined || (local.painted === local.knife && local.paintedWith === finish)) return;
    paintRig(local.knife, finish);
    settle(local.knife);
    local.painted = local.knife;
    local.paintedWith = finish;
  }
  // Free shots flash like a gun's: the flash hangs off a Muzzle node of its own, looking along the shot.
  function gunFlash(at) {
    while (guns.length <= at) {
      const gun = new THREE.Group(), muzzle = new THREE.Group();
      gun.name = 'CueGun';
      muzzle.name = 'Muzzle';
      muzzle.position.z = -0.05;
      gun.add(muzzle);
      scene.add(gun);
      guns.push({ gun, flash: attachActorMuzzleFlash(gun) });
    }
    return guns[at];
  }

  return {
    /** The bodies drawn this frame. */
    models: shown,
    /** `frustum` leaves out who is outside it; `inside` is the number of the one the camera looks out of and `eye` a free camera, which sees nobody it is in the head of. */
    show(framePose, { frustum = null, inside, eye = null, hide = false, time }) {
      shown.length = 0;
      const { staged } = framePose;
      if (!staged && !bodies.size && !guns.length) return;
      for (const model of bodies.values()) model.visible = model.matrixWorldAutoUpdate = false;
      for (const { gun } of guns) gun.visible = false;
      if (!staged) {
        if (++idle > IDLE_DRAWS) this.clear();
        return;
      }
      idle = 0;
      if (hide) return;
      for (const entry of staged.list) {
        if (entry.index === inside || (eye && Math.hypot(eye.x - entry.x, eye.y - (entry.eyeY ?? entry.y + 1.62), eye.z - entry.z) < 0.5)) continue;
        const dead = entry.health === 0, reach = dead ? 2.6 : 2;
        const model = bodyOf(entry.index);
        if (frustum) {
          box.min.set(entry.x - reach, entry.y - (dead ? 7 : 0.6), entry.z - reach);
          box.max.set(entry.x + reach, entry.y + (dead ? 3.5 : 2.6), entry.z + reach);
          if (!frustum.intersectsBox(box)) continue;
        }
        model.visible = model.matrixWorldAutoUpdate = true;
        const local = pose(model, entry, framePose, time);
        const flash = actorGunFlash(local);
        if (flash) {
          const age = dead || WEAPONS[entry.weapon]?.melee ? Infinity : entry.fireAge ?? Infinity;
          poseActorMuzzleFlash(flash, age, time - age + entry.index * 0.37, flashShare(entry.weapon, entry.unsilenced), WEAPONS[entry.weapon]?.cs2 ? false : flash.suppressed);
          poseSilencer(flash.silencer, Boolean(entry.unsilenced));
        }
        shown.push(model);
      }
      staged.flashes.slice(0, FLASH_LIGHTS).forEach(({ x, y, z, yaw, pitch, age, weapon, seed }, at) => {
        const { gun, flash } = gunFlash(at);
        gun.visible = true;
        gun.position.set(x, y, z);
        gun.rotation.set(pitch, yaw, 0, 'YXZ');
        poseActorMuzzleFlash(flash, age, seed, flashShare(weapon), false);
      });
    },
    /** The body of entry `index` when it is drawn, else null. */
    modelOf(index) { const model = bodies.get(index); return model?.visible ? model : null; },
    /** Adds the soft contacts under fallen bodies; `add(model, count)` is the view's. */
    shadows(framePose, count, add) {
      for (const entry of framePose.staged?.list ?? []) if (entry.health === 0 && bodies.get(entry.index)?.visible) count = add(bodies.get(entry.index), count);
      return count;
    },
    /** Puts the muzzle of an entry's gun into `target`, or says that it is not in view. */
    muzzleOf(index, target) {
      const model = bodies.get(index), flash = model?.visible && model.userData.localActor?.gunFlash;
      if (!flash || !flash.muzzle.parent) return false;
      flash.muzzle.getWorldPosition(target);
      return true;
    },
    /** A bone of somebody at a moment nobody has drawn yet: { bone } with its world matrix up to date, or null. */
    boneOf(entry, framePose, name, time) {
      const model = bodyOf(entry.index);
      const local = pose(model, entry, framePose, time);
      const bone = local?.cs2 && local.model.getObjectByName(name);
      if (!bone) return null;
      model.matrixWorldAutoUpdate = true;
      bone.updateWorldMatrix(true, false);
      return bone;
    },
    /** A weapon model is about to go: whoever holds it lets go of it first. */
    releaseWeapon(asset) {
      for (const model of bodies.values()) if (model.userData.localActor?.heldAsset === asset) setActorHeldWeapon(model);
    },
    /** For checks: how many bodies there are. */
    get count() { return bodies.size; },
    clear() {
      for (const index of [...bodies.keys()]) release(index);
      for (const { gun, flash } of guns) { flash?.star.material.dispose(); gun.removeFromParent(); }
      guns.length = shown.length = idle = 0;
    },
  };
}

import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { directorArmBone, directorHandsAnchor } from './director-clips.mjs';
import { applyTeamRimTint, setBotGlowActive } from './director-players.mjs';
import { mountCosmeticPart } from './cosmetic-components.mjs';
import { CS_SUN_RELIGHT, setMirageColorGrade } from './local-scene.mjs';
import { aimSunLight, horizonFade, shadowRadiusFor, sunAngles, sunVector } from './sun-placement.mjs';
import { createLutPass, setCsDebugView, useSceneToneMapping } from './cs-look.mjs';
import { CROUCH_HEIGHT, SOURCE_UNITS_PER_METER, STAND_HEIGHT } from './movement.mjs';
import { alliedBotCount, BOT_FALL_SECONDS, botAgentCodeForSlot, AWP_SLOT, DEAGLE_SLOT, FIREFLY_SLOT, KESTREL_SLOT, OPERATOR_SLOT, P250_SLOT, USP_SLOT, operatorSteady, scopedSpread, usesScope, weaponEquipSeconds, weaponFor, WEAPONS } from './match.mjs';
import { createScopeBlur, scopeBlurHalfWidth, stepScopeBlur } from './scope-blur.mjs';
import { createDepthOfFieldPass } from './depth-of-field.mjs';
import { createMotionBlurPass } from './motion-blur.mjs';
import { createBotEsp } from './bot-esp.mjs';
import { stanceHitboxes } from './cs2-hitboxes.mjs';
import { scopeError } from './cs2-accuracy.mjs';
import { createRigHitboxes, findSilencer, poseSilencer } from './weapon-rig-extras.mjs';
import { createCustomSky } from './custom-sky.mjs';
import { CS_EFFECT_TIME } from './cs-effects.mjs';
import { createCameraPathPreview } from './camera-path-preview.mjs';
import { createWeather } from './weather.mjs';
import { createRoutePreview } from './route-preview.mjs';
import { applySceneLook, DEFAULT_LOOK, worldFxIsNeutral } from './editor-look.mjs';
import { createLookPost, lookPostIsNeutral } from './look-post.mjs';
import { createFramePipeline, FRAME_DEFAULTS } from './frame-pipeline.mjs';
import { createUploadPace } from './upload-pace.mjs';
import { warmHidden, warmPasses } from './pass-warm.mjs';
import { imageTarget } from './scene-target.mjs';
import { createViewPasses, hidesPlayers, isDataPass } from './view-passes.mjs';
import { createStagedActors } from './staged-actors.mjs';
import { PLAYER_ENTRY } from './film-actors.mjs';
import { MAX_STAGED } from './staged-scene.mjs';
import { createViewLook } from './view-look.mjs';
import { onScreen } from './screen-target.mjs';
import { disposeMapTextureSources, disposePreparedMapBitmap, mapTextureSourcesReleased, releaseMapBitmapsInSlices } from './map-textures.mjs';
import { adoptProbeLight, probeLightAtEye, releaseProbeLight, shadeWithSun, sunAtEye, useProbeLight } from './map-probe-light.mjs';
import { chaseCamera, chaseReach, WIDE_VERTICAL_FOV } from './chase-camera.mjs';
import { clampCs2ViewmodelOffset, CS_VIEWMODEL_FOV, isCounterStrikeMap, sourceVerticalFov, viewmodelMotion, VIEWMODEL_PRESETS, weaponFireKick } from './viewmodel-motion.mjs';
import { createGaitTracker, groundBelow } from './anim-gait.mjs';
import { RAGDOLL_BONES } from './ragdoll.mjs';
import { createCs2Rig, detectCs2Clips, poseCs2Alive, syntheticAnim } from './actor-anim.mjs';
import { drawClipNames, poseDraw } from './actor-draw.mjs';
import { followPieces, gripRig, holdClipNames, holdStance, reachLeftHand, restoreLeftHand, snapWeapon, weaponPieces } from './actor-hold.mjs';
import { normalizeRagdollTuning } from './ragdoll-tuning.mjs';
import { poseRagdoll, warmRagdoll } from './actor-ragdoll.mjs';
import { applyGloveStyle, bindTeamSleeves, gloveRigFor as gloveRigForMap, gloveStyleId, sleeveForStyle } from './gloves.mjs';
import { createImpactFx } from './impact-fx.mjs';
import { createUtilityFx } from './utility-fx.mjs';
import { LONG_DEAD_SECONDS } from './death-clips.mjs';

const poseRotation = new THREE.Euler(0, 0, 0, 'YXZ');
const vector = new THREE.Vector3();
const origin = new THREE.Vector3();
const directorCameraAxes = new THREE.Matrix4().makeRotationY(Math.PI / 2);
const directorCameraLocal = new THREE.Matrix4();
const defaultViewmodelFov = 54;
const viewmodelNear = 0.027;
const viewmodelOffsetLimit = 0.3;
const defaultViewmodelOffset = [0, 0, 0];
const povFov = 62;
const counterStrikePovFov = sourceVerticalFov(90);
const chaseSpot = {};
const zoomedFov = (fov, zoom) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) / zoom));
const equipSettleSeconds = 0.085;
const actionSettleSeconds = 0.08;
const fireEntrySeconds = 0.016;
const fallbackInspectSeconds = 1.15;
const muzzleFlashSeconds = 0.048;
const suppressedWeapons = new Set(['Ghost', 'Phantom', 'Spectre']);
// How much of its muzzle flash a gun shows: a CS2 silencer leaves only a spark, and nothing holds back a gun whose silencer is off.
const flashShare = (slot, unsilenced) => suppressedWeapons.has(WEAPONS[slot]?.name) ? 0.45 : WEAPONS[slot]?.suppressed && !unsilenced ? 0.3 : 1;
// A placed sun's shadow map covers the whole map (a 4096² depth pass of every caster), so the editor's live preview of a
// moving sun draws it again at most this often (milliseconds). Exports and stills draw it for every move.
export const SUN_SHADOW_PREVIEW_MS = 100;
let muzzleFlareTexture;
let contactShadowTex;

// Three's default 5-tap PCF is deliberate: the 16-tap Vogel upgrade used to be here, but it cost roughly 40% of the
// frame time on Nuke (142 -> 100 FPS in the same view) for a subtle shadow gain.

function getContactShadowTexture() {
  if (contactShadowTex) return contactShadowTex;
  const size = 64;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (2 * x + 1) / size - 1;
      const v = (2 * y + 1) / size - 1;
      const r = Math.min(1, Math.hypot(u, v));
      const a = Math.pow(Math.max(0, 1 - r * r), 2.2) * 0.26;
      const i = (y * size + x) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
      rgba[i + 3] = Math.round(a * 255);
    }
  }
  contactShadowTex = new THREE.DataTexture(rgba, size, size);
  contactShadowTex.magFilter = contactShadowTex.minFilter = THREE.LinearFilter;
  contactShadowTex.needsUpdate = true;
  return contactShadowTex;
}

/**
 * three draws a transparent double-sided material twice (back faces, then front) and flags it `needsUpdate` before each
 * pass, so every frame it repeats the full program lookup twice per draw. The map already opts out (local-scene); actors,
 * held guns and viewmodels do the same here. Transmission keeps the two-pass path it needs.
 */
function singlePassTransparent(root) {
  root?.traverse(node => {
    for (const material of node.material ? [node.material].flat() : []) {
      if (material.transparent && material.side === THREE.DoubleSide && !material.transmission) material.forceSinglePass = true;
      adoptProbeLight(material);
    }
  });
  return root;
}

/**
 * SkeletonUtils gives every skinned mesh of a copy its own skeleton, even when the source meshes share one, so a rig of six
 * meshes computes and uploads its ~100 bone matrices six times a frame. The copy shares a skeleton wherever the source did.
 */
function shareSkeletons(source, copy) {
  const shared = new Map();
  const walk = (a, b) => {
    if (a.isSkinnedMesh && b.isSkinnedMesh && a.skeleton) {
      const first = shared.get(a.skeleton);
      if (!first) shared.set(a.skeleton, b.skeleton);
      else if (b.skeleton !== first && b.skeleton.bones.length === first.bones.length &&
        b.skeleton.bones.every((bone, index) => bone === first.bones[index])) {
        b.skeleton.dispose();
        b.bind(first, b.bindMatrix);
      }
    }
    for (let index = 0; index < a.children.length && index < b.children.length; index += 1) walk(a.children[index], b.children[index]);
  };
  walk(source, copy);
  return copy;
}

const cloneRig = source => singlePassTransparent(shareSkeletons(source, cloneSkeleton(source)));

function muzzleFlare() {
  if (!muzzleFlareTexture) {
    const size = 64;
    const rgba = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (2 * x + 1) / size - 1;
        const v = (2 * y + 1) / size - 1;
        const distance = Math.min(1, Math.hypot(u, v));
        const core = Math.max(0, 1 - distance * 2.2) ** 2;
        const spikes = Math.max(0, 1 - distance) ** 1.6 *
          (Math.exp(-Math.abs(u) * 8) * Math.exp(-Math.abs(v) * 1.4) +
           Math.exp(-Math.abs(v) * 8) * Math.exp(-Math.abs(u) * 1.4) +
           0.45 * Math.exp(-Math.abs(u - v) * 6.5) * Math.exp(-Math.abs(u + v) * 2.2) +
           0.45 * Math.exp(-Math.abs(u + v) * 6.5) * Math.exp(-Math.abs(u - v) * 2.2));
        const alpha = Math.min(1, core + spikes * 0.85);
        const i = (y * size + x) * 4;
        rgba[i] = 255;
        rgba[i + 1] = Math.round(255 * Math.min(1, 0.72 + core * 0.28));
        rgba[i + 2] = Math.round(255 * Math.min(1, 0.38 + core * 0.62));
        rgba[i + 3] = Math.round(255 * alpha);
      }
    }
    muzzleFlareTexture = new THREE.DataTexture(rgba, size, size);
    muzzleFlareTexture.magFilter = muzzleFlareTexture.minFilter = THREE.LinearFilter;
    muzzleFlareTexture.needsUpdate = true;
  }
  const material = new THREE.SpriteMaterial({ map: muzzleFlareTexture, color: 0xffd596, toneMapped: false,
    blending: THREE.AdditiveBlending, depthWrite: false });
  const flare = new THREE.Sprite(material);
  flare.name = 'LocalMuzzleFlash';
  flare.visible = false;
  return flare;
}

let muzzlePlumeMaterial;

/** A flame tongue that runs along +y of its plane from the muzzle (v=0) to the tip (v=1). */
function muzzlePlume() {
  if (!muzzlePlumeMaterial) {
    const width = 32, height = 64;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height;
      const radius = 0.5 * (1 - v) ** 0.7 * Math.min(1, v * 9);
      for (let x = 0; x < width; x++) {
        const u = Math.abs((x + 0.5) / width - 0.5);
        const edge = radius > 0 ? Math.max(0, 1 - u / radius) : 0;
        const alpha = edge ** 1.4 * (1 - v) ** 1.2;
        const i = (y * width + x) * 4;
        rgba[i] = 255;
        rgba[i + 1] = Math.round(255 * (0.6 + 0.4 * edge * (1 - v)));
        rgba[i + 2] = Math.round(255 * (0.25 + 0.6 * edge ** 2 * (1 - v)));
        rgba[i + 3] = Math.round(255 * Math.min(1, alpha));
      }
    }
    const texture = new THREE.DataTexture(rgba, width, height);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    muzzlePlumeMaterial = new THREE.MeshBasicMaterial({ map: texture, color: 0xffd596, toneMapped: false, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  }
  return muzzlePlumeMaterial;
}

let muzzlePlumeGeometry;
// Keeps the bot gun-flash star's program compiled for the whole session (see prewarm).
let warmFlashStar;

/**
 * The world-model flash of a held gun: a camera-facing star at the muzzle plus two crossed flame tongues along the barrel,
 * so a shot reads from the side as well as head-on. It hangs off the gun's own `Muzzle` node and hides between shots.
 */
function attachActorMuzzleFlash(gun) {
  const muzzle = gun.getObjectByName('Muzzle') ?? gun.getObjectByName('MuzzlePoint') ?? gun.getObjectByName('MuzzlePoint_Silencer');
  if (!muzzle?.parent) return null;
  // The barrel runs along the muzzle's dominant offset from the gun's grip origin (the held model's frame).
  gun.updateMatrixWorld(true);
  const toMuzzle = muzzle.getWorldPosition(new THREE.Vector3()).sub(gun.getWorldPosition(new THREE.Vector3()));
  const axis = new THREE.Vector3();
  const local = toMuzzle.clone().applyQuaternion(gun.getWorldQuaternion(new THREE.Quaternion()).invert());
  const dominant = ['x', 'y', 'z'].reduce((best, key) => Math.abs(local[key]) > Math.abs(local[best]) ? key : best, 'z');
  axis[dominant] = Math.sign(local[dominant]) || 1;
  // Into the muzzle node's own frame, which may be rotated within the gun.
  axis.applyQuaternion(gun.getWorldQuaternion(new THREE.Quaternion()))
    .applyQuaternion(muzzle.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
  const group = new THREE.Group();
  group.name = 'ActorMuzzleFlash';
  group.visible = false;
  group.renderOrder = 3;
  const star = muzzleFlare();
  star.name = 'ActorMuzzleStar';
  star.visible = true;
  group.add(star);
  muzzlePlumeGeometry ??= new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const tongues = new THREE.Group();
  tongues.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  const spinner = new THREE.Group();
  for (const turn of [0, Math.PI / 2]) {
    const plane = new THREE.Mesh(muzzlePlumeGeometry, muzzlePlume());
    plane.rotation.y = turn;
    plane.frustumCulled = false;
    spinner.add(plane);
  }
  tongues.add(spinner);
  group.add(tongues);
  // Undo any scale the muzzle inherits, so the flash is sized in meters.
  const inherited = muzzle.getWorldScale(new THREE.Vector3());
  const unit = 1 / Math.max(1e-4, (Math.abs(inherited.x) + Math.abs(inherited.y) + Math.abs(inherited.z)) / 3);
  group.scale.setScalar(unit);
  muzzle.add(group);
  const suppressed = /silencer|_silenced|usp_s|m4a1_s/i.test(muzzle.name + ' ' + gun.name) ||
    Boolean(gun.getObjectByName('DirectorSuppressor') || gun.getObjectByName('MuzzlePoint_Silencer'));
  return { group, star, tongues, spinner, suppressed, muzzle, silencer: findSilencer(gun, muzzle, group) };
}

/** The flash of the gun an actor holds right now (an armory gun, else the rig's own rifle), made once per gun. */
function actorGunFlash(state) {
  if (!state || state.knifeAsset) return null;
  const gun = state.knife ?? state.weaponSocket?.getObjectByName('Weapon_HeldModel') ?? state.weaponSocket;
  if (!gun) return null;
  if (state.flashGun !== gun) {
    if (state.gunFlash) {
      state.gunFlash.group.removeFromParent();
      state.gunFlash.star.material.dispose();
    }
    state.flashGun = gun;
    state.gunFlash = attachActorMuzzleFlash(gun);
  }
  return state.gunFlash;
}

/** Shows a held gun's flash for the first ~50 ms after a shot (`fireAge` seconds), with a new random-looking spin each shot. */
function poseActorMuzzleFlash(flash, fireAge, seed = 0, damp = 1, suppressed = flash?.suppressed) {
  if (!flash) return;
  const firing = Number.isFinite(fireAge) && fireAge >= 0 && fireAge < muzzleFlashSeconds;
  flash.group.visible = firing;
  if (!firing) return;
  const strength = 1 - fireAge / muzzleFlashSeconds;
  const size = (suppressed ? 0.4 : 1) * damp;
  const spin = ((Math.floor(seed * 61.7) * 1.6180339) % (Math.PI * 2));
  flash.star.material.rotation = spin;
  flash.star.scale.set((0.3 * strength + 0.12) * size, (0.3 * strength + 0.12) * size, 1);
  flash.tongues.scale.set((0.15 * strength + 0.05) * size, (0.36 * strength + 0.12) * size, (0.15 * strength + 0.05) * size);
  flash.spinner.rotation.y = spin;
}

function box(parent, dimensions, location, color) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...dimensions), new THREE.MeshStandardMaterial({ color, roughness: 0.76 }));
  mesh.position.set(...location);
  parent.add(mesh);
  return mesh;
}

const weaponShapes = {
  Pistol: [0.31, 0.115, 0xc5aa75], SMG: [0.49, 0.108, 0x72b3a6], Rifle: [0.71, 0.115, 0xa5bc62],
  Shotgun: [0.78, 0.134, 0xc68560], Sniper: [0.89, 0.116, 0x9ca7ba], Heavy: [0.75, 0.158, 0xb6a181],
};

const clipNames = {
  idle: /idle|neutral|rest/i,
  fire: /fir(?:e|ing)|shoot|shot|attack|slash/i,
  secondary: /secondary|heavy.?attack|attack.?(alt|heavy)|right.?attack/i,
  reload: /reload/i,
  equip: /equip|draw|deploy|pull.?out/i,
  inspect: /inspect|examine/i,
  pullpin: /pull.?pin/i,
};

export function findWeaponClip(animations, name) {
  return animations.find(clip => clip.duration > 0 && clip.name.toLowerCase() === name)
    ?? animations.find(clip => clip.duration > 0 && clipNames[name].test(clip.name) &&
      (name !== 'fire' || !clipNames.secondary.test(clip.name)));
}

function kestrelModel(weapon, fallback, firstPerson) {
  const tube = (radius, length, z, y, color) => {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.52, metalness: 0.36 });
    const part = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 9), material);
    part.rotation.x = Math.PI / 2;
    part.position.set(0, y, z);
    fallback.add(part);
    return part;
  };
  const dark = 0x202b31;
  const trim = 0xc08a58;
  const chassis = 0x376369;
  box(fallback, [0.107, 0.096, 0.55], [0, 0.042, -0.31], chassis);
  box(fallback, [0.098, 0.046, 0.49], [0, 0.106, -0.36], dark);
  box(fallback, [0.088, 0.065, 0.32], [0, 0.037, 0.109], chassis).rotation.x = -0.16;
  box(fallback, [0.09, 0.145, 0.045], [0, 0.018, 0.27], dark);
  box(fallback, [0.071, 0.16, 0.082], [0, -0.066, 0.014], dark).rotation.x = -0.27;
  const magazine = box(fallback, [0.081, 0.111, 0.117], [0, -0.043, -0.185], dark);
  box(fallback, [0.109, 0.014, 0.26], [0, 0.087, -0.478], trim);
  box(fallback, [0.07, 0.078, 0.108], [0, 0.15, -0.30], dark);
  tube(0.026, 0.486, -0.72, 0.095, dark);
  tube(0.039, 0.105, -0.98, 0.095, trim);
  tube(0.033, 0.35, -0.32, 0.209, dark);
  tube(0.052, 0.085, -0.505, 0.209, dark);
  tube(0.042, 0.072, -0.123, 0.209, dark);
  const glass = tube(0.037, 0.006, -0.085, 0.209, 0x1b666f);
  glass.material.emissive.setHex(0x102d34);
  const bolt = new THREE.Group();
  bolt.position.set(0.043, 0.083, -0.17);
  box(bolt, [0.057, 0.019, 0.021], [0.028, 0, 0], dark);
  box(bolt, [0.019, 0.043, 0.022], [0.052, -0.017, 0.013], trim);
  fallback.add(bolt);
  if (firstPerson) {
    const glove = 0x293341;
    box(fallback, [0.108, 0.089, 0.105], [0.036, -0.054, 0.042], glove).rotation.x = -0.2;
    box(fallback, [0.106, 0.078, 0.19], [0.068, -0.104, 0.166], 0x333f48).rotation.y = 0.24;
    box(fallback, [0.133, 0.07, 0.132], [-0.041, -0.025, -0.423], glove).rotation.y = 0.5;
    box(fallback, [0.105, 0.087, 0.286], [-0.098, -0.101, -0.255], 0x333f48).rotation.set(0.21, 0.43, 0);
  }
  const flash = muzzleFlare();
  flash.position.set(0, 0.095, -1.035);
  flash.scale.set(0.22, 0.14, 1);
  fallback.add(flash);
  weapon.userData = { flash, fallback, bolt, magazine };
}

function weaponModel(parent, definition, firstPerson = false) {
  const weapon = new THREE.Group();
  const fallback = new THREE.Group();
  weapon.add(fallback);
  const { category } = definition;
  if (definition === WEAPONS[KESTREL_SLOT]) {
    kestrelModel(weapon, fallback, firstPerson);
    parent.add(weapon);
    return weapon;
  }
  if (category === 'Melee' || category === 'Grenade' || definition === WEAPONS[P250_SLOT] || definition === WEAPONS[AWP_SLOT] || definition === WEAPONS[DEAGLE_SLOT] || definition === WEAPONS[USP_SLOT]) {
    weapon.userData = { flash: new THREE.Object3D(), fallback };
    parent.add(weapon);
    return weapon;
  }
  const [length, width, accent] = weaponShapes[category];
  box(fallback, [width, 0.105, length], [0, 0.07, -length / 2], 0x252b2c);
  box(fallback, [width * 0.78, 0.033, length * 0.72], [0, 0.135, -length * 0.43], 0x596461);
  box(fallback, [0.084, 0.15, 0.087], [0, -0.041, -0.13], 0x182124).rotation.x = -0.25;
  box(fallback, [0.017, 0.052, length * 0.45], [width / 2, 0.067, -length * 0.63], accent);
  box(fallback, [0.05, 0.066, 0.109], [0, 0.072, -length - 0.032], 0x161b1d);
  if (category !== 'Pistol') box(fallback, [0.082, 0.19, 0.119], [0, -0.059, -length * 0.52], 0x3a4641).rotation.x = -0.17;
  if (category === 'Sniper') box(fallback, [0.066, 0.075, 0.21], [0, 0.186, -0.34], 0x1b2427);
  const flash = new THREE.Mesh(new THREE.OctahedronGeometry(0.078), new THREE.MeshBasicMaterial({ color: 0xffc56c }));
  flash.position.set(0, 0.072, -length - 0.14);
  fallback.add(flash);
  weapon.userData = { flash, fallback };
  parent.add(weapon);
  return weapon;
}

function useLocalWeapon(weapon, source, firstPerson = false, gloveStyle = 'default', gloveRig = null, sleeveSource = null) {
  const state = weapon.userData;
  const previous = state.local;
  if (previous && previous.source === source && previous.gloveStyle === gloveStyle && previous.gloveRig === gloveRig &&
    previous.sleeveSource === sleeveSource) return;

  if (previous) {
    previous.mixer.stopAllAction();
    previous.mixer.uncacheRoot(previous.model);
    previous.muzzleFlash?.material.dispose();
    previous.model.traverse(object => { if (object.isSkinnedMesh) object.skeleton.dispose(); });
    previous.model.removeFromParent();
    state.local = undefined;
  }
  state.fallback.visible = !source;
  if (!source) return;

  const asset = (firstPerson && source.firstPerson) || source;
  const model = cloneRig(asset.scene);
  // Remove the export wrapper's translation in rig space. Compensating on
  // the parent after rotation makes the eye drift during bob and recoil.
  if (firstPerson && source.cameraSpace) {
    model.getObjectByName('CS2_FirstPerson')?.position.set(0, 0, 0);
  }
  // Older USP-S packs baked a 0.24 rad "level" adjustment around the socket's
  // forward axis. That rolls the mesh out of the animated grip. Restore the
  // authored socket space only on that export, leaving newer rigs alone.
  if (firstPerson && model.getObjectByName('Weapon_weapon_pist_usp_silencer')) {
    const held = model.getObjectByName('Weapon_HeldModel');
    if (held?.parent?.name === 'wpn' && Math.abs(held.rotation.x - 0.24) < 1e-5 &&
        Math.abs(held.rotation.y) + Math.abs(held.rotation.z) < 1e-5) {
      held.quaternion.identity();
      held.position.set(0, 0, 0);
    }
  }
  model.traverse(object => {
    if (object.isLight) object.visible = false;
  });
  if (firstPerson) {
    applyGloveStyle(model, gloveStyle, gloveRig);
    // CS2 draws the team agent's own sleeves over the first-person arms.
    const sleeved = bindTeamSleeves(model, sleeveSource);
    // Full CT cuffs and closed gloves cover the entire forearm. The underlying
    // bare mesh can otherwise pierce the elbow when the support arm bends.
    if (sleeved && gloveStyle !== 'bare') {
      let fullSleeves = false, closedGloves = false;
      model.traverseVisible(node => {
        if (node.userData.teamSleeve && /ctm_/i.test(node.name)) fullSleeves = true;
        if (node.isSkinnedMesh && /glove_hardknuckle/i.test(node.material?.name)) closedGloves = true;
      });
      if (fullSleeves && closedGloves) model.traverse(node => {
        if (node.isSkinnedMesh && /bare_arm/i.test(node.material?.name)) node.visible = false;
      });
    }
  }
  const clips = Object.fromEntries(Object.keys(clipNames).map(name => [name, findWeaponClip(asset.animations, name)]));
  const eye = model.name === directorHandsAnchor && model.getObjectByName(directorArmBone('Camera'));
  const mixer = new THREE.AnimationMixer(model);
  if (firstPerson) {
    for (const clip of new Set(Object.values(clips))) if (clip) mixer.clipAction(clip);
  }
  const reloadMagazine = model.getObjectByName('DirectorReloadMagazine');
  const muzzle = model.getObjectByName('Muzzle') ?? model.getObjectByName('MuzzlePoint') ?? model.getObjectByName('MuzzlePoint_Silencer');
  const muzzleFlash = muzzle && muzzleFlare();
  if (muzzleFlash) muzzle.add(muzzleFlash);
  state.local = { source, model, clips, eye, mixer, reloadMagazine, muzzleFlash, silencer: findSilencer(model, muzzle, muzzleFlash),
    gloveStyle, gloveRig, sleeveSource, action: null };
  weapon.add(singlePassTransparent(model));
}

function poseWeapon(weapon, { cooking, cookAge, shot, fireAge, reloadAge, equipAge, equipInterrupted, inspectAge, secondaryShot, quickEquip, unsilenced, weapon: slot }, time) {
  const { flash, local, bolt, magazine } = weapon.userData;
  const firing = fireAge === undefined ? Boolean(shot) : fireAge >= 0 && fireAge < muzzleFlashSeconds;
  flash.visible = firing;
  if (bolt) {
    const cycle = THREE.MathUtils.smoothstep(fireAge ?? Infinity, 0.26, 0.48) *
      (1 - THREE.MathUtils.smoothstep(fireAge ?? Infinity, 0.58, 0.86));
    bolt.position.z = -0.17 + 0.14 * cycle;
    bolt.rotation.z = 0.85 * cycle;
    const handling = THREE.MathUtils.smoothstep(reloadAge ?? Infinity, 0.37, 1.13) *
      (1 - THREE.MathUtils.smoothstep(reloadAge ?? Infinity, 2.22, 2.95));
    magazine.position.y = -0.043 - 0.19 * handling;
  }
  if (!local) return;

  const { clips, mixer, muzzleFlash } = local;
  if (muzzleFlash) {
    muzzleFlash.visible = firing;
    if (firing) {
      const strength = 1 - (fireAge ?? 0) / muzzleFlashSeconds;
      const damp = flashShare(slot, unsilenced);
      muzzleFlash.material.rotation = ((Math.floor(time * 37) * 1.6180339) % (Math.PI * 2));
      muzzleFlash.scale.set((0.20 * strength + 0.05) * damp, (0.13 * strength + 0.04) * damp, 1);
    }
  }
  const attack = secondaryShot ? clips.secondary ?? clips.fire : clips.fire;
  const equipDuration = quickEquip ? weaponEquipSeconds(slot, clips.equip?.duration) : clips.equip?.duration;
  const grenade = WEAPONS[slot]?.category === 'Grenade' && attack;
  let clip = clips.idle;
  let clipTime = clip ? time % clip.duration : 0;
  // A cooked grenade plays the real pin-pull clip once and stays on its last frame (ready to throw) until released.
  const cookingPin = Boolean(grenade && cooking && clips.pullpin);
  if (cookingPin) {
    clip = clips.pullpin;
    clipTime = Math.min(Math.max(cookAge ?? 0, 0), clip.duration - 1e-3);
  } else if (clips.inspect && inspectAge >= 0 && inspectAge < clips.inspect.duration) {
    clip = clips.inspect;
    clipTime = inspectAge;
  } else if (clips.reload && reloadAge >= 0 && reloadAge < clips.reload.duration) {
    clip = clips.reload;
    clipTime = reloadAge;
  } else if (attack && fireAge >= 0 && fireAge < attack.duration) {
    clip = attack;
    clipTime = fireAge;
  } else if (clips.equip && !equipInterrupted && equipAge >= 0 && equipAge < equipDuration) {
    clip = clips.equip;
    clipTime = equipAge * clip.duration / equipDuration;
  }

  const restarted = Boolean(clip && clip !== clips.idle && local.action?.getClip() === clip &&
    clipTime + 1e-4 < (local.lastClipTime ?? 0));
  if (local.action?.getClip() !== clip || restarted) {
    if (local.settleAction && local.settleAction !== local.action) local.settleAction.stop();
    local.settleAction = undefined;
    local.action?.stop();
    local.action = clip ? mixer.clipAction(clip).play() : null;
  }
  local.lastClipTime = clipTime;
  if (local.action) {
    let idleBlend = 0;
    if (clips.idle && clip && clip !== clips.idle && !cookingPin) {
      const tailWindow = clip === clips.equip ? equipSettleSeconds : Math.min(actionSettleSeconds, clip.duration * 0.25);
      idleBlend = THREE.MathUtils.smoothstep(clipTime, Math.max(0, clip.duration - tailWindow), clip.duration);
      const firearmShot = clip === attack && !WEAPONS[slot]?.melee;
      if (firearmShot && clipTime < fireEntrySeconds) {
        idleBlend = Math.max(idleBlend, 1 - THREE.MathUtils.smoothstep(clipTime, 0, fireEntrySeconds));
      }
    }
    if (idleBlend > 0) {
      const idle = local.settleAction ??= mixer.clipAction(clips.idle).play();
      idle.paused = true;
      idle.time = time % clips.idle.duration;
      idle.setEffectiveWeight(idleBlend);
    } else if (local.settleAction) {
      if (local.settleAction !== local.action) local.settleAction.stop();
      local.settleAction = undefined;
    }
    local.action.paused = true;
    local.action.time = clipTime;
    local.action.setEffectiveWeight(1 - idleBlend);
    mixer.update(0);
  }
  if (local.reloadMagazine) local.reloadMagazine.visible = Boolean(clip && clip === clips.reload);
  poseSilencer(local.silencer, Boolean(unsilenced));
  if (local.eye) {
    local.eye.updateWorldMatrix(true, false);
    directorCameraLocal.copy(local.model.matrixWorld).invert().multiply(local.eye.matrixWorld);
    local.model.matrix.multiplyMatrices(directorCameraAxes, directorCameraLocal.invert());
    local.model.matrixWorldNeedsUpdate = true;
  }
}

function resolveLocalPlayer(localPlayers, preferredCode) {
  if (!localPlayers?.size) return undefined;
  return (preferredCode && localPlayers.get(preferredCode)) ?? localPlayers.values().next().value;
}

function useLocalActor(actor, source, team, { outline = false } = {}) {
  const state = actor.userData;
  const previous = state.localActor;
  if (previous?.source === source && previous?.team === team && previous?.outline === outline) return;

  if (previous) {
    previous.mixer?.stopAllAction();
    previous.mixer?.uncacheRoot(previous.model);
    previous.model.traverse(object => {
      if (object.isSkinnedMesh && !object.userData.mvmBotOutline) object.skeleton?.dispose();
    });
    previous.model.removeFromParent();
    state.localActor = undefined;
  }

  state.fallback.visible = !source;
  if (!source) return;

  const model = cloneRig(source.scene);
  if (!source.native) applyTeamRimTint(model, team, { outline });
  let mixer = null;
  let actions = null;
  let cs2 = null;
  if (source.skinned && source.animations?.idle) {
    mixer = new THREE.AnimationMixer(model);
    // CS2 team rigs with the native locomotion and death clips are posed by actor-anim.mjs; everything else keeps the legacy set.
    const clips = detectCs2Clips(source.animations);
    const native = clips?.locomotion && clips.death ? clips : null;
    const makeDeathAction = clip => {
      if (!clip) return null;
      const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1);
      action.paused = true;
      action.clampWhenFinished = true;
      return action;
    };
    actions = {
      idle: mixer.clipAction(source.animations.idle).play(),
      run: !native && source.animations.run ? mixer.clipAction(source.animations.run).play() : null,
      crouch: source.animations.crouch ? mixer.clipAction(source.animations.crouch).setEffectiveWeight(0).play() : null,
      death: native ? null : makeDeathAction(source.animations.death),
      deathHead: native ? null : makeDeathAction(source.animations.deathHead),
      deathHeadAlt: native ? null : makeDeathAction(source.animations.deathHeadAlt),
      deathLeg: native ? null : makeDeathAction(source.animations.deathLeg),
    };
    actions.idle.paused = true;
    if (actions.crouch) actions.crouch.paused = true;
    if (actions.run) actions.run.paused = true;
    if (native) cs2 = createCs2Rig(mixer, source.animations, native);
  }
  // Corpses are ragdolls that fly far from the origin the skinned meshes were bounded at.
  if (cs2) model.traverse(object => { if (object.isSkinnedMesh) object.frustumCulled = false; });
  const pelvis = source.skinned ? model.getObjectByName('pelvis') : null;
  const deathBoneNames = [
    ['pelvis', 'pelvis'],
    ['spine0', 'spine_0'],
    ['spine1', 'spine_1'],
    ['spine2', 'spine_2'],
    ['spine3', 'spine_3'],
    ['neck', 'neck_0'],
    ['head', 'head_0'],
    ['clavicleL', 'clavicle_L'],
    ['armUpperL', 'arm_upper_L'],
    ['armLowerL', 'arm_lower_L'],
    ['clavicleR', 'clavicle_R'],
    ['armUpperR', 'arm_upper_R'],
    ['armLowerR', 'arm_lower_R'],
    ['legUpperL', 'leg_upper_L'],
    ['legLowerL', 'leg_lower_L'],
    ['legUpperR', 'leg_upper_R'],
    ['legLowerR', 'leg_lower_R'],
  ];
  const deathBones = pelvis ? (() => {
    const bones = { list: [] };
    for (const [key, boneName] of deathBoneNames) {
      const bone = model.getObjectByName(boneName);
      bones[key] = bone;
      if (bone) {
        bones.list.push({
          bone,
          restPos: bone.position.clone(),
          restQuat: bone.quaternion.clone(),
          alivePos: bone.position.clone(),
          aliveQuat: bone.quaternion.clone(),
        });
      }
    }
    return bones;
  })() : null;
  state.localActor = { source, team, outline, model, mixer, actions, cs2, deathBones, grip: cs2 ? gripRig(model) : null, heldSlot: 0, weaponSocket: model.getObjectByName('ThirdPersonWeaponSocket'),
    knifeSocket: model.getObjectByName('ThirdPersonKnifeSocket'), offhandSocket: model.getObjectByName('ThirdPersonOffhandSocket'),
    leftPalm: model.getObjectByName('L_Middle1') ?? model.getObjectByName('L_Hand') };
  const { grip } = state.localActor, rifle = grip?.socket.getObjectByName('Weapon_HeldModel'), rifleBone = rifle?.getObjectByName('Weapon_weapon');
  if (rifleBone) seatGun(rifle, rifleBone);
  actor.add(singlePassTransparent(model));
}


/** `slot` is the armory slot of `asset`: it picks the stance and the hold of a CS2 rig. Without an asset the rig's own rifle shows. */
function setActorHeldWeapon(actor, asset, melee = true, slot = 0) {
  const state = actor.userData.localActor;
  if (state) state.heldSlot = asset && Number.isInteger(slot) ? slot : 0;
  const socket = melee ? state?.knifeSocket ?? state?.weaponSocket : state?.weaponSocket;
  if (!state || state.heldAsset === asset || (asset && !socket)) return;
  const knifeAsset = melee ? asset : undefined;
  for (const old of [state.knife, state.offhand, ...(state.actorParts ?? [])]) {
    if (!old) continue;
    old.removeFromParent();
    old.traverse(node => { if (node.isSkinnedMesh) node.skeleton.dispose(); });
  }
  if (state.weaponSocket) for (const child of state.weaponSocket.children) child.visible = !asset;
  state.knife = asset ? cloneRig(asset.socketModel ?? asset.scene) : undefined;
  state.actorParts = [];
  state.offhand = asset?.offhandSocketModel && state.offhandSocket ? cloneRig(asset.offhandSocketModel) : undefined;
  if (state.offhand) state.offhandSocket.add(state.offhand);
  for (const part of asset?.actorParts ?? []) {
    const model = cloneRig(part.model);
    if (part.socket === 'L_WeaponPointSocket' && !part.referenceBone && state.offhandSocket) {
      state.offhand = model;
      state.offhandSocket.add(model);
    } else {
      const holder = mountCosmeticPart(state.model, part, model);
      if (holder) state.actorParts.push(holder);
    }
  }
  if (Boolean(knifeAsset) !== Boolean(state.knifeAsset) && state.actions) {
    if (knifeAsset && !state.knifeActions) {
      const animations = state.source.knifeAnimations?.();
      if (animations) {
        state.knifeActions = Object.fromEntries(Object.entries(animations).filter(([, clip]) => clip).map(([name, clip]) => {
          const action = state.mixer.clipAction(clip);
          action.paused = true;
          return [name, action];
        }));
      }
    }
    if (state.knifeActions) {
      for (const key of ['idle', 'run', 'crouch', 'equip']) {
        const standard = state.actions[key], melee = state.knifeActions[key];
        (knifeAsset ? standard : melee)?.stop();
        const next = knifeAsset ? melee : standard;
        if (next) { next.play(); next.paused = true; }
      }
    }
  }
  state.heldAsset = asset;
  state.weaponsVisible = undefined;
  state.knifeAsset = knifeAsset;
  if (state.knife) {
    const holder = asset.actorPrimaryMount?.socket && mountCosmeticPart(state.model, asset.actorPrimaryMount, state.knife);
    if (holder) state.actorParts.push(holder);
    else {
      if (!melee || state.grip) alignHeldGun(state.knife, socket, state.grip);
      socket.add(state.knife);
    }
  }
}

/** With the weapon's own hold (actor-hold.mjs) CS2 puts the weapon's bone right on the socket: moves `gun`, the socket's child, there. */
function seatGun(gun, bone) {
  gun.updateMatrix();
  const seat = new THREE.Matrix4();
  for (let node = bone; node && node !== gun; node = node.parent) {
    node.updateMatrix();
    seat.premultiply(node.matrix);
  }
  gun.matrixAutoUpdate = false;
  gun.matrix.copy(seat).invert();
  gun.matrixWorldNeedsUpdate = true;
}

/**
 * A gun model from the armory is authored in the world-model frame (muzzle along -z, up +y, origin at the grip) while the
 * rig's `ThirdPersonWeaponSocket` faces +x with +z up. The team rig carries its own rifle as `Weapon_weapon` under that
 * socket, posed to match the clips: giving the armory gun the same transform for its own `weapon` bone (the common
 * reference of every CS2 world model) holds it exactly like the rifle, in every clip (ground, air, ladder).
 */
function alignHeldGun(gun, socket, grip = null) {
  const baked = socket.getObjectByName('Weapon_weapon');
  const bone = gun.getObjectByName('weapon');
  if (!baked || !bone) return;
  if (grip) {
    seatGun(gun, bone);
    return;
  }
  gun.updateMatrixWorld(true);
  const held = new THREE.Matrix4();
  for (let node = baked; node && node !== socket; node = node.parent) {
    node.updateMatrix();
    held.premultiply(node.matrix);
  }
  gun.matrixAutoUpdate = false;
  gun.matrix.copy(held).multiply(bone.matrixWorld.clone().invert());
  gun.matrixWorldNeedsUpdate = true;
}
// Three updates every descendant of an invisible Group. Skip the full rig
// when culled, forcing a fresh transform on its first visible frame.
class ActorGroup extends THREE.Group {
  updateMatrixWorld(force) {
    if (!this.visible) {
      this.matrixWorldNeedsUpdate = true;
      return;
    }
    super.updateMatrixWorld(force);
  }
}

function actorModel(color, { botGlow = false } = {}) {
  const actor = new ActorGroup();
  const fallback = new THREE.Group();
  actor.add(fallback);
  const vest = box(fallback, [0.53, 0.62, 0.37], [0, 1.06, 0], color);
  box(fallback, [0.49, 0.19, 0.38], [0, 0.79, 0.012], 0x232b2e);
  box(fallback, [0.28, 0.31, 0.27], [0, 1.57, 0], 0x263134);
  box(fallback, [0.265, 0.086, 0.038], [0, 1.59, -0.147], 0xc3c9ae);
  box(fallback, [0.16, 0.48, 0.17], [-0.332, 1.07, -0.07], color).rotation.x = 0.32;
  box(fallback, [0.16, 0.48, 0.17], [0.332, 1.07, -0.07], color).rotation.x = 0.5;
  const legs = [-0.144, 0.144].map(x => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.70, 0);
    fallback.add(leg);
    box(leg, [0.19, 0.63, 0.19], [0, -0.275, 0], 0x42494a);
    box(leg, [0.19, 0.14, 0.27], [0, -0.63, -0.04], 0x232b2e);
    return leg;
  });
  let fallbackGlow = null;
  if (botGlow) {
    fallback.traverse(node => {
      if (!node.isMesh || !node.material) return;
      node.material.stencilWrite = true;
      node.material.stencilRef = 1;
      node.material.stencilFunc = THREE.AlwaysStencilFunc;
      node.material.stencilFail = THREE.KeepStencilOp;
      node.material.stencilZFail = THREE.KeepStencilOp;
      node.material.stencilZPass = THREE.ReplaceStencilOp;
    });
    fallbackGlow = new THREE.Group();
    fallbackGlow.name = 'FallbackBotGlow';
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xff2b40, side: THREE.BackSide, transparent: true, opacity: 0.82, depthWrite: false,
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
      toneMapped: false,
    });
    const xrayMat = new THREE.MeshBasicMaterial({
      color: 0xff2b40, side: THREE.FrontSide, transparent: true, opacity: 0.42,
      depthTest: true, depthFunc: THREE.GreaterDepth, depthWrite: false,
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.ReplaceStencilOp,
      toneMapped: false,
    });
    const addHalo = (dims, pos) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...dims), glowMat);
      m.position.set(...pos);
      m.renderOrder = 1;
      fallbackGlow.add(m);
      const x = new THREE.Mesh(new THREE.BoxGeometry(...dims), xrayMat);
      x.position.set(...pos);
      x.renderOrder = 20;
      fallbackGlow.add(x);
    };
    addHalo([0.61, 0.70, 0.45], [0, 1.06, 0]);
    addHalo([0.35, 0.38, 0.34], [0, 1.57, 0]);
    fallbackGlow.userData.glowMaterial = glowMat;
    fallbackGlow.userData.xrayMaterial = xrayMat;
    fallback.add(fallbackGlow);
  }
  const weapon = weaponModel(actor, WEAPONS[0]);
  weapon.position.set(0.23, 1.20, -0.22);
  actor.userData = { fallback, fallbackGlow, legs, weapon, vest, prevX: null, prevZ: null, prevTime: null, smoothedSpeed: 0 };
  return actor;
}

function pickDeathAction(actions, zone, botIndex = 0) {
  if (!actions) return null;
  if (zone === 'head') {
    const preferred = botIndex % 2 === 0 ? actions.deathHead : actions.deathHeadAlt;
    return preferred ?? actions.deathHead ?? actions.deathHeadAlt ?? actions.death ?? null;
  }
  if (zone === 'leg') return actions.deathLeg ?? actions.death ?? null;
  return actions.death ?? actions.deathHead ?? null;
}

const _deathQuat = new THREE.Quaternion();
const _deathParentInvQ = new THREE.Quaternion();
const _deathRootQ = new THREE.Quaternion();
const _deathAxis = new THREE.Vector3();

function rotateBoneLocal(bone, ax, ay, az, angle) {
  if (!bone || Math.abs(angle) < 1e-5) return;
  _deathAxis.set(ax, ay, az).normalize();
  _deathQuat.setFromAxisAngle(_deathAxis, angle);
  bone.quaternion.multiply(_deathQuat);
}

function rotateBoneModelSpace(bone, root, ax, ay, az, angle) {
  if (!bone || !bone.parent || Math.abs(angle) < 1e-5) return;
  bone.parent.updateWorldMatrix(true, false);
  root.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_deathParentInvQ).invert();
  root.getWorldQuaternion(_deathRootQ);
  _deathAxis.set(ax, ay, az).applyQuaternion(_deathRootQ).applyQuaternion(_deathParentInvQ).normalize();
  _deathQuat.setFromAxisAngle(_deathAxis, angle);
  bone.quaternion.premultiply(_deathQuat);
}

/**
 * Deterministic procedural ragdoll-style collapse for skinned Source 2 rigs lacking authored death clips.
 * Resets death bones to their clean neutral bind pose before applying time-indexed transforms, then smoothly
 * blends from the alive idle pose over the first 0.12s so there is zero popping, zero frame accumulation,
 * and identical poses when scrubbing replays forward or backward.
 */
function poseProceduralDeath(local, deathAge, zone = 'body', botIndex = 0, captureAlive = false) {
  const b = local.deathBones;
  if (!b?.pelvis) return;

  // Capture the alive stance ONCE on entry to death so multi-frame playback never accumulates transforms,
  // and always reset every death bone to its clean neutral bind pose before computing the pose at `deathAge`.
  const entryBlend = THREE.MathUtils.smoothstep(deathAge, 0, 0.12);
  for (let i = 0; i < b.list.length; i += 1) {
    const entry = b.list[i];
    if (captureAlive) {
      entry.alivePos.copy(entry.bone.position);
      entry.aliveQuat.copy(entry.bone.quaternion);
    }
    entry.bone.position.copy(entry.restPos);
    entry.bone.quaternion.copy(entry.restQuat);
  }

  const t = THREE.MathUtils.clamp(deathAge / BOT_FALL_SECONDS, 0, 1);
  // Punchy CS:GO gravity fall: immediate hit reaction & knee buckle, fast drop hitting the floor at ~0.52s,
  // followed by a subtle damped floor-impact settle bounce.
  const fallLinear = THREE.MathUtils.clamp(t / 0.44, 0, 1);
  const fall = fallLinear * fallLinear * (2.35 - 1.35 * fallLinear);
  const impactT = Math.max(0, t - 0.43);
  const bounce = impactT > 0 ? Math.sin(impactT * Math.PI / 0.20) * Math.exp(-impactT * 11.0) * 0.065 : 0;
  // Immediate arm/elbow fold (never shows a stiff bind A-pose mid-fall), then relaxed flop as body hits ground.
  const limb = THREE.MathUtils.smoothstep(t, 0.0, 0.62);
  const armDrop = 0.35 + 0.65 * limb;
  const kneeBuckle = THREE.MathUtils.smoothstep(t, 0.0, 0.32);
  const jolt = Math.sin(Math.min(1, t / 0.16) * Math.PI);
  const mirror = botIndex % 2 === 0 ? 1 : -1;
  const variant = zone === 'head'
    ? (botIndex % 2 === 0 ? 'headBack' : 'headTwist')
    : zone === 'leg'
      ? 'legSweep'
      : (botIndex % 2 === 0 ? 'bodyForward' : 'bodyBack');

  const pelvis = b.pelvis;
  const startY = b.list[0].restPos.y;
  const root = local.model;

  if (variant === 'headBack') {
    // Headshot snap-back: head whips backward, knees buckle briefly then relax flat on the ground, arms splay wide.
    pelvis.position.y = THREE.MathUtils.lerp(startY, 0.135, fall) + bounce;
    pelvis.position.z -= 0.42 * fall;
    pelvis.position.x += 0.06 * mirror * fall;
    rotateBoneLocal(pelvis, 0, 0, 1, -1.50 * fall - 0.12 * jolt);
    rotateBoneLocal(pelvis, 0, 1, 0, 0.14 * mirror * fall);
    rotateBoneLocal(pelvis, 1, 0, 0, 0.06 * mirror * fall);
    rotateBoneLocal(b.spine1, 0, 0, 1, -0.04 * fall - 0.18 * jolt);
    rotateBoneLocal(b.spine3, 0, 0, 1, 0.05 * fall - 0.20 * jolt);
    rotateBoneLocal(b.neck, 0, 0, 1, -0.18 * limb - 0.52 * jolt);
    rotateBoneLocal(b.head, 1, 0, 0, 0.48 * mirror * limb);
    rotateBoneLocal(b.head, 0, 0, 1, -0.32 * jolt);
    // Natural lifeless legs resting flat on ground (one slightly bent knee tent, other relaxed straight).
    rotateBoneLocal(b.legUpperL, 0, 0, 1, -0.26 * kneeBuckle);
    rotateBoneLocal(b.legUpperL, 1, 0, 0, 0.18 * limb);
    rotateBoneLocal(b.legLowerL, 0, 0, 1, 0.48 * kneeBuckle);
    rotateBoneLocal(b.legUpperR, 0, 0, 1, -0.06 * kneeBuckle);
    rotateBoneLocal(b.legUpperR, 1, 0, 0, -0.22 * limb);
    rotateBoneLocal(b.legLowerR, 0, 0, 1, 0.14 * kneeBuckle);
    rotateBoneModelSpace(b.armUpperL, root, 0, 1, 0, -0.68 * armDrop);
    rotateBoneModelSpace(b.armUpperL, root, 0, 0, 1, -0.35 * armDrop - 0.18 * jolt);
    rotateBoneLocal(b.armLowerL, 0, 0, 1, 0.56 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 1, 0, 0.56 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 0, 1, 0.36 * armDrop + 0.18 * jolt);
    rotateBoneLocal(b.armLowerR, 0, 0, 1, 0.42 * armDrop);
  } else if (variant === 'headTwist') {
    // Twisting headshot collapse: sharp lateral head whip, body rolls back-sideways onto floor.
    pelvis.position.y = THREE.MathUtils.lerp(startY, 0.145, fall) + bounce;
    pelvis.position.z -= 0.32 * fall;
    pelvis.position.x += 0.18 * mirror * fall;
    rotateBoneLocal(pelvis, 0, 0, 1, -1.48 * fall - 0.10 * jolt);
    rotateBoneLocal(pelvis, 0, 1, 0, -0.38 * mirror * fall);
    rotateBoneLocal(pelvis, 1, 0, 0, -0.22 * mirror * fall);
    rotateBoneLocal(b.spine2, 1, 0, 0, 0.20 * mirror * limb);
    rotateBoneLocal(b.spine3, 0, 0, 1, 0.04 * limb - 0.18 * jolt);
    rotateBoneLocal(b.neck, 0, 0, 1, -0.42 * jolt);
    rotateBoneLocal(b.head, 1, 0, 0, -0.56 * mirror * limb - 0.28 * jolt);
    rotateBoneLocal(b.head, 0, 0, 1, -0.10 * limb);
    rotateBoneLocal(b.legUpperL, 0, 0, 1, -0.10 * kneeBuckle);
    rotateBoneLocal(b.legUpperL, 1, 0, 0, 0.16 * limb);
    rotateBoneLocal(b.legLowerL, 0, 0, 1, 0.22 * kneeBuckle);
    rotateBoneLocal(b.legUpperR, 0, 0, 1, -0.34 * kneeBuckle);
    rotateBoneLocal(b.legUpperR, 1, 0, 0, -0.24 * limb);
    rotateBoneLocal(b.legLowerR, 0, 0, 1, 0.62 * kneeBuckle);
    rotateBoneModelSpace(b.armUpperL, root, 0, 1, 0, -0.82 * armDrop);
    rotateBoneModelSpace(b.armUpperL, root, 0, 0, 1, -0.16 * armDrop);
    rotateBoneLocal(b.armLowerL, 0, 0, 1, 0.62 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 1, 0, 0.44 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 0, 1, 0.42 * armDrop);
    rotateBoneLocal(b.armLowerR, 0, 0, 1, 0.48 * armDrop);
  } else if (variant === 'bodyForward') {
    // Chest crumple: hunches forward and drops to knees first, then collapses flat face-down with head turned aside.
    const dropToKnees = THREE.MathUtils.smoothstep(t, 0.0, 0.26);
    const pitchFlat = THREE.MathUtils.smoothstep(t, 0.12, 0.50);
    const flatCurve = pitchFlat * pitchFlat * (2.15 - 1.15 * pitchFlat);
    pelvis.position.y = THREE.MathUtils.lerp(startY, 0.145, Math.max(dropToKnees * 0.45, fall)) + bounce * 0.7;
    pelvis.position.z += 0.36 * flatCurve;
    pelvis.position.x += 0.08 * mirror * flatCurve;
    rotateBoneLocal(pelvis, 0, 0, 1, 1.48 * flatCurve + 0.26 * jolt);
    rotateBoneLocal(pelvis, 0, 1, 0, 0.18 * mirror * flatCurve);
    rotateBoneLocal(b.spine1, 0, 0, 1, 0.24 * jolt - 0.04 * flatCurve);
    rotateBoneLocal(b.spine2, 0, 0, 1, 0.24 * jolt - 0.05 * flatCurve);
    rotateBoneLocal(b.spine3, 0, 0, 1, 0.16 * jolt - 0.03 * flatCurve);
    rotateBoneLocal(b.head, 1, 0, 0, -0.82 * mirror * limb);
    rotateBoneLocal(b.head, 0, 0, 1, 0.24 * jolt - 0.12 * flatCurve);
    const hipFlex = -0.68 * dropToKnees * (1 - flatCurve);
    rotateBoneLocal(b.legUpperL, 0, 0, 1, hipFlex + 0.04 * flatCurve);
    rotateBoneLocal(b.legLowerL, 0, 0, 1, THREE.MathUtils.lerp(1.05 * dropToKnees, 0.18, flatCurve));
    rotateBoneLocal(b.legUpperR, 0, 0, 1, hipFlex * 0.85 + 0.08 * flatCurve);
    rotateBoneLocal(b.legLowerR, 0, 0, 1, THREE.MathUtils.lerp(0.88 * dropToKnees, 0.36, flatCurve));
    rotateBoneModelSpace(b.armUpperL, root, 0, 1, 0, 0.72 * armDrop);
    rotateBoneModelSpace(b.armUpperL, root, 0, 0, 1, -0.22 * armDrop);
    rotateBoneLocal(b.armLowerL, 0, 0, 1, 0.52 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 1, 0, -0.58 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 0, 1, 0.24 * armDrop);
    rotateBoneLocal(b.armLowerR, 0, 0, 1, 0.58 * armDrop);
  } else if (variant === 'legSweep') {
    // Leg shot: knees buckle quickly as hips drop onto the back-side with relaxed bent knees resting low.
    pelvis.position.y = THREE.MathUtils.lerp(startY, 0.14, fall) + bounce;
    pelvis.position.z -= 0.26 * fall;
    rotateBoneLocal(pelvis, 0, 0, 1, -1.48 * fall);
    rotateBoneLocal(pelvis, 0, 1, 0, 0.30 * mirror * fall);
    rotateBoneLocal(b.spine1, 0, 0, 1, 0.04 * limb + 0.18 * jolt);
    rotateBoneLocal(b.spine3, 0, 0, 1, 0.04 * limb + 0.14 * jolt);
    rotateBoneLocal(b.head, 1, 0, 0, 0.44 * mirror * limb);
    // Knees buckle sharply mid-fall then settle down onto the floor.
    const settle = THREE.MathUtils.smoothstep(t, 0.36, 0.78);
    rotateBoneLocal(b.legUpperL, 0, 0, 1, THREE.MathUtils.lerp(-0.62 * kneeBuckle, -0.32, settle));
    rotateBoneLocal(b.legUpperL, 1, 0, 0, 0.25 * limb);
    rotateBoneLocal(b.legLowerL, 0, 0, 1, THREE.MathUtils.lerp(1.02 * kneeBuckle, 0.58, settle));
    rotateBoneLocal(b.legUpperR, 0, 0, 1, THREE.MathUtils.lerp(-0.38 * kneeBuckle, -0.14, settle));
    rotateBoneLocal(b.legUpperR, 1, 0, 0, -0.20 * limb);
    rotateBoneLocal(b.legLowerR, 0, 0, 1, THREE.MathUtils.lerp(0.68 * kneeBuckle, 0.26, settle));
    rotateBoneModelSpace(b.armUpperL, root, 0, 1, 0, -0.52 * armDrop);
    rotateBoneModelSpace(b.armUpperL, root, 0, 0, 1, -0.42 * armDrop);
    rotateBoneLocal(b.armLowerL, 0, 0, 1, 0.44 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 1, 0, 0.68 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 0, 1, 0.32 * armDrop);
    rotateBoneLocal(b.armLowerR, 0, 0, 1, 0.52 * armDrop);
  } else {
    // Body shot back-side stagger fall: torso jolts back-sideways, rolls onto shoulder/back, limbs relax flat.
    pelvis.position.y = THREE.MathUtils.lerp(startY, 0.14, fall) + bounce;
    pelvis.position.z -= 0.36 * fall;
    pelvis.position.x -= 0.14 * mirror * fall;
    rotateBoneLocal(pelvis, 0, 0, 1, -1.48 * fall);
    rotateBoneLocal(pelvis, 0, 1, 0, 0.28 * mirror * fall);
    rotateBoneLocal(pelvis, 1, 0, 0, 0.16 * mirror * fall);
    rotateBoneLocal(b.spine1, 0, 0, 1, 0.12 * jolt - 0.03 * fall);
    rotateBoneLocal(b.spine3, 0, 0, 1, 0.06 * limb);
    rotateBoneLocal(b.head, 1, 0, 0, -0.58 * mirror * limb);
    rotateBoneLocal(b.legUpperL, 0, 0, 1, -0.18 * kneeBuckle);
    rotateBoneLocal(b.legUpperL, 1, 0, 0, 0.18 * limb);
    rotateBoneLocal(b.legLowerL, 0, 0, 1, 0.34 * kneeBuckle);
    rotateBoneLocal(b.legUpperR, 0, 0, 1, -0.32 * kneeBuckle);
    rotateBoneLocal(b.legUpperR, 1, 0, 0, -0.22 * limb);
    rotateBoneLocal(b.legLowerR, 0, 0, 1, 0.56 * kneeBuckle);
    rotateBoneModelSpace(b.armUpperL, root, 0, 1, 0, -0.56 * armDrop);
    rotateBoneModelSpace(b.armUpperL, root, 0, 0, 1, -0.42 * armDrop);
    rotateBoneLocal(b.armLowerL, 0, 0, 1, 0.48 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 1, 0, 0.72 * armDrop);
    rotateBoneModelSpace(b.armUpperR, root, 0, 0, 1, 0.26 * armDrop);
    rotateBoneLocal(b.armLowerR, 0, 0, 1, 0.58 * armDrop);
  }

  // Smoothly blend from the alive stance into the procedural death pose over the first 0.12s.
  if (entryBlend < 1) {
    for (let i = 0; i < b.list.length; i += 1) {
      const entry = b.list[i];
      entry.bone.position.lerpVectors(entry.alivePos, entry.bone.position, entryBlend);
      entry.bone.quaternion.slerpQuaternions(entry.aliveQuat, entry.bone.quaternion, entryBlend);
    }
  }
}

// Single-knife body poses aim the left weapon target ahead of the palm; the dual blade keeps its authored orientation.
function followLeftPalm(local) {
  if (!local.offhand || !local.leftPalm) return;
  const socket = local.offhandSocket;
  local.leftPalm.getWorldPosition(socket.position);
  socket.parent.updateWorldMatrix(true, false);
  socket.parent.worldToLocal(socket.position);
}

/**
 * CS2 team rigs: `extra.anim` carries the gait data (ground grid, air, ladder; absent -> forward motion at `speed`),
 * `extra.death` the victim data { elapsed (real seconds since the kill), zone, crouched, index, bulletYaw, anim (gait data of the last
 * living tick) } of a dead actor, `extra.world` the boxes its corpse falls onto.
 */
function setActorWeaponsVisible(local, visible) {
  if (local.weaponsVisible === visible) return;
  local.weaponsVisible = visible;
  const model = local?.model;
  if (!model) return;
  model.traverse(object => {
    if (!object.isMesh) return;
    const weapon = /weapon|rifle|pistol|smg|sniper/i.test(object.name) ||
      /weapon|rifle|pistol|smg|sniper/i.test(object.parent?.name ?? '');
    if (!weapon) return;
    if (visible) {
      if (object.userData.deadWeaponVisible !== undefined) {
        object.visible = object.userData.deadWeaponVisible;
        delete object.userData.deadWeaponVisible;
      }
    } else if (object.userData.deadWeaponVisible === undefined) {
      object.userData.deadWeaponVisible = object.visible;
      object.visible = false;
    }
  });
}

// CS2 aims the third-person body with code, not clips: the view pitch bends the spine around the body's right axis, and the
// weapon bone (wpnPivot, which hangs off root_motion rather than the hand) moves with the right hand so the gun stays gripped.
const AIM_SPINE = [['spine_0', 0.15], ['spine_1', 0.25], ['spine_2', 0.3], ['spine_3', 0.3]];
const _aimAxis = new THREE.Vector3();
const _aimLocalAxis = new THREE.Vector3();
const _aimParentQ = new THREE.Quaternion();
const _aimQ = new THREE.Quaternion();
const _aimHandBefore = new THREE.Matrix4();
const _aimDelta = new THREE.Matrix4();
const _aimPivot = new THREE.Matrix4();

function aimRig(local) {
  const key = 'aim';
  if (local[key] !== undefined) return local[key];
  const chain = AIM_SPINE;
  const bones = chain.map(([name]) => local.model.getObjectByName(name));
  const hand = local.model.getObjectByName('hand_R');
  const pivot = local.grip ? null : local.weaponSocket?.parent ?? null; // a rig with grip bones snaps the gun to the hand afterwards
  local[key] = bones.every(Boolean) && hand ? {
    chain, bones, hand, pivot,
    // What the mixer last wrote, put back before it runs: it skips bones whose blended value did not change.
    saved: null, quats: bones.map(() => new THREE.Quaternion()), pivotPos: new THREE.Vector3(), pivotQuat: new THREE.Quaternion(),
  } : null;
  return local[key];
}

/** Undoes last frame's aim bend so an unchanged mixer frame does not stack bends. */
function restoreCs2Aim(local) {
  restoreLeftHand(local.grip);
  const { aim } = local;
  if (!aim?.saved) return;
  aim.bones.forEach((bone, i) => bone.quaternion.copy(aim.quats[i]));
  if (aim.pivot) { aim.pivot.position.copy(aim.pivotPos); aim.pivot.quaternion.copy(aim.pivotQuat); }
  aim.saved = false;
}

function applyCs2Aim(actor, local, pose) {
  const pitch = Math.max(-1.45, Math.min(1.45, pose.pitch ?? 0));
  if (Math.abs(pitch) < 1e-4) return;
  const aim = aimRig(local);
  if (!aim) return;
  aim.bones.forEach((bone, i) => aim.quats[i].copy(bone.quaternion));
  if (aim.pivot) { aim.pivotPos.copy(aim.pivot.position); aim.pivotQuat.copy(aim.pivot.quaternion); }
  aim.saved = true;
  // Only the right hand's chain and the gun pivot's are read here; the frame's render updates the rest of the rig.
  aim.hand.updateWorldMatrix(true, false);
  aim.pivot?.updateWorldMatrix(true, false);
  _aimHandBefore.copy(aim.hand.matrixWorld);
  // Turning forward (-sin yaw, 0, -cos yaw) toward up is a positive turn about forward x up = (cos yaw, 0, -sin yaw).
  _aimAxis.set(Math.cos(pose.yaw), 0, -Math.sin(pose.yaw));
  aim.chain.forEach(([, share], i) => {
    const bone = aim.bones[i];
    // A turn about a fixed world axis leaves that axis in place, so every bone's parent frame can be read before the bend.
    bone.parent.getWorldQuaternion(_aimParentQ);
    _aimLocalAxis.copy(_aimAxis).applyQuaternion(_aimParentQ.invert());
    bone.quaternion.premultiply(_aimQ.setFromAxisAngle(_aimLocalAxis, pitch * share));
  });
  aim.hand.updateWorldMatrix(true, false);
  if (aim.pivot) {
    _aimDelta.copy(aim.hand.matrixWorld).multiply(_aimHandBefore.invert());
    _aimPivot.copy(aim.pivot.parent.matrixWorld).invert().multiply(_aimDelta).multiply(aim.pivot.matrixWorld);
    _aimPivot.decompose(aim.pivot.position, aim.pivot.quaternion, _aimLocalAxis);
    aim.pivot.updateWorldMatrix(false, false);
  }
}

function poseCs2Actor(actor, local, pose, stance, swing, speed, extra) {
  const rig = local.cs2;
  restoreCs2Aim(local);
  // The held weapon picks the CS2 stance the body moves in and adds its own hold on top.
  const category = WEAPONS[local.heldSlot]?.category;
  rig.stance = local.knifeAsset ? 'knife' : local.grip ? holdStance(category) : 'rifle';
  if (local.holdSlot !== local.heldSlot || local.holdGun !== local.knife) {
    local.holdSlot = local.heldSlot;
    local.holdGun = local.knife;
    rig.hold = local.grip ? holdClipNames(local.source.animations, local.heldSlot) : null;
    local.pieces = rig.hold && local.knife ? weaponPieces(local.knife, local.source.animations[rig.hold.stand]) : null;
  }
  const death = extra?.death;
  if (local.weaponSocket) local.weaponSocket.visible = !death;
  setActorWeaponsVisible(local, !death);
  if (death) {
    // The corpse is a ragdoll that starts from the pose of the last living moment; the actor itself stays where it died.
    death.yaw = pose.yaw;
    death.x = pose.x; death.y = pose.y; death.z = pose.z;
    actor.rotation.set(0, pose.yaw, 0);
    const posed = poseRagdoll(local, death, extra.world, anim => {
      poseCs2Alive(rig, anim ?? syntheticAnim(local.synthAnim ??= {}, 0, death.crouched ? 1 : 0, 0));
    });
    if (posed) rig.invalidate(); // the bones now hold the ragdoll: the mixer must rewrite them when the actor lives again
    else if (posed === null) {
      // A rig without the full skeleton cannot ragdoll: it keeps its pose and tips over.
      poseCs2Alive(rig, death.anim ?? syntheticAnim(local.synthAnim ??= {}, 0, death.crouched ? 1 : 0, 0));
      const fall = THREE.MathUtils.smoothstep(death.elapsed, 0, 0.55);
      actor.rotation.set(fall * Math.PI / 2, pose.yaw, 0, 'YXZ');
      actor.position.y = pose.y + fall * 0.19;
    }
    return;
  }
  local.ragdoll = null;
  poseCs2Alive(rig, extra?.anim ?? syntheticAnim(local.synthAnim ??= {}, speed, stance, swing));
  actor.rotation.set(0, pose.yaw, 0);
  const drawing = poseActorDraw(local, pose, extra?.anim?.crouch ?? stance);
  applyCs2Aim(actor, local, pose);
  if (!local.grip && local.knife) local.knife.matrixWorldNeedsUpdate = true; // see snapWeapon
  if (local.grip) {
    snapWeapon(local.grip);
    // Both hands belong on a gun; a knife or a grenade leaves the left hand free, and a deploy moves it itself.
    if (local.pieces) followPieces(local.grip, local.pieces);
    else if (rig.stance !== 'knife') reachLeftHand(local.grip, 1 - drawing);
  }
  followLeftPalm(local);
}

/**
 * The CS2 third-person deploy of the held weapon over the upper body while `pose.equipAge` (seconds since the switch) is
 * inside the clip. Returns the weight of the clip. The bones then hold more than the mixer wrote, so the rig rewrites
 * them all on its next commit.
 */
function poseActorDraw(local, pose, stance) {
  // An older rig (no grips) has no hold to bring the gun back into the hand on a ladder: there it keeps the climb's own arms.
  const age = pose.equipInterrupted || (!local.grip && pose.anim?.ladder) ? NaN : pose.equipAge;
  if (!(age >= 0 && age < 3)) return 0;
  const animations = local.source.animations;
  const slot = Number.isInteger(pose.weapon) ? pose.weapon : 0;
  if (local.drawSlot !== slot) {
    local.drawSlot = slot;
    local.drawNames = drawClipNames(animations, slot, WEAPONS[slot]?.category);
  }
  const weight = local.drawNames ? poseDraw(local.drawState ??= {}, local.model, animations, local.drawNames, age, stance) : 0;
  if (weight > 0) local.cs2.invalidate();
  return weight;
}

function poseActor(actor, pose, swing, speed, extra) {
  const { x, y, z, yaw, pitch = 0, crouched = false } = pose;
  actor.position.set(x, y, z);
  actor.rotation.y = yaw;
  const stance = pose.stanceBlend ?? Number(crouched);
  const local = actor.userData.localActor;
  if (local) {
    const locomotion = (local.knifeAsset && local.knifeActions) || local.actions;
    actor.scale.y = locomotion?.crouch ? 1 : 1 - stance * 0.24;
    if (local.cs2) return poseCs2Actor(actor, local, pose, stance, swing, speed, extra);
    if (pose.botDeathAge != null && local.deathAge === pose.botDeathAge && local.deathZone === pose.botDeathZone) return;
    local.deathAge = pose.botDeathAge;
    local.deathZone = pose.botDeathZone;
    if (local.weaponSocket) local.weaponSocket.visible = pose.botDeathAge == null;
    if (local.actions?.idle && local.mixer) {
      const { idle, run, crouch, equip } = locomotion;
      const allDeaths = [local.actions.death, local.actions.deathHead, local.actions.deathHeadAlt, local.actions.deathLeg].filter(Boolean);
      const chosenDeath = pose.botDeathAge != null ? pickDeathAction(local.actions, pose.botDeathZone, pose.botIndex) : null;
      const proceduralDeath = pose.botDeathAge != null && !chosenDeath && Boolean(local.deathBones?.pelvis);
      const falling = Boolean(chosenDeath) || proceduralDeath;
      const deathWeight = chosenDeath ? THREE.MathUtils.smoothstep(pose.botDeathAge, 0, 0.08) : 0;
      for (const action of allDeaths) {
        if (action === chosenDeath) {
          action.play();
          action.time = Math.min(1, pose.botDeathAge / BOT_FALL_SECONDS) * action.getClip().duration;
          action.setEffectiveWeight(deathWeight);
        } else if (action.isScheduled()) {
          action.stop();
          action.paused = true;
        }
      }
      idle.time = proceduralDeath ? 0 : swing % Math.max(0.01, idle.getClip().duration);
      const crouchWeight = crouch && !proceduralDeath ? stance * (1 - deathWeight) : 0;
      if (crouch) {
        crouch.time = swing % Math.max(0.01, crouch.getClip().duration);
        crouch.setEffectiveWeight(crouchWeight);
      }
      const nativeDuration = local.knifeAsset?.firstPerson?.animations?.find(clip => clip.name === 'equip')?.duration;
      const equipDuration = pose.quickEquip && nativeDuration ? weaponEquipSeconds(FIREFLY_SLOT, nativeDuration) : nativeDuration;
      const drawing = equip && !proceduralDeath && pose.equipAge >= 0 && pose.equipAge < (equipDuration ?? equip.getClip().duration) && !pose.equipInterrupted;
      if (equip) {
        equip.time = drawing ? pose.equipAge * equip.getClip().duration / (equipDuration ?? equip.getClip().duration) : 0;
        equip.setEffectiveWeight(drawing ? 1 : 0);
      }
      const moveWeight = run && !falling && !drawing ? THREE.MathUtils.clamp(speed / 3.4, 0, 1) : 0;
      const fullBodyRun = local.source.native || local.knifeActions === locomotion;
      idle.setEffectiveWeight(drawing ? 0 : proceduralDeath ? 1 : (1 - deathWeight - crouchWeight) * (fullBodyRun ? 1 - moveWeight : 1));
      if (run) {
        run.time = (swing * 1.15) % Math.max(0.01, run.getClip().duration);
        run.setEffectiveWeight(moveWeight * (1 - crouchWeight));
      }
      if (!proceduralDeath && local.inProceduralDeath && local.deathBones) {
        // Restore bind pose and nudge idle time so Three.js PropertyMixer re-applies every track cleanly on respawn/scrub.
        for (const entry of local.deathBones.list) {
          entry.bone.position.copy(entry.restPos);
          entry.bone.quaternion.copy(entry.restQuat);
        }
        idle.time = (idle.time + 1e-4) % Math.max(0.01, idle.getClip().duration);
        local.inProceduralDeath = false;
      }
      local.mixer.update(0);
      if (proceduralDeath) {
        const entering = !local.inProceduralDeath;
        local.inProceduralDeath = true;
        poseProceduralDeath(local, pose.botDeathAge, pose.botDeathZone, pose.botIndex, entering);
      }
      followLeftPalm(local);
    } else {
      const bob = Math.abs(Math.sin(swing * 8)) * 0.025 * THREE.MathUtils.clamp(speed / 3.5, 0, 1);
      local.model.position.y = bob;
    }
    return;
  }

  actor.scale.y = 1 - stance * 0.32;
  const stride = Math.sin(swing * 10) * Math.min(0.51, speed * 0.115);
  actor.userData.legs[0].rotation.x = stride;
  actor.userData.legs[1].rotation.x = -stride;
  actor.userData.weapon.rotation.x = pitch;
  poseWeapon(actor.userData.weapon, pose, swing);
}

function localOffset(value) {
  return Number.isFinite(value) ? THREE.MathUtils.clamp(value, -viewmodelOffsetLimit, viewmodelOffsetLimit) : 0;
}

// World draws from one spot before a still image of it is taken: occlusion culling settles over a few frames.
const STILL_AFTER_FRAMES = 12;

/**
 * Shows an image of the world while the camera and everything in it stand still, instead of drawing it again. `pipeline` is
 * the frame pipeline when the frame is drawn into its surface, which copies the image out; other renderers copy the canvas.
 */
function createStillView() {
  const scene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    uniforms: { image: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'uniform sampler2D image; void main() { gl_FragColor = texelFetch(image, ivec2(gl_FragCoord.xy), 0); }',
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  const screenCamera = new THREE.Camera();
  const position = new THREE.Vector3();
  const rotation = new THREE.Euler();
  let sourceRenderer;
  let sourceInfo;
  // The image: a colour target of the pipeline's surface, or a copy of the canvas.
  let target;
  let texture;
  let width, height, fov, far;
  let ready = false;
  let still = false;
  let stillFrames = 0;

  function capture(renderer, pipeline) {
    if (pipeline) {
      const surface = renderer.getRenderTarget();
      if (!target || target.width !== surface.width || target.height !== surface.height) {
        target?.dispose();
        target = imageTarget(renderer, surface.width, surface.height);
      }
      pipeline.capture(renderer, target);
      material.uniforms.image.value = target.texture;
      return;
    }
    if (!texture || texture.image.width !== width || texture.image.height !== height) {
      texture?.dispose();
      texture = new THREE.FramebufferTexture(width, height);
    }
    material.uniforms.image.value = texture;
    renderer.copyFramebufferToTexture(texture);
  }

  function draw(renderer, world, camera, canReuse, pipeline = null) {
    // The part of the surface being drawn: a change of the dynamic resolution makes the image useless.
    const surface = pipeline ? renderer.getRenderTarget().viewport : null;
    const drawnWidth = surface ? surface.z : renderer.domElement.width;
    const drawnHeight = surface ? surface.w : renderer.domElement.height;
    const stationary = canReuse && still && sourceRenderer === renderer && sourceInfo === renderer.info &&
      width === drawnWidth && height === drawnHeight && fov === camera.fov && far === camera.far &&
      position.equals(camera.position) && rotation.equals(camera.rotation);
    if (stationary && ready) {
      renderer.render(scene, screenCamera);
      return false;
    }

    renderer.render(world, camera);
    ready = false;
    stillFrames = stationary ? stillFrames + 1 : 0;
    if (stationary && (!pipeline || stillFrames >= STILL_AFTER_FRAMES)) {
      capture(renderer, pipeline);
      ready = true;
    }
    still = canReuse;
    if (canReuse) {
      sourceRenderer = renderer;
      sourceInfo = renderer.info;
      width = drawnWidth;
      height = drawnHeight;
      fov = camera.fov;
      far = camera.far;
      position.copy(camera.position);
      rotation.copy(camera.rotation);
    }
    return true;
  }
  return { draw, invalidate() { still = false; }, passes: () => [{ scene, camera: screenCamera, screen: true }], dispose() {
    texture?.dispose();
    target?.dispose();
    quad.geometry.dispose();
    material.dispose();
  } };
}

function createScopeView() {
  const scene = new THREE.Scene();
  scene.name = 'OperatorScope';
  const camera = new THREE.Camera();
  // The game's scope ring and lens dirt, from this computer's game files. Without them the shader draws a plain ring.
  const scopeCircle = typeof document === 'undefined'
    ? new THREE.Texture()
    : new THREE.TextureLoader().load('assets/scope/circle.png');
  const scopeLens = typeof document === 'undefined'
    ? new THREE.Texture()
    : new THREE.TextureLoader().load('assets/scope/lens.jpg');
  for (const texture of [scopeCircle, scopeLens]) {
    texture.colorSpace = THREE.NoColorSpace;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
  }
  const material = new THREE.ShaderMaterial({
    uniforms: { aspect: { value: 1 }, steady: { value: 0 }, csgo: { value: 0 }, blur: { value: 0 },
      scopeCircle: { value: scopeCircle }, scopeLens: { value: scopeLens }, scopeReady: { value: 0 } },
    transparent: true, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `uniform float aspect, steady, csgo, blur, scopeReady;
      uniform sampler2D scopeCircle, scopeLens;
      varying vec2 screenUv;
      void main() {
        vec2 p = (screenUv - 0.5) * vec2(aspect, 1.0);
        float radius = length(p);
        vec2 stroke = abs(p);
        if (csgo > 0.5) {
          // CS2's own HUD scope ring and lens dirt, plus the thin edge-to-edge crosshairs with movement blur.
          float procedural = smoothstep(0.488, 0.497, radius);
          vec2 circleUv = p + 0.5;
          float aperture = scopeReady > 0.5 ? clamp(texture2D(scopeCircle, circleUv).a * 1.35, 0.0, 1.0) : procedural;
          float inside = 1.0 - smoothstep(0.44, 0.5, radius);
          float rimVignette = smoothstep(0.35, 0.492, radius) * 0.30;
          // blur is half the band in screen heights, as far as the weapon's random error reaches at this zoom. The
          // lines spread into a soft band that fades as it widens, so a wide smear stays a gray haze over the view.
          float blurWidth = max(blur, 0.00075);
          float coreWidth = mix(0.00055, 0.0026, smoothstep(0.0, 0.04, blur));
          vec2 falloff = clamp((stroke - coreWidth) / blurWidth, 0.0, 1.0);
          vec2 band = (1.0 - falloff) * (1.0 - falloff);
          float strength = 0.98 * clamp(pow(0.0016 / (coreWidth + blurWidth), 0.42), 0.2, 1.0);
          float lineAlpha = max(band.x, band.y) * strength;
          float alpha = clamp(max(aperture, max(rimVignette, lineAlpha)), 0.0, 1.0);
          vec3 lens = texture2D(scopeLens, circleUv).rgb;
          gl_FragColor = vec4(lens * 0.85 * inside, max(alpha, inside * 0.14));
          return;
        }
        float aperture = smoothstep(0.421, 0.426, radius);
        float reticle = (1.0 - smoothstep(0.00062, 0.00125, min(stroke.x, stroke.y))) *
          smoothstep(0.003, 0.0045, max(stroke.x, stroke.y));
        float center = 1.0 - smoothstep(0.0011, 0.00245, radius);
        vec3 dark = vec3(0.006, 0.008, 0.009);
        vec3 dotColor = mix(dark, vec3(0.85, 0.19, 0.13), steady);
        gl_FragColor = vec4(mix(dark, dotColor, center), max(max(aperture, reticle), center));
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  function draw(renderer, aspect, steady, { csgo = false, blur = 0 } = {}) {
    material.uniforms.aspect.value = aspect;
    material.uniforms.steady.value = Number(steady);
    material.uniforms.csgo.value = csgo ? 1 : 0;
    material.uniforms.blur.value = blur;
    material.uniforms.scopeReady.value = scopeCircle.image && scopeLens.image ? 1 : 0;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try { renderer.render(scene, camera); } finally { renderer.autoClear = autoClear; }
  }
  // The overlay is its own scene, so the map's warm-up misses it: compile it and upload its two images before the first
  // scope does. Call with the target the warm-up draws into bound, so the program matches the screen's.
  function warm(renderer) {
    return renderer.compileAsync(scene, camera).then(() => {
      for (const texture of [scopeCircle, scopeLens]) if (texture.image) renderer.initTexture(texture);
    });
  }
  return { draw, warm, dispose() {
    mesh.geometry.dispose();
    scopeCircle.dispose();
    scopeLens.dispose();
    material.dispose();
  } };
}

/**
 * The canvas only ever receives a finished image (frame-pipeline.mjs), so it has no antialiasing, depth or stencil of its
 * own: a 4x canvas costs 118 MB at 1440p and a second full-screen resolve every frame.
 */
export function createRenderer(canvas, pixelRatio = 1) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false,
    powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.17;
  return renderer;
}

/** Fills a victim record for the corpse ragdoll (the same scratch object is reused every frame); `anim` is the gait data of the last living moment. */
// The drawn take's ragdoll physics (ragdoll-tuning.mjs, editor World page), set at the start of every draw.
let activeRagdollTuning;
let activeRagdollSource = null;
function useRagdollTuning(raw) {
  if (raw === activeRagdollSource) return;
  activeRagdollSource = raw ?? null;
  activeRagdollTuning = normalizeRagdollTuning(raw);
}

function fillDeath(out, elapsed, zone, crouched, index, bulletYaw, anim, bulletPitch, hitPoint) {
  out.hitPoint = hitPoint ?? null;
  // `speed` plays the fall slower or faster; a long-dead corpse stays settled.
  const speed = activeRagdollTuning?.speed ?? 1;
  out.elapsed = speed !== 1 && elapsed < LONG_DEAD_SECONDS ? elapsed * speed : elapsed;
  out.tuning = activeRagdollTuning;
  out.zone = zone ?? 'body';
  out.crouched = Boolean(crouched);
  out.index = index;
  out.bulletPitch = bulletPitch ?? 0;
  out.bulletYaw = Number.isFinite(bulletYaw) ? bulletYaw : NaN;
  out.anim = anim ?? null;
  return out;
}

/**
 * Gait data for a LIVE bot (replays carry precomputed `botAnim`): a per-bot tracker stepped once per draw from the
 * bot's one-tick velocity (`botVelocities`) or, without it, from its position change, with the crouch bit of `botCrouch`.
 */
function liveBotAnim(ud, pose, index, row, time) {
  const tracker = ud.gait ??= createGaitTracker();
  const sample = ud.gaitSample ??= {};
  const known = ud.gaitTime != null;
  const dt = known ? time - ud.gaitTime : 0;
  const step = dt > 1e-6 && dt < 0.5 ? dt : 0;
  const moved = known ? Math.hypot(row[0] - ud.gaitX, row[2] - ud.gaitZ) : 0;
  // A respawn / new round moves the bot instantly: no speed, and the tracker restarts.
  const teleport = !known || dt < 0 || dt >= 0.5 || moved >= 3.5;
  const velocity = pose.botVelocities?.[index];
  if (teleport || pose.practiceBots) sample.vx = sample.vz = 0;
  else if (velocity) {
    const fast = Math.hypot(velocity[0], velocity[1]) > 8;
    sample.vx = fast ? 0 : velocity[0];
    sample.vz = fast ? 0 : velocity[1];
  } else if (step > 0) {
    const blend = -Math.expm1(-step / 0.055);
    sample.vx = (sample.vx ?? 0) + ((row[0] - ud.gaitX) / step - (sample.vx ?? 0)) * blend;
    sample.vz = (sample.vz ?? 0) + ((row[2] - ud.gaitZ) / step - (sample.vz ?? 0)) * blend;
  }
  sample.yaw = row[3];
  sample.y = row[1];
  sample.crouched = ((pose.botCrouch ?? 0) >> index & 1) === 1;
  sample.teleport = teleport;
  ud.gaitTime = time;
  ud.gaitX = row[0];
  ud.gaitZ = row[2];
  return tracker.step(sample, step, ud.gaitAnim ??= {});
}

// The map sun's authored placement: where it and its target stand, its shadow box and softness, its angles, and the
// map's own procedural sky (local-scene.mjs addImportedAtmosphere) whose glow follows it.
function recordMapSun(light) {
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  const toSun = light.getWorldPosition(new THREE.Vector3()).sub(light.target.getWorldPosition(new THREE.Vector3()));
  const camera = light.shadow?.camera;
  let bounds = light.userData.shadowBounds?.isBox3 ? light.userData.shadowBounds.clone() : null;
  if (!bounds && camera?.isOrthographicCamera) {
    // Without a recorded box, the ground the map's shadow camera covers: its frustum, flattened to its middle depth.
    light.shadow.updateMatrices(light);
    bounds = new THREE.Box3();
    const middle = -(camera.near + camera.far) / 2, depth = (camera.far - camera.near) / 4;
    for (let i = 0; i < 8; i += 1) {
      const corner = new THREE.Vector3(i & 1 ? camera.right : camera.left, i & 2 ? camera.top : camera.bottom, middle + (i & 4 ? depth : -depth));
      bounds.expandByPoint(corner.applyMatrix4(camera.matrixWorld));
    }
  }
  bounds ??= new THREE.Box3().setFromCenterAndSize(light.target.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(90, 90, 90));
  const skies = [];
  let root = light;
  while (root.parent) root = root.parent;
  root.traverse(node => {
    const uniforms = node.material?.uniforms;
    if (node.name === 'Daylight sky' && uniforms?.sunDirection?.value?.isVector3) skies.push({ uniforms, direction: uniforms.sunDirection.value.clone() });
  });
  return {
    position: light.position.clone(), target: light.target.position.clone(), bounds, skies,
    radius: light.shadow?.radius ?? 1,
    camera: camera && { left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom, near: camera.near, far: camera.far },
    ...sunAngles(toSun),
  };
}

function restoreMapSun(light, authored) {
  light.position.copy(authored.position);
  light.target.position.copy(authored.target);
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  const camera = light.shadow?.camera;
  if (camera && authored.camera) {
    Object.assign(camera, authored.camera);
    camera.updateProjectionMatrix();
    light.shadow.updateMatrices(light);
  }
}

// Yields to the browser event loop without Windows Chromium's 4-15.6 ms nested setTimeout(..., 0) clamp.
function yieldMacrotask() {
  if (typeof MessageChannel === 'undefined') return new Promise(resolve => setTimeout(resolve, 0));
  return new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
    channel.port2.postMessage(null);
  });
}

// Tracks shared CS2 weapon assets already warmed on a renderer so switching between CS2 maps skips re-warming.
const sharedWarmedHotbar = new WeakMap();
// Pins compiled WebGLPrograms across CS2 map switches (~1-2 MB total, capped) so switching between CS2 maps
// reuses already-compiled D3D11/ANGLE PBR+lightmap shaders instead of recompiling 70-100 shaders on every load.
const pinnedPrograms = new WeakSet();
const MAX_PINNED_PROGRAMS = 240;
let ragdollWarmed = false;

function pinCompiledPrograms(renderer) {
  const list = renderer?.info?.programs;
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length && i < MAX_PINNED_PROGRAMS; i += 1) {
    const program = list[i];
    if (!program || pinnedPrograms.has(program)) continue;
    if (typeof program.usedTimes === 'number') {
      program.usedTimes += 1;
      pinnedPrograms.add(program);
    }
  }
}

export function createView(scene, map, { localWeapons = new Map(), localPlayers = new Map(), gloveStyles = {}, onWeaponsUploaded, onPicturesLoaded } = {}) {
  let gloves = { ct: gloveStyleId(gloveStyles.ct), t: gloveStyleId(gloveStyles.t) };
  const gloveFor = team => gloves[team === 'ct' ? 'ct' : 't'] ?? 'default';
  const gloveRigFor = team => gloveRigForMap(map, gloveFor(team), team);
  const sleeveFor = team => sleeveForStyle(map, gloveFor(team), team);
  const weaponAt = (slot, recorded) => map.weapons?.get(slot) ?? (slot >= P250_SLOT ? undefined : recorded ?? localWeapons.get(slot));
  /** Puts what `pose` holds in the hands of the runner's body, which stance and hold follow. */
  const holdRunnerWeapon = pose => {
    const melee = Boolean(WEAPONS[pose.weapon]?.melee);
    // A rig with weapon holds takes the exact gun for the first two slots as well, with its finish; else the rig's own rifle stands in.
    const useArmoryAsset = melee || pose.weapon >= P250_SLOT || Boolean(playerModel.userData.localActor.grip && map.weapons?.get(pose.weapon));
    setActorHeldWeapon(playerModel, useArmoryAsset ? weaponAt(pose.weapon, pose.weaponAsset) : undefined, melee, pose.weapon);
  };
  /** A pistol round puts the team pistol in every bot's hand; other rounds keep the rig's own rifle. Returns the pistol, if any. */
  const holdBotWeapon = (model, pose) => {
    const gun = Number.isInteger(pose.botWeapon) ? weaponAt(pose.botWeapon) : undefined;
    setActorHeldWeapon(model, gun, false, pose.botWeapon);
    return gun;
  };
  const counterStrike = isCounterStrikeMap(map);
  // Before the rigs join: their materials are patched as they do.
  if (scene.userData.csToneMapping) shadeWithSun();
  useProbeLight(scene.userData.worldProbes);
  const worldFov = counterStrike ? counterStrikePovFov : povFov;
  // Weather records the map's meshes as shelter, so it is made before anything else joins the scene.
  const weather = createWeather(scene);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.027, 450);
  scene.add(camera);
  const grenadeModels = new Map();
  const stillView = scene.userData.staticScenery ? createStillView() : null;
  let lastSceneExposure;
  // The map's drifting dust and haze cards (cs-effects.mjs) and CS:GO's water and beach foam (cs-source1.mjs): while one is on
  // screen the world never stands still.
  const driftingCards = [];
  if (stillView) scene.traverse(node => {
    if (node.isMesh && [node.material].flat().some(material => material?.userData.csEffect?.masks || material?.userData.csMirror || material?.userData.csFoam)) driftingCards.push(node);
  });
  // A kept image of the world lacks the marks whose pictures arrive now.
  const picturesLoaded = () => { stillView?.invalidate(); onPicturesLoaded?.(); };
  const routePreview = createRoutePreview(scene);
  const cameraPathPreview = createCameraPathPreview(scene);
  // Smoke, fire, explosions and flashes (utility-fx.mjs). `showAll` undoes this frame's culling for a picture from elsewhere.
  const utilityFx = createUtilityFx({ map, scene, sun: () => sunLight, loaded: picturesLoaded });
  const showAll = () => staticVisibility?.restore();
  let motionBlur;
  // The editor's World page can swap the map's sky for a procedural one (custom-sky.mjs); made on first use.
  let editorSky;
  const mapSkies = [];
  let depthOfField;
  let botEsp;
  let viewPasses;
  let gradePass;
  // The last pass without a grade: the map's LUT, or a plain copy.
  let lutPass;
  let plainPass;
  const csLut = scene.userData.csToneMapping?.lut;
  let look = DEFAULT_LOOK;
  const lastCamera = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 };
  // What a zoom on a kill makes of the lens in this frame. A camera that starts from the picture gets the lens without it.
  let punch = 1;
  const cameraEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scopeView = createScopeView();
  const scopeBlur = createScopeBlur();
  const viewmodelScene = new THREE.Scene();
  viewmodelScene.name = 'FirstPersonViewmodels';
  const viewmodelCamera = new THREE.PerspectiveCamera(defaultViewmodelFov, 1, viewmodelNear, 10);
  viewmodelScene.add(viewmodelCamera);
  // Bullet marks, debris, tracers, casings, barrel smoke and blood (impact-fx.mjs).
  const impactFx = createImpactFx(scene, { map, viewmodelScene, weaponName: slot => weaponFor(map, slot)?.name, loaded: picturesLoaded });
  const weaponRack = new THREE.Group();
  const viewWeapons = WEAPONS.map(definition => weaponModel(weaponRack, definition, true));
  const warmedHotbar = map.sharedNativeAssets ? sharedWarmedHotbar : new WeakMap();
  let held;
  const viewmodelFill = new THREE.AmbientLight(0xffffff, 1.4);
  const viewmodelKey = new THREE.DirectionalLight(0xffffff, 2.0);
  viewmodelKey.position.set(0, 0, 1);
  viewmodelScene.add(viewmodelFill, viewmodelKey, viewmodelKey.target);
  const sceneFill = counterStrike && scene.children.find(object => object.isHemisphereLight);
  const viewmodelHemisphere = sceneFill && new THREE.HemisphereLight(sceneFill.color, sceneFill.groundColor, sceneFill.intensity * 0.75);
  if (viewmodelHemisphere) {
    viewmodelScene.add(viewmodelHemisphere);
    viewmodelFill.visible = false;
  }
  const inverseViewRotation = new THREE.Quaternion();
  const lightTarget = new THREE.Vector3();
  let sceneKey;
  let dynamicShadows = false;
  const staticShadows = [];
  scene.traverse(object => {
    if (object.shadow?.autoUpdate === false) staticShadows.push(object.shadow);
    else if (object.castShadow && object.shadow) dynamicShadows = true;
    if (counterStrike && object.isDirectionalLight && object.castShadow) sceneKey ??= object;
  });
  // The map's sun, which the World page can move (sun-placement.mjs). Its authored placement is kept to go back to.
  let sunLight = sceneKey;
  if (!sunLight) scene.traverse(object => { if (!sunLight && object.isDirectionalLight && object.castShadow) sunLight = object; });
  const mapSun = sunLight && recordMapSun(sunLight);
  let sunState = '';
  let sunRelit = false;
  // A moved sun whose static shadow maps have not been drawn again yet, and when they last were (performance.now()).
  let sunShadowStale = false;
  let sunShadowDrawnAt = -Infinity;
  const sunShadowDue = () => sunShadowStale && performance.now() - sunShadowDrawnAt >= SUN_SHADOW_PREVIEW_MS;
  const mapSunIntensity = sunLight?.intensity > 0 ? sunLight.intensity : 1;
  // The frame pipeline (frame-pipeline.mjs) every frame is drawn through, handed over by the app with its settings; a view
  // drawn without one makes its own.
  let framePipeline = null;
  let ownPipeline = null;
  // The app's pipeline and the camera monitor's (camera-monitor.mjs): each is hooked once.
  const hookedPipelines = new WeakSet();
  let frameSettings = FRAME_DEFAULTS;
  let frameReset = false;
  // The pipeline of the frame being drawn: null for a renderer or render target that is not ours to manage.
  let pipeline = null;
  const frameSun = { direction: new THREE.Vector3(0, 1, 0), color: new THREE.Color(1, 1, 1), visible: false };
  /** The sun as the screen-space atmosphere sees it: toward the sun, its colour at the map's strength 1, and whether it shines. */
  function currentSun() {
    if (sunLight) {
      sunLight.getWorldPosition(frameSun.direction).sub(sunLight.target.getWorldPosition(lightTarget)).normalize();
      frameSun.color.copy(sunLight.color).multiplyScalar(Math.min(3, sunLight.intensity / mapSunIntensity));
      frameSun.visible = sunLight.intensity > 1e-3 && frameSun.direction.y > -0.05;
    } else {
      frameSun.direction.set(0.3, 0.85, 0.2).normalize();
      frameSun.color.setRGB(1, 1, 1);
      frameSun.visible = false;
    }
    return frameSun;
  }
  let shadowRenderer;
  let shadowRenderInfo;
  const playerModel = actorModel(0xa1ad76);
  const bots = Array.from({ length: 9 }, (_, index) => actorModel(index < 4 ? 0x578785 : 0xb26352, { botGlow: true }));
  const rigHitboxes = createRigHitboxes();
  // The boxes through walls enclose the same capsules bullets hit; Valorant agents keep the plain box.
  let espCrouch = 0;
  const espHitboxes = map.teamModels ? index => rigHitboxes.read(bots[index]) ?? stanceHitboxes(espCrouch >> index & 1) : null;
  const drawBotEsp = (renderer, pose) => {
    espCrouch = pose.botCrouch ?? 0;
    (botEsp ??= createBotEsp()).draw(renderer, camera, pose, espHitboxes);
  };
  const contacts = [['pelvis', 0.98], ['spine_2', 0.9], ['head_0', 0.62], ['ankle_L', 0.52], ['ankle_R', 0.52]]
    .map(([name, scale]) => [RAGDOLL_BONES.indexOf(name), scale]);
  const contactShadows = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1.05, 1.05).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: getContactShadowTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }),
    (bots.length + 1 + MAX_STAGED) * contacts.length,
  );
  contactShadows.name = 'ActorContactShadows';
  contactShadows.frustumCulled = false;
  contactShadows.visible = false;
  const shadowTransform = new THREE.Object3D();
  const contactPoint = new THREE.Vector3();
  scene.add(playerModel, ...bots, contactShadows);
  let teammateModel;
  const viewLook = createViewLook({ runner: playerModel, bots, mate: () => teammateModel,
    staged: { modelOf: who => stagedActors.modelOf(who < 0 ? PLAYER_ENTRY : who), get models() { return stagedActors.models; } } });
  // The boxes corpses fall onto (the same movement solids the players collide with).
  const ragdollWorld = { solids: (x, z, radius, low, high) => map.nearbySolids?.(x, z, radius, low, high)
    ?? (map.solids ?? []).filter(solid => Math.abs(solid.x - x) < radius + solid.w / 2 && Math.abs(solid.z - z) < radius + solid.d / 2 && solid.y + solid.h / 2 >= low && solid.y - solid.h / 2 <= high) };
  // The baked shadows don't contain actors. Keep soft contacts under the actual settling bones,
  // even when they land on different steps. Reuse the transforms once the body is at rest.
  function addFallShadows(actor, count) {
    const local = actor.userData.localActor;
    const state = local?.ragdoll;
    if (!state) return count;
    if (state.shadowTime !== state.time) {
      state.shadowTime = state.time;
      const [x, y, z] = state.out.pelvis;
      const solids = ragdollWorld.solids(x, z, 1.6, y - 2, y + 1);
      state.shadows ??= contacts.map(() => new THREE.Matrix4());
      state.shadowCount = 0;
      for (const [index, size] of contacts) {
        local.ragdollBones[index].getWorldPosition(contactPoint);
        const { x, y, z } = contactPoint;
        const floor = groundBelow(solids, x, y, z, 0.02);
        if (floor === null || y - floor >= 0.55) continue;
        const scale = size * (1 - THREE.MathUtils.smoothstep(y - floor, 0.18, 0.55));
        shadowTransform.position.set(x, floor + 0.012, z);
        shadowTransform.scale.set(scale, 1, scale);
        shadowTransform.updateMatrix();
        state.shadows[state.shadowCount++].copy(shadowTransform.matrix);
      }
    }
    for (let i = 0; i < state.shadowCount; i++) contactShadows.setMatrixAt(count++, state.shadows[i]);
    return count;
  }
  const scratchBox = new THREE.Box3();
  const viewFrustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  const staticVisibility = scene.userData.staticVisibility;
  const botPoseScratch = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, shot: false, botDeathAge: null, botDeathZone: null, botIndex: 0 };
  const botFireAges = [];
  // The actors of a take's film (staged-scene.mjs), on the same rigs as everybody else.
  const stagedActors = createStagedActors({ scene, ragdollWorld, weaponAt, finishFor: (slot, id) => stagedFinish?.(slot, id),
    sourceFor(entry, pose) {
      const side = entry.team === (pose.team === 'ct' ? 'ct' : 't') ? 'ally' : 'enemy';
      return { side, source: map.teamModels ? map.teamModels.get(entry.team === 'ct' ? 'ct' : 't') : resolveLocalPlayer(localPlayers, entry.agent ?? entry.agentCode ?? pose.agentCode) };
    },
    tools: { actorModel, useLocalActor, setActorHeldWeapon, poseActor, actorGunFlash, poseActorMuzzleFlash, attachActorMuzzleFlash, poseSilencer, flashShare, fillDeath, settle: singlePassTransparent } });
  let stagedFinish = null;
  const gunMuzzle = (index, target) => {
    if (stagedActors.muzzleOf(index, target)) return true;
    const model = index === undefined ? playerModel : bots[index];
    const flash = model?.visible && model.userData.localActor?.gunFlash;
    if (!flash || !flash.muzzle.parent) return false;
    flash.muzzle.getWorldPosition(target);
    return true;
  };
  const heldMuzzle = target => {
    const muzzle = held?.userData.local?.muzzleFlash?.parent;
    if (!muzzle) return false;
    muzzle.getWorldPosition(target);
    return true;
  };
  let lastCamAspect = NaN, lastCamFov = NaN, lastCamFar = NaN;
  let lastVmWidth = NaN, lastVmHeight = NaN, lastVmShift = NaN, lastVmFov = NaN, lastVmNear = NaN;

  // What the pipeline is asked for each frame; one object, so a frame allocates nothing for it.
  const frameRequest = { ...FRAME_DEFAULTS, look: null, cameras: [camera, viewmodelCamera], reset: false };

  // `mode` is 'pov', 'follow', 'wide', or 'free'. Free mode places the camera at pose.cameraOverride:
  // { x, y, z, yaw, pitch, roll, fov } with fov as a Source (4:3 horizontal) field of view.
  function draw(renderer, pose, mode, time, thumbnailSize) {
    useRagdollTuning(pose.ragdoll);
    // A moved sun draws every shadow caster of the map into its shadow map again. The editor's live preview of a keyed
    // or dragged sun (pose.throttleSunShadow) moves it at most every SUN_SHADOW_PREVIEW_MS, and the app draws one more
    // frame once the last move is due (sunShadowDue); exports and stills move it on every change.
    if (sunShadowStale && (!pose.throttleSunShadow || sunShadowDue())) placeSun();
    // Shared by every baked program, so each view sets it for its own map.
    CS_SUN_RELIGHT.value = sunRelit ? 1 : 0;
    useProbeLight(scene.userData.worldProbes);
    pipeline = renderer.isWebGLRenderer && renderer.getRenderTarget?.() === null ? framePipeline ?? (ownPipeline ??= createFramePipeline()) : null;
    if (pipeline) {
      if (!hookedPipelines.has(pipeline)) {
        pipeline.hook(scene);
        pipeline.hook(viewmodelScene);
        hookedPipelines.add(pipeline);
      }
      Object.assign(frameRequest, thumbnailSize ? FRAME_DEFAULTS : frameSettings);
      frameRequest.look = thumbnailSize ? null : look;
      // The monitor's small picture has a pipeline of its own and leaves the big one's history alone.
      frameRequest.reset = Boolean(pose.monitor) || frameReset || Boolean(pose.motionBlurReset);
      frameRequest.subpixel = pose.subpixel ?? null;
      pipeline.begin(renderer, frameRequest);
      if (!pose.monitor) frameReset = false;
    }
    const plainPicture = thumbnailSize || isDataPass(pose.pass);
    const needGrade = !plainPicture && !lookPostIsNeutral(look);
    const useLut = Boolean(csLut) && !plainPicture;
    // The finished frame, for the last pass to draw onto the canvas.
    let image = null;
    const baseExposure = renderer.toneMappingExposure;
    // CS maps with an environment layer use the map's CS2 curve and authored exposure; the rest keep ACES.
    const sceneExposure = useSceneToneMapping(renderer, scene, plainPicture ? undefined : pose.eyeExposure) ?? baseExposure;
    if (sceneExposure !== lastSceneExposure) stillView?.invalidate();
    lastSceneExposure = sceneExposure;
    renderer.toneMappingExposure = sceneExposure * (thumbnailSize ? 1 : look.exposure);
    try {
      drawScene(renderer, pose, mode, time, thumbnailSize);
      if (mode === 'pov' && !plainPicture) utilityFx.whiteOut(renderer, camera, pose, showAll, () => { if (held) drawViewmodel(renderer, Boolean(pose.leftHand)); });
    } finally {
      staticVisibility?.restore();
      renderer.toneMappingExposure = baseExposure;
      // Resolves the frame once and binds the canvas. An upscaled frame that no pass follows is drawn there by the upscaler.
      if (pipeline) image = pipeline.end(renderer, { camera, toTexture: needGrade || useLut });
      pipeline = null;
    }
    if (needGrade) {
      // The CS2 LUT, grade and lens effects (look-post.mjs: bloom chain, halation, flare, streak, distortion, grain).
      (gradePass ??= createLookPost(csLut)).render(renderer, look, pose.cameraTime ?? time, image, viewLook.moment(look, pose, time));
    } else if (image) presentPass(useLut).render(renderer, image);
    utilityFx.end(camera);
    cameraEuler.setFromQuaternion(camera.quaternion, 'YXZ');
    Object.assign(lastCamera, { x: camera.position.x, y: camera.position.y, z: camera.position.z,
      yaw: cameraEuler.y, pitch: cameraEuler.x, roll: cameraEuler.z,
      fov: THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / punch * 4 / 3)) });
  }

  // Right after the world is drawn, with the target it was drawn into still bound: occlusion queries test its depth (`target`
  // is that render target, or null for the canvas), and the pipeline's own hooks run.
  function worldDrawn(renderer, target, time, test = Boolean(target)) {
    if (test) staticVisibility?.testOcclusion?.(renderer, camera, target);
    pipeline?.worldDrawn(renderer, { camera, time });
  }

  const presentPass = useLut => useLut ? lutPass ??= createLutPass(csLut) : plainPass ??= createLutPass();

  function drawScene(renderer, pose, mode, time, thumbnailSize) {
    const propsChanged = map.mapProps?.show(pose.mapProps);
    const showBotEsp = pose.botEsp && pose.bots?.length && !thumbnailSize;
    if (routePreview.show(thumbnailSize ? undefined : pose.routePreview)) stillView?.invalidate();
    if (pose.monitor) cameraPathPreview.hide();
    else if (cameraPathPreview.show(thumbnailSize ? undefined : pose.cameraPathPreview, pose.cameraTime)) stillView?.invalidate();
    if (renderer !== shadowRenderer || renderer.info !== shadowRenderInfo) {
      for (const shadow of staticShadows) shadow.needsUpdate = true;
      shadowRenderer = renderer;
      shadowRenderInfo = renderer.info;
    }
    const { x, y, z, yaw, pitch, crouched, vx, vz } = pose;
    const speed = Math.hypot(vx, vz);
    const { width, height } = thumbnailSize ?? renderer.domElement;
    // Smoke, fire and explosions go over the world and read its depth, which a reused still image does not leave.
    const smoky = !thumbnailSize && utilityFx.active(pose);
    if (utilityFx.showHelpers(thumbnailSize ? undefined : pose, width, height)) stillView?.invalidate();
    const scopeLevel = mode === 'pov' && usesScope(pose.weapon) && pose.health > 0
      ? pose.scopeLevel ?? Number(Boolean(pose.scoped)) : 0;
    const dead = pose.health === 0;
    const fall = dead ? THREE.MathUtils.smoothstep(pose.deathAge ?? Infinity, 0, 0.48) : 0;
    const nextAspect = width / height;
    const magnification = WEAPONS[pose.weapon]?.zoom?.[scopeLevel - 1];
    // A CS2 scope states its own FOV. Takes from before that keep the zoom they were made with.
    const absoluteZoomFov = scopeLevel ? pose.zoomFov || (pose.weapon === AWP_SLOT && WEAPONS[AWP_SLOT].zoomFov[scopeLevel - 1]) : 0;
    const override = mode === 'free' ? pose.cameraOverride : undefined;
    const ownFov = override ? sourceVerticalFov(override.fov) : mode === 'wide' ? WIDE_VERTICAL_FOV : absoluteZoomFov ? sourceVerticalFov(absoluteZoomFov)
      : magnification ? zoomedFov(worldFov, magnification) : worldFov;
    punch = thumbnailSize ? 1 : viewLook.punch(look, pose);
    const nextFov = punch === 1 ? ownFov : zoomedFov(ownFov, 1 / punch);
    const nextFar = pose.reducedDistance ? 95 : override ? 900 : 450;
    if (nextAspect !== lastCamAspect || nextFov !== lastCamFov || nextFar !== lastCamFar) {
      camera.aspect = lastCamAspect = nextAspect;
      camera.fov = lastCamFov = nextFov;
      camera.far = lastCamFar = nextFar;
      camera.updateProjectionMatrix();
    }
    origin.set(x, pose.eyeY ?? y + (crouched ? CROUCH_HEIGHT : STAND_HEIGHT) - 8 / SOURCE_UNITS_PER_METER, z);
    if (override) {
      camera.position.set(override.x, override.y, override.z);
      camera.rotation.copy(poseRotation.set(override.pitch, override.yaw, override.roll ?? 0, 'YXZ'));
    } else if (mode === 'pov') {
      camera.position.copy(origin);
      camera.position.y = THREE.MathUtils.lerp(origin.y, y + 0.28, fall);
      camera.rotation.copy(poseRotation.set(pitch - fall * 0.24, yaw, fall * 0.9, 'YXZ'));
      viewLook.feel(camera, look, pose, scopeLevel > 0);
    } else {
      const chase = chaseCamera(mode, { x, y, z, eye: origin.y, yaw, stance: pose.stanceBlend ?? Number(Boolean(crouched)), fall }, map.nearbySolids?.(x, z, chaseReach(mode) + 1) ?? map.solids, chaseSpot);
      camera.position.set(chase.x, chase.y, chase.z);
      camera.rotation.copy(poseRotation.set(chase.pitch, chase.yaw, 0, 'YXZ'));
    }
    viewLook.jolt(camera, look, pose, mode);
    if (!thumbnailSize) viewLook.shake(camera, look, pose);
    // A free camera that starts at the player's eyes would sit inside the head, so the model steps aside until it flies off. One that
    // is fixed to the body (camera-rig.mjs) is meant to be that close.
    playerModel.visible = mode !== 'pov' && !(override && !override.mounted && camera.position.distanceTo(origin) < 0.5) && !hidesPlayers(pose.pass) && !pose.hidePlayer;
    if (!thumbnailSize) utilityFx.begin(renderer, camera, pose);
    // A hidden rig is not posed, so its ~150 bones need no world matrices: skip them in the scene's per-frame update.
    playerModel.matrixWorldAutoUpdate = playerModel.visible;
    const team = pose.team === 'ct' ? 'ct' : 't';
    const opposingTeam = team === 'ct' ? 't' : 'ct';
    if (playerModel.visible) {
      const localPlayerSource = map.teamModels ? map.teamModels.get(team) : resolveLocalPlayer(localPlayers, pose.agentCode);
      useLocalActor(playerModel, localPlayerSource, 'ally');
      if (!localPlayerSource) {
        if (playerModel.userData.weaponIndex !== (pose.weapon ?? 0)) {
          const oldWeapon = playerModel.userData.weapon;
          playerModel.userData.weaponIndex = pose.weapon ?? 0;
          const newWeapon = weaponModel(playerModel, WEAPONS[pose.weapon] ?? WEAPONS[0]);
          newWeapon.position.copy(oldWeapon.position);
          useLocalWeapon(oldWeapon);
          oldWeapon.userData.fallback.traverse(mesh => { if (mesh.isMesh) { mesh.geometry.dispose(); mesh.material.dispose(); } });
          oldWeapon.removeFromParent();
          playerModel.userData.weapon = newWeapon;
        }
        useLocalWeapon(playerModel.userData.weapon, weaponAt(pose.weapon, pose.weaponAsset));
        playerModel.userData.weapon.visible = Number.isInteger(pose.weapon);
      } else {
        holdRunnerWeapon(pose);
        playerModel.userData.weapon.visible = false;
      }
      // CS2 team rigs fall as a ragdoll (the runner only dies in imported takes); other rigs keep the tip-over.
      const runnerExtra = playerModel.userData.poseExtra ??= { anim: null, death: null, world: ragdollWorld };
      runnerExtra.anim = pose.anim ?? null;
      runnerExtra.death = dead && playerModel.userData.localActor?.cs2
        ? fillDeath(playerModel.userData.deathInput ??= {}, pose.deathAge ?? LONG_DEAD_SECONDS, pose.deathZone, pose.deathCrouched ?? crouched, 0, pose.deathYaw, pose.deathAnim, pose.deathPitch, pose.deathPoint) : null;
      poseActor(playerModel, pose, time, speed, runnerExtra);
      const playerFlash = actorGunFlash(playerModel.userData.localActor);
      if (playerFlash) {
        const fireAge = dead || WEAPONS[pose.weapon]?.melee ? Infinity : pose.fireAge ?? (pose.shot ? 0 : Infinity);
        // The CS2 share already counts the silencer; the others also go by the model's own.
        poseActorMuzzleFlash(playerFlash, fireAge, time - fireAge, flashShare(pose.weapon, pose.unsilenced), WEAPONS[pose.weapon]?.cs2 ? false : playerFlash.suppressed);
        poseSilencer(playerFlash.silencer, Boolean(pose.unsilenced));
      }
      if (!playerModel.userData.localActor?.cs2) {
        playerModel.rotation.z = fall * 1.45;
        playerModel.position.y += fall * 0.19;
      }
    }
    // The weather's roof map is drawn before the static map is culled for this camera: roofs off screen still shelter.
    let weatherActive = false;
    if (thumbnailSize) weather.hide();
    else weatherActive = weather.update(renderer, camera, look, time, currentSun());
    // Skinned mesh bounds are stale after posing. Cull the entire rig only when its full range of
    // motion is outside the shot, including held items, the possible slide and a drop to a lower floor.
    // A fresh shadow map also needs geometry behind the camera.
    const blurStrength = Number.isFinite(pose.motionBlur)
      ? THREE.MathUtils.clamp(pose.motionBlur, 0, 1.5) : 0;
    // Both filter the world by itself, through the pipeline's surface.
    const dataPass = Boolean(pipeline) && isDataPass(pose.pass);
    const focusing = look.dof > 0 && Boolean(pipeline) && !thumbnailSize && !dataPass;
    // Colours, lights and outlines on the world itself (view-look.mjs), before the filters.
    const styled = Boolean(pipeline) && !thumbnailSize && !dataPass && viewLook.styled(look);
    const canBlur = blurStrength > 0 && Boolean(pipeline) && !thumbnailSize && !dataPass && mode !== 'wide';
    const cameraOnly = renderer.isWebGLRenderer && !dynamicShadows && !staticShadows.some(shadow => shadow.needsUpdate);
    // Occlusion queries also run under camera motion blur: they test the blur pass's world target.
    const useOcclusion = cameraOnly && staticVisibility && !thumbnailSize && !pose.playback &&
      !focusing && !styled && onScreen(renderer);
    const cullActors = cameraOnly && map.teamModels;
    if (cameraOnly && (staticVisibility || cullActors)) {
      camera.updateMatrixWorld();
      viewFrustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      staticVisibility?.cull(viewFrustum, camera.position, pose.playback ? Infinity : 32, useOcclusion ? renderer : null, camera);
    }
    // Live bot shots arrive as tracers naming their shooter: the youngest one per bot times its muzzle flash.
    botFireAges.length = bots.length;
    botFireAges.fill(Infinity);
    for (const tracer of pose.tracers ?? []) {
      const shooter = tracer.shooter;
      if (Number.isInteger(shooter) && shooter < bots.length && tracer.age > -0.03)
        botFireAges[shooter] = Math.min(botFireAges[shooter], Math.max(0, tracer.age));
    }
    for (let index = 0; index < bots.length; index += 1) {
      const model = bots[index];
      const row = pose.bots?.[index];
      // Seen through a bot's eyes, his own head is not in the way.
      model.visible = Boolean(row) && override?.inside !== index && !(pose.hiddenBots >> index & 1);
      model.matrixWorldAutoUpdate = model.visible;
      if (model.visible) {
        const defeated = row[5] === 0;
        const deathAge = defeated ? pose.botDeathAges?.[index] ?? BOT_FALL_SECONDS : null;
        const allies = alliedBotCount(pose);
        const isEnemy = index >= allies;
        const preferred = map.teamModels ? null : botAgentCodeForSlot(isEnemy ? index - allies : index, {
          enemyOnly: isEnemy,
          playerAgent: pose.agentCode ?? 'Wushu',
        });
        const localBot = map.teamModels ? map.teamModels.get(isEnemy ? opposingTeam : team) : resolveLocalPlayer(localPlayers, preferred);
        useLocalActor(model, localBot, isEnemy ? 'enemy' : 'ally', { outline: !map.teamModels });
        if (model.userData.localActor?.model) setBotGlowActive(model.userData.localActor.model, !defeated && !thumbnailSize);
        model.userData.weapon.visible = !localBot && !defeated;
        if (!localBot) {
          const rosterSide = isEnemy ? opposingTeam : team;
          model.userData.vest.material.color.setHex(map.teamModels ? (rosterSide === 'ct' ? 0x3c5678 : 0xa08555) : (isEnemy ? 0xb26352 : 0x578785));
          if (model.userData.fallbackGlow) {
            model.userData.fallbackGlow.visible = !defeated && !thumbnailSize;
            const glowHex = isEnemy ? 0xff2b40 : 0x2de8ca;
            model.userData.fallbackGlow.userData.glowMaterial.color.setHex(glowHex);
            model.userData.fallbackGlow.userData.xrayMaterial.color.setHex(glowHex);
          }
        }
        // Compute real bot horizontal speed from position deltas so idle bots stand still instead of running in place.
        const ud = model.userData;
        let botSpeed = 0;
        if (pose.botSpeeds) {
          botSpeed = pose.botSpeeds[index] ?? 0;
        } else if (!defeated && !pose.practiceBots && ud.prevX !== null && ud.prevTime !== null) {
          const dt = Math.abs(time - ud.prevTime);
          if (dt > 1e-4 && dt < 0.5) {
            const inst = Math.hypot(row[0] - ud.prevX, row[2] - ud.prevZ) / dt;
            ud.smoothedSpeed += (Math.min(6, inst) - ud.smoothedSpeed) * -Math.expm1(-dt / 0.055);
          } else if (dt >= 0.5) {
            ud.smoothedSpeed = 0;
          }
          botSpeed = ud.smoothedSpeed < 0.18 ? 0 : ud.smoothedSpeed;
        } else {
          ud.smoothedSpeed = 0;
        }
        ud.prevX = defeated ? null : row[0];
        ud.prevZ = row[2];
        ud.prevTime = time;
        // A bot that comes (back) to life during forward play deploys its rifle (the CS2 spawn draw); a seek never does.
        const forward = ud.aliveTime != null && time >= ud.aliveTime && time - ud.aliveTime < 0.5;
        if (defeated) ud.drawAt = null;
        else if (!ud.wasAlive) ud.drawAt = forward ? time : null;
        else if (!(time >= (ud.drawAt ?? Infinity))) ud.drawAt = null;
        ud.wasAlive = !defeated;
        ud.aliveTime = time;
        const deathZone = defeated ? (pose.botDeathZones?.[index] ?? 'body') : null;
        // CS2 team rigs: gait data (replay botAnim, or stepped live from the bot's velocity) while alive; a corpse is a
        // ragdoll driven by the real time since the kill (the capped botDeathAges alone would freeze it mid-fall).
        const cs2 = ud.localActor?.cs2;
        let extra;
        if (cs2) {
          extra = ud.poseExtra ??= { anim: null, death: null, world: ragdollWorld };
          extra.anim = extra.death = null;
          if (defeated) {
            ud.gaitTime = null;
            const elapsed = pose.botDeathElapsed?.[index] ?? (deathAge >= BOT_FALL_SECONDS - 1e-6 ? LONG_DEAD_SECONDS : deathAge);
            // The pose the fall starts from: the take's own gait data of the last living tick, else what the view saw last (live).
            if (pose.botDeathAnim) ud.deathAnim = pose.botDeathAnim[index] ?? null;
            else if (ud.lastAnim) ud.deathAnim = ud.lastAnim;
            ud.lastAnim = null;
            extra.death = fillDeath(ud.deathInput ??= {}, elapsed, deathZone, pose.botDeathCrouched?.[index], index, pose.botDeathYaws?.[index],
              ud.deathAnim, pose.botDeathPitches?.[index], pose.botDeathPoints?.[index]);
          } else {
            extra.anim = pose.botAnim ? pose.botAnim[index] ?? null : liveBotAnim(ud, pose, index, row, time);
            ud.deathAnim = null;
            if (extra.anim) ud.lastAnim = Object.assign(ud.lastAnim ?? {}, extra.anim);
          }
          if (cullActors) {
            const reach = defeated ? 2.6 : 2;
            scratchBox.min.set(row[0] - reach, row[1] - (defeated ? 7 : 0.6), row[2] - reach);
            scratchBox.max.set(row[0] + reach, row[1] + (defeated ? 3.5 : 2.6), row[2] + reach);
            model.visible = viewFrustum.intersectsBox(scratchBox);
            // Keep live gait and falls advancing off camera. A take can reconstruct either on demand.
            // An unposed rig keeps its last bones; leave it out of the scene's world-matrix update until it is back in view.
            if (!model.visible) rigHitboxes.skipped(model);
            if (!model.visible && (!defeated || pose.botDeathAnim)) { model.matrixWorldAutoUpdate = false; continue; }
          }
        }
        botPoseScratch.x = row[0];
        botPoseScratch.y = row[1];
        botPoseScratch.z = row[2];
        botPoseScratch.yaw = row[3];
        botPoseScratch.pitch = row[4];
        botPoseScratch.shot = !defeated && row[6];
        botPoseScratch.botDeathAge = deathAge;
        botPoseScratch.botDeathZone = deathZone;
        botPoseScratch.botIndex = index;
        const botGun = cs2 ? holdBotWeapon(model, pose) : undefined;
        botPoseScratch.weapon = botGun ? pose.botWeapon : 0;
        botPoseScratch.equipAge = ud.drawAt == null ? Infinity : time - ud.drawAt;
        poseActor(model, botPoseScratch, defeated ? 0 : time + index * 0.23, botSpeed, extra);
        if (cs2 && model.visible && !defeated) rigHitboxes.drawn(model, ud.localActor.model, row, !pose.playback);
        else rigHitboxes.skipped(model);
        // A take keeps only each tick's shot flag: the flash runs from the first frame that shows a firing tick.
        if (row[6] && ud.shotRow !== row) { ud.shotRow = row; ud.shotAt = time; }
        if (!(time >= (ud.shotAt ?? -Infinity))) { ud.shotAt = -Infinity; ud.shotRow = null; }
        const fireAge = defeated ? Infinity : Math.min(botFireAges[index], time - (ud.shotAt ?? -Infinity));
        const gunFlash = actorGunFlash(ud.localActor);
        if (gunFlash) poseActorMuzzleFlash(gunFlash, fireAge, time - fireAge + index * 0.37, botGun ? flashShare(pose.botWeapon) : 1,
          botGun ? false : gunFlash.suppressed);
        // Static appearances and box actors lack a skeletal death animation. Tip them onto their back.
        const hasDeathClip = Boolean(cs2 || pickDeathAction(ud.localActor?.actions, deathZone, index)
          || (ud.localActor?.deathBones?.pelvis && ud.localActor?.mixer));
        const fall = defeated && !hasDeathClip ? THREE.MathUtils.smoothstep(deathAge, 0, 0.55) : 0;
        if (!cs2) {
          model.rotation.set(fall * Math.PI / 2, row[3], 0, 'YXZ');
          model.position.y += fall * 0.19;
        }
      } else {
        model.userData.wasAlive = false;
        model.userData.aliveTime = time;
        model.userData.prevX = null;
        model.userData.smoothedSpeed = 0;
        model.userData.gaitTime = null;
        model.userData.lastAnim = model.userData.deathAnim = null;
      }
    }
    const teammate = pose.boostTeammate;
    if (teammate) {
      if (!teammateModel) {
        teammateModel = actorModel(0x578785);
        teammateModel.name = 'RunboostTeammate';
        scene.add(teammateModel);
      }
      const allyCode = botAgentCodeForSlot(0, { playerAgent: pose.agentCode ?? 'Wushu' });
      const source = map.teamModels ? map.teamModels.get(team) : resolveLocalPlayer(localPlayers, allyCode);
      useLocalActor(teammateModel, source, 'ally');
      // The runboost teammate runs with the knife out, as players do.
      if (source) setActorHeldWeapon(teammateModel, weaponAt(FIREFLY_SLOT), true, FIREFLY_SLOT);
      teammateModel.userData.weapon.visible = !source;
      teammateModel.visible = true;
      poseActor(teammateModel, teammate, time, teammate.speed);
    } else if (teammateModel) teammateModel.visible = false;
    if (hidesPlayers(pose.pass)) {
      for (const model of bots) model.visible = false;
      if (teammateModel) teammateModel.visible = false;
    }
    stagedActors.show(pose, { frustum: cullActors ? viewFrustum : null, inside: override?.inside, eye: override && !override.mounted ? camera.position : null, hide: Boolean(thumbnailSize) || hidesPlayers(pose.pass), time });
    if (!thumbnailSize) viewLook.hidePlayers(look);
    const nextHeld = mode === 'pov' && pose.health > 0 && !scopeLevel && !pose.hideViewmodel && !hidesPlayers(pose.pass) && !viewLook.hides(look, 'weapon') ? viewWeapons[pose.weapon] : undefined;
    if (nextHeld !== held) {
      if (held) weaponRack.add(held);
      if (nextHeld) viewmodelScene.add(nextHeld);
      held = nextHeld;
    }
    if (held) {
      const model = held;
      const index = pose.weapon;
      const gloveTeam = pose.team === 'ct' || pose.team === 't' ? pose.team : map.team;
      useLocalWeapon(model, weaponAt(index, pose.weaponAsset), true, gloveFor(gloveTeam), gloveRigFor(gloveTeam), sleeveFor(gloveTeam));
      const motion = viewmodelMotion(pose, time, true, WEAPONS[index]);
      const melee = WEAPONS[index].category === 'Melee';
      const local = model.userData.local;
      const authored = Boolean(local?.eye || local?.source.cameraSpace);
      const attackClip = pose.secondaryShot ? local?.clips.secondary ?? local?.clips.fire : local?.clips.fire;
      const kick = weaponFireKick(pose, WEAPONS[index], Boolean(local?.source.cameraSpace && attackClip));
      const offsets = pose.viewmodelOffset ?? (counterStrike ? VIEWMODEL_PRESETS['cs-desktop'].offset : defaultViewmodelOffset);
      // A take's own viewmodel (editor) may frame past CS2's convar limits; localOffset still bounds it.
      const [offsetX, offsetY, offsetZ] = counterStrike && !pose.viewmodelFree ? clampCs2ViewmodelOffset(offsets) : offsets;
      const [gripX, gripY, gripZ] = local?.source.firstPersonOffset ?? defaultViewmodelOffset;
      const baseX = authored ? 0 : 0.23;
      const baseY = authored ? 0 : melee ? -0.21 : -0.29;
      const baseZ = authored ? 0 : melee ? -0.52 : -0.41;
      model.position.set(baseX + gripX + motion.x + kick.x + localOffset(offsetX),
        baseY + gripY + motion.y + kick.y + localOffset(offsetY),
        baseZ + gripZ + (motion.z ?? 0) + kick.z - localOffset(offsetZ));
      const inspect = (index === KESTREL_SLOT || (local && !local.clips.inspect)) && pose.inspectAge >= 0 && pose.inspectAge < fallbackInspectSeconds
        ? Math.sin(Math.PI * pose.inspectAge / fallbackInspectSeconds) : 0;
      model.rotation.set(kick.pitch - 0.19 * inspect + motion.pitch, kick.yaw - 0.36 * inspect + motion.yaw, kick.roll + 0.24 * inspect + motion.roll);
      if (index === KESTREL_SLOT) {
        const lowering = pose.equipInterrupted ? 0 : 1 - THREE.MathUtils.smoothstep(pose.equipAge ?? Infinity, 0, 0.88);
        model.position.y -= lowering * 0.36;
        model.rotation.x += lowering * 0.47;
        model.rotation.z -= lowering * 0.21;
      }
      model.position.x -= 0.05 * inspect;
      poseWeapon(model, pose, time);
    }
    // CS2 draws no blob under a living player (a fixed disc at the feet read as a stain, even mid-jump); only a corpse keeps
    // soft contacts under its settling bones.
    let shadowCount = playerModel.visible && dead ? addFallShadows(playerModel, 0) : 0;
    for (let index = 0; index < bots.length; index += 1) {
      const model = bots[index];
      const row = pose.bots?.[index];
      if (model.visible && row && row[5] <= 0) shadowCount = addFallShadows(model, shadowCount);
    }
    shadowCount = stagedActors.shadows(pose, shadowCount, addFallShadows);
    contactShadows.count = shadowCount;
    contactShadows.visible = shadowCount > 0;
    if (contactShadows.visible) contactShadows.instanceMatrix.needsUpdate = true;
    const effectsActive = impactFx.update(viewLook.hides(look, 'effects') ? { ...pose, tracers: undefined, impacts: undefined, shots: undefined } : pose, camera, { height, muzzleOf: gunMuzzle, ownMuzzle: heldMuzzle, mirrored: mode === 'pov' && Boolean(pose.leftHand), firstPerson: mode === 'pov' });
    if (effectsActive) stillView?.invalidate();
    const grenades = utilityFx.grenades(pose);
    for (const [id, model] of grenadeModels) {
      if (grenades.some(grenade => grenade.id === id && grenade.slot === model.userData.grenadeSlot && grenade.age >= 0)) continue;
      model.removeFromParent();
      model.traverse(node => { if (node.isSkinnedMesh) node.skeleton.dispose(); });
      grenadeModels.delete(id);
    }
    for (const grenade of grenades) {
      if (grenade.age < 0) continue;
      let model = grenadeModels.get(grenade.id);
      if (!model) {
        const asset = weaponAt(grenade.slot);
        if (!asset) continue;
        model = cloneRig(asset.scene);
        model.userData.grenadeSlot = grenade.slot;
        model.userData.grenadeAsset = asset;
        grenadeModels.set(grenade.id, model);
        scene.add(model);
      }
      model.position.set(grenade.x, grenade.y + 0.0508, grenade.z);
      const spinTime = grenade.restedAt ?? grenade.age;
      model.rotation.set(spinTime * 9, spinTime * 5, 0.3);
    }
    editorSky?.update(time);
    if (Number.isFinite(time)) CS_EFFECT_TIME.value = time;
    pipeline?.beforeWorld(renderer, { camera, time });
    let filtered = false;
    // Depth of field takes over the world pass (and the camera motion blur with it).
    if (dataPass && pose.pass.kind !== 'matte') {
      motionBlur?.release();
      viewPasses ??= createViewPasses();
      const drawn = () => worldDrawn(renderer, null, time);
      if (pose.pass.kind === 'depth') viewPasses.depth(renderer, scene, camera, pipeline.worldSource, pose.pass, drawn);
      else viewPasses.normal(renderer, scene, camera, pipeline.worldSource, [playerModel, teammateModel, ...bots, ...stagedActors.models], drawn);
      filtered = true;
    } else {
      const { worldSource } = pipeline ?? {};
      const drawn = () => {
        worldDrawn(renderer, null, time);
        if (styled) viewLook.style(renderer, { scene, camera, source: worldSource, look, pose, time, sun: currentSun() });
      };
      if (focusing) depthOfField ??= createDepthOfFieldPass();
      const focus = focusing ? viewLook.focus(look, pose, camera, mode === 'pov') : 1;
      const lens = focusing ? viewLook.lens(look, camera, pose.focusAid) : null;
      if (canBlur) {
        motionBlur ??= createMotionBlurPass();
        // The focus goes on the world first, in the same surface, and the blur then smears the finished picture.
        const source = !focusing ? worldSource : { bind: worldSource.bind, resolve(target) {
          depthOfField.filter(target, camera, worldSource.resolve(target), look.dof, focus, lens);
          return worldSource.resolve(target);
        } };
        filtered = motionBlur.renderWorld(renderer, scene, camera, blurStrength, pose.cameraTime ?? time, pose.motionBlurReset, source,
          styled ? drawn : (_, target) => worldDrawn(renderer, useOcclusion ? target : null, time));
      } else if (focusing || !pose.monitor) motionBlur?.release();
      if (!filtered && (focusing || (styled && !pipeline.native()))) {
        // Without a focus this only carries the styled world over to the target of the upscaled frame.
        (depthOfField ??= createDepthOfFieldPass()).renderWorld(renderer, scene, camera, focusing ? look.dof : 0, focus, worldSource, drawn, lens);
        filtered = true;
      } else if (!filtered && styled) {
        worldSource.bind(renderer);
        renderer.render(scene, camera);
        drawn();
        filtered = true;
      }
    }
    if (filtered) stillView?.invalidate();
    else {
      let renderedWorld = true;
      // Only a frame drawn straight at the canvas's size is kept: the temporal upscaler gathers a still picture by itself, and
      // the atmosphere needs the world's depth.
      if (stillView && (pipeline ? pipeline.native() && worldFxIsNeutral(look) : renderer.copyFramebufferToTexture)) {
        const stillWorld = !thumbnailSize && !pose.pass && !pose.monitor && !pose.subpixel && mode === 'pov' && !propsChanged && !teammate && !pose.bots?.length && !pose.staged && !pose.tracers?.length &&
          !grenades.length && !weatherActive && !smoky && !editorSky?.mesh.visible && (pipeline || !renderer.getRenderTarget()) &&
          !driftingCards.some(card => card.visible && viewFrustum.intersectsObject(card));
        renderedWorld = stillView.draw(renderer, scene, camera, stillWorld, pipeline);
      } else renderer.render(scene, camera);
      if (renderedWorld) worldDrawn(renderer, useOcclusion ? renderer.getRenderTarget() : null, time, useOcclusion);
    }
    // The world is drawn: screen-space atmosphere goes on it now, under the scope, viewmodel and overlays.
    pipeline?.afterWorld(renderer, { camera, look: dataPass ? null : look, time, sun: currentSun(), shelter: weather.shelter() });
    if (dataPass && pose.pass.kind === 'matte') (viewPasses ??= createViewPasses()).matte(renderer, scene, camera, [playerModel, teammateModel, ...bots, ...stagedActors.models]);
    // S still holds the world's depth, whatever filtered its colour.
    if (smoky && !dataPass) utilityFx.render(renderer, camera, pose, pipeline?.worldDepth());
    if (scopeLevel && !dataPass) {
      const csgoScope = counterStrike || pose.weapon === AWP_SLOT;
      const blur = csgoScope
        ? stepScopeBlur(scopeBlur, scopeBlurHalfWidth(pose.inaccuracy === undefined ? scopedSpread(pose, pose.weapon)
          : scopeError(WEAPONS[pose.weapon].cs2, pose.inaccuracy), camera.fov), time)
        : 0;
      scopeView.draw(renderer, camera.aspect, pose.weapon === OPERATOR_SLOT || operatorSteady(pose), { csgo: csgoScope, blur });
    } else {
      scopeBlur.width = 0;
      scopeBlur.time = null;
    }
    if (!held) {
      if (showBotEsp) drawBotEsp(renderer, pose);
      return;
    }

    const authored = Boolean(held.userData.local?.eye);
    const cameraSpace = Boolean(held.userData.local?.source.cameraSpace);
    const leftHand = Boolean(pose.leftHand);
    const { category } = WEAPONS[pose.weapon];
    const baseShift = !counterStrike && authored && category !== 'Melee' ? 0.045 : 0;
    const shift = leftHand ? -baseShift : baseShift;
    const distance = !counterStrike && authored && category !== 'Pistol' ? 0.1 : 0;
    const nextVmNear = viewmodelNear + distance;
    viewmodelCamera.position.z = distance;
    const { min, max } = CS_VIEWMODEL_FOV;
    const requestedFov = Number.isFinite(pose.viewmodelFov)
      ? pose.viewmodelFree ? THREE.MathUtils.clamp(pose.viewmodelFov, 40, 110)
        : THREE.MathUtils.clamp(pose.viewmodelFov, counterStrike ? min : 46, max)
      : counterStrike ? VIEWMODEL_PRESETS['cs-desktop'].fov : defaultViewmodelFov;
    // Convert Counter-Strike's 4:3 horizontal FOV to Three.js vertical FOV for camera-space rigs.
    const nextVmFov = counterStrike || cameraSpace ? sourceVerticalFov(requestedFov) : requestedFov;
    if (width !== lastVmWidth || height !== lastVmHeight || shift !== lastVmShift ||
        nextVmFov !== lastVmFov || nextVmNear !== lastVmNear) {
      viewmodelCamera.near = lastVmNear = nextVmNear;
      viewmodelCamera.fov = lastVmFov = nextVmFov;
      lastVmWidth = width;
      lastVmHeight = height;
      lastVmShift = shift;
      viewmodelCamera.setViewOffset(width, height, width * shift, 0, width, height);
    }
    if (viewmodelHemisphere || sceneKey) {
      inverseViewRotation.copy(camera.quaternion).invert();
      // The weapon pass uses camera coordinates. Rotate the world's light directions into those coordinates.
      if (viewmodelHemisphere) {
        viewmodelHemisphere.position.set(0, 1, 0).applyQuaternion(inverseViewRotation);
        if (leftHand) viewmodelHemisphere.position.x *= -1;
      }
      if (sceneKey) {
        sceneKey.getWorldPosition(viewmodelKey.position);
        sceneKey.target.getWorldPosition(lightTarget);
        viewmodelKey.position.sub(lightTarget).normalize().applyQuaternion(inverseViewRotation);
        if (leftHand) viewmodelKey.position.x *= -1;
        viewmodelKey.color.copy(sceneKey.color);
        // The whole sun where it reaches the weapon (map-probe-light.mjs), as the game lights it; without its shadow map a share of it.
        viewmodelKey.intensity = sceneKey.intensity * (scene.userData.csToneMapping && sunAtEye(sceneKey) ? 1 : 0.55);
      }
    }
    if (dataPass) viewPasses.paintViewmodel(viewmodelScene, pose.pass.kind, () => drawViewmodel(renderer, leftHand));
    else drawViewmodel(renderer, leftHand);
    if (showBotEsp) drawBotEsp(renderer, pose);
  }

  function drawViewmodel(renderer, leftHand) {
    const { autoClear } = renderer;
    viewmodelScene.scale.x = leftHand ? -1 : 1;
    try {
      renderer.autoClear = false;
      renderer.clearDepth();
      probeLightAtEye(camera);
      renderer.render(viewmodelScene, viewmodelCamera);
    } finally {
      probeLightAtEye(null);
      sunAtEye(null);
      viewmodelScene.scale.x = 1;
      renderer.autoClear = autoClear;
    }
  }

  let disposed = false;
  function dispose() {
    disposed = true;
    releaseProbeLight(scene.userData.worldProbes);
    for (const model of grenadeModels.values()) {
      model.removeFromParent();
      model.traverse(node => { if (node.isSkinnedMesh) node.skeleton.dispose(); });
    }
    grenadeModels.clear();
    // Detach cloned rigs first. Their geometry, textures and team materials belong to the shared armory.
    stagedActors.clear();
    for (const weapon of viewWeapons) useLocalWeapon(weapon);
    for (const actor of [playerModel, ...bots, ...(teammateModel ? [teammateModel] : [])]) {
      useLocalWeapon(actor.userData.weapon);
      useLocalActor(actor);
    }
    stillView?.dispose();
    staticVisibility?.dispose?.();
    routePreview.dispose();
    cameraPathPreview.dispose();
    utilityFx.dispose();
    impactFx.dispose();
    weather.dispose();
    motionBlur?.dispose();
    editorSky?.dispose();
    depthOfField?.dispose();
    gradePass?.dispose();
    lutPass?.dispose();
    plainPass?.dispose();
    ownPipeline?.dispose();
    csLut?.dispose();
    botEsp?.dispose();
    viewPasses?.dispose();
    viewLook.dispose();
    scopeView.dispose();
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    const mapWeaponScenes = map.sharedNativeAssets ? [] : [...(map.weapons?.values() ?? [])].flatMap(asset => [asset.scene, asset.firstPerson?.scene].filter(Boolean));
    const teamScenes = map.sharedNativeAssets ? [] : [...(map.teamModels?.values() ?? [])].flatMap(asset => [asset.scene, asset.sleeves].filter(Boolean));
    if (!map.sharedNativeAssets && map.ctHands) teamScenes.push(map.ctHands.scene);
    if (!map.sharedNativeAssets && map.gloveLayers) for (const rig of map.gloveLayers.values()) if (rig?.scene) teamScenes.push(rig.scene);
    for (const root of [scene, viewmodelScene, weaponRack, ...mapWeaponScenes, ...teamScenes]) {
      root.traverse(node => {
        node.shadow?.dispose();
        if (node.isBatchedMesh || node.isInstancedMesh) node.dispose();
        // BatchedMesh owns and releases its geometry. Three shares one quad across all sprites.
        if (node.geometry && !node.isBatchedMesh && !node.isSprite) geometries.add(node.geometry);
        if (node.material) {
          for (const material of [node.material].flat()) materials.add(material);
        }
      });
      disposeMapTextureSources(root);
      root.clear();
    }
    const shared = new Set([muzzleFlareTexture, contactShadowTex, ...impactFx.textures]);
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value?.isTexture && !shared.has(value)) textures.add(value);
      }
      // Shader materials sample through uniforms (the blood decal atlas). Render-target and depth textures there belong
      // to the pass that drew them, which releases them itself.
      for (const uniform of Object.values(material.uniforms ?? {})) {
        for (const value of [uniform?.value].flat()) {
          if (value?.isTexture && !value.isRenderTargetTexture && !value.isDepthTexture && !shared.has(value)) textures.add(value);
        }
      }
      material.dispose();
    }
    // Textures the world samples only through onBeforeCompile uniforms (the CS2 baked sun shadow and stationary lights),
    // which no material property leads to; map-load.mjs lists them here so they go with the map.
    for (const texture of scene.userData.ownedTextures ?? []) textures.add(texture);
    for (const texture of textures) {
      texture.dispose();
      disposePreparedMapBitmap(texture);
    }
    for (const geometry of geometries) geometry.dispose();
  }

  // Compiles map shaders on the driver's parallel path and uploads map textures a few at a time,
  // so the first drawn frame doesn't stall on hundreds of uploads. Stops early when cancelled.
  async function prewarm(renderer, { budgetMs = 6, uploadTextures = true, cancelled = () => false, foreground = false } = {}) {
    const sliceBudget = foreground ? Math.max(budgetMs, 20) : budgetMs;
    const yieldSlice = () => new Promise(resolve => setTimeout(resolve, 0));
    useSceneToneMapping(renderer, scene)
    // Temporarily mount CS2 team rigs on two bots during compileAsync so SkinnedMesh & contact-shadow
    // shader programs compile up front instead of hitching the first frame an enemy rounds a corner.
    const mountedTeamBots = []
    if (map.teamModels) {
      let slot = 0
      for (const [side, source] of map.teamModels) {
        const bot = bots[slot++]
        if (!bot || !source) continue
        useLocalActor(bot, source, side === 'ct' ? 'ally' : 'enemy', { outline: false })
        mountedTeamBots.push([bot, bot.visible])
        bot.visible = true
      }
    }
    const prevShadowVis = contactShadows.visible
    contactShadows.visible = true
    // A bot's gun flash hangs off its held gun, which is only attached in play: compile the flash's star and
    // flame materials with the map, or the first bot that shoots compiles three programs mid-round.
    // The warm star is never disposed: disposing its material would release the program it just compiled.
    const flashWarm = new THREE.Group()
    warmFlashStar ??= muzzleFlare()
    muzzlePlumeGeometry ??= new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0)
    flashWarm.add(warmFlashStar, new THREE.Mesh(muzzlePlumeGeometry, muzzlePlume()))
    scene.add(flashWarm)
    try {
      await renderer.compileAsync(scene, camera)
    } finally {
      flashWarm.removeFromParent()
      contactShadows.visible = prevShadowVis
      for (const [bot, vis] of mountedTeamBots) bot.visible = vis
    }
    if (cancelled()) return false
    let sliceStart = performance.now()
    // Three defers uniform and attribute discovery until a program's first draw.
    // Finish that work here so the first visible frame doesn't wait on the driver.
    for (const program of renderer.info?.programs ?? []) {
      if (program.isReady?.() === false) continue
      program.getUniforms?.()
      if (performance.now() - sliceStart < sliceBudget) continue
      await yieldSlice()
      if (cancelled()) return false
      sliceStart = performance.now()
    }
    if (!uploadTextures) {
      if (map.sharedNativeAssets) pinCompiledPrograms(renderer)
      return true
    }
    for (const texture of sceneTextures()) {
      if (texture.isRenderTargetTexture || texture.isVideoTexture) continue
      renderer.initTexture(texture)
      if (performance.now() - sliceStart < sliceBudget) continue
      await yieldSlice()
      if (cancelled()) return false
      sliceStart = performance.now()
    }
    if (map.sharedNativeAssets) pinCompiledPrograms(renderer)
    return true
  }

  function sceneTextures() {
    const textures = new Set()
    scene.traverse(node => {
      for (const material of node.material ? [node.material].flat() : []) {
        for (const value of Object.values(material)) if (value?.isTexture) textures.add(value)
        for (const uniform of Object.values(material.uniforms ?? {})) {
          for (const value of [uniform?.value].flat()) if (value?.isTexture) textures.add(value)
        }
      }
    })
    return textures
  }

  // Map textures upload lazily on first sight. Upload the rest a couple of milliseconds
  // per frame, then close the decoded bitmaps: the GPU copy is the only one drawing reads.
  // `budgetMs` may be a function, so the lobby can spend more per frame than live play does.
  async function releaseTextureSources(renderer, { budgetMs = 2, cancelled = () => false } = {}) {
    const uploaded = texture => renderer.properties.get(texture).__version === texture.version
    const budget = typeof budgetMs === 'function' ? budgetMs : () => budgetMs
    const pace = createUploadPace({ budget })
    for (const texture of sceneTextures()) {
      if (texture.isRenderTargetTexture || texture.isVideoTexture || uploaded(texture)) continue
      if (pace.full(texture)) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        if (cancelled()) return 0
        pace.nextFrame()
      }
      pace.upload(texture, () => renderer.initTexture(texture))
    }
    return cancelled() ? 0 : releaseMapBitmapsInSlices(scene, uploaded, budget, cancelled, () => new Promise(resolve => requestAnimationFrame(resolve)))
  }

  // Prepares newly bought weapons off the critical frame: programs compile on the driver's
  // parallel path and textures upload a few milliseconds per frame, so the armory and the first
  // draw of the new viewmodel no longer stall on a synchronous link and a burst of uploads.
  let hotbarWarm = Promise.resolve();
  function warmHotbar(renderer, slots, team = map.team, options = {}) {
    hotbarWarm = hotbarWarm.then(() => warmHotbarNow(renderer, slots, team, options)).catch(error => {
      console.warn('Could not prepare weapon graphics.', error);
    });
    // The owner of the weapons' textures may close their decoded copies now (native-assets.mjs).
    if (onWeaponsUploaded) void hotbarWarm.then(onWeaponsUploaded);
    return hotbarWarm;
  }

  async function warmHotbarNow(renderer, slots, team, { foreground = false } = {}) {
    if (!renderer.isWebGLRenderer || renderer.getRenderTarget()) return;
    const texBudgetMs = foreground ? 45 : 4;
    const yieldTex = foreground ? yieldMacrotask : () => new Promise(resolve => requestAnimationFrame(resolve));
    // A warm-up holds for one renderer and one pair of hands: another glove, glove rig or sleeve brings textures of its own.
    const hands = { info: renderer.info, glove: gloveFor(team), rig: gloveRigFor(team), sleeve: sleeveFor(team) };
    const warmed = asset => {
      const done = warmedHotbar.get(asset);
      return Boolean(done) && Object.keys(hands).every(key => done[key] === hands[key]);
    };
    const pending = [...new Set(slots)].map(slot => [slot, weaponAt(slot)])
      .filter(([slot, asset]) => viewWeapons[slot] && asset && !warmed(asset));
    if (!pending.length) return;
    // Use the display shader path in a tiny target. Weapons still upload their original textures and buffers.
    const target = new THREE.WebGLRenderTarget(4, 4, { colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8' });
    target.isXRRenderTarget = true;
    const mount = model => {
      const parent = model.parent;
      const visible = model.visible;
      const restoreCulling = [];
      model.traverse(node => {
        if (node.isMesh && node.frustumCulled) {
          restoreCulling.push(node);
          node.frustumCulled = false;
        }
      });
      if (parent !== viewmodelScene) viewmodelScene.add(model);
      model.visible = true;
      return () => {
        model.visible = visible;
        if (parent !== viewmodelScene) parent ? parent.add(model) : model.removeFromParent();
        for (const node of restoreCulling) node.frustumCulled = true;
      };
    };
    try {
      for (const [slot, asset] of pending) {
        const model = viewWeapons[slot];
        if (weaponAt(slot) !== asset) continue;
        useLocalWeapon(model, asset, true, gloveFor(team), gloveRigFor(team), sleeveFor(team));
        poseWeapon(model, { weapon: slot }, 0);
        let unmount = mount(model);
        let compiling;
        try {
          renderer.setRenderTarget(target);
          compiling = renderer.compileAsync(model, viewmodelCamera, viewmodelScene);
        } finally {
          renderer.setRenderTarget(null);
          unmount();
        }
        await compiling;
        const textures = new Set();
        model.traverse(node => {
          for (const material of node.material ? [node.material].flat() : []) {
            for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
          }
        });
        const pace = createUploadPace({ budget: () => texBudgetMs });
        for (const texture of textures) {
          if (renderer.properties.get(texture).__version === texture.version) continue;
          if (pace.full(texture)) {
            await yieldTex();
            pace.nextFrame();
          }
          // A weapon released during the wait has closed its images: uploading one would throw.
          if (weaponAt(slot) !== asset) break;
          pace.upload(texture, () => renderer.initTexture(texture));
        }
        if (weaponAt(slot) !== asset) continue;
        // One draw in the tiny target finishes uniform discovery and buffer setup.
        useLocalWeapon(model, asset, true, gloveFor(team), gloveRigFor(team), sleeveFor(team));
        poseWeapon(model, { weapon: slot }, 0);
        unmount = mount(model);
        const autoClear = renderer.autoClear;
        try {
          renderer.autoClear = true;
          renderer.setRenderTarget(target);
          renderer.render(viewmodelScene, viewmodelCamera);
          warmedHotbar.set(asset, hands);
        } finally {
          renderer.setRenderTarget(null);
          renderer.autoClear = autoClear;
          unmount();
        }
      }
    } finally {
      target.dispose();
    }
    // A grenade is also thrown into the world as its world model.
    await warmWorldModels(renderer, pending.map(([slot]) => slot).filter(slot => WEAPONS[slot]?.category === 'Grenade'));
  }

  function releaseWeaponAsset(asset) {
    if (!asset) return;
    stagedActors.releaseWeapon(asset);
    for (const weapon of viewWeapons) {
      if (weapon.userData.local?.source === asset) useLocalWeapon(weapon);
    }
    for (const actor of [playerModel, teammateModel, ...bots]) {
      const weapon = actor?.userData.weapon;
      if (weapon?.userData.local?.source === asset) useLocalWeapon(weapon);
      if (actor?.userData.localActor?.heldAsset === asset) setActorHeldWeapon(actor);
    }
    for (const [id, model] of grenadeModels) {
      if (model.userData.grenadeAsset !== asset) continue;
      model.removeFromParent();
      model.traverse(node => { if (node.isSkinnedMesh) node.skeleton.dispose(); });
      grenadeModels.delete(id);
    }
  }

  // Map geometry uploads, and ANGLE finishes each D3D shader, only at an object's first real draw, so every corner of
  // the map seen for the first time used to hitch (40-375 ms). Draw everything once, unculled, into a tiny display
  // target during loading, and compile the post passes the session will use.
  function applyEditorSky() {
    const id = look.skybox ?? 'map';
    if (id === 'map' && !editorSky) return;
    if (!editorSky) {
      scene.traverse(node => { if (node.name === 'Daylight sky') mapSkies.push([node, node.visible]); });
      editorSky = createCustomSky();
      scene.add(editorSky.mesh);
    }
    const custom = editorSky.set(id, { brightness: look.sky, fog: look.fog, fogColor: look.fogColor });
    for (const [node, visible] of mapSkies) node.visible = custom ? false : visible;
    // A placed sun takes the sky's sun disc and glow with it, so the sky never shows the sun opposite the shadows.
    if (custom && look.sunPlace === 'placed') editorSky.setSunDirection(sunVector(look.sunAzimuth, look.sunElevation));
  }

  /**
   * Sets the sun's softness and fade for the look, and notes when the look moves it (placeSun then moves it). Softness is
   * the PCF filter width the lit shaders sample the shadow map with, so a softer sun reuses the map as it is.
   */
  function applySun() {
    if (!sunLight) return;
    const placed = look.sunPlace === 'placed';
    const state = placed ? `${look.sunAzimuth}|${look.sunElevation}` : 'map';
    if (placed) sunLight.intensity *= horizonFade(look.sunElevation);
    sunLight.shadow.radius = shadowRadiusFor(mapSun.radius, look.sunSoftness);
    if (state === sunState) return;
    sunState = state;
    sunShadowStale = true;
  }

  /**
   * Moves the map's sun to the look's placement (or back to the map's own), refits its shadow map around the same ground
   * and draws the shadow maps again. The light, its shadow and the sky's sun move together, so a throttled preview shows
   * the sun a moment late rather than shadows that no longer fit the light.
   */
  function placeSun() {
    const placed = look.sunPlace === 'placed';
    sunRelit = placed;
    if (placed) aimSunLight(THREE, sunLight, sunVector(look.sunAzimuth, look.sunElevation), mapSun.bounds);
    else restoreMapSun(sunLight, mapSun);
    for (const sky of mapSun.skies) sky.uniforms.sunDirection.value.copy(placed ? vector.copy(sunVector(look.sunAzimuth, look.sunElevation)) : sky.direction);
    for (const shadow of staticShadows) shadow.needsUpdate = true;
    sunShadowStale = false;
    sunShadowDrawnAt = performance.now();
    stillView?.invalidate();
  }

  async function warmWorld(renderer, { motionBlur: blur = false, botEsp: esp = false } = {}) {
    if (!renderer.isWebGLRenderer) return;
    const passes = [];
    if (blur) passes.push((motionBlur ??= createMotionBlurPass()).warm(renderer));
    if (esp) passes.push((botEsp ??= createBotEsp()).warm(renderer));
    // The passes that put a finished frame on the canvas: with and without a grade, as a match can switch between them.
    passes.push(warmPasses(renderer, [...(gradePass ??= createLookPost(csLut)).passes(look), ...presentPass(Boolean(csLut)).passes(),
      ...(stillView?.passes() ?? [])], { cancelled: () => disposed }));
    // The smoke off the gun's own barrel is drawn with the gun, under that scene's lights.
    passes.push(warmHidden(renderer, viewmodelScene, viewmodelCamera, { cancelled: () => disposed }));
    // The first corpse of a session would otherwise build its ragdoll on cold code, on the kill frame.
    if (!ragdollWarmed) {
      const rigSource = map.teamModels?.values().next().value;
      if (rigSource?.scene && map.spawn) {
        warmRagdoll(() => cloneSkeleton(rigSource.scene), ragdollWorld, map.spawn);
        ragdollWarmed = true;
      }
    }
    staticVisibility?.restore();
    const culled = [];
    // Tracers, impacts, sparks, blood and corpse shadows are instanced meshes that stay hidden until the first shot: draw one
    // instance of each, or that shot waits for their shaders and buffers.
    const hidden = [];
    scene.traverse(node => {
      if (node.isMesh && node.frustumCulled) { culled.push(node); node.frustumCulled = false; }
      if (node.isInstancedMesh && (!node.visible || !node.count)) {
        hidden.push([node, node.visible, node.count]);
        node.visible = true;
        node.count = Math.max(1, node.count);
      }
    });
    const target = new THREE.WebGLRenderTarget(8, 8, { colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8' });
    target.isXRRenderTarget = true;
    const previousTarget = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      if (map.sharedNativeAssets) pinCompiledPrograms(renderer);
      passes.push(scopeView.warm(renderer));
    } finally {
      renderer.setRenderTarget(previousTarget);
      for (const node of culled) node.frustumCulled = true;
      for (const [node, visible, count] of hidden) { node.visible = visible; node.count = count; }
      target.dispose();
    }
    passes.push(warmWorldModels(renderer, [...map.weapons?.keys() ?? []].filter(slot =>
      slot === 1 || slot === USP_SLOT || slot === FIREFLY_SLOT || WEAPONS[slot]?.category === 'Grenade')));
    await Promise.all(passes);
  }

  /**
   * Weapons join the world scene mid-round as thrown grenades, the pistol-round bots' pistols (slot 1 or the USP-S) and a
   * runboost teammate's knife, each a copy of the armory's world model. Compile those models against the map's lights and
   * upload their textures a few at a time, so the first throw or pistol round does not link programs and upload mid-play.
   */
  async function warmWorldModels(renderer, slots) {
    const entries = [];
    for (const slot of slots) {
      const asset = map.weapons?.get(slot);
      if (!asset?.scene) continue;
      const models = WEAPONS[slot]?.category === 'Grenade' ? [asset.scene]
        : [asset.socketModel ?? asset.scene, asset.offhandSocketModel, ...(asset.actorParts ?? []).map(part => part.model)];
      entries.push({ slot, asset, models: models.filter(Boolean) });
    }
    if (!entries.length) return;
    const target = new THREE.WebGLRenderTarget(4, 4, { colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8' });
    target.isXRRenderTarget = true;
    const previousTarget = renderer.getRenderTarget();
    const compiling = [];
    try {
      renderer.setRenderTarget(target);
      for (const { models } of entries) for (const model of models) compiling.push(renderer.compileAsync(singlePassTransparent(model), camera, scene));
    } finally {
      renderer.setRenderTarget(previousTarget);
      target.dispose();
    }
    await Promise.all(compiling);
    const pace = createUploadPace({ budget: () => 4 });
    for (const { slot, asset, models } of entries) {
      const textures = new Set();
      for (const model of models) model.traverse(node => {
        for (const material of node.material ? [node.material].flat() : []) {
          for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
        }
      });
      for (const texture of textures) {
        if (pace.full(texture)) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          pace.nextFrame();
        }
        // A weapon released meanwhile (another map, a smaller armory) is not uploaded again.
        if (map.weapons?.get(slot) !== asset) break;
        pace.upload(texture, () => renderer.initTexture(texture));
      }
    }
  }

  return { debugScenes: () => [{ name: 'world', scene }, { name: 'viewmodel', scene: viewmodelScene }], draw, dispose, prewarm, warmWorld, warmHotbar, releaseWeaponAsset, releaseTextureSources,
    setGloveStyles(next) {
      gloves = { ct: gloveStyleId(next?.ct ?? gloves.ct), t: gloveStyleId(next?.t ?? gloves.t) };
    },
    // Also true once vertex arrays are released: a restored context can re-upload neither.
    textureSourcesReleased: () => mapTextureSourcesReleased(scene) || Boolean(scene.userData.geometrySources?.released),
    setMirageColorGrade(contrast, saturation) {
      if (setMirageColorGrade(scene, contrast, saturation)) stillView?.invalidate();
    },
    /** CS map debug render mode (cs-look.mjs CS_DEBUG_VIEWS): lightmap shadow, irradiance, roughness, metalness, normals. */
    setCsDebugView(mode) {
      if (setCsDebugView(mode)) stillView?.invalidate();
    },
    /** Applies an editor look (see editor-look.mjs) to this map's lighting, fog and final grade. */
    setLook(next) {
      look = next ?? DEFAULT_LOOK;
      applyEditorSky();
      const lit = applySceneLook(scene, look);
      // Colour, strength and softness leave a shadow map as it is; only a moved sun draws them again (placeSun, in draw).
      applySun();
      if (lit) {
        viewmodelFill.intensity = 1.4 * look.ambient;
        if (viewmodelHemisphere && sceneFill) {
          viewmodelHemisphere.intensity = sceneFill.intensity * 0.75;
          // The weapon takes the scene's ambient tint too, so it is not lit by daylight in a night look.
          viewmodelHemisphere.color.copy(sceneFill.color);
          viewmodelHemisphere.groundColor.copy(sceneFill.groundColor);
        }
      }
      stillView?.invalidate();
    },
    /** The hitbox capsules on a live bot's drawn bones, in its own frame, or null when it was not drawn (match.mjs hitboxPose). */
    botHitboxes: index => bots[index] ? rigHitboxes.read(bots[index], true) : null,
    /**
     * Where a bone of somebody in a take is, for a camera fixed to it (camera-subject.mjs): { x, y, z, q } in the world, or null on a
     * body that has none. `index` is a bot, or undefined for the recorded player. The body is posed the way draw() poses it.
     */
    bodyPart(pose, index, boneName, time) {
      const staged = pose.staged?.list.find(entry => entry.index === (index ?? PLAYER_ENTRY));
      if (staged) {
        useRagdollTuning(pose.ragdoll);
        const bone = stagedActors.boneOf(staged, pose, boneName, time);
        if (!bone) return null;
        const place = new THREE.Vector3(), turn = new THREE.Quaternion();
        bone.matrixWorld.decompose(place, turn, new THREE.Vector3());
        return { x: place.x, y: place.y, z: place.z, q: turn.toArray() };
      }
      const row = index === undefined ? null : pose.bots?.[index];
      const model = index === undefined ? playerModel : bots[index];
      const team = pose.team === 'ct' ? 'ct' : 't';
      const enemy = index !== undefined && index >= alliedBotCount(pose);
      const source = map.teamModels?.get(enemy ? (team === 'ct' ? 't' : 'ct') : team);
      if (!source || !model || (index !== undefined && !row)) return null;
      if (index === undefined) useLocalActor(model, source, 'ally');
      else useLocalActor(model, source, enemy ? 'enemy' : 'ally', { outline: false });
      const local = model.userData.localActor;
      const bone = local?.cs2 && local.model.getObjectByName(boneName);
      if (!bone) return null;
      if (row) holdBotWeapon(model, pose);
      else holdRunnerWeapon(pose);
      useRagdollTuning(pose.ragdoll);
      const dead = row ? row[5] === 0 : pose.health === 0;
      const extra = { anim: (row ? pose.botAnim?.[index] : pose.anim) ?? null, death: null, world: ragdollWorld };
      if (dead) {
        extra.anim = null;
        extra.death = row ? fillDeath({}, pose.botDeathElapsed?.[index] ?? LONG_DEAD_SECONDS, pose.botDeathZones?.[index] ?? 'body', pose.botDeathCrouched?.[index], index,
          pose.botDeathYaws?.[index], pose.botDeathAnim?.[index], pose.botDeathPitches?.[index], pose.botDeathPoints?.[index])
          : fillDeath({}, pose.deathAge ?? LONG_DEAD_SECONDS, pose.deathZone, pose.deathCrouched ?? pose.crouched, 0, pose.deathYaw, pose.deathAnim, pose.deathPitch, pose.deathPoint);
      }
      const speed = row ? pose.botSpeeds?.[index] ?? 0 : Math.hypot(pose.vx, pose.vz);
      poseActor(model, row ? { x: row[0], y: row[1], z: row[2], yaw: row[3], pitch: row[4], shot: !dead && row[6], botIndex: index } : pose, time, speed, extra);
      model.matrixWorldAutoUpdate = true;
      bone.updateWorldMatrix(true, false);
      const place = new THREE.Vector3(), turn = new THREE.Quaternion();
      bone.matrixWorld.decompose(place, turn, new THREE.Vector3());
      return { x: place.x, y: place.y, z: place.z, q: turn.toArray() };
    },
    /** `find(slot, id)` is the paint of a gun an actor holds in a finish of his own, or undefined while it loads. */
    setStagedFinishes(find) { stagedFinish = find; },
    stagedBodies: () => stagedActors.count,
    /** The camera of the last drawn frame, as a free-camera pose. */
    cameraState: () => ({ ...lastCamera }),
    /** True when a throttled preview frame left the moved sun's shadow behind and the next frame would draw it. */
    sunShadowDue,
    /**
     * Hands over the frame pipeline (frame-pipeline.mjs) and its settings { mode, scale, sharpness, samples, resolution },
     * which are kept, not copied. Without a pipeline the view makes one of its own.
     */
    setFrame(shared, settings) {
      framePipeline = shared ?? null;
      if (settings) frameSettings = settings;
    },
    /** Waits until smoke and fire can be drawn: an export must not start without their pictures. */
    utilityReady: renderer => utilityFx.prepare(renderer, camera),
    /** The next frame starts the temporal history fresh (a cut, a seek, a new take). */
    resetFrame() { frameReset = true; },
    /** The sun for the World page: the map's own direction (degrees) and whether this map has a sun to move. */
    sunInfo: () => mapSun ? { available: true, azimuth: mapSun.azimuth, elevation: mapSun.elevation } : { available: false, azimuth: 0, elevation: 45 },
    camera,
    frustum: viewFrustum,
    scene,
    raycast(x, y) {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(x, y), camera);
      return ray.intersectObjects(scene.children, true).slice(0, 6).map(hit => ({
        name: hit.object.name, type: hit.object.type, material: hit.object.material?.name || hit.object.material?.type || '',
        batchId: hit.batchId, point: hit.point.toArray(),
        color: hit.object.isBatchedMesh && Number.isInteger(hit.batchId) ? hit.object.getColorAt(hit.batchId, new THREE.Vector4()).toArray() : null,
      }));
    },
  };
}

// Third-person weapon deploy ("draw") layer for the CS2 team rigs. The clips are the real CS2 world-model deploys
// (animation/anims/world/<class>/<weapon>/draw_<weapon> and draw_crouch_<weapon>), written onto the rigs by
// tools/cs2/build-team-animations.py as upper-body tracks only (spine, neck, head, arms, fingers, weapon socket): the
// legs keep the locomotion pose under them, like the upper-body deploy layer of the CS2 graph.
//
// The layer runs after the mixer posed the locomotion: it samples the stand and crouch clip at `seconds`, blends the two by
// the stance and writes the result over the bones with a weight that holds at 1 and fades out over the clip's last
// FADE_OUT seconds. Like actor-anim.mjs it is a pure function of its arguments, so scrubbing and export sub-frames match.
// The caller must invalidate the cs2 rig afterwards, because the mixer skips bones whose blended value did not change.
import * as THREE from 'three';

/** Seconds over which the deploy hands the upper body back to the locomotion pose. */
export const DRAW_FADE_OUT = 0.25;

// App armory slot -> the CS2 clip suffix of its own deploy (draw_<suffix>, draw_crouch_<suffix>).
const SLOT_DRAWS = Object.freeze({
  0: 'ak', 1: 'glock', 12: 'karambit', 32: 'p250', 33: 'm9', 34: 'default_t', 35: 'default_ct', 36: 'butterfly',
  37: 'grenade', 38: 'grenade', 39: 'grenade', 40: 'molotov', 41: 'grenade', 42: 'grenade',
  43: 'awp', 44: 'deagle', 45: 'usp', 46: 'fiveseven', 47: 'tec9', 48: 'cz75a', 49: 'hkp', 50: 'revolver',
  51: 'm4a4', 52: 'm4a1s', 53: 'galilar', 54: 'famas', 55: 'sg556', 56: 'aug', 57: 'ssg08', 58: 'g3sg1', 59: 'scar20',
  60: 'mp9', 61: 'mac10', 62: 'mp7', 63: 'mp5sd', 64: 'ump45', 65: 'p90', 66: 'bizon', 67: 'nova', 68: 'xm1014',
  69: 'sawedoff', 70: 'mag7', 71: 'elite', 72: 'm249', 73: 'negev',
  74: 'bayonet', 75: 'flip', 76: 'gut', 77: 'tactical', 78: 'falchion', 79: 'bowie', 80: 'push', 81: 'ursus', 82: 'navaja',
  83: 'stiletto', 84: 'talon', 85: 'css', 86: 'cord', 87: 'canis', 88: 'outdoor', 89: 'skeleton', 90: 'kukri',
});
// Weapons without a CS2 deploy of their own use their class default (the CS2 graph's fallback, when the rig carries it),
// else a representative CS2 weapon of the class.
const TYPE_DRAWS = Object.freeze({ Pistol: ['pistol', 'glock'], Melee: ['knife', 'default_t'], Grenade: ['grenade'] });
const RIFLE_DRAWS = Object.freeze(['rifle', 'ak']);
// Crouch deploys Valve named off the pattern.
const CROUCH_NAMES = Object.freeze({ mp9: 'draw__crouch_mp9', usp: 'draw_crouch_pistol' });

/** The CS2 clip suffix of an armory slot's weapon (draw_<suffix>, hold_<suffix>), or undefined. */
export const weaponClipSuffix = slot => SLOT_DRAWS[slot];

/** The deploy clip names for an armory slot ({ stand, crouch }), falling back to the class default; null without clips. */
export function drawClipNames(animations, slot, type) {
  if (!animations) return null;
  for (const suffix of [SLOT_DRAWS[slot], ...(TYPE_DRAWS[type] ?? RIFLE_DRAWS), ...RIFLE_DRAWS]) {
    if (!suffix) continue;
    const stand = `draw_${suffix}`;
    if (!animations[stand]) continue;
    const crouch = CROUCH_NAMES[suffix] ?? `draw_crouch_${suffix}`;
    return { stand, crouch: animations[crouch] ? crouch : stand };
  }
  return null;
}

/** Weight of the deploy layer `seconds` into a clip of `duration`: 1, fading to 0 over the last DRAW_FADE_OUT seconds. */
export function drawWeight(seconds, duration) {
  if (!(seconds >= 0) || !(seconds < duration)) return 0;
  const fade = Math.min(DRAW_FADE_OUT, duration * 0.5);
  const u = (duration - seconds) / fade;
  return u >= 1 ? 1 : u * u * (3 - 2 * u);
}

// clip -> [{ node, property ('quaternion' | 'position'), interpolant }], shared by every actor made from the same rig.
const samplerCache = new WeakMap();
function samplersFor(clip) {
  let samplers = samplerCache.get(clip);
  if (!samplers) {
    samplers = [];
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      if (propertyName !== 'quaternion' && propertyName !== 'position') continue;
      samplers.push({ key: `${nodeName}.${propertyName}`, node: nodeName, property: propertyName, interpolant: track.createInterpolant() });
    }
    samplerCache.set(clip, samplers);
  }
  return samplers;
}

const standQ = new THREE.Quaternion(), crouchQ = new THREE.Quaternion();
const standV = new THREE.Vector3(), crouchV = new THREE.Vector3();
const hips = new THREE.Quaternion(), hipsCrouch = new THREE.Quaternion();
const REFERENCE_KEY = 'pelvis.quaternion', TORSO = 'spine_0';

/**
 * Writes the deploy pose over the bones of `model`. A clip that carries the pelvis's turn is layered in the model's space, as CS2
 * does: the torso points where the clip has it although the legs (a strafe, a ladder) turn the pelvis under it. `state` is per actor scratch (bone lookup cache). Returns the weight
 * used (0 = nothing written).
 */
export function poseDraw(state, model, animations, names, seconds, stance, weightScale = 1) {
  const stand = animations?.[names?.stand];
  if (!stand) return 0;
  const weight = drawWeight(seconds, stand.duration) * weightScale;
  if (!(weight > 1e-3)) return 0;
  const crouchClip = animations[names.crouch];
  const crouchAmount = crouchClip && crouchClip !== stand ? Math.min(1, Math.max(0, stance || 0)) : 0;
  const bones = state.bones ??= new Map();
  const boneFor = name => {
    if (!bones.has(name)) bones.set(name, model.getObjectByName(name) ?? null);
    return bones.get(name);
  };
  const crouchSamplers = crouchAmount > 1e-3 ? new Map(samplersFor(crouchClip).map(s => [s.key, s])) : null;
  const standTime = Math.min(seconds, stand.duration);
  const crouchTime = crouchAmount > 1e-3 ? Math.min(seconds, crouchClip.duration) : 0;
  let turned = false;
  const reference = samplersFor(stand).find(sampler => sampler.key === REFERENCE_KEY), pelvis = reference && boneFor('pelvis');
  if (pelvis) {
    hips.fromArray(reference.interpolant.evaluate(standTime));
    const other = crouchSamplers?.get(REFERENCE_KEY);
    if (other) hips.slerp(hipsCrouch.fromArray(other.interpolant.evaluate(crouchTime)), crouchAmount);
    hips.premultiply(hipsCrouch.copy(pelvis.quaternion).invert());
    turned = true;
  }
  for (const sampler of samplersFor(stand)) {
    if (sampler.key === REFERENCE_KEY) continue;
    const bone = boneFor(sampler.node);
    if (!bone) continue;
    const other = crouchSamplers?.get(sampler.key);
    const a = sampler.interpolant.evaluate(standTime);
    if (sampler.property === 'quaternion') {
      standQ.fromArray(a);
      if (other) standQ.slerp(crouchQ.fromArray(other.interpolant.evaluate(crouchTime)), crouchAmount);
      if (turned && sampler.node === TORSO) standQ.premultiply(hips);
      bone.quaternion.slerp(standQ, weight);
    } else {
      standV.fromArray(a);
      if (other) standV.lerp(crouchV.fromArray(other.interpolant.evaluate(crouchTime)), crouchAmount);
      bone.position.lerp(standV, weight);
    }
  }
  return weight;
}

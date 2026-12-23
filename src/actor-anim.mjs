// CS2-native third-person posing for skinned team rigs: turns the pose data of anim-gait.mjs (ground grid, air grid,
// ladder) into AnimationMixer weights and times. Everything is a pure function of its arguments: every action
// is paused, time and weight are set explicitly and the mixer is advanced by 0, so scrubbing backwards, seeking and
// export sub-frames give identical poses (the same contract as poseActor in view.mjs).
import { AdditiveAnimationBlendMode } from 'three';
import { airBlend, CROUCH_U, DIRECTIONS, gaitClipTime, gaitRate, ladderBlend, landingScrub, locomotionBlend, slowInAirWeight } from './anim-gait.mjs';
import { DEATH_CLIP_NAMES } from './death-clips.mjs';

const EPS = 1e-3;
/** Seconds the jump clip fades in over the ground pose (a jump takeoff) and a ledge walk-off ramps in over. */
const JUMP_FADE_IN = 0.2, FALL_FADE_IN = 1;
/** Seconds the jump clip hands over to the landing scrub (the graph switches at 0 s; a short fade hides the tucked-frame pop). */
const JUMP_HANDOVER = 0.15;
/** Seconds the air pose fades out on touchdown. */
const LAND_FADE = 0.12;
/** The slow `inair` clip plays at half speed. */
const SLOW_RATE = 0.5;
const SLOW_SUFFIX = '_slow';

const clamp01 = value => (value <= 0 ? 0 : value >= 1 ? 1 : value);

const AIR_KEYS = Object.freeze(['stand', 'n', 'e', 's', 'w']);
const GROUND = Object.freeze(Object.fromEntries(['run', 'walk', 'crouch'].map(family =>
  [family, Object.freeze(Object.fromEntries(DIRECTIONS.map(direction => [direction, `${family}_${direction}`])))])));
const airNames = prefix => Object.freeze(AIR_KEYS.map(key => `${prefix}_${key}`));
const AIR = Object.freeze({
  jump: airNames('jump'), jumpCrouch: airNames('jump_crouch'), inair: airNames('inair'), inairCrouch: airNames('inair_crouch'),
  slow: airNames('inair').map(name => name + SLOW_SUFFIX), slowCrouch: airNames('inair_crouch').map(name => name + SLOW_SUFFIX),
});
const LADDER_SUFFIXES = ['neg135', 'neg90', 'neg45', '', '45', '90', '135'];
const ladderSet = (branch, kind) => Object.freeze(Object.fromEntries(LADDER_SUFFIXES.map(suffix => [suffix, `ladder_${branch}_${kind}${suffix ? '_' + suffix : ''}`])));
const LADDER = Object.freeze({
  front: Object.freeze({ fast: ladderSet('facing', 'fast'), crouch: ladderSet('facing', 'crouch') }),
  back: Object.freeze({ fast: ladderSet('back', 'fast'), crouch: ladderSet('back', 'crouch') }),
});
const REQUIRED = Object.freeze({
  locomotion: [...Object.values(GROUND).flatMap(set => Object.values(set)), 'idle', 'crouch'],
  air: [...AIR.jump, ...AIR.jumpCrouch, ...AIR.inair, ...AIR.inairCrouch],
  ladder: [...Object.values(LADDER).flatMap(branch => Object.values(branch).flatMap(set => Object.values(set)))],
  death: DEATH_CLIP_NAMES,
});

/**
 * Which CS2 clip families a rig carries (detected by clip name): `locomotion` (idle, 8-way run / walk / crouch-walk),
 * `air` (jump_* and inair_*), `ladder`, `death`. Returns null for rigs without any of them (old packs, Valorant agents).
 */
export function detectCs2Clips(animations) {
  if (!animations) return null;
  const flags = {};
  let any = false;
  for (const [family, names] of Object.entries(REQUIRED)) {
    flags[family] = names.every(name => Boolean(animations[name]));
    any ||= flags[family];
  }
  return any ? flags : null;
}

// The slow in-air clip needs its own action (it is sampled at a different time than the scrubbed pose of the same
// clip), so each source rig gets one cloned set, shared by every actor made from it.
const slowClips = new WeakMap();
function slowClipFor(animations, name) {
  let cache = slowClips.get(animations);
  if (!cache) slowClips.set(animations, cache = new Map());
  let clip = cache.get(name);
  if (!clip) {
    clip = animations[name].clone();
    clip.name = name + SLOW_SUFFIX;
    cache.set(name, clip);
  }
  return clip;
}

function fract(value) {
  const t = value % 1;
  return t < 0 ? t + 1 : t;
}

/**
 * Mixer-side state of one actor: lazily created paused actions (one per clip, created the first time a clip is
 * needed), the weights of the current frame and the settled-corpse key.
 */
export function createCs2Rig(mixer, animations, flags) {
  const entries = new Map();
  const list = [];
  let stamp = 0;
  let total = 0;
  let stale = false;
  let holdCrouch = 0;
  const layer = (name, weight, scale) => {
    const entry = weight > EPS ? entryFor(name) : null;
    if (!entry) return;
    entry.stamp = stamp;
    entry.weight = weight * scale; // commit divides every weight by the blend's total
    entry.time = 0;
  };
  // The stance swaps a clip for its knife_<clip> or pistol_<clip> twin (the CS2 stances) when the rig carries one. A swapped
  // name is built once: this runs for every clip of every frame.
  const swaps = { knife: new Map(), pistol: new Map() };
  const stanced = name => {
    const known = swaps[rig.stance];
    if (!known) return name;
    let swapped = known.get(name);
    if (swapped === undefined) {
      const base = name.endsWith(SLOW_SUFFIX) ? name.slice(0, -SLOW_SUFFIX.length) : name;
      known.set(name, swapped = animations[`${rig.stance}_${base}`] ? `${rig.stance}_${name}` : name);
    }
    return swapped;
  };
  const entryFor = name => {
    let entry = entries.get(name);
    if (entry) return entry;
    const clip = animations[name] ?? (name.endsWith(SLOW_SUFFIX) && animations[name.slice(0, -SLOW_SUFFIX.length)]
      ? slowClipFor(animations, name.slice(0, -SLOW_SUFFIX.length)) : null);
    if (!clip) return null;
    if (name.startsWith('hold_')) clip.blendMode = AdditiveAnimationBlendMode;
    const action = mixer.clipAction(clip);
    action.play();
    action.paused = true;
    action.setEffectiveWeight(0);
    entry = { name, action, duration: Math.max(clip.duration, 1e-3), weight: 0, time: 0, stamp: -1, live: false };
    entries.set(name, entry);
    list.push(entry);
    return entry;
  };
  const rig = {
    flags,
    /** 'rifle' (the rig's own clips), 'knife' or 'pistol': the CS2 stance of the held weapon (actor-hold.mjs holdStance). */
    stance: 'rifle',
    /** The held weapon's additive hold clips { stand, crouch } (actor-hold.mjs holdClipNames), or null. */
    hold: null,
    /** Clip name -> { action, duration, weight, time, ... } of every clip used so far (read-only, for tests and tools). */
    entries,
    duration: name => entryFor(stanced(name))?.duration ?? 1,
    /**
     * Call after the bones were posed from outside the mixer (the corpse ragdoll): the mixer skips writing a bone whose
     * blended value did not change since its last write, so the next commit must be told to write every bone again.
     */
    invalidate() {
      stale = true;
    },
    begin(crouch = 0) {
      stamp += 1;
      holdCrouch = clamp01(crouch);
      total = 0;
    },
    /** Adds `weight` of clip `name` at a normalised time `u` (0..1 of its duration). */
    add(name, weight, u) {
      if (!(weight > EPS)) return;
      const entry = entryFor(stanced(name));
      if (!entry) return;
      rig.addSeconds(name, weight, u * entry.duration);
    },
    /** Adds `weight` of clip `name` at `seconds` into the clip (clamped to its length). */
    addSeconds(name, weight, seconds) {
      if (!(weight > EPS)) return;
      const entry = entryFor(stanced(name));
      if (!entry) return;
      if (entry.stamp !== stamp) {
        entry.stamp = stamp;
        entry.weight = 0;
        entry.time = Math.min(Math.max(0, seconds), entry.duration);
      }
      entry.weight += weight;
      total += weight;
    },
    /** Normalises the weights to 1, writes them and the times to the actions and advances the mixer by 0. */
    commit() {
      if (total <= 0) rig.addSeconds('idle', 1, 0);
      const scale = 1 / total;
      if (rig.hold) {
        // On top of the blend, not part of it: an additive action adds its whole weight.
        const { stand, crouch } = rig.hold;
        layer(stand, crouch === stand ? 1 : 1 - holdCrouch, total);
        if (crouch !== stand) layer(crouch, holdCrouch, total);
      }
      let changed = stale;
      for (const entry of list) {
        if (entry.stamp === stamp) {
          const weight = entry.weight * scale;
          if (entry.live && entry.action.time === entry.time && entry.action.getEffectiveWeight() === weight) continue;
          entry.action.time = entry.time;
          entry.action.setEffectiveWeight(weight);
          entry.live = true;
          changed = true;
        } else if (entry.live) {
          entry.action.setEffectiveWeight(0);
          entry.live = false;
          changed = true;
        }
      }
      if (!changed) return;
      if (stale) {
        // Poison the last write of every property (the next update fills the other slot) so the mixer applies all of them.
        const last = mixer._accuIndex;
        for (const binding of mixer._bindings ?? []) binding.buffer[(last + 1) * binding.valueSize] = NaN;
        stale = false;
      }
      mixer.update(0);
    },
  };
  // The legacy idle / crouch actions are the same cached actions: register them so their construction-time weight is zeroed.
  entryFor('idle');
  entryFor('crouch');
  return rig;
}

function addGround(rig, anim, weight) {
  if (weight <= EPS) return;
  const blend = locomotionBlend(anim.fwd, anim.left, anim.crouch, anim.walk);
  rig.add('idle', weight * blend.idle, 0);
  rig.add('crouch', weight * blend.idleCrouch, 0);
  for (const family of ['run', 'walk', 'crouch']) {
    for (const direction of DIRECTIONS) {
      const w = blend[family][direction];
      if (w > EPS) rig.add(GROUND[family][direction], weight * w, gaitClipTime(family, direction, anim.phase));
    }
  }
}

function addAir(rig, anim, weight, landing) {
  if (weight <= EPS) return;
  const crouch = clamp01(anim.crouch);
  const riding = !landing && anim.riding === true;
  const height = landing || riding ? 0 : Math.max(0, anim.height || 0);
  const airTime = landing ? 0 : Math.max(0, anim.airTime || 0);
  const jumpStand = rig.duration('jump_stand'), jumpCrouch = rig.duration('jump_crouch_stand');
  const jumpSeconds = jumpStand + (jumpCrouch - jumpStand) * crouch;
  const jumping = !landing && !riding && anim.jumped === true;
  const jumpPart = jumping ? (airTime < jumpSeconds ? 1 : 1 - clamp01((airTime - jumpSeconds) / JUMP_HANDOVER)) : 0;
  const stand = airBlend(anim.fwd, anim.left);
  const crouched = crouch > EPS ? airBlend(anim.fwd, anim.left, CROUCH_U) : null;
  if (jumpPart > EPS) {
    for (let i = 0; i < AIR_KEYS.length; i += 1) {
      rig.addSeconds(AIR.jump[i], weight * jumpPart * (1 - crouch) * stand[AIR_KEYS[i]], airTime);
      if (crouched) rig.addSeconds(AIR.jumpCrouch[i], weight * jumpPart * crouch * crouched[AIR_KEYS[i]], airTime);
    }
  }
  const landingPart = 1 - jumpPart;
  if (landingPart <= EPS) return;
  // landing_blend: a pose scrub of inair_* by the height above the ground, drifting to the slow clip as the ground falls away.
  const slow = slowInAirWeight(height);
  const slowSeconds = Math.max(0, airTime - (jumping ? jumpSeconds : 0)) * SLOW_RATE;
  const scrubStand = landingScrub(height, 0), scrubCrouch = landingScrub(height, 1);
  for (let i = 0; i < AIR_KEYS.length; i += 1) {
    const key = AIR_KEYS[i];
    const standWeight = weight * landingPart * (1 - crouch) * stand[key];
    rig.add(AIR.inair[i], standWeight * (1 - slow), scrubStand);
    rig.addSeconds(AIR.slow[i], standWeight * slow, slowSeconds);
    if (crouched) {
      const crouchWeight = weight * landingPart * crouch * crouched[key];
      rig.add(AIR.inairCrouch[i], crouchWeight * (1 - slow), scrubCrouch);
      rig.addSeconds(AIR.slowCrouch[i], crouchWeight * slow, slowSeconds);
    }
  }
}

// The body keeps facing along the view: the clips themselves turn the hips and feet to the ladder (see ladderBlend).
function addLadder(rig, anim, weight) {
  const u = fract(anim.ladderPhase || 0);
  const turn = anim.ladderTurn ?? Number(anim.ladderBack === true);
  for (const back of [false, true]) {
    const share = weight * (back ? turn : 1 - turn);
    if (share <= EPS) continue;
    // The branch on its way out stays on the side it was left from: past straight away (or straight at the ladder) its clips
    // would swap left for right.
    let angle = anim.ladderAngle || 0;
    if (back !== (anim.ladderBack === true) && angle * (anim.ladderSide || 0) < 0) angle = (back ? 0.1 : 179.9) * anim.ladderSide;
    const blend = ladderBlend(angle, anim.crouch, back);
    const names = LADDER[blend.branch];
    for (const [suffix, part] of blend.stand) rig.add(names.fast[suffix], part * share, u);
    for (const [suffix, part] of blend.crouch) rig.add(names.crouch[suffix], part * share, u);
  }
}

/** An anim object for callers without gait data (teammates, old callers): forward motion at `speed`, stance `crouch`. */
export function syntheticAnim(out, speed, crouch, time) {
  const moving = Math.max(0, Number(speed) || 0);
  out.fwd = moving;
  out.left = 0;
  out.speed = moving;
  out.walk = false;
  out.crouch = clamp01(Number(crouch) || 0);
  out.phase = (Number(time) || 0) * gaitRate(moving, 0, out.crouch, false);
  out.air = false;
  out.jumped = false;
  out.airTime = 0;
  out.height = 0;
  out.landAge = 99;
  out.riding = false;
  out.ladder = false;
  out.ladderPhase = 0;
  out.ladderAngle = 0;
  out.ladderBack = false;
  out.ladderWeight = 0;
  out.ladderTurn = 0;
  out.ladderUnder = null;
  out.ladderHeld = 0;
  out.ladderSide = 0;
  out.ladderExit = false;
  return out;
}

// The body off the ladder: ground grid, jump, in-air and landing.
function addBody(rig, anim, weight) {
  if (weight <= EPS) return;
  if (!rig.flags.air || (anim.air !== true && !(anim.landAge < LAND_FADE))) {
    addGround(rig, anim, weight);
    return;
  }
  const landing = anim.air !== true;
  // Off a ladder there is no step on the ground to come from: the ladder pose itself hands over to the air pose.
  const airWeight = landing ? 1 - anim.landAge / LAND_FADE
    : anim.riding === true || anim.ladderExit === true ? 1 : clamp01(anim.airTime / (anim.jumped === true ? JUMP_FADE_IN : FALL_FADE_IN));
  addGround(rig, anim, weight * (1 - airWeight));
  addAir(rig, anim, weight * airWeight, landing);
}

/** Poses a living actor from gait data: the body on the ground or in the air, and the ladder over it while it fades in or out. */
export function poseCs2Alive(rig, anim) {
  rig.begin(anim.crouch);
  const ladder = rig.flags.ladder ? clamp01(anim.ladderWeight ?? Number(anim.ladder === true)) : 0;
  addLadder(rig, anim, ladder);
  // Under a fresh grab the body holds what it was doing before it.
  const held = anim.ladderUnder ? Math.min(1 - ladder, anim.ladderHeld ?? 1) : 0;
  if (held > 0) addBody(rig, anim.ladderUnder, held);
  addBody(rig, anim, 1 - ladder - held);
  rig.commit();
}

// CS2-native third-person posing for skinned team rigs: turns the pose data of anim-gait.mjs (ground grid, air grid,
// ladder, death) into AnimationMixer weights and times. Everything is a pure function of its arguments: every action
// is paused, time and weight are set explicitly and the mixer is advanced by 0, so scrubbing backwards, seeking and
// export sub-frames give identical poses (the same contract as poseActor in view.mjs).
import { airBlend, CROUCH_U, DIRECTIONS, gaitClipTime, gaitRate, ladderBlend, landingScrub, locomotionBlend, slowInAirWeight } from './anim-gait.mjs';
import { corpseYaw, deathBehind, deathLift, DEATH_BLEND_CROUCH, DEATH_BLEND_STAND, DEATH_CLIP_NAMES, DEATH_TURN_SECONDS, pickDeathClip } from './death-clips.mjs';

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
const smooth01 = value => { const x = clamp01(value); return x * x * (3 - 2 * x); };
const wrapRadians = angle => ((angle + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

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
  const entryFor = name => {
    let entry = entries.get(name);
    if (entry) return entry;
    const clip = animations[name] ?? (name.endsWith(SLOW_SUFFIX) && animations[name.slice(0, -SLOW_SUFFIX.length)]
      ? slowClipFor(animations, name.slice(0, -SLOW_SUFFIX.length)) : null);
    if (!clip) return null;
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
    /** Clip name -> { action, duration, weight, time, ... } of every clip used so far (read-only, for tests and tools). */
    entries,
    /** Radians added to the view yaw for the actor's body (ladders align the body with the ladder, not the camera). */
    bodyYaw: 0,
    /** Key of the last settled-corpse pose; the view skips the mixer while it repeats. */
    deathKey: null,
    duration: name => entryFor(name)?.duration ?? 1,
    begin() {
      stamp += 1;
      total = 0;
    },
    /** Adds `weight` of clip `name` at a normalised time `u` (0..1 of its duration). */
    add(name, weight, u) {
      if (!(weight > EPS)) return;
      const entry = entryFor(name);
      if (!entry) return;
      rig.addSeconds(name, weight, u * entry.duration);
    },
    /** Adds `weight` of clip `name` at `seconds` into the clip (clamped to its length). */
    addSeconds(name, weight, seconds) {
      if (!(weight > EPS)) return;
      const entry = entryFor(name);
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
      for (const entry of list) {
        if (entry.stamp === stamp) {
          entry.action.time = entry.time;
          entry.action.setEffectiveWeight(entry.weight * scale);
          entry.live = true;
        } else if (entry.live) {
          entry.action.setEffectiveWeight(0);
          entry.live = false;
        }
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

function addLadder(rig, anim) {
  const blend = ladderBlend(anim.ladderAngle || 0, anim.crouch, anim.ladderBack);
  const names = LADDER[blend.branch];
  const u = fract(anim.ladderPhase || 0);
  for (const [suffix, weight] of blend.stand) rig.add(names.fast[suffix], weight, u);
  for (const [suffix, weight] of blend.crouch) rig.add(names.crouch[suffix], weight, u);
  // The graph keys the clips by the view yaw relative to the ladder, so the body itself is aligned with the ladder
  // (facing into it, or away from it for the back branch) and the clip carries the partial twist towards the view.
  const angle = (anim.ladderAngle || 0) * Math.PI / 180;
  rig.bodyYaw = -angle + (blend.branch === 'back' ? Math.PI : 0);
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
  return out;
}

/** Poses a living actor from gait data: ground grid, jump / in-air / landing, or ladder. */
export function poseCs2Alive(rig, anim) {
  rig.begin();
  rig.bodyYaw = 0;
  const { flags } = rig;
  if (anim.ladder === true && flags.ladder) addLadder(rig, anim);
  else if (flags.air && (anim.air === true || anim.landAge < LAND_FADE)) {
    const landing = anim.air !== true;
    const airWeight = landing ? 1 - anim.landAge / LAND_FADE
      : anim.riding === true ? 1 : clamp01(anim.airTime / (anim.jumped === true ? JUMP_FADE_IN : FALL_FADE_IN));
    addGround(rig, anim, 1 - airWeight);
    addAir(rig, anim, airWeight, landing);
  } else addGround(rig, anim, 1);
  rig.deathKey = null;
  rig.commit();
}

/**
 * Plan of a death for `death` = { elapsed, zone, crouched, index, yaw, bulletYaw } (real seconds since the kill, the
 * victim's own yaw, the bullet's world yaw or NaN): clip, clip time, weight of the clip against the alive pose, the
 * yaw the corpse faces and the height it is lifted so no vertex sinks into the floor. Fills and returns `plan`.
 */
export function planDeath(rig, death, plan = {}) {
  const behind = deathBehind(death.yaw, death.bulletYaw);
  const clip = pickDeathClip(death.zone, death.index, behind);
  const seconds = Math.min(Math.max(0, death.elapsed), rig.duration(clip));
  plan.clip = clip;
  plan.time = seconds;
  plan.crouched = Boolean(death.crouched);
  plan.blend = smooth01(death.elapsed / (plan.crouched ? DEATH_BLEND_CROUCH : DEATH_BLEND_STAND));
  const target = corpseYaw(death.yaw, death.bulletYaw, clip);
  plan.yaw = death.yaw + wrapRadians(target - death.yaw) * smooth01(death.elapsed / DEATH_TURN_SECONDS);
  plan.lift = deathLift(clip, seconds);
  return plan;
}

/**
 * Poses a victim from its plan. Returns false when the pose is a repeat of the last settled one (clip held on its last
 * frame, blends finished), in which case the mixer is not touched.
 */
export function poseCs2Dead(rig, plan) {
  const key = rig.deathKey;
  if (key && key.clip === plan.clip && key.time === plan.time && key.crouched === plan.crouched && key.blend === plan.blend) return false;
  rig.begin();
  rig.bodyYaw = 0;
  const stance = plan.crouched ? 1 : 0;
  rig.add('idle', (1 - plan.blend) * (1 - stance), 0);
  rig.add('crouch', (1 - plan.blend) * stance, 0);
  rig.addSeconds(plan.clip, plan.blend, plan.time);
  rig.deathKey = { clip: plan.clip, time: plan.time, crouched: plan.crouched, blend: plan.blend };
  rig.commit();
  return true;
}

// Pure pose maths for CS2-native third-person animation (no THREE, no DOM).
//
// CS2's worldmodel graph turns a handful of game parameters into clip weights: an 8-way ground grid
// (walk 136, run 225, crouch 96 u/s rings, fixed cadence), a 5-way air grid scrubbed by the height above
// the ground, and a ladder pose scrub keyed by the yaw relative to the ladder. This module reproduces those
// parameters and weights from the app's own motion data.
//
// Conventions (src/movement.mjs): metres and seconds, +Y up, yaw positive = turning LEFT (CCW seen from above),
// forward = (-sin yaw, -cos yaw) on (x, z), right = (cos yaw, -sin yaw). Directions follow the DMX clip names:
// n = forward, e = right, s = back, w = left.

import { climbShare, clipClimbed, easeClimb } from './climb-pace.mjs';

export { LADDER_CYCLE_FAST, LADDER_CYCLE_SLOW, LADDER_FAST_U } from './climb-pace.mjs';

/** Metres per Source unit. */
export const U = 0.0254;
/** Ring speeds in Source units per second. */
export const RUN_U = 225, WALK_U = 136, CROUCH_U = 96;
/** Horizontal speed at or below which the player counts as standing still. */
export const STILL_U = 5;
/** Gravity: 800 units/s^2, in m/s^2. */
export const GRAVITY = 800 * U;
/** Seconds per loop of the in-place locomotion clips. */
export const CADENCE = Object.freeze({ run: 0.733, walk: 1.0, crouch: 0.8 });
export const DIRECTIONS = Object.freeze(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']);
/**
 * Normalised clip-time offsets that phase-lock the directional clips (measured by FK as the time
 * at which ankle_L is furthest forward along each clip's own travel direction). Clip i is sampled at
 * `fract(phase + offset_i)` of its own duration, where `phase` is the shared gait phase in cycles.
 */
export const PHASE_OFFSET = Object.freeze({
  run: Object.freeze({ n: 0.35, nw: 0.30, w: 0.26, sw: 0.35, s: 0.24, se: 0.35, e: 0.35, ne: 0.27 }),
  walk: Object.freeze({ n: 0.29, nw: 0.25, w: 0.20, sw: 0.23, s: 0.23, se: 0.29, e: 0.34, ne: 0.30 }),
  crouch: Object.freeze({ n: 0.38, nw: 0.51, w: 0.45, sw: 0.38, s: 0.35, se: 0.36, e: 0.43, ne: 0.41 }),
});
/** Seconds a ladder grab or release blends over (the graph's Ground and InAir transitions), and the turn of the hips between front and back. */
export const LADDER_FADE = 0.1, LADDER_TURN = 0.2;
/** `ladderBlend` keys (degrees) and the matching clip-name suffixes. */
export const LADDER_KEYS = Object.freeze([-135, -90, -45, 0, 45, 90, 135]);
export const LADDER_SUFFIXES = Object.freeze(['neg135', 'neg90', 'neg45', '', '45', '90', '135']);
/** Ladder branch thresholds in degrees. */
export const LADDER_FRONT_LIMIT = 125;
export const LADDER_BACK_RETURN = 67.5;
/** Replay key bits (same values as KEY_BITS in clip-hud.mjs). */
export const KEY_JUMP = 16, KEY_WALK = 64;
/** Landing height curves in Source units, keys are [height, normalised time]. */
const STAND_SCRUB = Object.freeze([[0, 1], [5.8129, 1], [50, 0]]);
const CROUCH_SCRUB = Object.freeze([[2.54, 1], [4.27, 0.92], [9.25, 0.83], [15.53, 0.66], [50, 0]]);
/** Smoothing constants shared by the replay track and the live tracker. */
const YAW_RATE_TAU = 0.1;
const RIDING_TAU = 0.06;
const RIDING_DEVIATION = 0.25 * GRAVITY;
const CROUCH_DOWN_RATE = 19, CROUCH_UP_RATE = 15; // crouch-view.mjs response constants
const MAX_LAND_AGE = 99;

const CCW = Object.freeze(['n', 'nw', 'w', 'sw', 's', 'se', 'e', 'ne']);
const DEGREES = 180 / Math.PI;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const finite = value => (Number.isFinite(value) ? value : 0);

export function wrapDegrees(angle) {
  const wrapped = ((angle + 180) % 360 + 360) % 360 - 180;
  return wrapped === -180 ? 180 : wrapped;
}

function wrapRadians(angle) {
  const wrapped = ((angle + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/** World horizontal velocity (m/s) to the view-relative components: `fwd` along the view, `left` to its left. */
export function localVelocity(vx, vz, yaw) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return { fwd: -sin * vx - cos * vz, left: -cos * vx + sin * vz };
}

function zeroDirections() {
  return { n: 0, ne: 0, e: 0, se: 0, s: 0, sw: 0, w: 0, nw: 0 };
}

/** Linear weights of the two neighbouring compass sectors for a local velocity (u/s). Sums to 1. */
function directionWeights(forwardU, leftU) {
  const weights = zeroDirections();
  const angle = Math.atan2(leftU, forwardU) * DEGREES; // 0 = n, +90 = w, 180 = s, -90 = e
  const positive = angle < 0 ? angle + 360 : angle;
  const sector = Math.min(7, Math.floor(positive / 45 + 1e-12));
  const fraction = clamp(positive / 45 - sector, 0, 1);
  weights[CCW[sector]] += 1 - fraction;
  weights[CCW[(sector + 1) % 8]] += fraction;
  return weights;
}

/** Radial weights of the two grids for a speed in u/s (direction independent, so no allocation per call). */
function ringWeights(radius, crouch, walking) {
  const c = clamp(finite(crouch), 0, 1);
  const standRadius = walking ? Math.min(radius, WALK_U) : radius;
  let idle, walk, run;
  if (standRadius <= WALK_U) {
    walk = standRadius / WALK_U;
    idle = 1 - walk;
    run = 0;
  } else {
    run = Math.min(1, (standRadius - WALK_U) / (RUN_U - WALK_U));
    walk = 1 - run;
    idle = 0;
  }
  const crouchRing = Math.min(1, radius / CROUCH_U);
  return { idle: (1 - c) * idle, idleCrouch: c * (1 - crouchRing), run: (1 - c) * run, walk: (1 - c) * walk, crouch: c * crouchRing };
}

/**
 * Ground blend weights for a local velocity. `fwd` and `left` are m/s along and to the left of
 * the view (+fwd, +left), `crouch` is 0..1 and `walking` means shift is held (then the walk ring is the ceiling:
 * the speed never blends towards run). Weights sum to 1 and every key is present.
 */
export function locomotionBlend(fwd, left, crouch = 0, walking = false) {
  const forwardU = finite(fwd) / U, leftU = finite(left) / U;
  const ring = ringWeights(Math.hypot(forwardU, leftU), crouch, walking);
  const dir = directionWeights(forwardU, leftU);
  const blend = { idle: ring.idle, idleCrouch: ring.idleCrouch, run: zeroDirections(), walk: zeroDirections(), crouch: zeroDirections() };
  for (const key of DIRECTIONS) {
    blend.run[key] = ring.run * dir[key];
    blend.walk[key] = ring.walk * dir[key];
    blend.crouch[key] = ring.crouch * dir[key];
  }
  return blend;
}

/**
 * Gait phase advance in cycles per second: 1 / (weighted mean clip duration) over the moving clips, 0 while standing
 * still (speed <= 5 u/s). The directional clips are phase-locked with PHASE_OFFSET, so one shared phase drives them all.
 */
export function gaitRate(fwd, left, crouch = 0, walking = false) {
  const radius = Math.hypot(finite(fwd), finite(left)) / U;
  if (radius <= STILL_U) return 0;
  const ring = ringWeights(radius, crouch, walking);
  const weight = ring.run + ring.walk + ring.crouch;
  const duration = ring.run * CADENCE.run + ring.walk * CADENCE.walk + ring.crouch * CADENCE.crouch;
  return weight > 1e-9 ? weight / duration : 0;
}

/** Normalised time (0..1) at which directional clip `family`/`direction` is sampled for a shared `phase` in cycles. */
export function gaitClipTime(family, direction, phase) {
  const offset = PHASE_OFFSET[family]?.[direction] ?? 0;
  const t = (phase + offset) % 1;
  return t < 0 ? t + 1 : t;
}

/**
 * 5-way air direction weights (stand | n | e | s | w) for a local velocity in m/s. The grid has
 * its direction points on a ring of `ringU` u/s (225 for the standing jump_* clips, 96 for jump_crouch_*), so pass
 * CROUCH_U as the third argument for the crouch grid. Piecewise linear inside the diamond, clamped on its edge.
 */
export function airBlend(fwd, left, ringU = RUN_U) {
  const scale = U * ringU;
  const n = Math.max(0, finite(fwd)) / scale, s = Math.max(0, -finite(fwd)) / scale;
  const w = Math.max(0, finite(left)) / scale, e = Math.max(0, -finite(left)) / scale;
  const sum = n + e + s + w;
  if (sum >= 1) return { stand: 0, n: n / sum, e: e / sum, s: s / sum, w: w / sum };
  return { stand: 1 - sum, n, e, s, w };
}

function curve(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return points[points.length - 1][1];
}

/**
 * Normalised time of the `inair_*` clip for a height above the ground in metres: 1 near the
 * ground (legs reaching down), 0 at 50 u and above. `crouch` 0 picks the standing curve, 1 the crouch curve
 * (call once with each to pose both clips); values in between mix the two times.
 */
export function landingScrub(heightM, crouch = 0) {
  const height = Math.max(0, finite(heightM)) / U;
  const stand = curve(STAND_SCRUB, height);
  const c = clamp(finite(Number(crouch)), 0, 1);
  return c === 0 ? stand : stand + (curve(CROUCH_SCRUB, height) - stand) * c;
}

/** Weight of the slow `inair` clip against the height scrub: 0 at <= 16 u, 1 at >= 40 u. */
export function slowInAirWeight(heightM) {
  return clamp((Math.max(0, finite(heightM)) / U - 16) / 24, 0, 1);
}

function ladderKeyWeights(angle, suffixes) {
  const key = clamp(angle, -135, 135);
  const index = Math.min(LADDER_KEYS.length - 2, Math.max(0, Math.floor((key + 135) / 45 + 1e-12)));
  const fraction = clamp((key - LADDER_KEYS[index]) / 45, 0, 1);
  const list = [];
  if (fraction < 1) list.push([suffixes[index], 1 - fraction]);
  if (fraction > 0) list.push([suffixes[index + 1], fraction]);
  return list;
}

/**
 * Ladder clip selection. `angleDeg` is the view yaw relative to the direction that faces INTO
 * the ladder (+ = turned left). The clips are made in the VIEW's frame: head, chest and gun point along the view in all of them
 * and the hips and feet turn to where the ladder is, so the body keeps the view yaw and a view turned left (ladder on
 * the right) takes the clips that turn the hips right: neg45, neg90, neg135. `crouch` 0..1 splits the weights between the `ladder_<branch>_fast_<suffix>` set
 * (`stand`) and the `ladder_<branch>_crouch_<suffix>` set (`crouch`); lists hold only non-zero weights and all
 * weights together sum to 1. `back` (optional) forces the branch (pass `anim.ladderBack`, which keeps the
 * branch a track is on); without it the branch is `back` when |angle| > 125. The back branch is keyed by the direction
 * facing away from the ladder and its suffixes run the other way (back 45 turns the hips right: the ladder is behind on the left).
 */
export function ladderBlend(angleDeg, crouch = 0, back) {
  const angle = wrapDegrees(finite(angleDeg));
  const branchBack = back === undefined ? Math.abs(angle) > LADDER_FRONT_LIMIT : Boolean(back);
  const c = clamp(finite(Number(crouch)), 0, 1);
  const suffixes = branchBack ? [...LADDER_SUFFIXES].reverse() : LADDER_SUFFIXES;
  const key = branchBack ? wrapDegrees(180 - angle) : -angle;
  const weights = ladderKeyWeights(key, suffixes);
  const scaled = factor => (factor > 0 ? weights.map(([suffix, weight]) => [suffix, weight * factor]) : []);
  return { branch: branchBack ? 'back' : 'front', stand: scaled(1 - c), crouch: scaled(c) };
}

/**
 * Highest solid top at or below the feet (+6 cm tolerance, like the movement code) under the hull, or null. `solids`
 * are the movement boxes ({x,y,z,w,h,d,landingEdges}); used by the live path to get the height above the ground.
 */
export function groundBelow(solids, x, y, z, radius = 0.32) {
  let floor = null;
  for (const solid of solids ?? []) {
    const top = solid.y + solid.h / 2;
    if (top > y + 0.06 || (floor !== null && top <= floor)) continue;
    if (Math.abs(x - solid.x) >= solid.w / 2 + radius || Math.abs(z - solid.z) >= solid.d / 2 + radius) continue;
    if (solid.landingEdges && !solid.landingEdges.every(([nx, nz, edge]) => nx * x + nz * z + radius * (Math.abs(nx) + Math.abs(nz)) > edge)) continue;
    floor = top;
  }
  return floor;
}

/** What of an anim object the ground and air poses read (the pose held under a ladder grab). */
export const UNDER_FIELDS = Object.freeze(['fwd', 'left', 'walk', 'crouch', 'phase', 'air', 'jumped', 'airTime', 'height', 'landAge', 'riding', 'ladderExit']);

function freshState() {
  return {
    started: false, phase: 0, crouch: 0, yaw: 0, yawRate: 0, vy: 0,
    air: false, jumped: false, airTime: 0, landAge: MAX_LAND_AGE, riding: false, ridingScore: 0, groundedY: 0,
    ladder: false, ladderBack: false, ladderYaw: 0, ladderSin: 0, ladderCos: 0,
    y: 0, ladderWeight: 0, ladderTurn: 0, ladderSpeed: 0, ladderPhase: 0, ladderUnder: null, ladderExit: false, ladderHeld: 0, ladderSide: 0, ladderAngle: 0,
  };
}

/**
 * Stateful gait stepping for live actors and the replay precompute (the replay track simply runs one tracker over
 * every recorded frame, so a live runner and a replay feed the view the same `anim`). `step(sample, dt, out?)`
 * advances by `dt` seconds and returns the anim object (`out` is filled and returned when given).
 *
 * sample: { vx, vz, yaw, [vy], [y], [grounded=true], [crouch 0..1 | stanceBlend | crouched], [walk | keys],
 *           [jump] (a jump-type event happened this tick), [ladder], [ladderYaw], [groundY], [teleport] }
 * Velocities are world m/s; `groundY` (optional, metres) is the ground height under the feet used for `height`,
 * otherwise the last supported height is used. Rows without a `ladder` boolean (bots) get no ladder keys.
 */
export function createGaitTracker() {
  let s = freshState();
  return {
    reset() {
      s = freshState();
    },
    step(sample, dt, out = {}) {
      const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
      const reset = !s.started || sample.teleport === true;
      const yaw = finite(sample.yaw), vx = finite(sample.vx), vz = finite(sample.vz), vy = finite(sample.vy), y = finite(sample.y);
      const { fwd, left } = localVelocity(vx, vz, yaw);
      const grounded = sample.grounded !== false;
      const onLadder = sample.ladder === true;
      const air = !grounded && !onLadder;
      const keys = Number.isInteger(sample.keys) ? sample.keys : 0;
      const walking = sample.walk !== undefined ? Boolean(sample.walk) : (keys & KEY_WALK) !== 0;
      if (reset) {
        s = { ...freshState(), started: true, phase: s.phase, ladderPhase: s.ladderPhase };
        s.yaw = yaw;
        s.vy = vy;
        s.groundedY = y;
      }

      // Stance: a numeric amount is taken as is (the app already eases it), a boolean is eased like the crouch view.
      const numeric = sample.crouch ?? sample.stanceBlend;
      if (numeric !== undefined) s.crouch = clamp(finite(Number(numeric)), 0, 1);
      else {
        const target = Number(Boolean(sample.crouched));
        if (reset) s.crouch = target;
        else s.crouch += (target - s.crouch) * (1 - Math.exp(-(target > s.crouch ? CROUCH_DOWN_RATE : CROUCH_UP_RATE) * step));
      }

      // Air state: takeoff, jump vs walk-off, airborne time, touchdown, riding (surf / ramp slide).
      const jumpEvent = sample.jump === true;
      const kick = s.air && air && !reset && vy - s.vy > 3;
      const takeoff = air && (!s.air || reset || jumpEvent || kick);
      // The pose under a fresh ladder grab: what the body was doing on the last tick before it, held still while the ladder fades in.
      if (onLadder && !s.ladder) {
        s.ladderUnder = reset ? null : { ...s.last };
        s.ladderHeld = 1;
      }
      if (takeoff) {
        s.airTime = 0;
        s.jumped = jumpEvent || kick || ((keys & KEY_JUMP) !== 0 && (vy > 0.5 || s.ladder));
        s.ridingScore = 0;
        s.riding = false;
        s.ladderExit = s.ladder && !reset;
      } else if (air) {
        s.airTime += step;
        if (step > 0) {
          const deviation = Math.abs((vy - s.vy) / step + GRAVITY) > RIDING_DEVIATION ? 1 : 0;
          s.ridingScore += (deviation - s.ridingScore) * (1 - Math.exp(-step / RIDING_TAU));
          if (s.ridingScore > 0.6) s.riding = true;
          else if (s.ridingScore < 0.3) s.riding = false;
        }
      } else {
        s.airTime = 0;
        s.ridingScore = 0;
        s.riding = false;
      }
      s.landAge = !reset && s.air && grounded ? 0 : Math.min(MAX_LAND_AGE, s.landAge + step);
      if (!air) s.groundedY = y;
      let height = 0;
      if (air && !s.riding) {
        const ground = Number.isFinite(sample.groundY) ? sample.groundY : s.groundedY;
        height = Math.max(0, y - ground);
      }

      // Gait phase only advances on the ground.
      if (grounded && !onLadder && !reset) s.phase += gaitRate(fwd, left, s.crouch, walking) * step;

      // Turn rate, smoothed.
      if (reset) s.yawRate = 0;
      else if (step > 0) {
        const raw = wrapRadians(yaw - s.yaw) * DEGREES / step;
        s.yawRate += (raw - s.yawRate) * (1 - Math.exp(-step / YAW_RATE_TAU));
      }

      out.fwd = fwd;
      out.left = left;
      out.speed = Math.hypot(vx, vz);
      out.walk = walking;
      out.crouch = s.crouch;
      out.phase = s.phase;
      out.air = air;
      out.jumped = s.jumped;
      out.airTime = air ? s.airTime : 0;
      out.height = height;
      out.landAge = s.landAge;
      out.riding = air && s.riding;
      out.ladderExit = air && s.ladderExit;
      if (sample.ladder !== undefined) {
        let angle = 0, back = s.ladderBack;
        const before = s.ladderWeight;
        if (reset) s.ladderWeight = Number(onLadder);
        else s.ladderWeight = onLadder ? Math.min(1, before + step / LADDER_FADE) : Math.max(0, before - step / LADDER_FADE);
        if (onLadder) {
          const climbing = climbShare(vy / U);
          if (!s.ladder || reset) s.ladderSpeed = climbing;
          else {
            s.ladderSpeed = easeClimb(s.ladderSpeed, climbing, step);
            s.ladderPhase += clipClimbed((y - s.y) / U, s.ladderSpeed);
          }
          if (Number.isFinite(sample.ladderYaw)) s.ladderYaw = sample.ladderYaw;
          else {
            // No recorded ladder direction: assume the climber faces the ladder (running circular mean of the yaw).
            if (!s.ladder) s.ladderSin = s.ladderCos = 0;
            s.ladderSin += Math.sin(yaw);
            s.ladderCos += Math.cos(yaw);
            s.ladderYaw = Math.atan2(s.ladderSin, s.ladderCos);
          }
          angle = wrapDegrees((yaw - s.ladderYaw) * DEGREES);
          if (!s.ladder) back = Math.abs(angle) > LADDER_FRONT_LIMIT;
          else if (s.ladderBack) back = !(angle >= -LADDER_BACK_RETURN && angle <= LADDER_FRONT_LIMIT);
          else back = Math.abs(angle) >= LADDER_FRONT_LIMIT;
          // The side the climber turned from, for the clips of the branch on its way out.
          if (s.ladder && back !== s.ladderBack) s.ladderSide = Math.sign(s.ladderAngle);
          const turn = Number(back);
          if (!s.ladder && before <= 0) s.ladderTurn = turn;
          else s.ladderTurn += clamp(turn - s.ladderTurn, -step / LADDER_TURN, step / LADDER_TURN);
        } else if (s.ladderWeight > 0) angle = wrapDegrees((yaw - s.ladderYaw) * DEGREES);
        else back = false;
        s.ladderBack = back;
        s.ladderAngle = angle;
        // How much of the body the pose from before the grab still has: what the ladder left it, fading out after an early release.
        s.ladderHeld = !s.ladderUnder ? 0 : onLadder ? Math.min(s.ladderHeld, 1 - s.ladderWeight) : Math.max(0, s.ladderHeld - step / LADDER_FADE);
        const shown = s.ladderWeight > 0;
        out.ladder = onLadder;
        out.ladderWeight = s.ladderWeight;
        out.ladderPhase = shown ? s.ladderPhase : 0;
        out.ladderAngle = angle;
        out.ladderYaw = s.ladderYaw;
        out.ladderBack = back;
        out.ladderTurn = shown ? s.ladderTurn : 0;
        out.ladderSide = s.ladderSide;
        out.ladderHeld = s.ladderHeld;
        out.ladderUnder = s.ladderHeld > 0 ? s.ladderUnder : null;
      }
      out.yawRate = s.yawRate;

      if (!onLadder) {
        const last = s.last ??= {};
        for (const field of UNDER_FIELDS) last[field] = out[field];
      }
      s.y = y;
      s.ladder = onLadder;
      s.air = air;
      s.vy = vy;
      s.yaw = yaw;
      return out;
    },
  };
}

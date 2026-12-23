// Free camera and keyframed camera paths for the replay editor.
// A camera pose is { x, y, z, yaw, pitch, roll, fov } in scene meters and radians, using the same
// 'YXZ' Euler convention as the first-person camera: yaw 0 looks down -Z and positive pitch looks up.
//
// Per-key easing:
//   smooth    through the key at speed (Catmull-Rom-style non-uniform Hermite)
//   ease      to rest on the key, and off again from rest
//   ease-in   to rest on the key, off at speed
//   ease-out  onto the key at speed, off from rest
//   linear    straight to/from the key at a steady speed
//   hold      keeps the view until the next key, then cuts cleanly
//
// A key can also carry a `curve` for the stretch that leaves it (camera-curve.mjs), which then decides the timing there. The path's
// `interpolation` is 'spline' for one smooth curve through all keys (camera-spline.mjs); the key eases work on it the same way.
//
// How a film moves is versioned: a saved film keeps the `cameraMath` it was made with, so opening an old take never changes its
// camera. Version 1 is the original motion (camera-math-v1.mjs); version 2 is the per-key easing and hand shake in this file.
// A change that moves an existing film's camera needs a new version number and must leave the older ones alone.
import { curveV1, handheldV1 } from './camera-math-v1.mjs';
import { curveAt, normalizeCurve } from './camera-curve.mjs';
import { splineAt } from './camera-spline.mjs';
import { quatUnit } from './quat.mjs';

export const ORIGINAL_CAMERA_MATH = 1;
export const CAMERA_MATH = 2;
export const CAMERA_KEY_LIMIT = 256;
export const CAMERA_INTERPOLATIONS = Object.freeze(['smooth', 'linear', 'ease', 'spline']);
export const CAMERA_KEY_EASES = Object.freeze(['smooth', 'ease', 'ease-in', 'ease-out', 'linear', 'hold']);
export const FREE_CAMERA_FOV = Object.freeze({ min: 8, max: 150, initial: 70 });
export const HANDHELD_PACE_RANGE = Object.freeze({ min: 0.25, max: 4, default: 1 });
const PITCH_LIMIT = Math.PI / 2 - 0.001;
const COORDINATE_LIMIT = 100_000;
const SHORTEST_SEGMENT = 0.1;

const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const beside = (angle, near) => near + wrapAngle(angle - near);

export function normalizeKeyEase(ease, fallback) {
  if (CAMERA_KEY_EASES.includes(ease)) return ease;
  return CAMERA_KEY_EASES.includes(fallback) ? fallback : 'smooth';
}

function normalizeAnchor(anchor) {
  if (!anchor || typeof anchor !== 'object') return undefined;
  if (![anchor.x, anchor.y, anchor.z, anchor.yaw].every(Number.isFinite)) return undefined;
  return {
    x: clamp(anchor.x, -COORDINATE_LIMIT, COORDINATE_LIMIT),
    y: clamp(anchor.y, -COORDINATE_LIMIT, COORDINATE_LIMIT),
    z: clamp(anchor.z, -COORDINATE_LIMIT, COORDINATE_LIMIT),
    yaw: wrapAngle(anchor.yaw),
    // Where a body part pointed, for a camera that turns with it (camera-rig.mjs).
    ...(Array.isArray(anchor.q) && anchor.q.length === 4 && anchor.q.every(Number.isFinite) && { q: quatUnit(anchor.q) }),
  };
}

export function normalizeCameraPose(pose = {}) {
  return {
    x: clamp(finite(pose.x), -COORDINATE_LIMIT, COORDINATE_LIMIT),
    y: clamp(finite(pose.y), -COORDINATE_LIMIT, COORDINATE_LIMIT),
    z: clamp(finite(pose.z), -COORDINATE_LIMIT, COORDINATE_LIMIT),
    yaw: wrapAngle(finite(pose.yaw)),
    pitch: clamp(finite(pose.pitch), -PITCH_LIMIT, PITCH_LIMIT),
    roll: wrapAngle(finite(pose.roll)),
    fov: clamp(finite(pose.fov, FREE_CAMERA_FOV.initial), FREE_CAMERA_FOV.min, FREE_CAMERA_FOV.max),
  };
}

/** Validates, sorts and de-duplicates keyframes. Keys closer than 1 ms keep the later entry. */
export function normalizeCameraKeys(keys) {
  if (!Array.isArray(keys)) return [];
  const rows = keys
    .filter(key => key && Number.isFinite(key.t) && key.t >= 0)
    .map(key => {
      const row = { t: Math.round(key.t * 1e4) / 1e4, ...normalizeCameraPose(key) };
      if (CAMERA_KEY_EASES.includes(key.ease)) row.ease = key.ease;
      const curve = key.curve && normalizeCurve(key.curve);
      if (curve) row.curve = curve;
      const anchor = normalizeAnchor(key.anchor);
      if (anchor) row.anchor = anchor;
      return row;
    })
    .sort((a, b) => a.t - b.t);
  const unique = [];
  for (const row of rows) {
    if (unique.length && Math.abs(unique.at(-1).t - row.t) < 1e-3) unique[unique.length - 1] = row;
    else unique.push(row);
  }
  return unique.slice(0, CAMERA_KEY_LIMIT);
}

/** Inserts a key at `key.t`, replacing one within `snap` seconds of it. Returns a new array. */
export function upsertCameraKey(keys, key, snap = 1 / 128) {
  const next = normalizeCameraKeys(keys).filter(row => Math.abs(row.t - key.t) > snap);
  return normalizeCameraKeys([...next, key]);
}

export function removeCameraKey(keys, t, snap = 1 / 128) {
  return normalizeCameraKeys(keys).filter(row => Math.abs(row.t - t) > snap);
}

export function nearestCameraKey(keys, t) {
  let best;
  for (const key of keys ?? []) if (!best || Math.abs(key.t - t) < Math.abs(best.t - t)) best = key;
  return best;
}

/** Retimes keys evenly across `segmentSeconds` starting from the first key's time, clamped to `maxTime`. */
export function retimeCameraKeys(keys, segmentSeconds, maxTime = Infinity) {
  if (!(keys?.length > 1) || !Number.isFinite(segmentSeconds)) return normalizeCameraKeys(keys);
  const step = Math.max(SHORTEST_SEGMENT, segmentSeconds);
  const start = keys[0].t;
  const limit = Number.isFinite(maxTime) && maxTime > start ? maxTime : Infinity;
  const span = Number.isFinite(limit) ? Math.min(step, (limit - start) / (keys.length - 1)) : step;
  return normalizeCameraKeys(keys.map((key, index) => ({ ...key, t: start + span * index })));
}

// Non-uniform Hermite segment.
function curveSegment(va, vb, vc, vd, ta, tb, tc, td, straightOut, straightIn, u) {
  const span = Math.max(tc - tb, 1e-6);
  const outOfB = straightOut ? vc - vb : (vc - va) / Math.max(tc - ta, 1e-6) * span;
  const intoC = straightIn ? vc - vb : (vd - vb) / Math.max(td - tb, 1e-6) * span;
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * vb + (u3 - 2 * u2 + u) * outOfB + (-2 * u3 + 3 * u2) * vc + (u3 - u2) * intoC;
}

// Time-remapping curve: slows cleanly to/from rest at eased keys
// without changing the spatial path and without ever reversing direction.
function easedProgress(u, restsOnB, restsOnC) {
  const outOfB = restsOnB ? 0 : 1;
  const intoC = restsOnC ? 0 : 1;
  const u2 = u * u;
  const u3 = u2 * u;
  return (u3 - 2 * u2 + u) * outOfB + (-2 * u3 + 3 * u2) + (u3 - u2) * intoC;
}

const restsBeforeLeaving = ease => ease === 'ease' || ease === 'ease-out';
const restsOnArriving = ease => ease === 'ease' || ease === 'ease-in' || ease === 'hold';
const keyEaseOf = (key, fallback) => normalizeKeyEase(key?.ease, fallback);

const poseOf = ({ x, y, z, yaw, pitch, roll, fov }) => ({ x, y, z, yaw, pitch, roll, fov });

/** Wraps a sampled pose's angles and keeps its pitch and field of view in range, in place. */
export function limitCameraPose(pose) {
  if (!pose) return pose;
  pose.yaw = wrapAngle(pose.yaw);
  pose.pitch = clamp(pose.pitch, -PITCH_LIMIT, PITCH_LIMIT);
  pose.roll = wrapAngle(pose.roll);
  pose.fov = clamp(pose.fov, FREE_CAMERA_FOV.min, FREE_CAMERA_FOV.max);
  return pose;
}

function curveV2(keys, t, interpolation = 'smooth') {
  if (!keys?.length) return undefined;
  if (keys.length === 1 || t <= keys[0].t) return poseOf(keys[0]);
  const last = keys.length - 1;
  if (t >= keys[last].t) return poseOf(keys[last]);

  let segment = 0;
  let high = last;
  while (high - segment > 1) {
    const middle = (segment + high) >> 1;
    if (keys[middle].t <= t) segment = middle;
    else high = middle;
  }

  const b = keys[segment];
  const c = keys[segment + 1];
  const easeB = keyEaseOf(b, interpolation);
  const easeC = keyEaseOf(c, interpolation);

  // A held key holds its exact view until the next key's time, where it cuts cleanly.
  if (easeB === 'hold') return poseOf(b);

  const span = Math.max(c.t - b.t, 1e-6);
  const through = clamp((t - b.t) / span, 0, 1);
  const u = b.curve ? curveAt(b.curve, through) : easedProgress(through, restsBeforeLeaving(easeB), restsOnArriving(easeC));
  if (interpolation === 'spline') return splineAt(keys, segment, u);

  // Isolate segments across hold cuts so a cut never bends the flight before or after it.
  const flownToB = segment > 0 && keyEaseOf(keys[segment - 1], interpolation) !== 'hold';
  const flownPastC = segment + 2 <= last && easeC !== 'hold';
  const a = flownToB ? keys[segment - 1] : b;
  const d = flownPastC ? keys[segment + 2] : c;

  const tb = b.t;
  const tc = b.t + span;
  const ta = flownToB ? Math.min(a.t, tb - 1e-6) : tb - span;
  const td = flownPastC ? Math.max(d.t, tc + 1e-6) : tc + span;

  const straightOut = easeB === 'linear';
  const straightIn = easeC === 'linear';

  const yawA = beside(a.yaw, b.yaw);
  const yawC = beside(c.yaw, b.yaw);
  const yawD = beside(d.yaw, yawC);
  const rollA = beside(a.roll, b.roll);
  const rollC = beside(c.roll, b.roll);
  const rollD = beside(d.roll, rollC);

  return {
    x: curveSegment(a.x, b.x, c.x, d.x, ta, tb, tc, td, straightOut, straightIn, u),
    y: curveSegment(a.y, b.y, c.y, d.y, ta, tb, tc, td, straightOut, straightIn, u),
    z: curveSegment(a.z, b.z, c.z, d.z, ta, tb, tc, td, straightOut, straightIn, u),
    yaw: curveSegment(yawA, b.yaw, yawC, yawD, ta, tb, tc, td, straightOut, straightIn, u),
    pitch: curveSegment(a.pitch, b.pitch, c.pitch, d.pitch, ta, tb, tc, td, straightOut, straightIn, u),
    roll: curveSegment(rollA, b.roll, rollC, rollD, ta, tb, tc, td, straightOut, straightIn, u),
    fov: curveSegment(a.fov, b.fov, c.fov, d.fov, ta, tb, tc, td, straightOut, straightIn, u),
  };
}

/** The motion version a stored value names: 1 stays the original, anything newer than this build plays as its newest. */
export const normalizeCameraMath = value => Number.isInteger(value) && value >= ORIGINAL_CAMERA_MATH ? Math.min(value, CAMERA_MATH) : undefined;

/** The path at `t` before angles are wrapped and limits applied, for callers that transform it first (camera-rig.mjs). */
export function cameraCurve(keys, t, interpolation = 'smooth', math = CAMERA_MATH) {
  return math === ORIGINAL_CAMERA_MATH ? curveV1(keys, t, interpolation) : curveV2(keys, t, interpolation);
}

/**
 * Samples a normalized key list at `t`: a pose and nothing else (no time, ease or anchor), so it can seed a camera or a key.
 * Holds the first and last key outside the keyed range.
 */
export function sampleCameraPath(keys, t, interpolation = 'smooth', math = CAMERA_MATH) {
  return limitCameraPose(cameraCurve(keys, t, interpolation, math));
}

export function cameraForward(yaw, pitch) {
  const flat = Math.cos(pitch);
  return { x: -Math.sin(yaw) * flat, y: Math.sin(pitch), z: -Math.cos(yaw) * flat };
}

// Deterministic two-octave quintic smoothstep lattice noise.
// Gives natural wandering breathing & hand-bob motion without looping sine waves.
function lattice(point, stream) {
  let x = BigInt.asUintN(64, BigInt(point) * 0x9E3779B97F4A7C15n ^ (BigInt(stream >>> 0) * 0xD1B54A32D192ED03n));
  x ^= x >> 31n;
  x = BigInt.asUintN(64, x * 0x7FB5D329728EA185n);
  x ^= x >> 27n;
  x = BigInt.asUintN(64, x * 0x81DADEF4BC2DD44Dn);
  x ^= x >> 33n;
  return Number(x >> 11n) / 9007199254740992 * 2 - 1;
}

function smoothNoise(t, stream) {
  const floorT = Math.floor(t);
  const f = t - floorT;
  const ease = f * f * f * (f * (f * 6 - 15) + 10);
  const a = lattice(floorT, stream);
  const b = lattice(floorT + 1, stream);
  return a + (b - a) * ease;
}

function wander(seconds, hz, stream) {
  return 0.75 * smoothNoise(seconds * hz, stream) + 0.25 * smoothNoise(seconds * hz * 3.1, stream + 101);
}

/**
 * Handheld camera offset at `time` seconds: smooth wandering rotation + subtle hand translation bob
 * (in camera-local right, up, back meters). Same time always produces the exact same frame in preview and export.
 */
export function handheldOffset(time, amount, pace = HANDHELD_PACE_RANGE.default, seed = 1) {
  if (!(amount > 0) || !Number.isFinite(amount) || !Number.isFinite(time)) {
    return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  }
  const strength = Math.min(2, amount) * 1.6;
  const speed = clamp(finite(pace, HANDHELD_PACE_RANGE.default), HANDHELD_PACE_RANGE.min, HANDHELD_PACE_RANGE.max);
  const deg = Math.PI / 180;
  const s = (Math.floor(finite(seed, 1)) * 7919) >>> 0;
  return {
    yaw: strength * 1.2 * deg * wander(time, 0.35 * speed, s + 1),
    pitch: strength * 0.9 * deg * wander(time, 0.42 * speed, s + 2),
    roll: strength * 1.5 * deg * wander(time, 0.28 * speed, s + 3),
    x: strength * 0.03 * wander(time, 0.3 * speed, s + 4),
    y: strength * 0.03 * wander(time, 0.5 * speed, s + 5),
    z: strength * 0.015 * wander(time, 0.25 * speed, s + 6),
  };
}

/** Applies a handheld offset to a camera pose, translating along its own right, up and back axes. */
export function applyHandheld(pose, move) {
  const cy = Math.cos(pose.yaw);
  const sy = Math.sin(pose.yaw);
  return {
    ...pose,
    x: pose.x + cy * (move.x ?? 0) + sy * (move.z ?? 0),
    y: pose.y + (move.y ?? 0),
    z: pose.z - sy * (move.x ?? 0) + cy * (move.z ?? 0),
    yaw: wrapAngle(pose.yaw + (move.yaw ?? 0)),
    pitch: clamp(pose.pitch + (move.pitch ?? 0), -PITCH_LIMIT, PITCH_LIMIT),
    roll: wrapAngle(pose.roll + (move.roll ?? 0)),
  };
}

/** The hand shake a film of this motion version has at `time`, on top of `pose`. */
export function shakeCamera(pose, time, amount, pace = HANDHELD_PACE_RANGE.default, math = CAMERA_MATH, seed = 1) {
  if (!(amount > 0)) return pose;
  return math === ORIGINAL_CAMERA_MATH ? handheldV1(pose, time, amount, pace) : applyHandheld(pose, handheldOffset(time, amount, pace, seed));
}

export function createFreeCamera(from = {}) {
  return { ...normalizeCameraPose(from), speed: 6 };
}

/**
 * Moves a free camera. `input` holds movement axes in [-1, 1] (forward, right, up), look deltas in
 * radians, a roll rate, and the boost and precision modifiers. Returns true when the pose changed.
 */
export function stepFreeCamera(camera, input, dt) {
  const seconds = Math.max(0, Math.min(0.5, finite(dt)));
  const lookX = finite(input?.lookX);
  const lookY = finite(input?.lookY);
  const forward = clamp(finite(input?.forward), -1, 1);
  const right = clamp(finite(input?.right), -1, 1);
  const up = clamp(finite(input?.up), -1, 1);
  const roll = clamp(finite(input?.roll), -1, 1);
  const changed = Boolean(lookX || lookY || forward || right || up || roll);
  if (!changed) return false;

  camera.yaw = wrapAngle(camera.yaw - lookX);
  camera.pitch = clamp(camera.pitch - lookY, -PITCH_LIMIT, PITCH_LIMIT);
  camera.roll = wrapAngle(camera.roll + roll * 1.4 * seconds);

  const scale = (input?.fast ? 2.6 : input?.slow ? 0.3 : 1) * finite(camera.speed, 6) * seconds;
  const aim = cameraForward(camera.yaw, camera.pitch);
  const sideX = Math.cos(camera.yaw);
  const sideZ = -Math.sin(camera.yaw);
  camera.x = clamp(camera.x + (aim.x * forward + sideX * right) * scale, -COORDINATE_LIMIT, COORDINATE_LIMIT);
  camera.y = clamp(camera.y + (aim.y * forward + up) * scale, -COORDINATE_LIMIT, COORDINATE_LIMIT);
  camera.z = clamp(camera.z + (aim.z * forward + sideZ * right) * scale, -COORDINATE_LIMIT, COORDINATE_LIMIT);
  return true;
}

export function adjustCameraFov(camera, wheelSteps) {
  camera.fov = clamp(camera.fov + finite(wheelSteps) * 4, FREE_CAMERA_FOV.min, FREE_CAMERA_FOV.max);
  return camera.fov;
}

export function adjustFreeCameraSpeed(camera, steps) {
  const next = finite(camera.speed, 6) * 1.25 ** finite(steps);
  camera.speed = Math.round(clamp(next, 0.25, 40) * 100) / 100;
  return camera.speed;
}

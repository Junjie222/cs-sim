// Subject-rigged camera modes:
//   own     flies the keyed camera path as authored
//   watch   keys place the camera; aim turns to keep the player framed as each key framed them
//   follow  keys ride relative to the player's position and facing (orbit/chase paths)
//   orbit   keys are a distance, a height angle and a side of the player: the camera swings round them in an arc, not a straight line
//   eyes    the view from their eyes; keys turn it and move it off them
//   mount   fixed to a part of the body (`bone`), turning with it when `turn` is on
//
// The player here is whoever the camera's `subject` names: nobody for the recorded player, or a bot's number (camera-subject.mjs).
//
// A key stores the view as it was on screen plus an `anchor`: where the player stood at that moment. A rigged path is turned
// into the player's terms key by key, flown there, and turned back at the player's place at `t`, so a player who runs or turns
// between two keys never drags the camera off its framing.

import { applyCameraTracks } from './camera-tracks.mjs';
import { cameraCurve, CAMERA_MATH, limitCameraPose, normalizeCameraKeys } from './editor-camera.mjs';
import { neighbours, smoothBetween, smoothTurn } from './smooth-sample.mjs';
import { anglesFromQuat, quatFromAngles, quatInverse, quatMul, quatRotate } from './quat.mjs';

export const CAMERA_RIGS = Object.freeze(['own', 'watch', 'follow', 'orbit', 'eyes', 'mount']);
/** The parts of a body a camera can look at or sit on; the bones are found by camera-subject.mjs. */
export const CAMERA_BONES = Object.freeze(['head', 'chest', 'handR', 'handL', 'hips']);
export const CHEST_HEIGHT = 1.2;
const NEAREST_WATCH = 0.05;
const PITCH_LIMIT = Math.PI / 2 - 0.001;
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const placed = subject => Boolean(subject) && [subject.x, subject.y, subject.z, subject.yaw].every(Number.isFinite);

export function normalizeCameraRig(rig) {
  return CAMERA_RIGS.includes(rig) ? rig : 'own';
}

/** Stamps a camera pose with the player's position and yaw so Watch/Follow keep its framing. */
export function anchorCameraPose(pose, subject) {
  if (!pose || !placed(subject)) return pose;
  return {
    ...pose,
    anchor: { x: subject.x, y: subject.y, z: subject.z, yaw: wrapAngle(subject.yaw), ...(subject.q && { q: [...subject.q] }) },
  };
}

// The aim from a camera position to the player's chest. A camera inside them (a key made at a crouching player's eyes) has no such
// aim: it goes by the way they face, so its key still shows the picture it was made with.
function chestAngles(from, subject) {
  const dx = subject.x - from.x;
  const dy = subject.y + CHEST_HEIGHT - from.y;
  const dz = subject.z - from.z;
  if (Math.hypot(dx, dy, dz) < NEAREST_WATCH) return { yaw: subject.yaw, pitch: 0 };
  return {
    yaw: Math.atan2(-dx, -dz),
    pitch: clamp(Math.atan2(dy, Math.max(Math.hypot(dx, dz), 1e-6)), -PITCH_LIMIT, PITCH_LIMIT),
  };
}

const turnAbout = (x, z, angle) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [x * c + z * s, z * c - x * s];
};

const turnOf = anchor => anchor.q ?? quatFromAngles(anchor);

// A pose in the player's terms: Follow keeps the offset from the feet and the facing, Watch keeps the place and stores how far
// the aim is off the chest.
function toRig(pose, rig, anchor) {
  if (rig === 'follow') {
    const [x, z] = turnAbout(pose.x - anchor.x, pose.z - anchor.z, -anchor.yaw);
    return { ...pose, x, y: pose.y - anchor.y, z, yaw: wrapAngle(pose.yaw - anchor.yaw) };
  }
  if (rig === 'eyes' || rig === 'mount') {
    const back = quatInverse(turnOf(anchor));
    const [x, y, z] = quatRotate(back, [pose.x - anchor.x, pose.y - anchor.y, pose.z - anchor.z]);
    return { ...pose, x, y, z, ...anglesFromQuat(quatMul(back, quatFromAngles(pose))) };
  }
  const aim = chestAngles(pose, anchor);
  const aimed = { ...pose, yaw: wrapAngle(pose.yaw - aim.yaw), pitch: pose.pitch - aim.pitch };
  if (rig !== 'orbit') return aimed;
  // x, y and z carry the distance, the height angle and the side: the curves between keys then run round the player.
  const dx = pose.x - anchor.x, dy = pose.y - anchor.y - CHEST_HEIGHT, dz = pose.z - anchor.z;
  const flat = Math.hypot(dx, dz);
  return Object.assign(aimed, { x: Math.hypot(flat, dy), y: Math.atan2(dy, flat), z: flat < 1e-6 ? wrapAngle(anchor.yaw + Math.PI) : Math.atan2(dx, dz) });
}

function fromRig(pose, rig, subject) {
  if (rig === 'follow') {
    const [x, z] = turnAbout(pose.x, pose.z, subject.yaw);
    return { ...pose, x: subject.x + x, y: subject.y + pose.y, z: subject.z + z, yaw: wrapAngle(pose.yaw + subject.yaw) };
  }
  if (rig === 'eyes' || rig === 'mount') {
    const turn = turnOf(subject);
    const [x, y, z] = quatRotate(turn, [pose.x, pose.y, pose.z]);
    return { ...pose, x: subject.x + x, y: subject.y + y, z: subject.z + z, ...anglesFromQuat(quatMul(turn, quatFromAngles(pose))) };
  }
  if (rig === 'orbit') {
    const out = Math.max(0, pose.x);
    const flat = out * Math.cos(pose.y);
    pose = { ...pose, x: subject.x + flat * Math.sin(pose.z), y: subject.y + CHEST_HEIGHT + out * Math.sin(pose.y), z: subject.z + flat * Math.cos(pose.z) };
  }
  const aim = chestAngles(pose, subject);
  return { ...pose, yaw: wrapAngle(aim.yaw + pose.yaw), pitch: clamp(aim.pitch + pose.pitch, -PITCH_LIMIT, PITCH_LIMIT) };
}

/** One pose keyed when the player stood at `anchor`, as `rig` shows it with the player at `subject`. */
export function rigCameraPose(pose, rig, anchor, subject) {
  if (!pose || rig === 'own' || !CAMERA_RIGS.includes(rig) || !placed(anchor) || !placed(subject)) return pose;
  return fromRig(toRig(pose, rig, anchor), rig, subject);
}

// The keys in the player's terms, worked out once per key list. Null while a key does not know where the player was.
const riggedKeys = new WeakMap();
function keysForRig(keys, rig) {
  let lists = riggedKeys.get(keys);
  if (!lists) riggedKeys.set(keys, lists = {});
  if (lists[rig] === undefined) {
    const list = lists[rig] = keys.every(key => placed(key.anchor)) ? keys.map(key => toRig(key, rig, key.anchor)) : null;
    // The side goes on counting past half a turn, so an orbit of several keys keeps going round.
    if (rig === 'orbit' && list) for (let i = 1; i < list.length; i++) list[i].z = list[i - 1].z + wrapAngle(list[i].z - list[i - 1].z);
  }
  return lists[rig];
}

/**
 * Where the film's camera is at `t`: its path, then its rig, then its lens and roll tracks (camera-tracks.mjs). The one answer for the picture, the 3D path, new keys, the controls
 * and leaving the path for the free cam. `camera` is a film camera ({ keys, interpolation, rig, subject, bone, math }) and
 * `subjectAt(t, camera)` is where what it follows is: { x, y, z, yaw }, with `q` for what turns freely. Handheld is not part of it.
 */
export function pathCameraAt(camera, t, subjectAt) {
  const { keys, interpolation = 'smooth', rig = 'own', math = CAMERA_MATH } = camera;
  if (!keys?.length) return undefined;
  const relative = rig === 'own' ? null : keysForRig(keys, rig);
  const subject = relative && subjectAt?.(t, camera);
  const pose = placed(subject) ? fromRig(cameraCurve(relative, t, interpolation, math), rig, subject) : cameraCurve(keys, t, interpolation, math);
  return limitCameraPose(camera.tracks ? applyCameraTracks({ ...pose }, camera.tracks, t) : pose);
}

/**
 * The keys for a change of rig, or of who or what it follows (`next`: the camera as it will be): each keeps the picture it has now at
 * its own moment, and remembers where the player is then. Keys saved without an anchor get one the same way.
 */
export function keysForNewRig(camera, subjectAt, next = camera) {
  return normalizeCameraKeys(camera.keys.map(key => {
    const { anchor: _old, ...plain } = key;
    const pose = { ...plain, ...pathCameraAt(camera, key.t, subjectAt) };
    return anchorCameraPose(pose, subjectAt?.(key.t, next));
  }));
}

/** The first key of a camera that looks out of somebody's eyes or sits on them, a little in front so it is not inside the head. */
export function rigStart(rig, subject, t, fov = 75) {
  const turn = turnOf(subject);
  const [x, y, z] = quatRotate(turn, rig === 'mount' ? [0, 0.1, -0.15] : [0, 0, -0.15]);
  return limitCameraPose({ t, x: subject.x + x, y: subject.y + y, z: subject.z + z, ...anglesFromQuat(turn), fov });
}

/** The same keys, with an anchor on each one that has none (rigged takes whose keys never stored one). */
export function anchorMissingKeys(keys, subjectAt) {
  if (keys.every(key => key.anchor)) return keys;
  return normalizeCameraKeys(keys.map(key => key.anchor ? key : anchorCameraPose(key, subjectAt?.(key.t))));
}

/**
 * The player's { x, y, z, yaw } in a take at `seconds`, exactly where replay.mjs sampleReplay draws them (`smooth` as there), without
 * building the whole frame. `out` is reused by callers that ask every frame.
 */
const PLACE = ['x', 'y', 'z'];
export function takeSubjectAt(replay, seconds, out = {}, { smooth = false } = {}) {
  const frames = replay?.frames;
  if (!frames?.length) return null;
  const last = frames.length - 1;
  const at = Math.min(last, Math.max(0, seconds * replay.tickRate || 0));
  const nearest = Math.round(at);
  const tick = Math.abs(at - nearest) < 1e-9 ? nearest : at;
  const index = Math.floor(tick);
  const a = frames[index];
  const b = frames[index + 1] ?? a;
  const blend = b.teleport ? 0 : tick - index;
  if (smooth && blend > 0) {
    const [before, after] = neighbours(frames, index);
    for (const axis of PLACE) out[axis] = smoothBetween(before?.[axis], a[axis], b[axis], after?.[axis], blend);
    out.yaw = wrapAngle(smoothTurn(before?.yaw, a.yaw, b.yaw, after?.yaw, blend));
    return out;
  }
  out.x = a.x + (b.x - a.x) * blend;
  out.y = a.y + (b.y - a.y) * blend;
  out.z = a.z + (b.z - a.z) * blend;
  out.yaw = wrapAngle(a.yaw + wrapAngle(b.yaw - a.yaw) * blend);
  return out;
}

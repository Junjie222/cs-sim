// The feel of the first-person picture, changed after the take was recorded: smoother aim, more or less of the recoil on the view, a
// lean into strafes and a camera held in the hands. The take itself is not touched; only the camera turns, so the weapon in the hand
// and the shots stay the take's. At its starting values nothing here runs.
import { handheldOffset } from './editor-camera.mjs';
import { cameraRecoilScale } from './recoil.mjs';

const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
// At full smoothing the aim is averaged over a bell this wide (one standard deviation), and never drifts further from the real aim.
const WIDEST = 0.24;
const NARROWEST = 0.012;
const FURTHEST = 9 * Math.PI / 180;
const CS_VIEW_SHARE = 0.45;   // how much of the aim's recoil Counter-Strike shows on the view (cs2-recoil.mjs)

const tracks = new WeakMap();
/** The aim of a take without the view's jumps: yaw unwound past half turns, and the frames a stretch of it starts at. */
function aimTrack(replay) {
  let track = tracks.get(replay);
  if (track) return track;
  const { frames } = replay;
  const yaw = new Float64Array(frames.length), pitch = new Float64Array(frames.length), start = new Int32Array(frames.length);
  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index], before = frames[index - 1];
    pitch[index] = frame.pitch ?? 0;
    yaw[index] = index ? yaw[index - 1] + wrap(frame.yaw - before.yaw) : frame.yaw;
    // A teleport, a respawn, a death: the aim before says nothing about the aim after.
    const cut = !index || frame.teleport || (frame.health > 0) !== (before.health > 0);
    start[index] = cut ? index : start[index - 1];
  }
  const end = new Int32Array(frames.length);
  for (let index = frames.length - 1; index >= 0; index--) end[index] = index === frames.length - 1 || start[index + 1] === index + 1 ? index : end[index + 1];
  tracks.set(replay, track = { yaw, pitch, start, end });
  return track;
}

/** The recorded aim at `seconds`, smoothed by `amount` (0 to 1) with as much of what comes as of what was, so it never lags: { yaw, pitch } to add. */
export function smoothedAim(replay, seconds, amount) {
  const last = replay.frames.length - 1;
  if (!(amount > 0) || last < 1) return { yaw: 0, pitch: 0 };
  const track = aimTrack(replay);
  const at = Math.min(last, Math.max(0, seconds * replay.tickRate));
  const index = Math.min(last, Math.floor(at)), next = Math.min(track.end[index], index + 1), u = at - index;
  const width = NARROWEST * (WIDEST / NARROWEST) ** amount * replay.tickRate;
  const from = track.start[index], to = track.end[index];
  // The bell is cut short evenly on both sides near a jump, so it settles on the real aim there.
  const room = Math.min(at - from, to - at, width * 3);
  if (room <= 0) return { yaw: 0, pitch: 0 };
  const here = [track.yaw[index] + (track.yaw[next] - track.yaw[index]) * u, track.pitch[index] + (track.pitch[next] - track.pitch[index]) * u];
  const spread = Math.max(1e-3, room / 3);
  let weight = 0, yaw = 0, pitch = 0;
  for (let frame = Math.ceil(at - room); frame <= at + room; frame++) {
    const w = Math.exp(-0.5 * ((frame - at) / spread) ** 2);
    weight += w; yaw += w * (track.yaw[frame] - here[0]); pitch += w * (track.pitch[frame] - here[1]);
  }
  if (!weight) return { yaw: 0, pitch: 0 };
  return { yaw: held(yaw / weight), pitch: held(pitch / weight) };
}
const held = value => FURTHEST * Math.tanh(value / FURTHEST);

/** What of the recorded view is the gun's recoil, in radians: a take's yaw and pitch already have it on them. */
export function recoilOnView(pose) {
  const scale = pose.csTurn ? { pitch: CS_VIEW_SHARE, yaw: CS_VIEW_SHARE } : cameraRecoilScale(pose.weapon);
  return { yaw: (pose.recoilYaw ?? 0) * scale.yaw, pitch: (pose.recoilPitch ?? 0) * scale.pitch };
}

/**
 * What to add to the first-person view of `pose`: { yaw, pitch, roll, x, y, z } (metres along the view's own right, up and back), or null.
 * `film` is the film's clock, for the hands; `scoped` keeps the aim as it was, since a scope shows every step off target.
 */
export function feelOffset(look, pose, { replay, film = 0, scoped = false } = {}) {
  const out = { yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0 };
  let any = false;
  if (look.aimSmooth > 0 && replay && !scoped && pose.health > 0) {
    const smooth = smoothedAim(replay, pose.replayTime ?? 0, look.aimSmooth);
    out.yaw += smooth.yaw; out.pitch += smooth.pitch;
    any = true;
  }
  if ((look.viewKick ?? 1) !== 1) {
    const kick = recoilOnView(pose);
    out.yaw += kick.yaw * (look.viewKick - 1); out.pitch += kick.pitch * (look.viewKick - 1);
    any = true;
  }
  if (look.strafeLean > 0 && Number.isFinite(pose.vx)) {
    // Speed to the right of the view, in metres a second: a full strafe (6.3 m/s) leans three degrees at full strength.
    const right = Math.cos(pose.yaw) * pose.vx - Math.sin(pose.yaw) * pose.vz;
    out.roll -= Math.max(-1.6, Math.min(1.6, right / 6.35)) * look.strafeLean * 3 * Math.PI / 180;
    any = true;
  }
  if (look.povShake > 0) {
    // Another walk than the free cameras', so a cut between them does not swing together.
    const hands = handheldOffset(film, look.povShake, look.povShakePace, 5);
    for (const axis of ['yaw', 'pitch', 'roll', 'x', 'y', 'z']) out[axis] += hands[axis];
    any = true;
  }
  return any ? out : null;
}

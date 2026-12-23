// Who and what a film's camera follows, by the take's own clock: the recorded player or any bot, their feet, their eyes, or a part of
// the body. Everything is read from the take, so a seek, a still and an export frame all find the same place.
import { scopedFov } from './chase-camera.mjs';
import { defaultEyeY } from './crouch-view.mjs';
import { CHEST_HEIGHT, takeSubjectAt } from './camera-rig.mjs';
import { neighbours, smoothBetween, smoothTurn } from './smooth-sample.mjs';
import { quatFromAngles } from './quat.mjs';
import { throwPlace } from './take-throws.mjs';

/** The bones behind the names of camera-rig.mjs CAMERA_BONES on a CS2 body, and where they are on one that has none (metres up). */
export const BONE_NAMES = Object.freeze({ head: 'head_0', chest: 'spine_2', handR: 'hand_R', handL: 'hand_L', hips: 'pelvis' });
export const BONE_LABELS = Object.freeze({ head: 'Head', chest: 'Chest', handR: 'Right hand', handL: 'Left hand', hips: 'Hips' });
export const BONE_HEIGHTS = { head: 1.62, chest: 1.25, handR: 1.15, handL: 1.15, hips: 0.95 };
const BOT_EYES = 1.62;
const JUMP = 3.5;
const FALL_SECONDS = 0.6, FALL_DROP = 0.9;
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

function between(replay, seconds) {
  const { frames } = replay;
  const at = Math.min(frames.length - 1, Math.max(0, seconds * replay.tickRate || 0));
  const nearest = Math.round(at);
  const tick = Math.abs(at - nearest) < 1e-9 ? nearest : at;
  const index = Math.floor(tick);
  return { frames, index, u: tick - index, a: frames[index], b: frames[index + 1] ?? frames[index] };
}

/** How many bots a take has. */
export function botCount(replay) {
  let count = 0;
  for (const frame of replay?.frames ?? []) count = Math.max(count, frame.bots?.length ?? 0);
  return count;
}

/** Bot `index` of the take at `seconds`, on the same curve through the ticks as it is drawn: { x, y, z, yaw, pitch, fallen }. */
export function takeBotAt(replay, index, seconds) {
  if (!replay?.frames?.length) return null;
  const { frames, index: tick, u, a, b } = between(replay, seconds);
  const row = a.bots?.[index];
  if (!row) return null;
  const next = b.bots?.[index];
  const walks = next && row[5] > 0 && next[5] > 0 && !b.teleport && Math.hypot(next[0] - row[0], next[2] - row[2]) <= JUMP;
  let place = row;
  if (walks && u > 0) {
    const [before, after] = neighbours(frames, tick);
    const near = (frame, from) => { const other = frame?.bots?.[index]; return other?.[5] > 0 && Math.hypot(other[0] - from[0], other[2] - from[2]) <= JUMP ? other : undefined; };
    const from = near(before, row), to = near(after, next);
    const along = n => smoothBetween(from?.[n], row[n], next[n], to?.[n], u);
    place = [along(0), along(1), along(2), smoothTurn(from?.[3], row[3], next[3], to?.[3], u), along(4)];
  }
  // How far a body has gone down since it was hit, so a camera that watches it looks at the floor in time.
  let fallen = 0;
  if (row[5] === 0) {
    const reach = Math.ceil(FALL_SECONDS * replay.tickRate);
    let since = 0;
    while (since < reach && tick - since > 0 && frames[tick - since - 1].bots?.[index]?.[5] === 0) since++;
    const part = Math.min(1, (since + u) / reach);
    fallen = part * part * (3 - 2 * part);
  }
  return { x: place[0], y: place[1], z: place[2], yaw: wrapAngle(place[3]), pitch: place[4] ?? 0, fallen };
}

/** What the recorded player saw at `seconds`: a camera pose, zoomed while a scope was up. `fov` is the first-person field of view. */
export function takeEyesAt(replay, seconds, fov = 90) {
  const place = takeSubjectAt(replay, seconds, {}, { smooth: true });
  if (!place) return null;
  const { frames, index, u, a, b } = between(replay, seconds);
  const read = frame => frame.eyeY ?? defaultEyeY(frame);
  const [before, after] = u > 0 && !b.teleport ? neighbours(frames, index) : [];
  const along = of => u > 0 && !b.teleport ? smoothBetween(before && of(before), of(a), of(b), after && of(after), u) : of(a);
  return { x: place.x, y: along(read), z: place.z, yaw: place.yaw, pitch: along(frame => frame.pitch ?? 0), roll: 0, fov: scopedFov(a, fov) };
}

/**
 * Finds what a camera follows. `boneAt(subject, bone, seconds)` gives a drawn body part as { x, y, z, q } or null (view.mjs); without
 * it, before the bodies are loaded, or for a `rough` camera, the part is where it is on somebody standing. `take()` is the take, `fov()` the player's view.
 * `staged(subject, seconds)` is an actor of the film or whoever stands in for somebody (actor-host.mjs placeOf), or undefined.
 */
export function createCameraSubjects({ take, boneAt, fov = () => 90, staged = () => undefined }) {
  function body(subject, seconds) {
    const place = staged(subject, seconds);
    return place === undefined ? recorded(subject, seconds) : place;
  }
  const recorded = (subject, seconds) => subject === undefined ? takeSubjectAt(take(), seconds, {}, { smooth: true }) : takeBotAt(take(), subject, seconds);
  function bone({ subject, bone: name = 'head', rough }, seconds, place) {
    const drawn = rough ? null : boneAt?.(subject, name, seconds);
    return drawn ?? { x: place.x, y: place.y + BONE_HEIGHTS[name] - (place.fallen ?? 0) * FALL_DROP, z: place.z };
  }
  return {
    /** The subject of `camera` at a moment of the take, in the terms its rig needs (camera-rig.mjs). */
    at(seconds, camera = {}) {
      const { subject, rig, bone: name, turn, point, grenade } = camera;
      // A place or a grenade is handed over as the feet of somebody whose chest is there, because that is what a camera aims at.
      if (point) return { x: point[0], y: point[1] - CHEST_HEIGHT, z: point[2], yaw: 0 };
      if (grenade !== undefined) { const thrown = throwPlace(take(), grenade, seconds); if (thrown) thrown.y -= CHEST_HEIGHT; return thrown; }
      const place = body(subject, seconds);
      if (!place) return null;
      if (rig === 'eyes') {
        if (place.eyeY !== undefined) return { x: place.x, y: place.eyeY - place.fallen * FALL_DROP, z: place.z, yaw: place.yaw, q: quatFromAngles(place) };
        if (subject === undefined) { const eyes = takeEyesAt(take(), seconds); return { ...eyes, q: quatFromAngles(eyes) }; }
        return { x: place.x, y: place.y + BOT_EYES - place.fallen * FALL_DROP, z: place.z, yaw: place.yaw, q: quatFromAngles(place) };
      }
      if (rig === 'mount') {
        const part = bone(camera, seconds, place);
        return { x: part.x, y: part.y, z: part.z, yaw: place.yaw, q: turn && part.q ? part.q : quatFromAngles({ yaw: place.yaw }) };
      }
      if (rig === 'watch' || rig === 'orbit') {
        // The aim is CHEST_HEIGHT over the subject, so a body part is handed over as feet that far under it.
        if (name) { const part = bone(camera, seconds, place); return { x: part.x, y: part.y - CHEST_HEIGHT, z: part.z, yaw: place.yaw }; }
        if (place.fallen) place.y -= place.fallen * FALL_DROP;
      }
      return place;
    },
    eyesAt: seconds => takeEyesAt(take(), seconds, fov()),
    /** Whether whoever `subject` names lies dead at `seconds`: a camera or a focus on them then has a body on the ground to follow. */
    downAt(seconds, subject) {
      const place = staged(subject, seconds);
      if (place !== undefined) return place?.fallen > 0;
      if (subject !== undefined) return takeBotAt(take(), subject, seconds)?.fallen > 0;
      const now = take();
      return Boolean(now?.frames?.length) && between(now, seconds).a.health === 0;
    },
  };
}

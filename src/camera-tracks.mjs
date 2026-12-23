// The lens and the roll of a camera on tracks of their own, over its path: a zoom or a tilt can start and stop where the path has no key.
// `camera.tracks` is undefined until used; then { lens: [{ t, v, ease }], roll: [...] } with film seconds, the lens as a field of view and
// the roll in degrees (so it can go round more than once). A track takes over from what the path's keys say about it. Pure functions.
import { FREE_CAMERA_FOV } from './editor-camera.mjs';

const RAD = Math.PI / 180;
const SAME = 1e-3;
/** Two keys of a track never sit closer than this. */
export const TRACK_SNAP = 1 / 64;
export const TRACK_KEY_LIMIT = 256;
export const TRACK_EASES = Object.freeze(['smooth', 'linear', 'hold']);
const half = degrees => Math.log(Math.tan(degrees * RAD / 2));
const whole = value => 2 * Math.atan(Math.exp(value)) / RAD;
/**
 * `read(pose)` is the value a camera pose has and `write` puts one in. The lens blends by how large things look, so a zoom is even; `apart`
 * is the smallest change that counts.
 */
export const CAMERA_TRACKS = Object.freeze({
  lens: { name: 'Lens', min: FREE_CAMERA_FOV.min, max: FREE_CAMERA_FOV.max, apart: 0.05, read: pose => pose.fov, write(pose, v) { pose.fov = v; }, to: half, from: whole },
  roll: { name: 'Roll', min: -1080, max: 1080, apart: 0.05, read: pose => (pose.roll ?? 0) / RAD, write(pose, v) { pose.roll = Math.atan2(Math.sin(v * RAD), Math.cos(v * RAD)); }, to: v => v, from: v => v },
});

function normalizeTrack(id, keys) {
  const { min, max } = CAMERA_TRACKS[id];
  const rows = (Array.isArray(keys) ? keys : []).filter(key => key && Number.isFinite(key.t) && key.t >= 0 && Number.isFinite(key.v))
    .map(({ t, v, ease }) => ({ t: Math.round(t * 1e4) / 1e4, v: Math.round(Math.min(max, Math.max(min, v)) * 1e3) / 1e3, ...(ease !== 'smooth' && TRACK_EASES.includes(ease) && { ease }) }))
    .sort((a, b) => a.t - b.t);
  const result = [];
  for (const row of rows) if (result.length && row.t - result.at(-1).t < SAME) result[result.length - 1] = row; else result.push(row);
  return result.slice(0, TRACK_KEY_LIMIT);
}
export function normalizeCameraTracks(tracks) {
  const result = {};
  for (const id of Object.keys(CAMERA_TRACKS)) { const keys = normalizeTrack(id, tracks?.[id]); if (keys.length) result[id] = keys; }
  return Object.keys(result).length ? result : undefined;
}

// The slope at a key, never so steep that the curve swings past it.
function slopeAt(keys, i, to) {
  const at = keys[i], a = keys[i - 1], b = keys[i + 1];
  if (!a || !b) return 0;
  const before = (to(at.v) - to(a.v)) / (at.t - a.t), after = (to(b.v) - to(at.v)) / (b.t - at.t);
  if (before * after <= 0) return 0;
  return Math.sign(before) * Math.min(3 * Math.abs(before), 3 * Math.abs(after), Math.abs(((at.t - a.t) * after + (b.t - at.t) * before) / (b.t - a.t)));
}
/** The track's value at `t`: before the first key and after the last it stays. */
export function trackValue(id, keys, t) {
  const { to, from } = CAMERA_TRACKS[id];
  if (t <= keys[0].t) return keys[0].v;
  if (t >= keys.at(-1).t) return keys.at(-1).v;
  let i = 0;
  while (keys[i + 1].t <= t) i++;
  const a = keys[i], b = keys[i + 1];
  if (a.ease === 'hold' || a.v === b.v) return a.v;
  const span = b.t - a.t, u = (t - a.t) / span, va = to(a.v), vb = to(b.v);
  if (a.ease === 'linear') return from(va + (vb - va) * u);
  const u2 = u * u, u3 = u2 * u;
  return from((2 * u3 - 3 * u2 + 1) * va + (u3 - 2 * u2 + u) * span * slopeAt(keys, i, to) + (3 * u2 - 2 * u3) * vb + (u3 - u2) * span * slopeAt(keys, i + 1, to));
}
/** Puts the tracks over the pose the path gave (in place). */
export function applyCameraTracks(pose, tracks, t) {
  if (tracks) for (const id in CAMERA_TRACKS) if (tracks[id]) CAMERA_TRACKS[id].write(pose, trackValue(id, tracks[id], t));
  return pose;
}

// ── Edits ── each answers the `tracks` for the camera.
export const trackKeyAt = (camera, id, t, reach = TRACK_SNAP) => camera.tracks?.[id]?.find(key => Math.abs(key.t - t) <= reach);
/** Keys the track at `t`, or changes the key there. A new track starts with what the path's keys said, so the zoom that was there stays. */
export function putTrackKey(camera, id, t, v, ease) {
  const { read, apart } = CAMERA_TRACKS[id];
  let keys = camera.tracks?.[id];
  if (!keys) {
    // Roll on the path is the short way round from key to key.
    let last;
    keys = camera.keys.map(key => { let value = read(key); if (id === 'roll' && last !== undefined) value = last + Math.atan2(Math.sin((value - last) * RAD), Math.cos((value - last) * RAD)) / RAD; last = value; return { t: key.t, v: value, ...(key.ease === 'hold' && { ease: 'hold' }) }; });
    if (keys.every(key => Math.abs(key.v - keys[0].v) < apart)) keys = [];
  }
  const old = keys.find(key => Math.abs(key.t - t) <= TRACK_SNAP);
  return normalizeCameraTracks({ ...camera.tracks, [id]: [...keys.filter(key => key !== old), { t: old?.t ?? t, v, ease: ease ?? old?.ease }] });
}
const at = (times, t) => times.some(other => Math.abs(other - t) <= SAME);
export const dropTrackKeys = (camera, id, times) => normalizeCameraTracks({ ...camera.tracks, [id]: camera.tracks[id].filter(key => !at(times, key.t)) });
export const changeTrackKeys = (camera, id, times, change) => normalizeCameraTracks({ ...camera.tracks, [id]: camera.tracks[id].map(key => at(times, key.t) ? { ...key, ...change(key) } : key) });
/** Every key's time through `place` (null leaves it out): when the path is moved, stretched or turned round. */
export function retimeTracks(tracks, place) {
  if (!tracks) return undefined;
  return normalizeCameraTracks(Object.fromEntries(Object.entries(tracks).map(([id, keys]) => [id, keys.flatMap(key => { const t = place(key.t); return t === null ? [] : [{ ...key, t }]; })])));
}
/** A track played the other way round about `first` + `last`: a held or straight stretch keeps its kind. */
export function reverseTracks(tracks, first, last) {
  if (!tracks) return undefined;
  return normalizeCameraTracks(Object.fromEntries(Object.entries(tracks).map(([id, keys]) => [id, keys.map((key, i) => ({ t: first + last - key.t, v: key.v, ease: keys[i - 1]?.ease })).filter(key => key.t >= 0)])));
}

/** The lane's part in the selection (film-selection.mjs). */
export function trackLaneKeys(id) {
  const keysOf = film => film.camera.tracks?.[id] ?? [];
  const change = (film, tracks) => ({ camera: { ...film.camera, tracks } });
  const place = keys => normalizeTrack(id, keys);
  return {
    times: film => keysOf(film).map(key => key.t),
    move(film, times, delta) {
      if (!delta || !keysOf(film).some(key => at(times, key.t))) return null;
      return { change: change(film, normalizeCameraTracks({ ...film.camera.tracks, [id]: keysOf(film).map(key => at(times, key.t) ? { ...key, t: key.t + delta } : key) })), times: times.map(t => t + delta) };
    },
    drop: (film, times) => keysOf(film).some(key => at(times, key.t)) ? change(film, dropTrackKeys(film.camera, id, times)) : null,
    copy: (film, times) => keysOf(film).filter(key => at(times, key.t)),
    paste(film, items, delta) {
      const added = place(items.map(item => ({ ...item, t: item.t + delta })));
      return { change: change(film, normalizeCameraTracks({ ...film.camera.tracks, [id]: [...keysOf(film).filter(key => !added.some(other => Math.abs(other.t - key.t) <= TRACK_SNAP)), ...added] })), times: added.map(key => key.t) };
    },
  };
}

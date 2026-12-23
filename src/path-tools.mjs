// Whole-path edits of a camera's keys, and the numbers shown about it: even speed, a set length, reversed, moved to another place.
// Pure functions; a list of keys goes in and a new one comes out.
import { normalizeCameraKeys } from './editor-camera.mjs';
import { pathCameraAt } from './camera-rig.mjs';
import { normalizeCameraTracks, retimeTracks } from './camera-tracks.mjs';

const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
export const SHORTEST_PATH = 0.2;
const plainTimes = keys => keys.map(({ curve: _curve, ...key }) => key);

/** Metres flown in each stretch, leaving out held ones (which stand still, then cut). */
export function stretchLengths(camera, subjectAt, steps = 24) {
  const { keys } = camera;
  return keys.slice(0, -1).map((key, i) => {
    if (key.ease === 'hold') return null;
    let length = 0, before = pathCameraAt(camera, key.t, subjectAt);
    for (let s = 1; s <= steps; s++) {
      const at = pathCameraAt(camera, key.t + (keys[i + 1].t - key.t) * s / steps, subjectAt);
      length += Math.hypot(at.x - before.x, at.y - before.y, at.z - before.z);
      before = at;
    }
    return length;
  });
}
/** { keys, seconds, metres, fastest }: what the path is. */
export function pathNumbers(camera, subjectAt) {
  const { keys } = camera;
  if (keys.length < 2) return { keys: keys.length, seconds: 0, metres: 0, fastest: 0 };
  const lengths = stretchLengths(camera, subjectAt);
  const speeds = lengths.map((length, i) => (length ?? 0) / Math.max(1e-6, keys[i + 1].t - keys[i].t));
  return { keys: keys.length, seconds: keys.at(-1).t - keys[0].t, metres: lengths.reduce((sum, length) => sum + (length ?? 0), 0), fastest: Math.max(...speeds) };
}

/**
 * The inner keys moved in time so the camera covers ground at one speed. The first and last key stay, and a held key keeps its length.
 * Moving keys in time bends the path a little, so it is measured again a few times. Eases go: they are what made the speed uneven.
 */
export function evenSpeed(camera, subjectAt) {
  const eased = camera.keys.some(key => key.curve || (key.ease && key.ease !== 'hold'));
  let keys = plainTimes(camera.keys).map(({ ease, ...key }) => ease === 'hold' ? { ...key, ease } : key);
  if (keys.length < 3 && !eased) return null;
  if (keys.length > 2) for (let round = 0; round < 8; round++) {
    const lengths = stretchLengths({ ...camera, keys }, subjectAt);
    const spans = lengths.map((_, i) => keys[i + 1].t - keys[i].t);
    const still = spans.reduce((sum, span, i) => sum + (lengths[i] === null ? span : 0), 0);
    const total = lengths.reduce((sum, length) => sum + (length === null ? 0 : Math.max(0.05, length)), 0);
    const time = keys.at(-1).t - keys[0].t - still;
    if (!(total > 0) || !(time > 0)) break;
    let t = keys[0].t;
    keys = keys.map((key, i) => {
      const at = i === keys.length - 1 ? key.t : t;
      if (i < lengths.length) t += lengths[i] === null ? spans[i] : time * Math.max(0.05, lengths[i]) / total;
      return { ...key, t: at };
    });
  }
  return normalizeCameraKeys(keys);
}

/** The keys stretched or squeezed to run from `start` to `end`, with their rhythm kept. */
export function fitPath(keys, start, end) {
  if (keys.length < 2 || !(end - start >= SHORTEST_PATH - 1e-9)) return null;
  const first = keys[0].t, scale = (end - start) / (keys.at(-1).t - first);
  return normalizeCameraKeys(keys.map(key => ({ ...key, t: start + (key.t - first) * scale })));
}
/** The same path flown the other way. Eases and curves turn round with it. */
export function reversePath(keys) {
  if (keys.length < 2) return null;
  const first = keys[0].t, last = keys.at(-1).t;
  const flip = { 'ease-in': 'ease-out', 'ease-out': 'ease-in' };
  return normalizeCameraKeys(keys.map((key, i) => {
    const { curve: _curve, ease, ...plain } = key;
    const curve = keys[i - 1]?.curve;
    // A held key belongs to the stretch after it: that stretch now ends where it began.
    const held = keys[i - 1]?.ease === 'hold' ? 'hold' : ease === 'hold' ? undefined : flip[ease] ?? ease;
    return { ...plain, t: first + last - key.t, ...(held && { ease: held }), ...(curve && { curve: [1 - curve[2], 1 - curve[3], 1 - curve[0], 1 - curve[1]] }) };
  }));
}

// ── Saved moves ──
/**
 * A path freed from its place in the take: times from its first key, and places as seen from where the player stood and faced then. A
 * camera that rides with him has every key placed by where he was at that key, so it fits a take where he runs another way.
 * `world` keeps the places on the map too, so it can be put back on the same spot.
 */
const ridesAlong = rig => ['follow', 'orbit', 'eyes', 'mount'].includes(rig);
export function freePath(camera, subjectAt) {
  const { keys, interpolation, handheld, handheldPace } = camera;
  if (!keys.length) return null;
  const placeAt = t => ({ x: keys[0].x, y: keys[0].y, z: keys[0].z, yaw: keys[0].yaw, ...subjectAt?.(t, { ...camera, rig: 'own' }) });
  const first = placeAt(keys[0].t);
  return { interpolation, handheld, handheldPace, rig: camera.rig, ...(camera.bone && { bone: camera.bone }), ...(camera.turn && { turn: true }), ...(camera.point && { point: [...camera.point] }), ...(camera.tracks && { tracks: retimeTracks(camera.tracks, t => t - keys[0].t < 0 ? null : t - keys[0].t) }),
    keys: keys.map(({ t, anchor: _anchor, ...given }) => {
      const key = { ...given, ...pathCameraAt(camera, t, subjectAt) };
      const from = ridesAlong(camera.rig) ? placeAt(t) : first;
      const c = Math.cos(from.yaw), s = Math.sin(from.yaw);
      const x = key.x - from.x, z = key.z - from.z;
      return { ...key, t: t - keys[0].t, world: [key.x, key.y, key.z, key.yaw], x: x * c - z * s, y: key.y - from.y, z: x * s + z * c, yaw: wrapAngle(key.yaw - from.yaw) };
    }) };
}
/**
 * The keys of a saved move from film second `t`: around where the player is (`placeAt(t)`), or on its own spot of the map without that.
 * `size` makes the distances larger or smaller, `stretch` the time.
 */
export function placePath(move, t, { placeAt = null, size = 1, stretch = 1 } = {}) {
  const first = placeAt?.(t);
  return normalizeCameraKeys(move.keys.map(({ world, ...key }) => {
    const at = { ...key, t: t + key.t * stretch };
    const base = ridesAlong(move.rig) ? placeAt?.(at.t) : first;
    if (!base) return world ? { ...at, x: world[0], y: world[1], z: world[2], yaw: world[3] } : at;
    const c = Math.cos(base.yaw), s = Math.sin(base.yaw);
    const x = key.x * size, z = key.z * size;
    return { ...at, x: base.x + x * c + z * s, y: base.y + key.y * size, z: base.z - x * s + z * c, yaw: wrapAngle(key.yaw + base.yaw) };
  }));
}
export const SAVED_MOVE_LIMIT = 60;
const MOVE_RIGS = ['own', 'watch', 'follow', 'orbit', 'eyes', 'mount'];
export function normalizeSavedMoves(list) {
  if (!Array.isArray(list)) return [];
  const result = [];
  for (const row of list) {
    const name = typeof row?.name === 'string' ? row.name.replace(/\s+/g, ' ').trim().slice(0, 32) : '';
    const keys = normalizeCameraKeys(row?.keys);
    if (!name || !keys.length || result.some(other => other.name === name)) continue;
    const worlds = new Map(row.keys.filter(key => Array.isArray(key?.world) && key.world.length === 4 && key.world.every(Number.isFinite)).map(key => [Math.round(key.t * 1e4), key.world]));
    result.push({ name, ...(typeof row.map === 'string' && { map: row.map.slice(0, 60) }), rig: MOVE_RIGS.includes(row.rig) ? row.rig : 'own',
      interpolation: ['smooth', 'linear', 'ease', 'spline'].includes(row.interpolation) ? row.interpolation : 'smooth',
      ...(typeof row.bone === 'string' && { bone: row.bone }), ...(row.turn === true && { turn: true }), ...(Array.isArray(row.point) && row.point.length === 3 && row.point.every(Number.isFinite) && { point: row.point }), ...(row.tracks && { tracks: normalizeCameraTracks(row.tracks) }),
      handheld: Number.isFinite(row.handheld) ? Math.min(1, Math.max(0, row.handheld)) : 0, handheldPace: Number.isFinite(row.handheldPace) ? row.handheldPace : 1,
      keys: keys.map(key => { const world = worlds.get(Math.round(key.t * 1e4)); return world ? { ...key, world } : key; }) });
  }
  return result.slice(0, SAVED_MOVE_LIMIT);
}

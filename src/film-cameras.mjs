// The cameras of a film. `film.camera` is the one being worked on, which every edit of keys, rig and handheld goes to; `film.others`
// holds the rest, and is undefined in a film with one camera. Each has an `id` (1 when it has none: the camera every older film has) and
// a `name`. Choosing another camera swaps it into `film.camera`; it changes nothing about the film, so it is no undo step.
//
// Pure functions: those that say so answer the changed parts of the film for the editor's edit().
import { CAMERA_INTERPOLATIONS, HANDHELD_PACE_RANGE, normalizeCameraKeys, normalizeCameraMath, CAMERA_MATH } from './editor-camera.mjs';
import { CAMERA_BONES, normalizeCameraRig } from './camera-rig.mjs';
import { normalizeCameraTracks } from './camera-tracks.mjs';
import { dropShotsOf } from './film-shots.mjs';

export const CAMERA_LIMIT = 24;
export const CAMERA_NAME_LENGTH = 32;
/** The colour of a camera's row, its shots and its label, by id. The first is the camera path's own. */
export const CAMERA_TAPES = Object.freeze(['var(--tape-path)', '#5bb98c', '#b07ad9', '#d9a441', '#5a9bd8', '#d96a8b', '#8fae4a', '#4fb6b2']);

export const cameraId = camera => camera?.id ?? 1;
export const cameraName = camera => camera?.name || `Camera ${cameraId(camera)}`;
export const cameraTape = id => CAMERA_TAPES[(id - 1) % CAMERA_TAPES.length];

/** Every camera of the film, by id. The list is kept for as long as the cameras are the same. */
const lists = new WeakMap();
export function camerasOf(film) {
  if (!film.others?.length) return [film.camera];
  let list = lists.get(film);
  if (!list) lists.set(film, list = [film.camera, ...film.others].sort((a, b) => cameraId(a) - cameraId(b)));
  return list;
}
export const cameraById = (film, id) => cameraId(film.camera) === id ? film.camera : film.others?.find(camera => cameraId(camera) === id);

/** The film with camera `id` as the one being worked on. */
export function selectCamera(film, id) {
  if (cameraId(film.camera) === id) return film;
  const next = film.others?.find(camera => cameraId(camera) === id);
  return next ? { ...film, camera: next, others: [film.camera, ...film.others.filter(camera => camera !== next)] } : film;
}
const freeId = film => Math.max(...camerasOf(film).map(cameraId)) + 1;
/** "Orbit", then "Orbit 2": a name no camera has yet. */
export function freeCameraName(film, base) {
  const names = new Set(camerasOf(film).map(cameraName));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
/** A camera nobody has touched: a new one takes its place instead of leaving it behind empty. */
const untouched = (film, camera) => !camera.keys.length && !camera.name && !(camera.handheld > 0) && !film.shots?.some(shot => shot.camera === cameraId(camera));

/** The parts of the film with `camera` added and chosen, or null when it has as many as it can. */
export function addCamera(film, camera, { replaceEmpty = false } = {}) {
  if (replaceEmpty && untouched(film, film.camera)) return { camera: { ...camera, id: cameraId(film.camera) } };
  if (camerasOf(film).length >= CAMERA_LIMIT) return null;
  return { camera: { ...camera, id: freeId(film) }, others: [film.camera, ...(film.others ?? [])] };
}
/** The parts without camera `id`. Its shots go with it. The last camera stays: null. */
export function dropCamera(film, id) {
  const left = camerasOf(film).filter(camera => cameraId(camera) !== id);
  if (!left.length || left.length === camerasOf(film).length) return null;
  const camera = cameraId(film.camera) === id ? left.findLast(other => cameraId(other) < id) ?? left[0] : film.camera;
  const others = left.filter(other => other !== camera);
  return { camera, others: others.length ? others : undefined, shots: dropShotsOf(film.shots, id) };
}
export const cleanCameraName = name => typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, CAMERA_NAME_LENGTH) : '';
/** The parts with camera `id` changed by `patch`, whichever one is being worked on. */
export function changeCamera(film, id, patch) {
  if (cameraId(film.camera) === id) return { camera: { ...film.camera, ...patch } };
  return { others: film.others.map(camera => cameraId(camera) === id ? { ...camera, ...patch } : camera) };
}

// ── What a take saves ──
const clamp = (value, range, fallback) => Number.isFinite(value) ? Math.min(range.max, Math.max(range.min, value)) : fallback;
/** The fields a camera has besides the ones every film saved from the start. Only what differs from a plain camera is written. */
export function normalizeCameraExtras({ id, name, subject, bone, turn, tracks, point, grenade } = {}) {
  const result = {};
  if (Number.isInteger(id) && id > 1 && id < 1e6) result.id = id;
  const clean = cleanCameraName(name);
  if (clean) result.name = clean;
  if (Number.isInteger(subject) && subject >= 0 && subject < 64) result.subject = subject;
  if (CAMERA_BONES.includes(bone)) result.bone = bone;
  // Instead of somebody: a place in the map, or a grenade of the take (take-throws.mjs).
  if (Array.isArray(point) && point.length === 3 && point.every(value => Number.isFinite(value) && Math.abs(value) < 1e5)) result.point = point.map(value => Math.round(value * 1e4) / 1e4);
  else if (Number.isSafeInteger(grenade) && grenade >= 0) result.grenade = grenade;
  if (turn === true) result.turn = true;
  const own = normalizeCameraTracks(tracks);
  if (own) result.tracks = own;
  return result;
}
export function normalizeCamera(camera) {
  if (!camera || typeof camera !== 'object') return undefined;
  return { ...normalizeCameraExtras(camera), keys: normalizeCameraKeys(camera.keys), rig: normalizeCameraRig(camera.rig),
    interpolation: CAMERA_INTERPOLATIONS.includes(camera.interpolation) ? camera.interpolation : 'smooth',
    handheld: clamp(camera.handheld, { min: 0, max: 1 }, 0), handheldPace: clamp(camera.handheldPace, HANDHELD_PACE_RANGE, HANDHELD_PACE_RANGE.default),
    math: normalizeCameraMath(camera.math) ?? CAMERA_MATH };
}
/** The other cameras as saved, without ones that share an id with `mine` or each other. */
export function normalizeCameras(list, mine = 1) {
  if (!Array.isArray(list)) return undefined;
  const taken = new Set([mine]);
  const result = [];
  for (const row of list) {
    const camera = normalizeCamera(row);
    if (!camera || taken.has(cameraId(camera)) || result.length >= CAMERA_LIMIT - 1) continue;
    taken.add(cameraId(camera));
    result.push(camera);
  }
  return result.length ? result : undefined;
}

// The film: everything the replay editor edits about a take, in one plain object that can be saved, compared and put back.
//
//   version    the shape of this object, for reading films saved by older builds (FILM_VERSION)
//   camera     { keys, interpolation, handheld, handheldPace, rig, math }; `math` is the camera motion the film was made with
//              (editor-camera.mjs CAMERA_MATH), which an old film keeps for good unless you move it to the current motion. It is the
//              camera being worked on; in a film with several it also has an `id` and a `name` (film-cameras.mjs)
//   others     the film's other cameras, and shots: which camera it shows when (film-shots.mjs); both undefined until used
//   look       the look at the playhead, and lookTracks: its keyframes, setting -> keys
//   time       what makes the film's time differ from the take's: speed keys, freezes, rewinds and cuts (film-time.mjs), or undefined
//   range, loop, markers   the marks, the loop and the named moments, in film seconds (film-marks.mjs)
//   actors, actorTakes, cues   who else is in the scene and what goes off in it, on take time (film-actors.mjs, film-cues.mjs), or undefined
//   versions   other films of the same take (film-versions.mjs), or undefined
//   viewmodel, finishes, ragdoll   the take's own, or undefined while it follows the player's settings
//
// A film is never changed in place. An edit makes a new one with the parts it touches replaced, so undo (film-history.mjs) keeps
// old films for free and the editor sees what changed by comparing parts. The saved take stores the flat edit of take-edit.mjs;
// filmFromEdit and editFromFilm are the only two places that know both shapes.

import { CAMERA_MATH, HANDHELD_PACE_RANGE, normalizeCameraKeys, normalizeKeyEase, ORIGINAL_CAMERA_MATH, upsertCameraKey } from './editor-camera.mjs';
import { anchorMissingKeys } from './camera-rig.mjs';
import { DEFAULT_LOOK, normalizeLook } from './editor-look.mjs';
import { trackCount } from './look-tracks.mjs';
import { normalizeTakeEdit } from './take-edit.mjs';
import { normalizeRange } from './film-marks.mjs';
import { normalizeCameraExtras } from './film-cameras.mjs';

// 1: edits saved without a version. 2: the version and the camera's motion version are written. 3: film time, loop and markers. 4: several
// cameras, shots, and cameras that follow anybody. 5: actors and cues. 6: lens and roll tracks,
// shots that show several cameras at once, and versions.
export const FILM_VERSION = 6;
/** Two camera keys never sit closer than this; keying this near a key updates it. */
export const KEY_SNAP_SECONDS = 1 / 64;
const SAME_KEY = 1e-3;
const NO_MARKERS = Object.freeze([]);

export function createFilmCamera() {
  return { keys: [], interpolation: 'smooth', handheld: 0, handheldPace: HANDHELD_PACE_RANGE.default, rig: 'own', math: CAMERA_MATH };
}

export function createFilm(look = DEFAULT_LOOK) {
  return { version: FILM_VERSION, camera: createFilmCamera(), look: normalizeLook(look), lookTracks: {},
    others: undefined, shots: undefined, actors: undefined, actorTakes: undefined, cues: undefined, viewmodel: undefined, finishes: undefined, ragdoll: undefined, time: undefined, range: undefined, loop: undefined, markers: NO_MARKERS, versions: undefined };
}

/** Whether a film's camera moves in a way its motion version decides: a path to fly or a shaking hand. */
export const cameraMoves = camera => camera.keys.length > 0 || camera.handheld > 0;

/**
 * The film a saved take opens with. `edit` is the take's edit (undefined for a new recording) and `subjectAt` finds the player,
 * for rigged keys that never stored where the player was.
 */
export function filmFromEdit(edit, { look, subjectAt } = {}) {
  const film = createFilm(look);
  const parsed = normalizeTakeEdit(edit);
  if (!parsed) return film;
  const rig = parsed.cameraRig ?? 'own';
  const camera = { ...parsed.cameraInfo, keys: parsed.cameraKeys, interpolation: parsed.interpolation,
    handheld: parsed.handheld, handheldPace: parsed.handheldPace ?? HANDHELD_PACE_RANGE.default, rig, math: CAMERA_MATH };
  if (rig !== 'own') camera.keys = anchorMissingKeys(camera.keys, subjectAt && (t => subjectAt(t, camera)));
  // No version: the take was filmed with the original motion. With no path and no shake there is nothing to keep.
  if (cameraMoves(camera)) camera.math = parsed.cameraMath ?? ORIGINAL_CAMERA_MATH;
  return { ...film, camera, others: parsed.cameras, shots: parsed.shots, actors: parsed.actors, actorTakes: parsed.actorTakes, cues: parsed.cues, look: parsed.look, lookTracks: parsed.lookTracks ?? {}, viewmodel: parsed.viewmodel, finishes: parsed.finishes,
    ragdoll: parsed.ragdoll, time: parsed.time, range: normalizeRange({ in: parsed.trimIn, out: parsed.trimOut }), loop: parsed.loop,
    markers: parsed.markers ?? NO_MARKERS, versions: parsed.versions };
}

/** What the take saves. `extra` adds what is not the film's ({ shading }), or other marks ({ trimIn, trimOut }). */
export function editFromFilm({ camera, others, shots, actors, actorTakes, cues, look, lookTracks, viewmodel, finishes, ragdoll, time, range, loop, markers, versions }, extra) {
  return normalizeTakeEdit({ version: FILM_VERSION, cameraMath: camera.math, cameraKeys: camera.keys, interpolation: camera.interpolation,
    handheld: camera.handheld, handheldPace: camera.handheldPace, cameraRig: camera.rig, cameraInfo: normalizeCameraExtras(camera), cameras: others, shots, actors, actorTakes, cues, look, lookTracks, viewmodel, finishes, ragdoll,
    time, loop, markers, versions, ...(range?.in !== undefined && { trimIn: range.in }), ...(range?.out !== undefined && { trimOut: range.out }), ...extra });
}

/** Whether a film differs from an untouched take, so a take nobody edited is saved without an edit. */
export function filmHasEdit({ camera, others, shots, actors, cues, look, lookTracks, viewmodel, finishes, ragdoll, time, range, loop, markers, versions }) {
  return cameraMoves(camera) || Math.abs(camera.handheldPace - HANDHELD_PACE_RANGE.default) > 1e-4 || camera.rig !== 'own' ||
    Boolean(others) || Boolean(shots) || Boolean(actors) || Boolean(cues) || Boolean(camera.name) || camera.subject !== undefined ||
    trackCount(lookTracks) > 0 || look.preset !== 'default' || Boolean(viewmodel) || Boolean(finishes) || Boolean(ragdoll) ||
    Boolean(time) || Boolean(range) || Boolean(loop) || markers?.length > 0 || Boolean(versions);
}

/**
 * The film with its camera changed. A path started on a film whose camera does not move takes the current motion: there is no old
 * move to keep. Handheld alone never switches it, so dragging an old film's slider through Off and back leaves its shake as it was.
 * It is always the camera being worked on; film-cameras.mjs swaps another one in.
 */
export function withCamera(film, patch) {
  const base = patch.keys?.length && !cameraMoves(film.camera) ? { ...film.camera, math: CAMERA_MATH } : film.camera;
  return { ...film, camera: { ...base, ...patch } };
}

// ── Camera key edits ──
// Each takes a film camera and returns the patch for withCamera, or null when there is nothing to do.

const isAt = (times, key) => times.some(t => Math.abs(t - key.t) <= SAME_KEY);

export const keyNear = (keys, t, reach = KEY_SNAP_SECONDS) => {
  let best;
  for (const key of keys) if (Math.abs(key.t - t) <= reach && (!best || Math.abs(key.t - t) < Math.abs(best.t - t))) best = key;
  return best;
};

/** Keys `pose` at its time, or updates the key there (which keeps its ease). */
export function putCameraKey(camera, key) {
  const { ease, curve } = keyNear(camera.keys, key.t) ?? {};
  return { keys: upsertCameraKey(camera.keys, { ...key, ...(ease && { ease }), ...(curve && { curve }) }, KEY_SNAP_SECONDS) };
}

export function dropCameraKeys(camera, times) {
  const keys = camera.keys.filter(key => !isAt(times, key));
  return keys.length < camera.keys.length ? { keys } : null;
}

export function moveCameraKeys(camera, times, delta) {
  if (!delta || !camera.keys.some(key => isAt(times, key))) return null;
  return { keys: normalizeCameraKeys(camera.keys.map(key => isAt(times, key) ? { ...key, t: key.t + delta } : key)) };
}

/** Sets the ease of the keys at `times`. The original motion has no per-key ease, so choosing one moves the film to the current motion. */
export function easeCameraKeys(camera, times, ease) {
  // A key without an ease of its own follows the path's interpolation.
  const plainEase = normalizeKeyEase(camera.interpolation);
  // A curve drawn for a stretch beside the key would hide its ease, so it goes.
  const beside = camera.keys.map((key, i) => isAt(times, key) || (camera.keys[i + 1] && isAt(times, camera.keys[i + 1])));
  if (!camera.keys.some((key, i) => (isAt(times, key) && (key.ease ?? plainEase) !== ease) || (beside[i] && key.curve))) return null;
  return { math: CAMERA_MATH, keys: normalizeCameraKeys(camera.keys.map((given, i) => {
    const { curve, ...bare } = given;
    const key = curve && !beside[i] ? given : bare;
    if (!isAt(times, key)) return key;
    const { ease: _old, ...plain } = key;
    return ease === plainEase ? plain : { ...plain, ease };
  })) };
}

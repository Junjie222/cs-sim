import { CAMERA_INTERPOLATIONS, CAMERA_MATH, HANDHELD_PACE_RANGE, normalizeCameraKeys, normalizeCameraMath } from './editor-camera.mjs';
import { normalizeCameraRig } from './camera-rig.mjs';
import { normalizeLook } from './editor-look.mjs';
import { lookKeysToTracks } from './look-keys.mjs';
import { normalizeLookTracks, trackCount } from './look-tracks.mjs';
import { normalizeTakeViewmodel } from './editor-viewmodel.mjs';
import { normalizeRagdollTuning } from './ragdoll-tuning.mjs';
import { normalizeShading } from './shading.mjs';
import { normalizeFilmTime } from './film-time.mjs';
import { normalizeLoop, normalizeMarkers } from './film-marks.mjs';
import { cameraId, normalizeCameraExtras, normalizeCameras } from './film-cameras.mjs';
import { normalizeShots } from './film-shots.mjs';
import { normalizeActors, normalizeActorTakes } from './film-actors.mjs';
import { normalizeCues } from './film-cues.mjs';

/** A new mark wins when it crosses the old selection. Reset just the conflicting end of the range. */
export function placeTrimMark(edge, time, trimIn, trimOut, duration, tickRate) {
  const tick = 1 / tickRate;
  if (edge === 'in') {
    trimIn = Math.max(0, Math.min(time, duration - tick));
    if (trimOut - trimIn < tick - 1e-9) trimOut = duration;
  } else {
    trimOut = Math.min(duration, Math.max(time, tick));
    if (trimOut - trimIn < tick - 1e-9) trimIn = 0;
  }
  return { trimIn, trimOut };
}

/**
 * The camera maths version (editor-camera.mjs) a saved edit names, or undefined for one that names none: those play with the
 * original motion. The first builds with per-key easing, anchors, pace and rigs did not write the version yet, and the original
 * motion knows none of these, so an edit that has one was made with version 2.
 */
function savedCameraMath(edit, keys) {
  const named = normalizeCameraMath(edit.cameraMath);
  if (named !== undefined) return named;
  const newer = keys.some(key => key.ease || key.anchor || key.curve) || Number.isFinite(edit.handheldPace) || normalizeCameraRig(edit.cameraRig) !== 'own' || edit.interpolation === 'spline';
  return newer ? CAMERA_MATH : undefined;
}

/**
 * The edit that travels with a take: camera keys, their interpolation, handheld (plus optional pace and subject rig),
 * the look, its effect keyframes, the take's own viewmodel and weapon finishes (when set), what bends the film's time
 * (film-time.mjs), its markers, the loop and the marks, its other cameras and its shots (film-cameras.mjs, film-shots.mjs). Takes saved by older versions may carry camera cuts, speed keys and an
 * aim-at-the-player flag; those are left out.
 */
/** The versions of a film (film-versions.mjs) as saved: names, and the edit of each but the one that is on. */
function normalizeVersions(list) {
  if (!Array.isArray(list) || list.length < 2) return undefined;
  const rows = list.slice(0, 12).filter(row => row && typeof row === 'object').map(({ name, edit }, index) => {
    const own = edit && normalizeTakeEdit({ ...edit, versions: undefined });
    return { name: (typeof name === 'string' && name.replace(/\s+/g, ' ').trim().slice(0, 32)) || `Version ${index + 1}`, ...(own && { edit: own }) };
  });
  // Exactly one is the film itself.
  const on = rows.findIndex(row => !row.edit);
  const kept = on < 0 ? rows : rows.filter((row, index) => row.edit || index === on);
  return on >= 0 && kept.length > 1 ? kept : undefined;
}
export function normalizeTakeEdit(edit) {
  if (!edit || typeof edit !== 'object') return undefined;
  const keys = normalizeCameraKeys(edit.cameraKeys);
  const result = {
    cameraKeys: keys,
    interpolation: CAMERA_INTERPOLATIONS.includes(edit.interpolation) ? edit.interpolation : 'smooth',
    look: normalizeLook(edit.look),
    handheld: Number.isFinite(edit.handheld) ? Math.min(1, Math.max(0, edit.handheld)) : 0,
  };
  if (Number.isFinite(edit.handheldPace)) {
    const pace = Math.min(HANDHELD_PACE_RANGE.max, Math.max(HANDHELD_PACE_RANGE.min, edit.handheldPace));
    if (Math.abs(pace - HANDHELD_PACE_RANGE.default) > 1e-4) result.handheldPace = Math.round(pace * 100) / 100;
  }
  const rig = normalizeCameraRig(edit.cameraRig);
  if (rig !== 'own') result.cameraRig = rig;
  const info = normalizeCameraExtras(edit.cameraInfo);
  if (Object.keys(info).length) result.cameraInfo = info;
  const cameras = normalizeCameras(edit.cameras, cameraId(info));
  if (cameras) result.cameras = cameras;
  const shots = normalizeShots(edit.shots, id => id === cameraId(info) || Boolean(cameras?.some(camera => cameraId(camera) === id)));
  if (shots) result.shots = shots;
  // Actors, the other takes they play (only those somebody uses) and what goes off in the scene.
  const actorTakes = normalizeActorTakes(edit.actorTakes, edit.actors);
  const actors = normalizeActors(edit.actors, actorTakes);
  if (actors) result.actors = actors;
  if (actors && actorTakes) result.actorTakes = actorTakes;
  const cues = normalizeCues(edit.cues);
  if (cues) result.cues = cues;
  const math = savedCameraMath(edit, keys);
  if (math !== undefined) result.cameraMath = math;
  // The shape of the edit itself (film-model.mjs FILM_VERSION); edits from before the film model have none.
  if (Number.isInteger(edit.version) && edit.version > 1) result.version = edit.version;
  // Takes saved with whole-look effect keys are turned into per-effect tracks.
  const lookTracks = trackCount(edit.lookTracks) ? normalizeLookTracks(edit.lookTracks) : lookKeysToTracks(edit.lookKeys, edit.lookInterpolation);
  if (trackCount(lookTracks)) result.lookTracks = lookTracks;
  const viewmodel = normalizeTakeViewmodel(edit.viewmodel);
  if (viewmodel) result.viewmodel = viewmodel;
  const finishes = normalizeTakeFinishes(edit.finishes);
  if (finishes) result.finishes = finishes;
  const ragdoll = normalizeRagdollTuning(edit.ragdoll);
  if (ragdoll) result.ragdoll = ragdoll;
  // The player's shading settings the take was edited with; an edit without them has no extra grade.
  const shading = normalizeShading(edit.shading);
  if (shading) result.shading = shading;
  const time = normalizeFilmTime(edit.time);
  if (time) result.time = time;
  const markers = normalizeMarkers(edit.markers);
  if (markers.length) result.markers = markers;
  const versions = normalizeVersions(edit.versions);
  if (versions) result.versions = versions;
  const loop = normalizeLoop(edit.loop);
  if (loop) result.loop = loop;
  if (Number.isFinite(edit.trimIn) && edit.trimIn >= 0) result.trimIn = edit.trimIn;
  if (Number.isFinite(edit.trimOut) && edit.trimOut > (result.trimIn ?? 0)) result.trimOut = edit.trimOut;
  return result;
}

/**
 * A take's weapon finishes: armory slot -> CS2 paint-kit id, or 'stock' for the authored model. Slots left out show the
 * player's own finish. Undefined when the take sets none.
 */
export function normalizeTakeFinishes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result = {};
  for (const [key, id] of Object.entries(value)) {
    if (!/^\d{1,3}$/.test(key) || typeof id !== 'string' || !/^(?:stock|[A-Za-z0-9_.-]{1,64})$/.test(id)) continue;
    result[Number(key)] = id;
    if (Object.keys(result).length >= 64) break;
  }
  return Object.keys(result).length ? result : undefined;
}

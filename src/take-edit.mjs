import { CAMERA_INTERPOLATIONS, normalizeCameraKeys } from './editor-camera.mjs';
import { normalizeLook } from './editor-look.mjs';
import { lookKeysToTracks } from './look-keys.mjs';
import { normalizeLookTracks, trackCount } from './look-tracks.mjs';
import { normalizeTakeViewmodel } from './editor-viewmodel.mjs';
import { normalizeRagdollTuning } from './ragdoll-tuning.mjs';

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
 * The edit that travels with a take: camera keys, their interpolation, handheld, the look, its effect keyframes, the take's own
 * viewmodel and weapon finishes (when set) and the marks. Takes saved by
 * older versions may carry camera cuts, speed keys and an aim-at-the-player flag; those are left out.
 */
export function normalizeTakeEdit(edit) {
  if (!edit || typeof edit !== 'object') return undefined;
  const keys = normalizeCameraKeys(edit.cameraKeys);
  const result = {
    cameraKeys: keys,
    interpolation: CAMERA_INTERPOLATIONS.includes(edit.interpolation) ? edit.interpolation : 'smooth',
    look: normalizeLook(edit.look),
    handheld: Number.isFinite(edit.handheld) ? Math.min(1, Math.max(0, edit.handheld)) : 0,
  };
  // Takes saved with whole-look effect keys are turned into per-effect tracks.
  const lookTracks = trackCount(edit.lookTracks) ? normalizeLookTracks(edit.lookTracks) : lookKeysToTracks(edit.lookKeys, edit.lookInterpolation);
  if (trackCount(lookTracks)) result.lookTracks = lookTracks;
  const viewmodel = normalizeTakeViewmodel(edit.viewmodel);
  if (viewmodel) result.viewmodel = viewmodel;
  const finishes = normalizeTakeFinishes(edit.finishes);
  if (finishes) result.finishes = finishes;
  const ragdoll = normalizeRagdollTuning(edit.ragdoll);
  if (ragdoll) result.ragdoll = ragdoll;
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

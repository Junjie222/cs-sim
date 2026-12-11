import { CAMERA_INTERPOLATIONS, normalizeCameraKeys } from './editor-camera.mjs';
import { normalizeLook } from './editor-look.mjs';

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
 * The edit that travels with a take: camera keys, their interpolation, handheld, the look and the marks. Takes saved by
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
  if (Number.isFinite(edit.trimIn) && edit.trimIn >= 0) result.trimIn = edit.trimIn;
  if (Number.isFinite(edit.trimOut) && edit.trimOut > (result.trimIn ?? 0)) result.trimOut = edit.trimOut;
  return result;
}

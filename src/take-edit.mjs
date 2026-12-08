import { CAMERA_INTERPOLATIONS, normalizeCameraKeys } from './editor-camera.mjs';
import { normalizeLook } from './editor-look.mjs';
import { normalizeSpeedKeys } from './speed-ramp.mjs';
import { normalizeCameraCuts } from './camera-cuts.mjs';

/** The edit that travels with a take: camera keys, their interpolation, camera cuts, speed keys and the look. */
export function normalizeTakeEdit(edit) {
  if (!edit || typeof edit !== 'object') return undefined;
  const keys = normalizeCameraKeys(edit.cameraKeys);
  const result = {
    cameraKeys: keys,
    interpolation: CAMERA_INTERPOLATIONS.includes(edit.interpolation) ? edit.interpolation : 'smooth',
    look: normalizeLook(edit.look),
    track: edit.track === true,
    handheld: Number.isFinite(edit.handheld) ? Math.min(1, Math.max(0, edit.handheld)) : 0,
    speedKeys: normalizeSpeedKeys(edit.speedKeys),
    cameraCuts: normalizeCameraCuts(edit.cameraCuts),
  };
  if (Number.isFinite(edit.trimIn) && edit.trimIn >= 0) result.trimIn = edit.trimIn;
  if (Number.isFinite(edit.trimOut) && edit.trimOut > (result.trimIn ?? 0)) result.trimOut = edit.trimOut;
  return result;
}

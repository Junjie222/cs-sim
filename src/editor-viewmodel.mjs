import { csgoOffsetToMeters, DEFAULT_VIEWMODEL_MOTION, metersToCsgoOffset, VIEWMODEL_PRESETS, VIEWMODEL_SWAY_MAX } from './viewmodel-motion.mjs';

/**
 * A take's own viewmodel: the framing its playback, stills and videos use instead of the player's settings.
 * Offsets are CS `viewmodel_offset_x/y/z` units (inches: right, forward, up). A take may go past CS2's convar limits
 * (FOV 54-68, offsets about ±2), since a shot is framed rather than played.
 */
export const TAKE_VIEWMODEL_LIMITS = Object.freeze({
  fov: Object.freeze([40, 110]),
  offset: Object.freeze([-8, 8]),
  // [lateral bob, vertical bob, bob cycle, look sway, running lower amount], as DEFAULT_VIEWMODEL_MOTION.
  motion: Object.freeze([[0, 2], [0, 2], [0.1, 2], [0, VIEWMODEL_SWAY_MAX], [0, 30]].map(Object.freeze)),
});

/** The framing presets a take can start from (the settings drawer's, in CS units). */
export const TAKE_VIEWMODEL_PRESETS = Object.freeze({
  ...Object.fromEntries(['cs-classic', 'cs-desktop', 'cs-pro', 'minimal', 'low-idle', 'cs-couch', 'cs-custom-68'].map(id => {
    const preset = VIEWMODEL_PRESETS[id];
    return [id, Object.freeze({
      name: { 'cs-classic': 'Classic', 'cs-desktop': 'Desktop', 'cs-pro': 'Extended', minimal: 'Low bob' }[id] ?? preset.name,
      fov: preset.fov,
      offset: Object.freeze(metersToCsgoOffset(preset.offset)),
      ...(preset.motion && { motion: preset.motion }),
    })];
  })),
  // The default close framing (FOV 64, right 2.5, forward -1.6, up -0.4), saved from the editor.
  close: Object.freeze({ name: 'Close', fov: 64, offset: Object.freeze([2.5, -1.6, -0.4]) }),
});

const clamp = (value, [min, max], fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const tenth = value => Math.round(value * 10) / 10;

/** A saved take viewmodel, or undefined when the take uses the player's. */
export function normalizeTakeViewmodel(value) {
  if (!value || typeof value !== 'object') return undefined;
  const offset = [0, 1, 2].map(axis => tenth(clamp(Number(value.offset?.[axis]), TAKE_VIEWMODEL_LIMITS.offset, 0)));
  const motion = TAKE_VIEWMODEL_LIMITS.motion.map((range, index) =>
    clamp(Number(value.motion?.[index]), range, DEFAULT_VIEWMODEL_MOTION[index]));
  return {
    fov: Math.round(clamp(Number(value.fov), TAKE_VIEWMODEL_LIMITS.fov, 68)),
    offset,
    leftHand: value.leftHand === true,
    motion,
  };
}

/** A take viewmodel from the player's settings (FOV in degrees, offset in meters [right, up, forward]). */
export function takeViewmodelFromSettings({ fov, offset, motion, leftHand }) {
  return normalizeTakeViewmodel({ fov, offset: metersToCsgoOffset(offset ?? [0, 0, 0]), motion, leftHand });
}

/** A preset applied over a take viewmodel (keeps its hand, and its bob unless the preset sets one). */
export function applyTakeViewmodelPreset(viewmodel, id) {
  const preset = TAKE_VIEWMODEL_PRESETS[id];
  if (!preset) return normalizeTakeViewmodel(viewmodel);
  return normalizeTakeViewmodel({ ...viewmodel, fov: preset.fov, offset: preset.offset, motion: preset.motion ?? viewmodel?.motion });
}

/** The pose fields a take viewmodel sets for the view. `viewmodelFree` lifts the CS2 convar limits. */
export function takeViewmodelPose(viewmodel) {
  const vm = normalizeTakeViewmodel(viewmodel);
  if (!vm) return null;
  return {
    viewmodelFov: vm.fov,
    viewmodelOffset: csgoOffsetToMeters(...vm.offset),
    viewmodelMotion: vm.motion,
    leftHand: vm.leftHand,
    viewmodelFree: true,
  };
}

export function sameTakeViewmodel(a, b) {
  if (!a || !b) return a === b;
  return a.fov === b.fov && a.leftHand === b.leftHand && a.offset.every((value, index) => value === b.offset[index]) &&
    a.motion.every((value, index) => value === b.motion[index]);
}

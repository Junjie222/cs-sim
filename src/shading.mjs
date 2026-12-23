// The player's own grade over the map's CS2 image (Settings > Video > Shading). It is one layer that play, the editor and
// exports all put over whatever look they draw, so a moment looks the same in all three. Neutral, the default, is no grade at
// all: the frame is the map's CS2 tone curve and colour table and needs no grade pass.

import { LOOK_FIELDS, normalizeLook } from './editor-look.mjs';

export const NEUTRAL_SHADING = Object.freeze({ temperature: 0, contrast: 1, saturation: 1, exposure: 1 });
/** The warm grade that used to be on by default. */
export const WARM_SHADING = Object.freeze({ temperature: 0.24, contrast: 1.06, saturation: 1.12, exposure: 1.02 });

const SAVED_NAMES = Object.freeze({ temperature: 'shadingTemp', contrast: 'shadingContrast', saturation: 'shadingSaturation', exposure: 'shadingExposure' });
const FIELDS = Object.keys(NEUTRAL_SHADING);
/** The names of the four settings, which are saved together (see migrateShading). */
export const SHADING_SETTINGS = Object.freeze(Object.values(SAVED_NAMES));
const clampField = (name, value) => Math.min(LOOK_FIELDS[name].max, Math.max(LOOK_FIELDS[name].min, value));

/**
 * Saved settings with every shading field filled in. Only changed settings are saved, so a stored field means the player
 * moved that slider while the others still showed the old warm defaults: they keep those. With none stored it is neutral.
 */
export function migrateShading(stored = {}) {
  const chosen = FIELDS.some(name => Number.isFinite(stored[SAVED_NAMES[name]]));
  const base = chosen ? WARM_SHADING : NEUTRAL_SHADING;
  const result = { ...stored };
  for (const name of FIELDS) if (!Number.isFinite(stored[SAVED_NAMES[name]])) result[SAVED_NAMES[name]] = base[name];
  return result;
}

/** The shading a set of settings values asks for, or null when it changes nothing. */
export function shadingFromSettings(values) {
  return normalizeShading(Object.fromEntries(FIELDS.map(name => [name, values[SAVED_NAMES[name]]])));
}

export const settingsFromShading = shading => Object.fromEntries(FIELDS.map(name => [SAVED_NAMES[name], shading[name]]));

/** A frozen shading, or null when it is neutral or not one. */
export function normalizeShading(value) {
  if (!value || typeof value !== 'object') return null;
  const result = {};
  for (const name of FIELDS) result[name] = Number.isFinite(value[name]) ? Math.round(clampField(name, value[name]) * 1000) / 1000 : NEUTRAL_SHADING[name];
  return FIELDS.every(name => result[name] === NEUTRAL_SHADING[name]) ? null : Object.freeze(result);
}

// The last shading put over each look, so an unchanged frame hands the view the same look object and nothing is rebuilt.
const shaded = new WeakMap();

/** `look` with the shading over it: warmth adds, the rest multiply. No shading gives back the look itself. */
export function withShading(look, shading) {
  if (!shading) return look;
  const last = shaded.get(look);
  if (last?.shading === shading) return last.look;
  const result = normalizeLook({ ...look, temperature: look.temperature + shading.temperature, contrast: look.contrast * shading.contrast,
    saturation: look.saturation * shading.saturation, exposure: look.exposure * shading.exposure });
  shaded.set(look, { shading, look: result });
  return result;
}

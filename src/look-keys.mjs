import { DEFAULT_LOOK, normalizeLook } from './editor-look.mjs';
import { LOOK_TRACK_PROPS, normalizeLookTracks } from './look-tracks.mjs';

// Takes and presets saved before effects had their own keyframes stored whole-look keys: { t, look } plus one blend for
// all of them. They are read here and turned into per-setting tracks; nothing writes this format any more.
const LEGACY_LIMIT = 128;
const EASES = { linear: 'linear', ease: 'smooth', hold: 'hold' };

/** Validates and sorts old whole-look keys. */
export function normalizeLookKeys(keys) {
  if (!Array.isArray(keys)) return [];
  const rows = keys
    .filter(key => key && Number.isFinite(key.t) && key.t >= 0 && key.look && typeof key.look === 'object')
    .map(key => ({ t: Math.round(key.t * 1e4) / 1e4, look: normalizeLook(key.look) }))
    .sort((a, b) => a.t - b.t);
  const unique = [];
  for (const row of rows) {
    if (unique.length && Math.abs(unique.at(-1).t - row.t) < 1e-3) unique[unique.length - 1] = row;
    else unique.push(row);
  }
  return unique.slice(0, LEGACY_LIMIT);
}

/** Old whole-look keys as tracks: a setting that changes between keys, or sits off its default, gets a key at each of them. */
export function lookKeysToTracks(lookKeys, interpolation = 'linear', shift = 0) {
  const keys = normalizeLookKeys(lookKeys);
  const ease = EASES[interpolation] ?? 'linear';
  const tracks = {};
  for (const prop of LOOK_TRACK_PROPS) {
    const values = keys.map(key => key.look[prop]);
    if (!values.length || values.every(value => value === DEFAULT_LOOK[prop])) continue;
    tracks[prop] = keys.map((key, index) => ({ t: Math.max(0, key.t - shift), v: values[index], ease }));
  }
  return normalizeLookTracks(tracks);
}

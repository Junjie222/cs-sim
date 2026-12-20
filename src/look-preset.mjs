import { normalizeLook } from './editor-look.mjs';
import { lookKeysToTracks } from './look-keys.mjs';
import { normalizeLookTracks, trackCount } from './look-tracks.mjs';

// Look presets you keep: the Look and World settings (and any effect keyframes) saved by name in settings, written beside
// every exported video and still as `<file>.strafe-look.json`, and read back from either.
export const LOOK_PRESET_FORMAT = 'strafe-look';
export const USER_LOOK_LIMIT = 48;
const NAME_LIMIT = 40;

const cleanName = name => typeof name === 'string' ? name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, NAME_LIMIT) : '';

/** The file written beside an export: the look, its effect keyframes and where the clip sat in the take. */
export function lookPresetFile({ name, map, look, lookTracks, clipStart, clipEnd } = {}) {
  const file = { format: LOOK_PRESET_FORMAT, version: 1, name: cleanName(name) || 'Strafe look', look: normalizeLook(look) };
  if (typeof map === 'string' && map) file.map = map.slice(0, 80);
  const tracks = normalizeLookTracks(lookTracks);
  if (trackCount(tracks)) file.lookTracks = tracks;
  if (Number.isFinite(clipStart) && Number.isFinite(clipEnd) && clipEnd > clipStart) Object.assign(file, { clipStart, clipEnd });
  return file;
}

/**
 * Reads a preset file, a sidecar, or a saved take (its edit carries a look too). Returns { name, look, lookTracks }
 * or throws with a message for the status bar.
 */
export function parseLookPreset(text) {
  let data;
  try { data = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('That file is not a look preset.'); }
  if (!data || typeof data !== 'object') throw new Error('That file is not a look preset.');
  const source = data.format === LOOK_PRESET_FORMAT ? data : data.edit && typeof data.edit === 'object' ? data.edit : null;
  if (!source?.look || typeof source.look !== 'object') throw new Error('That file has no look in it.');
  // Keys keep their timing relative to the clip they came from. Files from before effects had their own keyframes carry
  // whole-look keys, which become tracks.
  const offset = Number.isFinite(data.clipStart) ? data.clipStart : 0;
  const tracks = trackCount(source.lookTracks) ? normalizeLookTracks(source.lookTracks) : lookKeysToTracks(source.lookKeys, source.lookInterpolation);
  const lookTracks = {};
  for (const [prop, keys] of Object.entries(tracks)) lookTracks[prop] = keys.map(key => ({ ...key, t: Math.max(0, key.t - offset) }));
  return {
    name: cleanName(data.name) || 'Imported look',
    look: normalizeLook({ ...source.look, preset: 'custom' }),
    lookTracks: normalizeLookTracks(lookTracks),
  };
}

/** Saved presets from settings: [{ id, name, look }], newest last, junk dropped. */
export function normalizeUserLooks(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of list) {
    const name = cleanName(entry?.name);
    const id = typeof entry?.id === 'string' && /^[a-z0-9-]{1,40}$/.test(entry.id) ? entry.id : '';
    if (!name || !id || seen.has(id) || !entry.look || typeof entry.look !== 'object') continue;
    seen.add(id);
    result.push({ id, name, look: normalizeLook({ ...entry.look, preset: 'custom' }) });
  }
  return result.slice(-USER_LOOK_LIMIT);
}

/** Adds or replaces (same name) a saved preset. Returns the new list and the entry's id. */
export function saveUserLook(list, name, look) {
  const clean = cleanName(name);
  if (!clean) throw new Error('Name the preset first.');
  const current = normalizeUserLooks(list);
  const existing = current.find(entry => entry.name.toLowerCase() === clean.toLowerCase());
  const id = existing?.id ?? (clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'look') +
    '-' + Date.now().toString(36).slice(-6);
  const entry = { id, name: clean, look: normalizeLook({ ...look, preset: 'custom' }) };
  const next = existing ? current.map(row => row.id === id ? entry : row) : [...current, entry];
  return { list: normalizeUserLooks(next), id };
}

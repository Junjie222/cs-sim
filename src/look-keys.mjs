import { LOOK_COLORS, LOOK_FIELDS, normalizeLook } from './editor-look.mjs';

// Effect keyframes for the replay editor: each key is a whole look (DOF, fog, grade, light, weather, sky) at a moment.
// Between two keys every slider and colour blends; the sky, letterbox and preset switch when the next key is reached.
export const LOOK_KEY_LIMIT = 128;
export const LOOK_INTERPOLATIONS = Object.freeze(['linear', 'ease', 'hold']);

/** Validates, sorts and de-duplicates look keys. Keys closer than 1 ms keep the later entry. */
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
  return unique.slice(0, LOOK_KEY_LIMIT);
}

/** Inserts a key at `t`, replacing one within `snap` seconds of it. Returns a new array. */
export function upsertLookKey(keys, t, look, snap = 1 / 128) {
  const kept = normalizeLookKeys(keys).filter(row => Math.abs(row.t - t) > snap);
  return normalizeLookKeys([...kept, { t, look }]);
}

export function removeLookKey(keys, t, snap = 1 / 128) {
  return normalizeLookKeys(keys).filter(row => Math.abs(row.t - t) > snap);
}

/** The key within `snap` seconds of `t`, if any. */
export function lookKeyAt(keys, t, snap = 1 / 128) {
  return keys?.find(key => Math.abs(key.t - t) <= snap);
}

const channel = (hex, shift) => (parseInt(hex.slice(1), 16) >> shift) & 255;
function mixColor(a, b, s) {
  if (a === b) return a;
  let value = 0;
  for (const shift of [16, 8, 0]) value |= Math.round(channel(a, shift) + (channel(b, shift) - channel(a, shift)) * s) << shift;
  return `#${value.toString(16).padStart(6, '0')}`;
}

/** The look at time `t`: the first key's before it, the last key's after it, a blend in between. */
export function sampleLookKeys(keys, t, interpolation = 'linear') {
  if (!keys?.length) return undefined;
  if (keys.length === 1 || t <= keys[0].t) return keys[0].look;
  const last = keys.at(-1);
  if (t >= last.t) return last.look;
  let index = 1;
  while (keys[index].t < t) index += 1;
  const a = keys[index - 1], b = keys[index];
  if (interpolation === 'hold') return a.look;
  let s = (t - a.t) / (b.t - a.t);
  if (interpolation === 'ease') s = s * s * (3 - 2 * s);
  const look = { ...a.look, preset: a.look.preset === b.look.preset ? a.look.preset : 'custom' };
  for (const name of Object.keys(LOOK_FIELDS)) look[name] = a.look[name] + (b.look[name] - a.look[name]) * s;
  for (const name of Object.keys(LOOK_COLORS)) look[name] = mixColor(a.look[name], b.look[name], s);
  return look;
}

/** True when two looks would draw the same frame. */
export function sameLook(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  for (const name of Object.keys(LOOK_FIELDS)) if (Math.abs(a[name] - b[name]) > 1e-6) return false;
  for (const name of Object.keys(LOOK_COLORS)) if (a[name] !== b[name]) return false;
  return a.letterbox === b.letterbox && a.skybox === b.skybox;
}

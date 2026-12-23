import { LETTERBOX_RATIOS, LOOK_COLORS, LOOK_FIELDS, wrapField } from './editor-look.mjs';
import { SKY_PRESETS } from './custom-sky.mjs';
import { LOOK_CHOICES } from './look-extra.mjs';
import { mixOklab } from './oklab.mjs';

// Effect keyframes for the replay editor. Every Look and World setting is its own track: a list of keys that blend like
// After Effects keyframes. A key holds a value `v` at time `t` and, on each side, an interpolation type and a bezier handle:
//   inType / outType   'bezier' | 'linear' (the outgoing side may also be 'hold', which keeps the value until the next key)
//   inInf / outInf     influence: how far the handle reaches toward the neighbouring key, 0.01-1 of the gap (AE's 33.33% default)
//   inSpd / outSpd     speed: the value's slope through the key, in setting units per second
//   auto               Auto Bezier: the speeds follow the neighbouring keys and the handles are not edited
// A setting with no keys keeps its plain value for the whole take. Colours, the sky and the letterbox have no value axis:
// their bezier is an Easy Ease and only the timing and type are editable.
export const TRACK_KEY_LIMIT = 64;
export const LOOK_TRACK_PROPS = Object.freeze([
  ...Object.keys(LOOK_FIELDS), ...Object.keys(LOOK_COLORS), 'letterbox', 'skybox', ...Object.keys(LOOK_CHOICES),
]);
export const KEY_TYPE_PRESETS = Object.freeze(['easy', 'easyIn', 'easyOut', 'linear', 'hold', 'auto']);

const THIRD = 1 / 3;
const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = value => Math.round(value * 1e4) / 1e4;
const round6 = value => Math.round(value * 1e6) / 1e6;
const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;

export const isNumericProp = prop => Object.hasOwn(LOOK_FIELDS, prop);
export const isColorProp = prop => Object.hasOwn(LOOK_COLORS, prop);
export const isTrackProp = prop => LOOK_TRACK_PROPS.includes(prop);
// A number brought into its field's range: clamped, or wrapped for an angle that goes round (the sun's direction).
const fieldValue = (prop, value) => LOOK_FIELDS[prop].wrap ? wrapField(value, LOOK_FIELDS[prop]) : clamp(value, LOOK_FIELDS[prop].min, LOOK_FIELDS[prop].max);

/**
 * An angle track's keys with each value moved by whole turns so it is within half a turn of the key before it: the
 * blend between 170° and -170° then goes the short way, through 180°, not back round through 0°.
 */
function unwrapKeys(keys) {
  const span = 360;
  const result = [];
  for (const key of keys) {
    const previous = result.at(-1);
    let v = key.v;
    if (previous) while (v - previous.v > span / 2) v -= span;
    if (previous) while (previous.v - v > span / 2) v += span;
    result.push(v === key.v ? key : { ...key, v });
  }
  return result;
}

/** A valid value for `prop`, or undefined. Numbers are clamped like any look field. */
export function cleanTrackValue(prop, value) {
  if (isNumericProp(prop)) return Number.isFinite(value) ? fieldValue(prop, value) : undefined;
  if (isColorProp(prop)) return typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : undefined;
  if (prop === 'letterbox') return LETTERBOX_RATIOS.includes(value) ? value : undefined;
  if (prop === 'skybox') return typeof value === 'string' && Object.hasOwn(SKY_PRESETS, value) ? value : undefined;
  if (Object.hasOwn(LOOK_CHOICES, prop)) return LOOK_CHOICES[prop].clean(value);
  return undefined;
}

/** The fields an interpolation preset sets on a key (see the toolbar of the graph editor). */
export function presetFields(preset) {
  switch (preset) {
    case 'easy': return { auto: false, inType: 'bezier', outType: 'bezier', inInf: THIRD, outInf: THIRD, inSpd: 0, outSpd: 0 };
    case 'easyIn': return { auto: false, inType: 'bezier', inInf: THIRD, inSpd: 0 };
    case 'easyOut': return { auto: false, outType: 'bezier', outInf: THIRD, outSpd: 0 };
    case 'linear': return { auto: false, inType: 'linear', outType: 'linear' };
    case 'hold': return { outType: 'hold' };
    default: return { auto: true, inType: 'bezier', outType: 'bezier', inInf: THIRD, outInf: THIRD };
  }
}

// Keys saved before bezier handles carried one `ease` for the segment after them.
function legacyFields(ease) {
  if (ease === 'smooth') return presetFields('easy');
  if (ease === 'linear') return presetFields('linear');
  if (ease === 'hold') return { auto: false, outType: 'hold' };
  return {};
}

function cleanKey(prop, key) {
  const v = cleanTrackValue(prop, key?.v);
  if (v === undefined || !Number.isFinite(key.t) || key.t < 0) return undefined;
  const fields = { auto: true, inType: 'bezier', outType: 'bezier', inInf: THIRD, outInf: THIRD, inSpd: 0, outSpd: 0, ...legacyFields(key.ease) };
  if (typeof key.auto === 'boolean') fields.auto = key.auto;
  if (key.inType === 'bezier' || key.inType === 'linear') fields.inType = key.inType;
  if (key.outType === 'bezier' || key.outType === 'linear' || key.outType === 'hold') fields.outType = key.outType;
  fields.inInf = clamp(finite(key.inInf, fields.inInf), 0.01, 1);
  fields.outInf = clamp(finite(key.outInf, fields.outInf), 0.01, 1);
  fields.inSpd = finite(key.inSpd, fields.inSpd);
  fields.outSpd = finite(key.outSpd, fields.outSpd);
  if (!isNumericProp(prop)) { fields.inSpd = fields.outSpd = 0; }
  return { t: round(key.t), v, ...fields, inInf: round6(fields.inInf), outInf: round6(fields.outInf), inSpd: round6(fields.inSpd), outSpd: round6(fields.outSpd),
    ...(key.lab === true && isColorProp(prop) && { lab: true }) };
}

function cleanTrack(prop, keys) {
  if (!Array.isArray(keys)) return [];
  const rows = keys.map(key => cleanKey(prop, key)).filter(Boolean).sort((a, b) => a.t - b.t);
  const unique = [];
  for (const row of rows) {
    if (unique.length && Math.abs(unique.at(-1).t - row.t) < 1e-3) unique[unique.length - 1] = row;
    else unique.push(row);
  }
  return unique.slice(0, TRACK_KEY_LIMIT);
}

/** { prop: [keys] } with junk dropped, keys sorted and unknown or empty tracks left out. */
export function normalizeLookTracks(tracks) {
  const result = {};
  if (!tracks || typeof tracks !== 'object' || Array.isArray(tracks)) return result;
  for (const prop of LOOK_TRACK_PROPS) {
    if (!Object.hasOwn(tracks, prop)) continue;
    const keys = cleanTrack(prop, tracks[prop]);
    if (keys.length) result[prop] = keys;
  }
  return result;
}

export const trackCount = tracks => Object.keys(tracks ?? {}).length;
export const trackKeyTotal = tracks => Object.values(tracks ?? {}).reduce((sum, keys) => sum + keys.length, 0);

/** The key within `snap` seconds of `t`, if any. */
export const trackKeyAt = (keys, t, snap = 1 / 128) => keys?.find(key => Math.abs(key.t - t) <= snap);

/** Keys `prop` at `t` (replacing one within `snap`, which keeps its handles). A new key is an Auto Bezier. Returns new tracks. */
export function setTrackKey(tracks, prop, t, value, fields, snap = 1 / 128) {
  const current = tracks?.[prop] ?? [];
  const existing = trackKeyAt(current, t, snap);
  // A colour key made from now on blends by eye (oklab.mjs); keys from before keep the blend they were made with.
  const key = { ...(!existing && isColorProp(prop) && { lab: true }), ...existing, ...fields, t: existing?.t ?? t, v: value };
  return normalizeLookTracks({ ...tracks, [prop]: [...current.filter(row => row !== existing), key] });
}

export function removeTrackKey(tracks, prop, t, snap = 1 / 128) {
  const next = (tracks?.[prop] ?? []).filter(key => Math.abs(key.t - t) > snap);
  const result = { ...tracks };
  if (next.length) result[prop] = next;
  else delete result[prop];
  return normalizeLookTracks(result);
}

/**
 * Edits several keys at once: [{ prop, at, changes }] where `at` is the key's current time. Returns new tracks.
 * Changing a handle also leaves Auto Bezier for that key.
 */
export function editKeys(tracks, edits, snap = 1 / 128) {
  const result = { ...tracks };
  for (const { prop, at, changes } of edits) {
    const current = result[prop] ?? [];
    const key = trackKeyAt(current, at, snap);
    if (!key) continue;
    const handled = ['inInf', 'outInf', 'inSpd', 'outSpd'].some(name => name in changes) && !('auto' in changes);
    result[prop] = [...current.filter(row => row !== key), { ...key, ...changes, ...(handled && { auto: false }) }];
  }
  return normalizeLookTracks(result);
}

export const editTrackKey = (tracks, prop, at, changes, snap) => editKeys(tracks, [{ prop, at, changes }], snap);

/** Sets an interpolation preset (`KEY_TYPE_PRESETS`) on the keys in `selection` [{ prop, t }]. Returns new tracks. */
export function applyKeyPreset(tracks, selection, preset) {
  return editKeys(tracks, selection.map(({ prop, t }) => ({ prop, at: t, changes: presetFields(preset) })), 1e-3);
}

/** Shifts every key at `from` (within `snap`) to `to`, across all tracks. Returns new tracks. */
export function moveKeyTime(tracks, from, to, snap = 1 / 128) {
  const result = {};
  for (const [prop, keys] of Object.entries(tracks ?? {})) result[prop] = keys.map(key => Math.abs(key.t - from) <= snap ? { ...key, t: to } : key);
  return normalizeLookTracks(result);
}

/** Every distinct key time, with the properties keyed there: [{ t, props }], sorted. */
export function keyRows(tracks) {
  const rows = [];
  for (const [prop, keys] of Object.entries(tracks ?? {})) {
    for (const key of keys) {
      const row = rows.find(entry => Math.abs(entry.t - key.t) <= 1e-3);
      if (row) row.props.push(prop);
      else rows.push({ t: key.t, props: [prop] });
    }
  }
  return rows.sort((a, b) => a.t - b.t);
}

const channel = (hex, shift) => (parseInt(hex.slice(1), 16) >> shift) & 255;
function mixColor(a, b, s) {
  if (a === b) return a;
  let value = 0;
  for (const shift of [16, 8, 0]) value |= Math.round(channel(a, shift) + (channel(b, shift) - channel(a, shift)) * s) << shift;
  return `#${value.toString(16).padStart(6, '0')}`;
}

/**
 * The handles of key `index` after Auto Bezier and Linear are resolved: { inInf, inSpd, outInf, outSpd }. Speeds are in
 * setting units per second (for colours and the like, progress per second between the two keys).
 */
export function keySides(prop, keys, index) {
  const key = keys[index], prev = keys[index - 1], next = keys[index + 1];
  const numeric = isNumericProp(prop);
  const chord = (a, b) => numeric ? (b.v - a.v) / (b.t - a.t) : 1 / (b.t - a.t);
  let autoSpeed = 0;
  if (key.auto && numeric && prev && next) {
    const before = key.v - prev.v, after = next.v - key.v;
    // A peak or valley stays flat so the curve does not overshoot it.
    autoSpeed = before * after <= 0 ? 0 : (next.v - prev.v) / (next.t - prev.t);
  }
  const bezier = key.auto ? { inInf: THIRD, inSpd: autoSpeed, outInf: THIRD, outSpd: autoSpeed } : key;
  const linearIn = key.inType === 'linear' && prev, linearOut = key.outType === 'linear' && next;
  return {
    inInf: linearIn ? THIRD : bezier.inInf, inSpd: linearIn ? chord(prev, key) : bezier.inSpd,
    outInf: linearOut ? THIRD : bezier.outInf, outSpd: linearOut ? chord(key, next) : bezier.outSpd,
  };
}

// y of the cubic bezier whose x runs 0 -> 1: x control points are the influences, y control points come from the speeds.
function bezierAt(u, x1, x2, y0, y1, y2, y3) {
  const x = s => { const m = 1 - s; return 3 * m * m * s * x1 + 3 * m * s * s * x2 + s * s * s; };
  let lo = 0, hi = 1, s = u;
  for (let i = 0; i < 40; i += 1) {
    s = (lo + hi) / 2;
    if (x(s) < u) lo = s; else hi = s;
  }
  const m = 1 - s;
  return m * m * m * y0 + 3 * m * m * s * y1 + 3 * m * s * s * y2 + s * s * s * y3;
}

/** The value (or, for other settings, the 0-1 progress) at `t` inside the segment after key `index`. */
export function segmentAt(prop, keys, index, t) {
  const a = keys[index], b = keys[index + 1];
  const numeric = isNumericProp(prop);
  if (a.outType === 'hold') return numeric ? a.v : 0;
  const dt = b.t - a.t;
  const out = keySides(prop, keys, index), into = keySides(prop, keys, index + 1);
  const v0 = numeric ? a.v : 0, v3 = numeric ? b.v : 1;
  const y1 = v0 + out.outSpd * out.outInf * dt, y2 = v3 - into.inSpd * into.inInf * dt;
  return bezierAt((t - a.t) / dt, out.outInf, 1 - into.inInf, v0, y1, y2, v3);
}

/** The value of one track at `t`: the first key's before it, the last key's after it, a blend between. */
export function sampleTrack(prop, keys, t) {
  if (!keys?.length) return undefined;
  if (keys.length === 1 || t <= keys[0].t) return keys[0].v;
  const last = keys.at(-1);
  if (t >= last.t) return last.v;
  // An angle blends the short way round (unwrapKeys) and is wrapped back into its range.
  const wrap = Boolean(LOOK_FIELDS[prop]?.wrap);
  if (wrap) keys = unwrapKeys(keys);
  let index = 1;
  while (keys[index].t < t) index += 1;
  const a = keys[index - 1], b = keys[index];
  const amount = segmentAt(prop, keys, index - 1, t);
  if (wrap) return wrapField(amount, LOOK_FIELDS[prop]);
  if (isNumericProp(prop)) return clamp(amount, LOOK_FIELDS[prop].min, LOOK_FIELDS[prop].max);
  // Colours blend; the sky and letterbox switch when the next key is reached.
  if (isColorProp(prop)) return (a.lab || b.lab ? mixOklab : mixColor)(a.v, b.v, clamp(amount, 0, 1));
  return t >= b.t ? b.v : a.v;
}

/** `look` with every keyed setting replaced by its value at `t`. Returns `look` itself when nothing is keyed. */
export function sampleLookTracks(look, tracks, t) {
  const props = Object.keys(tracks ?? {});
  if (!props.length) return look;
  const result = { ...look, preset: 'custom' };
  if (look.focusTo !== undefined) { delete result.focusTo; delete result.focusMix; }
  for (const prop of props) result[prop] = sampleTrack(prop, tracks[prop], t);
  if (tracks.focusOn) rackFocus(result, tracks.focusOn, t);
  return result;
}

/** Between two focus keys the focus is on its way from one subject to the other: `focusTo` is the next one and `focusMix` how far along. */
function rackFocus(look, keys, t) {
  const index = keys.findIndex((key, at) => key.t <= t && keys[at + 1]?.t > t);
  if (index < 0 || keys[index].v === keys[index + 1].v) return;
  const share = clamp(segmentAt('focusOn', keys, index, t), 0, 1);
  if (share > 0) { look.focusTo = keys[index + 1].v; look.focusMix = share; }
}

/** True when two looks would draw the same frame. */
export function sameLook(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  for (const name of Object.keys(LOOK_FIELDS)) if (Math.abs(a[name] - b[name]) > 1e-6) return false;
  for (const name of Object.keys(LOOK_COLORS)) if (a[name] !== b[name]) return false;
  for (const name of Object.keys(LOOK_CHOICES)) if (a[name] !== b[name]) return false;
  if (a.focusTo !== b.focusTo || Math.abs((a.focusMix ?? 0) - (b.focusMix ?? 0)) > 1e-6) return false;
  return a.letterbox === b.letterbox && a.skybox === b.skybox && a.sunPlace === b.sunPlace;
}

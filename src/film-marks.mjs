// The marks of a film, all in film seconds: `range` (the in and out marks: what a render covers), `loop` (what playback goes round)
// and `markers` (named moments). Each is undefined or empty until used. Pure functions; the replay editor turns them into edits.

/** The shortest range or loop, and the closest two markers sit: one tick. */
export const MARK_GAP = 1 / 128;
export const MARKER_LIMIT = 200;
export const MARKER_NAME_LENGTH = 40;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = value => Math.round(value * 1e6) / 1e6;

/** The range as stored: only the ends that were moved off the film's own ({ in }, { out }), or undefined for the whole film. */
export function normalizeRange(range, duration = Infinity) {
  if (!range || typeof range !== 'object') return undefined;
  const result = {};
  if (Number.isFinite(range.in) && range.in > 1e-4 && range.in < duration) result.in = range.in;
  if (Number.isFinite(range.out) && range.out > (result.in ?? 0) && range.out < duration - 1e-4) result.out = range.out;
  return Object.keys(result).length ? result : undefined;
}
/** Where the range runs from and to on a film of `duration` seconds. */
export function rangeSpan(range, duration) {
  const end = range?.out !== undefined ? Math.min(range.out, duration) : duration;
  const start = range?.in !== undefined && range.in < end ? range.in : 0;
  return { start, end };
}

/** The loop: { on, in, out }. Without ends of its own it goes round the marks. Undefined when it is off and has none. */
export function normalizeLoop(loop) {
  if (!loop || typeof loop !== 'object') return undefined;
  const own = Number.isFinite(loop.in) && Number.isFinite(loop.out) && loop.in >= 0 && loop.out - loop.in >= MARK_GAP - 1e-9;
  const on = loop.on === true;
  return on || own ? { on, ...(own && { in: loop.in, out: loop.out }) } : undefined;
}
/** What playback goes round, or null while the loop is off: its own ends, else the marks. */
export function loopSpan(loop, range, duration) {
  if (!loop?.on) return null;
  if (loop.in !== undefined && loop.in < duration - MARK_GAP) return { start: loop.in, end: Math.min(loop.out, duration) };
  return rangeSpan(range, duration);
}
/** Sets one end of the loop at `t`, taking the other from the loop there is, or from the marks. A crossed end swings to the film's. */
export function placeLoopEnd(loop, edge, t, range, duration) {
  const now = loop?.in !== undefined ? { start: loop.in, end: loop.out } : rangeSpan(range, duration);
  let start = edge === 'in' ? clamp(t, 0, duration - MARK_GAP) : now.start;
  let end = edge === 'out' ? clamp(t, MARK_GAP, duration) : now.end;
  if (end - start < MARK_GAP) { if (edge === 'in') end = duration; else start = 0; }
  return { on: true, in: start, out: end };
}
/** Where playback goes on when it runs past the end of the loop: the time over the end is kept, so a loop has no hitch. */
export function wrapLoop(time, { start, end }) {
  const length = end - start;
  return time >= end && length > 0 ? start + (time - end) % length : time;
}

const cleanName = name => typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MARKER_NAME_LENGTH) : '';
export function normalizeMarkers(markers) {
  if (!Array.isArray(markers)) return [];
  const rows = markers.filter(marker => marker && Number.isFinite(marker.t) && marker.t >= 0)
    .map(marker => ({ t: round(marker.t), name: cleanName(marker.name) })).sort((a, b) => a.t - b.t);
  const result = [];
  for (const row of rows) if (result.length && row.t - result.at(-1).t < 1e-3) result[result.length - 1] = row; else result.push(row);
  return result.slice(0, MARKER_LIMIT);
}
export const markerAt = (markers, t, reach = MARK_GAP) => markers.find(marker => Math.abs(marker.t - t) <= reach);
/** The first "Marker n" that is not taken. */
export function freeMarkerName(markers) {
  const names = new Set(markers.map(marker => marker.name));
  let n = 1;
  while (names.has(`Marker ${n}`)) n++;
  return `Marker ${n}`;
}
/** Adds a marker, or renames the one that is there. */
export function putMarker(markers, t, name) {
  const there = markerAt(markers, t);
  const row = there ? { ...there, name: name ?? there.name } : { t, name: name ?? freeMarkerName(markers) };
  return normalizeMarkers([...markers.filter(marker => marker !== there), row]);
}

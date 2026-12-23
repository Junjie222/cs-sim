// The editor's one selection: keys picked on any lane of the timeline, moved, copied and deleted together as one step. A lane says how
// its keys work with an adapter, whose functions only answer; the replay editor applies what they return.
//
//   times(film)                 every key of the lane, in film seconds
//   move(film, times, delta)    { change, times } : the parts of the film that differ, and where the moved keys are now; or null
//   drop(film, times)           the changed parts, or null
//   copy(film, times)           [{ t, ... }]: enough to make each key again
//   paste(film, items, delta)   { change, times }: the keys put in `delta` seconds from where they were
//   last: true                  a lane that changes the film's time goes after the others, which it carries along
//
// Pure functions over { laneId: picks } (key-picks.mjs); nothing here touches the page.
import { createKeyPicks, isKeyPicked, keepKeyPicks } from './key-picks.mjs';

const NONE = Object.freeze(createKeyPicks());
export const picksOf = (picks, id) => picks[id] ?? NONE;
export const pickCount = picks => Object.values(picks).reduce((sum, row) => sum + row.times.length, 0);
export const pickedTimes = picks => Object.values(picks).flatMap(row => row.times);
const picked = times => ({ times: [...times].sort((a, b) => a - b), anchor: times[0] ?? null });

/** The picks with lane `id` changed. A plain click or sweep starts over; one with Ctrl or Shift (`adds`) keeps the other lanes'. */
export function withPicks(picks, id, next, { adds = false } = {}) {
  const result = adds ? { ...picks } : {};
  if (next.times.length) result[id] = next; else delete result[id];
  return result;
}
/** Only keys that are still there. */
export function keepPicks(picks, lanes, film) {
  const result = {};
  for (const [id, row] of Object.entries(picks)) {
    const lane = lanes.get(id);
    const kept = lane && keepKeyPicks(row, lane.times(film));
    if (kept?.times.length) result[id] = kept;
  }
  return result;
}
export function pickAll(lanes, film) {
  const result = {};
  for (const [id, lane] of lanes) { const times = lane.times(film); if (times.length) result[id] = picked(times); }
  return result;
}

const inOrder = (picks, lanes) => Object.entries(picks).map(([id, row]) => ({ id, lane: lanes.get(id), times: row.times }))
  .filter(entry => entry.lane && entry.times.length).sort((a, b) => Number(Boolean(a.lane.last)) - Number(Boolean(b.lane.last)));

/** How far the picked keys may move: none of them leaves the film. */
export function moveRange(picks, duration) {
  const times = pickedTimes(picks);
  return times.length ? { min: -Math.min(...times), max: Math.max(0, duration - Math.max(...times)) } : { min: 0, max: 0 };
}
export function movePicked(film, picks, lanes, delta) {
  let next = film;
  let moved = {};
  for (const { id, lane, times } of inOrder(picks, lanes)) {
    const result = lane.move(next, times, delta);
    if (!result) { moved[id] = picked(times); continue; }
    next = { ...next, ...result.change };
    moved[id] = picked(result.times);
    if (result.place) moved = Object.fromEntries(Object.entries(moved).map(([other, row]) => [other, other === id ? row : picked(row.times.map(result.place))]));
  }
  return { film: next, picks: moved };
}
export function dropPicked(film, picks, lanes) {
  let next = film;
  for (const { lane, times } of inOrder(picks, lanes)) next = { ...next, ...lane.drop(next, times) };
  return next;
}
/** What Ctrl+C keeps: { from, lanes: { id: items } }, or null with nothing picked. */
export function copyPicked(film, picks, lanes) {
  const rows = inOrder(picks, lanes).map(({ id, lane, times }) => [id, lane.copy(film, times)]).filter(([, items]) => items.length);
  if (!rows.length) return null;
  return { from: Math.min(...rows.flatMap(([, items]) => items.map(item => item.t))), count: rows.reduce((sum, [, items]) => sum + items.length, 0), lanes: Object.fromEntries(rows) };
}
/** Puts copied keys in with the first of them at `t`, without those that would lie past `end`. The new keys are picked; `count` of them. */
export function pasteCopied(film, clip, lanes, t, end = Infinity) {
  let next = film;
  let count = 0;
  let picks = {};
  const rows = Object.entries(clip.lanes).filter(([id]) => lanes.has(id)).sort(([a], [b]) => Number(Boolean(lanes.get(a).last)) - Number(Boolean(lanes.get(b).last)));
  for (const [id, copied] of rows) {
    const items = copied.filter(item => item.t + t - clip.from <= end + 1e-6);
    const result = items.length ? lanes.get(id).paste(next, items, t - clip.from) : null;
    if (!result) continue;
    count += result.times.length;
    next = { ...next, ...result.change };
    if (result.place) picks = Object.fromEntries(Object.entries(picks).map(([other, row]) => [other, picked(row.times.map(result.place))]));
    if (result.times.length) picks[id] = picked(result.times);
  }
  return { film: next, picks, count };
}
export const isPicked = (picks, id, t) => isKeyPicked(picksOf(picks, id), t);

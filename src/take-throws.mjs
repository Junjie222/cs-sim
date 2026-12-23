// The grenades a take's player threw, for a camera that follows one: where each was, from the hand until it went off. Before and after
// that it is where it started and where it ended, so a camera keyed on it holds the place it burst at.
import { WEAPONS } from './match.mjs';

const throwsByTake = new WeakMap();
/** Every throw of the take, oldest first: { id, slot, name, from, to } in take seconds. `id` is the grenade's own number in the take. */
export function takeThrows(replay) {
  if (!replay?.frames) return [];
  let found = throwsByTake.get(replay);
  if (found) return found.list;
  const rows = new Map();
  for (const [tick, { thrownGrenades }] of replay.frames.entries()) for (const { id, slot, x, y, z } of thrownGrenades ?? []) {
    let row = rows.get(id);
    if (!row) rows.set(id, row = { id, slot, name: WEAPONS[slot]?.name ?? 'Grenade', first: tick, places: [] });
    // A tick without it (it is written every tick) leaves it where it was.
    while (row.places.length < tick - row.first) row.places.push(row.places.at(-1));
    row.places.push([x, y, z]);
  }
  for (const row of rows.values()) {
    row.from = row.first / replay.tickRate;
    row.to = (row.first + row.places.length - 1) / replay.tickRate;
    // The way it was thrown, for a camera that rides behind it: it does not turn when the grenade bounces.
    const [ax, , az] = row.places[0], [bx, , bz] = row.places[Math.min(row.places.length - 1, Math.round(replay.tickRate / 4))];
    row.yaw = Math.hypot(bx - ax, bz - az) > 0.05 ? Math.atan2(ax - bx, az - bz) : 0;
  }
  found = { rows, list: [...rows.values()].sort((a, b) => a.from - b.from) };
  throwsByTake.set(replay, found);
  return found.list;
}
/** Where grenade `id` is at take second `seconds`: { x, y, z, yaw }, or null when the take has no such throw. */
export function throwPlace(replay, id, seconds) {
  takeThrows(replay);
  const row = throwsByTake.get(replay)?.rows.get(id);
  if (!row) return null;
  const at = Math.min(row.places.length - 1, Math.max(0, seconds * replay.tickRate - row.first)), i = Math.floor(at), u = at - i;
  const a = row.places[i], b = row.places[i + 1] ?? a;
  return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, z: a[2] + (b[2] - a[2]) * u, yaw: row.yaw };
}
/** The throw in the air at `seconds`, or the next one, or the last one before. */
export const throwNear = (throws, seconds) => throws.find(row => row.to >= seconds - 1e-6) ?? throws.at(-1) ?? null;

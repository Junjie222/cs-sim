/**
 * The shots of the last moments, for what a shot leaves behind longer than its tracer: the casing on the floor, a sniper's
 * trail of smoke, the smoke from a hot barrel. Live play keeps a short list; a take gets the whole list from its frames and
 * its event channel once. Both work out the same things from the same shots, so review and export show what was played.
 *
 * A shot is { seconds, start, end, weapon, shooter, unsilenced, second, smokes }: `shooter` is a row of `frame.bots`, or
 * undefined for the player; `end` is missing on takes that only say that a bot fired (then `yaw` and `pitch` are there).
 * A frame's `pose.shots` is { rows, until, at, since }: the shots before index `until`, at the moment `at` (seconds), and
 * none from before the cut at `since`.
 */
import { createGunHeat } from './barrel-heat.mjs';

export { createGunHeat };

/** How long a shot can leave anything: a sniper's casing lies for five seconds, after up to one on the bolt. */
export const SHOT_LOG_SECONDS = 7;
/** How long a mark on a wall or a splat of blood stays, and how many impacts there are at once; past that the oldest go. */
export const IMPACT_SECONDS = 45;
export const MAX_IMPACTS = 256;

/** The live game's list. `view(at)` is what a frame shows, always the same object. */
export function createShotLog() {
  const rows = [];
  const heat = createGunHeat();
  const shown = { rows, until: 0, at: 0, since: -Infinity };
  return {
    rows,
    clear() { rows.length = 0; heat.clear(); },
    add(row) {
      row.smokes = heat.shot(row);
      rows.push(row);
    },
    prune(now) {
      let old = 0;
      while (old < rows.length && now - rows[old].seconds > SHOT_LOG_SECONDS) old += 1;
      if (old) rows.splice(0, old);
    },
    view(at) {
      shown.until = rows.length;
      shown.at = at;
      return shown;
    },
  };
}

const EYES = [1.62, 1.18];

/**
 * All shots of a take, oldest first. `world` holds its bots' shots ({ tick, tracer }) from the event channel; without one
 * the bots' rows in the frames say when and where to each fired.
 */
export function takeShots(replay, world = null) {
  const { frames, tickRate } = replay;
  const rows = [];
  for (let tick = 0; tick < frames.length; tick++) {
    const frame = frames[tick];
    if (frame.tracer) {
      const { start, end, impact, impacts } = frame.tracer;
      rows.push({ seconds: tick / tickRate, start, end, impact, impacts, weapon: frame.weapon,
        ...(frame.unsilenced ? { unsilenced: true } : {}), ...(frame.secondaryShot ? { second: true } : {}) });
    }
    if (world || !frame.bots) continue;
    for (let shooter = 0; shooter < frame.bots.length; shooter++) {
      const [x, y, z, yaw, pitch, health, shot] = frame.bots[shooter];
      if (!shot || !(health > 0)) continue;
      rows.push({ seconds: tick / tickRate, shooter, start: [x, y + EYES[(frame.botCrouch ?? 0) >> shooter & 1], z], yaw, pitch, weapon: frame.botWeapon });
    }
  }
  if (world) {
    for (const { tick, tracer } of world) {
      rows.push({ seconds: tick / tickRate, start: tracer.start, end: tracer.end, impact: tracer.impact, shooter: tracer.shooter, weapon: tracer.weapon });
    }
    rows.sort((a, b) => a.seconds - b.seconds || (a.shooter ?? -1) - (b.shooter ?? -1));
  }
  const heat = createGunHeat();
  for (const row of rows) row.smokes = heat.shot(row);
  return rows;
}

/** The first row after `seconds`. */
export function shotsUntil(rows, seconds) {
  let low = 0, high = rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid].seconds <= seconds) low = mid + 1;
    else high = mid;
  }
  return low;
}

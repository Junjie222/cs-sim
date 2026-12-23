// The jumps of a recorded take for the clip's movement overlay: how fast the player left the ground and how far the jump went, measured
// by the tracker of the live game (kz-jumpstats.mjs), so a clip shows the number the game showed.
import { KEY_BITS } from './clip-hud.mjs';
import { createJumpstatTracker, cancelJumpstat, stepJumpstatTracker } from './kz-jumpstats.mjs';

const JUMPS = new Set(['jump', 'bhop', 'jumpbug', 'edgejump']);
/** How long a jump's numbers stay after the landing. */
export const JUMP_HOLD_SECONDS = 1.5;
const jumpsByTake = new WeakMap();

/**
 * Every jump of the take, oldest first: { start, end, speed, distance }. `speed` is what the player took off with and `distance` how far the
 * jump went, both in units; it is null where the landing was higher or lower than the start, because that measures nothing. Kept per take.
 */
export function takeJumps(replay) {
  if (!replay?.frames) return [];
  let found = jumpsByTake.get(replay);
  if (found) return found;
  found = [];
  const { frames, tickRate } = replay, events = new Map();
  for (const { tick, type } of replay.events ?? []) if (JUMPS.has(type)) events.set(tick, [...events.get(tick) ?? [], type]);
  const tracker = createJumpstatTracker(), input = { forward: false, left: false, right: false }, none = [];
  let open = null;
  for (const [tick, frame] of events.size ? frames.entries() : []) {
    if (frame.teleport) { cancelJumpstat(tracker); open = null; continue; }
    const { keys = 0 } = frame, now = events.get(tick) ?? none;
    input.forward = (keys & KEY_BITS.forward) !== 0;
    input.left = (keys & KEY_BITS.left) !== 0;
    input.right = (keys & KEY_BITS.right) !== 0;
    const before = tracker.active;
    const landed = stepJumpstatTracker(tracker, frame, input, tick ? frame.yaw - frames[tick - 1].yaw : 0, now, { minDistance: 0, showFailed: false });
    if (open && tracker.active !== before) {
      open.end = tick / tickRate;
      if (landed) open.distance = Math.round(landed.distance * 10) / 10;
      open = null;
    }
    // Stepping off an edge is tracked as well, but it is no jump.
    if (tracker.active && tracker.active !== before && now.length) {
      open = { start: tick / tickRate, end: frames.length / tickRate, speed: Math.round(tracker.active.preSpeed), distance: null };
      found.push(open);
    }
  }
  jumpsByTake.set(replay, found);
  return found;
}

/** What to show of the jumps at take second `t`: the last one, its distance once it has landed, for a moment after that. Or null. */
export function jumpShown(jumps, t) {
  let low = 0, high = jumps.length;
  while (low < high) { const middle = (low + high) >> 1; if (jumps[middle].start <= t + 1e-6) low = middle + 1; else high = middle; }
  const jump = jumps[low - 1];
  if (!jump || t > jump.end + JUMP_HOLD_SECONDS) return null;
  return { speed: jump.speed, distance: t >= jump.end - 1e-6 ? jump.distance : null };
}
export const jumpText = ({ speed, distance }) => `Take-off ${speed}${distance === null ? '' : ` · ${distance.toFixed(1)} units`}`;

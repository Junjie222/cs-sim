// Magnetic timeline snapping.
// Dragged keys snap cleanly onto nearby camera keys, effect keys, highlights, kills, in/out marks,
// the playhead, or the start and end of the take.

const SAME_EDGE = 1e-4;

/** Builds a sorted, deduplicated list of snap target times (seconds). */
export function snapTargets({
  cameraKeys = [],
  lookTracks = {},
  highlights = [],
  playhead = null,
  trimIn = null,
  trimOut = null,
  duration = null,
  skipTimes = [],
} = {}) {
  const skip = t => skipTimes.some(entry => Math.abs(entry - t) <= 1e-3);
  const raw = [];
  for (const key of cameraKeys) if (Number.isFinite(key?.t) && !skip(key.t)) raw.push(key.t);
  for (const track of Object.values(lookTracks ?? {})) {
    for (const key of track ?? []) if (Number.isFinite(key?.t) && !skip(key.t)) raw.push(key.t);
  }
  for (const t of highlights) if (Number.isFinite(t)) raw.push(t);
  if (Number.isFinite(playhead)) raw.push(playhead);
  if (Number.isFinite(trimIn)) raw.push(trimIn);
  if (Number.isFinite(trimOut)) raw.push(trimOut);
  if (Number.isFinite(duration) && duration > 0) {
    raw.push(0, duration);
  }
  raw.sort((a, b) => a - b);
  const out = [];
  for (const t of raw) if (!out.length || t - out.at(-1) > SAME_EDGE) out.push(t);
  return out;
}

/** Snaps one time `t` to the nearest target within `reach` seconds. */
export function snapTime(t, targets, reach) {
  if (!(reach > 0) || !targets?.length || !Number.isFinite(t)) return { t, snapped: false, edge: null };
  let best = null;
  let bestDist = reach;
  for (const edge of targets) {
    const dist = Math.abs(edge - t);
    if (dist <= bestDist) {
      bestDist = dist;
      best = edge;
    }
  }
  return best === null ? { t, snapped: false, edge: null } : { t: best, snapped: true, edge: best };
}

/** Snaps a batch drag delta so the nearest edge of the moving key group lands cleanly on a target. */
export function snapDelta(delta, groupTimes, targets, reach, minDelta = -Infinity, maxDelta = Infinity) {
  let clamped = Math.max(minDelta, Math.min(maxDelta, delta));
  if (!(reach > 0) || !groupTimes?.length || !targets?.length) return { delta: clamped, snapped: false, edge: null };
  let bestDelta = clamped;
  let bestEdge = null;
  let bestDist = reach;
  for (const base of groupTimes) {
    const moved = base + clamped;
    for (const edge of targets) {
      const dist = Math.abs(edge - moved);
      if (dist > bestDist) continue;
      const candidate = edge - base;
      if (candidate < minDelta - SAME_EDGE || candidate > maxDelta + SAME_EDGE) continue;
      bestDist = dist;
      bestDelta = Math.max(minDelta, Math.min(maxDelta, candidate));
      bestEdge = edge;
    }
  }
  return bestEdge === null ? { delta: clamped, snapped: false, edge: null } : { delta: bestDelta, snapped: true, edge: bestEdge };
}

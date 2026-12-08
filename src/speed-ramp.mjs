// Speed ramps: keys on the take's clock that set playback speed (slow motion into a flick, back up after).
// Between two keys the speed eases from one to the other; before the first key and after the last it holds.

export const SPEED_RAMP_CHOICES = Object.freeze([0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3]);
export const MIN_RAMP_SPEED = 0.05;
export const MAX_RAMP_SPEED = 4;
const MAX_KEYS = 256;
const SNAP_SECONDS = 1 / 64;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const ease = f => f * f * (3 - 2 * f);

/** Sorted, valid speed keys; of two keys within a tick of each other the later wins. */
export function normalizeSpeedKeys(keys) {
  if (!Array.isArray(keys)) return [];
  const valid = keys
    .filter(key => key && Number.isFinite(key.t) && key.t >= 0 && Number.isFinite(key.speed) && key.speed > 0)
    .map(key => ({ t: key.t, speed: clamp(key.speed, MIN_RAMP_SPEED, MAX_RAMP_SPEED) }))
    .sort((a, b) => a.t - b.t);
  const result = [];
  for (const key of valid) {
    if (result.length && key.t - result.at(-1).t < 1e-3) result[result.length - 1] = key;
    else result.push(key);
  }
  return result.slice(0, MAX_KEYS);
}

/** Adds a key, replacing any within `snap` seconds of it. */
export function upsertSpeedKey(keys, key, snap = SNAP_SECONDS) {
  return normalizeSpeedKeys([...keys.filter(row => Math.abs(row.t - key.t) > snap), key]);
}

// Ready-made ramps around a moment (a flick, a kill): offsets in seconds from it and the speed there.
export const SPEED_RAMPS = Object.freeze({
  slowmo: { name: 'Slow-mo moment', keys: [[-0.35, 1], [0, 0.25], [0.6, 0.25], [1, 1]] },
  velocity: { name: 'Velocity', keys: [[-0.8, 1], [-0.3, 2], [0, 0.2], [0.45, 0.25], [0.85, 2], [1.25, 1]] },
  freeze: { name: 'Near freeze', keys: [[-0.25, 1], [0, 0.1], [0.4, 0.1], [0.7, 1]] },
  slowend: { name: 'Slow to the end', keys: [[0, 1], [0.8, 0.25]] },
});

/**
 * Speed keys with the ramp `ramp` placed around take time `t`, replacing the keys it spans. Keys that
 * would fall outside [0, duration] are dropped.
 */
export function applySpeedRamp(keys, ramp, t, duration = Infinity) {
  const shape = SPEED_RAMPS[ramp];
  if (!shape || !Number.isFinite(t)) return normalizeSpeedKeys(keys);
  const placed = shape.keys.map(([offset, speed]) => ({ t: t + offset, speed }));
  const from = placed[0].t - 1e-3;
  const to = placed.at(-1).t + 1e-3;
  const kept = normalizeSpeedKeys(keys).filter(key => key.t < from || key.t > to);
  return normalizeSpeedKeys([...kept, ...placed.filter(key => key.t >= 0 && key.t <= duration)]);
}

/** The ramp placed at each of `times` in turn (every kill, say); where two overlap, the later one wins the overlap. */
export function applySpeedRampAt(keys, ramp, times, duration = Infinity) {
  return [...times].filter(Number.isFinite).sort((a, b) => a - b)
    .reduce((result, t) => applySpeedRamp(result, ramp, t, duration), normalizeSpeedKeys(keys));
}

export function removeSpeedKey(keys, t, snap = SNAP_SECONDS) {
  return keys.filter(row => Math.abs(row.t - t) > snap);
}

/** Speed at take time `t`: `base` times the ramp (just `base` without keys). */
export function speedAt(keys, t, base = 1) {
  if (!keys?.length) return base;
  if (t <= keys[0].t) return base * keys[0].speed;
  const last = keys.at(-1);
  if (t >= last.t) return base * last.speed;
  let low = 0;
  let high = keys.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (keys[middle].t <= t) low = middle;
    else high = middle;
  }
  const a = keys[low];
  const b = keys[high];
  return base * (a.speed + (b.speed - a.speed) * ease((t - a.t) / (b.t - a.t)));
}

/**
 * Maps output (video) seconds to take seconds for [start, end] and back. Without keys the map is linear
 * at `base`; with keys it integrates 1 / speed, so a 0.25x stretch lasts four times as long in the video.
 */
export function createTimeMap(keys, start, end, base = 1) {
  const span = Math.max(0, end - start);
  if (!keys?.length) {
    return {
      duration: span / base,
      replayTimeAt: seconds => Math.min(end, start + Math.max(0, seconds) * base),
      outputTimeAt: t => (t - start) / base,
      speedAt: () => base,
    };
  }
  const steps = Math.max(1, Math.min(200000, Math.ceil(span * 240)));
  const h = span / steps;
  const output = new Float64Array(steps + 1);
  let inverse = 1 / speedAt(keys, start, base);
  for (let i = 1; i <= steps; i++) {
    const next = 1 / speedAt(keys, start + i * h, base);
    output[i] = output[i - 1] + h * 0.5 * (inverse + next);
    inverse = next;
  }
  const duration = output[steps];
  return {
    duration,
    replayTimeAt(seconds) {
      if (seconds <= 0) return start;
      if (seconds >= duration) return end;
      let low = 0;
      let high = steps;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (output[middle] <= seconds) low = middle;
        else high = middle;
      }
      const f = (seconds - output[low]) / (output[high] - output[low] || 1);
      return start + (low + f) * h;
    },
    // Before the in mark (sound lead-in) the speed at the in mark continues.
    outputTimeAt(t) {
      if (t <= start) return (t - start) / speedAt(keys, start, base);
      if (t >= end) return duration + (t - end) / speedAt(keys, end, base);
      const position = (t - start) / h;
      const index = Math.min(steps - 1, Math.floor(position));
      return output[index] + (output[index + 1] - output[index]) * (position - index);
    },
    speedAt: t => speedAt(keys, t, base),
  };
}

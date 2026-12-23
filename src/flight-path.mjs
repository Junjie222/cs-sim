// A flown camera turned into a path: samples of where the camera was are smoothed (if wanted) and then described by as few keys as
// keep the path on them. Also what the import of camera motion and "first person as a path" use. Pure functions over samples
// [{ t, x, y, z, yaw, pitch, roll, fov }] in time order.
import { CAMERA_KEY_LIMIT, normalizeCameraKeys, sampleCameraPath } from './editor-camera.mjs';

const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const ANGLES = ['yaw', 'pitch', 'roll'];
const PLACE = ['x', 'y', 'z'];
const poseOf = ({ t, x, y, z, yaw, pitch, roll = 0, fov }) => ({ t, x, y, z, yaw, pitch, roll, fov });
/** How far a path may stray from what was flown before it gets another key: metres, radians, degrees of zoom. */
export const FLIGHT_TOLERANCE = Object.freeze({ place: 0.03, angle: 0.0075, fov: 0.4 });

/** Collects the free camera while the film plays. A sample needs a later time than the one before it. */
export function createFlightRecorder({ rate = 60 } = {}) {
  let samples = [];
  return {
    add(t, pose) {
      const last = samples.at(-1);
      if (last && t <= last.t + 1e-6) return false;
      const sample = poseOf({ ...pose, t });
      // Between two samples of the rate only the newest is kept, so the last one is always where the flight ended.
      const before = samples.at(-2);
      if (before && last.t - before.t < 1 / rate - 1e-4) samples[samples.length - 1] = sample; else samples.push(sample);
      return true;
    },
    get samples() { return samples; },
    get seconds() { return samples.length > 1 ? samples.at(-1).t - samples[0].t : 0; },
    clear() { samples = []; },
  };
}

/** The samples with their turns counted on instead of jumping at half a turn. */
export function unwrapSamples(samples) {
  const result = samples.map(poseOf);
  for (let i = 1; i < result.length; i++) for (const name of ANGLES) result[i][name] = result[i - 1][name] + wrapAngle(result[i][name] - result[i - 1][name]);
  return result;
}

/**
 * Takes out jitter and abrupt starts without the path falling behind: every sample becomes the weighted mean of those around it.
 * `amount` 0 to 1 is how wide "around" is. The ends stay where they were.
 */
export function smoothFlight(samples, amount) {
  if (!(amount > 0) || samples.length < 3) return samples;
  const rows = unwrapSamples(samples);
  const sigma = 0.35 * Math.min(1, amount);
  const channels = [...PLACE, ...ANGLES, 'fov'];
  let from = 0, to = 0;
  return rows.map((row, i) => {
    // The window closes towards the two ends, evenly on both sides, so the flight still starts and stops where it did.
    const reach = Math.min(3 * sigma, row.t - rows[0].t, rows.at(-1).t - row.t);
    if (reach <= 0 || i === 0 || i === rows.length - 1) return row;
    while (from < i && rows[from].t < row.t - 3 * sigma) from++;
    while (to < rows.length - 1 && rows[to + 1].t <= row.t + 3 * sigma) to++;
    const width = reach / 3;
    const sum = Object.fromEntries(channels.map(name => [name, 0]));
    let total = 0;
    for (let k = from; k <= to; k++) {
      const away = (rows[k].t - row.t) / width;
      if (Math.abs(away) > 3.0001) continue;
      // Samples do not come evenly: each stands for the time around it.
      const share = (rows[Math.min(k + 1, rows.length - 1)].t - rows[Math.max(k - 1, 0)].t) / 2;
      const weight = Math.exp(-away * away / 2) * share;
      total += weight;
      for (const name of channels) sum[name] += weight * rows[k][name];
    }
    return total > 0 ? { t: row.t, ...Object.fromEntries(channels.map(name => [name, sum[name] / total])) } : row;
  });
}

/** How far off a pose is, as a share of what is allowed: over 1 is too far. */
const stray = (a, b, tolerance) => Math.max(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) / tolerance.place,
  ...ANGLES.map(name => Math.abs(wrapAngle(a[name] - b[name])) * (name === 'yaw' ? Math.max(0.05, Math.cos(b.pitch)) : 1) / tolerance.angle),
  Math.abs(a.fov - b.fov) / tolerance.fov);

/**
 * As few keys as keep a 'spline' path within `tolerance` of the samples: it starts with the two ends and adds a key where the path is
 * furthest off, in every stretch that strays, until none does. A flight too rich for the key limit gets a looser fit.
 * `cuts` are times that begin a new shot: the key before one is held.
 */
export function fitFlight(samples, { tolerance = FLIGHT_TOLERANCE, limit = CAMERA_KEY_LIMIT - 6, cuts = [] } = {}) {
  const rows = samples.filter((row, i) => i === 0 || row.t > samples[i - 1].t + 1e-6).map(poseOf);
  if (rows.length < 3) return normalizeCameraKeys(rows);
  const ends = new Set([0, rows.length - 1]);
  const held = new Set();
  for (const cut of cuts) {
    const at = rows.findIndex(row => row.t >= cut - 1e-6);
    if (at > 0) { ends.add(at - 1); ends.add(at); held.add(at - 1); }
  }
  for (let loose = 1; ; loose *= 1.6) {
    const allowed = { place: tolerance.place * loose, angle: tolerance.angle * loose, fov: tolerance.fov * loose };
    let picked = [...ends].sort((a, b) => a - b);
    let keys;
    for (let round = 0; round < 80 && picked.length <= limit; round++) {
      keys = normalizeCameraKeys(picked.map(i => ({ ...rows[i], ...(held.has(i) && { ease: 'hold' }) })));
      const more = [];
      for (let s = 0; s < picked.length - 1; s++) {
        if (held.has(picked[s])) continue;
        let worst = 1, at = -1;
        for (let i = picked[s] + 1; i < picked[s + 1]; i++) {
          const off = stray(sampleCameraPath(keys, rows[i].t, 'spline'), rows[i], allowed);
          if (off > worst) { worst = off; at = i; }
        }
        if (at >= 0) more.push(at);
      }
      if (!more.length) return keys;
      picked = [...picked, ...more].sort((a, b) => a - b);
    }
    if (picked.length <= limit || loose > 200) return keys;
  }
}

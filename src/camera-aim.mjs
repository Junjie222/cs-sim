// Turning a camera, or some of its keys, towards a place in the map.
const PITCH_LIMIT = Math.PI / 2 - 0.001;
/** The yaw and pitch from `from` to `to`, both { x, y, z }. */
export function anglesTo(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, flat = Math.hypot(dx, dz);
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, Math.atan2(dy, Math.max(flat, 1e-6)))) };
}
/** The keys with the ones at `times` (all of them without) turned to `point`; each keeps its place, lens and roll. */
export const aimKeys = (keys, point, times) => keys.map(key => !times || times.some(t => Math.abs(t - key.t) < 1e-3) ? { ...key, ...anglesTo(key, point) } : key);

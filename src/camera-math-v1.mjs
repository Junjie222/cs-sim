// Camera motion as takes saved before December 2026 were filmed (camera maths version 1). A take without a `cameraMath`
// field plays through these functions, so its path and handheld shake stay exactly as they were made. Do not improve
// anything here: new motion belongs in editor-camera.mjs under a new version number.

const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Angles are unwrapped so a path turning through ±180° takes the short way round.
function unwrappedAngles(keys, field) {
  const values = [];
  for (const [index, key] of keys.entries()) {
    if (!index) values.push(key[field]);
    else values.push(values[index - 1] + wrapAngle(key[field] - keys[index - 1][field]));
  }
  return values;
}

function tangent(times, values, index, interpolation) {
  if (interpolation === 'ease') return 0;
  const last = values.length - 1;
  if (last < 1) return 0;
  if (index === 0) return (values[1] - values[0]) / (times[1] - times[0]);
  if (index === last) return (values[last] - values[last - 1]) / (times[last] - times[last - 1]);
  return (values[index + 1] - values[index - 1]) / (times[index + 1] - times[index - 1]);
}

function hermite(p0, p1, m0, m1, h, s) {
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * h * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * h * m1;
}

const PATH_FIELDS = ['x', 'y', 'z', 'yaw', 'pitch', 'roll', 'fov'];
const ANGLE_FIELDS = new Set(['yaw', 'roll']);
const curveCache = new WeakMap();

function curvesFor(keys) {
  let curves = curveCache.get(keys);
  if (!curves) {
    curves = Object.fromEntries(PATH_FIELDS.map(field => [field,
      ANGLE_FIELDS.has(field) ? unwrappedAngles(keys, field) : keys.map(key => key[field])]));
    curves.times = keys.map(key => key.t);
    curveCache.set(keys, curves);
  }
  return curves;
}

const poseOf = ({ x, y, z, yaw, pitch, roll, fov }) => ({ x, y, z, yaw, pitch, roll, fov });

/** The path at `t`, before angles are wrapped and limits applied. Holds the first and last key outside the keyed range. */
export function curveV1(keys, t, interpolation = 'smooth') {
  if (!keys?.length) return undefined;
  if (keys.length === 1 || t <= keys[0].t) return poseOf(keys[0]);
  if (t >= keys.at(-1).t) return poseOf(keys.at(-1));
  const curves = curvesFor(keys);
  const { times } = curves;
  let index = 0;
  let high = times.length - 1;
  while (high - index > 1) {
    const middle = (index + high) >> 1;
    if (times[middle] <= t) index = middle;
    else high = middle;
  }
  const h = times[index + 1] - times[index];
  const s = h > 0 ? (t - times[index]) / h : 0;
  const pose = {};
  for (const field of PATH_FIELDS) {
    const values = curves[field];
    if (interpolation === 'linear') pose[field] = values[index] + (values[index + 1] - values[index]) * s;
    else {
      pose[field] = hermite(values[index], values[index + 1], tangent(times, values, index, interpolation),
        tangent(times, values, index + 1, interpolation), h, s);
    }
  }
  return pose;
}

/** The layered-sine shake: rotation only. `pace` came later; at 1 it is the original shake. */
export function handheldV1(pose, time, amount, pace = 1) {
  if (!(amount > 0)) return pose;
  const t = time * pace;
  const wave = (a, b, c) => Math.sin(t * a + 1.3) * 0.55 + Math.sin(t * b + 0.4) * 0.3 + Math.sin(t * c + 2.1) * 0.15;
  const scale = amount * 0.012;
  return { ...pose, yaw: pose.yaw + wave(1.1, 2.9, 6.3) * scale, pitch: pose.pitch + wave(1.7, 3.7, 7.9) * scale * 0.8,
    roll: pose.roll + wave(0.9, 2.3, 5.1) * scale * 0.5 };
}

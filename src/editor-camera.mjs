// Free camera and keyframed camera paths for the replay editor.
// A camera pose is { x, y, z, yaw, pitch, roll, fov } in scene meters and radians, using the same
// 'YXZ' Euler convention as the first-person camera: yaw 0 looks down -Z and positive pitch looks up.

export const CAMERA_KEY_LIMIT = 256;
export const CAMERA_INTERPOLATIONS = Object.freeze(['smooth', 'linear', 'ease']);
export const FREE_CAMERA_FOV = Object.freeze({ min: 8, max: 150, initial: 70 });
const PITCH_LIMIT = Math.PI / 2 - 0.001;
const COORDINATE_LIMIT = 100_000;

const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

export function normalizeCameraPose(pose = {}) {
  return {
    x: clamp(finite(pose.x), -COORDINATE_LIMIT, COORDINATE_LIMIT),
    y: clamp(finite(pose.y), -COORDINATE_LIMIT, COORDINATE_LIMIT),
    z: clamp(finite(pose.z), -COORDINATE_LIMIT, COORDINATE_LIMIT),
    yaw: wrapAngle(finite(pose.yaw)),
    pitch: clamp(finite(pose.pitch), -PITCH_LIMIT, PITCH_LIMIT),
    roll: wrapAngle(finite(pose.roll)),
    fov: clamp(finite(pose.fov, FREE_CAMERA_FOV.initial), FREE_CAMERA_FOV.min, FREE_CAMERA_FOV.max),
  };
}

/** Validates, sorts and de-duplicates keyframes. Keys closer than 1 ms keep the later entry. */
export function normalizeCameraKeys(keys) {
  if (!Array.isArray(keys)) return [];
  const rows = keys
    .filter(key => key && Number.isFinite(key.t) && key.t >= 0)
    .map(key => ({ t: Math.round(key.t * 1e4) / 1e4, ...normalizeCameraPose(key) }))
    .sort((a, b) => a.t - b.t);
  const unique = [];
  for (const row of rows) {
    if (unique.length && Math.abs(unique.at(-1).t - row.t) < 1e-3) unique[unique.length - 1] = row;
    else unique.push(row);
  }
  return unique.slice(0, CAMERA_KEY_LIMIT);
}

/** Inserts a key at `key.t`, replacing one within `snap` seconds of it. Returns a new array. */
export function upsertCameraKey(keys, key, snap = 1 / 128) {
  const next = normalizeCameraKeys(keys).filter(row => Math.abs(row.t - key.t) > snap);
  return normalizeCameraKeys([...next, key]);
}

export function removeCameraKey(keys, t, snap = 1 / 128) {
  return normalizeCameraKeys(keys).filter(row => Math.abs(row.t - t) > snap);
}

export function nearestCameraKey(keys, t) {
  let best;
  for (const key of keys ?? []) if (!best || Math.abs(key.t - t) < Math.abs(best.t - t)) best = key;
  return best;
}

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

/** Samples a normalized key list at `t`. Holds the first and last key outside the keyed range. */
export function sampleCameraPath(keys, t, interpolation = 'smooth') {
  if (!keys?.length) return undefined;
  if (keys.length === 1 || t <= keys[0].t) return { ...keys[0] };
  if (t >= keys.at(-1).t) return { ...keys.at(-1) };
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
  pose.yaw = wrapAngle(pose.yaw);
  pose.roll = wrapAngle(pose.roll);
  pose.pitch = clamp(pose.pitch, -PITCH_LIMIT, PITCH_LIMIT);
  pose.fov = clamp(pose.fov, FREE_CAMERA_FOV.min, FREE_CAMERA_FOV.max);
  return pose;
}

export function cameraForward(yaw, pitch) {
  const flat = Math.cos(pitch);
  return { x: -Math.sin(yaw) * flat, y: Math.sin(pitch), z: -Math.cos(yaw) * flat };
}

/** Yaw and pitch that aim from `from` at `target`. */
export function lookAtAngles(from, target) {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const dz = target.z - from.z;
  const flat = Math.hypot(dx, dz);
  if (flat < 1e-6 && Math.abs(dy) < 1e-6) return { yaw: from.yaw ?? 0, pitch: from.pitch ?? 0 };
  return { yaw: Math.atan2(-dx, -dz), pitch: clamp(Math.atan2(dy, flat), -PITCH_LIMIT, PITCH_LIMIT) };
}

// A deterministic handheld wobble: layered sines, so the same time always gives the same shake
// in preview and in the rendered video.
export function handheldOffset(time, amount) {
  if (!(amount > 0)) return { yaw: 0, pitch: 0, roll: 0 };
  const wave = (a, b, c) => Math.sin(time * a + 1.3) * 0.55 + Math.sin(time * b + 0.4) * 0.3 + Math.sin(time * c + 2.1) * 0.15;
  const scale = amount * 0.012;
  return { yaw: wave(1.1, 2.9, 6.3) * scale, pitch: wave(1.7, 3.7, 7.9) * scale * 0.8, roll: wave(0.9, 2.3, 5.1) * scale * 0.5 };
}

export function createFreeCamera(from = {}) {
  return { ...normalizeCameraPose(from), speed: 6 };
}

/**
 * Moves a free camera. `input` holds movement axes in [-1, 1] (forward, right, up), look deltas in
 * radians, a roll rate, and the boost and precision modifiers. Returns true when the pose changed.
 */
export function stepFreeCamera(camera, input, dt) {
  const { forward = 0, right = 0, up = 0, lookX = 0, lookY = 0, roll = 0, fast = false, slow = false } = input;
  let changed = false;
  if (lookX || lookY) {
    camera.yaw = wrapAngle(camera.yaw - lookX);
    camera.pitch = clamp(camera.pitch - lookY, -PITCH_LIMIT, PITCH_LIMIT);
    changed = true;
  }
  if (roll && dt > 0) {
    camera.roll = wrapAngle(camera.roll + roll * dt * 0.9);
    changed = true;
  }
  if ((forward || right || up) && dt > 0) {
    const speed = camera.speed * (fast ? 3.5 : 1) * (slow ? 0.25 : 1) * dt;
    const look = cameraForward(camera.yaw, camera.pitch);
    const sideX = Math.cos(camera.yaw);
    const sideZ = -Math.sin(camera.yaw);
    camera.x += (look.x * forward + sideX * right) * speed;
    camera.y += (look.y * forward + up) * speed;
    camera.z += (look.z * forward + sideZ * right) * speed;
    changed = true;
  }
  return changed;
}

export function adjustFreeCameraSpeed(camera, steps) {
  camera.speed = clamp(camera.speed * 1.25 ** steps, 0.25, 80);
  return camera.speed;
}

export function adjustCameraFov(camera, steps) {
  camera.fov = clamp(camera.fov * 1.06 ** steps, FREE_CAMERA_FOV.min, FREE_CAMERA_FOV.max);
  return camera.fov;
}

export const CAMERA_SHOTS = Object.freeze({
  orbit: 'Orbit',
  side: 'Side track',
  flyby: 'Fly-by',
  pushin: 'Push-in',
});

/**
 * Camera keys for a ready-made shot of the player between `start` and `end` (seconds). `samplePlayer(t)`
 * returns the player's pose ({ x, y, z, eyeY, yaw, vx, vz }). Each key looks at the player, so the
 * shot also works with "Aim at the player" switched off.
 */
export function cameraShotKeys(shot, samplePlayer, start, end, { fov = FREE_CAMERA_FOV.initial } = {}) {
  if (!CAMERA_SHOTS[shot] || !(end > start)) return [];
  const target = t => {
    const pose = samplePlayer(t);
    return { x: pose.x, y: (pose.eyeY ?? pose.y + 1.6) - 0.45, z: pose.z };
  };
  // The direction of travel at the start (the view direction when standing still), flattened.
  const first = samplePlayer(start);
  const heading = Math.hypot(first.vx ?? 0, first.vz ?? 0) > 1 ? Math.atan2(-(first.vx ?? 0), -(first.vz ?? 0)) : first.yaw ?? 0;
  const ahead = { x: -Math.sin(heading), z: -Math.cos(heading) };
  const right = { x: Math.cos(heading), z: -Math.sin(heading) };
  const key = (t, place) => {
    const aim = target(t);
    const position = place(aim);
    return { t, ...position, ...lookAtAngles(position, aim), roll: 0, fov };
  };
  const span = end - start;
  const times = count => Array.from({ length: count + 1 }, (_, i) => start + span * i / count);
  let keys;
  if (shot === 'orbit') {
    // One turn around the player, starting behind them.
    const count = Math.max(8, Math.min(24, Math.round(span * 3)));
    keys = times(count).map((t, i) => {
      const angle = heading + Math.PI * 2 * i / count;
      return key(t, aim => ({ x: aim.x + Math.sin(angle) * 3.2, y: aim.y + 0.9, z: aim.z + Math.cos(angle) * 3.2 }));
    });
  } else if (shot === 'side') {
    keys = times(Math.max(2, Math.min(24, Math.round(span * 2)))).map(t =>
      key(t, aim => ({ x: aim.x + right.x * 3, y: aim.y + 0.35, z: aim.z + right.z * 3 })));
  } else if (shot === 'flyby') {
    const [a, b, c] = times(2);
    keys = [
      key(a, aim => ({ x: aim.x + ahead.x * 6 + right.x * 1.5, y: aim.y + 0.6, z: aim.z + ahead.z * 6 + right.z * 1.5 })),
      key(b, aim => ({ x: aim.x + right.x * 2.2, y: aim.y + 0.3, z: aim.z + right.z * 2.2 })),
      key(c, aim => ({ x: aim.x - ahead.x * 6 + right.x * 1.5, y: aim.y + 0.9, z: aim.z - ahead.z * 6 + right.z * 1.5 })),
    ];
  } else {
    const [a, b, c] = times(2);
    keys = [
      key(a, aim => ({ x: aim.x - ahead.x * 8, y: aim.y + 1.8, z: aim.z - ahead.z * 8 })),
      key(b, aim => ({ x: aim.x - ahead.x * 4, y: aim.y + 0.9, z: aim.z - ahead.z * 4 })),
      key(c, aim => ({ x: aim.x - ahead.x * 1.8, y: aim.y + 0.35, z: aim.z - ahead.z * 1.8 })),
    ];
  }
  return normalizeCameraKeys(keys);
}

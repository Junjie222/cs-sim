// Rotations for the camera code, as [x, y, z, w]. Angles are the editor's: { yaw, pitch, roll } in the camera's 'YXZ' order.

export const quatMul = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];
export const quatInverse = ([x, y, z, w]) => [-x, -y, -z, w];
export const quatDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
export const quatUnit = q => { const length = Math.hypot(...q) || 1; return q.map(value => value / length); };
/** The same rotation on the side of `near`, so a blend between the two takes the short way. */
export const quatBeside = (q, near) => quatDot(q, near) < 0 ? q.map(value => -value) : q;

export function quatFromAngles({ yaw = 0, pitch = 0, roll = 0 }) {
  const sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2), sp = Math.sin(pitch / 2), cp = Math.cos(pitch / 2), sr = Math.sin(roll / 2), cr = Math.cos(roll / 2);
  return [cy * sp * cr + sy * cp * sr, sy * cp * cr - cy * sp * sr, cy * cp * sr - sy * sp * cr, cy * cp * cr + sy * sp * sr];
}
/** Back to angles. Straight up or down the turn could be yaw or roll: it is called yaw there. */
export function anglesFromQuat([x, y, z, w]) {
  const up = Math.min(1, Math.max(-1, 2 * (x * w - y * z)));
  const pitch = Math.asin(up);
  if (Math.abs(up) > 0.9999999) return { yaw: Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z)), pitch, roll: 0 };
  return { yaw: Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)), pitch, roll: Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z)) };
}
export function quatRotate([qx, qy, qz, qw], [x, y, z]) {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx];
}
/** A rotation as an axis times its angle, and back. */
export function quatLog([x, y, z, w]) {
  const sine = Math.hypot(x, y, z);
  if (sine < 1e-12) return [0, 0, 0];
  const scale = 2 * Math.atan2(sine, w) / sine;
  return [x * scale, y * scale, z * scale];
}
export function quatExp([x, y, z]) {
  const angle = Math.hypot(x, y, z);
  if (angle < 1e-12) return [x / 2, y / 2, z / 2, 1];
  const scale = Math.sin(angle / 2) / angle;
  return [x * scale, y * scale, z * scale, Math.cos(angle / 2)];
}
export function slerp(a, b, u) {
  const near = quatBeside(b, a);
  const cosine = Math.min(1, quatDot(a, near));
  const angle = Math.acos(cosine);
  const sine = Math.sin(angle);
  const from = sine < 1e-6 ? 1 - u : Math.sin((1 - u) * angle) / sine;
  const to = sine < 1e-6 ? u : Math.sin(u * angle) / sine;
  return quatUnit(a.map((value, i) => value * from + near[i] * to));
}

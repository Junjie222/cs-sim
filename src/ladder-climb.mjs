// How a player moves on a ladder: climbing at the push into it, drifting along it, letting go at its foot.
const JUMP = 270 / 39.37007874; // m/s
const DRIFT = 0.2; // sideways share left while climbing
const EPS = 1e-9; // rounding must not decide between along and away, nor at exactly 45 degrees

// The push of the keys is split into a part into the ladder, which becomes height, and a part along it.
export function climb({ forward, strafe, yaw, pitch, nx, nz, speed, atFoot }) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw), level = forward * Math.cos(pitch);
  const px = strafe * cos - level * sin, pz = -strafe * sin - level * cos;
  const into = -(px * nx + pz * nz);
  let along = px * nz - pz * nx; // on the level tangent (nz, -nx)
  if (into > EPS && into + EPS >= Math.abs(along)) along *= DRIFT;
  const leaves = Boolean(atFoot) && into < -EPS;
  const out = leaves ? speed : 0;
  let y = leaves ? 0 : (into + forward * Math.sin(pitch)) * speed;
  if (atFoot) y = Math.max(0, y);
  along *= speed;
  // + 0 turns -0 into 0.
  return { x: along * nz + out * nx + 0, y: y + 0, z: out * nz - along * nx + 0, leaves };
}

export function pushOff(nx, nz) {
  return { x: nx * JUMP + 0, y: 0, z: nz * JUMP + 0 };
}

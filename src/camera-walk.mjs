// The free cam on foot: it stays at eye height over the ground, goes up steps and down drops and stops at walls, so a recorded flight
// looks like somebody with a camera. It only moves the camera; the player's own movement is movement.mjs.
export const WALK_EYE = 1.62;
const STEP = 0.55, REACH = 0.3, KNEE = 0.6, FALL_FAR = 40, FALL_SPEED = 7, CLIMB_RATE = 12;

/**
 * Moves `camera` for one step on foot. `before` is where it stood, `input` the fly keys ({ forward, right, fast, slow }), and
 * `clear(from, to)` how many metres of that line are free of the map. Looking has been done already. Answers whether it moved.
 */
export function walkStep(camera, before, input, dt, clear) {
  const seconds = Math.max(0, Math.min(0.1, dt || 0));
  let forward = input.forward || 0, right = input.right || 0;
  const length = Math.hypot(forward, right);
  if (length > 1) { forward /= length; right /= length; }
  const pace = (input.fast ? 2.6 : input.slow ? 0.3 : 1) * camera.speed * seconds;
  const dx = (-Math.sin(camera.yaw) * forward + Math.cos(camera.yaw) * right) * pace, dz = (-Math.cos(camera.yaw) * forward - Math.sin(camera.yaw) * right) * pace;
  // As far along one axis as the walls leave, at the knee and at the eyes: into a wall at an angle he slides along it.
  let { x, z } = before;
  const free = (by, axis) => {
    if (!by) return 0;
    const far = Math.abs(by) + REACH, way = Math.sign(by) * far;
    let left = far;
    for (const y of [before.y - WALK_EYE + KNEE, before.y]) left = Math.min(left, clear([x, y, z], axis === 'x' ? [x + way, y, z] : [x, y, z + way]));
    return Math.sign(by) * Math.max(0, Math.min(Math.abs(by), left - REACH));
  };
  x += free(dx, 'x');
  z += free(dz, 'z');
  // The ground is looked for from a step above the feet, so a ledge higher than that is a wall and not a stair.
  const top = before.y - WALK_EYE + STEP, down = clear([x, top, z], [x, top - FALL_FAR, z]);
  let { y } = before;
  if (down < FALL_FAR - 1e-3) {
    const eyes = top - down + WALK_EYE;
    y = eyes < y - 0.5 ? Math.max(eyes, y - FALL_SPEED * seconds) : y + (eyes - y) * (1 - Math.exp(-CLIMB_RATE * seconds));
    if (Math.abs(y - eyes) < 1e-3) y = eyes;
  }
  const moved = Math.hypot(x - before.x, y - before.y, z - before.z) > 1e-6;
  Object.assign(camera, { x, y, z });
  return moved;
}

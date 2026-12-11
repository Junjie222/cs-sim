// How friction and the push of running change the speed on the ground in one tick.
// Speeds are metres a second.
const UNIT = 0.0254;

const FULL_RUN = 250 * UNIT;
const WALK_SHARE = 0.52;
const WALK_FADE = 5 * UNIT;

/**
 * Friction of one tick on the ground. Changes `player.vx` and `player.vz` and returns how much more speed friction
 * wanted to take than there was. A player slower than `standsBelow` is left alone.
 */
export function slowOnGround(
  player,
  { friction, stopSpeed, crouchSpeed },
  { seconds, crouchBrake, competitive = false, standsBelow = 0 },
) {
  const speed = Math.hypot(player.vx, player.vz);
  if (speed === 0 || speed < standsBelow) return 0;

  const wanted = Math.max(speed, stopSpeed) * friction * seconds;
  let left = Math.max(0, speed - wanted);
  // Crouching while still running fast brakes harder, down to the crouching speed and no further.
  if (player.crouched && !competitive && left > crouchSpeed) {
    left = Math.max(crouchSpeed, left - crouchBrake * seconds);
  }

  const kept = left / speed;
  player.vx *= kept;
  player.vz *= kept;
  return Math.max(0, wanted - speed);
}

/**
 * How much speed one tick on the ground can add. `goal` is the wanted speed, `along` the present speed in that
 * direction, `gunSpeed` the run speed with the gun in the hands, `leftover` what `slowOnGround` returned this tick.
 */
export function runningPush({ goal, along, gunSpeed, acceleration, seconds, walking, leftover }) {
  const basis = Math.max(goal, FULL_RUN);
  const part = Math.min(1, gunSpeed / FULL_RUN);
  let push;
  if (walking) {
    // A heavy gun does not weaken the push here, it only lowers the walking speed near which the push fades out.
    const room = (part * basis * WALK_SHARE - Math.max(0, along)) / WALK_FADE;
    push = acceleration * Math.min(1, Math.max(0, room)) * basis * seconds;
  } else {
    push = acceleration * basis * part * seconds;
  }
  return Math.max(0, push - leftover);
}

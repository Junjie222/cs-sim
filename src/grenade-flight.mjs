// How a thrown grenade flies, bounces and comes to rest, and how it goes through panes.
// Lengths are metres, speeds metres a second, y is up. A grenade is placed by the lowest point of the small box around it.
const UNIT = 0.0254;

const HOLD_SECONDS = 0.18;
const EXTRA_ANGLE = Math.PI / 18;
const STRAIGHT_UP = Math.PI / 2;
const BELOW_EYE = 2 * UNIT;
const REACH = 22 * UNIT;
const PULL_BACK = 6 * UNIT;
const FULL_THROW = 675;
const PLAYER_SHARE = 1.25;

const STEP = 1 / 64;
const HALF_BOX = 2 * UNIT;
const FALL_PER_STEP = 320 * UNIT * STEP;
const TOP_SPEED = 3500 * UNIT;

const KEPT_BY_BOUNCE = 0.45;
const TOO_SLOW = 0.1 * UNIT;
const REST_SPEED = 20 * UNIT;
const LIVELY_SPEED = Math.sqrt(96000) * UNIT;
const STEEP = 0.5;

const TOUCH_DAMAGE = 10;
const TOUCH_KIND = 'club';
const KEPT_BY_BREAK = 0.4;
const MOST_BREAKS = 8;

// The way being looked at right now. One object for all grenades, so that the way itself is not made anew at every step.
const leg = { x: 0, y: 0, z: 0 };

const between = (value, low, high) => Math.min(high, Math.max(low, value));

const afterBounce = (speed) => (Math.abs(speed) < TOO_SLOW ? 0 : speed * KEPT_BY_BOUNCE);

function scaleSpeed(grenade, factor) {
  grenade.vx *= factor;
  grenade.vy *= factor;
  grenade.vz *= factor;
}

/** Goes along `leg` as far as it is free and returns what was hit. The trace may shorten `leg` and slow the grenade. */
function travel(grenade, trace) {
  const hit = trace(grenade, leg, HALF_BOX);
  const share = hit ? hit.time : 1;
  grenade.x += leg.x * share;
  grenade.y += leg.y * share;
  grenade.z += leg.z * share;
  return hit;
}

/** Turns the grenade round at a surface and takes the speed the bounce costs. */
function bounce(grenade, axis) {
  if (axis === 'x') grenade.vx = -grenade.vx;
  else if (axis === 'y') grenade.vy = -grenade.vy;
  else grenade.vz = -grenade.vz;
  grenade.vx = afterBounce(grenade.vx);
  grenade.vy = afterBounce(grenade.vy);
  grenade.vz = afterBounce(grenade.vz);
}

/** What a floor does after the bounce: a slow grenade stays there, a fast one going up steeply is calmed down. */
function meetFloor(grenade) {
  grenade.touchedFloor = true;
  const speed = Math.hypot(grenade.vx, grenade.vy, grenade.vz);
  if (speed < REST_SPEED) {
    grenade.vx = 0;
    grenade.vy = 0;
    grenade.vz = 0;
    grenade.restedAt = grenade.age;
    return;
  }
  const rise = grenade.vy / speed;
  if (speed > LIVELY_SPEED && rise > STEEP) scaleSpeed(grenade, 1.5 - rise);
}

function step(grenade, trace) {
  const rising = grenade.vy;
  const falling = rising - FALL_PER_STEP;
  // The way is worked out before the speeds are limited: the limit does not shorten it.
  leg.x = grenade.vx * STEP;
  leg.y = (rising + falling) * 0.5 * STEP;
  leg.z = grenade.vz * STEP;
  // The new speeds have to be in place before the trace, because breaking glass takes from them.
  grenade.vx = between(grenade.vx, -TOP_SPEED, TOP_SPEED);
  grenade.vy = between(falling, -TOP_SPEED, TOP_SPEED);
  grenade.vz = between(grenade.vz, -TOP_SPEED, TOP_SPEED);

  const hit = travel(grenade, trace);
  if (!hit) return;

  bounce(grenade, hit.axis);
  if (hit.axis === 'y' && hit.normal > 0) meetFloor(grenade);
  if (isResting(grenade)) return;

  // What is left of the step is flown with the speed after the bounce. A second surface only stops it for now.
  const rest = (1 - hit.time) * STEP;
  leg.x = grenade.vx * rest;
  leg.y = grenade.vy * rest;
  leg.z = grenade.vz * rest;
  travel(grenade, trace);
}

function isResting(grenade) {
  return grenade.restedAt !== undefined;
}

/**
 * A new grenade as it leaves the hand of `player`. `trace(place, move, half)` gives null for a free way or `{ time }`,
 * the free share of it. `strength` goes from 0 (dropped) to 1 (full throw).
 */
export function launchGrenade({ id, slot, player, eyeY, aim, trace, strength = 1 }) {
  // Thrown a little above the view. The extra angle fades out towards straight up and straight down.
  const angle = aim.pitch + EXTRA_ANGLE * (1 - Math.abs(aim.pitch) / STRAIGHT_UP);
  const forwardX = -Math.sin(aim.yaw) * Math.cos(angle);
  const forwardY = Math.sin(angle);
  const forwardZ = -Math.cos(aim.yaw) * Math.cos(angle);

  const startX = player.x;
  const startY = eyeY - BELOW_EYE;
  const startZ = player.z;
  const hit = trace(
    { x: startX, y: startY, z: startZ },
    { x: forwardX * REACH, y: forwardY * REACH, z: forwardZ * REACH },
    HALF_BOX,
  );
  // Below 0 with a wall right in front: the grenade then starts behind the hand and not inside the wall.
  const ahead = REACH * (hit ? hit.time : 1) - PULL_BACK;
  const speed = FULL_THROW * (0.3 + 0.7 * between(strength, 0, 1)) * UNIT;

  return {
    id,
    slot,
    age: -HOLD_SECONDS,
    tickCarry: 0,
    x: startX + forwardX * ahead,
    y: startY + forwardY * ahead,
    z: startZ + forwardZ * ahead,
    vx: forwardX * speed + PLAYER_SHARE * player.vx,
    vy: forwardY * speed + PLAYER_SHARE * player.vy,
    vz: forwardZ * speed + PLAYER_SHARE * player.vz,
  };
}

/**
 * Moves `grenade` on by `seconds`, changing it. It flies in fixed steps; time that does not fill a step is kept for the
 * next call. `touchedFloor` is set at the first floor, `restedAt` is the age at which it came to lie still.
 * `trace(grenade, move, half)` may change the speeds of the grenade and the numbers of `move`. `move` is used again
 * for the next look, so a trace must not keep it.
 */
export function flyGrenade(grenade, seconds, trace) {
  const inHand = grenade.age < 0;
  grenade.age += seconds;
  if (inHand || isResting(grenade)) return;

  grenade.tickCarry += seconds;
  while (grenade.tickCarry >= STEP && !isResting(grenade)) {
    grenade.tickCarry -= STEP;
    step(grenade, trace);
  }
}

/**
 * Looks at a way and lets the grenade go through what breaks, for less speed. `find()` gives the first thing in the way
 * with `move` and `grenade.passed` as they are when it is called. `breaks` is true for a real grenade; one that is only
 * worked out ahead leaves things standing and remembers their ids in `grenade.passed`.
 */
export function traceThroughPanes(find, props, grenade, move, breaks) {
  let hit = find();
  for (let broken = 0; hit && broken < MOST_BREAKS; broken += 1) {
    const prop = props?.owner?.(hit.solid);
    if (!prop) return hit;

    const gone = breaks ? props.strike(prop, TOUCH_DAMAGE, TOUCH_KIND) : props.breaksAt(prop, TOUCH_DAMAGE, TOUCH_KIND);
    if (!gone) return hit;

    if (!breaks) {
      grenade.passed ??= new Set();
      grenade.passed.add(prop.def.id);
    }
    scaleSpeed(grenade, KEPT_BY_BREAK);
    move.x *= KEPT_BY_BREAK;
    move.y *= KEPT_BY_BREAK;
    move.z *= KEPT_BY_BREAK;
    hit = find();
  }
  return hit;
}

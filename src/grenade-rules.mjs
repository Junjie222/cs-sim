import { SOURCE_UNITS_PER_METER } from './movement.mjs';
import { seeded, solidsIn, segmentInBox, floorUnder, wallBetween } from './grenade-tools.mjs';

// What grenades do: when they go off, what blasts, flashes and fires do, how decoys fire and how much smoke hides.

// Lengths are metres, points are [x, y, z] and y is up. Yaw 0 looks along -z, a pitch above 0 looks up.
const units = count => count / SOURCE_UNITS_PER_METER;

// ---- Fuses ----

const FUSE_STEP = 1 / 64;
const BANG_STEP = 104;
const FIRE_AIR_STEP = 128;
const FIRE_REST_SECONDS = 0.5;
const REST_FIRST_STEP = 96;
const REST_EVERY_STEPS = 13;
const REST_SPEED = units(0.1);

/** Whether a grenade ('he', 'flash', 'smoke', 'fire' or 'decoy') goes off at its present age. */
export function fuseIsOver(kind, grenade) {
  const { age, restedAt } = grenade;
  if (age < 0) return false;
  // The small extra keeps an age that is a hair below a whole step from counting as the step before.
  const step = Math.floor(age / FUSE_STEP + 1e-6);
  const rested = restedAt !== undefined;
  switch (kind) {
    case 'he':
    case 'flash':
      return step >= BANG_STEP;
    case 'fire':
      return Boolean(grenade.touchedFloor) || step >= FIRE_AIR_STEP || (rested && age - restedAt > FIRE_REST_SECONDS);
    default:
      // Smokes and decoys only look now and then whether they lie still.
      if (step < REST_FIRST_STEP || (step - REST_FIRST_STEP) % REST_EVERY_STEPS !== 0) return false;
      return rested || Math.hypot(grenade.vx, grenade.vy, grenade.vz) <= REST_SPEED;
  }
}

// ---- HE ----

/** How far an HE does damage. */
export const HE_RADIUS = units(350);

const HE_DAMAGE = 99;
const HE_SPREAD = HE_RADIUS / 3;
const EYE_STANDING = units(64);
const EYE_CROUCHED = units(46);
const HEAD_TOP = units(72);
const FEET_LIFT = 0.02;
const SHOULDER = units(16);

/** Damage of an HE at a distance, before cover and armour. */
export function blastDamage(distance) {
  if (distance >= HE_RADIUS) return 0;
  return HE_DAMAGE * Math.exp(-(distance * distance) / (2 * HE_SPREAD * HE_SPREAD));
}

/** How much of an actor a blast can see, 0 to 1. */
function shareInSight(from, actor, eyeHeight, clear) {
  const { x, y, z, yaw = 0 } = actor;
  const eye = y + eyeHeight;
  const sideX = Math.cos(yaw) * SHOULDER, sideZ = -Math.sin(yaw) * SHOULDER;
  let share = 0;
  if (clear(from, [x, eye, z])) share += 0.4;
  if (clear(from, [x, y + HEAD_TOP, z])) share += 0.2;
  if (clear(from, [x, y + FEET_LIFT, z])) share += 0.2;
  if (clear(from, [x - sideX, eye, z - sideZ])) share += 0.1;
  if (clear(from, [x + sideX, eye, z + sideZ])) share += 0.1;
  return share;
}

/**
 * Whole points of health and armour an HE at `from` takes from an actor. `clear(a, b)` says whether nothing stands between two
 * points, `roll` (0 to 1) picks the height on the body the distance is measured to.
 */
export function blastHit(from, actor, clear, roll = 0.5) {
  const { x, y, z, eyeY, armor } = actor;
  const hasEye = eyeY !== undefined;
  const eyeHeight = hasEye ? eyeY - y : actor.crouched ? EYE_CROUCHED : EYE_STANDING;
  const share = shareInSight(from, actor, eyeHeight, clear);
  if (share === 0) return { health: 0, armor: 0 };

  const bodyY = y + eyeHeight * (0.7 + 0.3 * roll);
  const damage = blastDamage(Math.hypot(x - from[0], bodyY - from[1], z - from[2])) * share;
  if (!(armor > 0)) return { health: Math.floor(damage), armor: 0 };

  let health = damage * 0.6;
  let vest = (damage - health) * 0.5;
  if (armor < vest) {
    // A vest that is used up stops no more than two points of damage for each of its own.
    vest = armor;
    health = damage - armor * 2;
  }
  return { health: Math.floor(health), armor: Math.floor(vest) };
}

// ---- Flash ----

const FLASH_REACH = units(3000);
const FLASH_STRENGTH = 3;
const DETOUR_SHARE = 0.167;
const DETOUR_ABOVE = units(50);
const DETOUR_SIDE = units(75);
const DETOUR_SIDE_UP = units(10);
const WHITE_CLEARING = 3;

/** Full times by how much one looks at the flash, from straight at it to away from it. */
const FLASH_TIMES = [
  { facing: 0.6, fade: 2.5, hold: 1.25 },
  { facing: 0.3, fade: 1.75, hold: 0.8 },
  { facing: -0.2, fade: 1, hold: 0.5 },
  { facing: -Infinity, fade: 0.5, hold: 0.25 },
];

/** How much of a flash gets to an eye: all of it in sight, else a part for each way around what is between. */
function flashShare(from, eye, dx, dz, clear) {
  if (clear(from, eye)) return 1;
  const [x, y, z] = from;
  const flat = Math.max(Math.hypot(dx, dz), 1e-6);
  const sideX = dz / flat * DETOUR_SIDE, sideZ = -dx / flat * DETOUR_SIDE;
  const detours = [
    [x, y + DETOUR_ABOVE, z],
    [x + sideX, y + DETOUR_SIDE_UP, z + sideZ],
    [x - sideX, y + DETOUR_SIDE_UP, z - sideZ],
  ];
  let share = 0;
  for (const detour of detours) {
    if (clear(from, detour) && clear(detour, eye)) share += DETOUR_SHARE;
  }
  return share;
}

/** What a flash at `from` does to an eye: seconds of `hold` (all white) and `fade`, or null if it does nothing. */
export function flashHit(from, eye, yaw, pitch, clear) {
  const dx = from[0] - eye[0], dy = from[1] - eye[1], dz = from[2] - eye[2];
  const distance = Math.hypot(dx, dy, dz);
  const strength = FLASH_STRENGTH * (1 - distance / FLASH_REACH);
  if (!(strength > 0)) return null;
  const share = flashShare(from, eye, dx, dz, clear);
  if (share === 0) return null;

  let facing = 1;
  if (distance >= 1e-6) {
    const level = Math.cos(pitch);
    facing = (dx * -Math.sin(yaw) * level + dy * Math.sin(pitch) + dz * -Math.cos(yaw) * level) / distance;
  }
  const full = FLASH_TIMES.find(times => facing >= times.facing) ?? FLASH_TIMES.at(-1);
  return { hold: strength * share * full.hold, fade: strength * share * full.fade };
}

/** Seconds a bot is blind after a flash. */
export function blindSeconds({ hold, fade }) {
  return hold + fade / 2;
}

/** Seconds the screen shows a flash. */
export function whiteSeconds({ fade }) {
  return fade / 1.4;
}

/** How white the screen is `age` seconds after a flash, 0 to 1. */
export function whiteness(blind, age) {
  const total = whiteSeconds(blind);
  if (age < 0 || age >= total) return 0;
  const share = Math.min(1, (total - age) / Math.min(WHITE_CLEARING, total));
  return share * share * (3 - 2 * share);
}

// ---- Fire ----

/** How far from its middle a fire spreads. */
export const FIRE_RADIUS = units(150);
/** Seconds between two burns. */
export const FIRE_TICK = 0.2;
/** How far one flame reaches. */
export const FLAME_REACH = units(42);

const BURN_PER_SECOND = 40;
const BURN_GROWS_SECONDS = 2;
const FLAMES_MOST = 16;
const FIRST_TRIES = 7;
const LATER_TRIES = 4;
const FLAME_GAP = FLAME_REACH * 0.62;
const FLAME_STOREY = 1.5;
const FLAME_CLIMB = units(20);
const FLAME_DROP = units(64);

/** Damage of one burn in a fire of this age. */
export function burnDamage(age) {
  const share = Math.min(1, Math.max(0, age / BURN_GROWS_SECONDS));
  return BURN_PER_SECOND * FIRE_TICK * share;
}

/** Whether a flame near this height already burns at a place. */
function placeIsBurning(flames, x, height, z) {
  for (const flame of flames) {
    if (Math.abs(flame.y - height) < FLAME_STOREY && Math.hypot(flame.x - x, flame.z - z) < FLAME_GAP) return true;
  }
  return false;
}

/** The floor a flame can step to at x, z, or null if there is none or a wall is in the way. */
function floorForStep(map, flame, x, z, step) {
  const boxes = solidsIn(map, (flame.x + x) / 2, (flame.z + z) / 2, step / 2 + 0.01,
    flame.y - FLAME_DROP, flame.y + 2 * FLAME_CLIMB + 0.05);
  const floor = floorUnder(boxes, x, flame.y, z, FLAME_CLIMB, FLAME_DROP);
  if (floor === null) return null;
  // Looked at a little above the higher of the two floors, so that a stair or a kerb is no wall.
  const over = Math.max(flame.y, floor) + FLAME_CLIMB + 0.05;
  return wallBetween(boxes, [flame.x, over, flame.z], [x, over, z]) ? null : floor;
}

/** The flames of a fire that starts at a place, each with the second it is `born`. The same seed gives the same fire. */
export function spreadFire(map, { x, y, z, seed }) {
  const ground = floorUnder(solidsIn(map, x, z, 0.01, y - 1.3, y + 0.3), x, y, z, 0.3, 1.3) ?? y;
  const flames = [{ x, y: ground, z, born: 0, size: 1, angle: null, depth: 0 }];

  // The list grows while it is gone through: new flames get their turn after the older ones.
  for (let at = 0; at < flames.length; at++) {
    const flame = flames[at];
    const tries = at === 0 ? FIRST_TRIES : LATER_TRIES;
    for (let n = 0; n < tries; n++) {
      const turn = seeded(seed, at, n, 1);
      // The first flame lights all around it, the others go on outwards.
      const angle = at === 0 ? (n + turn * 0.7) / FIRST_TRIES * 2 * Math.PI : flame.angle + (turn - 0.5) * Math.PI / 1.4;
      const step = FLAME_REACH * (0.85 + 0.3 * seeded(seed, at, n, 2));
      const newX = flame.x + Math.sin(angle) * step, newZ = flame.z + Math.cos(angle) * step;
      const distance = Math.hypot(newX - x, newZ - z);
      if (distance > FIRE_RADIUS || placeIsBurning(flames, newX, flame.y, newZ)) continue;
      const floor = floorForStep(map, flame, newX, newZ, step);
      if (floor === null) continue;

      flames.push({
        x: newX,
        y: floor,
        z: newZ,
        born: flame.born + 0.12 + 0.3 * seeded(seed, at, n, 3) * (1 + flame.depth * 0.5),
        size: 1 - 0.45 * distance / FIRE_RADIUS,
        angle,
        depth: flame.depth + 1,
      });
      if (flames.length >= FLAMES_MOST) return flames;
    }
  }
  return flames;
}

// ---- Decoy ----

/** Seconds a decoy lasts. */
export const DECOY_LIFE = 15;

const DECOY_QUIET_FROM = DECOY_LIFE - 0.2;

/** Shots in a burst, and seconds between two shots on top of what the gun itself needs. */
const DECOY_BURSTS = {
  Pistol: { low: 1, high: 3, pause: 0.3 },
  SMG: { low: 1, high: 5, pause: 0 },
  Rifle: { low: 1, high: 3, pause: 0 },
  Shotgun: { low: 1, high: 3, pause: 0 },
  Sniper: { low: 1, high: 3, pause: 0.5 },
  Heavy: { low: 6, high: 20, pause: 0 },
};

/** The seconds after its start at which a decoy fires, for the gun it imitates (a pistol if there is none). */
export function decoyShots(seed, gun) {
  const { low, high, pause } = DECOY_BURSTS[gun?.category] ?? DECOY_BURSTS.Pistol;
  const between = Math.max(0.05, gun?.interval ?? 0.15) + pause;
  const times = [];
  let time = 0.1;
  for (let burst = 0; time < DECOY_QUIET_FROM; burst++) {
    const shots = low + Math.floor(seeded(seed, burst, 1) * (high - low + 1));
    for (let shot = 0; shot < shots && time < DECOY_QUIET_FROM; shot++) {
      times.push(time);
      time += between;
    }
    time += 0.5 + 3.5 * seeded(seed, burst, 2);
  }
  return times;
}

// ---- Shaking the camera ----

const SHAKE_SECONDS = 1;
const SHAKE_REACH = units(750);
const SHAKE_SIZE = units(25);
const JOLTS_PER_SECOND = 28;

/**
 * Adds to `shake` (x, y, z in metres, roll in radians) what one HE does to a camera `distance` metres away, `age` seconds after
 * it went off. False, and nothing added, if it does not reach the camera at that time.
 */
export function addBlastShake(shake, seed, age, distance) {
  if (age < 0 || age >= SHAKE_SECONDS || !(distance < SHAKE_REACH)) return false;
  const near = 1 - distance / SHAKE_REACH, left = 1 - age;
  const jolts = age * JOLTS_PER_SECOND;
  const jolt = Math.floor(jolts);
  const swing = Math.sin((jolts - jolt) * Math.PI);
  const size = SHAKE_SIZE * near * near * left * left * swing * 0.16;
  shake.x += (seeded(seed, jolt, 1) - 0.5) * 2 * size;
  shake.y += (seeded(seed, jolt, 2) - 0.5) * 2 * size;
  shake.z += (seeded(seed, jolt, 3) - 0.5) * 2 * size;
  shake.roll += (seeded(seed, jolt, 4) - 0.5) * size * 0.5;
  return true;
}

// ---- Strength of a throw ----

const STRENGTH_PER_SECOND = 1.3;

/** The strength of a throw after moving towards the wanted one for some seconds. */
export function followStrength(strength, wanted, seconds) {
  const most = STRENGTH_PER_SECOND * seconds;
  return strength + Math.max(-most, Math.min(most, wanted - strength));
}

// ---- Smoke in the way ----

/**
 * Metres of thick smoke on the line between two points. `bounds` is the box around the cloud, `thickAt` says whether there is
 * thick smoke at a point, `isHole` (or null) whether it is torn open there. Above `enough` metres it stops counting.
 */
export function smokeOnLine(fill, from, to, age, isHole, { bounds, thickAt, life, enough = Infinity }) {
  if (age <= 0 || age >= life) return 0;
  const inside = segmentInBox(from, to, bounds.low, bounds.high);
  if (!inside) return 0;

  const start = inside[0], part = inside[1] - start;
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const length = Math.hypot(dx, dy, dz) * part;
  const pieces = Math.max(1, Math.ceil(length / (fill.cell / 2)));
  const piece = length / pieces;
  let sum = 0;
  for (let n = 0; n < pieces; n++) {
    const share = start + part * (n + 0.5) / pieces;
    const x = from[0] + dx * share, y = from[1] + dy * share, z = from[2] + dz * share;
    if (!thickAt(fill, x, y, z, age) || (isHole && isHole(x, y, z))) continue;
    sum += piece;
    if (sum > enough) return sum;
  }
  return sum;
}

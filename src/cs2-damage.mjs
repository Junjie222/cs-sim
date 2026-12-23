// What a hit does: damage over distance, armour, the knife, the slowdown of a hit player and shots through walls.
import { CS2_WEAPON_DATA } from './cs2-weapon-data.mjs';
import { SOURCE_UNITS_PER_METER } from './movement.mjs';

const metresOf = (units) => units / SOURCE_UNITS_PER_METER;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The share of its damage a bullet keeps after a flight of `metres`: `modifier` once for every 500 units. */
export function rangeFalloff(modifier, metres) {
  return Math.pow(modifier, metres * SOURCE_UNITS_PER_METER / 500);
}

// ---- Armour ----

/** Splits damage to a covered place: `health` is what comes through, `loss` what the vest pays, both with fractions. */
export function throughArmor(damage, armorRatio, armor) {
  const through = damage * armorRatio * 0.5;
  const price = Math.max(0, (damage - through) * 0.5);
  // A vest too worn for the whole price gives its last points, and each point holds back two of damage.
  if (price > armor) return { health: damage - armor * 2, loss: armor };
  return { health: through, loss: price };
}

function isCovered(zone, armor, helmet) {
  if (!(armor > 0) || zone === 'leg') return false;
  return zone !== 'head' || Boolean(helmet);
}

/** Whole health points a hit in `zone` takes (at least 1), and what it costs the vest (with fractions). */
export function hitDamage(damage, zone, armorRatio, { armor = 0, helmet = false } = {}) {
  const result = isCovered(zone, armor, helmet) ? throughArmor(damage, armorRatio, armor) : { health: damage, loss: 0 };
  result.health = Math.max(1, Math.floor(result.health));
  return result;
}

/** The older, rounding way, for bots and for weapons without a row in the table. Only for a covered place with armour left. */
export function plainHitDamage(damage, armorRatio, armor) {
  const through = Math.round(damage * armorRatio * 0.5);
  const price = Math.max(0, damage - through) / 2;
  if (armor >= price) return { health: through, loss: price };
  return { health: Math.max(0, Math.round(damage - 2 * armor)), loss: armor };
}

// ---- The knife ----

/** Damage, reach (metres) and the wait until the next attack (seconds) for both ways to use the knife. */
export const CS2_KNIFE = Object.freeze({
  slash: Object.freeze({ first: 40, repeat: 25, back: 90, range: metresOf(48), miss: 0.4, hit: 0.5 }),
  stab: Object.freeze({ first: 65, repeat: 65, back: 180, range: metresOf(32), miss: 1, hit: 1.1 }),
});

/** A slash that comes less than this many seconds after the knife was ready again counts as repeated. */
export const KNIFE_REPEAT_SECONDS = 0.4;

const BODY_HALF_WIDTH = metresOf(16);
const SWEPT_HALF_WIDTH = metresOf(32);
const SWEPT_EXTRA_HEIGHT = metresOf(18);
const STANDING_HEIGHT = metresOf(72);
const CROUCHED_HEIGHT = metresOf(54);

/** Lowest and highest corner of the box a knife can hit. `swept` gives the larger box of the forgiving second try. */
export function knifeBounds(actor, swept = false) {
  const { x, y, z } = actor;
  const side = swept ? SWEPT_HALF_WIDTH : BODY_HALF_WIDTH;
  const extra = swept ? SWEPT_EXTRA_HEIGHT : 0;
  const height = actor.crouched ? CROUCHED_HEIGHT : STANDING_HEIGHT;
  return [
    [x - side, y - extra, z - side],
    [x + side, y + height + extra, z + side],
  ];
}

const BACKSTAB_MIN_DOT = 0.475;

/** Whether the attacker stands behind the target. Height does not matter. */
export function isBackstab(attacker, target) {
  const dx = target.x - attacker.x;
  const dz = target.z - attacker.z;
  const distance = Math.hypot(dx, dz);
  // Two players in the same spot have no direction between them.
  if (distance < 1e-6) return false;
  const yaw = target.yaw ?? 0;
  const along = dx * -Math.sin(yaw) + dz * -Math.cos(yaw);
  return along / distance > BACKSTAB_MIN_DOT;
}

// ---- Slowed by a hit ----

const FULL_RUN_SPEED = 250;
const TAG_RECOVERY_PER_SECOND = 0.4;

/**
 * The slowdown after one more hit, as a new object. `velocity` is the share of the normal speed that is left,
 * `stack` the memory of earlier hits, `victimSpeed` the run speed (units a second) with the victim's own gun.
 */
export function applyTagging({ velocity = 1, stack = 1 }, weaponName, victimSpeed) {
  const row = CS2_WEAPON_DATA[weaponName];
  const large = row?.flinchLarge > 0 ? row.flinchLarge : 0.5;
  const small = row?.flinchSmall > 0 ? row.flinchSmall : 0.45;
  const memory = Math.min(stack, clamp(large - small * (1 - stack), 0, large));

  // Negative for a victim with a heavy gun, who is slowed more.
  const speedGap = victimSpeed - FULL_RUN_SPEED;
  const share = Math.max(0.2, 0.88 + speedGap * (0.8 / 130)) * memory;
  const floor = Math.max(0.2, 0.28 + Math.min(0, speedGap) * (0.3 / 170));

  const slowed = floor > share ? floor : Math.min(share, Math.max(large, 0.65));
  return { velocity: Math.min(velocity, slowed), stack: memory };
}

/** Lets a slowdown wear off for `seconds`. Changes and returns `tag`. */
export function recoverTagging(tag, seconds) {
  const gain = TAG_RECOVERY_PER_SECOND * seconds;
  if (tag.velocity < 1) tag.velocity = Math.min(1, tag.velocity + gain);
  if (tag.stack < 1) tag.stack = Math.min(1, tag.stack + gain);
  return tag;
}

// ---- Through walls ----

/** How easily a bullet passes a surface: near 1 is easy, near 0 is hard. */
export const SURFACE_PENETRATION = Object.freeze({
  default: 0.5, concrete: 0.5, brick: 0.47, rock: 0.5, asphalt: 0.55, plaster: 0.7, sheetrock: 0.85,
  tile: 0.7, porcelain: 0.95, pottery: 0.95,
  metal: 0.4, solidmetal: 0.27, metalbox: 0.5, metalvent: 0.6, metalpanel: 0.5, metalbarrel: 0.01, grate: 0.95,
  wood: 0.9, plank: 0.85, densewood: 0.5, glass: 0.99, cardboard: 0.95, plastic: 0.75,
  carpet: 0.75, upholstery: 0.75, rubber: 0.85,
  dirt: 0.6, mud: 0.6, grass: 0.6, sand: 0.3, gravel: 0.4, snow: 0.85, water: 0.3, foliage: 0.95,
  computer: 0.4, flesh: 0.9,
});

const UNLISTED_SURFACE = 0.5;
const MAX_WALL_METRES = metresOf(90);

const isThinCover = (surface) => surface === 'glass' || surface === 'grate';

function wallSoftness(entry, exit) {
  if (isThinCover(entry)) return 3;
  if (entry === exit) {
    // Things of these materials are mostly hollow, so there is less in the way than the thickness says.
    if (entry === 'wood' || entry === 'plank' || entry === 'cardboard') return 3;
    if (entry === 'plastic') return 2;
  }
  return ((SURFACE_PENETRATION[entry] ?? UNLISTED_SURFACE) + (SURFACE_PENETRATION[exit] ?? UNLISTED_SURFACE)) / 2;
}

/** The damage left behind a wall of `thickness` metres, 0 if the bullet stays in it. `power` is the weapon's `penetration`. */
export function damageThroughSurface(damage, power, thickness, entry = 'default', exit = entry) {
  const units = thickness * SOURCE_UNITS_PER_METER;
  if (!(power > 0) || thickness > MAX_WALL_METRES) return 0;
  const softness = wallSoftness(entry, exit);
  const share = isThinCover(entry) ? 0.05 : 0.16;
  const left = damage - damage * share - 11.25 / (power * softness) - units * units / (24 * softness);
  return left >= 1 ? left : 0;
}

const MAX_PASSED = 4;
const MIN_WALL_METRES = 0.02;
const BODY_METRES = metresOf(10);

/**
 * One bullet of weapon `name` on its way, asked about walls and players in the order they lie on its path.
 * `surfaceAt(distance)` gives `{ surface, thickness }` of the drawn wall there or null; `slack` is how much thicker
 * the walls it is asked about are than the real ones. All lengths are metres.
 */
export function bulletFlight(name, damage, range, surfaceAt, slack = 0) {
  const { rangeModifier, penetration } = CS2_WEAPON_DATA[name];
  const answers = new Map();
  let remaining = damage;
  let counted = 0;
  let reach = range;
  let passed = 0;

  const damageAt = (distance) => (distance > counted ? remaining * rangeFalloff(rangeModifier, distance - counted) : remaining);

  const canPass = (distance) => distance <= reach && passed < MAX_PASSED;

  // Takes the way up to `distance` off the damage, then what the thing standing there costs.
  const pass = (distance, thickness, entry, exit) => {
    remaining = damageThroughSurface(damageAt(distance), penetration, thickness, entry, exit);
    counted = Math.max(counted, distance);
    passed += 1;
    return remaining > 0;
  };

  return {
    /** Whether the bullet comes out of the wall `{ enter, exit }`. The same object always gets the same answer. */
    wall(span) {
      const known = answers.get(span);
      if (known !== undefined) return known;
      const { enter, exit } = span;
      if (!canPass(enter)) return false;

      const front = surfaceAt(enter);
      const back = surfaceAt(exit);
      const entrySurface = front?.surface ?? 'default';
      const exitSurface = back?.surface ?? entrySurface;
      let thickness = Math.max(MIN_WALL_METRES, exit - enter - slack);
      if (front?.thickness >= MIN_WALL_METRES) thickness = Math.min(thickness, front.thickness);

      const comesOut = pass(enter, thickness, entrySurface, exitSurface);
      // The way inside the wall is paid for already, and half of what is left of the reach behind it goes too.
      counted = exit;
      reach = (exit + reach) / 2;
      answers.set(span, comesOut);
      return comesOut;
    },

    /** The damage the bullet would do at `distance`, 0 where it does not get to. */
    at(distance) {
      return distance > reach ? 0 : damageAt(distance);
    },

    /** The bullet hit a player at `distance`: whether it flies on behind them. */
    body(distance) {
      return canPass(distance) && pass(distance, BODY_METRES, 'flesh', 'flesh');
    },
  };
}

// The drops of blood that fly on beside a bullet.
/** Metres in a unit. */
export const UNIT = 0.0254;

/** How far a drop flies, in metres, when its way is exactly 1 long. */
const REACH = 172 * UNIT;
const SLANT_TURN_DEGREES = 20;
const RADIANS_PER_DEGREE = Math.PI / 180;

const LIGHT = Object.freeze({ count: 1, spread: 0.1 });
const MEDIUM = Object.freeze({ count: 2, spread: 0.2 });
const HEAVY = Object.freeze({ count: 4, spread: 0.3 });

/** How a wound bleeds: the number of drops and how far they stray from the bullet's line. The objects are shared. */
export function dropsOf(damage) {
  if (damage < 10) return LIGHT;
  return damage < 25 ? MEDIUM : HEAVY;
}

/** A random number from -1 up to 1. */
function eitherWay(random) {
  return random() * 2 - 1;
}

/**
 * One drop that flies on along the bullet's direction `vector` ([x, y, z]), a little off its line.
 * `pictures` are `{ tile, size, variance }`. Returns the drop's `direction` (length 1), its `reach` in metres, the
 * `tile` and `size` of its picture, and two turns in radians: `turn` for a hit at a slant, `anyTurn` for a straight one.
 */
export function throwDrop(vector, spread, random, pictures) {
  // Always seven random numbers in the same order, so that one drop never changes the ones after it.
  const x = vector[0] + eitherWay(random) * spread;
  const y = vector[1] + eitherWay(random) * spread;
  const z = vector[2] + eitherWay(random) * spread;
  const picture = pictures[Math.floor(random() * pictures.length)];
  const size = picture.size + eitherWay(random) * picture.variance;
  const turn = eitherWay(random) * SLANT_TURN_DEGREES * RADIANS_PER_DEGREE;
  const anyTurn = random() * Math.PI * 2;

  const length = Math.hypot(x, y, z);
  const shrink = 1 / (length || 1);
  return {
    direction: [x * shrink, y * shrink, z * shrink],
    // A drop thrown further off the line has a longer way and so flies further.
    reach: REACH * length,
    tile: picture.tile,
    size,
    turn,
    anyTurn,
  };
}

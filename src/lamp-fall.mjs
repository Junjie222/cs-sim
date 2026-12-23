// How much of a lamp's light is left at a place. A lamp is a list of numbers:
//   0-2 place, 3-5 colour, 6 constant, 7 linear, 8 quadratic, 9 radius   every lamp
//   10-12 the direction it faces                                         glowing surfaces and spots
//   13 cosine of the inner cone, 14 of the outer cone, 15 exponent       spots
// Its length tells which kind it is.
const SURFACE_LENGTH = 13;
const SPOT_LENGTH = 16;

// Keeps a spot whose two cones are the same from dividing by 0.
const THINNEST_RIM = 1e-6;

// How far a spot has faded in, from 0 at the outer cone to 1 at the inner one.
function coneShare(lamp, along) {
  const outer = lamp[14];
  const exponent = lamp[15];
  const cone = Math.min((along - outer) / Math.max(lamp[13] - outer, THINNEST_RIM), 1);
  // An exponent of 0 means that none was set, not that the whole cone is equally bright.
  return exponent === 0 || exponent === 1 ? cone : cone ** exponent;
}

/**
 * The share of a lamp's light at `far` units from it, in the direction (dx, dy, dz) seen from the lamp, length 1.
 */
export function lampFalloff(lamp, dx, dy, dz, far) {
  const radius = lamp[9];
  if (radius > 0 && far > radius) return 0;

  const bottom = lamp[6] + lamp[7] * far + lamp[8] * far * far;
  if (!(bottom > 0)) return 0;
  if (lamp.length < SURFACE_LENGTH) return 1 / bottom;

  const along = dx * lamp[10] + dy * lamp[11] + dz * lamp[12];
  if (lamp.length < SPOT_LENGTH) return Math.max(0, along) / bottom;

  // `along` is not held at 0 here: a spot wider than a right angle keeps its values below 0.
  if (along <= lamp[14]) return 0;
  return along * coneShare(lamp, along) / bottom;
}

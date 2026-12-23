// The path between two recorded ticks. A take holds 128 places a second; drawn with straight lines between them, the speed jumps at
// every tick, which shows as a fine stutter once a clip is slowed down. This goes through the same places on one smooth curve
// (Steffen's monotone cubic), so slow motion is even and nothing ever swings past a recorded value. On a tick it is exactly the tick.

/** The slope at the middle of three values one tick apart, limited so the curve cannot overshoot. */
function slope(before, at, after) {
  const a = at - before, b = after - at;
  if (a * b <= 0) return 0;
  const middle = Math.abs(a + b) / 2;
  return Math.sign(a) * Math.min(2 * Math.abs(a), 2 * Math.abs(b), middle);
}

/** The value `u` (0 to 1) of the way from `b` to `c`; `a` and `d` are the ticks around them, undefined where the movement was cut. */
export function smoothBetween(a, b, c, d, u) {
  if (u <= 0) return b;
  if (u >= 1) return c;
  const step = c - b;
  const m0 = a === undefined ? step : slope(a, b, c);
  const m1 = d === undefined ? step : slope(b, c, d);
  const u2 = u * u, u3 = u2 * u;
  return b + step * (3 * u2 - 2 * u3) + m0 * (u3 - 2 * u2 + u) + m1 * (u3 - u2);
}

const turn = angle => { const wrapped = angle % (2 * Math.PI); return wrapped > Math.PI ? wrapped - 2 * Math.PI : wrapped < -Math.PI ? wrapped + 2 * Math.PI : wrapped; };
/** The same for a heading in radians, the short way round. The result is within half a turn of `b`; wrap it as you need. */
export function smoothTurn(a, b, c, d, u) {
  const next = b + turn(c - b);
  return smoothBetween(a === undefined ? undefined : b + turn(a - b), b, next, d === undefined ? undefined : next + turn(d - c), u);
}

/** The ticks around the one a sample falls after: [before, after next], left out where a teleport or the end of the take cuts them off. */
export function neighbours(frames, index) {
  const a = frames[index], b = frames[index + 1];
  const before = a && !a.teleport ? frames[index - 1] : undefined;
  const after = frames[index + 2];
  return [before, b && after && !after.teleport ? after : undefined];
}

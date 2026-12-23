// How bright the bright side of a view is, and the exposure that follows from it.

// Keeps a black view from asking for an endless exposure.
const DARKEST = 0.0001;

/** The value at which the weights of `rows` ([value, weight], brightest first) have added up to `want`. */
function levelAtShare(rows, want) {
  let level = 0;
  let reached = 0;
  for (const [value, weight] of rows) {
    level = value;
    reached += weight;
    if (reached >= want) break;
  }
  return level;
}

/** The exposure a view asks for: its brightest share reaches `target`, its middle `average`, whichever needs more. */
export function exposureFor(rows, sum, { bright, target, average }) {
  const brightLevel = Math.max(levelAtShare(rows, bright * sum), DARKEST);
  const middleLevel = Math.max(levelAtShare(rows, 0.5 * sum), DARKEST);
  return Math.max(target / brightLevel, average / middleLevel);
}

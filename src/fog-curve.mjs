// A map's fog: `{ start, end, maxDensity }`. The way from start to end is cut off at the maximum and only then
// squared, so the fog stays thin for long and hides the maximum squared at most.

const POWER = 2;

// Maps may carry a number above 1, which means no more than 1.
const mostOfTheWay = (fog) => Math.min(fog.maxDensity, 1);

/**
 * The fog for a shader that knows a start, an end, a power and a most.
 * Its end is the place where the maximum is reached, not the end the map gives.
 */
export function fogCurve(fog) {
  const maximum = mostOfTheWay(fog);
  return {
    start: fog.start,
    end: fog.start + (fog.end - fog.start) * maximum,
    power: POWER,
    most: maximum ** POWER,
  };
}

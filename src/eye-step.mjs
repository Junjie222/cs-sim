// How fast the picture gets brighter or darker while the eye gets used to a place.

/** The share of the gap a film closes a second when a camera has glided back into the player's eyes. */
export const BACK_TO_OWN_EYE = 2;

// The eye never closes more than this share of the gap a second.
const FASTEST = 2;

// Too much light is dealt with quicker than too little: up to this many times, reached at this gap.
const GLARE_HURRY = 40;
const GLARE_GAP = 1.5;

/**
 * The exposure `dt` seconds after `current` while the eye wants `goal`.
 * `rate` is the map's own number for how quick the eye is.
 */
export function stepExposure(current, goal, rate, dt) {
  const gap = goal - current;
  let share = 2 * rate;
  if (gap < 0) share *= 1 + (GLARE_HURRY - 1) * Math.min(-gap / GLARE_GAP, 1);
  return current + gap * Math.min(share, FASTEST) * dt;
}

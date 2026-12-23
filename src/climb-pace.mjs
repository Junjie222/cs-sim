// How fast the legs go on a ladder.
/** How far the climbing clip goes for each unit climbed when creeping. */
export const LADDER_CYCLE_SLOW = 0.010;
/** The same at full climbing speed: longer reaches, so less of the clip for each unit. */
export const LADDER_CYCLE_FAST = 0.004;
/** Units a second from which a climb counts as fast. */
export const LADDER_FAST_U = 100;

/** The most a share may change in a second. */
const EASE_PER_SECOND = 10;

/** How fast a climb is, from 0 (still) to 1 (fast), for a speed in units a second, up or down. */
export function climbShare(speed) {
  return Math.min(1, Math.abs(speed) / LADDER_FAST_U);
}

/** Moves the share `now` towards `share` without a jump. */
export function easeClimb(now, share, seconds) {
  const most = EASE_PER_SECOND * seconds;
  return now + Math.max(-most, Math.min(most, share - now));
}

/** How far the clip goes for `units` climbed at this share of the fast speed; below 0 going down. */
export function clipClimbed(units, share) {
  return units * (LADDER_CYCLE_SLOW + (LADDER_CYCLE_FAST - LADDER_CYCLE_SLOW) * share);
}

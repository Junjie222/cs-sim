// How the gun in the hands moves: it trails behind turns, swings while walking, sinks and leans.
// Metres and radians; speeds are in units a second. x is to the right, y up, the view looks along -z.

const UNIT = 0.0254;
const DEGREE = Math.PI / 180;

// Only the turning of the last tenth of a second counts.
const TURN_WINDOW = 0.1;
const WINDOW_USED_UP = 1e-12;

const TOP_PACE = 320;
const PACE_CHANGE = 640;

const SWING_ON_GROUND = 0.00625;
const SWING_IN_AIR = 0.00125;

const hold = (value, low, high) => Math.max(low, Math.min(high, value));

// Each direction of the swing sits a little off the middle and moves around that place.
const swingShape = (angle) => 0.3 + 0.7 * Math.sin(angle);

/**
 * Adds the turn of one tick to the end of `history` ([yaw, pitch, seconds] each, oldest first)
 * and drops the ticks at the front that are too old to matter.
 */
export function rememberTurn(history, yaw, pitch, seconds) {
  history.push([yaw, pitch, seconds]);
  let oldest = history.length;
  let covered = 0;
  while (oldest > 0 && covered < TURN_WINDOW) {
    oldest -= 1;
    covered += history[oldest][2];
  }
  for (; oldest > 0; oldest -= 1) history.shift();
}

/**
 * How far the view turned in the last tenth of a second, as [yaw, pitch] in `out`.
 * `elapsed` is the time since the last tick, `yaw` and `pitch` the turn made in that time.
 */
export function turnBehind(history, elapsed = 0, yaw = 0, pitch = 0, out = [0, 0]) {
  // Added up anew each time: a total kept between calls would leave rounding dust once the view stands still.
  let yawSum = yaw;
  let pitchSum = pitch;
  let left = TURN_WINDOW - elapsed;
  for (let i = history.length - 1; i >= 0 && left > WINDOW_USED_UP; i -= 1) {
    const tick = history[i];
    const share = Math.min(1, left / tick[2]);
    yawSum += tick[0] * share;
    pitchSum += tick[1] * share;
    left -= tick[2];
  }
  // Adding 0 turns -0 into 0.
  out[0] = Math.atan2(Math.sin(yawSum), Math.cos(yawSum)) + 0;
  out[1] = hold(pitchSum, -Math.PI, Math.PI) + 0;
  return out;
}

/**
 * Lets the pace of the swing (`state.csBobSpeed`) follow the walking speed without jumps
 * and moves the clock of the swing (`state.csBobTime`) on by that pace.
 */
export function followPace(state, speed, seconds) {
  const most = PACE_CHANGE * seconds;
  state.csBobSpeed += hold(Math.min(speed, TOP_PACE) - state.csBobSpeed, -most, most);
  state.csBobTime += seconds * state.csBobSpeed / TOP_PACE;
}

/**
 * Where the gun is, seen from its place at rest: `x`, `y`, `z` in metres, `yaw`, `pitch`, `roll` in radians.
 *
 * - `turn`, `tilt`: how far the view just turned; `look`: its pitch; `lag`: how strongly the gun trails behind
 * - `pace`, `clock`: pace and clock of the swing; `swings`: false for no swing; `grounded`: feet on the ground
 * - `sideways`, `upDown`, `cycle`: width, height and length of the swing; `gunSpeed`: top speed with this gun
 * - `lowering`: how far the gun sinks while moving; `scoped`: looking through the scope, where it does not sink
 * - `leans`: whether this gun leans; `sniper`; `crouch`: 0 to 1; `moving`: 0 or more; `leanLeft`, `leanRight`
 */
export function handPlace({
  turn, tilt, look, lag,
  pace, clock, swings, grounded,
  sideways, upDown, cycle, gunSpeed,
  lowering, scoped,
  leans, sniper, crouch, moving, leanLeft, leanRight,
}) {
  let up = 0;
  let side = 0;

  if (swings) {
    const swingTime = (1000 - gunSpeed) / 3500 * hold(cycle, 0.1, 2);
    const angle = Math.PI * clock / swingTime;
    const size = pace * (grounded ? SWING_ON_GROUND : SWING_IN_AIR);
    side += size * sideways * swingShape(angle);
    up += size * upDown * swingShape(2 * angle);
  }

  if (!scoped) up -= lowering * 0.2 * Math.min(0.5, 0.006 * pace);

  if (leans) {
    const toLeft = (sniper ? 0.00975 : 0.018) * leanLeft;
    const toRight = 0.032 * leanRight * Math.min(1, moving);
    const lean = 80 * (toRight * (1 - crouch) - toLeft * crouch);
    side += lean / 4;
    up += lean / 5;
  }

  up = hold(up, -7, 4);
  side = hold(side, -8, 8);

  // The gun hangs at the end of a rod that points at the eye. Looking straight up or down there is no rod left.
  const lookCos = Math.cos(look);
  const rod = 1.6 * lag * Math.max(0, Math.abs(lookCos) - 0.02);
  const tiltCos = Math.cos(tilt);
  const lagX = rod * tiltCos * Math.sin(turn);
  const lagY = -rod * Math.sin(tilt);
  const lagZ = rod * (tiltCos * Math.cos(turn) - 1);

  // Adding 0 turns -0 into 0.
  return {
    x: UNIT * (0.2 * side + lagX) + 0,
    y: UNIT * (0.1 * lookCos * up + lagY) + 0,
    z: UNIT * (lagZ - (0.4 + 0.1 * Math.sin(look)) * up) + 0,
    yaw: -0.3 * DEGREE * side + 0,
    pitch: 0.4 * DEGREE * up + 0,
    roll: -0.5 * DEGREE * up + 0,
  };
}

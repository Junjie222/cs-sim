// Turning into the held strafe key on the ground lifts the running speed from 250 to 276 u/s.
// A clock runs through one wave (climb, crest, sink) and starts over; the bonus is the height of the wave.
// All times are in ticks of 1/128 s.
const CLIMB = 56, CREST = 19, SINK = 43, WAVE = CLIMB + CREST + SINK;
const GAIN = 0.104, FULL_SPEED = 249;
const LOSS = 11; // clock ticks lost per tick of turning away: at most 6 ticks from anywhere
const KEEP = 26; // how long the bonus outlives the last turn that counted
const GAP = 2; // a slow mouse skips ticks: this many quiet ones still belong to the last turn

const height = clock => Math.min(clock / CLIMB, 1, (WAVE - clock) / SINK);

// Out by the nearer end of the wave, so that a flick away can never restart the crest.
const lose = clock => (clock < CLIMB ? Math.max(0, clock - LOSS) : (clock + LOSS < WAVE ? clock + LOSS : 0));

/** One tick of it. `state` is the player: copies of a player keep their own. Returns the factor for the running speed. */
export function prestrafe(state, { strafe, turn, speed, forwards, onGround }) {
  if (!onGround) return state.preFactor ?? 1;
  let { preClock: clock = 0, preQuiet: quiet = 0 } = state;
  const running = strafe !== 0 && speed >= FULL_SPEED;
  if (running && turn) {
    quiet = 0;
    // Kept as a verdict, not a direction: a key changed between two mouse moves is not a wrong turn.
    state.preGaining = !forwards || (turn > 0) === (strafe < 0);
  } else quiet += 1;
  if (quiet > KEEP) clock = 0;
  else if (running && quiet <= GAP) clock = state.preGaining ? (clock + 1) % WAVE : lose(clock);
  state.preClock = clock;
  state.preQuiet = quiet;
  state.preFactor = running ? 1 + GAIN * height(clock) : 1;
  return state.preFactor;
}

// Makes the aim assist's fire-time flick look like a person's: it lands somewhere inside the bone rather than its
// exact centre, and the view carries a little past the target after the click and settles back most of the way,
// as a real flick does. Only the camera changes; the assisted bullet still goes where it went before.

// Half-extents (metres) of the area inside each bone the crosshair may land on: well inside the head and chest
// hitboxes, so the shot under it is the same hit.
const LAND_SPREAD = Object.freeze({ head: [0.035, 0.03], chest: [0.08, 0.06] });
const MIN_FLICK = 0.012; // ~0.7 deg: smaller corrections stay exact, as a person's micro-adjust would
const OVERSHOOT_MIN = 0.05;
const OVERSHOOT_RANGE = 0.07;
const OVERSHOOT_MAX = 0.02; // ~1.15 deg
const OUT_SECONDS = 0.06;
const BACK_SECONDS = 0.16;
const KEEP = 0.3; // the share of the overshoot a person never quite corrects

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const easeOut = t => 1 - (1 - t) * (1 - t);
const easeInOut = t => t * t * (3 - 2 * t);

/**
 * The view angles a person would land on for `target` (from findAimAssistTarget): its bone point moved by up to
 * LAND_SPREAD sideways and vertically, chosen by `random` (0..1). Returns { yaw, pitch }.
 */
export function humanFlickAngles(target, random = Math.random) {
  const [side, up] = LAND_SPREAD[target.bone] ?? LAND_SPREAD.chest;
  const distance = Math.max(0.5, target.distance ?? 10);
  const sideways = (random() * 2 - 1) * side;
  const vertical = (random() * 2 - 1) * up;
  return {
    yaw: target.targetYaw + Math.atan2(sideways, distance),
    pitch: clamp(target.targetPitch + Math.atan2(vertical, distance), -1.53, 1.53),
  };
}

/**
 * Follow-through after a flick. `start(dYaw, dPitch)` takes the flick's own turn; each `step(dt)` returns the view
 * change for that tick: out past the target over OUT_SECONDS, then back over BACK_SECONDS, ending KEEP of the
 * overshoot past it. The steps add up to that final offset.
 */
export function createFlickFollow(random = Math.random) {
  let yaw = 0, pitch = 0, time = Infinity, applied = 0;
  const shape = t => {
    if (t <= 0) return 0;
    if (t < OUT_SECONDS) return easeOut(t / OUT_SECONDS);
    const back = Math.min(1, (t - OUT_SECONDS) / BACK_SECONDS);
    return 1 - (1 - KEEP) * easeInOut(back);
  };
  return {
    start(dYaw, dPitch) {
      const turn = Math.hypot(wrap(dYaw), dPitch);
      if (!(turn >= MIN_FLICK)) { time = Infinity; return false; }
      const amount = Math.min(OVERSHOOT_MAX, turn * (OVERSHOOT_MIN + random() * OVERSHOOT_RANGE)) / turn;
      yaw = wrap(dYaw) * amount;
      pitch = dPitch * amount;
      time = 0;
      applied = 0;
      return true;
    },
    step(dt) {
      if (!(time < OUT_SECONDS + BACK_SECONDS)) return null;
      time += dt;
      const now = shape(time);
      const delta = now - applied;
      applied = now;
      return { yaw: yaw * delta, pitch: pitch * delta };
    },
    cancel() { time = Infinity; },
    get active() { return time < OUT_SECONDS + BACK_SECONDS; },
  };
}

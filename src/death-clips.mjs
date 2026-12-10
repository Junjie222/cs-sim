// Native CS2 death clips: which clip a victim plays, how the corpse is turned and lifted. Pure maths (no THREE), shared
// by the view and the practice range. The clips are the eight authored full-body deaths on the CS2 team rigs
// (death_chest_a ... death_lowviolence, real durations 1.3-3.2 s, all in place: the pelvis carries the fall).
//
// Mapping: head -> death_chest_a / death_rshoulder, body -> death_chest_b /
// death_gut_a, leg -> death_rknee_a / death_rknee_b, alternating by bot index; a shot from behind picks the
// forward-falling death_gut_a. Clip time is the REAL time since death, held on the last pose.

/** Seconds after which a death counts as long settled (replay takes that open on an already dead bot). */
export const LONG_DEAD_SECONDS = 30;
/** Weight ramp from the alive pose into the death clip, seconds (crouching victims need longer: their pose is further from the clip start). */
export const DEATH_BLEND_STAND = 0.08;
export const DEATH_BLEND_CROUCH = 0.12;
/** Time over which the corpse turns to its fall direction. */
export const DEATH_TURN_SECONDS = 0.15;
/** A corpse is kept a little after its clip ends so the settle is seen (practice targets respawn after this). */
export const CORPSE_HOLD_SECONDS = 0.35;
const FRAME_SECONDS = 1 / 30;

/**
 * Per clip: duration, the way it falls relative to the victim's facing (`back` = onto the back, away from a shot from
 * the front; `forward` = onto the face), and the height in metres the body must be lifted so no mesh vertex is under
 * the floor, one value per frame at 30 fps (measured on the ct and t rigs, the larger of both, running maximum over
 * +-3 frames plus 1 cm; the clips end 0.11-0.31 m below the floor).
 */
export const DEATH_CLIPS = Object.freeze({
  death_chest_a: { seconds: 2.5, fall: 'back', lift: [
    0.016, 0.016, 0.017, 0.023, 0.027, 0.032, 0.032, 0.032, 0.032, 0.032, 0.032, 0.032,
    0.026, 0.024, 0.024, 0.024, 0.024, 0.024, 0.015, 0.012, 0.015, 0.018, 0.021, 0.023,
    0.024, 0.024, 0.024, 0.025, 0.039, 0.051, 0.051, 0.051, 0.295, 0.304, 0.304, 0.304,
    0.304, 0.304, 0.304, 0.304, 0.298, 0.265, 0.228, 0.2, 0.2, 0.117, 0.131, 0.14,
    0.143, 0.143, 0.151, 0.151, 0.151, 0.151, 0.151, 0.151, 0.151, 0.137, 0.136, 0.143,
    0.143, 0.143, 0.143, 0.143, 0.143, 0.143, 0.139, 0.131, 0.125, 0.124, 0.124, 0.124,
    0.124, 0.123, 0.122, 0.122,
  ] },
  death_chest_b: { seconds: 1.4666, fall: 'back', lift: [
    0.09, 0.09, 0.09, 0.09, 0.09, 0.09, 0.062, 0.07, 0.095, 0.116, 0.133, 0.175,
    0.175, 0.175, 0.175, 0.175, 0.175, 0.181, 0.21, 0.21, 0.29, 0.29, 0.297, 0.324,
    0.325, 0.325, 0.325, 0.325, 0.325, 0.325, 0.325, 0.321, 0.321, 0.321, 0.321, 0.321,
    0.321, 0.321, 0.319, 0.313, 0.309, 0.309, 0.309, 0.309, 0.309,
  ] },
  death_gut_a: { seconds: 2.3666, fall: 'forward', lift: [
    0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.011, 0.011, 0.012,
    0.014, 0.014, 0.014, 0.016, 0.068, 0.074, 0.074, 0.074, 0.074, 0.074, 0.074, 0.074,
    0.067, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.057, 0.052, 0.049, 0.05, 0.053,
    0.096, 0.16, 0.211, 0.228, 0.228, 0.228, 0.228, 0.228, 0.228, 0.228, 0.209, 0.209,
    0.209, 0.209, 0.214, 0.218, 0.223, 0.227, 0.23, 0.232, 0.234, 0.235, 0.235, 0.235,
    0.235, 0.235, 0.235, 0.235, 0.232, 0.23, 0.229, 0.229, 0.23, 0.23, 0.23, 0.23,
  ] },
  death_gut_b: { seconds: 3, fall: 'back', lift: [
    0.023, 0.023, 0.023, 0.023, 0.023, 0.023, 0.022, 0.022, 0.022, 0.022, 0.022, 0.022,
    0.022, 0.021, 0.022, 0.023, 0.025, 0.026, 0.028, 0.03, 0.032, 0.034, 0.037, 0.039,
    0.041, 0.043, 0.045, 0.048, 0.051, 0.054, 0.056, 0.056, 0.057, 0.057, 0.057, 0.057,
    0.057, 0.059, 0.062, 0.065, 0.07, 0.077, 0.077, 0.077, 0.094, 0.147, 0.165, 0.18,
    0.193, 0.206, 0.215, 0.218, 0.218, 0.218, 0.218, 0.218, 0.218, 0.218, 0.219, 0.222,
    0.222, 0.234, 0.234, 0.234, 0.234, 0.252, 0.252, 0.252, 0.252, 0.252, 0.252, 0.252,
    0.249, 0.249, 0.247, 0.21, 0.211, 0.211, 0.211, 0.211, 0.211, 0.211, 0.211, 0.21,
    0.252, 0.252, 0.252, 0.252, 0.252, 0.252, 0.252,
  ] },
  death_rknee_a: { seconds: 1.5, fall: 'back', lift: [
    0.01, 0.01, 0.01, 0.01, 0.01, 0.011, 0.075, 0.103, 0.103, 0.103, 0.104, 0.108,
    0.11, 0.148, 0.148, 0.148, 0.148, 0.181, 0.203, 0.218, 0.218, 0.218, 0.223, 0.233,
    0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.236, 0.232, 0.232, 0.232,
    0.23, 0.229, 0.229, 0.229, 0.23, 0.23, 0.23, 0.23, 0.23, 0.23,
  ] },
  death_rknee_b: { seconds: 1.2999, fall: 'back', lift: [
    0.046, 0.051, 0.051, 0.051, 0.051, 0.051, 0.092, 0.12, 0.138, 0.138, 0.138, 0.173,
    0.195, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.212, 0.225, 0.225, 0.225,
    0.225, 0.225, 0.225, 0.225, 0.22, 0.22, 0.22, 0.217, 0.213, 0.213, 0.213, 0.213,
    0.213, 0.213, 0.213, 0.213,
  ] },
  death_rshoulder: { seconds: 3, fall: 'back', lift: [
    0.01, 0.012, 0.012, 0.012, 0.012, 0.012, 0.012, 0.012, 0.01, 0.025, 0.08, 0.096,
    0.096, 0.096, 0.096, 0.096, 0.152, 0.192, 0.192, 0.192, 0.192, 0.192, 0.192, 0.192,
    0.14, 0.14, 0.14, 0.14, 0.14, 0.14, 0.069, 0.071, 0.158, 0.16, 0.16, 0.16,
    0.16, 0.189, 0.193, 0.193, 0.193, 0.194, 0.194, 0.194, 0.194, 0.194, 0.194, 0.194,
    0.192, 0.188, 0.181, 0.17, 0.171, 0.172, 0.172, 0.172, 0.172, 0.172, 0.172, 0.172,
    0.172, 0.172, 0.171, 0.17, 0.17, 0.17, 0.17, 0.171, 0.171, 0.171, 0.171, 0.171,
    0.171, 0.171, 0.171, 0.171, 0.171, 0.171, 0.172, 0.172, 0.172, 0.172, 0.172, 0.172,
    0.172, 0.172, 0.172, 0.172, 0.172, 0.172, 0.172,
  ] },
  death_lowviolence: { seconds: 3.1999, fall: 'forward', lift: [
    0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01,
    0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.014, 0.018, 0.027, 0.037,
    0.045, 0.051, 0.055, 0.06, 0.067, 0.075, 0.083, 0.092, 0.092, 0.092, 0.112, 0.134,
    0.139, 0.141, 0.146, 0.148, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15,
    0.149, 0.147, 0.144, 0.14, 0.138, 0.135, 0.13, 0.12, 0.108, 0.099, 0.104, 0.105,
    0.105, 0.129, 0.16, 0.168, 0.168, 0.168, 0.168, 0.168, 0.172, 0.178, 0.182, 0.186,
    0.188, 0.19, 0.192, 0.193, 0.194, 0.195, 0.197, 0.198, 0.199, 0.199, 0.2, 0.2,
    0.2, 0.2, 0.201, 0.202, 0.202, 0.203, 0.204, 0.205, 0.205, 0.206, 0.206, 0.206,
    0.206,
  ] },
});

const ZONE_CLIPS = Object.freeze({
  head: Object.freeze(['death_chest_a', 'death_rshoulder']),
  body: Object.freeze(['death_chest_b', 'death_gut_a']),
  leg: Object.freeze(['death_rknee_a', 'death_rknee_b']),
});
/** Clip names the CS2 death path needs on a rig (the rest are only candidates for later mappings). */
export const DEATH_CLIP_NAMES = Object.freeze(['death_chest_a', 'death_chest_b', 'death_gut_a', 'death_rknee_a', 'death_rknee_b', 'death_rshoulder']);

const wrapRadians = angle => ((angle + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

/** True when a bullet travelling along `bulletYaw` (app yaw convention) hits a victim facing `victimYaw` in the back. */
export function deathBehind(victimYaw, bulletYaw) {
  return Number.isFinite(victimYaw) && Number.isFinite(bulletYaw) && Math.cos(bulletYaw - victimYaw) > 0;
}

/** The death clip for a zone (head | body | leg, anything else counts as body), bot index parity and shot side. */
export function pickDeathClip(zone, botIndex = 0, behind = false) {
  if (behind) return 'death_gut_a';
  const pair = ZONE_CLIPS[zone] ?? ZONE_CLIPS.body;
  return pair[((Math.trunc(botIndex) % 2) + 2) % 2];
}

/** Body lift in metres at `seconds` into the clip (held at the last frame after the clip ends). */
export function deathLift(clipName, seconds) {
  const lift = DEATH_CLIPS[clipName]?.lift;
  if (!lift) return 0;
  const frame = Math.min(lift.length - 1, Math.max(0, seconds / FRAME_SECONDS));
  const index = Math.min(lift.length - 2, Math.floor(frame));
  return lift[index] + (lift[index + 1] - lift[index]) * (frame - index);
}

/**
 * The yaw the corpse ends up facing. Falls onto the back run along the bullet (the body faces the shooter), a forward
 * fall after a shot in the back also runs along it (the body faces away); a forward fall after a shot from the front
 * (a doubled-over gut shot) keeps the victim's own facing. Without a bullet direction the yaw is left alone.
 */
export function corpseYaw(victimYaw, bulletYaw, clipName) {
  if (!Number.isFinite(bulletYaw)) return victimYaw;
  if (DEATH_CLIPS[clipName]?.fall === 'forward') return deathBehind(victimYaw, bulletYaw) ? victimYaw + wrapRadians(bulletYaw - victimYaw) : victimYaw;
  return victimYaw + wrapRadians(bulletYaw + Math.PI - victimYaw);
}

/** Seconds a corpse should stay up so the whole clip plays and settles (practice targets respawn after this). */
export function corpseSeconds(zone, botIndex, victimYaw, bulletYaw) {
  const clip = pickDeathClip(zone, botIndex, deathBehind(victimYaw, bulletYaw));
  return DEATH_CLIPS[clip].seconds + CORPSE_HOLD_SECONDS;
}

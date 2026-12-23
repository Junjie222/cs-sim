// What the picture is focused on, and how blurred the rest of it is. The look says who or what (focusOn, focusBone, focus, focusShift)
// and how the lens is set (dof, fstop); the view finds where that is and depth-of-field.mjs draws the blur.
//
// A rack between two subjects goes in dioptres (one over the distance), which is how far a focus ring turns: from two metres to
// twenty it spends its time near the close subject, as a real pull does, and both ends move with their subject on the way.

const SENSOR_HALF = 0.018;    // half the width of a 35 mm frame, metres
const NEAREST = 0.3;          // the closest a lens focuses here, metres
// Games are filmed wide, where a true lens hardly blurs. The strength slider turns the lens's own blur up by at most this much.
const LENS_GAIN = 26;
export const LENS_MAX_RADIUS = 30; // pixels of a 1080-pixel-tall frame

/** True when a look uses focus that follows somebody or a lens with an f-stop, rather than the simple blur looks had before. */
export const lensFocus = look => look.dof > 0 && ((look.focusOn ?? 'distance') !== 'distance' || look.focusTo !== undefined || look.fstop > 0);

/** The distance `share` of the way from `from` to `to` on a focus ring. Infinity is a distance like any other. */
export function mixFocus(from, to, share) {
  if (share <= 0) return from;
  if (share >= 1) return to;
  return 1 / ((1 - share) / from + share / to);
}

/**
 * Metres to the focus plane; 0 focuses on the middle of the frame. `distanceOf(subject)` gives how far in front of the camera a
 * subject is ('player', 'weapon', 'bot:2'), or null when it is not there: the plain distance is used then.
 */
export function focusDistance(look, distanceOf) {
  const plain = look.focus;
  const metres = subject => subject === 'distance' ? plain : distanceOf(subject) ?? plain;
  const from = metres(look.focusOn ?? 'distance');
  if (look.focusTo === undefined) return shifted(from, look.focusShift);
  const to = metres(look.focusTo);
  // The middle of the frame is only known on the graphics card: a rack to or from it switches halfway.
  if (!(from > 0) || !(to > 0)) return shifted(look.focusMix < 0.5 ? from : to, look.focusShift);
  return shifted(mixFocus(Math.max(NEAREST, from), Math.max(NEAREST, to), look.focusMix), look.focusShift);
}
const shifted = (metres, shift) => metres > 0 ? Math.max(NEAREST, metres + (shift || 0)) : metres;

/**
 * The blur of a lens at `fstop` over a camera whose picture is `halfWidth` wide at one metre (tan of half its field of view): pixels of
 * radius, for a frame `height` tall and `aspect` wide, for each dioptre a surface is away from the focus plane.
 */
export function lensBlur({ strength, fstop, halfWidth, height, aspect }) {
  if (!(fstop > 0) || !(strength > 0)) return 0;
  const focal = SENSOR_HALF / halfWidth;
  // Aperture over two, times the focal length, on the sensor; then as a share of its half width, in pixels.
  return strength * LENS_GAIN * (focal / fstop / 2) * focal / SENSOR_HALF * (height * aspect / 2);
}

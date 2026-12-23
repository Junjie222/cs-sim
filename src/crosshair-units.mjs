// Crosshair sizes. Old share codes count in units. A code is read as pixels of a picture 1080 lines high; the pixels written into
// one may be those of a picture of any height.

const LINES = 1080;
const UNITS = 480;

// The gap a setting of 0 gives, 3.6 pixels.
const GAP_AT_REST = 4 / 1200 * LINES;

/** Whole pixels at 1080 lines for a size in the units of an old share code. */
export function pixelsOfUnits(units) {
  return Math.round(units * LINES / UNITS);
}

/** The size in units of so many pixels in a picture `height` lines high. */
export function unitsOfPixels(pixels, height) {
  return pixels * (UNITS / height);
}

/** The gap in whole pixels at 1080 lines for a gap setting. */
export function gapOfSetting(setting) {
  return Math.round(GAP_AT_REST + setting);
}

/** The gap setting for a gap in pixels in a picture `height` lines high. */
export function settingOfGap(gap, height) {
  // The gap at rest counts as 4 whole pixels, as it does once it is rounded.
  return Math.round(gap * LINES / height) - 4;
}

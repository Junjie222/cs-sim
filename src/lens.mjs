// The field of view as a lens. The editor keeps Source's number (the width of a 4:3 picture); a lens is named the way a photographer
// would, by the focal length that gives the same picture on a full-frame (36 mm wide) camera at 16:9.
const DEGREES = 180 / Math.PI;
export const LENSES = Object.freeze([14, 20, 24, 35, 50, 85, 135]);
export const lensOfFov = fov => 13.5 / Math.tan(fov / 2 / DEGREES);
export const fovOfLens = mm => 2 * Math.atan(13.5 / mm) * DEGREES;
export const lensText = fov => { const mm = lensOfFov(fov); return `${mm < 10 ? mm.toFixed(1) : Math.round(mm)} mm`; };
/** What `35mm`, `35 mm` or `70` and `70°` mean, as a field of view; null when it is neither. */
export function parseLens(text) {
  const match = /^\s*(\d{1,3}(?:[.,]\d+)?)\s*(mm|°|deg)?\s*$/i.exec(String(text ?? ''));
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  if (!(value > 0)) return null;
  return match[2]?.toLowerCase() === 'mm' ? fovOfLens(value) : value;
}
/** The same for how far up and down the picture sees at `aspect` (radians): what After Effects and Blender ask for. */
export const verticalFov = fov => 2 * Math.atan(Math.tan(fov / 2 / DEGREES) * 0.75);

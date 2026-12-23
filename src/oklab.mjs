// Blending two colours the way the eye sees it. A plain sRGB blend between two strong colours dips through grey halfway (blue to
// yellow); in OKLab (Bjorn Ottosson, 2020) the lightness and the strength of the colour both run straight from one to the other.

const toLinear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const toSrgb = value => value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
const channel = (hex, shift) => toLinear(((parseInt(hex.slice(1), 16) >> shift) & 255) / 255);

/** '#rrggbb' as [lightness, green to red, blue to yellow]. */
export function hexToOklab(hex) {
  const r = channel(hex, 16), g = channel(hex, 8), b = channel(hex, 0);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}

export function oklabToHex([lightness, a, b]) {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  let value = 0;
  for (const part of [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]) {
    value = value * 256 + Math.round(255 * toSrgb(Math.min(1, Math.max(0, part))));
  }
  return `#${value.toString(16).padStart(6, '0')}`;
}

/** The colour `share` (0 to 1) of the way from `from` to `to`. The ends come back exactly. */
export function mixOklab(from, to, share) {
  if (from === to || share <= 0) return from;
  if (share >= 1) return to;
  const a = hexToOklab(from), b = hexToOklab(to);
  return oklabToHex(a.map((value, index) => value + (b[index] - value) * share));
}

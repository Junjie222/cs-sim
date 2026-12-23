// Ready-made movements of the look: a fade, the sun going over the map in the time between two marks, and an exposure that evens itself
// out. Each writes ordinary keys, so what it made can be moved, shaped and taken away like keys set by hand, and a render reads the same.
import { setTrackKey } from './look-tracks.mjs';
import { warmthColor, wrapDegrees } from './sun-placement.mjs';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, places = 100) => Math.round(value * places) / places;

/** `tracks` with `values` ({ setting: value }) keyed at `t`. */
export function keyValues(tracks, t, values, fields) {
  let next = tracks;
  for (const [prop, value] of Object.entries(values)) next = setTrackKey(next, prop, t, value, fields);
  return next;
}
/** `tracks` with the keys of `props` between `from` and `to` (both included) taken out, to put others there. */
export function clearKeys(tracks, props, from, to) {
  const next = { ...tracks };
  for (const prop of props) {
    const keys = next[prop]?.filter(key => key.t < from - 1e-3 || key.t > to + 1e-3);
    if (keys?.length) next[prop] = keys;
    else delete next[prop];
  }
  return next;
}

/** A fade over `seconds` that starts at `t`: `out` goes into the fade colour, otherwise it comes out of it. */
export function fadeKeys(tracks, t, seconds, out, end = Infinity) {
  const until = Math.min(end, t + seconds);
  const from = Math.max(0, until - seconds);
  const cleared = clearKeys(tracks, ['fade'], from, until);
  return keyValues(keyValues(cleared, from, { fade: out ? 0 : 1 }), until, { fade: out ? 1 : 0 });
}

const DEG = Math.PI / 180;
const LATITUDE = 36 * DEG;     // about where Mirage would be
const SEASON = 12 * DEG;       // a day in late spring
/**
 * The look's sun at `hour` of the day (0 to 24) for a map whose midday sun stands at `noon` degrees: { sunPlace, sunAzimuth, sunElevation,
 * sun, sunColor, ambient, ambientColor }. It is low and warm at both ends of the day; under the horizon the light turns blue and dim.
 */
export function sunAtHour(hour, noon = 0) {
  const turn = (hour - 12) * 15 * DEG;
  const height = Math.asin(Math.sin(LATITUDE) * Math.sin(SEASON) + Math.cos(LATITUDE) * Math.cos(SEASON) * Math.cos(turn)) / DEG;
  const round_ = Math.atan2(Math.sin(turn), Math.cos(turn) * Math.sin(LATITUDE) - Math.tan(SEASON) * Math.cos(LATITUDE)) / DEG;
  const low = 1 - clamp((height - 2) / 30, 0, 1);
  const night = clamp((4 - height) / 14, 0, 1);
  const blue = Math.round(255 - 95 * night);
  const hex = value => Math.round(value).toString(16).padStart(2, '0');
  return {
    sunPlace: 'placed', sunAzimuth: round(wrapDegrees(noon - round_), 10), sunElevation: round(clamp(height, -10, 90), 10),
    sun: round(1.1 - 0.25 * night), sunColor: warmthColor(0.9 * low * low),
    ambient: round(1 - 0.18 * low - 0.42 * night), ambientColor: `#${hex(blue - 10 * night)}${hex(blue + 12 * night)}${hex(255)}`,
  };
}
export const hourText = hour => `${String(Math.floor(hour) % 24).padStart(2, '0')}:${String(Math.round(hour % 1 * 60) % 60).padStart(2, '0')}`;

export const SUN_PROPS = Object.freeze(['sunAzimuth', 'sunElevation', 'sun', 'sunColor', 'ambient', 'ambientColor']);
/** Keys for the sun going from hour `from` to hour `to` between film seconds `start` and `end`. A later hour that is smaller is the next day's. */
export function sunSweep(tracks, { start, end, from, to, noon }) {
  const hours = to > from ? to - from : to + 24 - from;
  // One key every hour or so, straight between them, so the sun moves at an even pace; no more than a track can hold.
  const steps = clamp(Math.ceil(hours), 2, 24);
  let next = clearKeys(tracks, SUN_PROPS, start, end);
  for (let step = 0; step <= steps; step++) {
    const { sunPlace: _, ...values } = sunAtHour((from + hours * step / steps) % 24, noon);
    next = keyValues(next, start + (end - start) * step / steps, values, { auto: false, inType: 'linear', outType: 'linear' });
  }
  return next;
}

/**
 * How bright a picture reads, 0 to 1: the logarithmic average of its light, the middle counting most, without what is burnt out or
 * black. `data` is RGBA bytes of a `width` × `height` picture.
 */
export function pictureLevel(data, width, height) {
  let sum = 0, weight = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const light = 0.2126 * data[at] ** 2.2 + 0.7152 * data[at + 1] ** 2.2 + 0.0722 * data[at + 2] ** 2.2;
      const level = light / 255 ** 2.2;
      if (level < 0.0004) continue;
      const dx = (x + 0.5) / width - 0.5, dy = (y + 0.5) / height - 0.5;
      const w = Math.exp(-(dx * dx + dy * dy) * 6);
      sum += w * Math.log(level);
      weight += w;
    }
  }
  return weight ? Math.exp(sum / weight) : 0;
}

/**
 * Exposure keys that hold a film at one brightness, from pictures of it: `samples` are [{ t, level, exposure }] with the exposure each was
 * drawn at. The film's own middle brightness is what is aimed for, so only the swings go. `strength` 0 to 1 is how much of them;
 * like an eye, the exposure takes `settle` seconds to follow. Returns [{ t, v }], thinned to what the curve needs.
 */
export function evenExposure(samples, { strength = 0.7, settle = 0.8, min = 0.45, max = 1.9 } = {}) {
  const rows = samples.filter(row => row.level > 0).sort((a, b) => a.t - b.t);
  if (rows.length < 2) return [];
  const sorted = rows.map(row => row.level).sort((a, b) => a - b);
  const middle = sorted[sorted.length >> 1];
  // The picture's curve flattens bright light, so the light has to change more than the picture should.
  const wanted = rows.map(row => Math.log(row.exposure) + strength * 1.15 * clamp(Math.log(middle / row.level), -1.6, 1.6));
  const smooth = rows.map((row, index) => {
    let sum = 0, weight = 0;
    rows.forEach((other, at) => { const w = Math.exp(-0.5 * ((other.t - row.t) / Math.max(0.05, settle / 2)) ** 2); sum += w * wanted[at]; weight += w; });
    return weight ? sum / weight : wanted[index];
  });
  const keys = rows.map((row, index) => ({ t: row.t, v: round(clamp(Math.exp(smooth[index]), min, max)) }));
  // Keeps the ends and whatever the line between its neighbours would miss by more than two percent.
  const kept = new Set([0, keys.length - 1]);
  const split = (from, to) => {
    let worst = 0, at = -1;
    for (let index = from + 1; index < to; index++) {
      const u = (keys[index].t - keys[from].t) / (keys[to].t - keys[from].t);
      const miss = Math.abs(keys[index].v - (keys[from].v + (keys[to].v - keys[from].v) * u));
      if (miss > worst) { worst = miss; at = index; }
    }
    if (at < 0 || worst < 0.02 || kept.size >= 60) return;
    kept.add(at);
    split(from, at);
    split(at, to);
  };
  split(0, keys.length - 1);
  return keys.filter((_, index) => kept.has(index));
}

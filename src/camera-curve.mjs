// The timing of one stretch of a camera path: a curve from its first key (0, 0) to its second (1, 1), drawn like a CSS cubic-bezier.
// A key keeps the curve of the stretch that leaves it as `curve: [x1, y1, x2, y2]`. It only changes when the camera is where on the
// path, never the path itself, and it takes the place of the key eases on both ends of that stretch.

export const CURVE_PRESETS = Object.freeze({
  linear: Object.freeze({ name: 'Steady', title: 'The same speed all the way', curve: Object.freeze([0.33, 0.33, 0.67, 0.67]) }),
  in: Object.freeze({ name: 'Ease in', title: 'Starts from rest and arrives at speed', curve: Object.freeze([0.55, 0, 0.9, 0.35]) }),
  out: Object.freeze({ name: 'Ease out', title: 'Leaves at speed and comes to rest', curve: Object.freeze([0.1, 0.65, 0.45, 1]) }),
  both: Object.freeze({ name: 'Ease both', title: 'Starts and ends at rest', curve: Object.freeze([0.42, 0, 0.58, 1]) }),
  snap: Object.freeze({ name: 'Snap', title: 'Rests, then crosses the middle fast', curve: Object.freeze([0.85, 0, 0.15, 1]) }),
});
const ENDS = { first: [0.45, 0, 0.8, 0.7], last: [0.2, 0.3, 0.55, 1] };

export function normalizeCurve(curve) {
  if (!Array.isArray(curve) || curve.length !== 4 || !curve.every(Number.isFinite)) return undefined;
  return curve.map(value => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000);
}
/** The preset a curve is, or null for one of its own. */
export const curvePreset = curve => Object.keys(CURVE_PRESETS).find(id => curve?.every((value, i) => Math.abs(value - CURVE_PRESETS[id].curve[i]) < 0.02)) ?? null;

const along = (a, b, s) => { const r = 1 - s; return 3 * r * r * s * a + 3 * r * s * s * b + s * s * s; };
/** How far along the stretch the camera is when `x` of its time has gone. */
export function curveAt([x1, y1, x2, y2], x) {
  if (x <= 0 || x >= 1) return Math.min(1, Math.max(0, x));
  if (Math.abs(x1 - y1) < 1e-4 && Math.abs(x2 - y2) < 1e-4) return x;
  let low = 0, high = 1, s = x;
  for (let i = 0; i < 24; i++) {
    const miss = along(x1, x2, s) - x;
    if (Math.abs(miss) < 1e-7) break;
    if (miss > 0) high = s; else low = s;
    const r = 1 - s;
    const slope = 3 * r * r * x1 + 6 * r * s * (x2 - x1) + 3 * s * s * (1 - x2);
    const next = s - miss / slope;
    s = slope > 1e-6 && next > low && next < high ? next : (low + high) / 2;
  }
  return along(y1, y2, s);
}

/** The keys with a curve on the stretches that leave `times`, or without one (`curve` undefined). A held key has no stretch to time. */
export function curveKeys(keys, times, curve) {
  const next = normalizeCurve(curve);
  return keys.map((key, i) => {
    if (i === keys.length - 1 || !times.some(t => Math.abs(t - key.t) <= 1e-3)) return key;
    const { curve: _old, ...plain } = key;
    if (next && plain.ease === 'hold') delete plain.ease;
    return next ? { ...plain, curve: next } : plain;
  });
}
/** Curves for the whole path: `ends` rests at its start and end only, `all` at every key, `none` takes them away. */
export function easeWholePath(keys, how) {
  const last = keys.length - 2;
  return keys.map((key, i) => {
    const { curve: _old, ...plain } = key;
    if (how === 'none' || i > last || key.ease === 'hold') return plain;
    if (how === 'all' || last === 0) return { ...plain, curve: [...CURVE_PRESETS.both.curve] };
    return i === 0 ? { ...plain, curve: ENDS.first } : i === last ? { ...plain, curve: ENDS.last } : plain;
  });
}

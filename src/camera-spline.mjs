// "One smooth curve": the camera flies the whole path as one curve whose speed and acceleration never jump at a key. The place and
// the field of view go on a cubic spline over the real key times; the aim turns on a curve through the keys' rotations, so a move that
// pans, tilts and rolls at once takes one clean arc. A held key ends a curve: the next one starts fresh after its cut.
import { anglesFromQuat, quatBeside, quatExp, quatFromAngles, quatInverse, quatLog, quatMul, slerp } from './quat.mjs';

const PLAIN = ['x', 'y', 'z', 'fov'];

/** Second derivatives of the natural cubic spline through `values` at `times`. */
function bends(times, values) {
  const n = times.length;
  const bend = new Float64Array(n), carry = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const left = times[i] - times[i - 1], right = times[i + 1] - times[i];
    const share = left / (left + right);
    const p = share * bend[i - 1] + 2;
    bend[i] = (share - 1) / p;
    const turn = (values[i + 1] - values[i]) / right - (values[i] - values[i - 1]) / left;
    carry[i] = (6 * turn / (left + right) - share * carry[i - 1]) / p;
  }
  bend[n - 1] = 0;
  for (let i = n - 2; i >= 0; i--) bend[i] = bend[i] * bend[i + 1] + carry[i];
  return bend;
}

function buildRun(keys) {
  const times = keys.map(key => key.t);
  const turns = [];
  for (const key of keys) { const q = quatFromAngles(key); turns.push(turns.length ? quatBeside(q, turns.at(-1)) : q); }
  // How fast the aim turns at each key: what the stretches on its two sides ask for, the shorter one counting more.
  const step = turns.map((q, i) => i < turns.length - 1 ? quatLog(quatMul(quatInverse(q), turns[i + 1])).map(value => value / Math.max(times[i + 1] - times[i], 1e-6)) : null);
  const spin = turns.map((_, i) => {
    if (i === 0) return step[0] ?? [0, 0, 0];
    if (i === turns.length - 1) return step[i - 1];
    const left = times[i] - times[i - 1], right = times[i + 1] - times[i];
    return step[i].map((value, axis) => (step[i - 1][axis] * right + value * left) / (left + right));
  });
  const channels = PLAIN.map(name => {
    const values = keys.map(key => key[name]);
    return { name, values, bend: bends(times, values), min: Math.min(...values), max: Math.max(...values) };
  });
  return { times, turns, spin, channels };
}

// Worked out once per key list: a list is never changed in place.
const built = new WeakMap();
function runsOf(keys) {
  let runs = built.get(keys);
  if (runs) return runs;
  built.set(keys, runs = []);
  let start = 0;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].ease !== 'hold' && i < keys.length - 1) continue;
    const run = buildRun(keys.slice(start, i + 1));
    for (let k = start; k <= i; k++) runs[k] = { run, at: k - start };
    start = i + 1;
  }
  return runs;
}

/** The path `u` of the way (0 to 1) from key `segment` to the next. The caller has dealt with held keys and with easing. */
export function splineAt(keys, segment, u) {
  const { run, at } = runsOf(keys)[segment];
  const span = run.times[at + 1] - run.times[at];
  const pose = {};
  const r = 1 - u;
  for (const { name, values, bend, min, max } of run.channels) {
    const value = r * values[at] + u * values[at + 1] + ((r * r * r - r) * bend[at] + (u * u * u - u) * bend[at + 1]) * span * span / 6;
    // A zoom never goes past the keys it runs between.
    pose[name] = name === 'fov' ? Math.min(max, Math.max(min, value)) : value;
  }
  const a = run.turns[at], d = run.turns[at + 1];
  const third = span / 3;
  const b = quatMul(a, quatExp(run.spin[at].map(value => value * third)));
  const c = quatMul(d, quatExp(run.spin[at + 1].map(value => -value * third)));
  const ab = slerp(a, b, u), bc = slerp(b, c, u), cd = slerp(c, d, u);
  return Object.assign(pose, anglesFromQuat(slerp(slerp(ab, bc, u), slerp(bc, cd, u), u)));
}

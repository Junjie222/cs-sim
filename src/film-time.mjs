// Film time and take time. The film (its length, the camera, effect keys, markers and the playhead) runs on film seconds; what was
// recorded (players, bots, corpses, blood, grenades, tracers, weather, the kill feed and every sound) runs on take seconds. A film
// without time effects is the take itself, second for second.
//
// film.time (undefined when untouched) holds what bends one into the other. All of it hangs on moments of the TAKE, so an effect
// stays on its kill whatever is changed elsewhere in the film:
//
//   speed    [{ t, v, ease }]   playback speed `v` at take second `t`. Between two keys the speed eases over in FILM time ('smooth',
//                               'linear', or 'hold': the old speed until the next key). Always forward, 0.05 to 8 times.
//   holds    [{ id, t, kind: 'freeze', seconds }]              the take stands still while the film runs on
//            [{ id, t, kind: 'rewind', back, speed, again }]   runs `back` seconds of take backwards at about `speed`, then shows them
//                               again at `again` until it is where it was
//   parts    [[from, to], ...]  the stretches of the take the film shows, in order. Left out: all of it.
//   reverse  true               the whole film runs backwards
//
// createFilmClock turns that into one set of closed-form functions. Nothing is tabulated or stepped, so a film second gives exactly
// the same take second in playback, scrubbing, a still and an export, at any frame rate.

export const SPEED_RANGE = Object.freeze({ min: 0.05, max: 8 });
export const SPEED_EASES = Object.freeze(['smooth', 'linear', 'hold']);
export const FREEZE_RANGE = Object.freeze({ min: 0.05, max: 60 });
export const REWIND_RANGE = Object.freeze({ back: [0.1, 30], speed: [0.25, 8], again: [0.05, 4] });
const MAX_KEYS = 256;
const MAX_HOLDS = 64;
const MAX_PARTS = 128;
const SAME = 1e-3;
/** The shortest film: two ticks. */
export const MIN_FILM_SECONDS = 1 / 64;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = value => Math.round(value * 1e6) / 1e6;
// The speed's way from one key to the next, the distance covered so far, and the slope (for a rewind, which eases its position).
const smooth = u => u * u * (3 - 2 * u);
const smoothSum = u => u * u * u * (1 - u / 2);
const smoothSlope = u => 6 * u * (1 - u);
const shape = (ease, u) => ease === 'linear' ? u : smooth(u);
const shapeSum = (ease, u) => ease === 'linear' ? u * u / 2 : smoothSum(u);

// ── What a take stores ──
function cleanSpeed(keys) {
  if (!Array.isArray(keys)) return [];
  const rows = keys.filter(key => key && Number.isFinite(key.t) && key.t >= 0 && Number.isFinite(key.v) && key.v > 0)
    .map(key => ({ t: round(key.t), v: round(clamp(key.v, SPEED_RANGE.min, SPEED_RANGE.max)),
      ...(key.ease !== 'smooth' && SPEED_EASES.includes(key.ease) && { ease: key.ease }) }))
    .sort((a, b) => a.t - b.t);
  const result = [];
  for (const row of rows) if (result.length && row.t - result.at(-1).t < SAME) result[result.length - 1] = row; else result.push(row);
  return result.slice(0, MAX_KEYS);
}
function cleanHolds(holds) {
  if (!Array.isArray(holds)) return [];
  const taken = new Set();
  const result = [];
  for (const hold of holds) {
    if (!hold || !Number.isFinite(hold.t) || hold.t < 0 || result.length >= MAX_HOLDS) continue;
    const row = { id: typeof hold.id === 'string' && /^[a-z0-9]{1,12}$/i.test(hold.id) && !taken.has(hold.id) ? hold.id : '', t: round(hold.t), kind: hold.kind };
    if (hold.kind === 'freeze') {
      if (!(hold.seconds > 0)) continue;
      row.seconds = round(clamp(hold.seconds, FREEZE_RANGE.min, FREEZE_RANGE.max));
    } else if (hold.kind === 'rewind') {
      if (!(hold.back > 0)) continue;
      for (const [name, fallback] of [['back', 1], ['speed', 2], ['again', 1]]) {
        row[name] = round(clamp(Number.isFinite(hold[name]) ? hold[name] : fallback, ...REWIND_RANGE[name]));
      }
    } else continue;
    if (!row.id) for (let n = 1; !row.id; n++) if (!taken.has(`h${n}`) && !holds.some(other => other?.id === `h${n}`)) row.id = `h${n}`;
    taken.add(row.id);
    result.push(row);
  }
  return result.sort((a, b) => a.t - b.t);
}
function cleanParts(parts) {
  if (!Array.isArray(parts)) return [];
  const rows = parts.filter(part => Array.isArray(part) && Number.isFinite(part[0]) && Number.isFinite(part[1]) && part[1] >= part[0] && part[1] >= 0)
    .map(([from, to]) => [round(Math.max(0, from)), round(to)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const result = [];
  for (const [from, to] of rows) {
    const last = result.at(-1);
    if (last && from <= last[1] + 1e-6) last[1] = Math.max(last[1], to); else result.push([from, to]);
  }
  return result.slice(0, MAX_PARTS);
}

/** A valid film.time, or undefined when nothing in it changes the take's time. */
export function normalizeFilmTime(value) {
  if (!value || typeof value !== 'object') return undefined;
  const speed = cleanSpeed(value.speed);
  const holds = cleanHolds(value.holds);
  const parts = cleanParts(value.parts);
  const result = { ...(speed.length && { speed }), ...(holds.length && { holds }), ...(parts.length && { parts }), ...(value.reverse === true && { reverse: true }) };
  return Object.keys(result).length ? result : undefined;
}

// ── The clock ──
// How film and take seconds relate through the speed keys alone, over the whole take: `take(g)` and its inverse `film(t)`.
function speedCurve(keys = []) {
  if (!keys.length) return { take: g => g, film: t => t, rate: () => 1 };
  const starts = [keys[0].t / keys[0].v];
  const lengths = [];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i], gap = b.t - a.t;
    // The mean of both eases is halfway, so the length of a ramp is exact.
    lengths.push(a.ease === 'hold' ? gap / a.v : 2 * gap / (a.v + b.v));
    starts.push(starts[i - 1] + lengths[i - 1]);
  }
  const last = keys.length - 1;
  const covered = (i, u) => {
    const a = keys[i], b = keys[i + 1];
    return a.ease === 'hold' ? a.v * u : a.v * u + (b.v - a.v) * shapeSum(a.ease, u);
  };
  function segment(value, times) {
    let low = 0, high = last;
    while (high - low > 1) { const middle = (low + high) >> 1; if (times(middle) <= value) low = middle; else high = middle; }
    return low;
  }
  return {
    take(g) {
      if (g <= starts[0]) return g * keys[0].v;
      if (g >= starts[last]) return keys[last].t + (g - starts[last]) * keys[last].v;
      const i = segment(g, n => starts[n]);
      return keys[i].t + lengths[i] * covered(i, (g - starts[i]) / lengths[i]);
    },
    film(t) {
      if (t <= keys[0].t) return t / keys[0].v;
      if (t >= keys[last].t) return starts[last] + (t - keys[last].t) / keys[last].v;
      const i = segment(t, n => keys[n].t);
      const goal = (t - keys[i].t) / lengths[i];
      // Newton, kept inside a shrinking bracket: covered() only ever grows.
      let low = 0, high = 1, u = clamp(goal * lengths[i] / (keys[i + 1].t - keys[i].t), 0, 1);
      for (let step = 0; step < 60; step++) {
        const miss = covered(i, u) - goal;
        if (Math.abs(miss) < 1e-15) break;
        if (miss > 0) high = u; else low = u;
        const a = keys[i], slope = a.ease === 'hold' ? a.v : a.v + (keys[i + 1].v - a.v) * shape(a.ease, u);
        const next = u - miss / slope;
        const was = u;
        u = next > low && next < high ? next : (low + high) / 2;
        if (u === was || high - low < 1e-16) break;
      }
      return starts[i] + u * lengths[i];
    },
    rate(g) {
      if (g < starts[0]) return keys[0].v;
      if (g >= starts[last]) return keys[last].v;
      const i = segment(g, n => starts[n]), a = keys[i];
      return a.ease === 'hold' ? a.v : a.v + (keys[i + 1].v - a.v) * shape(a.ease, (g - starts[i]) / lengths[i]);
    },
  };
}

const identities = new Map();
function identityClock(takeSeconds) {
  let clock = identities.get(takeSeconds);
  if (clock) return clock;
  const inside = t => clamp(t, 0, takeSeconds);
  const whole = [{ kind: 'play', f0: 0, f1: takeSeconds, from: 0, to: takeSeconds }];
  clock = Object.freeze({ identity: true, time: undefined, duration: takeSeconds, takeSeconds, spans: whole,
    takeAt: inside, rateAt: () => 1, filmAt: t => t >= 0 && t <= takeSeconds ? t : null, speedAt: () => 1,
    locate: f => ({ t: inside(f) }), place: anchor => inside(anchor.t), forward: (from, to) => to > from ? [[from, to, 1]] : [],
    occurrences: t => t >= 0 && t <= takeSeconds ? [{ f: t, rate: 1 }] : [], cutBetween: () => false, partAround: () => [0, Infinity] });
  if (identities.size > 8) identities.clear();
  identities.set(takeSeconds, clock);
  return clock;
}

/**
 * The film's clock over a take of `takeSeconds`. Film seconds in, unless a name says otherwise:
 *
 *   duration            the film's length
 *   takeAt(f)           the take second film second `f` shows
 *   rateAt(f)           how fast the take runs there: 1 as recorded, 0 frozen, below 0 backwards
 *   filmAt(t, after)    where the film first gets to take second `t` (with `after`, where it leaves it: past a freeze on it),
 *                       or null when the film leaves that moment out
 *   speedAt(t)          the speed keys' value at take second `t`
 *   locate(f), place(anchor)   a film second as something that survives a change of time (the moment of the take, or a point inside
 *                       a freeze), and back on another clock: null when that clock leaves it out
 *   forward(f0, f1)     the stretches of take played forward in (f0, f1], as [from, to, rate], for sounds
 *   occurrences(t)      every time the film plays through take second `t` forward: [{ f, rate }]
 *   cutBetween(f0, f1)  whether the picture jumps in (f0, f1]
 *   partAround(f)       the film seconds [from, to) around `f` in which the picture does not jump because a piece of the take was left out
 *   spans               what the film is made of, for the timeline: { kind: 'play' | 'freeze' | 'rewind', f0, f1, from, to, id }
 */
export function createFilmClock(time, takeSeconds) {
  if (!time || !(takeSeconds > 0)) return identityClock(Math.max(0, takeSeconds || 0));
  const curve = speedCurve(time.speed);
  const cleanTo = value => clamp(value, 0, takeSeconds);
  let parts = (time.parts ?? [[0, takeSeconds]]).map(([from, to]) => [cleanTo(from), cleanTo(to)]);
  if (!parts.length) parts = [[0, takeSeconds]];
  const pending = [...(time.holds ?? [])];
  // Laid end to end, forwards; `reverse` only flips the film seconds that go in and come out.
  const rows = [];
  let at = 0;
  const add = (row, length) => { if (length > 1e-9) { rows.push({ ...row, f0: at, f1: at + length }); at += length; } };
  const play = (from, to, part) => add({ kind: 'play', from, to, part, g: curve.film(from) }, curve.film(to) - curve.film(from));
  parts.forEach(([from, to], part) => {
    let done = from;
    for (let i = 0; i < pending.length;) {
      const hold = pending[i];
      if (hold.t < from - 1e-9 || hold.t > to + 1e-9) { i++; continue; }
      pending.splice(i, 1);
      const t = clamp(hold.t, from, to);
      if (hold.kind === 'freeze') {
        play(done, t, part);
        add({ kind: 'freeze', id: hold.id, from: t, to: t, part }, hold.seconds);
      } else {
        const back = Math.min(hold.back, t - from);
        play(done, t, part);
        if (back > 1e-3) add({ kind: 'rewind', id: hold.id, from: t - back, to: t, part, back, turn: back / hold.speed, again: hold.again }, back / hold.speed + back / hold.again);
      }
      done = t;
    }
    play(done, to, part);
  });
  if (!rows.length) rows.push({ kind: 'play', from: parts[0][0], to: parts[0][0], part: 0, g: curve.film(parts[0][0]), f0: 0, f1: 0 });
  const duration = at;
  const { reverse } = time;
  const flip = f => reverse ? duration - f : f;

  function rowAt(x) {
    let low = 0, high = rows.length - 1;
    while (low < high) { const middle = (low + high + 1) >> 1; if (rows[middle].f0 <= x) low = middle; else high = middle - 1; }
    return rows[low];
  }
  function takeIn(row, x) {
    const into = clamp(x - row.f0, 0, row.f1 - row.f0);
    if (row.kind === 'play') return clamp(curve.take(row.g + into), row.from, row.to);
    if (row.kind === 'freeze') return row.from;
    return into < row.turn ? row.to - row.back * smooth(into / row.turn) : Math.min(row.to, row.from + (into - row.turn) * row.again);
  }
  function rateIn(row, x) {
    const into = clamp(x - row.f0, 0, row.f1 - row.f0);
    if (row.kind === 'play') return curve.rate(row.g + into);
    if (row.kind === 'freeze') return 0;
    return into < row.turn ? -row.back * smoothSlope(into / row.turn) / row.turn : row.again;
  }
  function forwardFilmAt(t, after) {
    if (after) {
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (row.kind === 'play' ? t >= row.from - 1e-9 && t <= row.to + 1e-9 : Math.abs(t - row.to) < 1e-9) {
          return row.kind === 'play' ? clamp(row.f0 + curve.film(t) - row.g, row.f0, row.f1) : row.f1;
        }
      }
      return null;
    }
    for (const row of rows) {
      if (row.kind === 'play' && t >= row.from - 1e-9 && t <= row.to + 1e-9) return clamp(row.f0 + curve.film(t) - row.g, row.f0, row.f1);
      if (row.kind !== 'play' && Math.abs(t - row.to) < 1e-9) return row.f0;
    }
    return null;
  }
  const filmAt = (t, after = false) => {
    const x = forwardFilmAt(t, reverse ? !after : after);
    return x === null ? null : flip(x);
  };

  let backward = null;
  const clock = {
    identity: false, time, duration, takeSeconds,
    takeAt(f) { const x = clamp(flip(f), 0, duration); return takeIn(rowAt(x), x); },
    rateAt(f) { const x = clamp(flip(f), 0, duration); const rate = rateIn(rowAt(x), x); return reverse ? -rate : rate; },
    filmAt,
    speedAt: t => curve.rate(curve.film(t)),
    locate(f) {
      const x = clamp(flip(f), 0, duration), row = rowAt(x);
      if (row.kind !== 'play') return x - row.f0 < 1e-9 ? { t: row.to } : { t: row.to, id: row.id, offset: x - row.f0 };
      // Right behind a freeze is a different place than right in front of it, though the take shows the same moment.
      return { t: takeIn(row, x), ...(x - row.f0 < 1e-9 && row.f0 > 0 && { after: true }) };
    },
    /** `near`: a moment the film leaves out goes to the closest one it shows instead of null. */
    place({ t, id, offset, after = false }, { near = false } = {}) {
      const hold = id && rows.find(row => row.id === id);
      if (hold) return flip(clamp(hold.f0 + offset, hold.f0, hold.f1));
      const x = forwardFilmAt(t, after || Boolean(id));
      if (x !== null) return flip(x);
      if (!near) return null;
      let best = 0, distance = Infinity;
      for (const row of rows) {
        for (const [moment, film] of [[row.from, row.f0], [row.to, row.f1]]) if (Math.abs(moment - t) < distance) { distance = Math.abs(moment - t); best = film; }
      }
      return flip(best);
    },
    forward(from, to) {
      if (!(to > from) || reverse) return [];
      const result = [];
      for (const row of rows) {
        if (row.f1 <= from || row.f0 >= to || row.kind === 'freeze') continue;
        let start = Math.max(from, row.f0);
        const end = Math.min(to, row.f1);
        if (row.kind === 'rewind') start = Math.max(start, row.f0 + row.turn);
        if (end > start) result.push([takeIn(row, start), takeIn(row, end), rateIn(row, end)]);
      }
      return result;
    },
    occurrences(t) {
      if (reverse) return [];
      const result = [];
      for (const [index, row] of rows.entries()) {
        if (row.kind === 'freeze') continue;
        if (row.kind === 'rewind') {
          if (t > row.from && t < row.to) result.push({ f: row.f0 + row.turn + (t - row.from) / row.again, rate: row.again });
        } else if (t <= row.to && (t > row.from || (t === row.from && rows[index - 1]?.part !== row.part))) {
          const f = clamp(row.f0 + curve.film(t) - row.g, row.f0, row.f1);
          result.push({ f, rate: rateIn(row, f) });
        }
      }
      return result;
    },
    cutBetween(from, to) {
      if (parts.length < 2) return false;
      const low = Math.min(flip(from), flip(to)), high = Math.max(flip(from), flip(to));
      for (let i = 1; i < rows.length; i++) {
        if (rows[i].part !== rows[i - 1].part && (reverse ? rows[i].f0 >= low && rows[i].f0 < high : rows[i].f0 > low && rows[i].f0 <= high)) return true;
      }
      return false;
    },
    partAround(f) {
      if (parts.length < 2) return [0, Infinity];
      const all = this.spans;
      const { part } = all.findLast(span => span.f0 <= f + 1e-9) ?? all[0];
      const mine = all.filter(span => span.part === part);
      return [mine[0].f0, mine.at(-1) === all.at(-1) ? Infinity : mine.at(-1).f1];
    },
    /** The stretches in which the take runs backwards, as [{ f0, f1, from, to }] with take seconds from > to (`eased` in a rewind); for sounds (back-sound.mjs). */
    get backward() {
      return backward ??= rows.flatMap(row => {
        if (row.kind === 'freeze') return [];
        if (row.kind === 'rewind') return reverse ? [{ f0: duration - row.f1, f1: duration - row.f0 - row.turn, from: row.to, to: row.from }] : [{ f0: row.f0, f1: row.f0 + row.turn, from: row.to, to: row.from, eased: true }];
        return reverse ? [{ f0: duration - row.f1, f1: duration - row.f0, from: row.to, to: row.from }] : [];
      }).sort((a, b) => a.f0 - b.f0);
    },
    get spans() {
      const spans = rows.map(({ kind, id, f0, f1, from, to, part }) => reverse
        ? { kind, id, f0: duration - f1, f1: duration - f0, from: to, to: from, part } : { kind, id, f0, f1, from, to, part });
      return reverse ? spans.reverse() : spans;
    },
  };
  return clock;
}

// ── Edits ── each returns a new film.time (or undefined for none); what hangs on film seconds is moved by film-retime.mjs.
const withTime = (time, change) => normalizeFilmTime({ ...time, ...change });

/** Keys the speed at take second `t`, or changes the key there. Without `ease` a key keeps its own. */
export function putSpeedKey(time, t, v, ease, snap = 1 / 128) {
  const keys = time?.speed ?? [];
  const old = keys.find(key => Math.abs(key.t - t) <= snap);
  return withTime(time, { speed: [...keys.filter(key => key !== old), { t: old?.t ?? t, v, ease: ease ?? old?.ease }] });
}
export const dropSpeedKeys = (time, times) => withTime(time, { speed: (time?.speed ?? []).filter(key => !times.some(t => Math.abs(t - key.t) <= SAME)) });
/** The take seconds of the speed keys that make the slow or fast stretch around take second `t`: out to normal speed on both sides. */
export function slowMotionAround(time, t) {
  const keys = time?.speed ?? [];
  if (!keys.length) return [];
  const plain = key => Math.abs(key.v - 1) < 0.02;
  let from = keys.findLastIndex(key => key.t <= t + SAME), to = keys.findIndex(key => key.t >= t - SAME);
  if (from < 0) from = 0;
  if (to < 0) to = keys.length - 1;
  // Between two dips, or outside them, it runs at normal speed already.
  if (plain(keys[from]) && plain(keys[to]) && (from !== to || t < keys[from].t - SAME || t > keys[to].t + SAME)) return [];
  if (from === to && plain(keys[from])) {
    // Exactly on the edge of a dip means that dip.
    if (keys[to + 1] && !plain(keys[to + 1])) to++; else if (keys[from - 1] && !plain(keys[from - 1])) from--; else return [keys[from].t];
  }
  while (from > 0 && !plain(keys[from])) from--;
  while (to < keys.length - 1 && !plain(keys[to])) to++;
  // An edge that another dip leans on stays.
  if (from > 0 && plain(keys[from]) && !plain(keys[from - 1])) from++;
  if (to < keys.length - 1 && plain(keys[to]) && !plain(keys[to + 1])) to--;
  return keys.slice(from, to + 1).map(key => key.t);
}
export const moveSpeedKey = (time, from, to, v) =>
  withTime(time, { speed: (time?.speed ?? []).map(key => Math.abs(key.t - from) <= SAME ? { ...key, t: Math.max(0, to), ...(v !== undefined && { v }) } : key) });
/** The keys at take seconds `times` made `factor` times as fast, each inside the range. */
export const scaleSpeedKeys = (time, times, factor) => withTime(time, { speed: (time?.speed ?? []).map(key =>
  times.some(t => Math.abs(key.t - t) <= SAME) ? { ...key, v: Math.round(clamp(key.v * factor, SPEED_RANGE.min, SPEED_RANGE.max) * 1000) / 1000 } : key) });
export const easeSpeedKey = (time, t, ease) => withTime(time, { speed: (time?.speed ?? []).map(key => Math.abs(key.t - t) <= SAME ? { ...key, ease } : key) });

/**
 * Ready-made ramps, as [seconds from the moment, speed]; null takes whatever speed the film already has there. Snap, Slam and Drift are
 * the sharp ones, the last two the ones this editor had before.
 * `name` is the button under Slow motion, `label` the command, the undo step and the message.
 */
export const SPEED_RECIPES = Object.freeze({
  dip: { name: 'Dip', label: 'Slow motion: dip', title: 'Down to 0.1× and back', keys: [[-0.5, null], [0, 0.1], [0.5, null]] },
  snap: { name: 'Snap', label: 'Slow motion: snap', title: 'Fast to 0.2×, hold, fast back', keys: [[-0.45, null], [-0.12, 0.2], [0.28, 0.2], [0.65, null]] },
  slam: { name: 'Slam', label: 'Slow motion: slam', title: 'Almost stops, then speeds up', keys: [[-0.2, null], [-0.03, 0.08], [0.26, 0.08], [0.7, 1.6], [1.1, null]] },
  drift: { name: 'Drift', label: 'Slow motion: drift', title: 'Slowly to 0.35× and back', keys: [[-1.4, null], [-0.3, 0.35], [0.5, 0.35], [1.9, null]] },
  velocity: { name: 'Speed ramp', label: 'Speed ramp', title: 'Fast, slow, fast', keys: [[-0.8, null], [-0.3, 2], [0, 0.2], [0.45, 0.25], [0.85, 2], [1.25, null]] },
  ending: { name: 'Slow to the end', label: 'Slow motion to the end', title: 'Down to 0.25× until the end', keys: [[0, null], [0.8, 0.25]] },
});
/** Puts a recipe on take second `t`, replacing the keys inside its reach. */
export function applySpeedRecipe(time, id, t, takeSeconds) {
  const recipe = SPEED_RECIPES[id];
  if (!recipe) return time;
  const { speedAt } = createFilmClock(time ?? { speed: [{ t: 0, v: 1 }] }, takeSeconds);
  const placed = recipe.keys.map(([offset, v]) => ({ t: t + offset, v: v ?? speedAt(clamp(t + offset, 0, takeSeconds)) })).filter(key => key.t >= 0 && key.t <= takeSeconds);
  if (!placed.length) return time;
  const from = t + recipe.keys[0][0] - SAME, to = t + recipe.keys.at(-1)[0] + SAME;
  // An open end (Slow ending) also replaces everything after it.
  const open = recipe.keys.at(-1)[1] !== null;
  return withTime(time, { speed: [...(time?.speed ?? []).filter(key => key.t < from || (!open && key.t > to)), ...placed] });
}

export const addFreeze = (time, t, seconds) => withTime(time, { holds: [...(time?.holds ?? []), { t, kind: 'freeze', seconds }] });
export const addRewind = (time, t, { back = 1, speed = 2, again = 1 } = {}) => withTime(time, { holds: [...(time?.holds ?? []), { t, kind: 'rewind', back, speed, again }] });
export const changeHold = (time, id, change) => withTime(time, { holds: (time?.holds ?? []).map(hold => hold.id === id ? { ...hold, ...change } : hold) });
export const dropHold = (time, id) => withTime(time, { holds: (time?.holds ?? []).filter(hold => hold.id !== id) });
export const toggleReverse = time => withTime(time, { reverse: !time?.reverse });

/**
 * Keeps only the film `ranges` [[from, to], ...] (film seconds) and closes the gaps: one range trims the film, two cut a piece out of
 * it. A freeze that is cut through keeps the part that is left; a rewind that is cut through goes. Null when nothing would be left.
 */
export function keepFilm(clock, ranges) {
  const { time, duration, takeSeconds } = clock;
  const inside = cleanParts(ranges).map(([from, to]) => [from, Math.min(to, duration)]).filter(([from, to]) => to - from > 1e-6);
  if (inside.reduce((sum, [from, to]) => sum + to - from, 0) < MIN_FILM_SECONDS) return null;
  const parts = [];
  const left = new Map();
  for (const span of clock.spans) {
    for (const [from, to] of inside) {
      const start = Math.max(from, span.f0), end = Math.min(to, span.f1);
      if (end - start <= 1e-6) continue;
      if (span.kind === 'play') {
        const a = start === span.f0 ? span.from : clock.takeAt(start), b = end === span.f1 ? span.to : clock.takeAt(end);
        parts.push([Math.min(a, b), Math.max(a, b)]);
      } else {
        const moment = Math.max(span.from, span.to);
        parts.push([moment, moment]);
        left.set(span.id, (left.get(span.id) ?? 0) + end - start);
      }
    }
  }
  const kept = cleanParts(parts);
  const lengths = new Map(clock.spans.filter(span => span.id).map(span => [span.id, span.f1 - span.f0]));
  const holds = (time?.holds ?? []).flatMap(hold => {
    // One the film did not show stays asleep until the whole take is back.
    if (!lengths.has(hold.id)) return [hold];
    const seconds = left.get(hold.id) ?? 0;
    if (hold.kind === 'freeze') {
      if (seconds > 1e-6) return [{ ...hold, seconds }];
    } else if (seconds > lengths.get(hold.id) - 1e-6) return [hold];
    return kept.some(([from, to]) => hold.t >= from - 1e-6 && hold.t <= to + 1e-6) ? [] : [hold];
  });
  const whole = kept.length === 1 && kept[0][0] <= 1e-6 && kept[0][1] >= takeSeconds - 1e-6;
  return { time: normalizeFilmTime({ ...time, holds, parts: whole ? undefined : kept }) };
}
/** The whole take again; speed changes, freezes and rewinds stay. */
export const wholeTake = time => withTime(time, { parts: undefined });
/** How much of the take the film leaves out, in take seconds. */
export function takeLeftOut(time, takeSeconds) {
  if (!time?.parts) return 0;
  return Math.max(0, takeSeconds - time.parts.reduce((sum, [from, to]) => sum + Math.min(to, takeSeconds) - Math.min(from, takeSeconds), 0));
}

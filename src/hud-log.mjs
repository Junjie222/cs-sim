// What the player's HUD showed while a take was recorded, as far as its frames do not say it already: the held movement binds, ammo, the
// weapons carried, armour, money, the score, how far the gun's error opens the crosshair and which enemies the radar knew. A take keeps it as `hud`: { version, rows }, a row
// [tick, { what changed }] only where something did. Takes made before 2026-12-26 have none.

/** The held movement binds, one bit each. */
export const HOLD_BITS = Object.freeze({ edgebug: 1, jumpbug: 2, edgejump: 4, pixelSurf: 8 });
/** Beside them in the same number: the player slides along a pixel right now. */
export const SURFING = 16;
/** The round's winner as a number: nobody yet, one side, or a draw. */
export const WINNERS = Object.freeze([null, 'ct', 't', 'draw']);
/** `seen` of a radar that shows every enemy. */
export const SEES_ALL = -1;
/** `bloom` of a weapon without CS2 numbers. */
export const NO_BLOOM = -1;

const VERSION = 1;
const WHOLE = 1e9;
// Whole numbers with what they may be. A weapon slot is -1 when nothing is carried there.
const NUMBERS = Object.freeze({
  holds: [0, 31], ammo: [0, 9999], reserve: [0, 9999], primary: [-1, 9999], sidearm: [-1, 9999], melee: [-1, 9999], grenade: [-1, 9999],
  armor: [0, 100], money: [0, WHOLE], ct: [0, 999], t: [0, 999], ctAlive: [0, 99], tAlive: [0, 99], round: [0, 9999], winner: [0, 3], kills: [0, 9999], seen: [-1, 511],
  // In pixels of a picture 1080 high.
  bloom: [-1, 1080],
});
const NAMES = Object.freeze(Object.keys(NUMBERS));
// What appears for a moment: an object of its own each time, so the same number twice is two of them.
// `reset` is a new round or a new start: nothing seen before it counts.
const MOMENTS = Object.freeze(['takeoff', 'paid', 'jump', 'reset']);
const JUMP_TEXT = 120;
const MAX_BOTS = 9;

const whole = (value, [min, max]) => Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : Math.max(0, min);
const textOf = value => String(value ?? '').slice(0, JUMP_TEXT);
// A moment as the take keeps it: a take-off speed, an amount of money, the lines about a jump, or only that it was.
const PACK = {
  takeoff: ({ speed }) => whole(speed, [0, 99999]),
  paid: ({ delta }) => whole(delta, [-WHOLE, WHOLE]),
  jump: ({ headline, detail, isNewPb }) => [textOf(headline), textOf(detail), isNewPb ? 1 : 0],
  reset: () => 1,
};
const jumpRow = value => Array.isArray(value) && value.length === 3 && [0, 1].every(i => typeof value[i] === 'string' && value[i].length <= JUMP_TEXT);
const VALID = {
  takeoff: value => Number.isInteger(value) && value >= 0 && value <= 99999,
  paid: value => Number.isInteger(value) && Math.abs(value) <= WHOLE,
  jump: jumpRow,
  reset: value => value === 1,
};

/**
 * One tick of the HUD, copied out of the running game. `next` is filled by the caller, `sample()` gives a copy that never changes:
 * the same one as long as nothing did, so a tick without news makes no garbage.
 */
export function createHudSampler() {
  const next = {}, moments = {};
  let last = null;
  return {
    next, moments,
    sample() {
      for (const name of NAMES) next[name] = whole(next[name], NUMBERS[name]);
      if (last && NAMES.every(name => last[name] === next[name]) && MOMENTS.every(name => last[name] === (moments[name] ?? null))) return last;
      const copy = { ...next };
      for (const name of MOMENTS) copy[name] = moments[name] ?? null;
      return last = Object.freeze(copy);
    },
  };
}

/** Collects the samples of a recording. `add(tick, sample)` keeps what differs from the tick before. */
export function createHudLog() {
  const rows = [];
  let last = null, textLength = 0;
  return {
    get textLength() { return textLength; },
    add(tick, sample) {
      if (!sample || sample === last) return;
      const changed = {};
      for (const name of NAMES) if (sample[name] !== last?.[name]) changed[name] = sample[name];
      // What was already showing as the recording began has no moment in it.
      if (last) for (const name of MOMENTS) if (sample[name] && sample[name] !== last[name]) changed[name] = PACK[name](sample[name]);
      last = sample;
      if (!Object.keys(changed).length) return;
      const row = [tick, changed];
      rows.push(row);
      textLength += JSON.stringify(row).length + 1;
    },
    finish: () => rows.length ? { version: VERSION, rows } : undefined,
  };
}

/** The HUD of a take file, or undefined when it has none or not one this version can read: the take opens either way. */
export function normalizeHudLog(value, frameCount) {
  if (value?.version !== VERSION || !Array.isArray(value.rows) || !value.rows.length || value.rows.length > frameCount) return undefined;
  const rows = [];
  let previous = -1;
  for (const row of value.rows) {
    if (!Array.isArray(row) || row.length !== 2) return undefined;
    const [tick, from] = row;
    if (!Number.isInteger(tick) || tick <= previous || tick >= frameCount || !from || typeof from !== 'object') return undefined;
    const changed = {};
    for (const name of NAMES) {
      if (from[name] === undefined) continue;
      const [min, max] = NUMBERS[name];
      if (!Number.isInteger(from[name]) || from[name] < min || from[name] > max) return undefined;
      changed[name] = from[name];
    }
    for (const name of MOMENTS) {
      if (from[name] === undefined) continue;
      if (!VALID[name](from[name])) return undefined;
      changed[name] = name === 'jump' ? [from.jump[0], from.jump[1], from.jump[2] ? 1 : 0] : from[name];
    }
    // The first row says everything, or the ticks up to the next change would have to be guessed.
    if (previous < 0 && NAMES.some(name => changed[name] === undefined)) return undefined;
    rows.push([tick, changed]);
    previous = tick;
  }
  return { version: VERSION, rows };
}

// Every row as the whole HUD from its tick on, worked out once per take.
const statesByTake = new WeakMap();
function statesOf(replay) {
  let states = statesByTake.get(replay);
  if (states) return states;
  states = [];
  let state = { surfedTick: -Infinity, seenTicks: new Array(MAX_BOTS).fill(-1) };
  for (const [tick, changed] of replay.hud?.rows ?? []) {
    const before = state;
    state = { ...before, ...changed, tick };
    for (const name of MOMENTS) if (changed[name] !== undefined) state[`${name}Tick`] = tick;
    if ((before.holds & SURFING) && !(state.holds & SURFING)) state.surfedTick = tick - 1;
    if (changed.reset) state.seenTicks = new Array(MAX_BOTS).fill(-1);
    else if (changed.seen !== undefined && before.seen !== undefined && before.seen !== changed.seen) {
      state.seenTicks = before.seenTicks.map((last, i) => before.seen & 1 << i && !(state.seen & 1 << i) ? tick - 1 : last);
    }
    states.push(state);
  }
  statesByTake.set(replay, states);
  return states;
}
const holding = new WeakMap();
/** The last state that begins at or before `tick`, as its place in the list; -1 before the first. */
function placeAt(states, tick) {
  let low = 0, high = states.length;
  while (low < high) { const middle = (low + high) >> 1; if (states[middle].tick <= tick + 1e-6) low = middle + 1; else high = middle; }
  return low - 1;
}

/**
 * The HUD at `tick` of a take (it may lie between two), or null: every number above, `takeoff`, `paid` and `jump` [headline, detail, best]
 * with the tick they came at (`takeoffTick` …), `surfedTick` the last one on a pixel before this, and per enemy in `seenTicks` the
 * last tick the radar had it before it lost it.
 */
export function hudAt(replay, tick) {
  const states = statesOf(replay);
  return states[placeAt(states, tick)] ?? null;
}
/** The tick of the last shot that took a round out of the weapon still held at `tick`, not further back than `ticks`; else -1. */
export function shotTickBefore(replay, tick, ticks) {
  const states = statesOf(replay);
  for (let i = placeAt(states, tick); i > 0 && states[i].tick >= tick - ticks; i--) {
    if (states[i].ammo < states[i - 1].ammo && replay.frames[states[i].tick].weapon === replay.frames[states[i - 1].tick].weapon) return states[i].tick;
  }
  return -1;
}
/** Whether a take knows which binds were held, and whether the edge jump one was used in it at all. */
export const hasHudLog = replay => Boolean(replay?.hud?.rows.length);
export function usesEdgeJump(replay) {
  if (!hasHudLog(replay)) return false;
  if (!holding.has(replay)) holding.set(replay, replay.hud.rows.some(([, { holds = 0 }]) => holds & HOLD_BITS.edgejump));
  return holding.get(replay);
}

const ticksByType = new WeakMap();
/** Seconds since the last event of a type at or before `tick`, Infinity without one. */
export function eventAge(replay, type, tick) {
  let types = ticksByType.get(replay);
  if (!types) {
    types = new Map();
    for (const event of replay.events ?? []) if (types.has(event.type)) types.get(event.type).push(event.tick); else types.set(event.type, [event.tick]);
    ticksByType.set(replay, types);
  }
  const ticks = types.get(type);
  if (!ticks) return Infinity;
  let low = 0, high = ticks.length;
  while (low < high) { const middle = (low + high) >> 1; if (ticks[middle] <= tick + 1e-6) low = middle + 1; else high = middle; }
  return low ? (tick - ticks[low - 1]) / replay.tickRate : Infinity;
}

/** How long a bind shines after what it is for happened, as in the game. */
export const HIT_SECONDS = 0.55;
export const SURF_SECONDS = 0.4;
/** { held, hit } at `tick`: the binds held down and those that just did something, as HOLD_BITS. Null for a take that does not know. */
export function holdsAt(replay, tick) {
  const hud = hudAt(replay, tick);
  if (!hud) return null;
  let hit = hud.holds & SURFING || (tick - hud.surfedTick) / replay.tickRate < SURF_SECONDS ? HOLD_BITS.pixelSurf : 0;
  for (const type of ['edgebug', 'jumpbug', 'edgejump']) if (eventAge(replay, type, tick) < HIT_SECONDS) hit |= HOLD_BITS[type];
  return { held: hud.holds & 15, hit };
}

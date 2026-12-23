// Multi-key selection for the camera path timeline.
// Supports single click, Ctrl+click toggle, Shift+click range extension, drag-sweep selection,
// batch shift, and pruning after edits/deletions.

const SAME_KEY = 1e-3;

const sameTime = (a, b) => Math.abs(a - b) <= SAME_KEY;
const sortUnique = list => {
  const sorted = [...list].filter(Number.isFinite).sort((a, b) => a - b);
  const out = [];
  for (const t of sorted) if (!out.length || !sameTime(out.at(-1), t)) out.push(t);
  return out;
};

export function createKeyPicks() {
  return { times: [], anchor: null };
}

export function isKeyPicked(picks, t) {
  return Boolean(picks?.times?.some(entry => sameTime(entry, t)));
}

/** Handles clicking a camera key marker: alone picks it, Ctrl toggles, Shift extends from anchor. */
export function clickKeyPick(picks, allTimes, t, { toggle = false, extend = false } = {}) {
  const sorted = sortUnique(allTimes);
  const hit = sorted.find(entry => sameTime(entry, t));
  if (hit === undefined) {
    return toggle ? picks : createKeyPicks();
  }
  if (extend && picks?.anchor !== null && picks?.anchor !== undefined) {
    const start = Math.min(picks.anchor, hit);
    const end = Math.max(picks.anchor, hit);
    const range = sorted.filter(entry => entry >= start - SAME_KEY && entry <= end + SAME_KEY);
    return { times: range, anchor: picks.anchor };
  }
  if (toggle) {
    const exists = isKeyPicked(picks, hit);
    const times = exists
      ? picks.times.filter(entry => !sameTime(entry, hit))
      : sortUnique([...(picks?.times ?? []), hit]);
    return { times, anchor: hit };
  }
  return { times: [hit], anchor: hit };
}

/** Selects every key inside [from, to] (either direction), optionally unioned with `beside`. */
export function sweepKeyPicks(allTimes, from, to, beside = []) {
  const sorted = sortUnique(allTimes);
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  const inside = sorted.filter(entry => entry >= low - SAME_KEY && entry <= high + SAME_KEY);
  const kept = beside.filter(entry => sorted.some(key => sameTime(key, entry)));
  const times = sortUnique([...kept, ...inside]);
  return { times, anchor: times[0] ?? null };
}

/** Keeps only picked times that still exist in `allTimes`. */
export function keepKeyPicks(picks, allTimes) {
  const sorted = sortUnique(allTimes);
  const times = (picks?.times ?? []).filter(entry => sorted.some(key => sameTime(key, entry)));
  const anchor = picks?.anchor !== null && picks?.anchor !== undefined && sorted.some(key => sameTime(key, picks.anchor))
    ? picks.anchor
    : (times[0] ?? null);
  return { times, anchor };
}

/** Moves all picked times by `delta` seconds. */
export function shiftKeyPicks(picks, delta) {
  return {
    times: (picks?.times ?? []).map(entry => Math.round((entry + delta) * 1e4) / 1e4),
    anchor: picks?.anchor !== null && picks?.anchor !== undefined ? Math.round((picks.anchor + delta) * 1e4) / 1e4 : null,
  };
}

/** The playhead counts as on a key this close to it (seconds), for deleting the key or changing its ease. */
export const ON_KEY_SECONDS = 0.1;
const NO_KEYS = Object.freeze([]);

/** The keys an edit means: the picked ones, or the one the playhead is on. */
export function targetKeyTimes(picks, keys, playhead, reach = ON_KEY_SECONDS) {
  if (picks?.times?.length) return picks.times;
  let best;
  for (const { t } of keys) if (Math.abs(t - playhead) <= reach && (best === undefined || Math.abs(t - playhead) < Math.abs(best - playhead))) best = t;
  return best === undefined ? NO_KEYS : [best];
}

/** The part of the path a segment preview plays: between the picked keys, around a single picked key, or the segment at the playhead. */
export function previewSpan(picks, allTimes, playhead) {
  const times = sortUnique(allTimes);
  if (times.length < 2) return null;
  const picked = picks?.times ?? [];
  if (picked.length >= 2) return { start: picked[0], end: picked.at(-1) };
  if (picked.length === 1) {
    const at = times.findIndex(t => sameTime(t, picked[0]));
    if (at >= 0) return { start: times[Math.max(0, at - 1)], end: times[Math.min(times.length - 1, at + 1)] };
  }
  for (let i = 0; i < times.length - 1; i++) {
    if (playhead >= times[i] - SAME_KEY && playhead <= times[i + 1] + SAME_KEY) return { start: times[i], end: times[i + 1] };
  }
  return { start: times[0], end: times.at(-1) };
}

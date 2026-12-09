// Which timeline tracks the editor shows. Every track can be hidden (View > ... track, the eye on its header, or the
// Tracks menu); the choice is kept in localStorage. A hidden track also hides its outliner list.

export const TRACKS = Object.freeze([
  Object.freeze({ id: 'highlights', label: 'Highlights' }),
  Object.freeze({ id: 'kills', label: 'Kills' }),
  Object.freeze({ id: 'path', label: 'Camera path' }),
  Object.freeze({ id: 'cuts', label: 'Cuts' }),
  Object.freeze({ id: 'speed', label: 'Speed ramp' }),
]);
export const TRACK_IDS = Object.freeze(TRACKS.map(track => track.id));
/** Hidden until the take has cuts or you add one: cuts are an option of the Camera page now. */
export const DEFAULT_HIDDEN_TRACKS = Object.freeze(['cuts']);

/** The set of hidden track ids in a stored value { hidden: [...] }; anything malformed falls back to the defaults. */
export function normalizeHiddenTracks(stored) {
  if (!stored || typeof stored !== 'object' || !Array.isArray(stored.hidden)) return new Set(DEFAULT_HIDDEN_TRACKS);
  return new Set(stored.hidden.filter(id => TRACK_IDS.includes(id)));
}

/** The stored form of a set of hidden tracks, in timeline order. */
export const storedTracks = hidden => ({ hidden: TRACK_IDS.filter(id => hidden.has(id)) });

/**
 * Where each visible track sits: `index[id]` is its row (0 is the first row under the ruler) and `count` is how many rows
 * there are. A hidden track has no row.
 */
export function trackLayout(hidden) {
  const index = {};
  let count = 0;
  for (const id of TRACK_IDS) {
    if (hidden.has(id)) index[id] = 0;
    else index[id] = count++;
  }
  return { count, index, hidden: TRACK_IDS.filter(id => hidden.has(id)) };
}

/** A copy of `hidden` with `id` shown (visible = true) or hidden. */
export function withTrack(hidden, id, visible) {
  const next = new Set(hidden);
  if (!TRACK_IDS.includes(id)) return next;
  if (visible) next.delete(id);
  else next.add(id);
  return next;
}

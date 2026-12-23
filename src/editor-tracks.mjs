// Which timeline tracks the editor shows. Every track can be hidden (View > ... track, the eye on its header, or the
// Tracks menu); the choice is kept in localStorage. A hidden track also hides its outliner list. Tracks a feature registers
// (editor-registry.mjs) come after these, and only while there is something on them: `ids` is the list with them in it.

import { cameraId, camerasOf } from './film-cameras.mjs';

export const TRACKS = Object.freeze([
  Object.freeze({ id: 'highlights', label: 'Highlights' }),
  Object.freeze({ id: 'kills', label: 'Kills' }),
  Object.freeze({ id: 'path', label: 'Camera path' }),
  Object.freeze({ id: 'effects', label: 'Effects' }),
]);
export const TRACK_IDS = Object.freeze(TRACKS.map(track => track.id));
/** Tracks of the old editor. A stored choice that names one was made there, where the camera path could be off without being asked for. */
const OLD_TRACKS = Object.freeze(['cuts', 'speed']);

/**
 * The set of hidden track ids in a stored value { hidden: [...] }; ids that are no longer tracks (cuts, speed) are dropped, and
 * a choice from when they were tracks shows the camera path again, so its keys are never missing from the timeline.
 */
export function normalizeHiddenTracks(stored, ids = TRACK_IDS) {
  if (!stored || typeof stored !== 'object' || !Array.isArray(stored.hidden)) return new Set();
  const old = stored.hidden.some(id => OLD_TRACKS.includes(id));
  return new Set(stored.hidden.filter(id => ids.includes(id) && !(old && id === 'path')));
}

/**
 * The tracks that got a camera key they did not have in `before`: 'path', and 'lens' and 'roll' for keys of their own. A film
 * that was just loaded (no `before`) and another camera being chosen add nothing.
 */
export function newlyKeyedTracks(before, after) {
  if (!before || (before.camera === after.camera && before.others === after.others)) return [];
  const old = new Map(camerasOf(before).map(camera => [cameraId(camera), camera]));
  const grew = keysOf => camerasOf(after).some(camera => (keysOf(camera)?.length ?? 0) > (keysOf(old.get(cameraId(camera)))?.length ?? 0));
  return [['path', camera => camera?.keys], ['lens', camera => camera?.tracks?.lens], ['roll', camera => camera?.tracks?.roll]]
    .filter(([, keysOf]) => grew(keysOf)).map(([id]) => id);
}

/** The stored form of a set of hidden tracks, in timeline order. */
export const storedTracks = (hidden, ids = TRACK_IDS) => ({ hidden: ids.filter(id => hidden.has(id)) });

/**
 * Where each visible track sits: `index[id]` is its row (0 is the first row under the ruler) and `count` is how many rows
 * there are. A hidden track has no row.
 */
export function trackLayout(hidden, ids = TRACK_IDS) {
  const index = {};
  let count = 0;
  for (const id of ids) {
    if (hidden.has(id)) index[id] = 0;
    else index[id] = count++;
  }
  return { count, index, hidden: ids.filter(id => hidden.has(id)) };
}

/** A copy of `hidden` with `id` shown (visible = true) or hidden. */
export function withTrack(hidden, id, visible, ids = TRACK_IDS) {
  const next = new Set(hidden);
  if (!ids.includes(id)) return next;
  if (visible) next.delete(id);
  else next.add(id);
  return next;
}

/**
 * The hidden set that leaves only `id` of the tracks in `ids` on screen; once it is the only one, the set that shows them all again.
 * Tracks outside `ids` (nothing on them now) keep what they have.
 */
export function soloTrack(hidden, id, ids = TRACK_IDS) {
  const alone = !hidden.has(id) && ids.every(other => other === id || hidden.has(other));
  const next = new Set(hidden);
  for (const other of ids) if (alone || other === id) next.delete(other); else next.add(other);
  return next;
}

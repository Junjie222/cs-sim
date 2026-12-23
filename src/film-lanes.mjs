// The camera's and the effects' keys as lanes of the one selection (film-selection.mjs says what an adapter answers).
import { anchorCameraPose } from './camera-rig.mjs';
import { normalizeCameraKeys } from './editor-camera.mjs';
import { dropCameraKeys, KEY_SNAP_SECONDS, moveCameraKeys, putCameraKey, withCamera } from './film-model.mjs';
import { keyRows, moveKeyTime, normalizeLookTracks } from './look-tracks.mjs';

const at = (times, t) => times.some(other => Math.abs(other - t) <= 1e-3);
const moved = (times, delta) => times.map(t => t + delta);

/** `subjectAt(film)` gives the player's place by film second, for a pasted key of a camera that tracks him. */
export function cameraLaneKeys(subjectAt = () => undefined) {
  const change = (film, patch) => patch && { camera: withCamera(film, patch).camera };
  return {
    times: film => film.camera.keys.map(key => key.t),
    move(film, times, delta) {
      const next = change(film, moveCameraKeys(film.camera, times, delta));
      return next && { change: next, times: moved(times, delta) };
    },
    drop: (film, times) => change(film, dropCameraKeys(film.camera, times)),
    copy: (film, times) => film.camera.keys.filter(key => at(times, key.t)),
    paste(film, items, delta) {
      let next = film;
      const times = [];
      for (const { ease, anchor: _old, ...item } of items) {
        const t = item.t + delta;
        const place = subjectAt(film)?.(t);
        // A key on the same spot is replaced, ease and all.
        const keys = next.camera.keys.filter(key => Math.abs(key.t - t) > KEY_SNAP_SECONDS);
        const { keys: placed } = putCameraKey({ ...next.camera, keys }, anchorCameraPose({ ...item, t, ...(ease && { ease }) }, place));
        next = withCamera(next, { keys: normalizeCameraKeys(placed) });
        times.push(t);
      }
      return { change: { camera: next.camera }, times };
    },
  };
}

export function effectLaneKeys() {
  const each = (film, change) => ({ lookTracks: normalizeLookTracks(Object.fromEntries(Object.entries(film.lookTracks).map(([prop, keys]) => [prop, change(keys, prop)]))) });
  return {
    times: film => keyRows(film.lookTracks).map(row => row.t),
    move(film, times, delta) {
      if (!delta) return null;
      // The one in front moves first, so a key never lands on one that is about to move too.
      const order = [...times].sort((a, b) => delta > 0 ? b - a : a - b);
      return { change: { lookTracks: order.reduce((tracks, t) => moveKeyTime(tracks, t, t + delta, 1e-3), film.lookTracks) }, times: moved(times, delta) };
    },
    drop: (film, times) => each(film, keys => keys.filter(key => !at(times, key.t))),
    copy: (film, times) => keyRows(film.lookTracks).filter(row => at(times, row.t)).map(row => ({ t: row.t,
      keys: Object.fromEntries(row.props.map(prop => [prop, film.lookTracks[prop].find(key => Math.abs(key.t - row.t) <= 1e-3)])) })),
    paste(film, items, delta) {
      const tracks = { ...film.lookTracks };
      for (const item of items) for (const [prop, key] of Object.entries(item.keys)) {
        const t = item.t + delta;
        tracks[prop] = [...(tracks[prop] ?? []).filter(other => Math.abs(other.t - t) > KEY_SNAP_SECONDS), { ...key, t }];
      }
      return { change: { lookTracks: normalizeLookTracks(tracks) }, times: items.map(item => item.t + delta) };
    },
  };
}

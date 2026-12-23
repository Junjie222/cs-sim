// The Lens and Roll lanes: the value over the film as a line, with a mark on every key. Marks are dragged sideways in time and up or down
// for their value, and take part in the editor's one selection. What is in a track is in camera-tracks.mjs.
import { CAMERA_TRACKS, changeTrackKeys, dropTrackKeys, putTrackKey, TRACK_EASES, trackLaneKeys, trackValue } from './camera-tracks.mjs';
import { fovOfLens, lensOfFov, lensText } from './lens.mjs';
import { formatTime } from './timecode.mjs';

const EASE_NAMES = { smooth: 'Smooth', linear: 'Straight', hold: 'Hold, then jump' };
const NS = 'http://www.w3.org/2000/svg';
const near = (times, t) => times.some(other => Math.abs(other - t) <= 1e-3);
/** How each track is shown: `up` is what makes the line go up (a longer lens, a turn to the left), `least` the smallest range the lane covers. */
const SHOWN = {
  lens: { order: 2.1, text: lensText, up: fov => Math.log(lensOfFov(fov)), down: value => fovOfLens(Math.exp(value)), least: 0.7, stick: value => Math.log(Math.max(1, Math.round(Math.exp(value)))) },
  roll: { order: 2.2, text: degrees => `${Math.round(degrees * 10) / 10}°`, up: v => v, down: v => v, least: 30, stick: value => Math.round(value) },
};
export const trackText = (id, v) => SHOWN[id].text(v);

/** The span of the lane, in what makes the line go up: [bottom, top]. */
export function trackRange(id, keys) {
  const { up, least } = SHOWN[id];
  const values = keys.map(key => up(key.v));
  const low = Math.min(...values), high = Math.max(...values), pad = Math.max((high - low) * 0.15, (least - (high - low)) / 2);
  return [low - pad, high + pad];
}
/** The value `pixels` above `v` on a lane `height` pixels high that spans `range`, in whole millimetres or degrees unless `free`. */
export function liftedValue(id, v, pixels, height, range, { free = false } = {}) {
  const { up, down, stick } = SHOWN[id];
  const { min, max } = CAMERA_TRACKS[id];
  const at = up(v) + pixels / Math.max(1, height) * (range[1] - range[0]);
  return Math.min(max, Math.max(min, down(free ? at : stick(at))));
}

export function createCameraTrackLane({ editor, id, openPage = () => {} }) {
  const { up } = SHOWN[id];
  const { name } = CAMERA_TRACKS[id];
  let host, line, keyHost, lane;
  const keysNow = () => editor.film.camera.tracks?.[id] ?? [];
  const lineOf = (keys, range, duration) => {
    const height = v => 100 - 100 * (up(v) - range[0]) / (range[1] - range[0]);
    const points = [`M0 ${height(keys[0].v).toFixed(2)}`];
    for (const [i, key] of keys.entries()) {
      points.push(`L${(1000 * key.t / duration).toFixed(2)} ${height(key.v).toFixed(2)}`);
      const next = keys[i + 1];
      if (!next || key.v === next.v) continue;
      if (key.ease === 'hold') { points.push(`L${(1000 * next.t / duration).toFixed(2)} ${height(key.v).toFixed(2)}`); continue; }
      for (let n = 1; n < 16; n++) { const t = key.t + (next.t - key.t) * n / 16; points.push(`L${(1000 * t / duration).toFixed(2)} ${height(trackValue(id, keys, t)).toFixed(2)}`); }
    }
    return `${points.join('')}L1000 ${height(keys.at(-1).v).toFixed(2)}`;
  };
  function lift(mark, key, times) {
    const { film: { camera }, duration } = editor;
    const height = keyHost.getBoundingClientRect().height;
    const range = trackRange(id, camera.tracks[id]);
    const place = v => `${100 - 100 * (up(v) - range[0]) / (range[1] - range[0])}%`;
    let tracks = camera.tracks;
    return {
      move(pixels, event) {
        const moved = up(liftedValue(id, key.v, pixels, height, range, { free: event.shiftKey })) - up(key.v);
        tracks = changeTrackKeys(camera, id, times, other => ({ v: SHOWN[id].down(up(other.v) + moved) }));
        for (const other of keyHost.querySelectorAll('.time-key')) other.style.top = place(trackValue(id, tracks[id], Number(other.dataset.t)));
        mark.dataset.speed = trackText(id, trackValue(id, tracks[id], key.t));
        line.setAttribute('d', lineOf(tracks[id], range, duration));
      },
      done() { if (tracks === camera.tracks || !editor.editCamera(name, { tracks })) editor.refreshLanes(); },
      undo() {},
    };
  }
  function refresh() {
    const keys = keysNow(), { duration } = editor;
    if (!host || !keys.length || !(duration > 0)) return;
    const range = trackRange(id, keys);
    line.setAttribute('d', lineOf(keys, range, duration));
    const picked = editor.selection[id]?.times ?? [];
    keyHost.replaceChildren(...keys.map(key => {
      const mark = Object.assign(document.createElement('i'), { className: `time-key time-key-marker track-key${near(picked, key.t) ? ' is-picked' : ''}${key.ease ? ` is-${key.ease}` : ''}` });
      mark.style.left = `${100 * Math.min(1, key.t / duration)}%`;
      mark.style.top = `${100 - 100 * (up(key.v) - range[0]) / (range[1] - range[0])}%`;
      mark.title = `${trackText(id, key.v)} at ${formatTime(key.t)} (drag sideways to move it, up or down to change it, right click for more)`;
      mark.addEventListener('dblclick', openPage);
      lane.bind(mark, key.t, { lift: times => lift(mark, key, times) });
      return mark;
    }));
  }
  return {
    id, label: name, order: SHOWN[id].order, tape: 'var(--tape-path)', keys: trackLaneKeys(id),
    shown: film => Boolean(film.camera.tracks?.[id]),
    count: () => { const { length } = keysNow(); return length ? String(length) : ''; },
    build(into) {
      host = into;
      const drawing = document.createElementNS(NS, 'svg');
      for (const [key, value] of Object.entries({ class: 'time-curve track-curve', viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' })) drawing.setAttribute(key, value);
      line = document.createElementNS(NS, 'path');
      line.setAttribute('class', 'time-line');
      drawing.append(line);
      const sweep = Object.assign(document.createElement('div'), { className: 'time-sweep' });
      keyHost = Object.assign(document.createElement('div'), { className: 'time-keys' });
      host.append(drawing, sweep, keyHost);
      lane = editor.keyLane(id, { host: keyHost, sweepArea: sweep, markerClass: 'time-key-marker' });
    },
    refresh,
    menu(t) {
      const { camera } = editor.film;
      const key = keysNow().find(row => Math.abs(row.t - t) <= 1e-3);
      if (!key) return [];
      return [...TRACK_EASES.map(ease => ({ label: EASE_NAMES[ease], checked: (key.ease ?? 'smooth') === ease, run: () => editor.editCamera(`${name} ease`, { tracks: changeTrackKeys(camera, id, [key.t], () => ({ ease })) }) })), null,
        { label: 'Remove this key', run: () => editor.editCamera(`Remove ${name.toLowerCase()} key`, { tracks: dropTrackKeys(camera, id, [key.t]) }) },
        { label: `Remove the ${name.toLowerCase()} track`, run: () => dropTrack(editor, id) }];
    },
  };
}
/** The path's keys decide again. */
export function dropTrack(editor, id) {
  const { tracks } = editor.film.camera;
  const { [id]: _gone, ...rest } = tracks;
  return editor.editCamera(`Remove ${CAMERA_TRACKS[id].name.toLowerCase()} track`, { tracks: Object.keys(rest).length ? rest : undefined });
}
/** Changes the lens or roll of the film's camera at the playhead by its track; false when it has none, and the free cam is what changes. */
export function setOnTrack(editor, id, v, { start = false } = {}) {
  const { camera } = editor.film;
  if (editor.mode !== 'path' || !camera.keys.length || (!start && !camera.tracks?.[id])) return false;
  return editor.editCamera(start && !camera.tracks?.[id] ? `Key the ${CAMERA_TRACKS[id].name.toLowerCase()}` : CAMERA_TRACKS[id].name, { tracks: putTrackKey(camera, id, editor.time, v) }, { gesture: `track-${id}` }) || true;
}

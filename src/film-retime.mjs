// What happens to everything pinned to film seconds when the film's time changes: camera keys, effect keys, markers, the marks and
// the loop all move to where their moment of the take is now, and a key inside a freeze keeps its place in the freeze. So a camera
// move that ends on the kill still ends on the kill after a slow-motion dip, a freeze or a cut in front of it. What sat in a stretch
// that was cut out goes with it. Pure functions over the film (film-model.mjs); one call is one undo step.
import { retimeTracks } from './camera-tracks.mjs';
import { createFilmClock } from './film-time.mjs';
import { normalizeLoop, normalizeMarkers, normalizeRange } from './film-marks.mjs';
import { normalizeLookTracks } from './look-tracks.mjs';
import { normalizeShots } from './film-shots.mjs';

/** `{ film, moved, dropped }`: the film with `time` in place of its own, how many keys and markers moved, and how many went. */
export function retimeFilm(film, time, takeSeconds) {
  const before = createFilmClock(film.time, takeSeconds);
  const after = createFilmClock(time, takeSeconds);
  let moved = 0;
  let dropped = 0;
  const go = (t, options) => after.place(before.locate(t), options);
  const all = keys => {
    let changed = false;
    const next = keys.flatMap(key => {
      const t = go(key.t);
      if (t === null) { dropped++; changed = true; return []; }
      if (Math.abs(t - key.t) < 1e-9) return [key];
      moved++;
      changed = true;
      return [{ ...key, t }];
    });
    return changed ? next : keys;
  };
  const next = { ...film, time };
  // Reversing turns the order round; everything else keeps it.
  const ofCamera = camera => {
    const keys = all(camera.keys);
    const tracks = camera.tracks && retimeTracks(camera.tracks, t => go(t));
    if (keys === camera.keys) return tracks && JSON.stringify(tracks) !== JSON.stringify(camera.tracks) ? { ...camera, tracks } : camera;
    // Keys of a freeze that went (or got shorter) land on one moment. The first is the moment's own; a curve cannot pass the others.
    const apart = [];
    for (const key of [...keys].sort((a, b) => a.t - b.t)) if (apart.length && key.t - apart.at(-1).t < 1e-3) dropped++; else apart.push(key);
    return { ...camera, keys: apart, ...(camera.tracks && { tracks }) };
  };
  next.camera = ofCamera(film.camera);
  if (film.others) { const others = film.others.map(ofCamera); if (others.some((camera, i) => camera !== film.others[i])) next.others = others; }
  // A cut in a stretch that went still says what is on when the film goes on after it. Backwards, a shot starts where it used to end.
  if (film.shots) {
    const ends = film.shots.map((shot, i) => [shot.t, film.shots[i + 1]?.t ?? before.duration].map(t => go(t, { near: true })));
    next.shots = normalizeShots(film.shots.map((shot, i) => ({ ...shot, t: Math.min(...ends[i]) })).filter((_, i) => ends[i][0] !== ends[i][1]));
  }
  let looks = false;
  const tracks = Object.fromEntries(Object.entries(film.lookTracks).map(([prop, rows]) => {
    const placed = all(rows);
    looks ||= placed !== rows;
    return [prop, placed];
  }));
  if (looks) next.lookTracks = normalizeLookTracks(tracks);
  if (film.markers?.length) { const markers = all(film.markers); if (markers !== film.markers) next.markers = normalizeMarkers(markers); }
  const span = ({ in: start, out: end }) => {
    const ends = [start ?? 0, end ?? before.duration].map(t => go(t, { near: true })).sort((a, b) => a - b);
    return { in: ends[0], out: ends[1] };
  };
  if (film.range) next.range = normalizeRange(span(film.range), after.duration);
  if (film.loop?.in !== undefined) next.loop = normalizeLoop({ on: film.loop.on, ...span(film.loop) });
  return { film: next, moved, dropped, before, after };
}

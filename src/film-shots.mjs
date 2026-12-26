// Which camera the film shows when. `film.shots` is undefined until the film cuts between views; then it is
//   [{ t, camera, blend, split }]   from film second `t` on, `camera` is a camera's id or a view of the game ('pov', 'follow', 'wide'), and
//                            `blend` seconds are spent gliding there from the shot before instead of cutting, and `split` shows more
//                            views beside it: { layout: 'columns' | 'rows' | 'grid', with: [camera, …] } (split-view.mjs)
// The first shot always starts at 0. Without shots the film is whichever camera is being looked through, as it always was.
import { pathCameraAt } from './camera-rig.mjs';
import { limitCameraPose, shakeCamera } from './editor-camera.mjs';
import { anglesFromQuat, quatFromAngles, slerp } from './quat.mjs';

export const SHOT_VIEWS = Object.freeze({ pov: 'First person', follow: 'Third person', wide: 'Wide' });
export const SPLIT_LAYOUTS = Object.freeze({ columns: 'Side by side', rows: 'Stacked', grid: 'Grid of four' });
/** Views beside the first one. */
export const SPLIT_LIMIT = 3;
export const SHOT_LIMIT = 200;
export const BLEND_LIMIT = 5;
/** Two cuts never sit closer than this. */
export const SHOT_GAP = 1 / 64;
const SAME = 1e-3;
const round = value => Math.round(value * 1e6) / 1e6;
const idOf = camera => camera.id ?? 1;

function normalizeSplit(split, usable) {
  const others = Array.isArray(split?.with) ? split.with.filter(usable).slice(0, SPLIT_LIMIT) : [];
  if (!others.length) return undefined;
  const layout = Object.hasOwn(SPLIT_LAYOUTS, split.layout) && (split.layout !== 'grid' || others.length === 3) ? split.layout : 'columns';
  return { layout, with: others };
}
const splitText = ({ split }) => split ? `${split.layout} ${split.with}` : '';
/** The shots as stored, or undefined. `known(id)` says whether a camera is still there. */
export function normalizeShots(shots, known = () => true) {
  if (!Array.isArray(shots)) return undefined;
  const usable = camera => Object.hasOwn(SHOT_VIEWS, camera) || (Number.isInteger(camera) && camera > 0 && known(camera));
  const rows = shots.filter(shot => shot && Number.isFinite(shot.t) && usable(shot.camera))
    .map(({ t, camera, blend, split }) => {
      const beside = normalizeSplit(split, usable);
      return { t: round(Math.max(0, t)), camera, ...(blend > 0 && !beside && { blend: Math.min(BLEND_LIMIT, Math.round(blend * 100) / 100) }), ...(beside && { split: beside }) };
    })
    .sort((a, b) => a.t - b.t);
  const result = [];
  for (const row of rows) {
    if (result.length && row.t - result.at(-1).t < SAME) result.pop();
    // Cutting from a camera to itself is no cut.
    if (result.at(-1)?.camera === row.camera && splitText(result.at(-1)) === splitText(row)) continue;
    result.push(row);
  }
  if (!result.length) return undefined;
  const { blend: _none, ...first } = result[0];
  result[0] = { ...first, t: 0 };
  return result.slice(0, SHOT_LIMIT);
}
// Shots are kept to the microsecond: a playhead on the cut can be half of one before it and still means the new shot.
export function shotIndexAt(shots, t) {
  let low = 0, high = shots.length;
  while (high - low > 1) { const middle = (low + high) >> 1; if (shots[middle].t <= t + 1e-6) low = middle; else high = middle; }
  return low;
}
export const shotAt = (shots, t) => shots[shotIndexAt(shots, t)];

/** The shots with a cut to `camera` at `t`. `base` is what the film showed until now, for the first cut there is. */
export function cutTo(shots, t, camera, base = 'pov') {
  const rows = shots ?? [{ t: 0, camera: base }];
  return normalizeShots([...rows.filter(shot => Math.abs(shot.t - t) > SHOT_GAP), { t: t <= SHOT_GAP ? 0 : t, camera }]);
}
/** The shots with `camera` on from `from` to `to`, and what was on at `to` coming back there (at the film's end nothing does). */
export function placeShot(shots, from, to, camera, { base = 'pov', duration = Infinity } = {}) {
  const rows = shots ?? [{ t: 0, camera: base }];
  const { blend: _glide, ...back } = shotAt(rows, to);
  const inside = shot => shot.t > from - SHOT_GAP && shot.t < to + SHOT_GAP;
  return normalizeShots([...rows.filter(shot => !inside(shot)), { t: from <= SHOT_GAP ? 0 : from, camera }, ...(to < duration - SHOT_GAP ? [{ ...back, t: to }] : [])]);
}
// With its last cut gone a film has nothing to cut between: it is the camera being looked through again, as before the first cut.
const stillCuts = rows => { const shots = normalizeShots(rows); return shots?.length > 1 || shots?.[0].split ? shots : undefined; };
export function dropShot(shots, t) {
  const rows = shots.filter(shot => Math.abs(shot.t - t) > SAME);
  return rows.length === shots.length ? shots : stillCuts(rows);
}
/** Without a camera that is gone. When nothing but one view is left there is nothing to cut between. */
export function dropShotsOf(shots, id) {
  const rows = shots?.filter(shot => shot.camera !== id).map(shot => shot.split ? { ...shot, split: { ...shot.split, with: shot.split.with.filter(camera => camera !== id) } } : shot);
  return stillCuts(rows);
}
/** Sets what is shown beside the shot at `t` (undefined: nothing). `base` is what a film without shots shows. */
export function splitShot(shots, t, split, base = 'pov') {
  const rows = shots ?? [{ t: 0, camera: base }];
  const on = shotAt(rows, t);
  return stillCuts(rows.map(shot => shot === on ? { ...shot, split } : shot));
}
export const changeShot = (shots, t, patch) => normalizeShots(shots.map(shot => Math.abs(shot.t - t) <= SAME ? { ...shot, ...patch } : shot));

/** The lane's part in the selection (film-selection.mjs). The first shot starts the film and stays there. */
export function shotLaneKeys() {
  const near = (times, t) => times.some(other => Math.abs(other - t) <= SAME);
  const rows = film => film.shots?.slice(1) ?? [];
  return {
    times: film => rows(film).map(shot => shot.t),
    move(film, times, delta) {
      if (!delta || !rows(film).some(shot => near(times, shot.t))) return null;
      const shots = normalizeShots(film.shots.map((shot, i) => i && near(times, shot.t) ? { ...shot, t: Math.max(SHOT_GAP, shot.t + delta) } : shot));
      return { change: { shots }, times: times.map(t => Math.max(SHOT_GAP, t + delta)) };
    },
    drop: (film, times) => film.shots ? { shots: stillCuts(film.shots.filter((shot, i) => !i || !near(times, shot.t))) } : null,
    copy: (film, times) => rows(film).filter(shot => near(times, shot.t)),
    paste(film, items, delta) {
      let shots = film.shots;
      for (const { t, camera, split } of items) shots = normalizeShots([...cutTo(shots, t + delta, camera).filter(shot => Math.abs(shot.t - t - delta) > SAME), { t: t + delta, camera, split }]);
      return { change: { shots }, times: items.map(item => item.t + delta) };
    },
  };
}

// ── What is on screen ──
/** `from` turned into `to`, `u` of the way. The zoom goes by how large things look, so it is even. */
export function mixPoses(from, to, u) {
  const mix = (a, b) => a + (b - a) * u;
  const half = degrees => Math.tan(degrees * Math.PI / 360);
  return limitCameraPose({ x: mix(from.x, to.x), y: mix(from.y, to.y), z: mix(from.z, to.z), ...anglesFromQuat(slerp(quatFromAngles(from), quatFromAngles(to), u)),
    fov: Math.atan(Math.exp(mix(Math.log(half(from.fov)), Math.log(half(to.fov))))) * 360 / Math.PI });
}
// On the way in and out of a head the view hides it only while the camera is as good as in it, so nobody vanishes from afar.
const IN_HEAD = 0.5;
function gliding(from, to, u) {
  const pose = mixPoses(from, to, u);
  if ((u < 0.5 ? from : to).mounted) pose.mounted = true;
  for (const end of [from, to]) if (end.inside !== undefined && Math.hypot(pose.x - end.x, pose.y - end.y, pose.z - end.z) < IN_HEAD) pose.inside = end.inside;
  return pose;
}
/** A film camera's picture at `t`, hand shake and all; undefined while it has no keys. Every camera shakes in its own way. */
export function cameraPoseAt(camera, t, subjectAt) {
  const pose = pathCameraAt(camera, t, subjectAt);
  if (!pose) return pose;
  const shown = shakeCamera(pose, t, camera.handheld, camera.handheldPace, camera.math, idOf(camera));
  // The view keeps a body on screen that a camera sits on, and hides the head it looks out of.
  if (camera.rig === 'mount') shown.mounted = true;
  if (camera.rig === 'eyes' && camera.subject !== undefined) shown.inside = camera.subject;
  return shown;
}
// Cuts inside a camera's own path: how many held keys are behind `t`.
function cutsBehind(keys, t) {
  let count = 0;
  for (let i = 1; i < keys.length && keys[i].t <= t; i++) if (keys[i - 1].ease === 'hold') count++;
  return count;
}
/**
 * What the film shows at `t`: { mode, override, cut, shot, split }. `split` ({ layout, views }) is set while several cameras are on at once;
 * the rest is then the first of them. `mode` and `override` are what view.mjs draws; `cut` is a number that changes
 * with every cut, so what is gathered over frames (motion blur) can start afresh. `cameras(id)` finds a camera, `eyesAt(t)` is the
 * recorded player's own view and `chaseAt(view, t)` the game's Follow or Wide, for gliding out of and into them. A camera without keys
 * shows first person.
 */
export function shotViewAt(shots, t, { cameras, subjectAt, eyesAt, chaseAt }) {
  const index = shotIndexAt(shots, t);
  const poseOf = ({ camera: id }) => {
    const camera = typeof id === 'number' ? cameras(id) : null;
    return camera ? cameraPoseAt(camera, t, subjectAt) : null;
  };
  const shot = shots[index];
  const pose = poseOf(shot);
  const camera = pose ? cameras(shot.camera) : null;
  const cut = index * 1000 + (camera ? cutsBehind(camera.keys, t) : 0);
  const since = t - shot.t;
  if (shot.blend > 0 && since < shot.blend && index > 0) {
    const gameView = camera => camera === 'follow' || camera === 'wide' ? chaseAt?.(camera, t) : eyesAt?.(t);
    const before = shots[index - 1];
    const from = poseOf(before) ?? gameView(before.camera);
    const to = pose ?? gameView(shot.camera);
    const u = since / shot.blend;
    if (from && to) return { mode: 'free', override: gliding(from, to, u * u * u * (u * (u * 6 - 15) + 10)), cut, shot };
  }
  const viewOf = (view, pose) => pose ? { mode: 'free', override: pose, cut, shot } : { mode: typeof view === 'string' ? view : 'pov', override: undefined, cut, shot };
  const shown = viewOf(shot.camera, pose);
  // Every view of a split starts its own cuts with the shot; what its own camera cuts inside counts for the first only.
  if (shot.split) shown.split = { layout: shot.split.layout, views: [viewOf(shot.camera, pose), ...shot.split.with.map(camera => viewOf(camera, poseOf({ camera })))] };
  return shown;
}
/** Film seconds [from, to) around `t` with no cut in them. `cameraOf(id)` finds the camera that is on. */
export function shotSpan(shots, t, cameraOf) {
  const index = shots ? shotIndexAt(shots, t) : 0;
  let from = shots?.[index].t ?? 0, to = shots?.[index + 1]?.t ?? Infinity;
  const keys = cameraOf(shots?.[index].camera)?.keys ?? [];
  for (let i = 1; i < keys.length; i++) if (keys[i - 1].ease === 'hold') { if (keys[i].t <= t) from = Math.max(from, keys[i].t); else { to = Math.min(to, keys[i].t); break; } }
  return [from, to];
}
export { cutsBehind };

// Camera cuts switch the replay camera at moments of the take: { t, mode } means "from take time t,
// film with this camera". The Cuts camera plays them; before the first cut it films in first person.

export const CUT_MODES = Object.freeze({ pov: 'First person', follow: 'Follow', wide: 'Wide', path: 'Camera path' });
export const CUT_FALLBACK = 'pov';

/** Valid cuts in time order, one per moment (a later duplicate wins). */
export function normalizeCameraCuts(cuts, snap = 1e-4) {
  if (!Array.isArray(cuts)) return [];
  const valid = cuts
    .filter(cut => cut && Number.isFinite(cut.t) && cut.t >= 0 && Object.hasOwn(CUT_MODES, cut.mode))
    .map((cut, order) => ({ t: cut.t, mode: cut.mode, order }))
    .sort((a, b) => a.t - b.t || a.order - b.order);
  const result = [];
  for (const { t, mode } of valid) {
    if (result.length && t - result.at(-1).t <= snap) result[result.length - 1] = { t: result.at(-1).t, mode };
    else result.push({ t, mode });
  }
  return result;
}

/** Adds a cut, replacing one within `snap` seconds of it. */
export function upsertCameraCut(cuts, cut, snap) {
  return normalizeCameraCuts([...cuts.filter(row => Math.abs(row.t - cut.t) > snap), cut], snap);
}

/** Removes the cut within `snap` seconds of `t`, if there is one. */
export function removeCameraCut(cuts, t, snap) {
  return normalizeCameraCuts(cuts.filter(row => Math.abs(row.t - t) > snap), snap);
}

/** The camera filming at take time `t`. */
export function cutModeAt(cuts, t) {
  let mode = CUT_FALLBACK;
  for (const cut of cuts) {
    if (cut.t > t + 1e-9) break;
    mode = cut.mode;
  }
  return mode;
}

/** The [start, end, mode] spans of `cuts` over [0, duration], for drawing them on the timeline. */
export function cutSpans(cuts, duration) {
  if (!cuts.length || !(duration > 0)) return [];
  const edges = [0, ...cuts.map(cut => Math.min(duration, cut.t)).filter(t => t > 0), duration];
  const spans = [];
  for (let index = 0; index < edges.length - 1; index++) {
    const [start, end] = [edges[index], edges[index + 1]];
    if (end > start) spans.push([start, end, cutModeAt(cuts, start)]);
  }
  return spans;
}

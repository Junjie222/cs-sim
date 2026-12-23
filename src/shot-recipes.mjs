// Ready-made camera moves around somebody in the take. A recipe is a shape in the subject's own terms (how far, how high, on which side,
// how wide the lens is, all by `u` from 0 to 1), so it holds whether he runs, jumps or stands. Before it becomes keys, every side is
// tried against the map and the shot is put where nothing stands between the camera and him; where no side is free all the way, the camera
// comes closer the way the game's own third-person camera does. What comes out are ordinary keys that can be edited like any others.
import { CURVE_PRESETS } from './camera-curve.mjs';
import { anchorCameraPose, CHEST_HEIGHT } from './camera-rig.mjs';
import { normalizeCameraKeys } from './editor-camera.mjs';
import { mixPoses } from './film-shots.mjs';
import { fovOfLens } from './lens.mjs';

const RAD = Math.PI / 180;
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const mix = (a, b, u) => a + (b - a) * u;
const rest = u => u * u * (3 - 2 * u);
const tanHalf = fov => Math.tan(fov / 2 * RAD);

/**
 * `seconds` is how long it runs unless told, `ends` that it leads up to the playhead instead of starting there. `at(u, options)` gives
 * { turn (degrees round him from the side the shot starts on), dist and height (metres, from his feet), fov, roll, up (how far over the
 * chest it aims) }. `keys` is how many it is described with, `curve` the timing of a move with two. `lens` (mm) is the one that suits the
 * move, for makeShot's `lens: 'auto'`; without one the move brings its own or needs the game's.
 */
export const SHOT_RECIPES = Object.freeze({
  orbit: { name: 'Orbit', title: 'Circles around the subject', seconds: 5, lens: 24, keys: 7, at: (u, { fov, turn = 200 }) => ({ turn: turn * u, dist: 3.4, height: 1.55, fov }) },
  push: { name: 'Push in', title: 'Moves in on the subject', seconds: 3, lens: 28, curve: 'both', at: (u, { fov }) => ({ turn: 10 * u, dist: mix(6.2, 1.9, u), height: mix(1.7, 1.5, u), fov, up: 0.2 * u }) },
  pull: { name: 'Pull out', title: 'Starts close and moves away', seconds: 3, lens: 24, curve: 'both', at: (u, { fov }) => ({ turn: 10 * u, dist: mix(1.8, 7, u), height: mix(1.5, 2.4, u), fov, up: 0.2 * (1 - u) }) },
  craneUp: { name: 'Crane up', title: 'Starts low and rises over the subject', seconds: 4, lens: 24, curve: 'both', keys: 4, at: (u, { fov }) => ({ turn: 25 * u, dist: mix(2.5, 4.6, u), height: mix(0.45, 6, u), fov }) },
  craneDown: { name: 'Crane down', title: 'Comes down from above to eye level', seconds: 4, lens: 24, curve: 'both', keys: 4, at: (u, { fov }) => ({ turn: 25 * u, dist: mix(6, 2.8, u), height: 1.5 + 6 * (1 - u) ** 1.6, fov }) },
  track: { name: 'Track beside', title: 'Runs along beside the subject', seconds: 5, lens: 35, every: 0.5, travels: true, at: (u, { fov }) => ({ turn: 0, dist: 2.9, height: 1.25, fov }) },
  dolly: { name: 'Dolly zoom', title: 'Moves away while zooming in: the player stays the same size and the world bends', seconds: 3, keys: 9,
    at(u) { const dist = mix(2, 6.8, rest(u)); return { turn: 0, dist, height: 1.5, fov: 2 * Math.atan(6.8 * tanHalf(46) / dist) / RAD, up: 0.15 }; } },
  rise: { name: 'Rise away', title: 'Flies up and away, for an ending', seconds: 5, curve: 'in', keys: 4, at: (u, { fov }) => ({ turn: 20 * u, dist: mix(3, 15, u), height: mix(1.8, 14, u), fov: mix(fov, Math.max(fov, 80), u), roll: -6 * u }) },
  reveal: { name: 'Reveal', title: 'Slides out from behind cover until the subject is in sight', seconds: 3, lens: 35 },
  whip: { name: 'Whip', title: 'Swings fast onto the subject, or from the subject to whoever was hit', seconds: 1.6, lens: 24 },
  eyesOut: { name: 'Out of the eyes', title: 'Starts as first person and pulls out behind the player', seconds: 1.5, eyes: 'first' },
  eyesIn: { name: 'Into the eyes', title: 'Flies into first person, arriving at the playhead', seconds: 1.5, ends: true, eyes: 'last' },
});
/** How near a recipe stays: it scales its distances. */
export const SHOT_SIZES = Object.freeze({ close: { name: 'Close', scale: 0.65 }, medium: { name: 'Medium', scale: 1 }, wide: { name: 'Wide', scale: 1.7 } });
/** Where the shot starts, in degrees from straight in front of him; auto takes any side that is free, a front quarter first. */
export const SHOT_SIDES = Object.freeze({ auto: { name: 'Best clear view' }, front: { name: 'In front', turns: [25, -25, 0] }, behind: { name: 'Behind', turns: [160, -160, 180] },
  left: { name: 'Left', turns: [90, 70, 110] }, right: { name: 'Right', turns: [-90, -70, -110] } });
// The moves are laid out for this field of view; another lens stands as much further back as it sees narrower, so he stays as large.
const LAID_OUT = 75;
const SCALES = [1, 0.78, 0.6, 0.45];
const NEAREST = 0.9;
const WALL_GAP = 0.3;

const chestOf = subject => [subject.x, subject.y + CHEST_HEIGHT, subject.z];
/** Straight in front of somebody, as the angle this file counts in (0 is +z, a quarter turn is +x). */
const frontOf = subject => wrapAngle(subject.yaw + Math.PI);
const placeAt = (subject, { angle, dist, height }) => [subject.x + Math.sin(angle) * dist, subject.y + height, subject.z + Math.cos(angle) * dist];
function lookAt([x, y, z], [tx, ty, tz]) {
  const dx = tx - x, dy = ty - y, dz = tz - z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.max(1e-6, Math.hypot(dx, dz))) };
}
const away = ([ax, ay, az], [bx, by, bz]) => Math.hypot(ax - bx, ay - by, az - bz);
/** How much of the line from the chest to the camera is free, 0 to 1. A camera hard against a wall counts as behind it. */
function sightTo(from, to, clear) {
  const length = away(from, to);
  if (length < 0.05) return 1;
  const past = to.map((value, i) => value + (value - from[i]) / length * WALL_GAP);
  return Math.min(1, Math.max(0, clear(from, past) - WALL_GAP) / length);
}

/** Which way somebody travels around `t`: the middle of a second and a half of his path, or where he faces when he stands. */
function headingAt(subjectAt, t, from, to) {
  const a = { ...subjectAt(Math.max(from, t - 0.75)) }, b = { ...subjectAt(Math.min(to, t + 0.75)) };
  return Math.hypot(b.x - a.x, b.z - a.z) > 0.4 ? Math.atan2(b.x - a.x, b.z - a.z) : frontOf(subjectAt(t));
}

/** Tries every side, both ways round, from the full distance inwards. `clear(from, to)` is how many metres of that line are free. */
function findSide(recipe, { start, end, subjectAt, clear, side, size, options }) {
  const steps = 9;
  const samples = Array.from({ length: steps }, (_, i) => { const u = i / (steps - 1); const t = mix(start, end, u); return { u, t, subject: { ...subjectAt(t) } }; });
  if (recipe.travels) { let last; for (const sample of samples) { const angle = headingAt(subjectAt, sample.t, start, end); last = sample.heading = last === undefined ? angle : last + wrapAngle(angle - last); } }
  const front = frontOf(samples[0].subject);
  const wanted = SHOT_SIDES[side]?.turns;
  const turns = recipe.travels ? side === 'left' ? [80, 60] : side === 'right' ? [-80, -60] : side === 'front' ? [20, -20] : side === 'behind' ? [160, -160] : [80, -80, 55, -55, 125, -125, 30, -30, 160]
    : wanted ?? Array.from({ length: 24 }, (_, i) => i * 15 - 180);
  const ways = recipe.at(1, options).turn ? [1, -1] : [1];
  let best = null;
  for (const scale of SCALES) for (const [order, turn] of turns.entries()) for (const way of ways) {
    let worst = 1, sum = 0;
    for (const { u, subject, heading } of samples) {
      const shape = recipe.at(u, options);
      const angle = (recipe.travels ? heading : front) + (turn + way * shape.turn) * RAD;
      const free = sightTo(chestOf(subject), placeAt(subject, { angle, dist: shape.dist * size * scale, height: CHEST_HEIGHT + (shape.height - CHEST_HEIGHT) * Math.sqrt(size * scale) }), clear);
      worst = Math.min(worst, free);
      sum += free;
      if (best?.clear && free < 0.999) break;
    }
    const free = worst > 0.999;
    // A front quarter is the first choice; a list of sides is in the order it was given.
    const cost = wanted || recipe.travels ? order * 0.1 : Math.abs(Math.abs(wrapAngle(turn * RAD)) / RAD - 40) / 180;
    const score = free ? 10 + 4 * scale - cost : sum / steps + worst - cost * 0.3;
    if (!best || score > best.score) best = { score, clear: free, scale, turn, way, front };
  }
  return best;
}

function shapeKeys(recipe, context, best) {
  const { start, end, subjectAt, clear, size, options } = context;
  const count = recipe.every ? Math.max(2, Math.round((end - start) / recipe.every) + 1) : recipe.keys ?? 2;
  // A move described with more than two keys that should start and end at rest is eased by where the keys sit, not by when.
  const eased = recipe.curve && count > 2;
  let heading;
  return Array.from({ length: count }, (_, i) => {
    const u = i / (count - 1), t = mix(start, end, u);
    const subject = { ...subjectAt(t) };
    const shape = recipe.at(eased ? recipe.curve === 'in' ? u * u : rest(u) : u, options);
    if (recipe.travels) { const now = headingAt(subjectAt, t, start, end); heading = heading === undefined ? now : heading + wrapAngle(now - heading); }
    const angle = (recipe.travels ? heading : best.front) + (best.turn + best.way * shape.turn) * RAD;
    const far = size * best.scale;
    const place = { angle, dist: shape.dist * far, height: CHEST_HEIGHT + (shape.height - CHEST_HEIGHT) * Math.sqrt(far) };
    const chest = chestOf(subject);
    let at = placeAt(subject, place);
    const free = best.clear ? 1 : sightTo(chest, at, clear);
    if (free < 1) { const keep = Math.max(free, Math.min(1, NEAREST / Math.max(0.01, away(chest, at)))); at = at.map((value, axis) => mix(chest[axis], value, keep)); }
    const aim = lookAt(at, [chest[0], chest[1] + (shape.up ?? 0), chest[2]]);
    return anchorCameraPose({ t, x: at[0], y: at[1], z: at[2], ...aim, roll: (shape.roll ?? 0) * RAD * best.way, fov: shape.fov, ...(recipe.curve && !eased && i === 0 && { curve: [...CURVE_PRESETS[recipe.curve].curve] }) }, subject);
  });
}

/**
 * First person to a place behind his shoulder, or the other way. Both ends move with him, and near the eyes the camera turns exactly as he
 * looked, so a cut to or from first person at that end cannot be seen.
 */
function eyeKeys(recipe, { start, end, subjectAt, eyesAt, clear, size, fov }) {
  const inwards = recipe.eyes === 'last';
  const facing = eyesAt(inwards ? end : start).yaw;
  const count = Math.max(4, Math.ceil((end - start) / 0.15) + 1);
  const times = Array.from({ length: count }, (_, i) => mix(start, end, i / (count - 1)));
  // Over the shoulder he faces away from; an angle of his yaw is straight behind him.
  const farAt = (t, turn, scale) => placeAt({ ...subjectAt(t) }, { angle: facing + turn * RAD, dist: 3 * size * scale, height: 1.9 });
  let best = null;
  for (const scale of SCALES) for (const [order, turn] of [18, -18, 0, 35, -35, 60, -60, 90, -90].entries()) {
    const free = Math.min(...times.map(t => sightTo(chestOf({ ...subjectAt(t) }), farAt(t, turn, scale), clear)));
    const score = free >= 1 ? 10 + 4 * scale - order * 0.1 : free;
    if (!best || score > best.score) best = { score, free, turn, scale };
  }
  const keys = times.map((t, i) => {
    const subject = { ...subjectAt(t) };
    const chest = chestOf(subject);
    const far = farAt(t, best.turn, best.scale);
    const at = best.free >= 1 ? far : far.map((value, axis) => mix(chest[axis], value, Math.max(0.3, sightTo(chest, far, clear))));
    const part = rest(i / (count - 1));
    const shown = mixPoses(eyesAt(t), { x: at[0], y: at[1], z: at[2], ...lookAt(at, [chest[0], chest[1] + 0.25, chest[2]]), roll: 0, fov }, inwards ? 1 - part : part);
    return anchorCameraPose({ t, ...shown }, subject);
  });
  return { keys, clear: best.free >= 1 };
}

/** Slides sideways into sight: from a spot where a wall hides him if there is one, else from looking past him. */
function revealKeys({ start, end, subjectAt, clear, size, fov }) {
  const at = u => ({ ...subjectAt(mix(start, end, u)) });
  const [first, middle, last] = [at(0), at(0.7), at(1)];
  const sees = (place, subject) => sightTo(chestOf(subject), place, clear) >= 1;
  let best = null;
  for (const scale of [1, 0.75, 0.5]) for (let i = 0; i < 24; i++) for (const way of [1, -1]) for (const slide of [3.4, 2.2]) {
    const angle = frontOf(last) + (i * 15 - 180) * RAD;
    const to = placeAt(last, { angle, dist: 4 * size * scale, height: 1.45 });
    if (!sees(to, last)) continue;
    const from = [to[0] + Math.cos(angle) * slide * way, to[1] - 0.35, to[2] - Math.sin(angle) * slide * way];
    // The camera itself must be able to get from one to the other.
    if (clear(to, from) < slide - 0.05) continue;
    const most = to.map((value, axis) => mix(from[axis], value, 0.85));
    const hidden = !sees(from, first);
    const cost = Math.abs(Math.abs(wrapAngle(i * 15 * RAD - Math.PI)) / RAD - 40) / 180;
    const score = (hidden ? 3 : 0) + (sees(most, middle) ? 1 : 0) + scale - cost + (slide > 3 ? 0.2 : 0);
    if (!best || score > best.score) best = { score, from, to, hidden, way };
  }
  if (!best) return null;
  const aim = lookAt(best.to, chestOf(last));
  // From cover the view hardly turns: he comes into it. In the open the camera starts looking past him instead.
  const past = best.hidden ? 12 : 62;
  const opening = lookAt(best.from, chestOf(first));
  const keys = [
    anchorCameraPose({ t: start, x: best.from[0], y: best.from[1], z: best.from[2], yaw: opening.yaw - best.way * past * RAD, pitch: aim.pitch, roll: 0, fov, curve: [...CURVE_PRESETS.both.curve] }, first),
    anchorCameraPose({ t: end, x: best.to[0], y: best.to[1], z: best.to[2], ...aim, roll: 0, fov }, last),
  ];
  return { keys, clear: true };
}

/** Stands still and swings: from him to `targetAt` (whoever was hit), or onto him out of nowhere. */
function whipKeys({ start, end, subjectAt, targetAt, clear, size, fov }) {
  const swing = Math.min(0.24, (end - start) * 0.3);
  const middle = start + (end - start) * 0.45;
  const subject = { ...subjectAt(middle) };
  const target = targetAt?.(middle);
  let best = null;
  for (const scale of [1, 0.7, 0.45]) for (let i = 0; i < 24; i++) {
    const place = placeAt(subject, { angle: frontOf(subject) + i * 15 * RAD, dist: 3.4 * size * scale, height: 1.55 });
    const him = Math.min(sightTo(chestOf({ ...subjectAt(start) }), place, clear), sightTo(chestOf({ ...subjectAt(target ? middle : end) }), place, clear));
    const other = target ? sightTo(place, chestOf(target), clear) : 1;
    // The further the camera has to swing, the more of a whip it is; a victim right behind him is hidden by him.
    const between = target ? Math.abs(wrapAngle(lookAt(place, chestOf(subject)).yaw - lookAt(place, chestOf(target)).yaw)) : 1;
    const score = him * 3 + other * 3 + Math.min(1, between) + scale * 0.5;
    if (!best || score > best.score) best = { score, place, clear: him >= 1 && other >= 1 };
  }
  const [x, y, z] = best.place;
  const pose = (t, aim, more) => anchorCameraPose({ t, x, y, z, ...aim, roll: 0, fov, ...more }, { ...subjectAt(t) });
  const on = t => lookAt(best.place, chestOf({ ...subjectAt(t) }));
  const beside = t => { const aim = on(t); return { yaw: aim.yaw + 105 * RAD, pitch: aim.pitch }; };
  const whipTo = middle + swing;
  const follow = (from, to, aim) => { const count = Math.max(2, Math.ceil((to - from) / 0.25) + 1); return Array.from({ length: count }, (_, i) => { const t = mix(from, to, i / (count - 1)); return pose(t, aim(t)); }); };
  const before = follow(start, middle, target ? on : beside);
  const after = follow(whipTo, end, target ? t => lookAt(best.place, chestOf(targetAt(t) ?? target)) : on);
  before.at(-1).curve = [...CURVE_PRESETS.both.curve];
  return { keys: [...before, ...after], clear: best.clear };
}

/**
 * The keys of a recipe from `start` to `end`: { name, rig, interpolation, keys, clear }, or null when it cannot be placed. `clear` is
 * false when some of it had to come closer than it wanted or looks through a wall.
 * `lens` is a focal length in mm, or 'auto' for the one that suits the move; without it `fov` is as given and the distances stay.
 *   subjectAt(t)     { x, y, z, yaw } of the subject, as an orbit rig sees him
 *   eyesAt(t)        the recorded player's view (the two eye moves)
 *   targetAt(t)      whoever was hit, for Whip; optional
 *   clear(from, to)  how many metres from `from` towards `to` are free, at most their distance
 */
export function makeShot(id, { side = 'auto', size = 'medium', fov = LAID_OUT, lens, turn, ...context }) {
  const recipe = SHOT_RECIPES[id];
  const mm = lens === 'auto' ? recipe?.lens : id === 'dolly' ? undefined : lens;
  if (mm) fov = fovOfLens(mm);
  const back = mm ? tanHalf(LAID_OUT) / tanHalf(fov) : 1;
  if (!recipe || !(context.end - context.start > 0.05) || !context.subjectAt(context.start)) return null;
  const all = { ...context, side, size: (SHOT_SIZES[size]?.scale ?? 1) * back, fov, options: { fov, ...(turn && { turn }) } };
  const made = recipe.eyes ? eyeKeys(recipe, all) : id === 'reveal' ? revealKeys(all) : id === 'whip' ? whipKeys(all) : null;
  if (!recipe.at) return made && { name: recipe.name, rig: id === 'reveal' ? 'watch' : 'own', interpolation: id === 'whip' ? 'smooth' : 'spline', keys: normalizeCameraKeys(made.keys), clear: made.clear };
  const best = findSide(recipe, all);
  return { name: recipe.name, rig: 'orbit', interpolation: 'spline', keys: normalizeCameraKeys(shapeKeys(recipe, all, best)), clear: best.clear };
}

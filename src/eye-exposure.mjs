/**
 * Eye adaptation on Counter-Strike: Global Offensive maps. The game brightens or darkens its picture until the brightest percent of
 * it reaches a target, slowly, and only between the limits of the map's env_tonemap_controller (Mirage 0.8 to 1.3, 5 seconds to get
 * there from the dark). It measures the last frame it drew. Here a frame may be drawn from any side (scrubbing, an export, a still), so
 * nothing is measured: tools/csgo/exposure.py has worked out for every place and direction of the map what the game would aim for,
 * and the time is a filter over where the camera was just before. The same moment is always as bright.
 *
 *   createEyeGrid   what to aim for in a place and direction
 *   stepExposure    how far the exposure gets in a moment
 *   createLiveEye   the running game, a step per tick
 *   takeEye         a take: the same steps over its frames, worked out once
 *   filmEye         a film camera: over its path since the last cut
 * Exposures are absolute, like csToneMapping.exposure, and `undefined` stands for the map's one fixed exposure.
 */
import { BACK_TO_OWN_EYE, stepExposure } from './eye-step.mjs';

export { stepExposure };

/** How far the drawn exposure is from the map's fixed one: what is painted with that one in it (the sky) goes by it. Set at every draw. */
export const EYE_RATIO = { value: 1 };
/** `exposure` against the fixed `base`, in steps too small to see, so a picture that stands still can be kept (createStillView). */
export const eyeRatio = (exposure, base) => exposure > 0 ? 2 ** (Math.round(Math.log2(exposure / base) * 512) / 512) : 1;

const UNIT = 0.0254; // metres in a Source unit
const MAX_BYTES = 8_000_000;
const DEGREE = Math.PI / 180;
// Nobody runs two metres in a tick: a teleport, a respawn or another map. The eye is used to the new place at once.
const JUMP = 2;

const numbers = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite);
async function unpack(row, views) {
  if (!row || !numbers(row.size, 3) || !row.size.every(value => Number.isInteger(value) && value >= 1) || !numbers(row.origin, 3) || !numbers(row.step, 3) ||
      !row.step.every(value => value > 0) || typeof row.targets !== 'string') return null;
  const length = row.size.reduce((cells, value) => cells * value, views);
  if (length > MAX_BYTES) return null;
  const packed = Uint8Array.from(atob(row.targets), char => char.charCodeAt(0));
  const data = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  return data.length === length ? { size: row.size, origin: row.origin, step: row.step, data } : null;
}

/** The grid of an environment layer's `eye`, checked and unpacked, or undefined. `base` is the map's fixed exposure. */
export async function readEyeGrid(environment, base) {
  const eye = environment?.eye;
  if (!eye || ![eye.low, eye.high, eye.rate, eye.steps, eye.yaws, base].every(value => Number.isFinite(value) && value > 0) || eye.high <= eye.low ||
      eye.steps > 254 || !Number.isInteger(eye.yaws) || !Array.isArray(eye.pitches) || eye.pitches.length < 2 || !eye.pitches.every(Number.isFinite)) return undefined;
  const views = eye.pitches.length * eye.yaws;
  const [fine, coarse] = await Promise.all([unpack(eye.fine, views), unpack(eye.coarse, views)]);
  return fine || coarse ? createEyeGrid({ ...eye, fine, coarse, base }) : undefined;
}

export function createEyeGrid({ low, high, rate, steps, pitches, yaws, fine, coarse, base }) {
  // A target is a step of the way from `low` to `high`, in equal ratios; 0 is a place inside a wall.
  const levels = Float64Array.from({ length: 256 }, (_, i) => Math.log(low) + Math.log(high / low) * Math.min(1, Math.max(0, i - 1) / steps));
  const middle = Math.log(Math.min(high, Math.max(low, base)));
  const views = pitches.length * yaws, grids = [coarse, fine].filter(Boolean);
  let sum = 0, weight = 0;
  /** Adds up the cells around a point (Source units): `sum` over `weight` is the logarithm of what to aim for there. */
  function gather(grid, x, y, z, row, down, turn, side) {
    const { size: [wide, deep, tall], origin, step, data } = grid;
    sum = weight = 0;
    const gx = Math.min(wide - 1, Math.max(0, (x - origin[0]) / step[0] - 0.5)), gy = Math.min(deep - 1, Math.max(0, (y - origin[1]) / step[1] - 0.5));
    const gz = Math.min(tall - 1, Math.max(0, (z - origin[2]) / step[2] - 0.5));
    const x0 = Math.floor(gx), y0 = Math.floor(gy), z0 = Math.floor(gz), next = (turn + 1) % yaws;
    for (let corner = 0; corner < 8; corner++) {
      const right = corner & 1, back = corner >> 1 & 1, up = corner >> 2;
      const share = (right ? gx - x0 : 1 - gx + x0) * (back ? gy - y0 : 1 - gy + y0) * (up ? gz - z0 : 1 - gz + z0);
      if (share <= 0) continue;
      const cell = (((z0 + up) * deep + y0 + back) * wide + x0 + right) * views, first = cell + row * yaws, second = first + yaws;
      const a = data[first + turn], b = data[first + next], c = data[second + turn], d = data[second + next];
      if (!a || !b || !c || !d) continue;
      sum += share * ((levels[a] * (1 - side) + levels[b] * side) * (1 - down) + (levels[c] * (1 - side) + levels[d] * side) * down);
      weight += share;
    }
  }
  // Where few of the cells around know an answer the wider grid takes over, and past that the map's fixed exposure.
  const trust = share => { const t = Math.min(1, share / 0.5); return t * t * (3 - 2 * t); };
  return {
    base, rate, low, high,
    /** The exposure the game settles at in a place (metres, the scene's axes) looking along `yaw` and `pitch`. */
    target(x, y, z, yaw, pitch) {
      const sx = z / UNIT, sy = x / UNIT, sz = y / UNIT;
      // Source counts yaw from its x axis, which is the scene's z, and pitch down.
      const around = ((yaw - Math.PI) / (2 * Math.PI) % 1 + 1) % 1 * yaws, turn = Math.floor(around) % yaws, side = around - Math.floor(around);
      const tilt = Math.min(Math.max(-pitch / DEGREE, Math.min(pitches[0], pitches.at(-1))), Math.max(pitches[0], pitches.at(-1)));
      let row = 0;
      while (row < pitches.length - 2 && (tilt - pitches[row + 1]) * (pitches[row + 1] - pitches[row]) > 0) row++;
      const down = (tilt - pitches[row]) / (pitches[row + 1] - pitches[row]);
      let level = middle;
      for (const grid of grids) {
        gather(grid, sx, sy, sz, row, down, turn, side);
        if (weight > 1e-6) level += (sum / weight - level) * trust(weight);
      }
      return Math.exp(level);
    },
  };
}

/** The running game's eye. `step` before every tick, `at` for a frame between two. */
export function createLiveEye() {
  let grid = null, before = 1, now = 1, x = 0, y = 0, z = 0;
  const settled = (to, ex, ey, ez, yaw, pitch) => {
    const moved = grid !== to || Math.hypot(ex - x, ey - y, ez - z) > JUMP;
    x = ex; y = ey; z = ez;
    if (!moved) return false;
    grid = to;
    before = now = to.target(ex, ey, ez, yaw, pitch);
    return true;
  };
  return {
    step(to, ex, ey, ez, yaw, pitch, dt) {
      if (!to) { grid = null; return; }
      if (settled(to, ex, ey, ez, yaw, pitch)) return;
      before = now;
      now = stepExposure(now, to.target(ex, ey, ez, yaw, pitch), to.rate, dt);
    },
    at(to, ex, ey, ez, yaw, pitch, alpha) {
      if (!to) return undefined;
      settled(to, ex, ey, ez, yaw, pitch);
      return before + (now - before) * alpha;
    },
    /** What a recording starts from. */
    get value() { return grid ? now : undefined; },
  };
}

const tracks = new WeakMap();
/**
 * The player's exposure `seconds` into a take, or undefined for a take without: those made before 2026-12-22 have no `eyeExposure`
 * and keep the map's fixed one. Worked out up to where it is asked for and kept.
 */
export function takeEye(grid, take, seconds) {
  if (!grid || !(take?.eyeExposure > 0)) return undefined;
  let track = tracks.get(take);
  if (track?.grid !== grid) {
    track = { grid, done: 0, values: new Float32Array(take.frames.length) };
    track.values[0] = Math.min(grid.high, Math.max(grid.low, take.eyeExposure));
    tracks.set(take, track);
  }
  const { frames, tickRate } = take, { values } = track;
  const at = Math.min(frames.length - 1, Math.max(0, seconds * tickRate)), index = Math.floor(at), next = Math.min(frames.length - 1, index + 1);
  // As the live eye does: a tick starts from where the last one ended.
  for (; track.done < next; track.done++) {
    const from = frames[track.done], to = frames[track.done + 1];
    const jumped = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) > JUMP * Math.max(1, 128 / tickRate);
    const view = jumped ? to : from, goal = grid.target(view.x, view.eyeY ?? view.y + 1.6256, view.z, view.yaw, view.pitch);
    values[track.done + 1] = jumped ? goal : stepExposure(values[track.done], goal, grid.rate, 1 / tickRate);
  }
  return values[index] + (values[next] - values[index]) * (at - index);
}

// A film camera's path is looked at this often, and this far back: the eye has forgotten what was before.
const PER_SECOND = 4, SAMPLES = 96, SUBSTEPS = 16;
/**
 * The exposure of a film's cameras. `cameraAt(seconds)` gives what the film shows ({ override, cut }), `playerAt(seconds)` the player's
 * own exposure at a film second and `cutBetween(from, to)` whether the take jumps there.
 */
export function createFilmEye() {
  let film = null, grid = null, cutting = false, spots = new Map();
  /** One look at the path: a goal for a camera, or what the player's eye is at for a view of the game. */
  const look = (choice, seconds, playerAt) => {
    const pose = choice.override;
    return pose ? { cut: choice.cut, goal: grid.target(pose.x, pose.y, pose.z, pose.yaw, pose.pitch), own: false }
      : { cut: choice.cut, goal: playerAt(seconds) ?? grid.base, own: true };
  };
  return function filmEye(to, { film: of, choice, seconds, cameraAt, playerAt, cutBetween }) {
    if (of !== film || to !== grid || cutting !== Boolean(choice.shot)) {
      spots = new Map();
      film = of; grid = to; cutting = Boolean(choice.shot);
    }
    const here = look(choice, seconds, playerAt), last = Math.floor(seconds * PER_SECOND);
    const spot = index => {
      let found = spots.get(index);
      if (!found) {
        const at = index / PER_SECOND;
        spots.set(index, found = look(cameraAt(at), at, playerAt));
        found.jump = index > 0 && cutBetween(at - 1 / PER_SECOND, at);
      }
      return found;
    };
    if (last < 0 || spot(last).cut !== here.cut || cutBetween(last / PER_SECOND, seconds)) return here.goal;
    let first = last;
    while (first > 0 && last - first < SAMPLES && !spot(first).jump && spot(first - 1).cut === here.cut) first--;
    let value = spot(first).goal;
    for (let index = first; index <= last; index++) {
      const from = spot(index), next = index < last ? spot(index + 1) : here;
      const span = index < last ? 1 / PER_SECOND : seconds - index / PER_SECOND, dt = span / SUBSTEPS;
      for (let i = 0; i < SUBSTEPS; i++) {
        const goal = from.goal + (next.goal - from.goal) * (i + 0.5) / SUBSTEPS;
        if (from.own && next.own) {
          // First person after gliding in from a camera: back to the player's own eye as fast as an eye may.
          value += (next.goal - from.goal) / SUBSTEPS + (goal - value) * BACK_TO_OWN_EYE * dt;
        } else value = stepExposure(value, goal, grid.rate, dt);
      }
    }
    if (spots.size > 4096) spots.clear();
    return value;
  };
}

/**
 * What finishFramePose hands to a frame of the open take: the exposure for whichever camera it is drawn through. `grid`, `take` and
 * `editor` are read at every frame. The free camera and the panels of a split picture, which have no path behind them, are looked
 * through by an eye that has been there for long.
 */
export function createReviewEye({ grid, take, editor }) {
  const filmEye = createFilmEye(), cutBetween = (from, to) => editor().clock.cutBetween(from, to);
  const cameraAt = seconds => editor().cameraFor(seconds, 'path'), playerAt = seconds => takeEye(grid(), take(), editor().clock.takeAt(seconds));
  return {
    exposure(pose, choice) {
      const to = grid();
      if (!to || !(take()?.eyeExposure > 0)) return undefined;
      const { override } = choice, split = choice.shot?.split;
      if (choice.cut !== undefined && !split) return filmEye(to, { film: editor().film, choice, seconds: pose.cameraTime ?? 0, cameraAt, playerAt, cutBetween });
      return override ? to.target(override.x, override.y, override.z, override.yaw, override.pitch) : takeEye(to, take(), pose.replayTime);
    },
  };
}

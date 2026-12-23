// A smoke grenade's cloud as a volume: smoke spreads from where the grenade popped through the free space of the map, around
// corners and up stairs, until it has taken up as much room as it would on open ground. Everything is worked out once from the
// map and the place; after that growing, thinning and tearing open are functions of the time, so a take can show any moment.
import { smokeOnLine as thickOnLine } from './grenade-rules.mjs';
import { solidsIn } from './grenade-tools.mjs';
import { SOURCE_UNITS_PER_METER as U } from './movement.mjs';

export { segmentInBox, solidsIn } from './grenade-tools.mjs';

/** The edge of a cell of the volume, in metres. */
export const SMOKE_CELL = 0.4;
export const SMOKE_RADIUS = 144 / U;
const SMOKE_HEIGHT = 134 / U;
/** Seconds: how long it takes to spread, how long it hides players, when it starts to thin and when it is gone. */
export const SMOKE_GROW = 1.1;
export const SMOKE_LIFE = 18;
export const SMOKE_THIN = 17;
export const SMOKE_END = 20.5;
/** A line with more metres of thick smoke on it than this cannot be seen through. */
export const SMOKE_SIGHT = 0.7 * SMOKE_RADIUS;
// In a corridor the same smoke reaches further, but never past this.
const MAX_REACH = 1.8 * SMOKE_RADIUS;
// How many cells the cloud fills on open ground. A little more than half an ellipsoid, because the outer layer is thin.
const CELL_BUDGET = Math.round(1.18 * 2 / 3 * Math.PI * SMOKE_RADIUS ** 2 * SMOKE_HEIGHT / SMOKE_CELL ** 3);
const EDGE = 1.1; // metres over which the outside of the cloud thins out
const SPAN = 2 * Math.ceil(MAX_REACH / SMOKE_CELL) + 1;
// Height counts for a little more than distance along the ground, which makes the cloud lower than it is wide.
const RISE = SMOKE_RADIUS / SMOKE_HEIGHT;

const SOLID = 1, WALL_X = 2, WALL_Y = 4, WALL_Z = 8;

// Marks the cells whose centre is in a solid, and the ways from one centre to the next that a solid crosses.
function markWalls(walls, solids, ox, oy, oz) {
  const last = SPAN - 1, inverse = 1 / SMOKE_CELL;
  const clampLow = value => value < 0 ? 0 : value;
  const clampHigh = value => value > last ? last : value;
  for (const { x, y, z, w, h, d } of solids) {
    // The centres inside the box along each axis; one lower also covers the step into it from the cell before.
    const x0 = Math.ceil((x - w / 2 - ox) * inverse), x1 = clampHigh(Math.floor((x + w / 2 - ox) * inverse));
    const y0 = Math.ceil((y - h / 2 - oy) * inverse), y1 = clampHigh(Math.floor((y + h / 2 - oy) * inverse));
    const z0 = Math.ceil((z - d / 2 - oz) * inverse), z1 = clampHigh(Math.floor((z + d / 2 - oz) * inverse));
    for (let k = clampLow(z0 - 1); k <= z1; k++) {
      for (let j = clampLow(y0 - 1); j <= y1; j++) {
        const inY = j >= y0, inZ = k >= z0;
        if (!inY && !inZ) continue;
        for (let i = clampLow(x0 - 1); i <= x1; i++) {
          const inX = i >= x0;
          const bits = (inX && inY && inZ ? SOLID : 0) | (inY && inZ ? WALL_X : 0) | (inX && inZ ? WALL_Y : 0) | (inX && inY ? WALL_Z : 0);
          if (bits) walls[i + SPAN * (j + SPAN * k)] |= bits;
        }
      }
    }
  }
}

/** A smallest-first queue of cells by distance. */
function createHeap(capacity) {
  let cells = new Int32Array(capacity), keys = new Float32Array(capacity), size = 0;
  return {
    get size() { return size; },
    push(cell, key) {
      if (size === cells.length) {
        const more = new Int32Array(size * 2), moreKeys = new Float32Array(size * 2);
        more.set(cells); moreKeys.set(keys);
        cells = more; keys = moreKeys;
      }
      let at = size++;
      while (at > 0) {
        const parent = (at - 1) >> 1;
        if (keys[parent] <= key) break;
        cells[at] = cells[parent]; keys[at] = keys[parent];
        at = parent;
      }
      cells[at] = cell; keys[at] = key;
    },
    pop() {
      const top = cells[0];
      const cell = cells[--size], key = keys[size];
      let at = 0;
      for (;;) {
        let child = at * 2 + 1;
        if (child >= size) break;
        if (child + 1 < size && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= key) break;
        cells[at] = cells[child]; keys[at] = keys[child];
        at = child;
      }
      cells[at] = cell; keys[at] = key;
      return top;
    },
  };
}

/**
 * The cloud of a smoke that popped at `at` ({ x, y, z }, where the grenade lay): { cell, nx, ny, nz, x, y, z (the centre of
 * the first cell), reach, arrival, weight }. `arrival` is how many metres the smoke travels to a cell, so it is there once
 * smokeFront() has come that far (Infinity where it never is), and `weight` is 0 to 1, thinner toward the outside.
 */
export const fillSmoke = (map, at) => finish(smokeFilling(map, at));

/** Runs work that comes in small steps to its end and returns what the last one gives. */
function finish(steps) {
  let step;
  do step = steps.next(); while (!step.done);
  return step.value;
}

// The cells worked out between two pauses of smokeFilling: a fraction of a millisecond.
const CELLS_A_STEP = 220;
// The map around a smoke is read in this many by this many pieces.
const TILES = 4;

/** The same in small steps, for a game that cannot stop for the few milliseconds it takes: the last one returns the cloud. */
export function* smokeFilling(map, at) {
  const half = (SPAN - 1) / 2;
  const cy0 = at.y + 0.3; // off the floor the grenade lies on
  // The floor under the grenade falls halfway between two centres, where the drawn cloud ends.
  const ox = at.x - half * SMOKE_CELL, oy = cy0 - half * SMOKE_CELL, oz = at.z - half * SMOKE_CELL;
  // A dense place has tens of thousands of boxes around it, so they are gone through a tile at a time. One on the border
  // between two tiles is marked twice, which changes nothing.
  const walls = new Uint8Array(SPAN ** 3), around = MAX_REACH + SMOKE_CELL, tile = around / TILES;
  for (let n = 0; n < TILES * TILES; n++) {
    const x = at.x - around + tile * (2 * (n % TILES) + 1), z = at.z - around + tile * (2 * Math.floor(n / TILES) + 1);
    markWalls(walls, solidsIn(map, x, z, tile, cy0 - around, cy0 + around), ox, oy, oz);
    yield;
  }
  const distance = new Float32Array(walls.length).fill(Infinity);
  const done = new Uint8Array(walls.length);
  const heap = createHeap(4096);
  const STEP_Y = SPAN, STEP_Z = SPAN * SPAN;
  const rise = SMOKE_CELL * RISE;

  // The way in from each side, or Infinity through a wall.
  const reached = (from, open) => open && done[from] ? distance[from] : Infinity;
  function distanceTo(cell, i, j, k) {
    const x = Math.min(i > 0 ? reached(cell - 1, !(walls[cell - 1] & WALL_X)) : Infinity,
      i < SPAN - 1 ? reached(cell + 1, !(walls[cell] & WALL_X)) : Infinity);
    const y = Math.min(j > 0 ? reached(cell - STEP_Y, !(walls[cell - STEP_Y] & WALL_Y)) : Infinity,
      j < SPAN - 1 ? reached(cell + STEP_Y, !(walls[cell] & WALL_Y)) : Infinity);
    const z = Math.min(k > 0 ? reached(cell - STEP_Z, !(walls[cell - STEP_Z] & WALL_Z)) : Infinity,
      k < SPAN - 1 ? reached(cell + STEP_Z, !(walls[cell] & WALL_Z)) : Infinity);
    return eikonal(x, y, z, SMOKE_CELL, rise);
  }

  let start = -1;
  for (let up = 0; up < 6 && start < 0; up++) {
    const cell = half + SPAN * (half + up + SPAN * half);
    if (!(walls[cell] & SOLID)) start = cell;
  }
  let count = 0, reach = 0;
  // A few more than it takes, because the ones that belong to the cloud are only chosen once the distances are put right.
  const spread = Math.round(CELL_BUDGET * 1.15);
  const filled = new Int32Array(spread);
  if (start >= 0) {
    distance[start] = 0;
    heap.push(start, 0);
  }
  while (heap.size && count < spread) {
    const cell = heap.pop();
    if (done[cell]) continue;
    if (distance[cell] > MAX_REACH) break;
    done[cell] = 1;
    filled[count++] = cell;
    if (count % CELLS_A_STEP === 0) yield;
    const i = cell % SPAN, j = Math.floor(cell / SPAN) % SPAN, k = Math.floor(cell / STEP_Z);
    const visit = (next, ni, nj, nk, open) => {
      if (!open || done[next] || walls[next] & SOLID) return;
      const value = distanceTo(next, ni, nj, nk);
      if (value < distance[next]) { distance[next] = value; heap.push(next, value); }
    };
    if (i > 0) visit(cell - 1, i - 1, j, k, !(walls[cell - 1] & WALL_X));
    if (i < SPAN - 1) visit(cell + 1, i + 1, j, k, !(walls[cell] & WALL_X));
    if (j > 0) visit(cell - STEP_Y, i, j - 1, k, !(walls[cell - STEP_Y] & WALL_Y));
    if (j < SPAN - 1) visit(cell + STEP_Y, i, j + 1, k, !(walls[cell] & WALL_Y));
    if (k > 0) visit(cell - STEP_Z, i, j, k - 1, !(walls[cell - STEP_Z] & WALL_Z));
    if (k < SPAN - 1) visit(cell + STEP_Z, i, j, k + 1, !(walls[cell] & WALL_Z));
  }

  yield;
  // Going from cell to cell makes slanting ways a little too long, which would give the cloud corners. A way that is hardly
  // longer than the straight line is that line; one around a wall keeps its detour.
  const j0s = start < 0 ? 0 : Math.floor(start / SPAN) % SPAN, ways = new Float32Array(count);
  for (let n = 0; n < count; n++) {
    const cell = filled[n], i = cell % SPAN - half, j = Math.floor(cell / SPAN) % SPAN - j0s, k = Math.floor(cell / STEP_Z) - half;
    const straight = SMOKE_CELL * Math.sqrt(i * i + k * k + (j * RISE) ** 2);
    ways[n] = distance[cell] = Math.max(straight, distance[cell] - 0.12 * straight - 0.3 * SMOKE_CELL);
  }
  if (count) reach = ways.sort()[Math.min(count, CELL_BUDGET) - 1];
  let kept = 0;
  for (let n = 0; n < count; n++) {
    if (distance[filled[n]] <= reach) filled[kept++] = filled[n];
    else done[filled[n]] = 0;
  }
  count = kept;
  yield;
  // Only the part of the grid the cloud is in is kept, with one empty cell around it.
  let i0 = SPAN, i1 = -1, j0 = SPAN, j1 = -1, k0 = SPAN, k1 = -1;
  for (let n = 0; n < count; n++) {
    const cell = filled[n], i = cell % SPAN, j = Math.floor(cell / SPAN) % SPAN, k = Math.floor(cell / STEP_Z);
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); k0 = Math.min(k0, k); k1 = Math.max(k1, k);
  }
  if (!count) { i0 = i1 = j0 = j1 = k0 = k1 = half; }
  const nx = i1 - i0 + 3, ny = j1 - j0 + 3, nz = k1 - k0 + 3;
  const arrival = new Float32Array(nx * ny * nz).fill(Infinity), weight = new Float32Array(nx * ny * nz);
  const solid = new Uint8Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const gi = i + i0 - 1, gj = j + j0 - 1, gk = k + k0 - 1;
    if (gi < 0 || gj < 0 || gk < 0 || gi >= SPAN || gj >= SPAN || gk >= SPAN) continue;
    const from = gi + SPAN * (gj + SPAN * gk), to = i + nx * (j + ny * k);
    if (walls[from] & SOLID || underFloor(walls, done, from, gj)) solid[to] = 1;
    if (!done[from]) continue;
    arrival[to] = distance[from];
    weight[to] = Math.max(0.12, Math.min(1, (reach + 0.25 * SMOKE_CELL - distance[from]) / EDGE));
  }
  return { cell: SMOKE_CELL, nx, ny, nz, x: ox + (i0 - 1) * SMOKE_CELL, y: oy + (j0 - 1) * SMOKE_CELL, z: oz + (k0 - 1) * SMOKE_CELL,
    reach: Math.max(reach, SMOKE_CELL), arrival, weight, solid, count };
}

// The floors of a map are a centimetre thick, so the cell under one is not solid. Whether an empty cell is the ground under
// the smoke, or in a floor so thick that the smoke drawn into it does not come out below. Under a thin floor is a room, where
// it must not show.
function underFloor(walls, done, cell, j) {
  const STEP_Y = SPAN;
  if (done[cell] || j + 1 >= SPAN || !done[cell + STEP_Y] || !(walls[cell] & WALL_Y)) return false;
  let next = 0, more = false;
  for (let down = 1; down <= j; down++) {
    if (!(walls[cell - down * STEP_Y] & WALL_Y)) continue;
    if (next) { more = true; break; }
    next = down;
  }
  return !next || next === 2 || (next === 1 && !more);
}

/**
 * The distance at a point whose nearest neighbours along the three axes are at `x`, `y` and `z` (Infinity for none), for a
 * front that moves at the same speed in every direction. Stepping cell by cell alone would make the cloud a diamond.
 */
function eikonal(x, y, z, step, stepY) {
  // A side only counts while the front there is behind the answer so far.
  let best = Math.min(x + step, y + stepY, z + step);
  if (x < best && y < best) best = Math.min(best, solve2(x, y, step, stepY));
  if (x < best && z < best) best = Math.min(best, solve2(x, z, step, step));
  if (y < best && z < best) best = Math.min(best, solve2(y, z, stepY, step));
  if (x < best && y < best && z < best) best = Math.min(best, solve3(x, y, z, step, stepY));
  return best;
}
function solve2(a, b, sa, sb) {
  const wa = 1 / (sa * sa), wb = 1 / (sb * sb);
  const sum = wa + wb, mean = (a * wa + b * wb) / sum;
  const root = (1 - wa * wb / sum * (a - b) ** 2) / sum;
  const value = root >= 0 ? mean + Math.sqrt(root) : Infinity;
  return value >= Math.max(a, b) ? value : Infinity;
}
function solve3(x, y, z, step, stepY) {
  const wx = 1 / (step * step), wy = 1 / (stepY * stepY);
  const sum = wx * 2 + wy, mean = (x * wx + y * wy + z * wx) / sum;
  const spread = x * x * wx + y * y * wy + z * z * wx - mean * mean * sum;
  const root = (1 - spread) / sum;
  const value = root >= 0 ? mean + Math.sqrt(root) : Infinity;
  return value >= Math.max(x, y, z) ? value : Infinity;
}

/** How far the smoke has come `age` seconds after it popped, as a share of its full reach: fast at first, then slower. */
export const smokeFront = age => age <= 0 ? 0 : 1.15 * (1 - Math.max(0, 1 - age / SMOKE_GROW) ** 2.2);
/** How much of the cloud has come apart at the end of its life, 0 to 1. */
export const smokeThin = age => Math.min(1, Math.max(0, (age - SMOKE_THIN) / (SMOKE_END - SMOKE_THIN)));
/** When a cell is reached, in seconds after the smoke popped. */
export function smokeArrives(fill, arrival) {
  const share = Math.min(1, arrival / fill.reach / 1.15);
  return SMOKE_GROW * (1 - (1 - share) ** (1 / 2.2));
}

/** The cell of a point in the cloud, or -1 outside its grid. */
export function smokeCellAt(fill, x, y, z) {
  const i = Math.round((x - fill.x) / fill.cell), j = Math.round((y - fill.y) / fill.cell), k = Math.round((z - fill.z) / fill.cell);
  return i < 0 || j < 0 || k < 0 || i >= fill.nx || j >= fill.ny || k >= fill.nz ? -1 : i + fill.nx * (j + fill.ny * k);
}

/** Whether there is thick smoke at a point `age` seconds after the grenade popped. */
export function smokeAt(fill, x, y, z, age) {
  if (age <= 0 || age >= SMOKE_LIFE) return false;
  const cell = smokeCellAt(fill, x, y, z);
  return cell >= 0 && fill.weight[cell] >= 0.35 && fill.arrival[cell] <= smokeFront(age) * fill.reach;
}

/** A bullet or a blast tears smoke open: whether a point is in one of the holes that are open at `time`. */
export function inCarve(carves, x, y, z, time) {
  for (const carve of carves) {
    if (time < carve.at || time >= carve.at + carve.life) continue;
    const { from, to } = carve;
    const ax = to[0] - from[0], ay = to[1] - from[1], az = to[2] - from[2];
    const length = ax * ax + ay * ay + az * az;
    const t = length > 1e-9 ? Math.max(0, Math.min(1, ((x - from[0]) * ax + (y - from[1]) * ay + (z - from[2]) * az) / length)) : 0;
    const dx = x - from[0] - ax * t, dy = y - from[1] - ay * t, dz = z - from[2] - az * t;
    if (dx * dx + dy * dy + dz * dz <= carve.radius * carve.radius) return true;
  }
  return false;
}

export function smokeBounds(fill) {
  const pad = fill.cell / 2;
  return fill.bounds ??= { low: [fill.x - pad, fill.y - pad, fill.z - pad],
    high: [fill.x + (fill.nx - 1) * fill.cell + pad, fill.y + (fill.ny - 1) * fill.cell + pad, fill.z + (fill.nz - 1) * fill.cell + pad] };
}

/** Metres of thick smoke on the line between two points, holes left out. Stops counting once it is more than `enough`. */
export function smokeOnLine(fill, from, to, age, carves, time, enough = Infinity) {
  if (age <= 0 || age >= SMOKE_LIFE) return 0;
  const isHole = carves.length ? (x, y, z) => inCarve(carves, x, y, z, time) : null;
  return thickOnLine(fill, from, to, age, isHole, { bounds: smokeBounds(fill), thickAt: smokeAt, life: SMOKE_LIFE, enough });
}

// How much light is left at every cell after crossing the cloud from the side `d` points to, a layer of cells at a time: each
// takes what the layer before it lets through. Adds `share` of it to `out`.
function shine(fill, weights, [dx, dy, dz], thickness, share, out, passed) {
  const size = [fill.nx, fill.ny, fill.nz], stride = [1, fill.nx, fill.nx * fill.ny], d = [dx, dy, dz];
  const axis = Math.abs(dx) >= Math.abs(dy) && Math.abs(dx) >= Math.abs(dz) ? 0 : Math.abs(dy) >= Math.abs(dz) ? 1 : 2;
  const u = (axis + 1) % 3, v = (axis + 2) % 3, forward = d[axis] > 0 ? 1 : -1;
  // One step along the main axis goes this far along the other two, always between the same four cells.
  const su = d[u] / Math.abs(d[axis]), sv = d[v] / Math.abs(d[axis]);
  const iu = Math.floor(su), iv = Math.floor(sv), fu = su - iu, fv = sv - iv;
  const length = fill.cell * Math.hypot(1, su, sv) * thickness;
  const nu = size[u], nv = size[v], last = size[axis] - 1;
  for (let n = 0; n <= last; n++) {
    const layer = forward > 0 ? last - n : n;
    for (let b = 0; b < nv; b++) for (let a = 0; a < nu; a++) {
      const cell = layer * stride[axis] + a * stride[u] + b * stride[v];
      let light = 1;
      if (n > 0) {
        const from = (layer + forward) * stride[axis], a0 = a + iu, b0 = b + iv;
        const at = (x, y) => x < 0 || y < 0 || x >= nu || y >= nv ? 1 : passed[from + x * stride[u] + y * stride[v]];
        light = (at(a0, b0) * (1 - fu) + at(a0 + 1, b0) * fu) * (1 - fv) + (at(a0, b0 + 1) * (1 - fu) + at(a0 + 1, b0 + 1) * fu) * fv;
      }
      out[cell] += light * share;
      passed[cell] = light * Math.exp(-weights[cell] * length);
    }
  }
}

// Evens out what `field` holds between neighbours along each axis, so that the cells do not show in the light. `spare` is as long.
function soften(fill, field, spare) {
  const size = [fill.nx, fill.ny, fill.nz], stride = [1, fill.nx, fill.nx * fill.ny];
  for (let axis = 0; axis < 3; axis++) {
    const step = stride[axis], last = size[axis] - 1;
    spare.set(field);
    for (let n = 0; n < field.length; n++) {
      const at = Math.floor(n / step) % size[axis];
      field[n] = (spare[at > 0 ? n - step : n] + 2 * spare[n] + spare[at < last ? n + step : n]) / 4;
    }
  }
}

const SKY_RAYS = [[[0, 1, 0], 0.4], [[0.8, 1, 0], 0.15], [[-0.8, 1, 0], 0.15], [[0, 1, 0.8], 0.15], [[0, 1, -0.8], 0.15]];

/**
 * The volume the shader reads, four bytes a cell: how far the smoke travels to it (204 is the whole reach), its weight, how
 * much sun it gets and how much sky. `sun` is the direction toward the sun or null, and `sunAt(x, y, z)` says how much of it (0
 * to 1) passes the map there. Light fades on its way through the cloud, which gives it a lit and a shaded side.
 */
export const bakeSmokeVolume = (fill, sun, sunAt = null) => finish(smokeBaking(fill, sun, sunAt));
/** The same in small steps (see smokeFilling). */
export function* smokeBaking(fill, sun, sunAt = null) {
  const { nx, ny, nz, cell, arrival, weight, solid, reach } = fill;
  const cells = nx * ny * nz;
  const data = new Uint8Array(cells * 4);
  const passed = new Float32Array(cells), sunny = new Float32Array(cells), sky = new Float32Array(cells);
  if (sun) shine(fill, weight, [sun.x, sun.y, sun.z], 0.55, 1, sunny, passed);
  for (const [ray, share] of SKY_RAYS) {
    yield;
    shine(fill, weight, ray, 0.45, share, sky, passed);
  }
  yield;
  soften(fill, sunny, passed);
  soften(fill, sky, passed);
  yield;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const index = i + nx * (j + ny * k), at = index * 4;
    let far = arrival[index], thick = weight[index];
    // Cells inside walls and in the ground take the smoke right beside them, or else at their corners, so nothing thins out
    // where it touches one. Only solid ones: a thin wall must not leak.
    if (solid[index]) {
      for (let reach = 1; reach <= 3 && !thick; reach++) {
        for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const x = i + di, y = j + dj, z = k + dk;
          if (di * di + dj * dj + dk * dk !== reach || x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
          const other = x + nx * (y + ny * z);
          if (weight[other] > thick) { thick = weight[other]; far = arrival[other]; }
        }
      }
    }
    data[at] = Math.min(204, Math.round(far / reach * 204));
    data[at + 1] = Math.round(thick * 255);
    // The empty cells around the cloud too: what is read between them and it would shine through a roof.
    const open = sun && sunny[index] > 0.01 && sunAt ? sunAt(fill.x + i * cell, fill.y + j * cell, fill.z + k * cell) : 1;
    data[at + 2] = Math.round(255 * sunny[index] * open);
    data[at + 3] = Math.round(255 * Math.min(1, sky[index]));
  }
  return data;
}

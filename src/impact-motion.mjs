/**
 * What a bullet leaves behind, worked out without drawing it: which mark, which bits fly off and how, where a tracer is and
 * how a casing falls. Every answer follows from the shot itself (its place, surface and age), never from a frame before or
 * from chance, so live play, review at any speed or order and an export show the same thing. The numbers are Counter-Strike
 * 2's own (impact-fx-table.mjs); impact-fx.mjs draws them.
 */
import { decalFrame } from './blood.mjs';
import { BULLET_MARKS, CASINGS, DEBRIS, PARTICLE_ATLAS, PICTURES, TRACERS, WEAPON_SHOTS } from './impact-fx-table.mjs';
import { impactSurface } from './impact-surfaces.mjs';
import { IMPACT_SECONDS } from './shot-log.mjs';

const clamp01 = value => Math.max(0, Math.min(1, value));
const mix = (range, t) => range[0] + (range[1] - range[0]) * t;
// The same for a range that says how far its draws lean to the low end.
const drawn = ([low, high, lean = 1], t) => low + (high - low) * t ** lean;
const linear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function unit(v, fallback) {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 1e-6 ? [v[0] / length, v[1] / length, v[2] / length] : fallback;
}

/** A number for a place, the same for the point as it was hit and as a take keeps it (whole millimetres). */
export function seedOf(pos, salt = 0) {
  let hash = 2166136261 ^ salt;
  for (let axis = 0; axis < 3; axis++) hash = Math.imul(hash ^ Math.round(pos[axis] * 1000), 16777619) ^ (hash >>> 15);
  hash = Math.imul(hash ^ (hash >>> 13), 0x5bd1e995);
  return (hash ^ (hash >>> 15)) >>> 0;
}
/** Numbers from 0 to 1 that always come in the same order for the same seed. */
export function sequence(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Marks ------------------------------------------------------------------------------------------------------------
/** A mark stays 38 s and then fades for 7, as the old bullet holes did. */
export const MARK_SECONDS = IMPACT_SECONDS;
const MARK_HOLD = 38;
export const markOpacity = age => !(age >= 0) || age >= MARK_SECONDS ? 0 : age <= MARK_HOLD ? 1 : 1 - (age - MARK_HOLD) / (MARK_SECONDS - MARK_HOLD);

/** The mark a bullet leaves on a surface: { tile, width, height, spin, overlay }, or null on what keeps none (leaves, water). */
export function markOf(impact, surface) {
  const { decal, graze } = impactSurface(surface);
  if (!decal) return null;
  const grazed = graze && impact.graze !== undefined;
  const group = BULLET_MARKS[grazed ? graze : decal];
  if (!group) return null;
  const random = sequence(seedOf(impact.pos, 77));
  let total = 0;
  for (const { weight } of group.marks) total += weight;
  let left = random() * total;
  let mark = group.marks[0];
  for (const entry of group.marks) {
    mark = entry;
    left -= entry.weight;
    if (left <= 0) break;
  }
  const spread = (random() * 2 - 1) * mark.variance;
  return { tile: mark.tile, overlay: Boolean(group.overlay), width: mark.width + spread, height: mark.height + spread * mark.height / mark.width,
    spin: grazed ? impact.graze : random() * Math.PI * 2 };
}

// --- Debris -----------------------------------------------------------------------------------------------------------
/** Numbers for each bit: x y z event | velocity, gravity | life, drag, fade in, fade out | radius, grow from, to, bias | colour, alpha |
 *  picture column, row, cells, frames | turn, trail seconds, shortest, longest | glow, lit, width at the head, at the tail */
export const DEBRIS_FLOATS = 32;

/** Which of the effects (DEBRIS) an impact throws up. */
export function debrisOf(impact, surface) {
  if (impact.kind === 'headshot') return impact.surface === 'helmet' ? 'helmet' : 'headshot';
  if (impact.kind === 'flesh') return 'flesh';
  if (impact.kind !== 'wall' && impact.kind !== 'exit') return null;
  const { fx } = impactSurface(surface);
  return DEBRIS[fx] ? fx : 'concrete';
}

/** How long the longest-lived bit of each effect lasts. */
export const DEBRIS_SECONDS = Object.freeze(Object.fromEntries(Object.entries(DEBRIS)
  .map(([name, layers]) => [name, Math.max(...layers.map(layer => layer.life[1]))])));

/**
 * The bits an impact throws up, as numbers for the particle shader (see DEBRIS_FLOATS). The far side of a wall a bullet left
 * throws half as many as the side it entered.
 */
export function buildDebris(impact, name) {
  const { pos, kind } = impact;
  const body = kind === 'headshot' || kind === 'flesh';
  const random = sequence(seedOf(pos, body ? 5 : 3));
  const away = unit(impact.normal ?? [0, 1, 0], [0, 1, 0]);
  let x, y, z;
  if (name === 'flesh' || name === 'headshot') {
    // Blood flies along the bullet: x is its way, z is up. A body's normal points back at the gun.
    x = [-away[0], -away[1], -away[2]];
    y = unit(cross([0, 1, 0], x), [1, 0, 0]);
    z = cross(x, y);
  } else {
    const { right, up } = decalFrame(away, random() * Math.PI * 2);
    x = right; y = up; z = away;
  }
  const out = [];
  const push = (layer, [column, row, cells, frames]) => {
    const vx = layer.low[0] + (layer.high[0] - layer.low[0]) * random(), vy = layer.low[1] + (layer.high[1] - layer.low[1]) * random(),
      vz = layer.low[2] + (layer.high[2] - layer.low[2]) * random();
    const tilt = random() * 2 - 1, around = random() * Math.PI * 2, flat = Math.sqrt(1 - tilt * tilt);
    const kick = layer.scatter ? mix(layer.scatter, random()) : 0;
    const start = layer.spawn ? layer.spawn * Math.cbrt(random()) : 0;
    const dir = [flat * Math.cos(around), tilt, flat * Math.sin(around)];
    const life = drawn(layer.life, random());
    const tint = random(), bright = (layer.glow ?? 1) * (layer.bright ?? 1);
    const colour = axis => linear(layer.colour[0][axis] + (layer.colour[1][axis] - layer.colour[0][axis]) * tint) * bright;
    const pick = layer.pick ? layer.pick[0] + Math.min(layer.pick[1] - layer.pick[0], Math.floor(random() * (layer.pick[1] - layer.pick[0] + 1))) : 0;
    const cell = column + pick * cells;
    const [grow0, grow1, bias] = layer.grow ?? [1, 1, 0.5], [head, tail] = layer.taper ?? [1, 1];
    out.push(
      ...[0, 1, 2].map(axis => pos[axis] + dir[axis] * start), 0,
      ...[0, 1, 2].map(axis => x[axis] * vx + y[axis] * vy + z[axis] * vz + dir[axis] * kick), layer.gravity ?? 0,
      life, layer.drag ?? 0, layer.fadeIn ?? 0, layer.fadeOut ?? 1,
      drawn(layer.radius, random()), grow0, grow1, bias,
      colour(0), colour(1), colour(2), mix(layer.alpha, random()),
      cell % PARTICLE_ATLAS.columns, row + Math.floor(cell / PARTICLE_ATLAS.columns), cells, frames,
      layer.turn ? random() * Math.PI * 2 : 0, ...(layer.trail ? [mix(layer.trail, random()), layer.trail[2], layer.trail[3]] : [0, 0, 0]),
      layer.glow ? 1 : 0, layer.glow ? 0 : 1, head, tail,
    );
  };
  for (const layer of DEBRIS[name] ?? []) {
    let count = Math.round(drawn(layer.count, random()));
    if (kind === 'exit') count = Math.ceil(count / 2);
    const picture = PICTURES[layer.picture];
    if (picture) for (let n = 0; n < count; n++) push(layer, picture);
  }
  return new Float32Array(out);
}

/** Where something thrown is after `t` seconds, along one axis: `speed`, the pull `g` and the share `drag` it loses a second. */
export function thrown(speed, g, drag, t) {
  if (!(drag > 1e-4)) return speed * t + g * t * t / 2;
  const lost = (1 - Math.exp(-drag * t)) / drag;
  return speed * lost + g / drag * (t - lost);
}
export const thrownSpeed = (speed, g, drag, t) => !(drag > 1e-4) ? speed + g * t : speed * Math.exp(-drag * t) + g / drag * (1 - Math.exp(-drag * t));

// --- Tracers ----------------------------------------------------------------------------------------------------------
const PLAIN_SHOT = Object.freeze({ tracer: 'assrifle', every: 1 });
/** What a weapon's shot shows. One the table does not have (Valorant's guns) shows every tracer and throws no casing. */
export const weaponShot = name => (Object.hasOwn(WEAPON_SHOTS, name ?? '') ? WEAPON_SHOTS[name] : PLAIN_SHOT);

const SILENCED = new Set(['USP-S', 'M4A1-S']);
/** The kind of tracer a shot shows, or null: most guns show one in three, and a silenced one none. */
export function tracerOf(shot, name) {
  const row = weaponShot(name);
  const every = SILENCED.has(name) && !shot.unsilenced ? row.everyAlt ?? row.every : row.every;
  if (!every || (every > 1 && seedOf(shot.end, 11) % every)) return null;
  return row.tracer;
}

const SHORT_FLIGHT = 4.57; // metres; nearer than this the game thins a tracer out
/**
 * Where a tracer is `age` seconds after its shot over `distance` metres: { head, tail } in metres from the gun and `alpha`
 * from 0 to 1, or null before it shows and once it has arrived. `out` is filled and returned.
 */
export function tracerAt(kind, age, distance, out = {}) {
  const { speed, trail, longest, grow, fade } = TRACERS[kind];
  const flight = distance / speed;
  if (!(age >= 0) || age >= flight) return null;
  const share = age / flight;
  const alpha = share < fade[0] ? 0 : share < fade[1] ? (share - fade[0]) / (fade[1] - fade[0]) : share > fade[2] ? (1 - share) / (1 - fade[2]) : 1;
  if (!(alpha > 0)) return null;
  out.head = speed * age;
  out.tail = Math.max(0, out.head - Math.min(longest, speed * (trail[0] + trail[1]) / 2) * Math.min(1, age / grow));
  out.alpha = alpha * Math.min(1, distance / SHORT_FLIGHT);
  return out;
}

// The smoke a sniper's bullet pulls through the air (weapon_tracers_rifle_wisp).
export const WISP_SECONDS = 2;
export function wispAt(age, out = {}) {
  if (!(age >= 0) || age >= WISP_SECONDS) return null;
  const share = age / WISP_SECONDS;
  out.radius = 0.02 * (share < 0.075 ? 3 - 2.5 * share / 0.075 : 0.5 + 4.5 * (share - 0.075) / 0.925);
  out.alpha = 0.3 * clamp01(share / 0.03) * (1 - share);
  // It glows like the muzzle flash at first.
  out.heat = Math.max(0, 1 - share / 0.15);
  return out;
}

// --- Barrel smoke -----------------------------------------------------------------------------------------------------
// weapon_muzzle_smoke: a rope of smoke through points given off eight times a second for three seconds.
const SMOKE_POINTS = 25, SMOKE_EMIT = 3, SMOKE_EVERY = 1 / 8;
export const BARREL_SMOKE_SECONDS = 3.9;
/**
 * The rope at `age`: up to 25 rows of { x, y, z, radius, alpha } from the muzzle outwards, in metres and with y up. `rows` is
 * filled; returns how many there are.
 */
export function barrelSmokeAt(seed, age, rows) {
  let count = 0;
  if (!(age >= 0) || age >= BARREL_SMOKE_SECONDS) return 0;
  const newest = Math.min(SMOKE_POINTS - 1, Math.floor(Math.min(age, SMOKE_EMIT) / SMOKE_EVERY));
  for (let n = newest; n >= 0; n--) {
    const born = n * SMOKE_EVERY, since = age - born;
    const life = 3.25 - 0.75 * born;
    if (since >= life) continue;
    const row = rows[count] ??= {};
    const drift = Math.max(0, since - 0.1);
    // The drift turns slowly from one point to the next, so the rope bends instead of breaking up.
    const wind = (salt, speed) => Math.sin(seed % 997 + salt + born * speed) * 0.254;
    const wide = born < 1.25 ? Math.min(1, born) * 2.5 : Math.max(0, 1 - (born - 1.25) / 0.75) * 2.5;
    row.x = wind(0, 1.3) * drift * 0.6;
    row.y = (0.317 + 0.0635 * Math.sin(seed % 991 + born * 2.1)) * drift;
    row.z = wind(2.4, 1.7) * drift * 0.6;
    row.radius = 0.0127 * Math.max(0.15, wide);
    row.alpha = 0.392 * clamp01(since / 0.65) * clamp01((life - since) / 1.05) * clamp01((3.4 - born) / 0.6);
    count += 1;
  }
  return count;
}

// --- Casings ----------------------------------------------------------------------------------------------------------
// The ejection port of the game's guns points this far up.
const PORT = 23.7 * Math.PI / 180;
const FLOOR_REACH = 6;

function shotWay(shot) {
  if (shot.end) return unit([shot.end[0] - shot.start[0], shot.end[1] - shot.start[1], shot.end[2] - shot.start[2]], [0, 0, -1]);
  const flat = Math.cos(shot.pitch ?? 0);
  return [-Math.sin(shot.yaw ?? 0) * flat, Math.sin(shot.pitch ?? 0), -Math.cos(shot.yaw ?? 0) * flat];
}

/**
 * The fall of the casing a shot throws, or null when its gun throws none. `cast(origin, direction, distance)` finds the
 * world (worldCast in match.mjs); it is asked three times at most. `mirrored` is a gun held in the left hand.
 */
export function casingPath(shot, name, cast, { mirrored = false } = {}) {
  const { casing, eject } = weaponShot(name);
  const motion = CASINGS[casing];
  if (!motion) return null;
  const random = sequence(seedOf(shot.start, 21) ^ seedOf(shot.end ?? [shot.yaw ?? 0, shot.pitch ?? 0, 0], 22));
  const way = shotWay(shot);
  const right = unit([-way[2], 0, way[0]], [1, 0, 0]);
  const up = cross(right, way);
  const side = mirrored ? -1 : 1;
  // The player's shot starts just ahead of the gun's muzzle; a bot's at its eyes.
  const [ahead, aside, below] = shot.shooter === undefined ? [-0.15, mirrored ? -0.36 : 0, 0.05] : [0.35, 0.1, 0.15];
  const at = [0, 1, 2].map(axis => shot.start[axis] + way[axis] * ahead + right[axis] * aside - up[axis] * below);
  const out = motion.low[0] + (motion.high[0] - motion.low[0]) * random(), forward = motion.low[1] + (motion.high[1] - motion.low[1]) * random(),
    rise = motion.low[2] + (motion.high[2] - motion.low[2]) * random();
  const wide = (out * Math.cos(PORT) - rise * Math.sin(PORT)) * side, high = out * Math.sin(PORT) + rise * Math.cos(PORT);
  const speed = [0, 1, 2].map(axis => right[axis] * wide + way[axis] * forward + up[axis] * high);
  const { gravity, drag } = motion;

  const legs = [{ t: 0, pos: at, speed }];
  // A wall beside the gun throws it back.
  const sweep = Math.hypot(speed[0], speed[2]);
  const reach = sweep * (1 - Math.exp(-drag * 1.2)) / drag;
  const beside = sweep > 0.1 ? cast(at, [speed[0] / sweep, 0, speed[2] / sweep], reach) : null;
  if (beside && beside.normal) {
    const gone = Math.max(0, beside.distance - 0.01) * drag / sweep;
    const t = gone < 1 ? -Math.log(1 - gone) / drag : Infinity;
    if (t < 1.2) {
      const soft = mix(motion.bounce, random());
      const now = speed.map((v, axis) => thrownSpeed(v, axis === 1 ? gravity : 0, drag, t));
      const into = now[0] * beside.normal[0] + now[1] * beside.normal[1] + now[2] * beside.normal[2];
      legs.push({ t, pos: at.map((v, axis) => v + thrown(speed[axis], axis === 1 ? gravity : 0, drag, t)),
        speed: now.map((v, axis) => (v - 2 * into * beside.normal[axis]) * (axis === 1 ? 1 : soft + 0.2)) });
    }
  }
  // Where it comes down, tried from as high as it gets.
  const last = legs[legs.length - 1];
  const land = [0, 2].map(axis => last.pos[axis] + thrown(last.speed[axis], 0, drag, 0.55));
  const below1 = cast([land[0], at[1], land[1]], [0, -1, 0], FLOOR_REACH) ?? cast(at, [0, -1, 0], FLOOR_REACH);
  const floor = below1 ? at[1] - below1.distance + 0.006 : null;
  let rests = Infinity;
  if (floor !== null) {
    for (let bounces = 0; bounces < 3; bounces++) {
      const leg = legs[legs.length - 1];
      let low = 0, high = 3;
      // It starts at or above the floor, so there is one time at which it comes back down to it.
      const height = t => leg.pos[1] + thrown(leg.speed[1], gravity, drag, t) - floor;
      const peak = leg.speed[1] > 0 ? Math.log(1 + leg.speed[1] * drag / -gravity) / drag : 0;
      low = peak;
      if (height(high) > 0) break;
      for (let n = 0; n < 24; n++) {
        const mid = (low + high) / 2;
        if (height(mid) > 0) low = mid; else high = mid;
      }
      const soft = mix(motion.bounce, random());
      const fall = thrownSpeed(leg.speed[1], gravity, drag, high);
      legs.push({ t: leg.t + high, pos: leg.pos.map((v, axis) => axis === 1 ? floor : v + thrown(leg.speed[axis], 0, drag, high)),
        speed: leg.speed.map((v, axis) => axis === 1 ? -fall * soft : thrownSpeed(v, 0, drag, high) * (soft + 0.15)) });
      if (-fall * soft < 0.35) break;
    }
    rests = legs[legs.length - 1].t;
  }
  const spin = mix(motion.spin, random()) * (random() < 0.5 ? -1 : 1);
  const tilt = random() * 2 - 1, around = random() * Math.PI * 2, flat = Math.sqrt(1 - tilt * tilt);
  return { casing, scale: motion.scale, delay: Math.max(motion.delay, eject ?? 0), life: motion.life, legs, rests, gravity, drag,
    spin, axis: [flat * Math.cos(around), tilt, flat * Math.sin(around)], turn: random() * Math.PI * 2, lie: random() * Math.PI * 2, mirrored };
}

/**
 * The casing `age` seconds after its shot: fills `out.pos`, `out.angle` (about path.axis), `out.lying` (0 in the air to 1 flat
 * on the floor) and `out.scale`, and returns it, or null before it leaves the gun and once it is gone.
 */
export function casingAt(path, age, out = { pos: [0, 0, 0] }) {
  const t = age - path.delay;
  if (!(t >= 0) || t >= path.life) return null;
  const rested = t >= path.rests;
  let leg = path.legs[0], next = null;
  for (let n = 0; n < path.legs.length; n++) {
    if (path.legs[n].t > t) { next = path.legs[n]; break; }
    leg = path.legs[n];
  }
  const since = rested ? 0 : t - leg.t;
  for (let axis = 0; axis < 3; axis++) out.pos[axis] = leg.pos[axis] + (rested ? 0 : thrown(leg.speed[axis], axis === 1 ? path.gravity : 0, path.drag, since));
  out.angle = path.turn + path.spin * Math.min(t, path.rests);
  // It falls flat over its last bounce.
  const settle = path.legs.length > 1 && path.rests < Infinity ? path.legs[path.legs.length - 2] : null;
  out.lying = rested ? 1 : settle && !next ? 1 : settle && leg === settle ? clamp01((t - settle.t) / Math.max(1e-3, path.rests - settle.t)) : 0;
  out.scale = path.scale * clamp01((path.life - t) / 0.15);
  return out;
}

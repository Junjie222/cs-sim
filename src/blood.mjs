// Blood a bullet leaves on the world when it hits a player, after CS2:
//  - floor spray (particles/blood_impact/blood_impact_{low,med,high}_vis_spray_trail.vpcf): one drop flies on along
//    the bullet, falls, and where it dies a spray decal is projected onto the ground below it (the *_ground_decal*
//    children), which fades in, stays 5-10 s (20 s for one variant) and fades out;
//  - wall splats (blood-drops.mjs): 1, 2 or 4 drops, more the harder the hit, fly on beside the bullet; each surface they
//    reach takes one of CS2's wall blood decals.
// Everything is decided when the shot happens, from a seed made of the hit, so takes replay the same blood.
import { BLOOD_SPRAY_DECALS, BLOOD_WALL_DECALS } from './blood-decal-table.mjs';
import { dropsOf, throwDrop } from './blood-drops.mjs';

const UNIT = 0.0254; // metres per Source unit
const GROUND_TRACE = 256 * UNIT;
const DEG = Math.PI / 180;

// Drop flight per hit height (blood_impact_<tier>_vis_spray_trail), in Source units and seconds, and the decals one of
// which it leaves, picked at random.
const SPRAY_TIERS = {
  high: {
    forward: [100, 200], side: 50, up: [25, 50], scatter: 0, gravity: 550, life: [0.5, 0.75],
    decals: [
      { decal: 'spray_high', radius: [30, 40], offset: 32, life: [5, 10], spin: 45, fadeIn: 0.14, fadeOut: 0.1 },
      { decal: 'spray_high', radius: [30, 40], offset: 32, life: [5, 10], spin: 45, fadeIn: 0.14, fadeOut: 0.1 },
      { decal: 'spray_lowalt_b', radius: [30, 40], offset: 64, life: [20, 20], spin: 30, fadeIn: 0, fadeOut: 0.2 },
    ],
  },
  med: {
    forward: [120, 250], side: 0, up: [25, 50], scatter: 50, gravity: 450, life: [0.5, 0.75],
    decals: [
      { decal: 'spray_med', radius: [30, 40], offset: 32, life: [5, 10], spin: 45, fadeIn: 0.14, fadeOut: 0.1 },
      { decal: 'spray_medalt', radius: [30, 40], offset: 32, life: [5, 10], spin: 30, fadeIn: 0.14, fadeOut: 0.1 },
      { decal: 'spray_lowalt_b', radius: [30, 40], offset: 64, life: [20, 20], spin: 30, fadeIn: 0, fadeOut: 0.2 },
    ],
  },
  low: {
    forward: [200, 350], side: 50, up: [25, 50], scatter: 50, gravity: 450, life: [0.5, 0.65],
    decals: [
      { decal: 'spray_low', radius: [20, 25], offset: 64, life: [5, 10], spin: null, fadeIn: 0.14, fadeOut: 0.1 },
      { decal: 'spray_lowalt', radius: [20, 30], offset: 64, life: [5, 10], spin: null, fadeIn: 0.14, fadeOut: 0.1 },
    ],
  },
};

/** The fade timings of a floor spray by its tile, for the view. */
export const BLOOD_FLOOR_FADES = Object.freeze(Object.fromEntries(
  Object.values(SPRAY_TIERS).flatMap(tier => tier.decals).map(d => [BLOOD_SPRAY_DECALS[d.decal].tile, { fadeIn: d.fadeIn, fadeOut: d.fadeOut }])));

/** A small deterministic generator, so the same hit always bleeds the same way. */
export function bloodRandom(...values) {
  let seed = 0x9e3779b9;
  for (const value of values) seed = Math.imul(seed ^ Math.round(value * 1000), 0x85ebca6b) ^ (seed >>> 13);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const range = (random, [min, max]) => min + (max - min) * random();
const length = v => Math.hypot(v[0], v[1], v[2]);
const scale = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = v => { const l = length(v) || 1; return scale(v, 1 / l); };
const round = (value, step = 1000) => Math.round(value * step) / step;

/**
 * A decal's axes on a surface with normal `n`, turned `spin` radians about it: `up` is where the top of the texture
 * points, `right` its right. Spin 0 points `up` at the world's up projected onto the surface (on floors, along -z).
 */
export function decalFrame(n, spin = 0) {
  const normal = normalize(n);
  const reference = Math.abs(normal[1]) < 0.95 ? [0, 1, 0] : [0, 0, -1];
  const up0 = normalize(add(reference, scale(normal, -dot(reference, normal))));
  const right0 = cross(up0, normal);
  const c = Math.cos(spin), s = Math.sin(spin);
  return { right: add(scale(right0, c), scale(up0, -s)), up: add(scale(up0, c), scale(right0, s)), normal };
}

/** The spin that points a decal's top along `direction` on a surface with normal `n`, or null when it runs into it. */
function spinAlong(n, direction) {
  const { right, up } = decalFrame(n, 0);
  const x = dot(direction, right), y = dot(direction, up);
  return Math.hypot(x, y) > 0.3 ? Math.atan2(x, y) : null;
}

/**
 * Shrinks a decal until the surface is under it all round (no blood hanging off a ledge or a corner), or null when
 * even a small one does not fit. `cast(origin, direction, distance)` returns `{ distance, normal }` or null.
 */
function fitDecal(cast, pos, normal, size) {
  const { right, up } = decalFrame(normal, 0);
  for (let attempt = 0, s = size; attempt < 3; attempt++, s *= 0.7) {
    const reach = s * 0.34;
    const supported = [0, 1, 2, 3].every(k => {
      const angle = k * Math.PI / 2 + Math.PI / 4;
      const offset = add(scale(right, Math.cos(angle) * reach), scale(up, Math.sin(angle) * reach));
      const hit = cast(add(add(pos, offset), scale(normal, 0.08)), scale(normal, -1), 0.2);
      return hit && hit.distance > 0.03 && hit.distance < 0.14;
    });
    if (supported) return s;
    if (s < 0.3) break;
  }
  return null;
}

/**
 * The blood a hit leaves: impacts of kind 'blood' (a wall splat, shown at once) and 'bloodfloor' (a floor spray that
 * lands `delay` seconds later and lasts `life`). `hit` is the point on the player, `vector` the bullet's unit
 * direction, `zone` the hit zone ('head', 'leg', ...), `cast` a world ray test as in fitDecal.
 */
export function bloodImpacts({ hit, vector, damage, zone, cast, limit = 5 }) {
  if (!(damage > 0) || !cast) return [];
  const random = bloodRandom(hit[0], hit[1], hit[2], vector[0], vector[1], vector[2], damage);
  const impacts = [];

  // Floor spray: one drop on along the bullet, then a decal on the ground below where it dies.
  const tier = SPRAY_TIERS[zone === 'head' ? 'high' : zone === 'leg' ? 'low' : 'med'];
  const flat = normalize([vector[0], 0, vector[2]]);
  const side = [-flat[2], 0, flat[0]];
  const scatter = normalize([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1]);
  const velocity = add(add(add(
    scale(vector, range(random, tier.forward)),
    scale(side, (random() * 2 - 1) * tier.side)),
    [0, range(random, tier.up), 0]),
    scale(scatter, tier.scatter * random()));
  const flight = range(random, tier.life);
  const travel = add(scale(velocity, flight * UNIT), [0, -0.5 * tier.gravity * flight * flight * UNIT, 0]);
  let land = add(hit, travel);
  // CS2's drop passes through walls; this one stops at them, so its blood never lands on the far side.
  const across = [travel[0], 0, travel[2]];
  const acrossDistance = length(across);
  if (acrossDistance > 0.01) {
    const wall = cast(hit, scale(across, 1 / acrossDistance), acrossDistance);
    if (wall) land = add(hit, scale(across, Math.max(0, wall.distance - 0.08) / acrossDistance));
  }
  const choice = tier.decals[Math.floor(random() * tier.decals.length)];
  const decal = BLOOD_SPRAY_DECALS[choice.decal];
  // Its +offset start may be above a ceiling: start below whatever is overhead instead.
  const overhead = cast([land[0], Math.max(land[1], hit[1] - 0.2), land[2]], [0, 1, 0], choice.offset * UNIT);
  const start = [land[0], Math.max(land[1], hit[1] - 0.2) + (overhead ? Math.max(0, overhead.distance - 0.05) : choice.offset * UNIT), land[2]];
  const ground = cast(start, [0, -1, 0], GROUND_TRACE);
  if (ground && ground.normal?.[1] > 0.5) {
    const pos = add(start, [0, -ground.distance, 0]);
    const along = spinAlong(ground.normal, flat);
    const spin = choice.spin === null || along === null ? random() * Math.PI * 2 : along + (random() * 2 - 1) * choice.spin * DEG;
    const size = fitDecal(cast, pos, ground.normal, 2 * range(random, choice.radius) * UNIT);
    if (size) {
      impacts.push({
        pos: pos.map(v => round(v)), normal: ground.normal.map(v => round(v)), kind: 'bloodfloor',
        tile: decal.tile, size: round(size), spin: round(spin), delay: round(flight), life: round(range(random, choice.life)),
      });
    }
  }

  const { count, spread } = dropsOf(damage);
  for (let i = 0; i < count && impacts.length < limit; i++) {
    const drop = throwDrop(vector, spread, random, BLOOD_WALL_DECALS);
    const surface = cast(hit, drop.direction, drop.reach);
    if (!surface?.normal) continue;
    const pos = add(hit, scale(drop.direction, surface.distance));
    const along = spinAlong(surface.normal, drop.direction);
    const size = fitDecal(cast, pos, surface.normal, drop.size);
    if (!size) continue;
    impacts.push({
      pos: pos.map(v => round(v)), normal: surface.normal.map(v => round(v)), kind: 'blood',
      tile: drop.tile, size: round(size), spin: round(along === null ? drop.anyTurn : along + drop.turn),
    });
  }
  return impacts.slice(0, limit);
}

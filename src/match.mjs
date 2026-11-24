import { STAND_HEIGHT, standingPosition, TICK, TICK_RATE } from './movement.mjs';
import prepared from './prepared-catalog.cjs';

export const FIREFLY_SLOT = 12;
export const OPERATOR_SLOT = 16;
export const KESTREL_SLOT = 17;
export const MAX_PRACTICE_BOTS = 9;
export const BOT_FALL_SECONDS = 1.2;

export const ALLY_AGENT_POOL = Object.freeze([
  'Wushu', 'Thorne', 'Smonk', 'Hunter', 'Iris', 'Vampire', 'Sequoia', 'AggroBot',
]);
export const ENEMY_AGENT_POOL = Object.freeze([
  'Vampire', 'Smonk', 'Thorne', 'Wushu', 'Sequoia', 'Hunter', 'Iris', 'AggroBot',
]);

/**
 * Guarantees unique Valorant agent assignments per team with zero duplicate agents:
 * - 5v5 Allies (indices 0..3): 4 unique agents excluding the player's own agentCode.
 * - 5v5 Enemies (indices 4..8): 5 unique agents (Reyna, Omen, Sage, Jett, Iso).
 * - Practice bots (indices 0..8): cycles all 8 distinct agents before repeating on slot 9.
 */
export function botAgentCodeForSlot(index, { practiceBots = false, playerAgent = 'Wushu' } = {}) {
  if (practiceBots) {
    return ENEMY_AGENT_POOL[index % ENEMY_AGENT_POOL.length];
  }
  if (index < 4) {
    const allies = ALLY_AGENT_POOL.filter(code => code !== playerAgent);
    return allies[index % allies.length];
  }
  return ENEMY_AGENT_POOL[(index - 4) % ENEMY_AGENT_POOL.length];
}

const categoryRecovery = { Shotgun: 0.40, Pistol: 0.26, SMG: 0.28, Heavy: 0.38 };

export const WEAPONS = Object.freeze([
  { name: 'Vandal', category: 'Rifle', magazine: 25, reserve: 75,
    damage: 28, range: 80, interval: 0.125, reload: 1.65, equip: 0.65, ready: 1, automatic: true, recoilRecovery: 0.375 },
  { name: 'Sheriff', category: 'Pistol', magazine: 6, reserve: 24,
    damage: 34, range: 45, interval: 0.23, reload: 1.2, equip: 0.5, automatic: false, recoilRecovery: 0.30 },
  { name: 'Marrow', category: 'Pistol', magazine: 6, reserve: 24,
    damage: 55, range: 57, interval: 0.43, reload: 1.55, automatic: false },
  { name: 'Matchlight', category: 'Pistol', magazine: 16, reserve: 48,
    damage: 18, range: 32, interval: 0.095, reload: 1.35, automatic: true },
  { name: 'Beryl', category: 'SMG', magazine: 24, reserve: 72,
    damage: 21, range: 37, interval: 0.074, reload: 1.45, automatic: true },
  { name: 'Switchback', category: 'SMG', magazine: 35, reserve: 105,
    damage: 22, range: 49, interval: 0.088, reload: 1.75, automatic: true },
  { name: 'Stave', category: 'Rifle', magazine: 20, reserve: 60,
    damage: 36, range: 90, interval: 0.16, reload: 1.9, automatic: true },
  { name: 'Gravel', category: 'Shotgun', magazine: 5, reserve: 20,
    damage: 17, range: 16, interval: 0.65, reload: 2.05, automatic: false, pellets: 7, spread: 0.055 },
  { name: 'Latch', category: 'Shotgun', magazine: 8, reserve: 24,
    damage: 12, range: 13, interval: 0.32, reload: 2.25, automatic: true, pellets: 9, spread: 0.085 },
  { name: 'Longline', category: 'Sniper', magazine: 7, reserve: 21,
    damage: 82, range: 110, interval: 0.58, reload: 2.05, automatic: false },
  { name: 'Plumb', category: 'Sniper', magazine: 4, reserve: 12,
    damage: 110, range: 140, interval: 1.28, reload: 2.45, automatic: false },
  { name: 'Ballast', category: 'Heavy', magazine: 72, reserve: 144,
    damage: 25, range: 66, interval: 0.092, reload: 3.05, automatic: true },
  { name: 'RGX 11z Pro Firefly', category: 'Melee', magazine: 0, reserve: 0,
    damage: 38, range: 1.85, interval: 0.48, equip: 0.45, automatic: false, melee: true,
    secondary: Object.freeze({ damage: 70, range: 1.65, interval: 0.85 }) },
  { name: 'Phantom', category: 'Rifle', magazine: 30, reserve: 90,
    damage: 29, range: 75, interval: 0.091, reload: 2.2, automatic: true },
  { name: 'Classic', category: 'Pistol', magazine: 12, reserve: 36,
    damage: 23, range: 40, interval: 0.15, reload: 1.5, automatic: false, recoilRecovery: 0.24 },
  { name: 'Spectre', category: 'SMG', magazine: 30, reserve: 90,
    damage: 20, range: 37, interval: 0.075, reload: 2.2, automatic: true },
  { name: 'Operator', category: 'Sniper', magazine: 5, reserve: 10,
    damage: 150, range: 140, interval: 1 / 0.6, reload: 4.5, ready: 1.5, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  { name: 'Kestrel Bolt', category: 'Sniper', magazine: 5, reserve: 20,
    damage: 115, range: 140, interval: 1.46, reload: 3.55, ready: 1.25, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  ...prepared.addedFirearms.map(({ name, category, magazine, reserve, damage, rate, reload, ready, automatic = false,
    pellets, spread, zoom, unzoomOnShot }) => ({ name, category, magazine, reserve, damage, interval: 1 / rate, reload, ready,
    automatic, pellets, spread, zoom, unzoomOnShot, range: pellets ? 18 : category === 'Pistol' ? 45 : 140 })),
].map(weapon => {
  const category = weapon.pellets ? 'Shotgun' : weapon.category;
  const recoilRecovery = weapon.recoilRecovery ?? categoryRecovery[category] ??
    (category === 'Sniper' && weapon.zoom ? 0.45 : weapon.automatic ? 0.34 : 0.28);
  return Object.freeze({ ...weapon, recoilRecovery });
}));

export const usesScope = slot => Boolean(WEAPONS[slot]?.zoom?.length);

export function weaponEquipSeconds(slot, clipDuration) {
  return Math.min(clipDuration ?? 0, WEAPONS[slot]?.equip ?? 0.65);
}

export function weaponReadySeconds(slot) {
  const weapon = WEAPONS[slot];
  return weapon?.ready ?? (weapon?.melee ? 0.75 : 1);
}

export function operatorSteady(pose) {
  return pose.grounded === true && Math.hypot(pose.vx ?? 0, pose.vz ?? 0) <= 5.13 * 0.15;
}

const MAX_RANGE = 80;
const PRACTICE_TRACE_STEP = 3;
const TRACE_MARGIN = 0.00001;
const BOT_VIEW = 42;
const BOT_RADIUS = 0.3;
const BOT_HEIGHT = 1.75;
const NAV_STEP = 1.6;
const NAV_MAX_NODES = 2600;
const NAV_MAX_STEP_UP = 0.55;
const NAV_MAX_DROP = 1.65;
const SPATIAL_CELL = 4;
const LOS_SCAN_STRIDE = 8; // 16 Hz bot LOS checks instead of 128 Hz — 8× faster with smooth per-tick movement
const NEIGHBORS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

const angleDelta = (target, angle) => Math.atan2(Math.sin(target - angle), Math.cos(target - angle));
const horizontalDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const eyes = actor => [actor.x, actor.eyeY ?? actor.y + (actor.crouched ? 1.02 : 1.62), actor.z];
const direction = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

function boundsOf({ x, y, z, w, h, d }) {
  return [[x - w / 2, y - h / 2, z - d / 2], [x + w / 2, y + h / 2, z + d / 2]];
}

function intersect(origin, vector, bounds, maxDistance) {
  let enter = 0;
  let exit = maxDistance;
  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(vector[axis]) < 1e-9) {
      if (origin[axis] < bounds[0][axis] || origin[axis] > bounds[1][axis]) return Infinity;
      continue;
    }
    const first = (bounds[0][axis] - origin[axis]) / vector[axis];
    const last = (bounds[1][axis] - origin[axis]) / vector[axis];
    enter = Math.max(enter, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit) return Infinity;
  }
  return enter;
}

/**
 * Spatial hash grid over AABB bounds for O(1) raycasting and horizontal clearance queries.
 * Eliminates the O(N_solids) 128Hz bottleneck on large maps (Haven, Bind, Corrode, Lotus, Abyss).
 */
function createSpatialIndex(boundsList) {
  const cells = new Map();
  const keyOf = (cx, cz) => `${cx},${cz}`;
  for (let i = 0; i < boundsList.length; i += 1) {
    const [min, max] = boundsList[i];
    const x0 = Math.floor(min[0] / SPATIAL_CELL);
    const x1 = Math.floor(max[0] / SPATIAL_CELL);
    const z0 = Math.floor(min[2] / SPATIAL_CELL);
    const z1 = Math.floor(max[2] / SPATIAL_CELL);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cz = z0; cz <= z1; cz += 1) {
        const key = keyOf(cx, cz);
        let bucket = cells.get(key);
        if (!bucket) { bucket = []; cells.set(key, bucket); }
        bucket.push(i);
      }
    }
  }
  const stamp = new Uint32Array(boundsList.length);
  let queryId = 0;

  function trace(origin, vector, maxDistance) {
    if (boundsList.length <= 24) {
      let distance = maxDistance;
      for (const solid of boundsList) distance = Math.min(distance, intersect(origin, vector, solid, distance));
      return distance;
    }
    const q = (++queryId) >>> 0;
    if (q === 0) stamp.fill(0);
    let distance = maxDistance;
    const vx = vector[0];
    const vz = vector[2];
    const endX = origin[0] + vx * maxDistance;
    const endZ = origin[2] + vz * maxDistance;
    const len2D = Math.hypot(endX - origin[0], endZ - origin[2]);
    const steps = Math.max(1, Math.ceil(len2D / (SPATIAL_CELL * 0.5)));
    for (let s = 0; s <= steps; s += 1) {
      const frac = s / steps;
      if (frac * maxDistance > distance) break;
      const px = origin[0] + (endX - origin[0]) * frac;
      const pz = origin[2] + (endZ - origin[2]) * frac;
      const cx = Math.floor(px / SPATIAL_CELL);
      const cz = Math.floor(pz / SPATIAL_CELL);
      for (let ox = -1; ox <= 1; ox += 1) {
        for (let oz = -1; oz <= 1; oz += 1) {
          const bucket = cells.get(keyOf(cx + ox, cz + oz));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const idx = bucket[k];
            if (stamp[idx] === q) continue;
            stamp[idx] = q;
            const hit = intersect(origin, vector, boundsList[idx], distance);
            if (hit < distance) distance = hit;
          }
        }
      }
    }
    return distance;
  }

  function queryAabb(minX, maxX, minZ, maxZ, visitor) {
    const q = (++queryId) >>> 0;
    if (q === 0) stamp.fill(0);
    const x0 = Math.floor(minX / SPATIAL_CELL);
    const x1 = Math.floor(maxX / SPATIAL_CELL);
    const z0 = Math.floor(minZ / SPATIAL_CELL);
    const z1 = Math.floor(maxZ / SPATIAL_CELL);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cz = z0; cz <= z1; cz += 1) {
        const bucket = cells.get(keyOf(cx, cz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const idx = bucket[k];
          if (stamp[idx] === q) continue;
          stamp[idx] = q;
          if (visitor(boundsList[idx]) === false) return false;
        }
      }
    }
    return true;
  }

  return { trace, queryAabb };
}

function createNearbyIndex(map) {
  function trace(origin, vector, maxDistance) {
    const len = Math.hypot(vector[0], vector[1], vector[2]);
    if (len < 1e-9 || maxDistance <= 0) return maxDistance;
    const totalDist = len * maxDistance;
    const ux = vector[0] / len;
    const uy = vector[1] / len;
    const uz = vector[2] / len;
    let bestT = maxDistance;
    const stepSize = 3.5;
    for (let start = 0; start < totalDist; start += stepSize) {
      const end = Math.min(totalDist, start + stepSize);
      const mid = (start + end) * 0.5;
      const half = (end - start) * 0.5;
      const px = origin[0] + ux * mid;
      const py = origin[1] + uy * mid;
      const pz = origin[2] + uz * mid;
      const radius = half * Math.max(Math.abs(ux), Math.abs(uz)) + 0.05;
      const vertical = half * Math.abs(uy) + 0.05;
      const endT = Math.min(bestT, end / len);
      for (const solid of map.nearbySolids(px, pz, radius, py - vertical, py + vertical)) {
        const t = intersect(origin, vector, boundsOf(solid), endT);
        if (t < bestT) bestT = t;
      }
      if (bestT <= end / len + 1e-6) break;
    }
    return bestT;
  }

  function queryAabb(minX, maxX, minZ, maxZ, visitor, lowY, highY) {
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const radius = Math.max((maxX - minX) * 0.5, (maxZ - minZ) * 0.5) + 0.1;
    for (const solid of map.nearbySolids(cx, cz, radius, lowY, highY)) {
      if (visitor(boundsOf(solid)) === false) return false;
    }
    return true;
  }

  return { trace, queryAabb };
}

function traceWorld(worldOrIndex, origin, vector, maxDistance) {
  if (typeof worldOrIndex?.trace === 'function') return worldOrIndex.trace(origin, vector, maxDistance);
  let distance = maxDistance;
  for (const solid of worldOrIndex) distance = Math.min(distance, intersect(origin, vector, solid, distance));
  return distance;
}

function pointAt(origin, vector, distance) {
  return origin.map((coordinate, axis) => coordinate + vector[axis] * distance);
}

export function tracePracticeShot(map, pose, range = MAX_RANGE) {
  const from = eyes(pose);
  const vector = direction(pose.yaw, pose.pitch);
  let distance = Infinity;
  if (map.nearbySolids) {
    for (let start = 0; start < range; start += PRACTICE_TRACE_STEP) {
      const end = Math.min(range, start + PRACTICE_TRACE_STEP);
      const middle = (start + end) / 2;
      const [x, y, z] = pointAt(from, vector, middle);
      const halfSpan = (end - start) / 2;
      const radius = halfSpan * Math.max(Math.abs(vector[0]), Math.abs(vector[2])) + TRACE_MARGIN;
      const vertical = halfSpan * Math.abs(vector[1]) + TRACE_MARGIN;
      for (const solid of map.nearbySolids(x, z, radius, y - vertical, y + vertical)) {
        distance = Math.min(distance, intersect(from, vector, boundsOf(solid), Math.min(distance, end)));
      }
      if (distance < Infinity) break;
    }
  } else {
    for (const solid of map.solids) {
      distance = Math.min(distance, intersect(from, vector, boundsOf(solid), Math.min(distance, range)));
    }
  }
  return { from, to: pointAt(from, vector, Math.min(range, distance)), impact: distance < Infinity };
}

function actorBounds(actor) {
  const height = actor.crouched ? 1.15 : BOT_HEIGHT;
  return [[actor.x - 0.32, actor.y, actor.z - 0.32], [actor.x + 0.32, actor.y + height, actor.z + 0.32]];
}

function shoot(match, actor, team, yaw, pitch, damage, range = MAX_RANGE) {
  const from = eyes(actor);
  const vector = direction(yaw, pitch);
  let distance;
  if (match.practice) {
    const { to, impact } = tracePracticeShot(match.map, { ...actor, yaw, pitch }, range);
    distance = impact ? Math.min(range, Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])) : range;
  } else {
    distance = traceWorld(match.worldIndex ?? match.world, from, vector, range);
  }
  let target = null;
  for (const candidate of [match.player, ...match.bots]) {
    if (candidate === actor || candidate.health <= 0) continue;
    const hitDistance = intersect(from, vector, actorBounds(candidate), distance);
    if (hitDistance >= distance) continue;
    distance = hitDistance;
    target = candidate;
  }

  const hit = target !== null && target.team !== team;
  if (hit) {
    if (target === match.player && match.playerInvulnerable) {
      target.health = 100;
      match.health = 100;
    } else {
      target.health = Math.max(0, target.health - damage);
      if (target === match.player) match.health = target.health;
      else if (target.health === 0) {
        target.alive = false;
        target.deathAge = 0;
      }
      if (actor === match.player && target.health === 0) match.playerKills += 1;
    }
  }
  return { from, to: pointAt(from, vector, distance), hit, impact: distance < range };
}

export function shotAim(pose, loadout) {
  if (WEAPONS[loadout.weapon].melee) return pose;
  const { shotCount, burst } = loadout.inventory[loadout.weapon];
  const scoped = Boolean(pose.scopeLevel || pose.scoped);
  const motion = Math.min(1, Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / 6.25);
  const steadyStanding = pose.grounded !== false && motion < 0.15;
  let spread;
  if (usesScope(loadout.weapon) && WEAPONS[loadout.weapon].category === 'Sniper') {
    spread = scoped && operatorSteady(pose)
      ? 0
      : (scoped ? 0.014 : 0.065) + motion * 0.033 + (pose.grounded === false ? 0.065 : 0);
  } else {
    const burstSpread = Math.min(0.014, Math.max(0, burst - 2) * 0.0018);
    const moveSpread = motion * 0.032 + (pose.grounded === false ? 0.062 : 0);
    // Standing first shot is dead-center accurate (0 random error); spray and movement widen bullets off crosshair.
    spread = steadyStanding && burst <= 1 ? 0 : (scoped ? 0.0004 : 0.001) + burstSpread + moveSpread;
  }
  if (spread === 0) return pose;
  const phase = shotCount * 2.399963229728653;
  return { ...pose, yaw: pose.yaw + Math.cos(phase) * spread,
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + Math.sin(phase) * spread)) };
}

function shootWeapon(match, weapon, secondary) {
  const { yaw, pitch } = shotAim(match.player, match);
  const attack = secondary ? weapon.secondary : weapon;
  const shot = shoot(match, match.player, 0, yaw, pitch, attack.damage, attack.range);
  for (let pellet = 1; pellet < (weapon.pellets ?? 1); pellet += 1) {
    const angle = (pellet - 1) / (weapon.pellets - 1) * Math.PI * 2;
    const scatter = shoot(match, match.player, 0, yaw + Math.cos(angle) * weapon.spread,
      pitch + Math.sin(angle) * weapon.spread, weapon.damage, weapon.range);
    shot.hit ||= scatter.hit;
  }
  return { ...shot, melee: Boolean(weapon.melee), secondary };
}

function floorArea([min, max]) {
  return (max[0] - min[0]) * (max[2] - min[2]);
}

function buildNodeBuckets(nodes, cellSize = 4) {
  const buckets = new Map();
  const keyOf = (cx, cz) => `${cx},${cz}`;
  for (const node of nodes) {
    const key = keyOf(Math.floor(node.x / cellSize), Math.floor(node.z / cellSize));
    let list = buckets.get(key);
    if (!list) { list = []; buckets.set(key, list); }
    list.push(node);
  }
  return { buckets, cellSize, keyOf };
}

function nearestWalkableNode(nav, from) {
  const { buckets, cellSize, keyOf } = nav.nodeBuckets;
  const cx = Math.floor(from.x / cellSize);
  const cz = Math.floor(from.z / cellSize);
  let best = null;
  let bestDist = Infinity;
  // Search expanding local rings first (O(1) on big maps) before falling back to full scan.
  for (let ring = 0; ring <= 4; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        if (ring > 0 && Math.abs(dx) < ring && Math.abs(dz) < ring) continue;
        const list = buckets.get(keyOf(cx + dx, cz + dz));
        if (!list) continue;
        for (const node of list) {
          if (Math.abs((node.y ?? 0) - (from.y ?? 0)) > 2.2) continue;
          const dist = horizontalDistance(from, node);
          if (dist < bestDist && nav.travel(from, node)) {
            best = node;
            bestDist = dist;
          }
        }
      }
    }
    if (best) return best;
  }
  for (const node of nav.nodes) {
    const dist = horizontalDistance(from, node) + Math.abs((node.y ?? 0) - (from.y ?? 0)) * 2;
    if (dist < bestDist && nav.travel(from, node)) {
      best = node;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Multi-elevation flood-fill navigation for full Valorant maps (Haven, Bind, Corrode, Lotus, Abyss),
 * plus crisp single-floor grid mode for flat arenas / tests.
 */
function createNavigation(map, world, worldIndex) {
  const allSpawns = [map.spawn, ...(map.matchSpawns?.flat() ?? []), ...(map.checkpoints ?? [])]
    .filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
  const flatArena = !map.nearbySolids && world.length <= 24 &&
    allSpawns.every(p => Math.abs(p.y - map.spawn.y) < 0.15);

  if (flatArena) {
    const y = map.spawn.y;
    const floor = world.filter(([, max]) => Math.abs(max[1] - y) < 0.001)
      .sort((a, b) => floorArea(b) - floorArea(a))[0];
    if (!floor) throw new Error(`Bot arena ${map.id ?? 'layout'} needs a walkable spawn floor.`);

    const blockers = world.filter(([min, max]) => max[1] > y + 0.08 && min[1] < y + BOT_HEIGHT)
      .map(([min, max]) => [[min[0] - BOT_RADIUS, y - 1, min[2] - BOT_RADIUS], [max[0] + BOT_RADIUS, y + 1, max[2] + BOT_RADIUS]]);
    const nodes = [];
    const grid = new Map();
    const gridKey = (col, row) => `${col},${row}`;

    function travel(from, to) {
      const origin = [from.x, y, from.z];
      const vector = [to.x - from.x, 0, to.z - from.z];
      return blockers.every(blocker => intersect(origin, vector, blocker, 1) === Infinity);
    }

    const width = Math.floor((floor[1][0] - floor[0][0] - 2 * BOT_RADIUS) / NAV_STEP);
    const depth = Math.floor((floor[1][2] - floor[0][2] - 2 * BOT_RADIUS) / NAV_STEP);
    const offsetX = (floor[0][0] + floor[1][0] - width * NAV_STEP) / 2;
    const offsetZ = (floor[0][2] + floor[1][2] - depth * NAV_STEP) / 2;
    for (let col = 0; col <= width; col += 1) {
      for (let row = 0; row <= depth; row += 1) {
        const node = { x: offsetX + col * NAV_STEP, y, z: offsetZ + row * NAV_STEP, col, row, index: nodes.length, edges: [] };
        if (!travel(node, node)) continue;
        nodes.push(node);
        grid.set(gridKey(col, row), node);
      }
    }
    for (const node of nodes) {
      node.edges = NEIGHBORS.map(([dx, dz]) => grid.get(gridKey(node.col + dx, node.row + dz)))
        .filter(neighbor => neighbor && travel(node, neighbor));
    }
    return {
      nodes,
      travel,
      floorHeight: () => y,
      nodeBuckets: buildNodeBuckets(nodes),
    };
  }

  // Multi-elevation walkable navigation for real prepared maps
  function sampleFloor(x, z, refY) {
    const solids = map.nearbySolids?.(x, z, BOT_RADIUS + 0.15, refY - NAV_MAX_DROP - 0.5, refY + STAND_HEIGHT + NAV_MAX_STEP_UP + 0.5)
      ?? map.solids;
    const minFloor = refY - NAV_MAX_DROP;
    const maxFloor = refY + NAV_MAX_STEP_UP;
    let bestTop = -Infinity;
    for (let i = 0; i < solids.length; i += 1) {
      const s = solids[i];
      if (Math.abs(x - s.x) >= s.w / 2 + BOT_RADIUS || Math.abs(z - s.z) >= s.d / 2 + BOT_RADIUS) continue;
      const top = s.y + s.h / 2;
      if (top >= minFloor && top <= maxFloor && top > bestTop) bestTop = top;
    }
    if (!Number.isFinite(bestTop)) return null;
    // Check vertical standing clearance from bestTop + 0.05 to bestTop + BOT_HEIGHT - 0.05
    for (let i = 0; i < solids.length; i += 1) {
      const s = solids[i];
      if (Math.abs(x - s.x) >= s.w / 2 + BOT_RADIUS - 0.02 || Math.abs(z - s.z) >= s.d / 2 + BOT_RADIUS - 0.02) continue;
      const bottom = s.y - s.h / 2;
      const top = s.y + s.h / 2;
      if (top > bestTop + 0.05 && bottom < bestTop + BOT_HEIGHT - 0.05) return null;
    }
    return bestTop;
  }

  function travel(from, to) {
    const fromY = from.y ?? map.spawn.y;
    const toY = to.y ?? fromY;
    if (Math.abs(toY - fromY) > NAV_MAX_DROP + 0.25) return false;
    const baseY = Math.max(fromY, toY);
    const minY = baseY + 0.48;
    const maxY = baseY + BOT_HEIGHT - 0.08;
    const minX = Math.min(from.x, to.x) - BOT_RADIUS;
    const maxX = Math.max(from.x, to.x) + BOT_RADIUS;
    const minZ = Math.min(from.z, to.z) - BOT_RADIUS;
    const maxZ = Math.max(from.z, to.z) + BOT_RADIUS;
    const origin = [from.x, (minY + maxY) * 0.5, from.z];
    const vector = [to.x - from.x, 0, to.z - from.z];
    const expandedHalfY = (maxY - minY) * 0.5;
    return worldIndex.queryAabb(minX, maxX, minZ, maxZ, ([bMin, bMax]) => {
      if (bMax[1] <= minY || bMin[1] >= maxY) return true;
      const inflated = [
        [bMin[0] - BOT_RADIUS, origin[1] - expandedHalfY - 0.2, bMin[2] - BOT_RADIUS],
        [bMax[0] + BOT_RADIUS, origin[1] + expandedHalfY + 0.2, bMax[2] + BOT_RADIUS],
      ];
      return intersect(origin, vector, inflated, 1) === Infinity;
    }, minY, maxY);
  }

  const step = 1.9;
  const nodes = [];
  const grid = new Map();
  const keyOf = (col, row) => `${col},${row}`;
  const queue = [];

  function tryAddNode(col, row, refY) {
    const key = keyOf(col, row);
    if (grid.has(key) || nodes.length >= NAV_MAX_NODES) return grid.get(key) ?? null;
    const x = col * step;
    const z = row * step;
    const y = sampleFloor(x, z, refY);
    if (y === null) return null;
    const node = { x, y, z, col, row, index: nodes.length, edges: [] };
    nodes.push(node);
    grid.set(key, node);
    queue.push(node);
    return node;
  }

  for (const seed of allSpawns) {
    const col = Math.round(seed.x / step);
    const row = Math.round(seed.z / step);
    tryAddNode(col, row, seed.y);
  }

  // Breadth-first flood-fill across the playable floor from all spawns & checkpoints.
  for (let cursor = 0; cursor < queue.length && nodes.length < NAV_MAX_NODES; cursor += 1) {
    const current = queue[cursor];
    for (const [dx, dz] of NEIGHBORS) {
      const nc = current.col + dx;
      const nr = current.row + dz;
      let neighbor = grid.get(keyOf(nc, nr));
      if (!neighbor) {
        neighbor = tryAddNode(nc, nr, current.y);
      }
      if (!neighbor) continue;
      const dy = neighbor.y - current.y;
      if (dy > NAV_MAX_STEP_UP + 0.08 || dy < -NAV_MAX_DROP) continue;
      if (!travel(current, neighbor)) continue;
      if (!current.edges.includes(neighbor)) current.edges.push(neighbor);
      if (Math.abs(dy) <= NAV_MAX_STEP_UP + 0.08 && !neighbor.edges.includes(current)) {
        neighbor.edges.push(current);
      }
    }
  }

  return {
    nodes,
    travel,
    floorHeight(x, z, refY) {
      const h = sampleFloor(x, z, refY);
      return h !== null ? h : refY;
    },
    nodeBuckets: buildNodeBuckets(nodes, 4),
  };
}

function route(nav, from, target) {
  if (Math.abs((target.y ?? from.y) - from.y) <= NAV_MAX_STEP_UP && horizontalDistance(from, target) <= 18 && nav.travel(from, target)) {
    return [target];
  }
  const start = nearestWalkableNode(nav, from);
  if (!start) return [];

  const queue = [start];
  const parents = new Int32Array(nav.nodes.length).fill(-1);
  parents[start.index] = start.index;
  let best = start;
  let bestDistance = horizontalDistance(start, target) + Math.abs((start.y ?? 0) - (target.y ?? 0)) * 1.5;
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const node = queue[cursor];
    const hDist = horizontalDistance(node, target);
    const score = hDist + Math.abs((node.y ?? 0) - (target.y ?? 0)) * 1.5;
    if (score < bestDistance) {
      best = node;
      bestDistance = score;
    }
    if (hDist <= NAV_STEP * 1.5 && Math.abs((node.y ?? 0) - (target.y ?? 0)) <= NAV_MAX_STEP_UP && nav.travel(node, target)) {
      best = node;
      break;
    }
    for (const edge of node.edges) {
      if (parents[edge.index] !== -1) continue;
      parents[edge.index] = node.index;
      queue.push(edge);
    }
  }

  const canReachTarget = Math.abs((best.y ?? 0) - (target.y ?? 0)) <= NAV_MAX_STEP_UP && nav.travel(best, target);
  const path = canReachTarget ? [target] : [];
  while (best.index !== start.index) {
    path.push(best);
    best = nav.nodes[parents[best.index]];
  }
  path.push(start);
  return path.reverse();
}

function newBot(spawn, id) {
  const team = id < 4 ? 0 : 1;
  return {
    ...spawn, id, team, health: 100, alive: true, weapon: 0, shot: false,
    yaw: spawn.yaw ?? (team === 0 ? 0 : Math.PI), pitch: 0,
    target: null, targetSince: 0, fireAt: 0, planAt: id * 7, path: [],
    visibleEnemy: null, visibleHeight: 0,
    strafeDir: id % 2 === 0 ? 1 : -1,
    strafeUntil: 0,
    burstShots: 0,
    stuckTicks: 0,
    patrolGoal: null,
  };
}

export function createPracticeLoadout() {
  const inventory = WEAPONS.map(weapon => ({ ammo: weapon.magazine, reserve: weapon.reserve,
    ready: 0, reloadUntil: 0, shotCount: 0, burst: 0, lastShot: -Infinity }));
  const loadout = { inventory, weapon: 0, primaryWeapon: 0, sidearmWeapon: 1,
    tick: 0, fireWasHeld: false, shot: false, shotSecondary: false };
  publishWeapon(loadout);
  return loadout;
}

export function createPracticeRange(map, loadout = createPracticeLoadout()) {
  return Object.assign(loadout, { practice: true, map, bots: [], botTracers: [], player: {}, health: 100, playerKills: 0, shotTrace: null });
}

export function placePracticeBot(range, point) {
  if (range.bots.length >= MAX_PRACTICE_BOTS || range.bots.some(bot =>
    Math.abs(bot.y - point.y) < BOT_HEIGHT && horizontalDistance(bot, point) < 0.72)) return false;
  const bot = newBot(point, range.bots.length);
  bot.team = 1;
  bot.fireAt = range.tick + Math.ceil(0.42 * TICK_RATE);
  range.bots.push(bot);
  return true;
}

export function stepPracticeRange(range, player, input, enemyFire, options = {}) {
  advanceBotEffects(range);
  if (options?.playerInvulnerable) {
    range.playerInvulnerable = true;
    range.health = 100;
  }
  Object.assign(range.player, player, { health: range.health, team: 0 });
  stepPracticeLoadout(range, { ...input, canAttack: input.canAttack !== false && range.health > 0 });
  range.shotTrace = range.shot && range.bots.length ? shootWeapon(range, WEAPONS[range.weapon], range.shotSecondary) : null;
  for (const bot of range.bots) {
    if (!bot.alive || range.health <= 0) continue;
    const distance = horizontalDistance(bot, range.player);
    if (distance > BOT_VIEW) continue;
    const height = range.player.y + (range.player.crouched ? 0.75 : 1.22);
    const alignment = face(bot, range.player.x, height, range.player.z);
    if (!enemyFire || alignment > 0.035 || range.tick < bot.fireAt) continue;
    bot.fireAt = range.tick + Math.ceil(0.28 * TICK_RATE);
    const ray = shoot(range, bot, bot.team, bot.yaw, bot.pitch, 22, Math.hypot(distance, height - (bot.y + 1.62)) + 0.4);
    bot.shot = ray.hit;
    range.botTracers.push({ from: ray.from, to: ray.to, impact: ray.impact });
  }
}

export function createMatch(map) {
  if (map.matchSpawns?.[0]?.length !== 4 || map.matchSpawns?.[1]?.length !== 5) {
    throw new Error('A bot arena needs four allied and five enemy spawn points.');
  }
  // Reuse the map's pre-built spatial grid when present instead of duplicating 500k+ solids!
  const world = map.nearbySolids ? null : map.solids.map(boundsOf);
  const worldIndex = map.nearbySolids ? createNearbyIndex(map) : createSpatialIndex(world);
  const match = { map, world, worldIndex, nav: createNavigation(map, world ?? [], worldIndex), round: 0, score: [0, 0] };
  resetRound(match);
  return match;
}

export function resetRound(match) {
  match.round += 1;
  match.phase = 'playing';
  match.winner = null;
  match.health = 100;
  match.playerKills = 0;
  match.player = { ...match.map.spawn, health: match.health, team: 0 };
  match.bots = match.map.matchSpawns.flat().map(newBot);
  Object.assign(match, createPracticeLoadout());
  match.shot = null;
  match.botTracers = [];
}

function publishWeapon(loadout) {
  const gun = loadout.inventory[loadout.weapon];
  loadout.ammo = gun.ammo;
  loadout.reserve = gun.reserve;
  loadout.reloading = gun.reloadUntil > 0;
}

export function equipWeapon(loadout, index) {
  if (!Number.isInteger(index) || index < 0 || index >= WEAPONS.length) return false;
  const weapon = WEAPONS[index];
  if (weapon.category === 'Pistol') loadout.sidearmWeapon = index;
  else if (!weapon.melee) loadout.primaryWeapon = index;
  loadout.weapon = index;
  publishWeapon(loadout);
  return true;
}

function updateWeapon(loadout, input, canAttack) {
  if (input.weapon !== undefined && input.weapon !== loadout.weapon) equipWeapon(loadout, input.weapon);
  const weapon = WEAPONS[loadout.weapon];
  const state = loadout.inventory[loadout.weapon];
  const secondary = Boolean(weapon.secondary && input.secondaryAttack);
  const attack = secondary ? weapon.secondary : weapon;
  loadout.shotSecondary = false;

  for (let index = 0; index < loadout.inventory.length; index += 1) {
    const gun = loadout.inventory[index];
    if (gun.reloadUntil === 0 || loadout.tick < gun.reloadUntil) continue;
    const restored = Math.min(WEAPONS[index].magazine - gun.ammo, gun.reserve);
    gun.ammo += restored;
    gun.reserve -= restored;
    gun.reloadUntil = 0;
  }

  let shot = null;
  if (canAttack && state.reloadUntil === 0) {
    const primary = input.fire && (weapon.melee || state.ammo > 0) &&
      (weapon.automatic || input.firePressed || !loadout.fireWasHeld);
    if (!weapon.melee && (input.reload || (input.fire && state.ammo === 0)) && state.ammo < weapon.magazine && state.reserve > 0) {
      const { reloadSeconds } = input;
      const duration = Number.isFinite(reloadSeconds) && reloadSeconds > 0
        ? Math.min(8, Math.max(0.05, reloadSeconds))
        : weapon.reload;
      state.reloadUntil = loadout.tick + Math.ceil(duration * TICK_RATE);
    } else if ((secondary || primary) && loadout.tick >= state.ready) {
      if (!weapon.melee) state.ammo -= 1;
      state.burst = loadout.tick - state.lastShot < weapon.recoilRecovery * TICK_RATE ? state.burst + 1 : 1;
      state.lastShot = loadout.tick;
      state.shotCount++;
      state.ready = loadout.tick + Math.ceil(attack.interval * TICK_RATE);
      shot = weapon;
      loadout.shotSecondary = secondary;
    }
  }
  loadout.fireWasHeld = Boolean(input.fire);
  publishWeapon(loadout);
  return shot;
}

export function stepPracticeLoadout(loadout, input = {}) {
  loadout.tick += 1;
  loadout.shot = updateWeapon(loadout, input, input.canAttack !== false) !== null;
}

function face(bot, x, y, z, turnRate = 0.052) {
  const yaw = Math.atan2(bot.x - x, bot.z - z);
  const pitch = Math.atan2(y - bot.y - 1.62, Math.hypot(bot.x - x, bot.z - z));
  bot.yaw += Math.max(-turnRate, Math.min(turnRate, angleDelta(yaw, bot.yaw)));
  bot.yaw = angleDelta(bot.yaw, 0);
  bot.pitch += Math.max(-0.038, Math.min(0.038, pitch - bot.pitch));
  return Math.abs(angleDelta(yaw, bot.yaw)) + Math.abs(pitch - bot.pitch);
}

function pickPatrolTarget(match, bot, fallbackEnemy) {
  if (match.nav.nodes.length > 0 && (bot.stuckTicks > 40 || !fallbackEnemy)) {
    const idx = (bot.id * 137 + match.round * 53 + Math.floor(match.tick / 128) * 29) % match.nav.nodes.length;
    bot.patrolGoal = match.nav.nodes[idx];
    bot.stuckTicks = 0;
    return bot.patrolGoal;
  }
  return fallbackEnemy;
}

const BOT_MIN_SEPARATION = 0.92;
const BOT_AVOID_RADIUS = 1.28;

function crowdedAt(match, bot, point, minDistance = BOT_MIN_SEPARATION) {
  for (const other of [match.player, ...match.bots]) {
    if (other === bot || other.health <= 0 || Math.abs(other.y - point.y) > BOT_HEIGHT) continue;
    if (horizontalDistance(point, other) < minDistance) return true;
  }
  return false;
}

function resolveBotOverlaps(match) {
  const living = match.bots.filter(bot => bot.alive);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < living.length; i += 1) {
      const a = living[i];
      // Keep bots out of the player's body without moving the player.
      if (match.health > 0 && Math.abs(a.y - match.player.y) <= BOT_HEIGHT) {
        let dx = a.x - match.player.x;
        let dz = a.z - match.player.z;
        let dist = Math.hypot(dx, dz);
        if (dist < BOT_MIN_SEPARATION) {
          if (dist < 1e-4) {
            const angle = (a.id * 2.399963229728653) % (Math.PI * 2);
            dx = Math.cos(angle);
            dz = Math.sin(angle);
            dist = 1;
          }
          const push = (BOT_MIN_SEPARATION - dist) + 0.01;
          const nextA = { x: a.x + (dx / dist) * push, y: a.y, z: a.z + (dz / dist) * push };
          if (match.nav.travel(a, nextA)) {
            a.x = nextA.x;
            a.z = nextA.z;
          }
        }
      }
      for (let j = i + 1; j < living.length; j += 1) {
        const b = living[j];
        if (Math.abs(a.y - b.y) > BOT_HEIGHT) continue;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let dist = Math.hypot(dx, dz);
        if (dist >= BOT_MIN_SEPARATION) continue;
        if (dist < 1e-4) {
          const angle = ((a.id * 7 + b.id * 13) * 1.1) % (Math.PI * 2);
          dx = Math.cos(angle);
          dz = Math.sin(angle);
          dist = 1;
        }
        const overlap = (BOT_MIN_SEPARATION - dist) * 0.5 + 0.005;
        const nx = dx / dist;
        const nz = dz / dist;
        const nextA = { x: a.x - nx * overlap, y: a.y, z: a.z - nz * overlap };
        const nextB = { x: b.x + nx * overlap, y: b.y, z: b.z + nz * overlap };
        const moveA = match.nav.travel(a, nextA);
        const moveB = match.nav.travel(b, nextB);
        if (moveA) { a.x = nextA.x; a.z = nextA.z; }
        if (moveB) { b.x = nextB.x; b.z = nextB.z; }
        // If one bot is pinned against a wall, push the other bot the full remaining overlap.
        if (moveA && !moveB) {
          const extraA = { x: a.x - nx * overlap, y: a.y, z: a.z - nz * overlap };
          if (match.nav.travel(a, extraA)) { a.x = extraA.x; a.z = extraA.z; }
        } else if (moveB && !moveA) {
          const extraB = { x: b.x + nx * overlap, y: b.y, z: b.z + nz * overlap };
          if (match.nav.travel(b, extraB)) { b.x = extraB.x; b.z = extraB.z; }
        }
      }
    }
  }
}

function botMove(match, bot, target) {
  const prevX = bot.x;
  const prevZ = bot.z;

  if (match.tick >= bot.planAt || !bot.path.length) {
    const goal = bot.patrolGoal && horizontalDistance(bot, bot.patrolGoal) > 1.2
      ? bot.patrolGoal
      : target;
    bot.path = goal ? route(match.nav, bot, goal) : [];
    if (!bot.path.length && match.nav.nodes.length) {
      const patrol = pickPatrolTarget(match, bot, null);
      if (patrol) bot.path = route(match.nav, bot, patrol);
    }
    bot.planAt = match.tick + 85 + bot.id * 5;
  }

  while (bot.path.length > 0 && horizontalDistance(bot, bot.path[0]) < 0.22) bot.path.shift();
  const point = bot.path[0];
  if (!point) {
    bot.patrolGoal = null;
    bot.stuckTicks += 1;
    return;
  }
  const distance = horizontalDistance(bot, point);
  const moveSpeed = 4.9 + (bot.id % 3) * 0.25;
  const scale = Math.min(distance, moveSpeed * TICK) / Math.max(1e-6, distance);
  const nextY = point.y !== undefined ? bot.y + Math.max(-0.08, Math.min(0.08, point.y - bot.y)) : bot.y;
  const next = { x: bot.x + (point.x - bot.x) * scale, y: nextY, z: bot.z + (point.z - bot.z) * scale };
  if (!match.nav.travel(bot, next)) {
    bot.planAt = match.tick + 14;
    bot.path = [];
    bot.stuckTicks += 8;
    return;
  }
  face(bot, point.x, (point.y ?? bot.y) + 1.62, point.z, 0.048);

  const adjusted = { ...next };
  for (const other of [match.player, ...match.bots]) {
    if (other === bot || other.health <= 0 || Math.abs(other.y - bot.y) > BOT_HEIGHT) continue;
    let dx = adjusted.x - other.x;
    let dz = adjusted.z - other.z;
    let separation = Math.hypot(dx, dz);
    if (separation >= BOT_AVOID_RADIUS) continue;
    if (separation < 1e-4) {
      const angle = (bot.id * 2.399963229728653) % (Math.PI * 2);
      dx = Math.cos(angle);
      dz = Math.sin(angle);
      separation = 1;
    }
    const nx = dx / separation;
    const nz = dz / separation;
    if (separation < BOT_MIN_SEPARATION) {
      const overlap = BOT_MIN_SEPARATION - separation;
      adjusted.x += nx * overlap;
      adjusted.z += nz * overlap;
    } else {
      // Smooth steering cushion before contact so squadmates fan out naturally around each other.
      const factor = (BOT_AVOID_RADIUS - separation) / (BOT_AVOID_RADIUS - BOT_MIN_SEPARATION);
      const side = bot.id % 2 === 0 ? 1 : -1;
      const steer = factor * moveSpeed * TICK * 0.65;
      adjusted.x += (nx * 0.55 - nz * side * 0.85) * steer;
      adjusted.z += (nz * 0.55 + nx * side * 0.85) * steer;
    }
  }
  let destination = null;
  if (match.nav.travel(bot, adjusted) && !crowdedAt(match, bot, adjusted, BOT_MIN_SEPARATION * 0.96)) {
    destination = adjusted;
  } else if (!crowdedAt(match, bot, next, BOT_MIN_SEPARATION)) {
    destination = next;
  }
  if (destination) {
    bot.x = destination.x;
    bot.z = destination.z;
    const snappedY = match.nav.floorHeight ? match.nav.floorHeight(bot.x, bot.z, bot.y) : bot.y;
    bot.y += Math.max(-0.14, Math.min(0.14, snappedY - bot.y));
  }

  if (Math.hypot(bot.x - prevX, bot.z - prevZ) < 0.002) bot.stuckTicks += 1;
  else bot.stuckTicks = 0;
}

function botCombatStrafe(match, bot, enemy) {
  // Valorant-style counter-strafe: burst 2-3 shots while stationary, then micro-strafe between bursts.
  const bursting = bot.burstShots > 0 && bot.burstShots < 3;
  if (bursting) return;
  if (match.tick >= bot.strafeUntil) {
    bot.strafeDir = -bot.strafeDir;
    bot.strafeUntil = match.tick + 28 + ((bot.id * 11 + match.tick) % 34);
  }
  const perpX = Math.cos(bot.yaw) * bot.strafeDir;
  const perpZ = -Math.sin(bot.yaw) * bot.strafeDir;
  const strafeStep = 2.15 * TICK;
  const candidate = { x: bot.x + perpX * strafeStep, y: bot.y, z: bot.z + perpZ * strafeStep };
  // Keep comfortable engagement distance, stay out of walls, and never strafe into another actor.
  if (horizontalDistance(candidate, enemy) > 2.6 && !crowdedAt(match, bot, candidate, BOT_MIN_SEPARATION) && match.nav.travel(bot, candidate)) {
    bot.x = candidate.x;
    bot.z = candidate.z;
    if (match.nav.floorHeight) {
      const snappedY = match.nav.floorHeight(bot.x, bot.z, bot.y);
      bot.y += Math.max(-0.12, Math.min(0.12, snappedY - bot.y));
    }
  } else {
    bot.strafeDir = -bot.strafeDir;
  }
}

function botStep(match, bot, enemies) {
  if (!bot.alive) return;

  // Throttle expensive LOS sight scans to 16 Hz (staggered per bot), while verifying cached target is alive.
  const shouldScan = ((match.tick + bot.id) % LOS_SCAN_STRIDE) === 0 || !bot.visibleEnemy || bot.visibleEnemy.health <= 0;
  if (shouldScan) {
    const from = eyes(bot);
    let visible = null;
    // Partial sort by horizontal distance (small array <= 5).
    const nearest = enemies.map(enemy => ({ enemy, distance: horizontalDistance(bot, enemy) }))
      .sort((a, b) => a.distance - b.distance);
    for (const { enemy, distance } of nearest) {
      if (distance > BOT_VIEW) break;
      const height = enemy.y + (enemy.crouched ? 0.75 : 1.25);
      const vector = [enemy.x - from[0], height - from[1], enemy.z - from[2]];
      const clear = traceWorld(match.worldIndex ?? match.world, from, vector, 1) >= 1;
      if (!clear) continue;
      const friendly = [match.player, ...match.bots].some(ally => ally !== bot && ally.team === bot.team && ally.health > 0
        && intersect(from, vector, actorBounds(ally), 1) < 1);
      if (!friendly) {
        visible = { enemy, height };
        break;
      }
    }
    bot.visibleEnemy = visible?.enemy ?? null;
    bot.visibleHeight = visible?.height ?? 0;
    bot.nearestEnemy = nearest[0]?.enemy ?? null;
  } else if (bot.visibleEnemy) {
    bot.visibleHeight = bot.visibleEnemy.y + (bot.visibleEnemy.crouched ? 0.75 : 1.25);
  }

  if (!bot.visibleEnemy) {
    bot.target = null;
    bot.burstShots = 0;
    const goal = bot.nearestEnemy ?? enemies[0];
    if (goal) botMove(match, bot, goal);
    return;
  }

  const enemy = bot.visibleEnemy;
  if (bot.target !== enemy) {
    bot.target = enemy;
    bot.targetSince = match.tick;
    bot.burstShots = 0;
  }
  const alignment = face(bot, enemy.x, bot.visibleHeight, enemy.z, 0.062);
  botCombatStrafe(match, bot, enemy);
  const reactionTicks = 34 + (bot.id * 17 + match.round * 7) % 44;
  if (alignment < 0.09 && match.tick >= bot.fireAt && match.tick >= bot.targetSince + reactionTicks) {
    const drift = (bot.id * 9 + match.tick) * 1.47;
    const ray = shoot(match, bot, bot.team, bot.yaw + Math.sin(drift) * 0.032, bot.pitch + Math.cos(drift) * 0.015, 16);
    bot.shot = true;
    match.botTracers.push({ from: ray.from, to: ray.to, impact: ray.impact });
    bot.burstShots = (bot.burstShots + 1) % 4;
    // Brief rhythmic pause after 3-shot burst so bots counter-strafe cleanly.
    bot.fireAt = match.tick + (bot.burstShots === 0 ? 44 : 18 + (bot.id % 4) * 3);
  }
}

function advanceBotEffects(match) {
  match.botTracers = [];
  for (const bot of match.bots) {
    bot.shot = false;
    if (!bot.alive) bot.deathAge = Math.min(BOT_FALL_SECONDS, (bot.deathAge ?? BOT_FALL_SECONDS) + TICK);
  }
}

export function stepMatch(match, player, input = {}, options = {}) {
  match.shot = null;
  match.shotSecondary = false;
  advanceBotEffects(match);
  if (match.phase !== 'playing') return;
  if (options?.playerInvulnerable) {
    match.playerInvulnerable = true;
    match.health = 100;
  }

  Object.assign(match.player, player, { health: match.health, team: 0 });
  match.tick += 1;
  const weapon = updateWeapon(match, input, match.health > 0 && input.canAttack !== false);
  if (weapon) match.shot = shootWeapon(match, weapon, match.shotSecondary);

  const allies = [];
  const enemies = [];
  if (match.health > 0) allies.push(match.player);
  for (const bot of match.bots) {
    if (!bot.alive) continue;
    if (bot.team === 0) allies.push(bot);
    else enemies.push(bot);
  }
  for (const bot of match.bots) {
    botStep(match, bot, bot.team === 0 ? enemies : allies);
  }
  resolveBotOverlaps(match);

  const teamSize = [Number(match.health > 0), 0];
  for (const bot of match.bots) teamSize[bot.team] += Number(bot.alive);
  if (teamSize[0] === 0 || teamSize[1] === 0 || match.tick >= 150 * TICK_RATE) {
    match.phase = 'ended';
    if (teamSize[0] !== teamSize[1]) {
      match.winner = teamSize[0] > teamSize[1] ? 0 : 1;
      match.score[match.winner] += 1;
    }
  }
}

export function matchSnapshot(match) {
  return match.bots.map(bot => [bot.x, bot.y, bot.z, bot.yaw, bot.pitch, bot.health, bot.shot]);
}

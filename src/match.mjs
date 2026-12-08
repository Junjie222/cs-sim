import { STAND_HEIGHT, standingPosition, TICK, TICK_RATE } from './movement.mjs';
import prepared from './prepared-catalog.cjs';

export const FIREFLY_SLOT = 12;
export const OPERATOR_SLOT = 16;
export const KESTREL_SLOT = 17;
export const P250_SLOT = prepared.p250Slot;
export const AWP_SLOT = prepared.awpSlot;
export const DEAGLE_SLOT = prepared.deagleSlot;
export const MAX_PRACTICE_BOTS = 9;
export const BOT_FALL_SECONDS = 1.2;

export const AIM_ASSIST_PRESETS = Object.freeze({
  off: Object.freeze({ enabled: false, strength: 0, fov: 10, target: 'head', magnet: false }),
  subtle: Object.freeze({ enabled: true, strength: 0.35, fov: 7, target: 'head', magnet: true }),
  cinematic: Object.freeze({ enabled: true, strength: 0.65, fov: 12, target: 'head', magnet: true }),
  lock: Object.freeze({ enabled: true, strength: 1, fov: 20, target: 'head', magnet: true }),
});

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
export function botAgentCodeForSlot(index, { practiceBots = false, enemyOnly = false, playerAgent = 'Wushu' } = {}) {
  if (practiceBots || enemyOnly) {
    return ENEMY_AGENT_POOL[index % ENEMY_AGENT_POOL.length];
  }
  if (index < 4) {
    const allies = ALLY_AGENT_POOL.filter(code => code !== playerAgent);
    return allies[index % allies.length];
  }
  return ENEMY_AGENT_POOL[(index - 4) % ENEMY_AGENT_POOL.length];
}

export function visibleAgentCodes(playerAgent, showPlayer, lineups) {
  const codes = new Set(showPlayer ? [playerAgent] : []);
  const seen = new Set();
  for (const frame of lineups) {
    const count = frame.bots?.length ?? 0;
    const enemyOnly = frame.practiceBots || count <= 5;
    const key = count * 2 + Number(Boolean(enemyOnly));
    if (seen.has(key)) continue;
    seen.add(key);
    for (let index = 0; index < count; index++) {
      codes.add(botAgentCodeForSlot(index, { playerAgent, enemyOnly }));
    }
  }
  return [...codes];
}

const categoryRecovery = { Shotgun: 0.40, Pistol: 0.26, SMG: 0.28, Heavy: 0.38 };

// hitzone damage profiles (scaled to 100 HP bots for true Valorant TTK & crisp 1-tap headshots).
const VALORANT_HITZONE_DAMAGE = Object.freeze({
  Vandal:   { head: 160, leg: 23 },
  Sheriff:  { head: 159, leg: 29 },
  Phantom:  { head: 156, leg: 24 },
  Classic:  { head: 68,  leg: 19 },
  Spectre:  { head: 62,  leg: 17 },
  Operator: { head: 255, leg: 120 },
  Frenzy:   { head: 65,  leg: 21 },
  Ghost:    { head: 105, leg: 20 },
  Shorty:   { head: 22,  leg: 9 },
  Bulldog:  { head: 105, leg: 26 },
  Guardian: { head: 195, leg: 49 },
  Marshal:  { head: 202, leg: 85 },
  Ares:     { head: 72,  leg: 25 },
  Warden:   { head: 120, leg: 42 },
  Bandit:   { head: 115, leg: 30 },
  Stinger:  { head: 64,  leg: 22 },
  Bucky:    { head: 40,  leg: 17 },
  Judge:    { head: 34,  leg: 14 },
  Outlaw:   { head: 238, leg: 119 },
  Odin:     { head: 95,  leg: 32 },
});

export const WEAPONS = Object.freeze([
  { name: 'Vandal', category: 'Rifle', magazine: 25, reserve: 75,
    damage: 28, range: 80, interval: 0.125, reload: 1.65, equip: 0.65, ready: 1, automatic: true, recoilRecovery: 0.375 },
  { name: 'Sheriff', category: 'Pistol', magazine: 6, reserve: 24,
    damage: 37, range: 45, interval: 0.23, reload: 1.2, equip: 0.5, ready: 0.75, automatic: false, recoilRecovery: 0.30 },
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
    damage: 23, range: 40, interval: 0.15, reload: 1.5, ready: 0.75, automatic: false, recoilRecovery: 0.24 },
  { name: 'Spectre', category: 'SMG', magazine: 30, reserve: 90,
    damage: 20, range: 37, interval: 0.075, reload: 2.2, automatic: true },
  { name: 'Operator', category: 'Sniper', magazine: 5, reserve: 10,
    damage: 150, range: 140, interval: 1 / 0.6, reload: 4.5, ready: 1.5, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  { name: 'Kestrel Bolt', category: 'Sniper', magazine: 5, reserve: 20,
    damage: 115, range: 140, interval: 1.46, reload: 3.55, ready: 1.25, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  ...prepared.addedFirearms.map(({ name, category, magazine, reserve, damage, rate, reload, ready, automatic = false,
    pellets, spread, zoom, unzoomOnShot }) => ({ name, category, magazine, reserve, damage, interval: 1 / rate, reload, ready,
    automatic, pellets, spread, zoom, unzoomOnShot, range: pellets ? 18 : category === 'Pistol' ? 45 : 140 })),
  { name: 'P250', category: 'Pistol', magazine: 13, reserve: 26, damage: 38,
    range: 45, interval: 0.15, reload: 2.2, ready: 0.85, automatic: false },
  ...prepared.mirageEquipment.map(({ name, category }) => category === 'Melee' ? {
    name, category, magazine: 0, reserve: 0, damage: 38, range: 1.85, interval: 0.48, equip: 0.45,
    automatic: false, melee: true, secondary: Object.freeze({ damage: 70, range: 1.65, interval: 0.85 }),
  } : { name, category, magazine: 0, reserve: 0, damage: 0, range: 0, interval: 1, automatic: false }),
  // Counter-Strike 2 AWP. Slots 0-42 are fixed above, so this keeps the
  // map armory slot in sync with prepared.awpSlot (43).
  { name: 'AWP', category: 'Sniper', magazine: 5, reserve: 10,
    damage: 115, range: 140, interval: 1.455, reload: 3.666667, equip: 0.9, ready: 0.9,
    automatic: false, zoom: [2.05, 8.52], zoomFov: [40, 10], unzoomOnShot: true },
  { name: 'Desert Eagle', category: 'Pistol', magazine: 7, reserve: 21,
    damage: 53, range: 80, interval: 0.225, reload: 2.2, ready: 1, automatic: false },
].map(weapon => {
  const category = weapon.pellets ? 'Shotgun' : weapon.category;
  const recoilRecovery = weapon.recoilRecovery ?? categoryRecovery[category] ??
    (category === 'Sniper' && weapon.zoom ? 0.45 : weapon.automatic ? 0.34 : 0.28);
  const hitzone = VALORANT_HITZONE_DAMAGE[weapon.name];
  const headDamage = hitzone?.head ?? weapon.damage;
  const legDamage = hitzone?.leg ?? weapon.damage;
  return Object.freeze({ ...weapon, headDamage, legDamage, recoilRecovery });
}));

export const usesScope = slot => Boolean(WEAPONS[slot]?.zoom?.length);

// The sandbox keeps ammunition topped up so weapon tests, routes and recordings
// never stop on a reload. Manual reloads still play so the animation remains usable.
let infiniteAmmo = false;
export function setInfiniteAmmo(enabled) { infiniteAmmo = Boolean(enabled); }
export function infiniteAmmoEnabled() { return infiniteAmmo; }

// Counter-Strike map packs share the CS2 armory, so they share its weapon specs.
const CS_WEAPON_SPECS = Object.freeze({
  0: Object.freeze({
    ...WEAPONS[0],
    name: 'AK-47', magazine: 30, reserve: 90,
    damage: 36, headDamage: 144, legDamage: 27,
    interval: 0.1, reload: 2.43, automatic: true,
  }),
  1: Object.freeze({
    ...WEAPONS[1],
    name: 'Glock-18', magazine: 20, reserve: 120,
    damage: 28, headDamage: 112, legDamage: 21,
    interval: 0.15, reload: 2.2, automatic: false,
  }),
  12: Object.freeze({
    ...WEAPONS[12],
    name: 'Karambit',
  }),
  [AWP_SLOT]: Object.freeze({
    ...WEAPONS[AWP_SLOT],
    name: 'AWP', magazine: 5, reserve: 10,
    damage: 115, headDamage: 460, legDamage: 86,
    interval: 1.455, reload: 3.666667, equip: 0.9, ready: 0.9,
    zoom: [2.05, 8.52], zoomFov: [40, 10], unzoomOnShot: true,
  }),
  [DEAGLE_SLOT]: Object.freeze({
    ...WEAPONS[DEAGLE_SLOT],
    name: 'Desert Eagle', magazine: 7, reserve: 21,
    damage: 53, headDamage: 207, legDamage: 40,
    interval: 0.225, reload: 2.2, ready: 1,
  }),
});
const MAP_WEAPON_SPECS = Object.freeze(Object.fromEntries(prepared.counterStrikeMapIds.map(id => [id, CS_WEAPON_SPECS])));

export function weaponFor(mapOrLoadout, slot) {
  const mapId = mapOrLoadout?.map?.id ?? mapOrLoadout?.id;
  return MAP_WEAPON_SPECS[mapId]?.[slot] ?? WEAPONS[slot];
}

export function weaponEquipSeconds(slot, clipDuration) {
  return Math.min(clipDuration ?? 0, WEAPONS[slot]?.equip ?? Math.min(0.75, weaponReadySeconds(slot)));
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
const BOT_CLEARANCE_RADIUS = BOT_RADIUS - 0.02;
const BOT_CORE_RADIUS = 0.1;
const BOT_FOOT_RADIUS = 0.16;
export const BOT_HEIGHT = 1.75;

const AIM_ASSIST_WEAPON_CATEGORIES = new Set(['Rifle', 'Pistol', 'SMG', 'Shotgun', 'Heavy', 'Sniper']);
export const weaponSupportsAimAssist = slot => AIM_ASSIST_WEAPON_CATEGORIES.has(WEAPONS[slot]?.category);
const BOT_STEP_HEIGHT = 0.44;
const BOT_MAX_DROP = 1.65;
const WALK_SUBSTEP = 0.36;
const FLAT_NAV_STEP = 1.6;
const MULTI_NAV_STEP = 1.25;
const NAV_MAX_NODES = 12000;
const SPATIAL_CELL = 4;
const LOS_SCAN_STRIDE = 8; // 16 Hz bot LOS checks instead of 128 Hz — 8× faster with smooth per-tick movement
const NEIGHBORS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

// Real Valorant bomb site anchors in glTF meters (extracted directly from observed map spike_plants).
export const MAP_SITES = Object.freeze({
  'local-haven': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 65.27, y: 3.0, z: -93.17 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 22.95, y: 2.99, z: -94.41 }),
    Object.freeze({ id: 'c', name: 'C Site', x: -23.48, y: 2.0, z: -91.12 }),
  ]),
  'local-bind': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 74.39, y: 3.0, z: 47.3 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 58.09, y: 2.5, z: -39.68 }),
  ]),
  'local-corrode': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 45.42, y: 6.0, z: -19.27 }),
    Object.freeze({ id: 'b', name: 'B Site', x: -42.94, y: 6.0, z: -15.5 }),
  ]),
  'local-lotus': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 60.0, y: 2.0, z: 54.0 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 65.27, y: 1.51, z: 0.96 }),
    Object.freeze({ id: 'c', name: 'C Site', x: 60.03, y: 2.0, z: -53.89 }),
  ]),
});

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
function createSpatialIndex(boundsList, solidsList = null) {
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
  const scratchSolids = [];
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

  function collectSolids(x, z, radius, lowY, highY) {
    scratchSolids.length = 0;
    if (!solidsList) return scratchSolids;
    const q = (++queryId) >>> 0;
    if (q === 0) stamp.fill(0);
    const x0 = Math.floor((x - radius) / SPATIAL_CELL);
    const x1 = Math.floor((x + radius) / SPATIAL_CELL);
    const z0 = Math.floor((z - radius) / SPATIAL_CELL);
    const z1 = Math.floor((z + radius) / SPATIAL_CELL);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cz = z0; cz <= z1; cz += 1) {
        const bucket = cells.get(keyOf(cx, cz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const idx = bucket[k];
          if (stamp[idx] === q) continue;
          stamp[idx] = q;
          const solid = solidsList[idx];
          if (solid.y + solid.h * 0.5 < lowY || solid.y - solid.h * 0.5 > highY) continue;
          if (Math.abs(x - solid.x) > solid.w * 0.5 + radius || Math.abs(z - solid.z) > solid.d * 0.5 + radius) continue;
          scratchSolids.push(solid);
        }
      }
    }
    return scratchSolids;
  }

  return { trace, queryAabb, collectSolids };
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
  const height = actor.crouched ? 1.62 : 1.98;
  return [[actor.x - 0.32, actor.y, actor.z - 0.32], [actor.x + 0.32, actor.y + height, actor.z + 0.32]];
}

/**
 * Three-zone hitbox (Head / Body / Legs) matched to the height of the prepared Valorant models
 * (feet 0.00m, head 1.75–2.00m standing / 1.45–1.66m crouched).
 * Returns the closest intersected zone along the shot ray, or null on miss.
 */
function intersectActorZones(from, vector, actor, maxDistance) {
  const crouched = Boolean(actor.crouched);
  const zones = crouched
    ? [
        ['head', [[actor.x - 0.18, actor.y + 1.24, actor.z - 0.18], [actor.x + 0.18, actor.y + 1.68, actor.z + 0.18]]],
        ['body', [[actor.x - 0.30, actor.y + 0.56, actor.z - 0.30], [actor.x + 0.30, actor.y + 1.24, actor.z + 0.30]]],
        ['leg',  [[actor.x - 0.28, actor.y,        actor.z - 0.28], [actor.x + 0.28, actor.y + 0.56, actor.z + 0.28]]],
      ]
    : [
        ['head', [[actor.x - 0.18, actor.y + 1.60, actor.z - 0.18], [actor.x + 0.18, actor.y + 2.02, actor.z + 0.18]]],
        ['body', [[actor.x - 0.30, actor.y + 0.80, actor.z - 0.30], [actor.x + 0.30, actor.y + 1.60, actor.z + 0.30]]],
        ['leg',  [[actor.x - 0.28, actor.y,        actor.z - 0.28], [actor.x + 0.28, actor.y + 0.80, actor.z + 0.28]]],
      ];
  let bestDist = maxDistance;
  let bestZone = null;
  for (let i = 0; i < zones.length; i += 1) {
    const d = intersect(from, vector, zones[i][1], bestDist);
    if (d < bestDist) {
      bestDist = d;
      bestZone = zones[i][0];
    }
  }
  return bestZone ? { distance: bestDist, zone: bestZone } : null;
}

function shoot(match, actor, team, yaw, pitch, damage, range = MAX_RANGE, { headDamage = damage, legDamage = damage, melee = false } = {}) {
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
  let hitZone = null;
  for (const candidate of [match.player, ...match.bots]) {
    if (candidate === actor || candidate.health <= 0) continue;
    if (melee) {
      const hitDistance = intersect(from, vector, actorBounds(candidate), distance);
      if (hitDistance >= distance) continue;
      distance = hitDistance;
      target = candidate;
      hitZone = 'body';
    } else {
      const hitResult = intersectActorZones(from, vector, candidate, distance);
      if (!hitResult) continue;
      distance = hitResult.distance;
      target = candidate;
      hitZone = hitResult.zone;
    }
  }

  const hit = target !== null && target.team !== team;
  const headshot = hit && !melee && hitZone === 'head';
  let appliedDamage = 0;
  let killed = false;
  if (hit) {
    appliedDamage = melee ? damage : (hitZone === 'head' ? headDamage : hitZone === 'leg' ? legDamage : damage);
    if (target === match.player && match.playerInvulnerable) {
      target.health = 100;
      match.health = 100;
    } else {
      target.health = Math.max(0, target.health - appliedDamage);
      if (target === match.player) match.health = target.health;
      else if (target.health === 0) {
        target.alive = false;
        target.deathAge = 0;
        target.deathZone = hitZone ?? 'body';
        killed = true;
      }
      if (actor === match.player && target.health === 0) {
        match.playerKills += 1;
        match.lastKill = { victimId: target.id, hitZone: hitZone ?? 'body', headshot, weapon: match.weapon };
      }
    }
  }
  return {
    from, to: pointAt(from, vector, distance), hit, impact: distance < range,
    hitZone: hit ? hitZone : null, headshot, killed, damage: appliedDamage,
    victimId: hit ? (target.id ?? null) : null,
  };
}

function aimBonePoint(actor, bone = 'head') {
  const crouched = Boolean(actor.crouched);
  // Matched to the height of the prepared Valorant models (standing head 1.75-2.00m -> center 1.85m).
  const offsetY = bone === 'chest'
    ? (crouched ? 1.02 : 1.38)
    : (crouched ? 1.52 : 1.85);
  return [actor.x, actor.y + offsetY, actor.z];
}

function aimPointVisible(world, from, point, excludeActor = null) {
  const dx = point[0] - from[0];
  const dy = point[1] - from[1];
  const dz = point[2] - from[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-4) return true;
  const dir = [dx / dist, dy / dist, dz / dist];
  const margin = Math.min(0.15, dist * 0.25);
  let wallDist;
  if (world.practice) {
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    const trace = tracePracticeShot(world.map, {
      x: from[0], y: from[1] - 1.62, z: from[2], eyeY: from[1], yaw, pitch,
    }, dist);
    wallDist = trace.impact
      ? Math.hypot(trace.to[0] - from[0], trace.to[1] - from[1], trace.to[2] - from[2])
      : dist;
  } else {
    wallDist = traceWorld(world.worldIndex ?? world.world, from, dir, dist);
  }
  if (wallDist < dist - margin) return false;
  // Never lock or magnetize through a living allied teammate blocking the shot line.
  for (const bot of world.bots ?? []) {
    if (!bot.alive || bot.health <= 0 || bot === excludeActor || bot.team !== 0) continue;
    if (intersect(from, dir, actorBounds(bot), dist - margin) < dist - margin) return false;
  }
  return true;
}

export function findAimAssistTarget(world, pose, options = {}, { maxRange = 95, eyeY } = {}) {
  if (!world?.bots?.length || !options?.enabled) return null;
  const fovDeg = Number.isFinite(options.fov) ? Math.max(1, Math.min(45, options.fov)) : 12;
  const fovRad = (fovDeg * Math.PI) / 180;
  const preferredBone = options.target === 'chest' ? 'chest' : 'head';
  const fallbackBone = preferredBone === 'chest' ? 'head' : 'chest';
  const from = [pose.x, eyeY ?? pose.eyeY ?? pose.y + (pose.crouched ? 1.02 : 1.62), pose.z];
  const look = direction(pose.yaw, pose.pitch);

  let best = null;
  let bestScore = Infinity;

  for (const bot of world.bots) {
    if (!bot.alive || bot.health <= 0 || bot.team === 0) continue;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const bone = attempt === 0 ? preferredBone : fallbackBone;
      const point = aimBonePoint(bot, bone);
      const dx = point[0] - from[0];
      const dy = point[1] - from[1];
      const dz = point[2] - from[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.35 || dist > maxRange) continue;
      const dot = Math.max(-1, Math.min(1, (look[0] * dx + look[1] * dy + look[2] * dz) / dist));
      const angle = Math.acos(dot);
      if (angle > fovRad) continue;
      if (!aimPointVisible(world, from, point, bot)) continue;
      const score = angle + (attempt === 1 ? 0.015 : 0) + dist * 0.0004;
      if (score < bestScore) {
        bestScore = score;
        best = {
          bot,
          bone,
          point,
          distance: dist,
          angle,
          fovRad,
          targetYaw: Math.atan2(-dx, -dz),
          targetPitch: Math.max(-1.53, Math.min(1.53, Math.atan2(dy, Math.hypot(dx, dz)))),
        };
      }
      break;
    }
  }
  return best;
}

export function aimAssistSlowdown(world, pose, options = {}, eyeY) {
  if (!options?.enabled) return 1;
  const strength = Number.isFinite(options.strength) ? Math.max(0, Math.min(1, options.strength)) : 0;
  if (strength <= 0) return 1;
  const stickyFov = Math.min(Number.isFinite(options.fov) ? options.fov : 12, 6);
  const target = findAimAssistTarget(world, pose, { ...options, fov: stickyFov }, { eyeY });
  if (!target) return 1;
  const closeness = Math.max(0, 1 - target.angle / Math.max(1e-4, target.fovRad));
  return Math.max(0.45, 1 - closeness * strength * 0.42);
}

export function applyAimAssist(world, pose, options = {}, dt = TICK, eyeY) {
  if (!options?.enabled || dt <= 0) return null;
  const strength = Number.isFinite(options.strength) ? Math.max(0, Math.min(1, options.strength)) : 0;
  if (strength <= 0) return null;
  const target = findAimAssistTarget(world, pose, options, { eyeY });
  if (!target) return null;

  const dYaw = angleDelta(target.targetYaw, pose.yaw);
  const dPitch = target.targetPitch - pose.pitch;
  const errMag = Math.hypot(dYaw, dPitch);
  if (errMag < 0.0004) return target;

  // Smooth ease near the outer rim of the FOV cone so tracking feels cinematic instead of snapping at the edge.
  const edgeFraction = Math.max(0, 1 - target.angle / Math.max(1e-4, target.fovRad));
  const coneWeight = Math.min(1, edgeFraction * 2.2);
  const rate = (3.5 + strength * 14.5) * strength;
  const blend = 1 - Math.exp(-rate * coneWeight * dt);
  let stepYaw = dYaw * blend;
  let stepPitch = dPitch * blend;

  const maxStep = (0.7 + strength * 3.8) * dt;
  const stepMag = Math.hypot(stepYaw, stepPitch);
  if (stepMag > maxStep) {
    const scale = maxStep / stepMag;
    stepYaw *= scale;
    stepPitch *= scale;
  }

  pose.yaw = angleDelta(pose.yaw + stepYaw, 0);
  pose.pitch = Math.max(-1.53, Math.min(1.53, pose.pitch + stepPitch));
  return target;
}

export function shotAim(pose, loadout, aimAssist = null) {
  if (WEAPONS[loadout.weapon].melee || loadout.weapon === OPERATOR_SLOT) return pose;
  if (aimAssist?.enabled && aimAssist.magnet && weaponSupportsAimAssist(loadout.weapon)) return pose;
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

function shootWeapon(match, weapon, secondary, aimAssist = null) {
  let { yaw, pitch } = shotAim(match.player, match, aimAssist);
  const attack = secondary ? weapon.secondary : weapon;
  if (weaponSupportsAimAssist(match.weapon) && !secondary && aimAssist?.enabled && aimAssist.magnet) {
    // Mouse 1 has a wider forgiveness cone than the passive tracking cone so a
    // deliberate shot snaps to the nearest visible head/chest instead of missing.
    const fireAssist = { ...aimAssist, fov: Math.max(aimAssist.fov ?? 12, 35) };
    const assisted = findAimAssistTarget(match, { ...match.player, yaw, pitch }, fireAssist, { maxRange: attack.range });
    if (assisted) {
      yaw = assisted.targetYaw;
      pitch = assisted.targetPitch;
    }
  }
  const dmgOpts = {
    headDamage: secondary ? attack.damage : (weapon.headDamage ?? attack.damage),
    legDamage: secondary ? attack.damage : (weapon.legDamage ?? attack.damage),
    melee: Boolean(weapon.melee),
  };
  const shot = shoot(match, match.player, 0, yaw, pitch, attack.damage, attack.range, dmgOpts);
  for (let pellet = 1; pellet < (weapon.pellets ?? 1); pellet += 1) {
    const angle = (pellet - 1) / (weapon.pellets - 1) * Math.PI * 2;
    const scatter = shoot(match, match.player, 0, yaw + Math.cos(angle) * weapon.spread,
      pitch + Math.sin(angle) * weapon.spread, weapon.damage, weapon.range, dmgOpts);
    shot.hit ||= scatter.hit;
    shot.headshot ||= scatter.headshot;
    shot.killed ||= scatter.killed;
    shot.damage += scatter.damage;
    if (scatter.headshot) shot.hitZone = 'head';
    else if (!shot.hitZone && scatter.hitZone) shot.hitZone = scatter.hitZone;
    if (shot.victimId === null && scatter.victimId !== null) shot.victimId = scatter.victimId;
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

function labelComponents(nodes) {
  const components = new Map();
  if (!nodes.length) return components;
  // Build undirected adjacency so drop-offs and stairs belong to the same traversable region map.
  const undirected = Array.from({ length: nodes.length }, () => []);
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    node.component = -1;
    for (let e = 0; e < node.edges.length; e += 1) {
      const target = node.edges[e];
      undirected[i].push(target.index);
      undirected[target.index].push(i);
    }
  }
  const queue = [];
  let compId = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].component !== -1) continue;
    const list = [];
    nodes[i].component = compId;
    queue.length = 0;
    queue.push(i);
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const u = queue[cursor];
      list.push(nodes[u]);
      const adj = undirected[u];
      for (let k = 0; k < adj.length; k += 1) {
        const v = adj[k];
        if (nodes[v].component !== -1) continue;
        nodes[v].component = compId;
        queue.push(v);
      }
    }
    components.set(compId, list);
    compId += 1;
  }
  return components;
}

function createRouteScratch(nodeCount) {
  return {
    stamp: new Uint32Array(nodeCount),
    closed: new Uint32Array(nodeCount),
    gScore: new Float32Array(nodeCount),
    parents: new Int32Array(nodeCount),
    heapNodes: [],
    heapF: [],
    runId: 0,
  };
}

function nearestWalkableNode(nav, from, { requireTravel = true, component = -1 } = {}) {
  const { buckets, cellSize, keyOf } = nav.nodeBuckets;
  const cx = Math.floor(from.x / cellSize);
  const cz = Math.floor(from.z / cellSize);
  let best = null;
  let bestScore = Infinity;
  // Search expanding local rings first (O(1) on big maps) before falling back to full scan.
  for (let ring = 0; ring <= 4; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        if (ring > 0 && Math.abs(dx) < ring && Math.abs(dz) < ring) continue;
        const list = buckets.get(keyOf(cx + dx, cz + dz));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const node = list[i];
          if (component !== -1 && node.component !== component) continue;
          const dy = Math.abs((node.y ?? 0) - (from.y ?? 0));
          if (dy > 2.6) continue;
          const score = horizontalDistance(from, node) + dy * 1.4;
          if (score < bestScore && (!requireTravel || nav.travel(from, node))) {
            best = node;
            bestScore = score;
          }
        }
      }
    }
    if (best) return best;
  }
  for (let i = 0; i < nav.nodes.length; i += 1) {
    const node = nav.nodes[i];
    if (component !== -1 && node.component !== component) continue;
    const score = horizontalDistance(from, node) + Math.abs((node.y ?? 0) - (from.y ?? 0)) * 2;
    if (score < bestScore && (!requireTravel || nav.travel(from, node))) {
      best = node;
      bestScore = score;
    }
  }
  return best;
}

const SLIDE_DEFLECTIONS = [
  [Math.cos(0.62), Math.sin(0.62)],
  [Math.cos(-0.62), Math.sin(-0.62)],
];

function buildWallSlide(stepDirect) {
  return function tryStep(from, dx, dz, allowSlide = true) {
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return { x: from.x, y: from.y, z: from.z };
    const direct = stepDirect(from, from.x + dx, from.z + dz);
    if (direct) return direct;
    if (!allowSlide) return null;

    // Wall-slide along X, Z, or angled deflections so bots glide past doorframes, corners, and stair rails.
    const ux = dx / len;
    const uz = dz / len;
    let best = null;
    let bestProgress = 1e-5;
    const candidates = [
      [dx, 0],
      [0, dz],
      [(dx * SLIDE_DEFLECTIONS[0][0] - dz * SLIDE_DEFLECTIONS[0][1]) * 0.78, (dx * SLIDE_DEFLECTIONS[0][1] + dz * SLIDE_DEFLECTIONS[0][0]) * 0.78],
      [(dx * SLIDE_DEFLECTIONS[1][0] - dz * SLIDE_DEFLECTIONS[1][1]) * 0.78, (dx * SLIDE_DEFLECTIONS[1][1] + dz * SLIDE_DEFLECTIONS[1][0]) * 0.78],
    ];
    for (let i = 0; i < candidates.length; i += 1) {
      const [cx, cz] = candidates[i];
      if (Math.hypot(cx, cz) < 1e-5) continue;
      const stepped = stepDirect(from, from.x + cx, from.z + cz);
      if (!stepped) continue;
      const progress = (stepped.x - from.x) * ux + (stepped.z - from.z) * uz;
      if (progress > bestProgress) {
        bestProgress = progress;
        best = stepped;
      }
    }
    return best;
  };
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

    const minFloorX = floor[0][0] + 0.16;
    const maxFloorX = floor[1][0] - 0.16;
    const minFloorZ = floor[0][2] + 0.16;
    const maxFloorZ = floor[1][2] - 0.16;
    const blockers = world.filter(([min, max]) => max[1] > y + 0.08 && min[1] < y + BOT_HEIGHT)
      .map(([min, max]) => [[min[0] - BOT_RADIUS, y - 1, min[2] - BOT_RADIUS], [max[0] + BOT_RADIUS, y + 1, max[2] + BOT_RADIUS]]);
    const nodes = [];
    const grid = new Map();
    const gridKey = (col, row) => `${col},${row}`;

    function inFloor(x, z) {
      return x >= minFloorX && x <= maxFloorX && z >= minFloorZ && z <= maxFloorZ;
    }

    function canStand(x, z) {
      if (!inFloor(x, z)) return null;
      for (let i = 0; i < blockers.length; i += 1) {
        const [bMin, bMax] = blockers[i];
        if (x >= bMin[0] && x <= bMax[0] && z >= bMin[2] && z <= bMax[2]) return null;
      }
      return y;
    }

    function travel(from, to) {
      if (!inFloor(to.x, to.z)) return false;
      const origin = [from.x, y, from.z];
      const vector = [to.x - from.x, 0, to.z - from.z];
      return blockers.every(blocker => intersect(origin, vector, blocker, 1) === Infinity);
    }

    const tryStep = buildWallSlide((from, tx, tz) => {
      const target = { x: tx, y, z: tz };
      return travel(from, target) ? target : null;
    });

    function findNearestClear(x, z) {
      const clampedX = Math.max(minFloorX, Math.min(maxFloorX, x));
      const clampedZ = Math.max(minFloorZ, Math.min(maxFloorZ, z));
      if (canStand(clampedX, clampedZ) !== null) return { x: clampedX, y, z: clampedZ };
      for (const radius of [0.18, 0.36, 0.58, 0.85, 1.25]) {
        for (let k = 0; k < 12; k += 1) {
          const angle = (k * Math.PI * 2) / 12;
          const cx = clampedX + Math.cos(angle) * radius;
          const cz = clampedZ + Math.sin(angle) * radius;
          if (canStand(cx, cz) !== null) return { x: cx, y, z: cz };
        }
      }
      return null;
    }

    const width = Math.floor((floor[1][0] - floor[0][0] - 2 * BOT_RADIUS) / FLAT_NAV_STEP);
    const depth = Math.floor((floor[1][2] - floor[0][2] - 2 * BOT_RADIUS) / FLAT_NAV_STEP);
    const offsetX = (floor[0][0] + floor[1][0] - width * FLAT_NAV_STEP) / 2;
    const offsetZ = (floor[0][2] + floor[1][2] - depth * FLAT_NAV_STEP) / 2;
    for (let col = 0; col <= width; col += 1) {
      for (let row = 0; row <= depth; row += 1) {
        const node = { x: offsetX + col * FLAT_NAV_STEP, y, z: offsetZ + row * FLAT_NAV_STEP, col, row, index: nodes.length, edges: [], component: 0 };
        if (canStand(node.x, node.z) === null) continue;
        nodes.push(node);
        grid.set(gridKey(col, row), node);
      }
    }
    for (const node of nodes) {
      node.edges = NEIGHBORS.map(([dx, dz]) => grid.get(gridKey(node.col + dx, node.row + dz)))
        .filter(neighbor => neighbor && travel(node, neighbor));
    }
    const components = labelComponents(nodes);
    return {
      step: FLAT_NAV_STEP,
      nodes,
      components,
      travel,
      canStand,
      tryStep,
      findNearestClear,
      floorHeight: () => y,
      nodeBuckets: buildNodeBuckets(nodes),
      scratch: createRouteScratch(nodes.length),
    };
  }

  // Multi-elevation walkable navigation for real prepared maps (Haven, Bind, Corrode, Lotus, Abyss).
  const candidateTops = [];
  function querySolidsNear(x, z, radius, lowY, highY) {
    if (map.nearbySolids) return map.nearbySolids(x, z, radius, lowY, highY);
    return worldIndex.collectSolids(x, z, radius, lowY, highY);
  }

  /**
   * Finds the highest valid walkable floor height at (x, z) near refY.
   * Treats low stair treads/ramps within BOT_STEP_HEIGHT (0.44m) of the floor as walkable steps
   * while strictly rejecting walls, crates, railings, and low ceilings overlapping the bot's body.
   */
  function sampleFloor(x, z, refY, maxStepUp = BOT_STEP_HEIGHT, maxDrop = BOT_MAX_DROP) {
    const solids = querySolidsNear(x, z, BOT_RADIUS + 0.08, refY - maxDrop - 0.25, refY + maxStepUp + BOT_HEIGHT + 0.25);
    if (!solids.length) return null;
    const minFloor = refY - maxDrop - 0.01;
    const maxFloor = refY + maxStepUp + 0.01;
    candidateTops.length = 0;

    for (let i = 0; i < solids.length; i += 1) {
      const s = solids[i];
      if (Math.abs(x - s.x) >= s.w * 0.5 + BOT_FOOT_RADIUS || Math.abs(z - s.z) >= s.d * 0.5 + BOT_FOOT_RADIUS) continue;
      const top = s.y + s.h * 0.5;
      if (top < minFloor || top > maxFloor) continue;
      let duplicate = false;
      for (let k = 0; k < candidateTops.length; k += 1) {
        if (Math.abs(candidateTops[k] - top) < 0.005) { duplicate = true; break; }
      }
      if (!duplicate) candidateTops.push(top);
    }
    if (!candidateTops.length) return null;
    if (candidateTops.length > 1) candidateTops.sort((a, b) => b - a);

    for (let c = 0; c < candidateTops.length; c += 1) {
      const y = candidateTops[c];
      const coreTopY = y + 0.06;
      const stepTopY = y + BOT_STEP_HEIGHT;
      const headY = y + BOT_HEIGHT - 0.05;
      let blocked = false;
      for (let i = 0; i < solids.length; i += 1) {
        const s = solids[i];
        const sBottom = s.y - s.h * 0.5;
        const sTop = s.y + s.h * 0.5;
        if (sTop <= coreTopY || sBottom >= headY) continue;
        const dx = Math.abs(x - s.x) - s.w * 0.5;
        const dz = Math.abs(z - s.z) - s.d * 0.5;
        if (dx >= BOT_CLEARANCE_RADIUS || dz >= BOT_CLEARANCE_RADIUS) continue;
        // Torso/head blocker taller than climbable stair step height, OR center-core obstruction.
        if (sTop > stepTopY || (dx < BOT_CORE_RADIUS && dz < BOT_CORE_RADIUS)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return y;
    }
    return null;
  }

  /**
   * Sweeps from (fromX, fromY, fromZ) to (toX, toZ) in <= 0.36m substeps (< 2 * BOT_CLEARANCE_RADIUS).
   * Climbs multi-tread stairs/ramps smoothly while blocking vertical walls, crates, railings, and voids.
   */
  function traceWalk(fromX, fromY, fromZ, toX, toZ, targetY) {
    const dist = Math.hypot(toX - fromX, toZ - fromZ);
    if (dist < 1e-6) {
      const y = sampleFloor(toX, toZ, fromY);
      if (y === null) return null;
      if (targetY !== undefined && Math.abs(y - targetY) > BOT_STEP_HEIGHT + 0.15) return null;
      return { y, bidirectional: Math.abs(y - fromY) <= BOT_STEP_HEIGHT + 0.01 };
    }
    const steps = Math.max(1, Math.ceil(dist / WALK_SUBSTEP));
    let curY = fromY;
    let maxRise = 0;
    let maxDrop = 0;
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const px = fromX + (toX - fromX) * t;
      const pz = fromZ + (toZ - fromZ) * t;
      const nextY = sampleFloor(px, pz, curY);
      if (nextY === null) return null;
      const dy = nextY - curY;
      if (dy > maxRise) maxRise = dy;
      if (-dy > maxDrop) maxDrop = -dy;
      curY = nextY;
    }
    if (targetY !== undefined && Math.abs(curY - targetY) > BOT_STEP_HEIGHT + 0.15) return null;
    return {
      y: curY,
      bidirectional: maxDrop <= BOT_STEP_HEIGHT + 0.01 && maxRise <= BOT_MAX_DROP + 0.01,
    };
  }

  function travel(from, to) {
    const fromY = from.y ?? map.spawn.y;
    const toY = to.y;
    const dist = horizontalDistance(from, to);
    if (toY !== undefined && Math.abs(toY - fromY) > dist * 1.15 + BOT_MAX_DROP + 0.35) return false;
    return traceWalk(from.x, fromY, from.z, to.x, to.z, toY) !== null;
  }

  const tryStep = buildWallSlide((from, tx, tz) => {
    const fromY = from.y ?? map.spawn.y;
    const walked = traceWalk(from.x, fromY, from.z, tx, tz);
    return walked ? { x: tx, y: walked.y, z: tz } : null;
  });

  function findNearestClear(x, z, refY) {
    const directY = sampleFloor(x, z, refY);
    if (directY !== null) return { x, y: directY, z };
    for (const radius of [0.18, 0.36, 0.58, 0.85, 1.25]) {
      let best = null;
      let bestDy = Infinity;
      for (let k = 0; k < 12; k += 1) {
        const angle = (k * Math.PI * 2) / 12;
        const cx = x + Math.cos(angle) * radius;
        const cz = z + Math.sin(angle) * radius;
        const cy = sampleFloor(cx, cz, refY, BOT_STEP_HEIGHT + 0.3, BOT_MAX_DROP);
        if (cy === null) continue;
        const dy = Math.abs(cy - refY);
        if (dy < bestDy) {
          bestDy = dy;
          best = { x: cx, y: cy, z: cz };
        }
      }
      if (best) return best;
    }
    return null;
  }

  const step = MULTI_NAV_STEP;
  const nodes = [];
  const grid = new Map(); // key(col,row) -> array of nodes at distinct elevations (supports Heaven/Hell multi-story!)
  const keyOf = (col, row) => `${col},${row}`;
  const queue = [];

  function findCellNode(col, row, y) {
    const list = grid.get(keyOf(col, row));
    if (!list) return null;
    for (let i = 0; i < list.length; i += 1) {
      if (Math.abs(list[i].y - y) < 0.95) return list[i];
    }
    return null;
  }

  function addNode(col, row, x, y, z) {
    const existing = findCellNode(col, row, y);
    if (existing) return existing;
    if (nodes.length >= NAV_MAX_NODES) return null;
    const node = { x, y, z, col, row, index: nodes.length, edges: [], component: -1 };
    nodes.push(node);
    const key = keyOf(col, row);
    let list = grid.get(key);
    if (!list) { list = []; grid.set(key, list); }
    list.push(node);
    queue.push(node);
    return node;
  }

  function seedPoint(seed) {
    const baseCol = Math.round(seed.x / step);
    const baseRow = Math.round(seed.z / step);
    const seedY = sampleFloor(seed.x, seed.z, seed.y, BOT_STEP_HEIGHT + 0.25, BOT_MAX_DROP) ?? seed.y;
    for (const [dc, dr] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = baseCol + dc;
      const r = baseRow + dr;
      const gx = c * step;
      const gz = r * step;
      const walked = traceWalk(seed.x, seedY, seed.z, gx, gz);
      if (walked) {
        addNode(c, r, gx, walked.y, gz);
        return;
      }
    }
    const clear = findNearestClear(seed.x, seed.z, seedY);
    if (clear) addNode(baseCol, baseRow, clear.x, clear.y, clear.z);
  }

  let cursor = 0;
  function expandQueue() {
    for (; cursor < queue.length && nodes.length < NAV_MAX_NODES; cursor += 1) {
      const current = queue[cursor];
      for (let n = 0; n < NEIGHBORS.length; n += 1) {
        const [dx, dz] = NEIGHBORS[n];
        const nc = current.col + dx;
        const nr = current.row + dz;
        const existingList = grid.get(keyOf(nc, nr));
        let connectedExisting = false;

        if (existingList) {
          for (let i = 0; i < existingList.length; i += 1) {
            const neighbor = existingList[i];
            if (Math.abs(neighbor.y - current.y) > BOT_MAX_DROP + 0.5) continue;
            if (current.edges.includes(neighbor)) {
              connectedExisting = true;
              continue;
            }
            const walked = traceWalk(current.x, current.y, current.z, neighbor.x, neighbor.z, neighbor.y);
            if (!walked) continue;
            current.edges.push(neighbor);
            if (walked.bidirectional && !neighbor.edges.includes(current)) {
              neighbor.edges.push(current);
            }
            connectedExisting = true;
          }
        }
        if (connectedExisting || nodes.length >= NAV_MAX_NODES) continue;

        let nx = nc * step;
        let nz = nr * step;
        let walked = traceWalk(current.x, current.y, current.z, nx, nz);
        // For orthogonal neighbors through tight doorways, probe slight lateral offsets if the grid line grazed trim.
        if (!walked && (dx === 0 || dz === 0)) {
          const perpX = dz !== 0 ? 0.34 : 0;
          const perpZ = dx !== 0 ? 0.34 : 0;
          for (const sign of [1, -1]) {
            const tx = nx + perpX * sign;
            const tz = nz + perpZ * sign;
            if (sampleFloor(tx, tz, current.y, BOT_STEP_HEIGHT * 2.5, BOT_MAX_DROP) === null) continue;
            const alt = traceWalk(current.x, current.y, current.z, tx, tz);
            if (alt) {
              nx = tx;
              nz = tz;
              walked = alt;
              break;
            }
          }
        }
        if (!walked) continue;
        const neighbor = addNode(nc, nr, nx, walked.y, nz);
        if (!neighbor) continue;
        if (!current.edges.includes(neighbor)) current.edges.push(neighbor);
        if (walked.bidirectional && !neighbor.edges.includes(current)) {
          neighbor.edges.push(current);
        }
      }
    }
  }

  // Flood-fill the player's playable spawn component FIRST so disconnected cavities never starve the main map!
  if (allSpawns.length > 0) {
    seedPoint(allSpawns[0]);
    expandQueue();
  }
  for (let i = 1; i < allSpawns.length && nodes.length < NAV_MAX_NODES; i += 1) {
    seedPoint(allSpawns[i]);
  }
  expandQueue();

  const components = labelComponents(nodes);
  return {
    step,
    nodes,
    components,
    travel,
    canStand: (x, z, refY) => sampleFloor(x, z, refY),
    tryStep,
    findNearestClear,
    floorHeight(x, z, refY) {
      const h = sampleFloor(x, z, refY);
      return h !== null ? h : refY;
    },
    nodeBuckets: buildNodeBuckets(nodes, 4),
    scratch: createRouteScratch(nodes.length),
  };
}

function pointNearSegment2D(px, pz, ax, az, bx, bz, radius) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az) < radius;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t)) < radius;
}

/**
 * Fast A* pathfinding over the connected navgraph with zero per-call typed-array allocation,
 * soft squad-congestion avoidance (so bots split across lanes instead of walking single-file),
 * and short-range corner smoothing (string-pulling) around cover & stairs.
 */
function route(nav, from, target, avoidPoints = null) {
  const fromY = from.y ?? 0;
  const targetY = target.y ?? fromY;
  const directDist = horizontalDistance(from, target);
  const directCrowded = Boolean(avoidPoints?.length && directDist > 4 &&
    avoidPoints.some(pt => pointNearSegment2D(pt.x, pt.z, from.x, from.z, target.x, target.z, 2.2)));
  if (!directCrowded && directDist <= 14 && Math.abs(targetY - fromY) <= directDist * 0.9 + BOT_STEP_HEIGHT && nav.travel(from, target)) {
    return [target];
  }
  const start = nearestWalkableNode(nav, from, { requireTravel: true })
    ?? nearestWalkableNode(nav, from, { requireTravel: false });
  if (!start) return [];

  const goalNode = nearestWalkableNode(nav, target, { requireTravel: true, component: start.component })
    ?? nearestWalkableNode(nav, target, { requireTravel: false, component: start.component });
  const goalX = goalNode ? goalNode.x : target.x;
  const goalY = goalNode ? (goalNode.y ?? targetY) : targetY;
  const goalZ = goalNode ? goalNode.z : target.z;

  const { stamp, closed, gScore, parents, heapNodes, heapF } = nav.scratch;
  let run = (nav.scratch.runId + 1) >>> 0;
  if (run === 0) {
    stamp.fill(0);
    closed.fill(0);
    run = 1;
  }
  nav.scratch.runId = run;

  let heapSize = 0;
  function heapPush(nodeIdx, f) {
    let pos = heapSize++;
    while (pos > 0) {
      const parent = (pos - 1) >> 1;
      if (heapF[parent] <= f) break;
      heapNodes[pos] = heapNodes[parent];
      heapF[pos] = heapF[parent];
      pos = parent;
    }
    heapNodes[pos] = nodeIdx;
    heapF[pos] = f;
  }
  function heapPop() {
    const topNode = heapNodes[0];
    heapSize -= 1;
    if (heapSize > 0) {
      const lastNode = heapNodes[heapSize];
      const lastF = heapF[heapSize];
      let pos = 0;
      const half = heapSize >> 1;
      while (pos < half) {
        let child = (pos << 1) + 1;
        const right = child + 1;
        if (right < heapSize && heapF[right] < heapF[child]) child = right;
        if (lastF <= heapF[child]) break;
        heapNodes[pos] = heapNodes[child];
        heapF[pos] = heapF[child];
        pos = child;
      }
      heapNodes[pos] = lastNode;
      heapF[pos] = lastF;
    }
    return topNode;
  }

  stamp[start.index] = run;
  parents[start.index] = start.index;
  gScore[start.index] = 0;
  const startH = Math.hypot(start.x - goalX, start.z - goalZ) + Math.abs((start.y ?? 0) - goalY) * 1.2;
  heapPush(start.index, startH);

  let best = start;
  let bestTargetScore = Math.hypot(start.x - target.x, start.z - target.z) + Math.abs((start.y ?? 0) - targetY) * 1.4;

  while (heapSize > 0) {
    const u = heapPop();
    if (closed[u] === run) continue;
    closed[u] = run;
    const node = nav.nodes[u];

    const tScore = Math.hypot(node.x - target.x, node.z - target.z) + Math.abs((node.y ?? 0) - targetY) * 1.4;
    if (tScore < bestTargetScore) {
      best = node;
      bestTargetScore = tScore;
    }
    if (goalNode && u === goalNode.index) {
      best = node;
      break;
    }

    const gU = gScore[u];
    const edges = node.edges;
    for (let e = 0; e < edges.length; e += 1) {
      const edge = edges[e];
      const v = edge.index;
      if (closed[v] === run) continue;
      let edgeCost = Math.hypot(edge.x - node.x, edge.z - node.z) + Math.abs((edge.y ?? 0) - (node.y ?? 0)) * 0.85;
      if (avoidPoints?.length) {
        for (let a = 0; a < avoidPoints.length; a += 1) {
          const ap = avoidPoints[a];
          const ad = Math.hypot(edge.x - ap.x, edge.z - ap.z);
          if (ad < 3.6) edgeCost += (3.6 - ad) * 1.45;
        }
      }
      const tentativeG = gU + edgeCost;
      if (stamp[v] !== run || tentativeG < gScore[v]) {
        stamp[v] = run;
        parents[v] = u;
        gScore[v] = tentativeG;
        const h = Math.hypot(edge.x - goalX, edge.z - goalZ) + Math.abs((edge.y ?? 0) - goalY) * 1.2;
        heapPush(v, tentativeG + h);
      }
    }
  }

  const raw = [];
  let cur = best;
  while (cur.index !== start.index) {
    raw.push(cur);
    cur = nav.nodes[parents[cur.index]];
  }
  raw.push(start);
  raw.reverse();
  if (horizontalDistance(best, target) > 0.25 && nav.travel(best, target)) {
    raw.push(target);
  }
  if (raw.length <= 2) return raw;

  // Short-range line-of-sight smoothing to eliminate grid zigzagging around doorways and stairs.
  const smoothed = [];
  let i = 0;
  // Skip start node immediately if the bot can already travel cleanly to raw[1] or raw[2].
  let anchor = from;
  for (let skip = Math.min(raw.length - 1, 2); skip >= 1; skip -= 1) {
    if (horizontalDistance(from, raw[skip]) <= 6.5 && nav.travel(from, raw[skip])) {
      i = skip;
      break;
    }
  }
  smoothed.push(raw[i]);
  anchor = raw[i];
  while (i < raw.length - 1) {
    let nextIdx = i + 1;
    const maxLook = Math.min(raw.length - 1, i + 4);
    for (let j = maxLook; j > i + 1; j -= 1) {
      if (horizontalDistance(anchor, raw[j]) <= 7.5 && nav.travel(anchor, raw[j])) {
        nextIdx = j;
        break;
      }
    }
    smoothed.push(raw[nextIdx]);
    anchor = raw[nextIdx];
    i = nextIdx;
  }
  return smoothed;
}

const BOT_ROLES = Object.freeze(['entry', 'flank-left', 'flank-right', 'anchor', 'lurker']);
const BOT_ROLE_SPEED = Object.freeze({
  entry: 5.15,
  'flank-left': 4.8,
  'flank-right': 4.7,
  anchor: 4.25,
  lurker: 3.65,
});
const BOT_ROLE_START_DELAY = Object.freeze({
  entry: 8,
  'flank-left': 36,
  'flank-right': 68,
  anchor: 96,
  lurker: 145,
});

function newBot(spawn, id, team = id < 4 ? 0 : 1, roleIndex = id) {
  const role = BOT_ROLES[((roleIndex % BOT_ROLES.length) + BOT_ROLES.length) % BOT_ROLES.length];
  return {
    ...spawn, id, team, role,
    moveSpeed: BOT_ROLE_SPEED[role] ?? 4.75,
    startDelayTicks: BOT_ROLE_START_DELAY[role] ?? 24,
    health: 100, alive: true, weapon: 0, shot: false,
    yaw: spawn.yaw ?? (team === 0 ? 0 : Math.PI), pitch: 0,
    target: null, targetSince: 0, fireAt: 0, planAt: id * 7, path: [],
    visibleEnemy: null, visibleHeight: 0,
    strafeDir: id % 2 === 0 ? 1 : -1,
    strafeUntil: 0,
    burstShots: 0,
    stuckTicks: 0,
    progressX: spawn.x,
    progressZ: spawn.z,
    progressTick: 0,
    patrolGoal: null,
    tacticalGoal: null,
    tacticalUntil: 0,
    holdUntil: 0,
    scanBaseYaw: spawn.yaw ?? (team === 0 ? 0 : Math.PI),
    scanPhase: id * 1.37,
    lastSeenPos: null,
    lastSeenTick: -Infinity,
    siteSpot: null,
    siteArrived: false,
    siteWatchYaw: spawn.yaw ?? (team === 0 ? 0 : Math.PI),
    siteShiftAt: 0,
  };
}

export function createPracticeLoadout(map, preferredMelee) {
  const inventory = WEAPONS.map((_, index) => {
    const weapon = weaponFor(map, index);
    return { ammo: weapon.magazine, reserve: weapon.reserve,
      ready: 0, reloadUntil: 0, shotCount: 0, burst: 0, lastShot: -Infinity };
  });
  const teamKnife = map?.team === 'ct' ? 35 : 34;
  const defaultKnife = map?.weapons?.has(teamKnife) ? teamKnife : FIREFLY_SLOT;
  const availableMelee = Number.isInteger(preferredMelee) && map?.weapons?.has(preferredMelee) && WEAPONS[preferredMelee]?.melee;
  const meleeWeapon = availableMelee ? preferredMelee : defaultKnife;
  const loadout = { inventory, weapon: 0, primaryWeapon: 0, sidearmWeapon: 1, meleeWeapon, grenadeWeapon: null,
    tick: 0, fireWasHeld: false, shot: false, shotSecondary: false };
  publishWeapon(loadout);
  return loadout;
}

export function createPracticeRange(map, loadout = createPracticeLoadout(map)) {
  return Object.assign(loadout, { practice: true, map, bots: [], botTracers: [], player: {}, health: 100, playerKills: 0, shotTrace: null });
}

export function placePracticeBot(range, point) {
  if (range.bots.length >= MAX_PRACTICE_BOTS || range.bots.some(bot =>
    Math.abs(bot.y - point.y) < BOT_HEIGHT && horizontalDistance(bot, point) < 0.72)) return false;
  range.bots.push(newPracticeTarget(range, point, range.bots.length));
  return true;
}

function newPracticeTarget(range, point, id) {
  const bot = newBot(point, id);
  bot.team = 1;
  bot.fireAt = range.tick + Math.ceil(0.42 * TICK_RATE);
  return bot;
}

export function respawnPracticeTargets(range, minDeathAge = 0) {
  let count = 0;
  for (let index = 0; index < range.bots.length; index += 1) {
    const bot = range.bots[index];
    if (bot.alive || (bot.deathAge ?? BOT_FALL_SECONDS) < minDeathAge) continue;
    respawnPracticeTarget(range, index, { force: true });
    count++;
  }
  return count;
}

export function respawnPracticeTarget(range, index, { force = false } = {}) {
  const bot = range.bots[index];
  if (!bot || (!force && bot.alive)) return false;
  const { x, y, z, scanBaseYaw, id } = bot;
  range.bots[index] = newPracticeTarget(range, { x, y, z, yaw: scanBaseYaw }, id);
  return true;
}

export function respawnAllPracticeTargets(range) {
  let count = 0;
  for (let index = 0; index < range.bots.length; index += 1) {
    if (respawnPracticeTarget(range, index, { force: true })) count++;
  }
  return count;
}

export function stepPracticeRange(range, player, input, enemyFire, options = {}) {
  advanceBotEffects(range);
  if (options.respawnTargets) respawnPracticeTargets(range, BOT_FALL_SECONDS);
  if (options?.playerInvulnerable) {
    range.playerInvulnerable = true;
    range.health = 100;
  }
  Object.assign(range.player, player, { health: range.health, team: 0 });
  stepPracticeLoadout(range, { ...input, canAttack: input.canAttack !== false && range.health > 0 });
  const weapon = weaponFor(range, range.weapon);
  range.shotTrace = range.shot && range.bots.length && weapon.category !== 'Grenade'
    ? shootWeapon(range, weapon, range.shotSecondary, options?.aimAssist) : null;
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

const SITE_SETUP_DELAY = Object.freeze({
  entry: 6,
  'flank-left': 24,
  'flank-right': 44,
  anchor: 68,
  lurker: 94,
});
const SITE_SETUP_SPEED = Object.freeze({
  entry: 5.15,
  'flank-left': 4.85,
  'flank-right': 4.75,
  anchor: 4.5,
  lurker: 4.25,
});

function resolveMatchSites(map, nav, mainComp) {
  const mainPool = mainComp !== -1 ? (nav.components?.get(mainComp) ?? []) : nav.nodes;
  if (!mainPool.length) return [];

  const snapSite = (raw, maxSnapDist = 22) => {
    const node = nearestWalkableNode(nav, raw, { requireTravel: false, component: mainComp });
    if (!node) return null;
    if (horizontalDistance(raw, node) > maxSnapDist) return null;
    return { id: raw.id, name: raw.name, x: node.x, y: node.y, z: node.z };
  };

  // 1. Authored map.sites (custom maps / tests) or verified real Valorant map bomb sites.
  const explicit = Array.isArray(map.sites) && map.sites.length ? map.sites : MAP_SITES[map.id];
  if (explicit?.length) {
    const resolved = explicit.map(s => snapSite(s, 22)).filter(Boolean);
    if (resolved.length >= 2) return resolved;
  }

  // 2. Derived map checkpoints (excluding spawn) that live inside mainComp and are well separated.
  const cpCandidates = (map.checkpoints ?? []).filter(cp => cp && cp.id !== 'spawn');
  if (cpCandidates.length >= 2) {
    const picked = [];
    for (const cp of cpCandidates) {
      const snapped = snapSite({ id: cp.id, name: cp.name, x: cp.x, y: cp.y, z: cp.z }, 10);
      if (!snapped) continue;
      if (horizontalDistance(snapped, map.spawn) < 12) continue;
      if (picked.some(other => horizontalDistance(other, snapped) < 14)) continue;
      picked.push(snapped);
      if (picked.length >= 2) break;
    }
    if (picked.length >= 2) {
      return [
        { id: 'a', name: 'A Site', x: picked[0].x, y: picked[0].y, z: picked[0].z },
        { id: 'b', name: 'B Site', x: picked[1].x, y: picked[1].y, z: picked[1].z },
      ];
    }
  }

  // 3. Procedural lateral site anchors for Abyss / custom arenas without authored sites.
  const enemies = map.matchSpawns?.[1] ?? [];
  const enemyCenter = enemies.length
    ? {
        x: enemies.reduce((s, p) => s + p.x, 0) / enemies.length,
        z: enemies.reduce((s, p) => s + p.z, 0) / enemies.length,
      }
    : { x: map.spawn.x, z: map.spawn.z - 16 };
  const ax = enemyCenter.x - map.spawn.x;
  const az = enemyCenter.z - map.spawn.z;
  const axisLen = Math.max(1e-4, Math.hypot(ax, az));
  const fwdX = ax / axisLen;
  const fwdZ = az / axisLen;
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const midX = map.spawn.x + fwdX * axisLen * 0.55;
  const midZ = map.spawn.z + fwdZ * axisLen * 0.55;

  const pickSide = sign => {
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < mainPool.length; i += 1) {
      const node = mainPool[i];
      if (node.edges.length < 3) continue;
      const dx = node.x - midX;
      const dz = node.z - midZ;
      const lat = (dx * rightX + dz * rightZ) * sign;
      const fwd = dx * fwdX + dz * fwdZ;
      if (lat < 1.5) continue;
      const score = Math.min(24, lat) * 1.3 - Math.abs(fwd) * 0.45 + Math.min(4, node.edges.length * 0.4);
      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
    }
    return best;
  };
  const leftSite = pickSide(-1);
  const rightSite = pickSide(1);
  const fallbackSites = [];
  if (leftSite) fallbackSites.push({ id: 'a', name: 'A Site', x: leftSite.x, y: leftSite.y, z: leftSite.z });
  if (rightSite) fallbackSites.push({ id: 'b', name: 'B Site', x: rightSite.x, y: rightSite.y, z: rightSite.z });
  return fallbackSites;
}

function selectActiveSite(match) {
  if (!match.sites?.length || match.targetSite === 'roam') return null;
  if (!match.targetSite || match.targetSite === 'auto') {
    return match.sites[(Math.max(1, match.round) - 1) % match.sites.length];
  }
  return match.sites.find(site => site.id === match.targetSite) ?? match.sites[0];
}

function collectSiteNodes(nav, siteNode, site, maxPathDist = 13.5, maxHeightDelta = 3.6) {
  if (!siteNode) return [];
  const distByIdx = new Map([[siteNode.index, 0]]);
  const queue = [siteNode];
  const results = [];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const cur = queue[cursor];
    const curDist = distByIdx.get(cur.index);
    const euclid = horizontalDistance(cur, site);
    if (cur.edges.length >= 2) results.push({ node: cur, dist: euclid, pathDist: curDist });
    for (let e = 0; e < cur.edges.length; e += 1) {
      const next = cur.edges[e];
      if (Math.abs(next.y - site.y) > maxHeightDelta) continue;
      const stepDist = horizontalDistance(cur, next);
      const nextDist = curDist + stepDist;
      if (nextDist > maxPathDist) continue;
      const prev = distByIdx.get(next.index);
      if (prev !== undefined && prev <= nextDist) continue;
      distByIdx.set(next.index, nextDist);
      queue.push(next);
    }
  }
  return results;
}

/**
 * Assigns each living enemy bot a distinct, well-spaced defensive setup position around
 * `match.activeSite` (front choke, left crossfire, right crossfire, back-site anchor, off-angle)
 * using walkable-edge BFS from the site center so spots stay strictly inside the actual bomb site
 * rather than leaking through walls into unrelated rooms.
 */
function assignSiteSetupSpots(match, { resetPaths = false } = {}) {
  const enemies = match.bots.filter(bot => bot.team === 1 && bot.alive);
  const site = match.activeSite;
  if (!site) {
    for (const bot of enemies) {
      bot.siteSpot = null;
      bot.siteArrived = false;
      bot.siteShiftAt = 0;
      if (resetPaths) {
        bot.path = [];
        bot.planAt = match.tick;
        bot.holdUntil = 0;
      }
    }
    return;
  }

  const siteNode = nearestWalkableNode(match.nav, site, { requireTravel: false, component: match.mainComp ?? -1 });
  let localNodes = collectSiteNodes(match.nav, siteNode, site, 13.5, 3.6);
  if (localNodes.length < 10) {
    localNodes = collectSiteNodes(match.nav, siteNode, site, 18.0, 4.5);
  }
  if (!localNodes.length && siteNode) localNodes.push({ node: siteNode, dist: 0, pathDist: 0 });
  match.activeSiteNodes = localNodes;

  // Approach axis points from the bomb site toward the attacker spawn (where the player enters from).
  const appDx = match.player.x - site.x;
  const appDz = match.player.z - site.z;
  const appLen = Math.max(1e-4, Math.hypot(appDx, appDz));
  const appX = appDx / appLen;
  const appZ = appDz / appLen;
  const rightX = -appZ;
  const rightZ = appX;

  const chosen = [];
  const roundSpin = ((match.round ?? 1) % 2 === 0 ? -1 : 1);

  for (let idx = 0; idx < enemies.length; idx += 1) {
    const bot = enemies[idx];
    const role = bot.role ?? BOT_ROLES[idx % BOT_ROLES.length];
    let picked = null;

    for (const minGap of [3.4, 2.4, 1.5, 0]) {
      let best = null;
      let bestScore = -Infinity;
      for (let i = 0; i < localNodes.length; i += 1) {
        const { node, dist } = localNodes[i];
        if (minGap > 0 && chosen.some(other => horizontalDistance(other, node) < minGap)) continue;
        const dx = node.x - site.x;
        const dz = node.z - site.z;
        const fwd = dx * appX + dz * appZ;     // positive = toward attacker entrance
        const lat = (dx * rightX + dz * rightZ) * roundSpin;
        const elevated = node.y - site.y;

        let score = (node.edges.length >= 4 ? 2.4 : node.edges.length >= 3 ? 1.2 : -1.5);
        if (role === 'entry') {
          // Front site / entrance contact holder
          score += fwd * 1.15 - Math.abs(lat) * 0.45 - Math.abs(dist - 5.5) * 0.7;
        } else if (role === 'flank-left') {
          // Left crossfire angle
          score += Math.min(11, -lat * 1.25) - Math.abs(fwd - 1.0) * 0.55 - Math.abs(dist - 7.5) * 0.55;
        } else if (role === 'flank-right') {
          // Right crossfire angle
          score += Math.min(11, lat * 1.25) - Math.abs(fwd - 1.0) * 0.55 - Math.abs(dist - 7.5) * 0.55;
        } else if (role === 'anchor') {
          // Deep back-site anchor
          score += (-fwd) * 1.25 - Math.abs(lat) * 0.35 - Math.abs(dist - 6.8) * 0.6;
        } else {
          // Off-angle / heaven / cubby lurker on edge of site
          score += Math.min(10, Math.abs(lat) * 0.9) + (elevated > 0.5 ? 4.5 : 0) - Math.abs(dist - 10.5) * 0.55;
        }
        // Slight spacing bonus so all 5 hold natural crossfires instead of clustering.
        for (const other of chosen) {
          const d = horizontalDistance(node, other);
          if (d < 6.0) score -= (6.0 - d) * 1.1;
        }
        if (score > bestScore) {
          bestScore = score;
          best = node;
        }
      }
      if (best) { picked = best; break; }
    }

    const spot = picked
      ? { x: picked.x, y: picked.y, z: picked.z }
      : { x: site.x, y: site.y, z: site.z };
    chosen.push(spot);
    bot.siteSpot = spot;
    bot.siteArrived = horizontalDistance(bot, spot) <= 1.25 && Math.abs((spot.y ?? bot.y) - bot.y) <= 1.15;
    // Watch toward the incoming attacker lane from the site spot (blended slightly toward site choke).
    const watchTargetX = site.x + appX * 14;
    const watchTargetZ = site.z + appZ * 14;
    bot.siteWatchYaw = Math.atan2(spot.x - watchTargetX, spot.z - watchTargetZ);
    bot.scanBaseYaw = bot.siteWatchYaw;
    bot.siteShiftAt = match.tick + Math.round((7.0 + idx * 1.4) * TICK_RATE);
    bot.moveSpeed = SITE_SETUP_SPEED[role] ?? 4.75;
    if (resetPaths) {
      bot.startDelayTicks = Math.min(bot.startDelayTicks ?? 0, match.tick);
      bot.path = [];
      bot.planAt = match.tick;
      bot.holdUntil = 0;
      bot.patrolGoal = null;
      bot.tacticalGoal = null;
      bot.stuckTicks = 0;
    } else {
      bot.startDelayTicks = SITE_SETUP_DELAY[role] ?? 24;
    }
  }
}

export function setMatchSite(match, targetSite = 'auto') {
  if (!match) return null;
  match.targetSite = targetSite || 'auto';
  match.activeSite = selectActiveSite(match);
  assignSiteSetupSpots(match, { resetPaths: true });
  return match.activeSite;
}

function pickSiteMicroShift(match, bot) {
  const site = match.activeSite;
  const siteNodes = match.activeSiteNodes;
  if (!site || !siteNodes?.length) return null;
  const seed = bot.id * 41 + match.round * 19 + Math.floor(match.tick / 128) * 13;
  const stride = Math.max(1, Math.floor(siteNodes.length / 40));
  let best = null;
  let bestScore = -Infinity;

  for (let i = seed % stride; i < siteNodes.length; i += stride) {
    const { node: n, dist: dSite } = siteNodes[i];
    if (n.edges.length < 3) continue;
    const dBot = horizontalDistance(n, bot);
    if (dBot < 2.2 || dBot > 6.5) continue;
    let crowded = false;
    for (const mate of match.bots) {
      if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
      if (horizontalDistance(n, mate) < 3.0) { crowded = true; break; }
      if (mate.siteSpot && horizontalDistance(n, mate.siteSpot) < 3.0) { crowded = true; break; }
    }
    if (crowded) continue;
    const score = 10 - Math.abs(dBot - 4.0) - Math.abs(dSite - 6.0) * 0.4 + Math.min(3, n.edges.length * 0.35);
    if (score > bestScore) {
      bestScore = score;
      best = { x: n.x, y: n.y, z: n.z };
    }
  }
  return best;
}

function alertSiteSquad(match, sourceActor, threatPos) {
  if (!threatPos) return;
  for (const mate of match.bots) {
    if (mate === sourceActor || !mate.alive || mate.team !== 1) continue;
    const nearThreat = horizontalDistance(mate, sourceActor) <= 22 || mate.siteArrived;
    if (!nearThreat) continue;
    mate.lastSeenPos = { x: threatPos.x, y: threatPos.y, z: threatPos.z };
    mate.lastSeenTick = match.tick;
  }
}

export function selectCourseTeam(map, side) {
  if (!map.teamSpawns) return map;
  const team = side === 'ct' ? 'ct' : 't';
  const allies = map.teamSpawns[team];
  const enemies = map.teamSpawns[team === 't' ? 'ct' : 't'];
  const spawn = allies[0];
  const checkpoints = [{ ...spawn, id: 'spawn', name: `${team.toUpperCase()} Spawn` },
    ...map.checkpoints.filter(point => point.id !== 'spawn')];
  return Object.assign(Object.create(map), { team, spawn, checkpoints, matchSpawns: [allies.slice(1, 5), enemies] });
}

export function createMatch(map, { includeAllies = true, targetSite, meleeWeapon } = {}) {
  const alliesOk = !includeAllies || map.matchSpawns?.[0]?.length === 4;
  if (!alliesOk || map.matchSpawns?.[1]?.length !== 5) {
    throw new Error('A bot arena needs four allied and five enemy spawn points.');
  }
  // Reuse the map's pre-built spatial grid when present instead of duplicating 500k+ solids!
  const world = map.nearbySolids ? null : map.solids.map(boundsOf);
  const worldIndex = map.nearbySolids ? createNearbyIndex(map) : createSpatialIndex(world, map.solids);
  const resolvedTargetSite = targetSite ?? (includeAllies ? 'roam' : 'auto');
  const match = {
    map, world, worldIndex, nav: createNavigation(map, world ?? [], worldIndex),
    includeAllies: Boolean(includeAllies),
    targetSite: resolvedTargetSite,
    sites: [],
    activeSite: null,
    mainComp: -1,
    round: 0, score: [0, 0],
  };
  resetRound(match, meleeWeapon);
  return match;
}

export function resetRound(match, preferredMelee = match.meleeWeapon) {
  match.round += 1;
  match.phase = 'playing';
  match.winner = null;
  match.health = 100;
  match.playerKills = 0;
  match.lastKill = null;
  match.player = { ...match.map.spawn, health: match.health, team: 0 };
  const playerNode = nearestWalkableNode(match.nav, match.player, { requireTravel: false });
  const mainComp = playerNode ? playerNode.component : -1;
  match.mainComp = mainComp;
  const mainPool = mainComp !== -1 ? (match.nav.components?.get(mainComp) ?? []) : [];
  const placed = [match.player];

  if (!match.sites.length) {
    match.sites = resolveMatchSites(match.map, match.nav, mainComp);
  }
  match.activeSite = selectActiveSite(match);

  const spawnEntries = match.includeAllies
    ? [
        ...match.map.matchSpawns[0].map((spawn, slot) => ({ spawn, team: 0, slot })),
        ...match.map.matchSpawns[1].map((spawn, slot) => ({ spawn, team: 1, slot })),
      ]
    : match.map.matchSpawns[1].map((spawn, slot) => ({ spawn, team: 1, slot }));

  match.bots = spawnEntries.map(({ spawn, team, slot }, id) => {
    const bot = newBot(spawn, id, team, slot + match.round - 1);
    if (match.nav.canStand(bot.x, bot.z, bot.y) === null) {
      const clear = match.nav.findNearestClear(bot.x, bot.z, bot.y);
      if (clear) {
        bot.x = clear.x;
        bot.y = clear.y;
        bot.z = clear.z;
      }
    }
    // Safety net: if a bot spawned inside a hollow wall cavity or disconnected pocket,
    // relocate it to the nearest open node in the main playable component!
    if (mainPool.length > 0) {
      const botNode = nearestWalkableNode(match.nav, bot, { requireTravel: true })
        ?? nearestWalkableNode(match.nav, bot, { requireTravel: false });
      if (!botNode || botNode.component !== mainComp) {
        let best = null;
        let bestScore = Infinity;
        for (let i = 0; i < mainPool.length; i += 1) {
          const n = mainPool[i];
          if (n.edges.length < 3) continue;
          if (placed.some(p => horizontalDistance(p, n) < BOT_MIN_SEPARATION + 0.25 && Math.abs(p.y - n.y) < BOT_HEIGHT)) continue;
          const score = horizontalDistance(bot, n) + Math.abs(n.y - bot.y) * 2.5;
          if (score < bestScore) { bestScore = score; best = n; }
        }
        if (best) {
          bot.x = best.x;
          bot.y = best.y;
          bot.z = best.z;
        }
      }
    }
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    placed.push(bot);
    return bot;
  });
  Object.assign(match, createPracticeLoadout(match.map, preferredMelee));
  match.shot = null;
  match.grenadeThrown = false;
  match.botTracers = [];
  assignSiteSetupSpots(match);
}

function publishWeapon(loadout) {
  const gun = loadout.inventory[loadout.weapon];
  loadout.ammo = gun.ammo;
  loadout.reserve = gun.reserve;
  loadout.reloading = gun.reloadUntil > 0;
}

export function equipWeapon(loadout, index) {
  if (!Number.isInteger(index) || index < 0 || index >= WEAPONS.length) return false;
  if (index >= P250_SLOT && !loadout.map?.weapons?.has(index)) return false;
  const weapon = weaponFor(loadout, index);
  if (index !== loadout.weapon) loadout.inventory[loadout.weapon].reloadUntil = 0;
  if (weapon.category === 'Pistol') loadout.sidearmWeapon = index;
  else if (weapon.melee) loadout.meleeWeapon = index;
  else if (weapon.category === 'Grenade') loadout.grenadeWeapon = index;
  else loadout.primaryWeapon = index;
  loadout.weapon = index;
  publishWeapon(loadout);
  return true;
}

export function cycleGrenade(loadout, queued = loadout.weapon) {
  const slots = prepared.mirageEquipment.filter(item => item.category === 'Grenade' && loadout.map?.weapons?.has(item.slot))
    .map(item => item.slot);
  if (!slots.length) return undefined;
  if (!slots.includes(queued) && slots.includes(loadout.grenadeWeapon)) return loadout.grenadeWeapon;
  return slots[(slots.indexOf(queued) + 1) % slots.length];
}

function updateWeapon(loadout, input, canAttack) {
  if (input.weapon !== undefined && input.weapon !== loadout.weapon) equipWeapon(loadout, input.weapon);
  const weapon = weaponFor(loadout, loadout.weapon);
  const grenade = weapon.category === 'Grenade';
  const state = loadout.inventory[loadout.weapon];
  const secondary = Boolean(weapon.secondary && input.secondaryAttack);
  const attack = secondary ? weapon.secondary : weapon;
  loadout.shotSecondary = false;

  for (let index = 0; index < loadout.inventory.length; index += 1) {
    const gun = loadout.inventory[index];
    if (gun.reloadUntil === 0 || loadout.tick < gun.reloadUntil) continue;
    const restored = Math.min(weaponFor(loadout, index).magazine - gun.ammo, gun.reserve);
    gun.ammo += restored;
    gun.reserve -= restored;
    gun.reloadUntil = 0;
  }

  let shot = null;
  if (canAttack && state.reloadUntil === 0) {
    const primary = input.fire && (grenade || weapon.melee || state.ammo > 0) &&
      (weapon.melee || weapon.automatic || input.firePressed || !loadout.fireWasHeld);
    const emptyReloadReady = loadout.tick >= state.ready &&
      loadout.tick - state.lastShot >= Math.ceil(Math.max(attack.interval, 0.28) * TICK_RATE);
    const canReload = !weapon.melee && !grenade &&
      (infiniteAmmo || (state.ammo < weapon.magazine && state.reserve > 0));
    if (canReload && (input.reload || (input.fire && state.ammo === 0 && emptyReloadReady))) {
      const { reloadSeconds } = input;
      const duration = Number.isFinite(reloadSeconds) && reloadSeconds > 0
        ? Math.min(8, Math.max(0.05, reloadSeconds))
        : weapon.reload;
      state.reloadUntil = loadout.tick + Math.ceil(duration * TICK_RATE);
    } else if ((secondary || primary) && loadout.tick >= state.ready) {
      if (!weapon.melee && !grenade && !infiniteAmmo) state.ammo -= 1;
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
  if (match.nav.nodes.length > 0 && (bot.stuckTicks > 26 || !fallbackEnemy)) {
    const anchor = nearestWalkableNode(match.nav, bot, { requireTravel: false });
    const pool = (anchor && match.nav.components?.get(anchor.component)) || match.nav.nodes;
    if (pool.length > 0) {
      const seed = bot.id * 137 + match.round * 53 + Math.floor(match.tick / 96) * 29 + bot.stuckTicks * 7;
      let chosen = pool[seed % pool.length];
      // Prefer a reachable patrol point at least 4m away so unstuck recovery actually leaves the tight spot.
      for (let attempt = 0; attempt < Math.min(8, pool.length); attempt += 1) {
        const candidate = pool[(seed + attempt * 31) % pool.length];
        if (horizontalDistance(bot, candidate) >= 4.0) {
          chosen = candidate;
          break;
        }
      }
      bot.patrolGoal = chosen;
      bot.stuckTicks = 0;
      return bot.patrolGoal;
    }
  }
  return fallbackEnemy;
}

const BOT_MIN_SEPARATION = 0.92;
const BOT_AVOID_RADIUS = 1.45;
const BOT_COMBAT_SPREAD = 2.4;

function squadAvoidPoints(match, bot) {
  const pts = [];
  for (const mate of match.bots) {
    if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
    pts.push({ x: mate.x, z: mate.z });
    if (mate.path?.length > 1) {
      const wp = mate.path[Math.min(2, mate.path.length - 1)];
      pts.push({ x: wp.x, z: wp.z });
    }
  }
  return pts;
}

/**
 * Picks a distinct lane / off-angle tactical waypoint per bot role (entry, left flank, right flank,
 * site anchor, lurker) spaced away from squadmates so bots split across the map naturally instead
 * of marching behind each other in a single-file line.
 */
function pickTacticalWaypoint(match, bot, enemyRef) {
  if (!match.nav.nodes.length || !enemyRef) return null;
  const anchor = nearestWalkableNode(match.nav, bot, { requireTravel: false });
  const pool = (anchor && match.nav.components?.get(anchor.component)) || match.nav.nodes;
  if (pool.length < 6) return null;

  const totalDist = horizontalDistance(bot, enemyRef);
  if (totalDist < 6.5) return null;
  const fwdX = (enemyRef.x - bot.x) / totalDist;
  const fwdZ = (enemyRef.z - bot.z) / totalDist;
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const claimed = [];
  for (const mate of match.bots) {
    if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
    claimed.push(mate);
    if (mate.tacticalGoal) claimed.push(mate.tacticalGoal);
  }

  const role = bot.role ?? 'entry';
  const maxSamples = 64;
  const stride = Math.max(1, Math.floor(pool.length / maxSamples));
  const seed = (bot.id * 19 + match.round * 13 + Math.floor(match.tick / 192) * 7) % stride;

  let best = null;
  let bestScore = -Infinity;

  for (let i = seed; i < pool.length; i += stride) {
    const node = pool[i];
    if (node.edges.length < 3) continue;
    const dx = node.x - bot.x;
    const dz = node.z - bot.z;
    const distFromBot = Math.hypot(dx, dz);
    if (distFromBot < 3.5) continue;

    const fwdProj = dx * fwdX + dz * fwdZ;
    const latProj = dx * rightX + dz * rightZ;
    const fwdFrac = fwdProj / totalDist;
    const distToEnemy = horizontalDistance(node, enemyRef);
    if (fwdFrac < 0.08 || fwdFrac > 0.92) continue;

    let score = 0;
    if (role === 'flank-left') {
      score += Math.min(10, Math.max(-4, -latProj * 1.15)) - Math.abs(fwdFrac - 0.55) * 10;
    } else if (role === 'flank-right') {
      score += Math.min(10, Math.max(-4, latProj * 1.15)) - Math.abs(fwdFrac - 0.55) * 10;
    } else if (role === 'anchor') {
      score += (node.edges.length >= 5 ? 3.5 : 0) - Math.abs(fwdFrac - 0.45) * 12 + Math.min(5, Math.abs(latProj) * 0.55);
    } else if (role === 'lurker') {
      const sideSign = (match.round + bot.id) % 2 === 0 ? 1 : -1;
      score += Math.min(11, Math.max(-3, latProj * sideSign * 1.1)) - Math.abs(fwdFrac - 0.62) * 9;
    } else {
      // entry: pushes forward down a direct or slightly off-center lane
      score += (1 - Math.abs(fwdFrac - 0.65)) * 8 - Math.abs(latProj) * 0.4;
    }

    // Prefer nodes that actually make progress toward engagement range without crowding squadmates.
    score -= distToEnemy * 0.06;
    for (const c of claimed) {
      const cd = horizontalDistance(node, c);
      if (cd < 7.5) score -= (7.5 - cd) * 2.4;
    }

    if (score > bestScore) {
      bestScore = score;
      best = node;
    }
  }
  return best;
}

function crowdedAt(match, bot, point, minDistance = BOT_MIN_SEPARATION) {
  for (const other of [match.player, ...match.bots]) {
    if (other === bot || other.health <= 0 || Math.abs(other.y - point.y) > BOT_HEIGHT) continue;
    if (horizontalDistance(point, other) < minDistance) return true;
  }
  return false;
}

function updateBotElevation(bot, targetY) {
  const dy = targetY - bot.y;
  if (dy > 0) {
    // Climb steps immediately enough that feet never sink into risers on stairs.
    bot.y += Math.min(0.24, dy);
  } else if (dy < 0) {
    bot.y += Math.max(-0.14, dy);
  }
}

/**
 * Guarantees a bot can never remain trapped inside a wall, pillar, or invalid floor void:
 * if its current position fails standing clearance, smoothly ejects it onto the closest clear floor or nav node.
 */
function depenetrateBot(match, bot) {
  const floorY = match.nav.canStand(bot.x, bot.z, bot.y);
  if (floorY !== null) {
    if (Math.abs(floorY - bot.y) > 0.02 && Math.abs(floorY - bot.y) <= BOT_STEP_HEIGHT) {
      updateBotElevation(bot, floorY);
    }
    return false;
  }
  const clear = match.nav.findNearestClear(bot.x, bot.z, bot.y);
  if (clear) {
    bot.x = clear.x;
    bot.y = clear.y;
    bot.z = clear.z;
    bot.path = [];
    bot.planAt = match.tick;
    bot.stuckTicks = 0;
    bot.progressX = clear.x;
    bot.progressZ = clear.z;
    bot.progressTick = match.tick;
    return true;
  }
  const fallbackNode = nearestWalkableNode(match.nav, bot, { requireTravel: false });
  if (fallbackNode) {
    bot.x = fallbackNode.x;
    bot.y = fallbackNode.y;
    bot.z = fallbackNode.z;
    bot.path = [];
    bot.planAt = match.tick;
    bot.stuckTicks = 0;
    bot.progressX = fallbackNode.x;
    bot.progressZ = fallbackNode.z;
    bot.progressTick = match.tick;
    return true;
  }
  return false;
}

function resolveBotOverlaps(match) {
  const living = match.bots.filter(bot => bot.alive);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < living.length; i += 1) {
      const a = living[i];
      // Keep bots out of the player's body without moving the player or pushing the bot into a wall.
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
          const steppedA = match.nav.tryStep(a, (dx / dist) * push, (dz / dist) * push, true);
          if (steppedA) {
            a.x = steppedA.x;
            a.z = steppedA.z;
            updateBotElevation(a, steppedA.y);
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
        const steppedA = match.nav.tryStep(a, -nx * overlap, -nz * overlap, false);
        const steppedB = match.nav.tryStep(b, nx * overlap, nz * overlap, false);
        if (steppedA) { a.x = steppedA.x; a.z = steppedA.z; updateBotElevation(a, steppedA.y); }
        if (steppedB) { b.x = steppedB.x; b.z = steppedB.z; updateBotElevation(b, steppedB.y); }
        // If one bot is pinned against a wall, push the other bot the full remaining overlap (never into a wall).
        if (steppedA && !steppedB) {
          const extraA = match.nav.tryStep(a, -nx * overlap, -nz * overlap, true);
          if (extraA) { a.x = extraA.x; a.z = extraA.z; updateBotElevation(a, extraA.y); }
        } else if (steppedB && !steppedA) {
          const extraB = match.nav.tryStep(b, nx * overlap, nz * overlap, true);
          if (extraB) { b.x = extraB.x; b.z = extraB.z; updateBotElevation(b, extraB.y); }
        }
      }
    }
  }
}

function botMove(match, bot, target) {
  const prevX = bot.x;
  const prevZ = bot.z;
  const siteSpot = bot.team === 1 ? bot.siteSpot : null;

  // Staggered opening beat so bots don't all sprint out of spawn in lockstep on tick 1.
  if (match.tick < (bot.startDelayTicks ?? 0)) {
    const lookGoal = siteSpot ?? target;
    const idleLookYaw = Math.atan2(bot.x - lookGoal.x, bot.z - lookGoal.z);
    const sweep = Math.sin(match.tick * 0.025 + bot.scanPhase) * 0.22;
    bot.yaw += Math.max(-0.035, Math.min(0.035, angleDelta(idleLookYaw + sweep, bot.yaw)));
    bot.yaw = angleDelta(bot.yaw, 0);
    return;
  }

  // Site setup hold: once arrived on the chosen bomb site, hold crossfire angles and make
  // subtle periodic micro-repositions on site instead of wandering across the map.
  if (siteSpot) {
    const distToSpot = horizontalDistance(bot, siteSpot);
    const dyToSpot = Math.abs((siteSpot.y ?? bot.y) - bot.y);
    if (!bot.siteArrived && distToSpot <= 1.25 && dyToSpot <= 1.15) {
      bot.siteArrived = true;
      bot.path = [];
      bot.patrolGoal = null;
      bot.stuckTicks = 0;
      bot.siteShiftAt = match.tick + Math.round((7.0 + (bot.id % 5) * 1.4) * TICK_RATE);
    } else if (bot.siteArrived && distToSpot > 2.4) {
      // Combat strafing pushed us off our hold spot; walk back cleanly when clear.
      bot.siteArrived = false;
    }

    if (bot.siteArrived) {
      const recentAlert = bot.lastSeenPos && (match.tick - bot.lastSeenTick < TICK_RATE * 5.5);
      const baseYaw = recentAlert
        ? Math.atan2(bot.x - bot.lastSeenPos.x, bot.z - bot.lastSeenPos.z)
        : (bot.siteWatchYaw ?? Math.atan2(bot.x - target.x, bot.z - target.z));
      const sweepAmp = recentAlert ? 0.16 : 0.34;
      const sweep = Math.sin((match.tick * 0.024) + bot.scanPhase) * sweepAmp;
      bot.yaw += Math.max(-0.042, Math.min(0.042, angleDelta(baseYaw + sweep, bot.yaw)));
      bot.yaw = angleDelta(bot.yaw, 0);
      bot.pitch += Math.max(-0.02, Math.min(0.02, -bot.pitch));
      bot.progressX = bot.x;
      bot.progressZ = bot.z;
      bot.progressTick = match.tick;
      bot.stuckTicks = 0;

      if (!recentAlert && match.tick >= (bot.siteShiftAt ?? 0)) {
        const shifted = pickSiteMicroShift(match, bot);
        bot.siteShiftAt = match.tick + Math.round((8.0 + ((bot.id * 3 + match.round) % 5) * 1.5) * TICK_RATE);
        if (shifted) {
          bot.siteSpot = shifted;
          bot.siteArrived = false;
          bot.path = [];
          bot.planAt = match.tick;
        }
      }
      return;
    }
  }

  // Tactical angle hold (roam mode): pause briefly at a lane position and check corners smoothly before rotating.
  if (!siteSpot && match.tick < (bot.holdUntil ?? 0)) {
    const threat = bot.lastSeenPos ?? target;
    const baseYaw = threat ? Math.atan2(bot.x - threat.x, bot.z - threat.z) : bot.scanBaseYaw;
    const sweep = Math.sin((match.tick * 0.028) + bot.scanPhase) * 0.34;
    bot.yaw += Math.max(-0.036, Math.min(0.036, angleDelta(baseYaw + sweep, bot.yaw)));
    bot.yaw = angleDelta(bot.yaw, 0);
    bot.pitch += Math.max(-0.02, Math.min(0.02, -bot.pitch));
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    bot.progressTick = match.tick;
    return;
  }

  // Periodic anti-oscillation check: catch bots jittering back and forth in tight doorways/stairs.
  const progressAge = match.tick - bot.progressTick;
  if (progressAge > 160) {
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    bot.progressTick = match.tick;
  } else if (progressAge >= 128) {
    if (Math.hypot(bot.x - bot.progressX, bot.z - bot.progressZ) < 0.45) {
      bot.stuckTicks = Math.max(bot.stuckTicks, 32);
    }
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    bot.progressTick = match.tick;
  }

  if (bot.stuckTicks >= 30) {
    pickPatrolTarget(match, bot, null);
    bot.tacticalGoal = null;
    bot.patrolUntil = match.tick + (siteSpot ? 192 : 280);
    bot.path = [];
    bot.planAt = match.tick;
  }

  if (bot.patrolGoal && (horizontalDistance(bot, bot.patrolGoal) <= 1.2 || match.tick >= (bot.patrolUntil ?? Infinity))) {
    bot.patrolGoal = null;
  }

  // Expire or complete current tactical lane waypoint (roam mode) -> brief natural angle hold.
  if (!siteSpot && bot.tacticalGoal) {
    const arrived = horizontalDistance(bot, bot.tacticalGoal) <= 1.35 && Math.abs((bot.tacticalGoal.y ?? bot.y) - bot.y) < 1.1;
    if (arrived || match.tick >= (bot.tacticalUntil ?? 0)) {
      bot.tacticalGoal = null;
      bot.path = [];
      bot.planAt = match.tick;
      if (arrived && horizontalDistance(bot, target) > 5.5) {
        const holdSec = bot.role === 'anchor' ? 2.1 : bot.role === 'lurker' ? 1.55 : bot.role === 'entry' ? 0.55 : 1.05;
        bot.holdUntil = match.tick + Math.round(holdSec * TICK_RATE);
        bot.scanBaseYaw = Math.atan2(bot.x - target.x, bot.z - target.z);
        return;
      }
    }
  }

  if (match.tick >= bot.planAt || !bot.path.length) {
    let goal;
    if (siteSpot) {
      goal = bot.patrolGoal ?? siteSpot;
    } else {
      // Choose a spread tactical lane waypoint when far from the enemy so bots naturally fan out across lanes.
      const recentSight = bot.lastSeenPos && (match.tick - bot.lastSeenTick < TICK_RATE * 4);
      if (!bot.patrolGoal && !bot.tacticalGoal && !recentSight && horizontalDistance(bot, target) > 8.5 &&
          match.tick >= (bot.tacticalUntil ?? 0)) {
        const laneWp = pickTacticalWaypoint(match, bot, target);
        if (laneWp) {
          bot.tacticalGoal = laneWp;
          const roamSec = bot.role === 'anchor' ? 4.5 : bot.role === 'lurker' ? 5.2 : 3.6;
          bot.tacticalUntil = match.tick + Math.round(roamSec * TICK_RATE);
        }
      }
      goal = bot.patrolGoal ?? bot.tacticalGoal ?? (recentSight ? bot.lastSeenPos : target);
    }
    const avoid = squadAvoidPoints(match, bot);
    bot.path = goal ? route(match.nav, bot, goal, avoid) : [];
    if (!bot.path.length && match.nav.nodes.length) {
      const patrol = pickPatrolTarget(match, bot, null);
      bot.patrolUntil = match.tick + 220;
      if (patrol) bot.path = route(match.nav, bot, patrol, avoid);
    }
    bot.planAt = match.tick + 78 + bot.id * 9;
  }

  while (bot.path.length > 0) {
    const wp = bot.path[0];
    const threshold = bot.path.length > 1 ? 0.42 : 0.24;
    if (horizontalDistance(bot, wp) < threshold && Math.abs((wp.y ?? bot.y) - bot.y) < 0.9) {
      bot.path.shift();
    } else {
      break;
    }
  }
  const point = bot.path[0];
  if (!point) {
    bot.patrolGoal = null;
    bot.tacticalGoal = null;
    bot.stuckTicks += 1;
    return;
  }

  const distance = horizontalDistance(bot, point);
  const moveSpeed = bot.moveSpeed ?? (4.6 + (bot.id % 3) * 0.25);
  const stepLen = Math.min(distance, moveSpeed * TICK);
  const baseDx = ((point.x - bot.x) / Math.max(1e-6, distance)) * stepLen;
  const baseDz = ((point.z - bot.z) / Math.max(1e-6, distance)) * stepLen;

  let adjDx = baseDx;
  let adjDz = baseDz;
  for (const other of [match.player, ...match.bots]) {
    if (other === bot || other.health <= 0 || Math.abs(other.y - bot.y) > BOT_HEIGHT) continue;
    let dx = (bot.x + adjDx) - other.x;
    let dz = (bot.z + adjDz) - other.z;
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
      adjDx += nx * overlap;
      adjDz += nz * overlap;
    } else {
      // Smooth steering cushion before contact so squadmates fan out naturally around each other.
      const factor = (BOT_AVOID_RADIUS - separation) / (BOT_AVOID_RADIUS - BOT_MIN_SEPARATION);
      const side = bot.id % 2 === 0 ? 1 : -1;
      const steer = factor * moveSpeed * TICK * 0.72;
      adjDx += (nx * 0.55 - nz * side * 0.85) * steer;
      adjDz += (nz * 0.55 + nx * side * 0.85) * steer;
    }
  }

  let destination = null;
  const steppedAdj = match.nav.tryStep(bot, adjDx, adjDz, true);
  if (steppedAdj && !crowdedAt(match, bot, steppedAdj, BOT_MIN_SEPARATION * 0.94)) {
    destination = steppedAdj;
  } else {
    const steppedBase = match.nav.tryStep(bot, baseDx, baseDz, true);
    if (steppedBase && !crowdedAt(match, bot, steppedBase, BOT_MIN_SEPARATION * 0.96)) {
      destination = steppedBase;
    } else if (!steppedAdj && !steppedBase) {
      // Direct + wall-slide both failed: trigger quick replan so bot routes cleanly around the obstacle.
      bot.planAt = Math.min(bot.planAt, match.tick + 12);
      bot.path = [];
      bot.stuckTicks += 6;
      return;
    }
  }

  // Look 2 waypoints ahead along the path so bots check corners smoothly instead of snapping grid-to-grid.
  const lookTarget = bot.path[Math.min(2, bot.path.length - 1)] ?? point;
  face(bot, lookTarget.x, (lookTarget.y ?? bot.y) + 1.62, lookTarget.z, 0.044);

  if (destination) {
    bot.x = destination.x;
    bot.z = destination.z;
    updateBotElevation(bot, destination.y);
  }

  if (Math.hypot(bot.x - prevX, bot.z - prevZ) < 0.002) bot.stuckTicks += 1;
  else bot.stuckTicks = 0;
}

function botCombatStrafe(match, bot, enemy) {
  // Valorant-style counter-strafe: burst 2-3 shots while stationary, then micro-strafe between bursts.
  const bursting = bot.burstShots > 0 && bot.burstShots < 3;
  if (bursting) return;

  // Fan out laterally away from any nearby squadmate so enemies form a natural crossfire instead of stacking.
  let forcedDir = 0;
  for (const mate of match.bots) {
    if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
    const dist = horizontalDistance(bot, mate);
    if (dist < BOT_COMBAT_SPREAD) {
      const rightX = Math.cos(bot.yaw);
      const rightZ = -Math.sin(bot.yaw);
      const sideDot = (mate.x - bot.x) * rightX + (mate.z - bot.z) * rightZ;
      forcedDir = sideDot >= 0 ? -1 : 1;
      break;
    }
  }
  if (forcedDir !== 0) {
    bot.strafeDir = forcedDir;
  } else if (match.tick >= bot.strafeUntil) {
    bot.strafeDir = -bot.strafeDir;
    bot.strafeUntil = match.tick + 28 + ((bot.id * 13 + match.tick) % 40);
  }
  const perpX = Math.cos(bot.yaw) * bot.strafeDir;
  const perpZ = -Math.sin(bot.yaw) * bot.strafeDir;
  const strafeStep = (forcedDir !== 0 ? 2.65 : 2.15) * TICK;
  const stepped = match.nav.tryStep(bot, perpX * strafeStep, perpZ * strafeStep, false);
  // Keep comfortable engagement distance, stay strictly on walkable floor / out of walls, and avoid crowding.
  if (stepped && horizontalDistance(stepped, enemy) > 2.6 && !crowdedAt(match, bot, stepped, BOT_MIN_SEPARATION)) {
    bot.x = stepped.x;
    bot.z = stepped.z;
    updateBotElevation(bot, stepped.y);
  } else {
    bot.strafeDir = -bot.strafeDir;
  }
}

function botStep(match, bot, enemies) {
  if (!bot.alive) return;
  depenetrateBot(match, bot);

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
  bot.holdUntil = 0;
  bot.tacticalGoal = null;
  bot.lastSeenPos = { x: enemy.x, y: enemy.y, z: enemy.z };
  bot.lastSeenTick = match.tick;
  if (bot.team === 1 && bot.siteSpot) alertSiteSquad(match, bot, enemy);
  bot.stuckTicks = 0;
  bot.progressX = bot.x;
  bot.progressZ = bot.z;
  bot.progressTick = match.tick;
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
  match.lastKill = null;
  for (const bot of match.bots) {
    bot.shot = false;
    if (!bot.alive) bot.deathAge = Math.min(BOT_FALL_SECONDS, (bot.deathAge ?? BOT_FALL_SECONDS) + TICK);
  }
}

export function stepMatch(match, player, input = {}, options = {}) {
  match.shot = null;
  match.shotSecondary = false;
  advanceBotEffects(match);
  if (options?.playerInvulnerable) {
    match.playerInvulnerable = true;
    match.health = 100;
  }

  Object.assign(match.player, player, { health: match.health, team: 0 });
  match.tick += 1;
  const weapon = updateWeapon(match, input, match.health > 0 && input.canAttack !== false);
  match.grenadeThrown = weapon?.category === 'Grenade';
  if (weapon && weapon.category !== 'Grenade') {
    match.shot = shootWeapon(match, weapon, match.shotSecondary, options?.aimAssist);
    if (match.shot.hit && match.activeSite) {
      const victim = match.bots.find(b => b.id === match.shot.victimId);
      if (victim) alertSiteSquad(match, victim, match.player);
    }
  }
  if (match.phase !== 'playing') return;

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
  if (teamSize[0] === 0 || teamSize[1] === 0) {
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

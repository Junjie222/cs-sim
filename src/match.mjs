import { TICK, TICK_RATE } from './movement.mjs';
import prepared from './prepared-catalog.cjs';

export const FIREFLY_SLOT = 12;
export const OPERATOR_SLOT = 16;
export const KESTREL_SLOT = 17;
export const MAX_PRACTICE_BOTS = 9;

export const WEAPONS = Object.freeze([
  { name: 'Vandal', category: 'Rifle', magazine: 25, reserve: 75,
    damage: 28, range: 80, interval: 0.125, reload: 1.65, equip: 0.65, ready: 1, automatic: true },
  { name: 'Sheriff', category: 'Pistol', magazine: 6, reserve: 24,
    damage: 34, range: 45, interval: 0.23, reload: 1.2, equip: 0.5, automatic: false },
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
    damage: 23, range: 40, interval: 0.15, reload: 1.5, automatic: false },
  { name: 'Spectre', category: 'SMG', magazine: 30, reserve: 90,
    damage: 20, range: 37, interval: 0.075, reload: 2.2, automatic: true },
  { name: 'Operator', category: 'Sniper', magazine: 5, reserve: 10,
    damage: 150, range: 140, interval: 1 / 0.6, reload: 4.5, ready: 1.5, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  { name: 'Kestrel Bolt', category: 'Sniper', magazine: 5, reserve: 20,
    damage: 115, range: 140, interval: 1.46, reload: 3.55, ready: 1.25, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  ...prepared.addedFirearms.map(({ name, category, magazine, reserve, damage, rate, reload, ready, automatic = false,
    pellets, spread, zoom, unzoomOnShot }) => ({ name, category, magazine, reserve, damage, interval: 1 / rate, reload, ready,
    automatic, pellets, spread, zoom, unzoomOnShot, range: pellets ? 18 : category === 'Pistol' ? 45 : 140 })),
].map(Object.freeze));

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
const BOT_VIEW = 31;
const BOT_RADIUS = 0.3;
const BOT_HEIGHT = 1.75;
const NAV_STEP = 1.6;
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

function traceWorld(world, origin, vector, maxDistance) {
  let distance = maxDistance;
  for (const solid of world) distance = Math.min(distance, intersect(origin, vector, solid, distance));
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
    // Query successive short sections so the first wall stops the trace, even
    // when the collision grid contains the entire map.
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
  } else distance = traceWorld(match.world, from, vector, range);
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
    target.health = Math.max(0, target.health - damage);
    if (target === match.player) match.health = target.health;
    else target.alive = target.health > 0;
    if (actor === match.player && target.health === 0) match.playerKills += 1;
  }
  return { from, to: pointAt(from, vector, distance), hit, impact: distance < range };
}

export function shotAim(pose, loadout) {
  if (WEAPONS[loadout.weapon].melee) return pose;
  const { shotCount, burst } = loadout.inventory[loadout.weapon];
  const scoped = Boolean(pose.scopeLevel || pose.scoped);
  const motion = Math.min(1, Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / 6.25);
  const spread = usesScope(loadout.weapon) && WEAPONS[loadout.weapon].category === 'Sniper'
    ? scoped && operatorSteady(pose) ? 0 : (scoped ? 0.014 : 0.065) + motion * 0.033 + (pose.grounded === false ? 0.065 : 0)
    : (scoped ? 0.001 : 0.002) + Math.min(0.022, Math.max(0, burst - 1) * 0.0025) + motion * 0.009;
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

function createNavigation(map, world) {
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

  return { nodes, travel };
}

function floorArea([min, max]) {
  return (max[0] - min[0]) * (max[2] - min[2]);
}

function route(nav, from, target) {
  if (nav.travel(from, target)) return [target];
  let start;
  let nearestDistance = Infinity;
  for (const node of nav.nodes) {
    const distance = horizontalDistance(from, node);
    if (distance >= nearestDistance || !nav.travel(from, node)) continue;
    start = node;
    nearestDistance = distance;
  }
  if (!start) return [];

  const queue = [start];
  const parents = new Int32Array(nav.nodes.length).fill(-1);
  parents[start.index] = start.index;
  let best = start;
  let bestDistance = horizontalDistance(start, target);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const node = queue[cursor];
    const distance = horizontalDistance(node, target);
    if (distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
    if (distance <= NAV_STEP && nav.travel(node, target)) {
      best = node;
      break;
    }
    for (const edge of node.edges) {
      if (parents[edge.index] !== -1) continue;
      parents[edge.index] = node.index;
      queue.push(edge);
    }
  }

  const path = nav.travel(best, target) ? [target] : [];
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
    target: null, targetSince: 0, fireAt: 0, planAt: id * 4, path: [],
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
  return Object.assign(loadout, { practice: true, map, bots: [], player: {}, health: 100, playerKills: 0, shotTrace: null });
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

export function stepPracticeRange(range, player, input, enemyFire) {
  Object.assign(range.player, player, { health: range.health, team: 0 });
  stepPracticeLoadout(range, { ...input, canAttack: input.canAttack !== false && range.health > 0 });
  range.shotTrace = range.shot && range.bots.length ? shootWeapon(range, WEAPONS[range.weapon], range.shotSecondary) : null;
  for (const bot of range.bots) {
    bot.shot = false;
    if (!bot.alive || range.health <= 0) continue;
    const distance = horizontalDistance(bot, range.player);
    if (distance > BOT_VIEW) continue;
    const height = range.player.y + (range.player.crouched ? 0.75 : 1.22);
    const alignment = face(bot, range.player.x, height, range.player.z);
    if (!enemyFire || alignment > 0.035 || range.tick < bot.fireAt) continue;
    bot.fireAt = range.tick + Math.ceil(0.28 * TICK_RATE);
    const ray = shoot(range, bot, bot.team, bot.yaw, bot.pitch, 22, Math.hypot(distance, height - (bot.y + 1.62)) + 0.4);
    bot.shot = ray.hit;
  }
}

export function createMatch(map) {
  if (map.matchSpawns?.[0]?.length !== 4 || map.matchSpawns?.[1]?.length !== 5) {
    throw new Error('A bot arena needs four allied and five enemy spawn points.');
  }
  const world = map.solids.map(boundsOf);
  const match = { map, world, nav: createNavigation(map, world), round: 0, score: [0, 0] };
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
      state.burst = loadout.tick - state.lastShot < 0.30 * TICK_RATE ? state.burst + 1 : 1;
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

function face(bot, x, y, z) {
  const yaw = Math.atan2(bot.x - x, bot.z - z);
  const pitch = Math.atan2(y - bot.y - 1.62, Math.hypot(bot.x - x, bot.z - z));
  bot.yaw += Math.max(-0.045, Math.min(0.045, angleDelta(yaw, bot.yaw)));
  bot.yaw = angleDelta(bot.yaw, 0);
  bot.pitch += Math.max(-0.035, Math.min(0.035, pitch - bot.pitch));
  return Math.abs(angleDelta(yaw, bot.yaw)) + Math.abs(pitch - bot.pitch);
}

function botMove(match, bot, target) {
  if (match.tick >= bot.planAt) {
    bot.path = route(match.nav, bot, target);
    bot.planAt = match.tick + 79 + bot.id * 3;
  }

  while (bot.path.length > 0 && horizontalDistance(bot, bot.path[0]) < 0.14) bot.path.shift();
  const point = bot.path[0];
  if (!point) return;
  const distance = horizontalDistance(bot, point);
  const scale = Math.min(distance, (3.2 + (bot.id % 3) * 0.15) * TICK) / distance;
  const next = { x: bot.x + (point.x - bot.x) * scale, z: bot.z + (point.z - bot.z) * scale };
  if (!match.nav.travel(bot, next)) {
    bot.planAt = match.tick + 18;
    bot.path = [];
    return;
  }
  face(bot, point.x, bot.y + 1.62, point.z);

  const adjusted = { ...next };
  for (const other of [match.player, ...match.bots]) {
    if (other === bot || other.health <= 0 || Math.abs(other.y - bot.y) > BOT_HEIGHT) continue;
    const separation = horizontalDistance(next, other);
    if (separation > 0.75 || separation < 0.01) continue;
    const push = (0.75 - separation) * TICK * 4 / separation;
    adjusted.x += (next.x - other.x) * push;
    adjusted.z += (next.z - other.z) * push;
  }
  const destination = match.nav.travel(bot, adjusted) ? adjusted : next;
  bot.x = destination.x;
  bot.z = destination.z;
}

function botStep(match, bot, enemies) {
  if (!bot.alive) return;
  const from = eyes(bot);
  const nearest = enemies.map(enemy => ({ enemy, distance: horizontalDistance(bot, enemy) })).sort((a, b) => a.distance - b.distance);
  let visible = null;
  for (const { enemy, distance } of nearest) {
    if (distance > BOT_VIEW) break;
    const height = enemy.y + (enemy.crouched ? 0.75 : 1.25);
    const vector = [enemy.x - from[0], height - from[1], enemy.z - from[2]];
    const clear = traceWorld(match.world, from, vector, 1) >= 1;
    const friendly = [match.player, ...match.bots].some(ally => ally !== bot && ally.team === bot.team && ally.health > 0
      && intersect(from, vector, actorBounds(ally), 1) < 1);
    if (clear && !friendly) {
      visible = { enemy, height };
      break;
    }
  }

  if (!visible) {
    bot.target = null;
    if (nearest.length > 0) botMove(match, bot, nearest[0].enemy);
    return;
  }

  if (bot.target !== visible.enemy) {
    bot.target = visible.enemy;
    bot.targetSince = match.tick;
  }
  const alignment = face(bot, visible.enemy.x, visible.height, visible.enemy.z);
  const reactionTicks = 42 + (bot.id * 17 + match.round * 7) % 55;
  if (alignment < 0.08 && match.tick >= bot.fireAt && match.tick >= bot.targetSince + reactionTicks) {
    const drift = (bot.id * 9 + match.tick) * 1.47;
    shoot(match, bot, bot.team, bot.yaw + Math.sin(drift) * 0.034, bot.pitch + Math.cos(drift) * 0.016, 16);
    bot.shot = true;
    bot.fireAt = match.tick + 35 + bot.id % 5 * 3;
  }
}

export function stepMatch(match, player, input = {}) {
  match.shot = null;
  match.shotSecondary = false;
  for (const bot of match.bots) bot.shot = false;
  if (match.phase !== 'playing') return;

  // Preserve the player reference so bots can measure reaction time against the same target.
  Object.assign(match.player, player, { health: match.health, team: 0 });
  match.tick += 1;
  const weapon = updateWeapon(match, input, match.health > 0 && input.canAttack !== false);
  if (weapon) match.shot = shootWeapon(match, weapon, match.shotSecondary);
  for (const bot of match.bots) {
    const enemies = [match.player, ...match.bots].filter(enemy => enemy.team !== bot.team && enemy.health > 0);
    botStep(match, bot, enemies);
  }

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

// Exercise the installed map's actual collision mesh without creating a window.
// Rendering and replay checks live in benchmark.mjs and map-smoke.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { buildBenchmarkTour } from '../../src/benchmark.mjs';
import { loadEmbeddedGlb, loadMapLocations } from '../../src/local-scene.mjs';
import { loadMapTraversal, stepLadder } from '../../src/map-traversal.mjs';
import { createMatch, MAP_SITES, selectCourseTeam, stepMatch } from '../../src/match.mjs';
import { deriveMeshCollision, resolveTeamSpawns } from '../../src/mesh-collision.mjs';
import { createPlayer, MOVEMENT_PRESETS, standingPosition, stepPlayer, TICK_RATE } from '../../src/movement.mjs';

const root = path.join(homedir(), 'Documents', 'cs-sim', 'maps', 'de_vertigo');
const id = 'local-vertigo';
const bytes = await readFile(path.join(root, 'scene.glb'));
const hash = createHash('sha256').update(bytes).digest('hex');
const layer = async name => new Blob([await readFile(path.join(root, name))]);
const locations = await loadMapLocations(await layer('source-sites/sites.json'), hash);
const traversal = await loadMapTraversal(await layer('source-traversal/traversal.json'), 'de_vertigo', hash);
assert.ok(locations.teams && traversal?.ladders?.length, 'matching team and traversal layers');

// Only vertex data is used here. Skip decoding the texture images in Node.
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
scene.updateMatrixWorld(true);
const sites = locations.sites ?? MAP_SITES[id];
const grid = deriveMeshCollision(scene, sites, locations.checkpoints, id);
const teamSpawns = resolveTeamSpawns(locations.teams, grid.nearbySolids);
assert.ok(teamSpawns, 'five clear spawns on both decks');
const course = { id, checkpoints: grid.checkpoints, nearbySolids: grid.nearbySolids, teamSpawns, sites, traversal };
const physics = MOVEMENT_PRESETS['csgo-kz'].physics;
const nearby = p => grid.nearbySolids(p.x, p.z, 1.2, p.y - 2.6, p.y + 3.6);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
for (const site of sites) {
  const point = grid.checkpoints.find(p => p.id === `site-${site.id}`);
  assert.equal(point?.name, site.name);
  assert.ok(distance(point, site) < 3 && Math.abs(point.y - site.y) < 0.5);
  assert.ok(standingPosition(point, nearby(point)), site.name);
}

const [ladder] = traversal.ladders;
const [x, y, z] = ladder.bottom;
const [nx, nz] = ladder.normal;
const climber = createPlayer({ x: x + nx * 1.2, y: y + 0.05, z: z + nz * 1.2, yaw: Math.atan2(nx, nz) });
let climbed = false;
for (let tick = 0; tick < 4 * TICK_RATE; tick++) {
  const input = { forward: tick > 25 ? 1 : 0, yaw: climber.yaw };
  if (stepLadder(climber, input, traversal.ladders, grid.nearbySolids)) climbed = true;
  else stepPlayer(climber, input, nearby(climber), { physics });
  if (climbed && climber.grounded && climber.y > y + 6) break;
}
assert.ok(climbed && climber.grounded && Math.abs(climber.y - ladder.landing[1]) < 0.2, 'upper landing');

const stalled = [];
for (const side of ['ct', 't']) {
  const map = selectCourseTeam(course, side);
  const match = createMatch(map, { includeAllies: false, targetSite: 'roam' });
  const tour = buildBenchmarkTour(match);
  for (const site of sites) {
    assert.ok(tour?.zones.some(zone => zone.includes(site.name)), site.name);
    const node = match.sites.find(point => point.id === site.id);
    assert.ok(node && Math.abs(node.y - site.y) < 0.5 && distance(node, site) < 3, site.name);
  }
  const start = match.bots.map(({ x, z }) => ({ x, z }));
  const player = createPlayer(map.spawn);
  for (let tick = 0; tick < 8 * TICK_RATE; tick++) {
    stepPlayer(player, { forward: tick > 32 && tick < 180 ? 1 : 0, yaw: map.spawn.yaw }, nearby(player), { physics });
    stepMatch(match, player, {}, { playerInvulnerable: true });
  }
  assert.ok(player.grounded && distance(player, map.spawn) > 2, side);
  assert.equal(match.bots.length, 5);
  const moved = match.bots.map((bot, i) => distance(bot, start[i]));
  assert.ok(moved.every(d => d > 0.5), `${side} bot travel ${moved}`);
  console.log(side, 'passed', tour.zones, 'bot travel in metres', moved.map(d => d.toFixed(1)));
  // Isolate navigation from combat. A bot holding a sightline during a fight
  // can legitimately pause before reaching its site.
  const observer = createPlayer({ ...map.spawn, x: map.spawn.x + 500 });
  for (const targetSite of ['a', 'b']) {
    const round = createMatch(map, { includeAllies: false, targetSite, navigationSource: match });
    const arrived = new Map();
    for (let tick = 1; tick <= 40 * TICK_RATE && arrived.size < 5; tick++) {
      stepMatch(round, observer, {}, { playerInvulnerable: true });
      for (const bot of round.bots) {
        if (arrived.has(bot.id) || !bot.siteArrived) continue;
        assert.ok(distance(bot, bot.siteSpot) < 1.5 && Math.abs(bot.y - bot.siteSpot.y) < 1.2);
        arrived.set(bot.id, tick / TICK_RATE);
      }
    }
    console.log(side, targetSite, 'arrivals', arrived.size, 'last arrival', Math.max(...arrived.values()));
    for (const bot of round.bots) {
      if (!arrived.has(bot.id)) stalled.push({ side, targetSite, id: bot.id, x: bot.x, y: bot.y, z: bot.z });
    }
  }
}
assert.deepEqual(stalled, [], 'bots stalled en route to their assigned site');

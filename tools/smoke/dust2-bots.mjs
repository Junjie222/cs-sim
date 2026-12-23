// Exercise the installed map's actual collision mesh without creating a window.
// Rendering and replay checks live in benchmark.mjs and map-smoke.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import { loadPlayerClips } from '../../src/player-clips.mjs';
import { loadEmbeddedGlb, loadMapLocations } from '../../src/local-scene.mjs';
import { loadMapTraversal } from '../../src/map-traversal.mjs';
import { createMatch, MAP_SITES, resetRound, selectCourseTeam, stepMatch } from '../../src/match.mjs';
import { deriveMeshCollision, resolveTeamSpawns } from '../../src/mesh-collision.mjs';
import { createPlayer, TICK_RATE } from '../../src/movement.mjs';

const root = path.join(homedir(), 'Documents', 'cs-sim', 'maps', 'de_dust2');
const id = 'local-dust2';
const bytes = await readFile(path.join(root, 'scene.glb'));
const hash = createHash('sha256').update(bytes).digest('hex');
const layer = async name => new Blob([await readFile(path.join(root, name))]);
const locations = await loadMapLocations(await layer('source-sites/sites.json'), hash);
const traversal = await loadMapTraversal(await layer('source-traversal/traversal.json'), 'de_dust2', hash);
assert.ok(locations.teams, 'matching team and traversal layers');

// Only vertex data is used here. Skip decoding the texture images in Node.
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
scene.updateMatrixWorld(true);
const sites = locations.sites ?? MAP_SITES[id];
const clips = await loadPlayerClips(await layer('source-clips/player.json'), 'de_dust2', hash);
assert.ok(clips);
const grid = deriveMeshCollision(scene, sites, locations.checkpoints, id, clips);
const teamSpawns = resolveTeamSpawns(locations.teams, grid.nearbySolids);
assert.ok(teamSpawns, 'clear team spawns');
const course = { id, checkpoints: grid.checkpoints, nearbySolids: grid.nearbySolids, teamSpawns, sites, traversal, nearbyPlayerSolids: clips.wrap(grid.nearbySolids) };
const stalled = [];
const seeds = Number(process.argv[2] ?? 12);
assert.ok(Number.isInteger(seeds) && seeds > 0);
for (const side of ['ct', 't']) {
  const map = selectCourseTeam(course, side);
  // Keep the player out of sight so bots never stop to fight.
  const observer = createPlayer({ ...map.spawn, x: map.spawn.x + 500 });
  for (const targetSite of ['b', 'a']) {
    for (let seed = 0; seed < seeds; seed++) {
      const round = createMatch(map, { includeAllies: false, targetSite, seed });
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) resetRound(round);
        assert.equal(round.activeSite.id, targetSite);
        assert.equal(round.bots.length, 5);
        const arrived = new Map();
        for (let tick = 1; tick <= 45 * TICK_RATE && arrived.size < 5; tick++) {
          stepMatch(round, observer, {}, { playerInvulnerable: true });
          for (const bot of round.bots) {
            if (arrived.has(bot.id) || !bot.siteArrived) continue;
            assert.ok(Math.hypot(bot.x - bot.siteSpot.x, bot.z - bot.siteSpot.z) < 1.5);
            assert.ok(Math.abs(bot.y - bot.siteSpot.y) < 1.2);
            arrived.set(bot.id, tick / TICK_RATE);
            if (tick > 40 * TICK_RATE) console.log('Late arrival', side, targetSite, seed, attempt, bot.id, tick / TICK_RATE);
          }
        }
        console.log(side, targetSite, seed, attempt, arrived.size, Math.max(...arrived.values()));
        for (const { id, x, y, z } of round.bots) {
          if (!arrived.has(id)) stalled.push({ side, targetSite, seed, attempt, id, x, y, z });
        }
      }
    }
  }
}
assert.deepEqual(stalled, [], 'bots failed to reach their assigned positions');

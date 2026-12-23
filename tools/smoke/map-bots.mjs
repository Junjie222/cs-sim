// Runs matches on an installed Counter-Strike map's own collision mesh, without a window, and reports whether the bots get
// from their spawns to every bomb site (or hostage / middle area) and hold it.
// usage: node tools/smoke/map-bots.mjs <map code> [seeds per site, default 3] [seconds, default 60]
// COLLISION_CACHE=<folder> keeps the map's collision grid there; later runs start from it, without the scene, in a few hundred MB.
// TRACE=1 also prints where each late bot was in its last seconds and which waypoint it was after.
// Exit code 1 when fewer than 95 of 100 bots arrive. Run it alone: it loads the whole map.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';

import { Group } from 'three';

import prepared from '../../src/prepared-catalog.cjs';
import { loadEmbeddedGlb, loadMapLocations } from '../../src/local-scene.mjs';
import { attachMapLocations } from '../../src/map-locations.mjs';
import { attachMapProps, prepareMapProps } from '../../src/map-props.mjs';
import { loadMapTraversal } from '../../src/map-traversal.mjs';
import { createMatch, MAP_SITES, selectCourseTeam, stepMatch } from '../../src/match.mjs';
import { COLLISION_CACHE_VERSION, deriveMeshCollision, resolveTeamSpawns, restoreMeshCollision } from '../../src/mesh-collision.mjs';
import { createPlayer, TICK_RATE } from '../../src/movement.mjs';
import { loadPlayerClips } from '../../src/player-clips.mjs';

const [code, seedText = '3', secondText = '60'] = process.argv.slice(2);
const definition = prepared.standardMaps.find(map => map.code === code);
if (!definition) throw new Error('usage: node tools/smoke/map-bots.mjs <map code> [seeds] [seconds]');
const seeds = Number(seedText), limit = Number(secondText) * TICK_RATE;
const root = path.join(homedir(), 'Documents', 'cs-sim', 'maps', code);
const sceneBytes = () => readFile(path.join(root, 'scene.glb'));
const cacheFolder = process.env.COLLISION_CACHE;
// The pack's manifest names its scene's hash; without a cache the scene is read and hashed itself.
const hash = cacheFolder ? JSON.parse(await readFile(path.join(root, 'map-manifest.json'), 'utf8')).scene.sha256
  : createHash('sha256').update(await sceneBytes()).digest('hex');
const layer = name => readFile(path.join(root, name)).then(data => new Blob([data]), () => undefined);
const locations = await loadMapLocations(await layer('source-sites/sites.json'), hash);
const traversal = await loadMapTraversal(await layer('source-traversal/traversal.json'), code, hash).catch(() => undefined);
const clips = await loadPlayerClips(await layer('source-clips/player.json'), code, hash).catch(() => undefined);
// What breaks in the map stands in the bots' way as it does in a match: whole.
const propsText = await readFile(path.join(root, 'source-props/props.json'), 'utf8').catch(() => null);
let props = propsText && { definitions: JSON.parse(propsText).props, models: new Map() };
const sites = locations.sites ?? locations.objectives ?? MAP_SITES[definition.id];

async function deriveGrid() {
  // Only vertex data is used here. Skip decoding the texture images in Node.
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  const bytes = await sceneBytes();
  const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  scene.updateMatrixWorld(true);
  if (props) props = await prepareMapProps([new File([propsText], 'props.json')], code, hash, scene);
  return deriveMeshCollision(scene, sites, locations.checkpoints, definition.id, clips);
}
const cacheFile = cacheFolder && path.join(cacheFolder, `${code}-${hash.slice(0, 12)}-${createHash('sha256').update(JSON.stringify([sites, locations.checkpoints, ...(propsText ? [propsText] : [])])).digest('hex').slice(0, 8)}-v${COLLISION_CACHE_VERSION}.bin`);
let grid = cacheFile && restoreMeshCollision(await readFile(cacheFile).then(data => v8.deserialize(data), () => null));
if (!grid) {
  grid = await deriveGrid();
  if (cacheFile) {
    await mkdir(cacheFolder, { recursive: true });
    await writeFile(cacheFile, v8.serialize(grid.cacheData));
  }
}
attachMapProps(grid, new Group(), props);
const solids = clips ? clips.wrap(grid.nearbySolids) : grid.nearbySolids;
const teamSpawns = resolveTeamSpawns(locations.teams, solids);
const course = attachMapLocations({ id: definition.id, spawn: grid.spawn, checkpoints: grid.checkpoints, matchSpawns: grid.matchSpawns,
  nearbySolids: grid.nearbySolids, ...(teamSpawns && { teamSpawns }), traversal, ...(clips && { nearbyPlayerSolids: solids }) }, locations);

const tenths = (...values) => values.map(value => Math.round((value ?? NaN) * 10) / 10);
const report = { code, sites: sites?.map(site => `${site.id}: ${site.name}`) ?? [], teamSpawns: teamSpawns ? [teamSpawns.t.length, teamSpawns.ct.length] : null, runs: [] };
let bots = 0, arrivals = 0;
for (const side of teamSpawns ? ['ct', 't'] : ['t']) {
  const map = teamSpawns ? selectCourseTeam(course, side) : course;
  // Keep the player out of sight so bots never stop to fight.
  const observer = createPlayer({ ...map.spawn, x: map.spawn.x + 900 });
  const first = createMatch(map, { includeAllies: false });
  report.nav ??= first.nav.nodes.length;
  for (const site of first.sites.length ? first.sites : [null]) {
    const run = { side, site: site ? `${site.id} ${site.name}` : 'roam', bots: 0, arrived: 0, slowest: 0, stalled: [] };
    for (let seed = 0; seed < seeds; seed++) {
      const round = createMatch(map, { includeAllies: false, targetSite: site?.id ?? 'roam', seed });
      const starts = new Map(round.bots.map(bot => [bot.id, { x: bot.x, y: bot.y, z: bot.z }]));
      const arrived = new Map(), trail = new Map(round.bots.map(bot => [bot.id, []]));
      for (let tick = 1; tick <= limit && arrived.size < round.bots.length; tick++) {
        stepMatch(round, observer, {}, { playerInvulnerable: true });
        for (const bot of round.bots) {
          if (arrived.has(bot.id)) continue;
          if (process.env.TRACE && tick % 48 === bot.id && tick > limit / 2) {
            const next = bot.path[0], last = trail.get(bot.id);
            last.push([...tenths(bot.x, bot.y, bot.z), '>', ...tenths(next?.x, next?.y, next?.z), bot.path.length, bot.stuckTicks, bot.patrolGoal ? 'patrol' : 'site'].join(' '));
            if (last.length > 24) last.shift();
          }
          const start = starts.get(bot.id);
          // Without a site, getting well away from the spawn counts.
          if (site ? bot.siteArrived : Math.hypot(bot.x - start.x, bot.z - start.z) > 15) arrived.set(bot.id, tick / TICK_RATE);
        }
      }
      run.bots += round.bots.length;
      run.arrived += arrived.size;
      run.slowest = Math.max(run.slowest, ...arrived.values());
      for (const bot of round.bots) {
        if (!arrived.has(bot.id)) run.stalled.push([seed, bot.id, ...[bot.x, bot.y, bot.z, bot.siteSpot?.x, bot.siteSpot?.y, bot.siteSpot?.z].map(value => Math.round((value ?? 0) * 10) / 10)]);
        if (process.env.TRACE && !arrived.has(bot.id)) console.log(`  seed ${seed} bot ${bot.id}\n    ${trail.get(bot.id).join('\n    ')}`);
      }
    }
    bots += run.bots;
    arrivals += run.arrived;
    report.runs.push(run);
    console.log(JSON.stringify(run));
  }
}
console.log(JSON.stringify({ ...report, runs: undefined, bots, arrivals }));
if (!bots || arrivals < bots * 0.95) process.exitCode = 1;

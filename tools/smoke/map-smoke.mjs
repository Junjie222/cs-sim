// Opens a synthetic take at a T spawn of each installed CS2 map in the off-screen smoke window (see
// app-session.mjs) and captures the spawn view, an overview from the free camera and the night look.
// Takes avoid the Play button, which would ask for pointer lock.
// usage: node tools/smoke/map-smoke.mjs <output dir> [map id ...]   (default: every CS2 map that is installed)
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const require = createRequire(import.meta.url);
const prepared = require('../../src/prepared-catalog.cjs');
const [outRoot, ...requested] = process.argv.slice(2);
if (!outRoot) throw new Error('usage: node tools/smoke/map-smoke.mjs <output dir> [map id ...]');
const packs = path.join(os.homedir(), 'Documents', 'cs-sim', 'maps');
const EYE_HEIGHT = 1.6256;
const TICK_RATE = 128;

async function spawnFor(code) {
  const sites = JSON.parse(await fs.readFile(path.join(packs, code, 'source-sites', 'sites.json'), 'utf8'));
  const spawn = sites.teams?.t?.[0] ?? sites.teams?.ct?.[0];
  if (!spawn) throw new Error(`${code} has no spawns`);
  return spawn;
}

// Three seconds standing on the spawn while turning once around.
function takeFor(mapId, spawn) {
  const frames = [];
  const count = 3 * TICK_RATE + 1;
  for (let tick = 0; tick < count; tick++) {
    frames.push({
      x: spawn.x, y: spawn.y, z: spawn.z, vx: 0, vy: 0, vz: 0,
      yaw: spawn.yaw + 2 * Math.PI * tick / (count - 1), pitch: -0.05,
      grounded: true, crouched: false, eyeY: spawn.y + EYE_HEIGHT, stanceBlend: 0,
      weapon: 0, health: 100, shot: false, reloading: false,
    });
  }
  return { format: 'valorant-source-replay', version: 1, mapId, checkpointId: 'spawn', tickRate: TICK_RATE, team: 't', frames, events: [] };
}

const installed = [];
for (const map of prepared.maps.filter(row => row.external)) {
  if (requested.length && !requested.includes(map.id)) continue;
  try {
    await fs.access(path.join(packs, map.code, 'map-manifest.json'));
    installed.push(map);
  } catch { /* not installed */ }
}

const summary = [];
for (const map of installed) {
  const outDir = path.resolve(outRoot, map.code);
  const results = { map: map.id };
  let app;
  try {
    const takePath = path.join(path.resolve(outRoot), `${map.code}-take.json`);
    await fs.mkdir(path.dirname(takePath), { recursive: true });
    await fs.writeFile(takePath, JSON.stringify(takeFor(map.id, await spawnFor(map.code))));
    app = await launchApp(outDir);
    results.bootMs = await app.waitForMenu();
    results.openMs = await app.openTake(takePath);
    await sleep(2500);
    await app.shot('01-spawn');
    await app.setValue('seek', 1.5, 'input');
    await sleep(800);
    await app.shot('02-spawn-turned');
    // Free camera: well above the rooftops and back, looking down over the area around spawn.
    await app.tap('Digit2');
    await app.setValue('cam-speed', 20, 'input');
    await app.tap('KeyE', 1000);
    await app.tap('KeyS', 600);
    await app.drag(0, 19, 10);
    await sleep(600);
    await app.shot('03-overview');
    await app.setValue('look-preset', 'night');
    await sleep(800);
    await app.shot('04-night');
    results.status = await app.evaluate(`document.getElementById('status').textContent`);
  } catch (error) {
    results.error = error.message;
    if (app) {
      results.statuses = await app.statuses();
      await app.shot('zz-failure').catch(() => {});
    }
  } finally {
    if (app) {
      results.consoleErrors = app.consoleErrors.slice(0, 20);
      await app.close();
    }
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
    summary.push(results);
    console.log(JSON.stringify(results));
  }
}
if (!installed.length) console.log('No CS2 map packs are installed.');
await fs.writeFile(path.join(outRoot, 'summary.json'), JSON.stringify(summary, null, 2));

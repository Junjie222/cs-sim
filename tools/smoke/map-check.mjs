// Loads installed Counter-Strike maps in the off-screen smoke window, one app run per map, and checks that a match works on
// each: the player stands at a spawn, the enemy bots spawn and walk to a site or hostage / middle area, and the page logs no
// errors. Takes a picture from the spawn and one of the site.
// usage: node tools/smoke/map-check.mjs <output folder> <map code> [<map code> ...]     Run after npm run build.
// Writes <map code>.png (spawn, with the HUD), <map code>-site.png and <map code>.json, and prints one line per map.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const require = createRequire(import.meta.url);
const { standardMaps } = require('../../src/prepared-catalog.cjs');
const [outArg, ...codes] = process.argv.slice(2);
if (!codes.length) throw new Error('usage: node tools/smoke/map-check.mjs <output folder> <map code> ...');
const outDir = path.resolve(outArg);
await fs.mkdir(outDir, { recursive: true });

// Runs in the page: the state of the match, and a view of the active site from eye height a few metres away.
function look() {
  const perf = window.__strafePerf();
  const { course, nav } = perf.mapSweep();
  const { info } = perf.renderer;
  return { map: perf.map, sites: course.sites?.map(site => site.name) ?? [], objectives: course.objectives?.map(site => site.name) ?? [], active: perf.site,
    teamSpawns: course.teamSpawns ? [course.teamSpawns.t.length, course.teamSpawns.ct.length] : null, checkpoints: course.checkpoints.map(point => point.name),
    ladders: course.traversal?.ladders?.length ?? 0, places: Boolean(course.placeAt), nav: nav?.nodes.length ?? 0,
    calls: info.render.calls, triangles: info.render.triangles, bots: perf.bots?.length ?? 0 };
}
function siteView() {
  const { course, nav, render, sites } = window.__strafePerf().mapSweep();
  const site = sites[0] ?? course.objectives?.[0];
  if (!site || !nav) return false;
  const flat = node => Math.hypot(node.x - site.x, node.z - site.z);
  const spot = nav.nodes.filter(node => flat(node) > 7 && flat(node) < 16 && Math.abs(node.y - site.y) < 2.5 && node.edges.length > 3)
    .sort((a, b) => b.edges.length - a.edges.length || flat(b) - flat(a))[0];
  if (!spot) return false;
  const yaw = Math.atan2(spot.x - site.x, spot.z - site.z);
  for (let pass = 0; pass < 3; pass++) render({ x: spot.x, y: spot.y, z: spot.z, eyeY: spot.y + 1.63, yaw, pitch: -0.08, grounded: true });
  return window.__strafePerf().renderer.domElement.toDataURL('image/png').split(',')[1];
}

for (const code of codes) {
  const row = standardMaps.find(map => map.code === code);
  const app = await launchApp(path.join(outDir, 'session'), { size: '1280x720', benchmark: true });
  const report = { code };
  try {
    await app.waitForMenu();
    await app.setValue('map-choice', row.id);
    if (await app.evaluate(`document.getElementById('map-choice').value`) !== row.id) throw new Error('The lobby does not offer this map.');
    await app.setValue('lobby-mode', row.solo ? 'practice' : 'match');
    const started = Date.now();
    await app.evaluate(`document.getElementById('play-haven').click(), true`);
    await app.waitFor(`document.body.classList.contains('screen-live') || !document.getElementById('lobby-problem').hidden`, 420_000, 'the map');
    if (!await app.evaluate(`document.body.classList.contains('screen-live')`)) {
      throw new Error(await app.evaluate(`document.getElementById('lobby-problem').innerText.replace(/\\s+/g, ' ')`));
    }
    report.loadMs = Date.now() - started;
    await app.evaluate(`window.__strafePerf().playWithoutLock(true), true`);
    await sleep(3000);
    Object.assign(report, await app.evaluate(`(${look})()`));
    report.callout = await app.evaluate(`(document.getElementById('sf-location') ?? document.getElementById('val-map-callout'))?.textContent ?? ''`);
    await app.shot(code);
    if (report.bots) {
      const samples = await app.evaluate(`window.__strafePerf().simulateBots(45, 1)`);
      const [first, last] = [samples[0], samples.at(-1)];
      report.walked = last.bots.map((bot, i) => Math.round(Math.hypot(bot.x - first.bots[i].x, bot.z - first.bots[i].z)));
      report.arrived = last.bots.filter(bot => bot.arrived).length;
    }
    const picture = await app.evaluate(`(${siteView})()`);
    if (picture) await fs.writeFile(path.join(outDir, `${code}-site.png`), Buffer.from(picture, 'base64'));
  } catch (error) {
    report.error = error.message;
    await app.shot(`${code}-failed`).catch(() => {});
    process.exitCode = 1;
  }
  report.pageErrors = app.consoleErrors.slice(0, 5);
  await app.close();
  // app.shot writes into the session folder.
  for (const name of [`${code}.png`, `${code}-failed.png`]) await fs.rename(path.join(outDir, 'session', name), path.join(outDir, name)).catch(() => {});
  await fs.writeFile(path.join(outDir, `${code}.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
// An app that is slow to die would otherwise keep this process, and the app lock, waiting on its output pipes.
process.exit();

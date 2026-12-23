import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

// Load times, entry hitches and growth across map changes, in the off-screen smoke window (app-session.mjs).
// Loads each map in practice, records how long Play takes to reach a live map, the slowest frames of the first
// seconds on the map (shader compiles and uploads), then goes back to the menu and loads the next. Memory and GPU
// resource counts are read on the menu after each map, so a leak shows as counts that keep growing.
// usage: node tools/smoke/load-time.mjs <output dir> [Map ...]   (default: Mirage Train Nuke Mirage Train)
const [outRoot = 'build/load-time', ...requested] = process.argv.slice(2);
const maps = requested.length ? requested : ['Mirage', 'Train', 'Nuke', 'Mirage', 'Train'];
const outDir = path.resolve(outRoot);
const app = await launchApp(outDir);
const { evaluate, waitFor } = app;
const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click(), true`);
const resources = () => evaluate(`(() => {
  const { renderer } = window.__strafePerf();
  const info = renderer.info;
  return { heapMb: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1), textures: info.memory.textures,
    geometries: info.memory.geometries, programs: info.programs?.length ?? 0, glError: renderer.getContext().getError() };
})()`);
const rows = [];
try {
  const bootMs = await app.waitForMenu();
  rows.push({ step: 'boot', ms: bootMs, ...await resources() });
  await app.setValue('render-scale', '1');
  for (const name of maps) {
    const tab = `[...document.querySelectorAll('.map-tab')].find(r => (r.dataset.mapName || r.textContent.trim()) === '${name}')`;
    await waitFor(`Boolean(${tab})`, 60000, 'map tab');
    await evaluate(`${tab}.click(), true`);
    const option = `[...document.querySelectorAll('#map-choice option')].find(o => o.textContent.trim() === '${name}' || o.value.includes('${name.toLowerCase()}'))`;
    await waitFor(`Boolean(${option})`, 60000, 'map choice');
    await app.setValue('map-choice', await evaluate(`${option}.value`));
    await app.setValue('lobby-mode', 'practice');
    await evaluate('performance.clearMeasures(), true');
    const started = Date.now();
    await click('play-haven');
    await waitFor(`document.body.classList.contains('screen-live') && !document.getElementById('run-benchmark').disabled`, 240000, `${name} live`);
    const loadMs = Date.now() - started;
    // The app's own load:* measures, slowest first, so a slower load names its phase.
    const phases = await evaluate(`Object.fromEntries(performance.getEntriesByType('measure')
      .filter(m => m.name.startsWith('load:')).sort((a, b) => b.duration - a.duration)
      .map(m => [m.name.slice(5), Math.round(m.duration)]))`);
    if (await evaluate("!document.getElementById('buy').hidden")) await app.tap('Escape');
    // The first seconds on the map: every frame, to catch compile and upload hitches.
    await evaluate('window.__strafeTrace = [], true');
    await sleep(6000);
    const trace = await evaluate(`(() => { const t = window.__strafeTrace; window.__strafeTrace = null;
      return t.map(r => [Math.round(r.frameMs * 10) / 10, r.programs, r.textures]); })()`);
    const frames = trace.map(r => r[0]).filter(Number.isFinite);
    const sorted = [...frames].sort((a, b) => a - b);
    const live = await resources();
    rows.push({ step: name, loadMs, ...live, entryFrames: frames.length,
      entryWorstMs: sorted.at(-1), entryP99Ms: sorted[Math.floor(sorted.length * 0.99)] ?? null,
      entryOver33: frames.filter(ms => ms > 33).length, programsAfter: trace.at(-1)?.[1], programsBefore: trace[0]?.[1], phases });
    console.log(JSON.stringify(rows.at(-1)));
    await click('return-menu');
    await waitFor(`document.body.classList.contains('screen-menu')`, 60000, 'menu');
    await sleep(1500);
    rows.push({ step: `menu after ${name}`, ...await resources() });
    console.log(JSON.stringify(rows.at(-1)));
  }
} catch (error) {
  rows.push({ error: error.message, statuses: await app.statuses() });
  console.error(error.message);
} finally {
  rows.push({ consoleErrors: app.consoleErrors.slice(0, 10) });
  await fs.writeFile(path.join(outDir, 'load-time.json'), JSON.stringify(rows, null, 2));
  await app.close();
}

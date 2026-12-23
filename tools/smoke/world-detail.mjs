// The same places of a CS2 map with two settings of World detail: pictures, draws and frame cost, to judge the batched
// renderer (src/map-world.mjs) against the original one.
// usage: node tools/smoke/world-detail.mjs <output folder> <map code>[:places] [details, comma separated]     After npm run build, off-screen.
// STRAFE_WORLD_TOGGLE=<global> measures every view with that switch on (frameMs) and off (offMs).
// A detail with ":baked" behind it (high:baked) leaves the native light layer out.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const require = createRequire(import.meta.url);
const { standardMaps } = require('../../src/prepared-catalog.cjs');
const [outArg, entry, details = 'original,high'] = process.argv.slice(2);
if (!entry) throw new Error('usage: node tools/smoke/world-detail.mjs <output folder> <map code>[:places] [original,high]');
const [code, count = '8'] = entry.split(':');
const row = standardMaps.find(map => map.code === code);
const outDir = path.resolve(outArg, code);

// Runs in the page: the team spawns, a place near each site and places spread over the bot graph.
function places(count) {
  const { course, nav, sites } = window.__strafePerf().mapSweep();
  const nodes = nav?.nodes.filter(node => node.edges.length >= 3) ?? [], picked = [];
  const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const add = (point, label) => point && picked.push({ x: point.x, y: point.y, z: point.z, yaw: point.yaw, label });
  add(course.teamSpawns?.t[0] ?? course.checkpoints[0], 't-spawn');
  add(course.teamSpawns?.ct[0], 'ct-spawn');
  for (const site of sites) {
    const near = nodes.filter(node => flat(node, site) < 9).sort((a, b) => flat(b, site) - flat(a, site))[0];
    if (near) add({ ...near, yaw: Math.atan2(near.x - site.x, near.z - site.z) }, `site-${site.id}`);
  }
  while (nodes.length && picked.length < count) {
    let best, distance = 0;
    for (const node of nodes) {
      const nearest = Math.min(...picked.map(point => flat(point, node) + 2 * Math.abs(point.y - node.y)));
      if (nearest > distance) { distance = nearest; best = node; }
    }
    if (!best || distance < 5) break;
    add(best, `place-${picked.length}`);
  }
  for (const point of picked) {
    if (Number.isFinite(point.yaw)) continue;
    let best = -1;
    for (let i = 0; i < 16; i++) {
      const yaw = i * Math.PI / 8, dx = -Math.sin(yaw), dz = -Math.cos(yaw);
      const open = nodes.filter(node => { const ahead = (node.x - point.x) * dx + (node.z - point.z) * dz;
        return ahead > 0 && ahead < 60 && Math.abs((node.x - point.x) * dz - (node.z - point.z) * dx) < ahead * 0.25 && Math.abs(node.y - point.y) < 3; }).length;
      if (open > best) { best = open; point.yaw = yaw; }
    }
  }
  return picked;
}
async function capture(view, turn, toggle) {
  const { render } = window.__strafePerf().mapSweep(), { renderer } = window.__strafePerf(), gl = renderer.getContext();
  const pose = { x: view.x, y: view.y, z: view.z, eyeY: view.y + 1.6256, yaw: view.yaw + turn, pitch: -0.06, grounded: true };
  // The occlusion queries of a new place answer a few frames later, and only between tasks.
  for (let pass = 0; pass < 8; pass++) { render(pose); await new Promise(resolve => setTimeout(resolve, 40)); }
  // The canvas keeps its image only until the browser has shown it: draw and read in one go.
  render(pose);
  const picture = renderer.domElement.toDataURL('image/jpeg', 0.92).split(',')[1];
  const finish = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)), times = [], submits = [], off = [];
  finish();
  // With a switch the same view is measured with it on and off, in turns.
  for (let run = 0; run < (toggle ? 10 : 5); run++) {
    if (toggle) globalThis[toggle] = run % 2 === 0;
    const started = performance.now();
    // A camera that stands still is shown its last image again (still-view), which would measure nothing.
    for (let pass = 0; pass < 10; pass++) render({ ...pose, yaw: pose.yaw + (pass + 1) * 2e-4 });
    if (!toggle || run % 2 === 0) submits.push((performance.now() - started) / 10);
    finish();
    (toggle && run % 2 ? off : times).push((performance.now() - started) / 10);
  }
  if (toggle) delete globalThis[toggle];
  const middle = list => Number([...list].sort((a, b) => a - b)[list.length >> 1].toFixed(2));
  renderer.info.reset();
  render({ ...pose, yaw: pose.yaw + 1e-3 });
  return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, frameMs: middle(times), ...(toggle && { offMs: middle(off) }), submitMs: middle(submits), glError: gl.getError(),
    picture };
}

await fs.mkdir(outDir, { recursive: true });
let spots;
for (const name of details.split(',')) {
  const [detail, light] = name.split(':');
  const app = await launchApp(path.join(outDir, 'session'), { size: process.env.STRAFE_SMOKE_SIZE ?? '1280x720', benchmark: true });
  const report = { code, detail: name, views: [], messages: [] };
  app.onEvent = (method, params) => {
    if (method !== 'Runtime.consoleAPICalled' || !['warning', 'error', 'info'].includes(params.type)) return;
    if (report.messages.length < 40) report.messages.push(`${params.type}: ${params.args.map(arg => arg.value ?? arg.description).join(' ').slice(0, 1500)}`);
  };
  try {
    await app.waitForMenu();
    if (light === 'baked') await app.evaluate('globalThis.strafeNativeLight = false');
    await app.setValue('world-detail', detail);
    await app.setValue('map-choice', row.id);
    await app.setValue('lobby-mode', process.env.STRAFE_WORLD_MODE ?? 'practice');
    const started = Date.now();
    await app.evaluate(`document.getElementById('play-haven').click(), true`);
    await app.waitFor(`document.body.classList.contains('screen-live') || !document.getElementById('lobby-problem').hidden`, 240_000, 'the map');
    if (!await app.evaluate(`document.body.classList.contains('screen-live')`)) throw new Error(await app.evaluate(`document.getElementById('lobby-problem').innerText.replace(/\\s+/g, ' ')`));
    report.loadMs = Date.now() - started;
    report.world = await app.evaluate('globalThis.strafeWorldInfo ?? null');
    report.measures = await app.evaluate(`Object.fromEntries(performance.getEntriesByType('measure').filter(row => row.name.startsWith('load:')).map(row => [row.name, Math.round(row.duration)]))`);
    await sleep(1500);
    // The world's programs once the map is up: one that only appears later is compiled in the middle of play.
    const programs = `window.__strafePerf().renderer.info.programs.filter(row => row.cacheKey.includes('world:')).map(row => row.cacheKey)`;
    report.programs = { loaded: await app.evaluate(programs) };
    // What play shows, with the hands and the players in it.
    await app.shot(`live-${name.replace(':', '-')}`).catch(() => {});
    spots ??= await app.evaluate(`(${places})(${Number(count)})`);
    for (const view of spots) {
      for (const [side, turn] of [['a', 0], ['b', Math.PI]]) {
        const { picture, ...cost } = await app.evaluate(`(${capture})(${JSON.stringify(view)}, ${turn}, ${JSON.stringify(process.env.STRAFE_WORLD_TOGGLE)})`);
        await fs.writeFile(path.join(outDir, `${view.label}-${side}-${name.replace(':', '-')}.jpg`), Buffer.from(picture, 'base64'));
        report.views.push({ label: `${view.label}-${side}`, at: [view.x, view.y, view.z].map(value => Number(value.toFixed(1))), ...cost });
      }
    }
    report.programs.later = (await app.evaluate(programs)).filter(key => !report.programs.loaded.includes(key));
    // A program can read 16 textures in its pixel shader.
    report.samplers = await app.evaluate(`(() => { const { renderer } = window.__strafePerf(), gl = renderer.getContext(); return renderer.info.programs.map(({ program, name }) => { const read = []; for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) { const row = gl.getActiveUniform(program, i); if (/SAMPLER/.test(Object.keys(WebGL2RenderingContext).find(key => WebGL2RenderingContext[key] === row.type))) read.push(row.size > 1 ? row.name + 'x' + row.size : row.name); } return [name, read.length, read.join(' ')]; }).filter(row => row[1] > 13); })()`);
    report.memory = await app.evaluate(`(() => { const { renderer } = window.__strafePerf(); return { textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, programs: renderer.info.programs.length, heapMb: Math.round(performance.memory.usedJSHeapSize / 1048576) }; })()`);
  } catch (error) {
    report.error = error.message;
    await app.shot(`failed-${name.replace(':', '-')}`).catch(() => {});
    process.exitCode = 1;
  }
  report.pageErrors = app.consoleErrors.slice(0, 8);
  await app.close();
  await fs.writeFile(path.join(outDir, `${name.replace(':', '-')}.json`), JSON.stringify(report, null, 1));
  const sum = key => report.views.length && report.views[0][key] !== undefined ? Number((report.views.reduce((total, view) => total + view[key], 0) / report.views.length).toFixed(2)) : 0;
  console.log(JSON.stringify({ code, detail: name, loadMs: report.loadMs, views: report.views.length, frameMs: sum('frameMs'), ...(process.env.STRAFE_WORLD_TOGGLE && { offMs: sum('offMs') }), submitMs: sum('submitMs'), calls: sum('calls'), triangles: Math.round(sum('triangles')),
    world: report.world, memory: report.memory, error: report.error, pageErrors: report.pageErrors }));
}
process.exit();

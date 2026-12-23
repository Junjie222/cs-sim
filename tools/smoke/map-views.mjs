// Pictures of an installed map from many places, for judging how it looks: the spawns, the sites and points spread over
// the bot graph, each in two directions, plus what each view costs to draw.
// usage: node tools/smoke/map-views.mjs <output folder> <map code>[:places] ...     Run after npm run build, off-screen.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const require = createRequire(import.meta.url);
const { standardMaps } = require('../../src/prepared-catalog.cjs');
const [outArg, ...wanted] = process.argv.slice(2);
if (!wanted.length) throw new Error('usage: node tools/smoke/map-views.mjs <output folder> <map code>[:places] ...');

// Runs in the page: where to stand and which way to look (towards the farthest open view and the opposite way).
function views(count) {
  const { course, nav, sites } = window.__strafePerf().mapSweep();
  const nodes = nav?.nodes.filter(node => node.edges.length >= 3) ?? [];
  const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const picked = [];
  const add = (point, label) => point && picked.push({ x: point.x, y: point.y, z: point.z, yaw: point.yaw, label });
  add(course.teamSpawns?.t[0] ?? course.checkpoints[0], 't-spawn');
  add(course.teamSpawns?.ct[0], 'ct-spawn');
  for (const site of [...sites, ...course.objectives ?? []]) {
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
  // The most open direction: the farthest node that lies within a narrow cone tells least, so walk the graph's cells instead.
  for (const point of picked) {
    if (Number.isFinite(point.yaw)) continue;
    let best = -1;
    for (let i = 0; i < 16; i++) {
      const yaw = i * Math.PI / 8, dx = -Math.sin(yaw), dz = -Math.cos(yaw);
      let open = 0;
      for (const node of nodes) {
        const ahead = (node.x - point.x) * dx + (node.z - point.z) * dz;
        if (ahead > 0 && ahead < 60 && Math.abs((node.x - point.x) * dz - (node.z - point.z) * dx) < ahead * 0.25 && Math.abs(node.y - point.y) < 3) open += 1;
      }
      if (open > best) { best = open; point.yaw = yaw; }
    }
  }
  return picked;
}
async function capture(view, turn) {
  const { render } = window.__strafePerf().mapSweep();
  const { renderer } = window.__strafePerf();
  const pose = { x: view.x, y: view.y, z: view.z, eyeY: view.y + 1.6256, yaw: view.yaw + turn, pitch: -0.06, grounded: true };
  // The occlusion queries of a new place answer a few frames later, and only between tasks.
  for (let pass = 0; pass < 8; pass++) {
    render(pose);
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  const started = performance.now();
  // Each a hair further round: a camera that stands still gets its last picture again, which costs nothing.
  for (let pass = 0; pass < 20; pass++) render({ ...pose, yaw: pose.yaw + (pass - 20) * 2e-4 });
  const gl = renderer.getContext();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  const frameMs = (performance.now() - started) / 20;
  // What the draws are: the map's batches, single opaque or cut-out meshes (with the commonest materials), blended ones.
  const drawBuffer = renderer.renderBufferDirect, kinds = { batch: 0, opaque: 0, blended: 0 }, names = new Map();
  renderer.renderBufferDirect = function(camera, scene, geometry, material, object, group) {
    const kind = object.userData.worldBatch ? 'batch' : material.transparent ? 'blended' : 'opaque';
    kinds[kind] += 1;
    if (kind !== 'batch') names.set(`${kind} ${material.name}`, (names.get(`${kind} ${material.name}`) ?? 0) + 1);
    return drawBuffer.call(this, camera, scene, geometry, material, object, group);
  };
  renderer.info.reset();
  try { render({ ...pose, yaw: pose.yaw + 1e-4 }); } finally { renderer.renderBufferDirect = drawBuffer; }
  const { calls, triangles } = renderer.info.render;
  render(pose);
  return { calls, triangles, frameMs: Number(frameMs.toFixed(2)), kinds, most: [...names].sort((a, b) => b[1] - a[1]).slice(0, 12),
    picture: renderer.domElement.toDataURL('image/jpeg', 0.9).split(',')[1] };
}

// A page that is busy for minutes answers nothing: this fails instead of waiting for ever, and says what it was doing.
async function within(app, seconds, what, work) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took over ${seconds} s`)), seconds * 1000); });
  try { return await Promise.race([work, late]); } catch (error) {
    const stack = new Promise(resolve => { app.onEvent = (method, params) => method === 'Debugger.paused' && resolve(params.callFrames.slice(0, 12)); });
    app.send('Debugger.enable');
    app.send('Debugger.pause');
    const frames = await Promise.race([stack, sleep(8000)]);
    error.message += frames ? `; running ${frames.map(row => `${row.functionName || '?'}:${row.location.lineNumber + 1}`).join(' < ')}` : '; the page is idle';
    app.send('Debugger.resume');
    throw error;
  } finally { clearTimeout(timer); }
}

for (const entry of wanted) {
  const [code, count = '12'] = entry.split(':');
  const row = standardMaps.find(map => map.code === code);
  const outDir = path.resolve(outArg, code);
  const session = path.join(outDir, 'session');
  const app = await launchApp(session, { size: '1280x720', benchmark: true });
  const report = { code, views: [] };
  const began = Date.now();
  const say = text => console.log(`${((Date.now() - began) / 1000).toFixed(1)}s ${code} ${text}`);
  try {
    await within(app, 150, 'the lobby', app.waitForMenu());
    say('lobby');
    await app.setValue('map-choice', row.id);
    if (await app.evaluate(`document.getElementById('map-choice').value`) !== row.id) throw new Error('The lobby does not offer this map.');
    await app.setValue('lobby-mode', row.solo ? 'practice' : 'match');
    const started = Date.now();
    await app.evaluate(`document.getElementById('play-haven').click(), true`);
    await within(app, 240, 'the map', app.waitFor(`document.body.classList.contains('screen-live') || !document.getElementById('lobby-problem').hidden`, 300_000, 'the map'));
    say('map');
    if (!await app.evaluate(`document.body.classList.contains('screen-live')`)) {
      throw new Error(await app.evaluate(`document.getElementById('lobby-problem').innerText.replace(/\\s+/g, ' ')`));
    }
    report.loadMs = Date.now() - started;
    await sleep(1500);
    // On a busy PC the first capture can wait for a frame that never comes; asking again wakes it.
    const nudge = setInterval(() => app.send('Page.captureScreenshot', { format: 'jpeg', quality: 10 }).catch(() => {}), 4000);
    try { await within(app, 60, 'the live picture', app.shot('live')); } finally { clearInterval(nudge); }
    await fs.copyFile(path.join(session, 'live.png'), path.join(outDir, 'live.png'));
    for (const view of await within(app, 60, 'finding the views', app.evaluate(`(${views})(${Number(count)})`))) {
      for (const [side, turn] of [['a', 0], ['b', Math.PI]]) {
        const { picture, ...cost } = await within(app, 60, 'a view', app.evaluate(`(${capture})(${JSON.stringify(view)}, ${turn})`));
        await fs.writeFile(path.join(outDir, `${view.label}-${side}.jpg`), Buffer.from(picture, 'base64'));
        report.views.push({ label: `${view.label}-${side}`, at: [view.x, view.y, view.z].map(value => Number(value.toFixed(1))), ...cost });
      }
    }
  } catch (error) {
    report.error = error.message;
    await Promise.race([app.shot('failed').catch(() => {}), sleep(5000)]);
    process.exitCode = 1;
  }
  report.pageErrors = app.consoleErrors.slice(0, 8);
  await app.close();
  await fs.writeFile(path.join(outDir, 'views.json'), JSON.stringify(report, null, 1));
  const costs = report.views.map(view => view.frameMs).sort((a, b) => a - b);
  console.log(JSON.stringify({ code, loadMs: report.loadMs, views: report.views.length, medianMs: costs[costs.length >> 1], worstMs: costs.at(-1),
    worstCalls: Math.max(0, ...report.views.map(view => view.calls)), error: report.error, pageErrors: report.pageErrors }));
}
process.exit();

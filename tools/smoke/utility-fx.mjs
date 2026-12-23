// Pictures of grenade effects on an installed map and what they cost the GPU, drawn as the editor draws a take (utility-fx.mjs).
// usage: node tools/smoke/utility-fx.mjs <output folder> [map code] [names, comma separated]     Run after npm run build, off-screen.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const require = createRequire(import.meta.url);
const { standardMaps } = require('../../src/prepared-catalog.cjs');
const [outArg = 'build/utility-fx', code = 'de_mirage', only = ''] = process.argv.slice(2);
const row = standardMaps.find(map => map.code === code);
if (!row) throw new Error(`Unknown map ${code}`);

// Runs in the page. Finds an open place with a clear view of it, and gives the test functions the pictures need.
function setUp() {
  const perf = window.__strafePerf(), { course, nav, sites } = perf.mapSweep();
  const { renderer } = perf;
  const inSolid = (x, y, z) => (course.nearbySolids?.(x, z, 0.5, y - 0.1, y + 0.1) ?? []).some(s =>
    Math.abs(s.x - x) < s.w / 2 && Math.abs(s.y - y) < s.h / 2 && Math.abs(s.z - z) < s.d / 2);
  const clear = (a, b) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    for (let d = 0; d < length; d += 0.15) if (inSolid(a.x + (b.x - a.x) * d / length, a.y + (b.y - a.y) * d / length, a.z + (b.z - a.z) * d / length)) return false;
    return true;
  };
  const nodes = nav?.nodes ?? [];
  const site = sites[0] ?? course.teamSpawns?.ct[0] ?? course.checkpoints[0];
  const near = nodes.filter(node => Math.hypot(node.x - site.x, node.z - site.z) < 40 && Math.abs(node.y - site.y) < 4);
  // Nothing higher than a step within `radius` around a place.
  const roomy = (node, radius) => !(course.nearbySolids?.(node.x, node.z, radius, node.y + 0.6, node.y + 3) ?? []).some(s =>
    Math.hypot(Math.max(0, Math.abs(s.x - node.x) - s.w / 2), Math.max(0, Math.abs(s.z - node.z) - s.d / 2)) < radius);
  // The place with the most of its surroundings in view, and the farthest clear spot between 8 and 11 metres from it.
  let best = null;
  for (const radius of [4, 3, 2, 0]) for (const node of best ? [] : near.filter(entry => roomy(entry, radius))) {
    const eye = { x: node.x, y: node.y + 1.6, z: node.z };
    const views = near.filter(other => { const d = Math.hypot(other.x - node.x, other.z - node.z); return d > 7.5 && d < 11 && Math.abs(other.y - node.y) < 0.6; })
      .filter(other => clear(eye, { x: other.x, y: other.y + 1.6, z: other.z }) && clear({ ...eye, y: node.y + 0.4 }, { x: other.x, y: other.y + 1.6, z: other.z }));
    if (views.length && (!best || views.length > best.views.length)) best = { node, views };
  }
  if (!best) throw new Error('No open place found.');
  const at = { x: best.node.x, y: best.node.y, z: best.node.z };
  const from = best.views.sort((a, b) => Math.hypot(b.x - at.x, b.z - at.z) - Math.hypot(a.x - at.x, a.z - at.z))[0];
  const eye = { x: from.x, y: from.y + 1.6256, z: from.z };
  const look = (a, b) => ({ yaw: Math.atan2(a.x - b.x, a.z - b.z), pitch: Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z)) });
  const base = { x: eye.x, y: from.y, z: eye.z, eyeY: eye.y, vx: 0, vz: 0, health: 100, weapon: 0, grounded: true, bots: [], tracers: [], impacts: [] };
  window.utilityTest = {
    at, eye, clear,
    pose: (camera, target) => ({ ...base, ...look(camera, target), cameraOverride: { ...camera, ...look(camera, target), roll: 0, fov: 90 } }),
    draw(pose, rows, seconds, options) { window.__strafePerf().drawUtility(pose, rows, seconds, options); },
    picture: () => renderer.domElement.toDataURL('image/jpeg', 0.92).split(',')[1],
    // Milliseconds a frame takes longer on the GPU and in the page with the effects than without them: the two are drawn in turn,
    // so whatever else the computer does weighs on both.
    async cost(pose, rows, seconds, options) {
      const gl = renderer.getContext(), timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (!timer) return null;
      const queries = [];
      const cpu = [];
      for (let n = 0; n < 160; n++) {
        const query = gl.createQuery();
        gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
        const started = performance.now();
        this.draw(pose, n % 2 ? rows : null, seconds + n / 400, options);
        cpu.push(performance.now() - started);
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        gl.flush();
        queries.push(query);
        if (n % 4 === 3) await new Promise(resolve => setTimeout(resolve, 12));
      }
      const times = [];
      for (const query of queries) {
        for (let wait = 0; wait < 100 && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE); wait++) await new Promise(resolve => setTimeout(resolve, 5));
        times.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(query);
      }
      const middle = (list, odd) => list.slice(16).filter((_, n) => n % 2 === odd).sort((a, b) => a - b)[Math.floor((list.length - 16) / 4)];
      const more = list => ({ without: Number(middle(list, 0).toFixed(2)), more: Number((middle(list, 1) - middle(list, 0)).toFixed(2)) });
      return { gpu: more(times), cpu: more(cpu) };
    },
  };
  return { at, eye, size: [renderer.domElement.width, renderer.domElement.height], views: best.views.length };
}

const HE = 37, FLASH = 38, SMOKE = 39, MOLOTOV = 40, INCENDIARY = 41, DECOY = 42;
const START = 100;
const event = (slot, seconds, dx = 0, dz = 0, more = {}) => ({ slot, seconds, dx, dz, more });
const smoke = [event(SMOKE, 0)];
/** name: [events, ages to draw, camera, options]. A camera is { side, up, back } from the eye toward the effect, or 'inside'. */
const pictures = {
  smoke: [smoke, [0.12, 0.35, 0.8, 3, 10, 17.8, 19]],
  'smoke-near': [smoke, [5], { ahead: 4.2 }],
  'smoke-inside': [smoke, [5], { ahead: 'inside' }],
  'smoke-above': [smoke, [5], { up: 5, back: 2 }],
  'smoke-far': [smoke, [5], { back: 8, up: 6 }],
  'smoke-low': [smoke, [0.5, 5], {}, { quality: 'low' }],
  'smoke-medium': [smoke, [5], {}, { quality: 'medium' }],
  'smoke-ultra': [smoke, [5], {}, { quality: 'ultra' }],
  'smoke-he': [[event(SMOKE, 0), event(HE, 4, 0.6, 0), { hole: true, seconds: 4, dx: 0.6, dz: 0 }], [4.05, 4.2, 4.5, 4.7]],
  'smoke-shot': [[event(SMOKE, 0), { carve: true, seconds: 4 }], [4.05, 4.25]],
  'smoke-two': [[event(SMOKE, 0), event(SMOKE, 0.2, 3.5, 2)], [5]],
  'smoke-motion-blur': [smoke, [5], {}, { motionBlur: 1, cut: false }],
  'smoke-behind-weapon': [smoke, [5], { ahead: 2 }, { mode: 'pov' }],
  molotov: [[event(MOLOTOV, 0)], [0.1, 0.4, 1.5, 4, 6.8, 7.6]],
  'molotov-above': [[event(MOLOTOV, 0)], [4], { up: 4, back: 0 }],
  incendiary: [[event(INCENDIARY, 0)], [0.3, 3]],
  'molotov-smoked': [[event(MOLOTOV, 0), event(SMOKE, 3, 1, 0)], [3.2, 3.6, 5]],
  he: [[event(HE, 0)], [0.02, 0.08, 0.2, 0.5, 1, 2.5]],
  flash: [[event(FLASH, 0)], [0.03, 0.1, 0.5]],
  decoy: [[event(DECOY, 0, 0, 0, { weapon: 0 })], [0.5, 15.1]],
  blind: [[event(FLASH, 0), { blind: true, seconds: 0 }], [0.02, 1.5, 2.6, 3.2, 3.8], {}, { mode: 'pov', kind: 'review' }],
};

const outDir = path.resolve(outArg);
await fs.mkdir(outDir, { recursive: true });
const app = await launchApp(path.join(outDir, 'session'), { size: '1920x1080', benchmark: true });
const report = {};
try {
  await app.waitForMenu();
  await app.setValue('map-choice', row.id);
  await app.setValue('lobby-mode', 'match');
  await app.evaluate(`document.getElementById('play-haven').click(), true`);
  await app.waitFor(`document.body.classList.contains('screen-live') || !document.getElementById('lobby-problem').hidden`, 300_000, 'the map');
  await sleep(1500);
  // A few ticks, so the grenades know the map; then the game stands still again.
  await app.evaluate('window.__strafePerf().playWithoutLock(true)');
  await sleep(400);
  await app.evaluate('window.__strafePerf().playWithoutLock(false)');
  Object.assign(report, await app.evaluate(`(${setUp})()`));
  await app.evaluate(`window.__strafePerf().utility().ready().then(() => true)`);
  // One picture or measurement that hangs must not cost the others. Says where the page was, and stops it.
  await app.send('Debugger.enable');
  const within = async (work, seconds, label) => {
    let timer;
    const stuck = Symbol('stuck');
    const late = new Promise(resolve => { timer = setTimeout(() => resolve(stuck), seconds * 1000); });
    const answer = await Promise.race([work, late]).finally(() => clearTimeout(timer));
    if (answer !== stuck) return answer;
    work.catch(() => {});
    const stack = await new Promise(resolve => {
      app.onEvent = (method, params) => { if (method === 'Debugger.paused') resolve(params.callFrames.slice(0, 14).map(frame => `${frame.functionName}:${frame.location.lineNumber}`)); };
      void app.send('Debugger.pause');
      setTimeout(() => resolve('not in a script'), 8000);
    });
    console.log(`${label} took longer than ${seconds} s`, JSON.stringify(stack));
    (report.stuck ??= []).push({ label, stack });
    void app.send('Runtime.terminateExecution');
    void app.send('Debugger.resume').catch(() => {});
    await sleep(1000);
    return null;
  };
  const run = (events, camera, body) => app.evaluate(`(async () => {
    const test = window.utilityTest, { at, eye } = test, events = ${JSON.stringify(events)}, camera = ${JSON.stringify(camera ?? {})};
    const way = { x: at.x - eye.x, z: at.z - eye.z }, length = Math.hypot(way.x, way.z);
    way.x /= length; way.z /= length;
    const ahead = camera.ahead === 'inside' ? length : camera.ahead ?? 0;
    const place = { x: eye.x + way.x * (ahead - (camera.back ?? 0)), y: eye.y + (camera.up ?? 0), z: eye.z + way.z * (ahead - (camera.back ?? 0)) };
    const target = ahead === length ? { x: at.x + way.x * 3, y: eye.y - 0.4, z: at.z + way.z * 3 } : { x: at.x, y: at.y + 1.1, z: at.z };
    const pose = test.pose(place, target);
    const rows = events.map((entry, id) => {
      const tick = (${START} + entry.seconds) * 128;
      if (entry.carve) return { tick, type: 'carve', pos: [eye.x, eye.y, eye.z], data: { to: [at.x + way.x * 8, eye.y - 0.5, at.z + way.z * 8], radius: 0.5588, life: 0.35 } };
      if (entry.hole) return { tick, type: 'carve', pos: [at.x + entry.dx, at.y + 0.4, at.z + entry.dz], data: { radius: 2.743, life: 0.75 } };
      if (entry.blind) return { tick, type: 'blind', pos: [eye.x, eye.y, eye.z], data: { id: 0, hold: 2, fade: 5.4, yaw: pose.yaw, pitch: pose.pitch } };
      return { tick, type: 'detonate', pos: [at.x + entry.dx, at.y + 0.05, at.z + entry.dz], data: { id, slot: entry.slot, seed: 1234 + id * 77, ...entry.more } };
    });
    ${body}
  })()`);
  const wanted = only ? only.split(',') : Object.keys(pictures);
  const began = Date.now(), at = label => console.log(`${((Date.now() - began) / 1000).toFixed(1)} s ${label}`);
  for (const name of wanted.filter(entry => pictures[entry])) {
    at(name);
    const [events, ages, camera, options] = pictures[name];
    for (const age of ages) {
      const picture = await run(events, camera, `
        const options = ${JSON.stringify(options ?? {})};
        for (let pass = 0; pass < 3; pass++) { test.draw(pose, rows, ${START + age}, options); await new Promise(resolve => setTimeout(resolve, 20)); }
        test.draw(pose, rows, ${START + age}, options);
        return test.picture();`);
      await fs.writeFile(path.join(outDir, `${name}-${String(age).replace('.', '_')}.jpg`), Buffer.from(picture, 'base64'));
    }
  }
  const still = async (name, events, age, camera, options) => fs.writeFile(path.join(outDir, `${name}.jpg`), Buffer.from(await run(events, camera, `
    for (let pass = 0; pass < 24; pass++) { test.draw(pose, rows, ${START + age}, ${JSON.stringify({ cut: false, ...options })}); await new Promise(resolve => setTimeout(resolve, 10)); }
    test.draw(pose, rows, ${START + age}, ${JSON.stringify({ cut: false, ...options })});
    return test.picture();`), 'base64'));
  if (!only || wanted.includes('paths')) {
    at('paths');
    // The other ways a frame can be put together: upscaled, through depth of field, with an atmosphere, without multisampling.
    const settle = () => sleep(600);
    const set = async (id, value) => { await app.setValue(id, value); await settle(); };
    await set('upscaler', 'temporal'); await still('path-temporal', smoke, 5); await set('upscaler', 'fsr1'); await still('path-fsr', smoke, 5); await set('upscaler', 'off');
    await set('msaa', 0); await still('path-no-msaa', smoke, 5); await set('msaa', 4);
    for (const [name, look] of [['dof', { dof: 0.8, focus: 4 }], ['fog', { fog: 0.6 }], ['grade', { contrast: 1.3 }]]) {
      await app.evaluate(`(window.__strafePerf().previewLook(${JSON.stringify(look)}), true)`);
      await still(`path-${name}`, smoke, 5);
    }
    await app.evaluate('(window.__strafePerf().previewLook({}), true)');
  }
  if (!only || wanted.includes('helpers')) {
    at('helpers');
    // The path of a held smoke and the marks of earlier throws.
    report.preview = await within(run([], {}, `
      const { live } = window.__strafePerf().utility(), aim = { yaw: pose.yaw, pitch: 0.15 }, began = performance.now();
      test.preview = live.preview(${SMOKE}, { player: { x: eye.x, y: eye.y - 1.6256, z: eye.z, vx: 0, vy: 0, vz: 0 }, eyeY: eye.y, aim, strength: 0.5 });
      return { ms: performance.now() - began, seconds: test.preview.seconds, bounces: test.preview.bounces.length, end: test.preview.end };`), 20, 'preview');
    const picture = await within(run([], {}, `
      const { preview } = test;
      const marks = [${[HE, FLASH, SMOKE, MOLOTOV, DECOY]}].map((slot, n) => ({ slot, x: at.x - 3 + n * 1.4, y: at.y, z: at.z }));
      test.draw({ ...pose, weapon: ${SMOKE} }, [], ${START}, { mode: 'pov', preview, marks });
      return test.picture();`), 40, 'helpers');
    if (picture) await fs.writeFile(path.join(outDir, 'helpers.jpg'), Buffer.from(picture, 'base64'));
  }
  if (!only || wanted.includes('cost')) {
    const cost = (events, seconds, camera, options = {}) => {
      at(`cost ${JSON.stringify(options)}`);
      return within(run(events, camera, `return test.cost(pose, rows, ${START + seconds}, ${JSON.stringify(options)});`), 60, 'cost');
    };
    const two = pictures['smoke-two'][0];
    report.cost = {};
    for (const quality of ['low', 'medium', 'high', 'ultra']) report.cost[`two smokes ${quality}`] = await cost(two, 5, {}, { quality });
    report.cost['two smokes near high'] = await cost(two, 5, { ahead: 5 }, { quality: 'high' });
    report.cost['inside high'] = await cost(two, 5, { ahead: 'inside' }, { quality: 'high' });
    report.cost.fire = await cost([event(MOLOTOV, 0)], 3);
    report.cost.he = await cost([event(HE, 0)], 0.2);
    report.cost.nothing = await cost([event(HE, -30)], 0);
  }
} catch (error) {
  report.error = error.message;
  await Promise.race([app.shot('failed').catch(() => {}), sleep(5000)]);
}
report.pageErrors = app.consoleErrors.slice(0, 8);
await app.close();
await fs.writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
process.exit();

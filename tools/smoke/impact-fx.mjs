// Pictures of what bullets do to an installed map and what that costs, then a short live fight: impact-fx.mjs and world-sound.mjs.
// With check.take.json (a take of an installed map with a shot in it) in the output folder it also reviews and exports that.
// usage: node tools/smoke/impact-fx.mjs <output folder> [map code] [names, comma separated]     Run after npm run build, off-screen.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const require = createRequire(import.meta.url);
const { standardMaps } = require('../../src/prepared-catalog.cjs');
const [outArg = 'build/impact-fx', code = 'de_mirage', only = ''] = process.argv.slice(2);
const row = standardMaps.find(map => map.code === code);
if (!row) throw new Error(`Unknown map ${code}`);
const wanted = name => !only || only.split(',').includes(name);

// Runs in the page: finds a flat wall with an open floor before it, and gives the pictures what they need.
function setUp() {
  const perf = window.__strafePerf(), { course, nav, sites } = perf.mapSweep(), { renderer } = perf;
  const cast = (from, way, reach = 60) => {
    let best = null;
    for (let d = 0; d < reach && !best; d += 1) {
      const x = from[0] + way[0] * (d + 0.5), y = from[1] + way[1] * (d + 0.5), z = from[2] + way[2] * (d + 0.5);
      for (const s of course.nearbySolids(x, z, 1, y - 1, y + 1)) {
        let low = 0, high = reach, axis = -1;
        const center = [s.x, s.y, s.z], half = [s.w / 2, s.h / 2, s.d / 2];
        for (let a = 0; a < 3; a++) {
          if (Math.abs(way[a]) < 1e-9) { if (Math.abs(from[a] - center[a]) > half[a]) { low = Infinity; break; } continue; }
          const one = (center[a] - half[a] - from[a]) / way[a], two = (center[a] + half[a] - from[a]) / way[a];
          if (Math.min(one, two) > low) { low = Math.min(one, two); axis = a; }
          high = Math.min(high, Math.max(one, two));
        }
        if (low >= high || axis < 0 || (best && best.distance <= low)) continue;
        const normal = [0, 0, 0];
        normal[axis] = -Math.sign(way[axis]);
        best = { distance: low, normal, pos: from.map((v, a) => v + way[a] * low) };
      }
    }
    return best;
  };
  const turned = yaw => [-Math.sin(yaw), 0, -Math.cos(yaw)];
  const site = sites[0] ?? course.teamSpawns?.ct[0] ?? course.checkpoints[0];
  let spot = null;
  for (const node of (nav?.nodes ?? []).filter(entry => Math.hypot(entry.x - site.x, entry.z - site.z) < 25)) {
    const eye = [node.x, node.y + 1.6256, node.z];
    for (let quarter = 0; quarter < 4 && !spot; quarter++) {
      const yaw = quarter * Math.PI / 2, way = turned(yaw), hit = cast(eye, way, 8);
      if (!hit || hit.distance < 2.6 || hit.distance > 5 || hit.normal[1]) continue;
      const aside = [Math.cos(yaw), 0, -Math.sin(yaw)];
      const flat = [-1.3, -0.65, 0, 0.65, 1.3].every(s => [-0.8, 0, 0.7].every(h => {
        const from = eye.map((v, a) => v + aside[a] * s + (a === 1 ? h : 0)), other = cast(from, way, 8);
        return other && Math.abs(other.distance - hit.distance) < 0.02;
      }));
      if (flat) spot = { eye, yaw, way, aside, hit, floor: node.y };
    }
    if (spot) break;
  }
  if (!spot) throw new Error('No flat wall found.');
  const base = { x: spot.eye[0], y: spot.floor, z: spot.eye[2], eyeY: spot.eye[1], vx: 0, vz: 0, health: 100, weapon: 0, grounded: true, bots: [], yaw: spot.yaw, pitch: 0,
    equipAge: 9, fireAge: 9, reloadAge: Infinity, inspectAge: Infinity };
  window.impactTest = {
    ...spot, cast, base, sweep: perf.mapSweep(),
    look: (from, to) => ({ yaw: Math.atan2(from[0] - to[0], from[2] - to[2]), pitch: Math.atan2(to[1] - from[1], Math.hypot(to[0] - from[0], to[2] - from[2])) }),
    pose(from, to, fov = 90) { const turn = this.look(from, to); return { ...base, ...turn, cameraOverride: { x: from[0], y: from[1], z: from[2], ...turn, roll: 0, fov } }; },
    draw(pose, seconds, mode = 'free') { window.__strafePerf().drawUtility(pose, null, seconds, { mode }); },
    picture: () => renderer.domElement.toDataURL('image/jpeg', 0.93).split(',')[1],
    // Milliseconds of a frame, the median of many: on the GPU, and the page's own share.
    async cost(poseAt, mode) {
      const gl = renderer.getContext(), timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'), queries = [], cpu = [];
      for (let n = 0; n < 48; n++) {
        const query = timer && gl.createQuery();
        if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
        const started = performance.now();
        this.draw(poseAt(n / 480), 50 + n / 480, mode);
        cpu.push(performance.now() - started);
        if (query) { gl.endQuery(timer.TIME_ELAPSED_EXT); queries.push(query); }
        gl.flush();
        if (n % 4 === 3) await new Promise(resolve => setTimeout(resolve, 12));
      }
      const times = [];
      for (const query of queries) {
        for (let wait = 0; wait < 100 && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE); wait++) await new Promise(resolve => setTimeout(resolve, 5));
        times.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      }
      const middle = list => list.length ? Number(list.slice(8).sort((a, b) => a - b)[Math.floor((list.length - 8) / 2)].toFixed(3)) : null;
      return { gpu: middle(times), cpu: middle(cpu) };
    },
  };
  return { eye: spot.eye, wall: spot.hit.distance, size: [renderer.domElement.width, renderer.domElement.height], surfaces: course.wallSurfaces?.names };
}

const HE_GRENADE = 37; // its loadout slot
const SURFACES = ['concrete', 'brick', 'plaster', 'sheetrock', 'tile', 'metal', 'metalvent', 'wood', 'glass', 'dirt', 'sand', 'snow', 'carpet', 'plastic', 'asphalt'];
const outDir = path.resolve(outArg);
await fs.mkdir(outDir, { recursive: true });
const app = await launchApp(path.join(outDir, 'session'), { size: '1920x1080', benchmark: true });
const report = {};
const run = body => app.evaluate(`(async () => { const test = window.impactTest, { eye, way, aside, hit, floor, base } = test;
  const add = (a, b, k) => a.map((v, n) => v + b[n] * k), up = [0, 1, 0], wallAt = (s, h) => add(add(hit.pos, aside, s), up, h);
  ${body} })()`);
const draw = async (name, body) => {
  const picture = await run(`const [pose, seconds, mode] = (() => { ${body} })();
    for (let pass = 0; pass < 4; pass++) { test.draw(pose, seconds, mode); await new Promise(resolve => setTimeout(resolve, 25)); }
    test.draw(pose, seconds, mode); return test.picture();`);
  await fs.writeFile(path.join(outDir, `${name}.jpg`), Buffer.from(picture, 'base64'));
};
const marks = age => `const names = ${JSON.stringify(SURFACES)};
  const impacts = names.map((surface, n) => ({ pos: wallAt(-1.2 + 0.6 * (n % 5), 0.45 - 0.5 * Math.floor(n / 5)), normal: hit.normal, kind: 'wall', surface, age: ${age} }));
  return [{ ...test.pose(add(hit.pos, hit.normal, 1.9), hit.pos), impacts }, 50];`;
// A spray at the wall as the game would fire it: eleven AK rounds a tenth of a second apart, one more helmet hit and a scrape.
const spray = (weapon, gap, count) => `
  const shots = Array.from({ length: ${count} }, (_, n) => { const seconds = 50 - n * ${gap}, turn = [Math.sin(n * 2.1) * 0.12, Math.cos(n * 1.7) * 0.09];
    const to = add(add(hit.pos, aside, turn[0] * 5), up, turn[1] * 4);
    return { seconds, start: add(add(add(eye, way, 0.55), aside, 0.18), up, -0.14), end: to, impact: true, own: true, weapon: ${weapon}, smokes: n === 3 }; }).reverse();
  const at = now => ({ tracers: shots.filter(s => now - s.seconds >= 0 && now - s.seconds < 0.18).map(s => ({ ...s, age: now - s.seconds })),
    impacts: shots.filter(s => now >= s.seconds).map(s => ({ pos: s.end, normal: hit.normal, kind: 'wall', age: now - s.seconds })),
    shots: { rows: shots, until: shots.filter(s => s.seconds <= now).length, at: now, since: 0 } });`;
try {
  await app.waitForMenu();
  await app.setValue('map-choice', row.id);
  await app.setValue('lobby-mode', 'match');
  await app.evaluate(`document.getElementById('play-haven').click(), true`);
  await app.waitFor(`document.body.classList.contains('screen-live') || !document.getElementById('lobby-problem').hidden`, 300_000, 'the map');
  await sleep(2500);
  Object.assign(report, await app.evaluate(`(${setUp})()`));
  if (wanted('marks')) for (const age of [0.03, 0.1, 0.35, 1, 6]) await draw(`marks-${String(age).replace('.', '_')}`, marks(age));
  if (wanted('body')) {
    for (const age of [0.03, 0.12, 0.3]) {
      await draw(`body-${String(age).replace('.', '_')}`, `const spot = add(hit.pos, hit.normal, 1);
        const impacts = ['flesh', 'headshot', 'headshot'].map((kind, n) => ({ pos: add(spot, aside, -0.9 + n * 0.9), normal: aside.map(v => -v), kind, ...(n === 2 && { surface: 'helmet' }), age: ${age} }));
        return [{ ...test.pose(add(hit.pos, hit.normal, 2.8), hit.pos), impacts }, 50];`);
    }
  }
  if (wanted('spray')) {
    await draw('spray-pov', `${spray(0, 0.1, 11)} return [{ ...base, ...at(50.03) }, 50.03, 'pov'];`);
    await draw('spray-side', `${spray(0, 0.1, 11)} return [{ ...test.pose(add(add(eye, aside, -1.2), way, -0.6), add(add(eye, way, 1.6), up, -0.6)), ...at(50.012) }, 50.012];`);
    await draw('casings', `${spray(0, 0.1, 11)} return [{ ...test.pose(add(add(eye, aside, 0.6), up, -0.9), [eye[0] + aside[0] * 2.3 + way[0] * 0.7, floor, eye[2] + aside[2] * 2.3 + way[2] * 0.7], 60), ...at(50.4) }, 50.4];`);
    await draw('sniper', `${spray(12, 1.4, 2)} return [{ ...test.pose(add(add(eye, aside, -1.4), way, -0.4), add(eye, way, 2)), ...at(50.35) }, 50.35];`);
    await draw('smoke-pov', `${spray(0, 0.1, 11)} return [{ ...base, ...at(51.2) }, 51.2, 'pov'];`);
  }
  if (wanted('tracers')) {
    // A dozen bullets on their way down the longest open line from here, seen from beside their path.
    await draw('tracers', `const open = Array.from({ length: 24 }, (_, n) => [Math.sin(n * Math.PI / 12), 0, -Math.cos(n * Math.PI / 12)])
        .map(line => ({ line, far: test.cast(eye, line, 45)?.distance ?? 45 })).sort((a, b) => b.far - a.far)[0];
      const right = [-open.line[2], 0, open.line[0]], start = add(eye, open.line, 1.2);
      const tracers = Array.from({ length: 24 }, (_, n) => ({ start, end: add(add(add(eye, open.line, open.far), right, (n % 6 - 2.5) * 1.1), up, Math.floor(n / 6) * 0.5 - 0.7), impact: true, shooter: 0, weapon: 0, age: 0.012 + 0.003 * n }));
      return [{ ...test.pose(add(add(eye, right, 0.9), up, 0.35), add(eye, open.line, 20), 70), tracers }, 50];`);
  }
  if (wanted('cost')) {
    // The camera turns in all of them: a picture that stands still is not drawn again.
    const turning = `const turned = more => ({ ...base, yaw: base.yaw + more * 0.5 });`;
    const quiet = await run(`${turning} return test.cost(turned, 'pov');`);
    const busy = await run(`${turning} ${spray(0, 0.1, 20)} return test.cost(more => ({ ...turned(more), ...at(50 + more) }), 'pov');`);
    const again = await run(`${turning} return test.cost(turned, 'pov');`);
    report.cost = { quiet, busy, again };
  }
  if (wanted('live')) {
    // A few seconds of a real fight: the player fires into bots that fire back.
    await app.evaluate(`window.__strafePerf().playWithoutLock(true)`);
    await sleep(600);
    const mouse = type => app.evaluate(`document.dispatchEvent(new MouseEvent('${type}', { button: 0, bubbles: true, cancelable: true })), true`);
    await app.evaluate(`(() => { const perf = window.__strafePerf(); for (let id = 0; id < 9; id++) perf.placeBot(id, 7 + id); return true; })()`);
    await mouse('mousedown');
    await sleep(900);
    await app.shot('live-fight');
    await sleep(700);
    await mouse('mouseup');
    await sleep(250);
    await app.shot('live-after');
    report.sound = await app.evaluate(`window.__strafePerf().worldSound()`);
    report.live = await app.evaluate(`(() => { const { impacts, shots } = window.__strafePerf().worldTraces(); return { impacts: impacts.length, kinds: [...new Set(impacts.map(e => e.kind + ':' + (e.surface ?? '-')))], shots: shots.length,
      smokes: shots.filter(s => s.smokes).length, graze: impacts.filter(e => e.graze !== undefined).length }; })()`);
  }
} catch (error) {
  report.error = error.message;
  await app.shot('failed').catch(() => {});
  process.exitCode = 1;
}
report.pageErrors = app.consoleErrors.slice(0, 8);
await app.close();

const takePath = path.join(outDir, 'check.take.json');
const take = wanted('take') && JSON.parse(await fs.readFile(takePath, 'utf8').catch(() => 'null'));
if (take) {
  const editor = await launchApp(path.join(outDir, 'editor'), { size: '1600x900' });
  const result = report.take = {};
  // The player's shot with the most shots of bots right after it.
  const fired = tick => take.frames.slice(tick, tick + take.tickRate * 1.2).flatMap(frame => frame.bots ?? []).filter(bot => bot[6]).length;
  const tick = take.frames.flatMap((frame, n) => frame.tracer && n + take.tickRate * 1.3 < take.frames.length ? [n] : []).sort((a, b) => fired(b) - fired(a))[0];
  const at = tick / take.tickRate;
  // The same take with a channel that says what went on around the player: steps, a bot's burst and a grenade.
  const { x, y, z, yaw } = take.frames[tick], ahead = (far, up = 0, aside = 0) => [x - Math.sin(yaw) * far + Math.cos(yaw) * aside, y + up, z - Math.cos(yaw) * far - Math.sin(yaw) * aside];
  const rows = [-0.2, 0.1, 0.4, 0.7].map((s, n) => ({ tick: tick + s * take.tickRate, type: 'step', pos: ahead(4, 0, 3 - n), data: { surface: 'dirt', gain: 1, foot: n % 2 ? 'left' : 'right', actor: 0 } }));
  for (let n = 0; n < 4; n++) {
    const when = tick + (0.3 + n * 0.1) * take.tickRate, from = ahead(9, 1.5, 2), to = ahead(0.5, 0.02, -1 + n * 0.3);
    rows.push({ tick: when, type: 'shot', pos: from, data: { actor: 0, to, impact: true, weapon: 0 } }, { tick: when, type: 'impact', pos: to, data: { kind: 'wall', normal: [0, 1, 0], surface: 'concrete', actor: 0 } });
  }
  rows.push({ tick: tick + 0.8 * take.tickRate, type: 'detonate', pos: ahead(8, 0.1), data: { id: 1, slot: HE_GRENADE, seed: 7 } });
  const busyPath = path.join(outDir, 'check-events.take.json');
  await fs.writeFile(busyPath, JSON.stringify({ ...take, takeEvents: { version: 1, rows: rows.sort((a, b) => a.tick - b.tick) } }));
  const exportClip = async () => {
    await editor.setValue('video-resolution', '720');
    await editor.setValue('video-fps', '30');
    await editor.setValue('video-speed', '1');
    await editor.evaluate(`(() => { const seek = document.getElementById('seek');
      seek.value = '${at + 1.2}'; seek.dispatchEvent(new Event('input')); document.getElementById('mark-out').click();
      seek.value = '${Math.max(0, at - 0.3)}'; seek.dispatchEvent(new Event('input')); document.getElementById('mark-in').click(); document.getElementById('status').textContent = ''; document.getElementById('video').click(); return true; })()`);
    await editor.waitFor(`/Saved|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 200_000, 'the export');
    return editor.evaluate(`document.getElementById('status').textContent`);
  };
  try {
    await editor.waitForMenu();
    await sleep(1500);
    await editor.openTake(takePath);
    await sleep(2500);
    const seek = seconds => editor.setValue('seek', seconds, 'input');
    await editor.setValue('camera', 'pov');
    // The same moment reached from before and from after must be the same picture.
    const pictures = [];
    for (const before of [0, Math.min(at + 3, take.frames.length / take.tickRate - 0.1)]) {
      await seek(before);
      await sleep(500);
      await seek(at + 0.05);
      await sleep(900);
      const name = `review-from-${before ? 'after' : 'before'}`;
      await editor.shot(name);
      pictures.push((await fs.readFile(path.join(outDir, 'editor', `${name}.png`))).toString('base64'));
    }
    result.shotAt = at;
    // Of the middle of the stage, 0 to 255: the mean and the largest difference of a channel.
    result.scrubDifference = await editor.evaluate(`(async () => { const read = async data => { const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const box = document.getElementById('stage').getBoundingClientRect(), c = new OffscreenCanvas(box.width * 0.8 | 0, box.height * 0.6 | 0), x = c.getContext('2d');
      x.drawImage(image, -(box.x + box.width * 0.1), -(box.y + box.height * 0.2)); return x.getImageData(0, 0, c.width, c.height).data; };
      const one = await read('${pictures[0]}'), two = await read('${pictures[1]}'); let sum = 0, most = 0, bright = 0;
      for (let n = 0; n < one.length; n++) { const off = Math.abs(one[n] - two[n]); sum += off; if (off > most) most = off; bright += one[n]; }
      return { mean: sum / one.length, most, brightness: bright / one.length }; })()`).catch(error => error.message);
    result.exported = [await exportClip()];
    await editor.openTake(busyPath);
    await sleep(2500);
    for (const more of [0.35, 0.62, 1]) {
      await seek(at + more);
      await sleep(700);
      await editor.shot(`events-${String(more).replace('.', '_')}`);
    }
    result.exported.push(await exportClip());
    result.files = await fs.readdir(editor.saveDir);
  } catch (error) {
    result.error = error.message;
    await editor.shot('failed').catch(() => {});
    process.exitCode = 1;
  }
  result.pageErrors = editor.consoleErrors.slice(0, 8);
  await editor.close();
}
await fs.writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
process.exit();

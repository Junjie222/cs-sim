// How fast maps are drawn and why: walks every map with the app's own benchmark tour and five bots in the hidden window
// (app-session.mjs) and writes one table, build/map-speed/table.txt, with every number in result.json beside it.
// The profile is one of its own, so the settings and takes of the installed app stay as they are.
//
// usage: node tools/smoke/map-speed.mjs [maps] [switches]
//   maps               codes or names, in this order; default: csgo_de_mirage csgo_de_nuke csgo_de_cbble csgo_de_canals and the first again
//   --session          one start of the app for all maps instead of a fresh one for each
//   --try a,b,c        after the plain walk, short walks with one switch each, named as below without the dashes (msaa=0)
//   --passes           time every pass on the graphics card by itself (dynamic resolution is off then)
//   --seconds 20       length of the plain walk; --try-seconds 5; --most 45 is the most a map is measured for
//   --anyway           also when another program keeps the graphics card busy
//   --check            only say what would be done
// Switches, for the whole run or in --try:
//   --msaa 8  --scale 1  --resolution auto  --detail ultra  --latency 2  --size 1920x1080  (the last three not in --try)
//   --no-shadow-redraw  the sun's shadow map stays as it was first drawn
//   --no-water          water and foam are left out
//   --no-see-through    everything see-through is left out
//   --no-world          the map's batches are left out
//   --no-bots           the bots are not drawn; they still play
//   --no-outlines       no bots through walls
//   --no-culling        the map is culled by the picture's edges alone, batch by batch
//   --no-occlusion      no occlusion queries
//   --no-sort           the pieces of the map are drawn as they lie, not nearest first
import { execFile, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { TICK_RATE } from '../../src/movement.mjs';
import { launchApp, sleep } from './app-session.mjs';

const { standardMaps } = createRequire(import.meta.url)('../../src/prepared-catalog.cjs');
export const PAGE_SWITCHES = Object.freeze(['no-shadow-redraw', 'no-water', 'no-see-through', 'no-world', 'no-bots', 'no-culling', 'no-occlusion', 'no-sort']);
const CONTROLS = { msaa: ['0', '2', '4', '8'], scale: ['0.33', '0.5', '0.59', '0.65', '0.67', '0.77', '0.85', '1'], resolution: ['off', 'auto'],
  detail: ['original', 'medium', 'high', 'ultra'], latency: ['0', '1', '2'] };
const WHOLE_RUN = ['detail', 'latency', 'size'];
const DEFAULT_MAPS = ['csgo_de_mirage', 'csgo_de_nuke', 'csgo_de_cbble', 'csgo_de_canals', 'csgo_de_mirage'];
const MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

/** One change of --try: { name, page (a switch in the page) } or { name, control, value }. */
export function parseTry(text) {
  const [name, value] = text.replace(/^--/, '').split('=');
  if (name === 'no-outlines' || PAGE_SWITCHES.includes(name)) {
    if (value !== undefined) throw new Error(`${name} takes no value`);
    return name === 'no-outlines' ? { name, control: 'outlines', value: false } : { name, page: name };
  }
  if (WHOLE_RUN.includes(name) || !CONTROLS[name]?.includes(value)) throw new Error(`${text} is not a switch for --try`);
  return { name: `${name}=${value}`, control: name, value };
}

export function parseArguments(list) {
  const options = { maps: [], session: false, passes: false, anyway: false, check: false, seconds: 20, trySeconds: 5, most: 45, tries: [],
    page: [], msaa: '8', scale: '1', resolution: 'auto', detail: 'ultra', latency: '2', size: '1920x1080', outlines: true };
  for (let i = 0; i < list.length; i++) {
    const word = list[i], name = word.slice(2);
    const next = () => { if (list[i + 1] === undefined) throw new Error(`${word} needs a value`); return list[++i]; };
    if (!word.startsWith('--')) {
      const map = standardMaps.find(row => [row.code, row.id, row.name].some(value => value.toLowerCase() === word.toLowerCase()));
      if (!map) throw new Error(`no map is called ${word}`);
      options.maps.push(map);
    } else if (['session', 'passes', 'anyway', 'check'].includes(name)) options[name] = true;
    else if (name === 'try') options.tries.push(...next().split(',').filter(Boolean).map(parseTry));
    else if (['seconds', 'try-seconds', 'most'].includes(name)) {
      const value = Number(next());
      if (!(value >= 1 && value <= 600)) throw new Error(`${word} needs a number of seconds`);
      options[name === 'try-seconds' ? 'trySeconds' : name] = value;
    } else if (name === 'no-outlines') options.outlines = false;
    else if (PAGE_SWITCHES.includes(name)) options.page.push(name);
    else if (name === 'size') { options.size = next(); if (!/^\d{3,4}x\d{3,4}$/.test(options.size)) throw new Error('--size needs <width>x<height>'); }
    else if (CONTROLS[name]) { options[name] = next(); if (!CONTROLS[name].includes(options[name])) throw new Error(`${word} is one of ${CONTROLS[name].join(', ')}`); }
    else throw new Error(`unknown switch ${word}`);
  }
  if (!options.maps.length) options.maps = DEFAULT_MAPS.map(code => standardMaps.find(row => row.code === code));
  // The app times whole frames for its dynamic resolution, and a card times one thing at a time.
  if (options.passes) options.resolution = 'off';
  return options;
}

const middle = (list, part = 0.5) => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] : NaN; };
const mean = list => list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : NaN;

/** One row of the table from the drawn frames of a walk ({ now, viewTime, renderMs, simulationMs, calls, triangles, resolution, gpuMs }) and what the page counted. */
export function summarize(frames, counts = {}) {
  const gaps = frames.slice(1).map((row, i) => row.now - frames[i].now), slowest = [...gaps].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(gaps.length / 100)));
  const drawn = Math.max(1, counts.frames ?? frames.length), of = key => frames.map(row => row[key]).filter(Number.isFinite);
  // The clock of the round moves in ticks: behind the real one, ticks were dropped.
  const real = (frames.at(-1).now - frames[0].now) / 1000, played = frames.at(-1).viewTime - frames[0].viewTime;
  return { frames: frames.length, fps: 1000 / mean(gaps), low: 1000 / mean(slowest), frameMs: middle(gaps), drawMs: middle(of('renderMs')), computeMs: middle(of('simulationMs')), ticks: played * TICK_RATE / gaps.length, clock: played / real,
    gpuMs: middle(of('gpuMs')), calls: middle(of('calls')), ranges: (counts.ranges ?? NaN) / drawn, triangles: middle(of('triangles')), shadows: counts.shadows ?? NaN,
    scale: middle(of('resolution')), least: Math.min(...of('resolution')), passes: Object.fromEntries(Object.entries(counts.passes ?? {}).map(([name, ms]) => [name, ms / Math.max(1, counts.timed)])) };
}

const COLUMNS = [['map', row => row.map], ['switch', row => row.name], ['fps', row => row.fps, 0], ['1% low', row => row.low, 0], ['frame ms', row => row.frameMs, 1], ['draw cpu', row => row.drawMs, 1],
  ['compute cpu', row => row.computeMs, 1], ['ticks', row => row.ticks, 1], ['clock', row => row.clock, 2], ['gpu ms', row => row.gpuMs, 1], ['calls', row => row.calls, 0], ['pieces', row => row.ranges, 0], ['triangles', row => row.triangles, 0],
  ['shadow maps', row => row.shadows, 0], ['scale', row => row.scale, 2], ['least', row => row.least, 2], ['card MB', row => row.card?.used, 0], ['card free', row => row.card && row.card.total - row.card.used, 0]];
export function table(rows) {
  const passes = [...new Set(rows.flatMap(row => Object.keys(row.passes ?? {})))];
  const columns = [...COLUMNS, ...passes.map(name => [`${name} gpu`, row => row.passes?.[name], 2])];
  const cells = [columns.map(([name]) => name), ...rows.map(row => row.error ? [row.map, row.name ?? '', row.error] :
    columns.map(([, read, digits]) => { const value = read(row); return typeof value === 'number' ? Number.isFinite(value) ? value.toFixed(digits) : '-' : value ?? '-'; }))];
  const wide = columns.map((_, i) => Math.max(...cells.filter(row => row.length === columns.length).map(row => row[i].length)));
  return cells.map(row => row.length === columns.length ? row.map((cell, i) => i < 2 ? cell.padEnd(wide[i]) : cell.padStart(wide[i])).join('  ') : row.join('  ')).join('\n');
}

/** Runs in the page: counts what the app cannot tell, and puts the switches on and off. */
export function install() {
  const { renderer, scene, camera } = window.__strafePerf(), gl = renderer.getContext();
  const speed = window.__mapSpeed ??= { undo: [] };
  for (const back of speed.undo.splice(0).reverse()) back();
  speed.release?.();
  const visibility = scene.userData.staticVisibility, counts = speed.counts = { frames: 0, ranges: 0, shadows: 0, passes: {}, timed: 0 };
  const undo = [], replace = (owner, name, make) => {
    if (!owner?.[name]) return;
    const own = Object.hasOwn(owner, name), before = owner[name];
    owner[name] = make(before);
    undo.push(() => { if (own) owner[name] = before; else delete owner[name]; });
  };
  const timer = speed.passes && gl.getExtension('EXT_disjoint_timer_query_webgl2'), stack = [], free = [], waiting = [];
  let running = null, sampled = false;
  const time = name => {
    if (running) { gl.endQuery(timer.TIME_ELAPSED_EXT); waiting.push(running); running = null; }
    if (!name || !sampled) return;
    running = { query: free.pop() ?? gl.createQuery(), name, counts };
    gl.beginQuery(timer.TIME_ELAPSED_EXT, running.query);
  };
  const inside = (name, run) => {
    if (!timer) return run();
    stack.push(name); time(name);
    try { return run(); } finally { stack.pop(); time(stack.at(-1)); }
  };
  replace(renderer.info, 'reset', reset => function() {
    counts.frames++;
    while (waiting.length && gl.getQueryParameter(waiting[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { query, name, counts: owner } = waiting.shift();
      owner.passes[name] = (owner.passes[name] ?? 0) + gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      free.push(query);
    }
    sampled = Boolean(timer) && counts.frames % 4 === 0 && waiting.length < 64;
    if (sampled) counts.timed++;
    return reset.call(this);
  });
  replace(gl.getExtension('WEBGL_multi_draw'), 'multiDrawElementsWEBGL', draw => function(...rest) { counts.ranges += rest[6]; return draw.apply(this, rest); });
  replace(gl, 'drawElements', draw => function(...rest) { counts.ranges++; return draw.apply(this, rest); });
  replace(renderer.shadowMap, 'render', draw => function(lights, ...rest) {
    const due = this.enabled && (this.autoUpdate || this.needsUpdate) ? lights.filter(({ shadow }) => shadow && (shadow.autoUpdate || shadow.needsUpdate)).length : 0;
    counts.shadows += due;
    return due ? inside('shadow', () => draw.call(this, lights, ...rest)) : draw.call(this, lights, ...rest);
  });
  if (timer) {
    replace(renderer, 'render', draw => function(what, eye) { return inside(what === scene && eye === camera ? 'world' : what.name === 'FirstPersonViewmodels' ? 'gun' : 'other', () => draw.call(this, what, eye)); });
    replace(gl, 'blitFramebuffer', draw => function(...rest) { return inside('resolve', () => draw.apply(this, rest)); });
    replace(visibility, 'testOcclusion', draw => function(...rest) { return inside('occlusion', () => draw.apply(this, rest)); });
  }
  speed.release = () => { stack.length = 0; if (running) time(); for (const back of undo.splice(0).reverse()) back(); };
  const leaveOut = wanted => {
    const kept = [];
    scene.traverse(node => { if (node.isMesh && wanted(node, [node.material].flat().filter(Boolean))) { kept.push([node, node.layers.mask]); node.layers.mask = 0; } });
    speed.undo.push(() => { for (const [node, mask] of kept) node.layers.mask = mask; });
    return kept.length;
  };
  const swap = (owner, name, make) => { const own = Object.hasOwn(owner, name), before = owner[name]; owner[name] = make(before); speed.undo.push(() => { if (own) owner[name] = before; else delete owner[name]; }); return 1; };
  const switches = {
    'no-shadow-redraw': () => { let found = 0; scene.traverse(({ shadow, castShadow }) => { if (shadow && castShadow) { const { autoUpdate } = shadow; found++; shadow.autoUpdate = false;
      Object.defineProperty(shadow, 'needsUpdate', { configurable: true, enumerable: true, get: () => false, set() {} });
      speed.undo.push(() => { shadow.autoUpdate = autoUpdate; Object.defineProperty(shadow, 'needsUpdate', { configurable: true, enumerable: true, writable: true, value: false }); }); } }); return found; },
    'no-water': () => leaveOut((_, materials) => materials.some(({ name, userData }) => userData.csMirror || userData.csFoam || /water/i.test(userData.vmat?.ShaderName ?? name ?? ''))),
    'no-see-through': () => leaveOut((_, materials) => materials.some(material => material.transparent)),
    'no-world': () => leaveOut(node => node.userData.worldBatch),
    'no-bots': () => leaveOut(node => node.isSkinnedMesh),
    'no-culling': () => visibility ? swap(visibility, 'cull', () => () => {}) && swap(visibility, 'testOcclusion', () => () => {}) : 0,
    'no-occlusion': () => visibility ? swap(visibility, 'cull', cull => (frustum, eye, limit, _renderer, seenBy) => cull.call(visibility, frustum, eye, limit, null, seenBy)) : 0,
    'no-sort': () => { globalThis.strafeWorldSort = false; speed.undo.push(() => { delete globalThis.strafeWorldSort; }); return 1; },
  };
  const found = Object.fromEntries((speed.wanted ?? []).map(name => [name, switches[name]()]));
  const names = gl.getExtension('WEBGL_debug_renderer_info');
  return { found, timer: Boolean(timer), canvas: `${renderer.domElement.width}x${renderer.domElement.height}`, card: names && gl.getParameter(names.UNMASKED_RENDERER_WEBGL),
    pieces: visibility?.occlusionStats?.(), memory: { ...renderer.info.memory }, batched: Boolean(scene.getObjectByName('World batches')) };
}

const SMI = ['--query-gpu=memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'];
const readCard = text => { const [used, total, busy] = String(text ?? '').split('\n')[0].split(',').map(Number); return Number.isFinite(busy) ? { used, total, busy } : null; };
const cardNow = () => promisify(execFile)('nvidia-smi', SMI, { windowsHide: true }).then(({ stdout }) => readCard(stdout), () => null);

async function build() {
  const { build: bundle } = await import('esbuild');
  await bundle({ entryPoints: ['src/app.mjs'], bundle: true, platform: 'browser', format: 'iife', outfile: 'build/renderer.js', logLevel: 'error' });
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const plan = [{ name: options.page.join(' ') || 'as set', seconds: options.seconds }, ...options.tries.map(row => ({ ...row, seconds: options.trySeconds }))];
  // Every walk stands still for a moment first.
  const lead = 2, fits = [];
  let sum = 0;
  for (const walk of plan) { if (fits.length && sum + walk.seconds + lead > options.most) break; sum += walk.seconds + lead; fits.push(walk); }
  const leftOut = plan.slice(fits.length).map(walk => walk.name);
  console.log(`${options.maps.map(map => map.code).join(', ')}; ${options.session ? 'one start for all' : 'a fresh start each'}; ${fits.map(walk => `${walk.name} ${walk.seconds} s`).join(', ')}; about ${sum} s a map without loading`);
  if (leftOut.length) console.log(`does not fit into ${options.most} s a map: ${leftOut.join(', ')} (--most)`);
  if (options.check) return;
  if (!existsSync(process.env.CSSIM_ELECTRON || 'node_modules/electron/dist/electron.exe')) throw new Error('There is no Electron here: set CSSIM_ELECTRON to an electron.exe, or run npm install.');
  const before = readCard(spawnSync('nvidia-smi', SMI, { windowsHide: true, encoding: 'utf8' }).stdout);
  console.log(before ? `card before the start: ${before.used} of ${before.total} MB in use, ${before.busy} % busy` : 'nvidia-smi does not answer: nothing is known about the load of other programs');
  if (before && (before.busy > 25 || before.used > before.total / 2) && !options.anyway) throw new Error('Another program uses the graphics card. Close it, or add --anyway.');
  await build();
  const out = path.resolve('build', 'map-speed');
  await fs.mkdir(out, { recursive: true });
  const rows = [], starts = [];
  let app = null, seen = [];
  const save = async () => {
    await fs.writeFile(path.join(out, 'table.txt'), `${table(rows)}\n`);
    await fs.writeFile(path.join(out, 'result.json'), JSON.stringify({ options: { ...options, maps: options.maps.map(map => map.code) }, before, starts, rows }, null, 1));
  };
  const open = async () => {
    app = await launchApp(out, { benchmark: true, size: options.size });
    seen = [];
    app.onEvent = (method, params) => { if (method === 'Runtime.consoleAPICalled' && ['info', 'log', 'warning', 'error'].includes(params.type)) seen.push(params.args.map(arg => arg.value ?? arg.description).join(' ').slice(0, 600)); };
    await app.waitForMenu();
    const [width, height] = options.size.split('x').map(Number);
    await app.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    for (const [id, value] of [['world-detail', options.detail], ['latency-mode', options.latency]]) await app.setValue(id, value);
  };
  const control = async (name, value) => {
    if (name === 'outlines') await app.evaluate(`(() => { const box = document.getElementById('bot-esp'); box.checked = ${Boolean(value)}; box.dispatchEvent(new Event('change')); return true; })()`);
    else await app.setValue({ msaa: 'msaa', scale: 'render-scale', resolution: 'dynamic-resolution' }[name], value);
  };
  const active = `window.__strafeBenchmark.active()`;
  async function walk({ name, page, control: changed, value, seconds }, map) {
    for (const key of ['msaa', 'scale', 'resolution', 'outlines']) await control(key, key === changed ? value : options[key]);
    const wanted = [...options.page, ...(page ? [page] : [])];
    await app.evaluate(`window.__mapSpeed = Object.assign(window.__mapSpeed ?? { undo: [] }, { wanted: ${JSON.stringify(wanted)}, passes: ${options.passes} }), true`);
    await app.evaluate(`document.getElementById('run-benchmark').click(), true`);
    if (!await app.evaluate(active)) throw new Error('The walk did not start.');
    // The bots' models join the scene with the first frame.
    await sleep(700);
    const start = await app.evaluate(`(${install})()`);
    await sleep(lead * 1000 - 700);
    await app.evaluate(`(() => { const { counts } = window.__mapSpeed; Object.assign(counts, { frames: 0, ranges: 0, shadows: 0, timed: 0, passes: {} }); window.__strafeTrace = []; return true; })()`);
    const until = Date.now() + seconds * 1000;
    await sleep(seconds * 500);
    const card = await cardNow();
    while (Date.now() < until && await app.evaluate(active)) await sleep(Math.min(250, Math.max(1, until - Date.now())));
    const { frames, counts } = await app.evaluate(`(() => { const frames = window.__strafeTrace; window.__strafeTrace = null;
      return { counts: window.__mapSpeed.counts, frames: frames.map(({ now, viewTime, renderMs, simulationMs, calls, triangles, resolution, gpuMs, gpuDoneMs, queued, programs, textures }) =>
        ({ now, viewTime, renderMs, simulationMs, calls, triangles, resolution, gpuMs, gpuDoneMs, queued, programs, textures })) }; })()`);
    if (await app.evaluate(active)) await app.tap('Escape');
    if (frames.length < 5) throw new Error(`Only ${frames.length} frames were drawn.`);
    const row = { map: map.code, name, ...summarize(frames, counts), card, start, programs: [frames[0].programs, frames.at(-1).programs], textures: [frames[0].textures, frames.at(-1).textures],
      gpuDoneMs: middle(frames.map(entry => entry.gpuDoneMs).filter(Number.isFinite)), queued: middle(frames.map(entry => entry.queued)),
      glError: await app.evaluate(`window.__strafePerf().renderer.getContext().getError()`) };
    rows.push(row);
    console.log(`${map.code} ${name}: ${row.fps.toFixed(0)} fps, 1% low ${row.low.toFixed(0)}, draw ${row.drawMs.toFixed(1)} ms, compute ${row.computeMs.toFixed(1)} ms, card ${row.gpuMs.toFixed(1)} ms, ${start.canvas}, switches found ${JSON.stringify(start.found)}`);
  }
  try {
    for (const map of options.maps) {
      try {
        if (!app) await open();
        else {
          await app.evaluate(`window.__mapSpeed?.release?.(), window.__mapSpeed = undefined, true`);
          await app.evaluate(`document.getElementById('return-menu').click(), true`);
          await app.waitFor(`document.body.classList.contains('screen-menu')`, 20_000, 'the menu');
        }
        const said = seen.length, started = Date.now();
        await app.setValue('map-choice', map.id);
        if (await app.evaluate(`document.getElementById('map-choice').value`) !== map.id) throw new Error('The lobby does not offer this map.');
        await app.setValue('lobby-mode', 'match');
        await app.setValue('lobby-team', 'ct');
        await app.evaluate(`document.getElementById('play-haven').click(), true`);
        await app.waitFor(`(document.body.classList.contains('screen-live') && !document.getElementById('run-benchmark').disabled) || !document.getElementById('lobby-problem').hidden`, 240_000, 'the map');
        if (!await app.evaluate(`document.body.classList.contains('screen-live')`)) throw new Error(await app.evaluate(`document.getElementById('lobby-problem').innerText.replace(/\\s+/g, ' ')`));
        starts.push({ map: map.code, loadSeconds: (Date.now() - started) / 1000, said: seen.slice(said).filter(line => /batches|mesh by mesh|WebGL|GL_|error|warning/i.test(line)).slice(0, 20) });
        if (await app.evaluate(`!document.getElementById('buy').hidden`)) await app.tap('Escape');
        for (const one of fits) await walk(one, map);
      } catch (error) {
        rows.push({ map: map.code, error: error.message });
        console.error(`${map.code}: ${error.message}`);
        process.exitCode = 1;
        await app?.close();
        app = null;
      }
      if (app && !options.session) { starts.at(-1).errors = app.consoleErrors.slice(0, 5); await app.close(); app = null; }
      await save();
    }
  } finally { await app?.close(); }
  console.log(`\n${table(rows)}\n\n${path.join(out, 'table.txt')}`);
  for (const start of starts) console.log(`${start.map}: loaded in ${start.loadSeconds.toFixed(0)} s; ${start.said.join(' | ') || 'nothing about batches was said'}`);
}

if (MAIN) await main().then(() => process.exit(), error => { console.error(error.message); process.exit(1); });

import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { install, parseArguments, parseTry, summarize, table } from '../tools/smoke/map-speed.mjs';
import { createRecordingContext, WebGL2RenderingContext } from '../tools/smoke/recording-webgl.mjs';

test('the maps, the switches and what may be tried after the plain walk', () => {
  const plain = parseArguments([]);
  assert.equal(plain.maps.length, 5);
  assert.equal(plain.maps[0], plain.maps[4], 'the first map once more at the end tells a slow map from a slow hour');
  assert.deepEqual([plain.msaa, plain.scale, plain.resolution, plain.detail, plain.size, plain.outlines], ['8', '1', 'auto', 'ultra', '1920x1080', true]);
  const own = parseArguments(['csgo_de_canals', '--msaa', '0', '--no-water', '--no-outlines', '--try', 'no-sort,scale=0.5', '--passes']);
  assert.deepEqual([own.maps.length, own.msaa, own.page, own.outlines, own.resolution], [1, '0', ['no-water'], false, 'off']);
  assert.deepEqual(own.tries, [{ name: 'no-sort', page: 'no-sort' }, { name: 'scale=0.5', control: 'scale', value: '0.5' }]);
  for (const wrong of ['detail=ultra', 'msaa=3', 'no-water=1', 'water']) assert.throws(() => parseTry(wrong));
  for (const wrong of [['nowhere'], ['--msaa', '3'], ['--msaa'], ['--seconds', 'x'], ['--size', 'big'], ['--water']]) assert.throws(() => parseArguments(wrong));
});

test('a walk becomes a row: rate, slowest frames, and whether the round kept up with the clock', () => {
  const frames = Array.from({ length: 101 }, (_, i) => ({ now: i * 10 + (i === 100 ? 40 : 0), viewTime: i * 0.0078125, renderMs: 2, simulationMs: 0.5, calls: 60, triangles: 1e6, resolution: i < 50 ? 1 : 0.7, gpuMs: i ? 6 : NaN }));
  const row = summarize(frames, { frames: 101, ranges: 10100, shadows: 1, timed: 25, passes: { world: 100 } });
  assert.ok(Math.abs(row.fps - 100 / 1.04) < 1e-6 && row.low === 20);
  assert.deepEqual([row.frameMs, row.drawMs, row.computeMs, row.gpuMs, row.calls, row.ranges, row.shadows, row.least, row.passes.world], [10, 2, 0.5, 6, 60, 100, 1, 0.7, 4]);
  assert.equal(row.ticks, 1);
  assert.ok(Math.abs(row.clock - 0.78125 / 1.04) < 1e-9);
  const lines = table([{ map: 'one', name: 'as set', ...row, card: { used: 900, total: 1000 } }, { map: 'two', error: 'did not load' }]).split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /map .*fps .*card free .*world gpu/);
  assert.match(lines[2], /two.*did not load/);
});

test('the switches change the picture and leave no trace', () => {
  const { WebGL2RenderingContext: known, window: page } = globalThis;
  globalThis.WebGL2RenderingContext = WebGL2RenderingContext;
  globalThis.window = globalThis;
  try {
    const canvas = { width: 64, height: 64, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => gl };
    const { gl } = createRecordingContext(canvas, {});
    const renderer = new THREE.WebGLRenderer({ canvas, context: gl }), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight();
    renderer.info.autoReset = false; renderer.shadowMap.enabled = true;
    camera.position.z = 6; sun.castShadow = true; sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = true;
    const mesh = (name, options) => { const node = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name, ...options })); node.castShadow = true; scene.add(node); return node; };
    const wall = mesh('wall'), lake = mesh('lake_water'), pane = mesh('pane', { transparent: true });
    const culls = [];
    scene.userData.staticVisibility = { cull: (...rest) => culls.push(rest), testOcclusion() {}, occlusionStats: () => ({}) };
    scene.add(sun);
    const own = [renderer.render, renderer.info.reset, renderer.shadowMap.render, gl.drawElements];
    globalThis.__strafePerf = () => ({ renderer, scene, camera });
    const run = (wanted, frames = 1) => {
      globalThis.__mapSpeed = Object.assign(globalThis.__mapSpeed ?? { undo: [] }, { wanted, passes: false });
      const start = install();
      for (let i = 0; i < frames; i++) { renderer.info.reset(); scene.userData.staticVisibility.cull(1, 2, 3, 'queries', camera); renderer.render(scene, camera); }
      return { ...globalThis.__mapSpeed.counts, found: start.found };
    };
    const first = run([], 3);
    assert.deepEqual([first.frames, first.shadows], [3, 1]);
    assert.equal(first.ranges, 3 * 3 + 3, 'three meshes a frame, and once each into the shadow map');
    assert.equal(run(['no-water']).ranges, 2);
    assert.equal(lake.layers.mask, 0);
    assert.equal(run(['no-see-through']).ranges, 2);
    assert.deepEqual([wall, lake, pane].map(node => node.layers.mask), [1, 1, 0]);
    culls.length = 0;
    run(['no-occlusion']); assert.equal(culls[0][3], null);
    run(['no-culling']); assert.equal(culls.length, 1);
    sun.shadow.needsUpdate = true;
    const still = run(['no-shadow-redraw']);
    sun.shadow.needsUpdate = true;
    assert.deepEqual([still.found['no-shadow-redraw'], still.shadows, sun.shadow.needsUpdate], [1, 0, false]);
    run(['no-sort']); assert.equal(globalThis.strafeWorldSort, false);
    assert.equal(run([]).ranges, 3);
    globalThis.__mapSpeed.release();
    assert.equal(globalThis.strafeWorldSort, undefined);
    assert.deepEqual([renderer.render, renderer.info.reset, renderer.shadowMap.render, gl.drawElements], own);
  } finally {
    globalThis.WebGL2RenderingContext = known; globalThis.window = page;
    delete globalThis.__strafePerf; delete globalThis.__mapSpeed;
  }
});

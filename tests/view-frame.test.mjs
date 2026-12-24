import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFramePipeline } from '../src/frame-pipeline.mjs';
import { createView } from '../src/view.mjs';
import { AWP_SLOT } from '../src/match.mjs';
import { addToTimeline, createTimeline, SMOKE } from '../src/utility.mjs';
import { fakeWebGL, plainGuns } from './fake-webgl.mjs';

// Whole frames of the view, drawn with a renderer that records what it is asked to do.

const pose = { x: 0, y: 0, z: 0, eyeY: 1.6, vx: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, health: 100, weapon: 0, team: 'ct' };

function createStage({ staticScenery = false, solids = [], extra = [], onPicturesLoaded } = {}) {
  const gl = fakeWebGL();
  const { renderer } = gl;
  const { render } = renderer;
  renderer.render = (scene, camera) => { scene.updateMatrixWorld(true); render(scene, camera); };
  const pipeline = createFramePipeline();
  const world = new THREE.Scene();
  world.name = 'World';
  world.userData.staticScenery = staticScenery;
  // A map with static scenery always has its culling too (local-scene.mjs).
  if (staticScenery) world.userData.staticVisibility = { cull() {}, restore() {}, dispose() {} };
  world.add(new THREE.Mesh(new THREE.BoxGeometry(40, 1, 40), new THREE.MeshBasicMaterial()), ...extra);
  const view = createView(world, { solids }, { onPicturesLoaded, localWeapons: plainGuns() });
  view.setFrame(pipeline);
  const draw = (extra = {}, mode = 'pov', time = 0) => {
    gl.clearLog();
    view.draw(renderer, { ...pose, ...extra }, mode, time);
    return gl.draws();
  };
  return { ...gl, renderer, pipeline, view, draw };
}
const worldDraws = draws => draws.filter(([name]) => name === 'World').length;

test('a frame with the world, viewmodel and outlines is resolved once and only then drawn to the canvas', () => {
  const stage = createStage();
  const draws = stage.draw({ botEsp: true, bots: [[0, 0, -6, 0, 0, 100, false]] });
  assert.equal(worldDraws(draws), 1);
  assert.ok(draws.length >= 4, JSON.stringify(draws));
  assert.equal(stage.resolves('color'), 1);
  assert.equal(stage.resolves('depth'), 0);
  assert.deepEqual(draws.filter(([, on]) => on === 'canvas'), [draws.at(-1)], 'only the last pass touches the canvas');
  assert.ok(draws.slice(0, -1).every(([, on]) => on === 'screen'));
});

test('a scoped frame is resolved once too, with the scope drawn into the same surface', () => {
  const stage = createStage();
  const draws = stage.draw({ weapon: AWP_SLOT, scoped: true, scopeLevel: 1 });
  assert.ok(draws.some(([name, on]) => name === 'OperatorScope' && on === 'screen'), JSON.stringify(draws));
  assert.equal(stage.resolves('color'), 1);
  assert.equal(stage.resolves('depth'), 0);
});

test('frames allocate their surface once', () => {
  const stage = createStage();
  stage.draw();
  const made = stage.allocations.length;
  assert.ok(made > 0);
  for (let i = 1; i < 20; i++) stage.draw({ yaw: i / 10 }, 'pov', i / 60);
  assert.equal(stage.allocations.length, made);
});

test('dynamic resolution draws into a part of the same surface', () => {
  const stage = createStage();
  stage.draw();
  const made = stage.allocations.length;
  for (const resolution of [0.9, 0.7, 0.85, 1]) {
    stage.view.setFrame(stage.pipeline, { resolution });
    stage.draw();
    assert.deepEqual(stage.log.find(entry => entry.draw === 'World').size, [Math.round(1280 * resolution), Math.round(720 * resolution)]);
  }
  assert.equal(stage.allocations.length, made);
});

test('a still camera on a map with a colour lookup reuses the world image, and moving draws the world again', () => {
  const stage = createStage({ staticScenery: true });
  const counts = [];
  for (let i = 0; i < 20; i++) counts.push(worldDraws(stage.draw()));
  assert.equal(counts[0], 1);
  assert.equal(counts.at(-1), 0, JSON.stringify(counts));
  assert.equal(counts.filter(Boolean).length <= 16, true);
  // The overlays and the last pass still run, and the frame still ends in one resolve.
  const draws = stage.draw();
  assert.equal(stage.resolves('color'), 1);
  assert.equal(draws.at(-1)[1], 'canvas');
  assert.equal(worldDraws(stage.draw({ yaw: 0.1 })), 1);
  assert.equal(worldDraws(stage.draw({ yaw: 0.1 })), 1, 'the image of the old view is not used');
  // A bot in the scene keeps the world drawn every frame.
  for (let i = 0; i < 20; i++) stage.draw({ yaw: 0.1 });
  assert.equal(worldDraws(stage.draw({ yaw: 0.1 })), 0);
  assert.equal(worldDraws(stage.draw({ yaw: 0.1, bots: [[0, 0, -6, 0, 0, 100, false]] })), 1);
});

test('rippling water and drifting cards keep the world drawn while they are in view', () => {
  for (const userData of [{ csMirror: true }, { csEffect: { masks: [{}] } }]) {
    const moving = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), Object.assign(new THREE.MeshBasicMaterial(), { userData }));
    moving.position.set(0, 1.6, -10);
    const stage = createStage({ staticScenery: true, extra: [moving] });
    for (let i = 0; i < 30; i++) assert.equal(worldDraws(stage.draw({}, 'pov', i / 60)), 1);
    for (let i = 0; i < 30; i++) stage.draw({ yaw: Math.PI });
    assert.equal(worldDraws(stage.draw({ yaw: Math.PI })), 0, 'behind the camera it does not matter');
  }
});

test('the still image is dropped when the drawn resolution or the canvas changes', () => {
  const stage = createStage({ staticScenery: true });
  for (let i = 0; i < 20; i++) stage.draw();
  assert.equal(worldDraws(stage.draw()), 0);
  stage.view.setFrame(stage.pipeline, { resolution: 0.8 });
  assert.equal(worldDraws(stage.draw()), 1);
  for (let i = 0; i < 20; i++) stage.draw();
  assert.equal(worldDraws(stage.draw()), 0);
  stage.resize(1920, 1080);
  assert.equal(worldDraws(stage.draw()), 1);
});

test('smoke is drawn over the world in the same surface, from one copy of its depth, and never over a still image', () => {
  const solids = [{ x: 0, y: -0.5, z: 0, w: 60, h: 1, d: 60 }];
  const stage = createStage({ staticScenery: true, solids });
  for (let i = 0; i < 20; i++) stage.draw({}, 'pov', 1);
  assert.equal(worldDraws(stage.draw({}, 'pov', 1)), 0);
  const timeline = createTimeline();
  addToTimeline(timeline, { type: 'detonate', pos: [0, 0.05, -8], data: { id: 0, slot: SMOKE, seed: 900 } }, 1);
  const smoky = { utility: { timeline, quality: 'high' }, utilityTime: 6 };
  stage.view.setFrame(stage.pipeline, { resolution: 0.5 });
  for (let i = 0; i < 20; i++) {
    const draws = stage.draw(smoky, 'pov', 1);
    assert.equal(worldDraws(draws), 1, 'the still image has no depth for the smoke');
    assert.equal(stage.resolves('color'), 1);
    assert.equal(stage.resolves('depth'), 1);
    assert.ok(stage.log.some(entry => entry.size?.join() === '320,180'), 'the half-size smoke fills the used part of its layer');
  }
});

test('pictures that arrive late end the still image, which lacks what is drawn with them', async t => {
  let told = 0;
  const stage = createStage({ staticScenery: true, onPicturesLoaded: () => { told += 1; } });
  const fail = [];
  globalThis.document = { createElementNS: () => ({ addEventListener(type, call) { if (type === 'error') fail.push(call); }, removeEventListener() {} }) };
  t.after(() => { delete globalThis.document; });
  const timeline = createTimeline();
  addToTimeline(timeline, { type: 'detonate', pos: [0, 0.05, -8], data: { id: 0, slot: SMOKE, seed: 900 } }, 1);
  stage.draw({ utility: { timeline, quality: 'high' }, utilityTime: 6 }, 'pov', 1);
  assert.ok(fail.length > 0, 'the pictures are on their way');
  for (let i = 0; i < 20; i++) stage.draw({}, 'pov', 1);
  assert.equal(worldDraws(stage.draw({}, 'pov', 1)), 0);
  for (const call of fail) call({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(told, 1);
  assert.equal(worldDraws(stage.draw({}, 'pov', 1)), 1);
});

test('warming a map also prepares the smoke off the gun\'s own barrel, under the lights of the gun\'s scene', async () => {
  const stage = createStage();
  const compiled = [];
  stage.renderer.compileAsync = async (object, camera, scene = object) => { compiled.push([object.name, scene.name]); };
  await stage.view.warmWorld(stage.renderer);
  assert.ok(compiled.some(([name, scene]) => name === 'BarrelSmoke' && scene === 'FirstPersonViewmodels'), JSON.stringify(compiled));
  assert.equal(stage.renderer.getRenderTarget(), null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { normalizeLook } from '../src/editor-look.mjs';
import { createView, SUN_SHADOW_PREVIEW_MS } from '../src/view.mjs';

const map = { solids: [] };
const pose = { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, health: 100, weapon: 0 };
const renderer = {
  domElement: { width: 1280, height: 720 },
  render(scene) { scene.updateMatrixWorld(true); },
  clearDepth() {},
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function sunScene() {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(30, 60, 10);
  sun.castShadow = true;
  sun.shadow.autoUpdate = false;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  return { scene, sun };
}

test('a softer sun keeps its shadow map; a moved sun draws it again', () => {
  const { scene, sun } = sunScene();
  const view = createView(scene, map);
  view.setLook(normalizeLook({}));
  view.draw(renderer, pose, 'pov', 0);
  assert.equal(sun.shadow.needsUpdate, true, 'the first frame draws the shadow');
  sun.shadow.needsUpdate = false;

  view.setLook(normalizeLook({ sunSoftness: 0.9 }));
  view.draw(renderer, pose, 'pov', 0);
  assert.equal(sun.shadow.needsUpdate, false, 'softness is only the filter width');
  assert.ok(sun.shadow.radius > 2);

  const before = sun.position.clone();
  view.setLook(normalizeLook({ sunPlace: 'placed', sunAzimuth: 40, sunElevation: 30, sunSoftness: 0.9 }));
  view.draw(renderer, pose, 'pov', 0);
  assert.equal(sun.shadow.needsUpdate, true, 'an export or still redraws on every move');
  assert.ok(sun.position.distanceTo(before) > 1);
  view.dispose();
});

test('the live preview moves a keyed sun a few times a second and catches up when paused', async () => {
  const { scene, sun } = sunScene();
  const view = createView(scene, map);
  const preview = { ...pose, throttleSunShadow: true };
  view.setLook(normalizeLook({ sunPlace: 'placed', sunAzimuth: 0, sunElevation: 45 }));
  view.draw(renderer, preview, 'pov', 0);
  assert.equal(sun.shadow.needsUpdate, true);
  sun.shadow.needsUpdate = false;
  const placed = sun.position.clone();

  view.setLook(normalizeLook({ sunPlace: 'placed', sunAzimuth: 10, sunElevation: 45 }));
  view.draw(renderer, preview, 'pov', 0.01);
  assert.equal(sun.shadow.needsUpdate, false, 'no whole-map redraw on the next frame');
  assert.ok(sun.position.distanceTo(placed) < 1e-9, 'the light waits with its shadow, so the two always agree');
  assert.equal(view.sunShadowDue(), false);

  await wait(SUN_SHADOW_PREVIEW_MS + 20);
  assert.equal(view.sunShadowDue(), true, 'a paused editor is told to draw once more');
  view.draw(renderer, preview, 'pov', 0.01);
  assert.equal(sun.shadow.needsUpdate, true);
  assert.ok(sun.position.distanceTo(placed) > 1, 'the sun reaches its last placement');
  assert.equal(view.sunShadowDue(), false);
  view.dispose();
});

import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createNativeWeaponLighting } from '../src/local-weapon.mjs';
import { warmHidden, warmReflection } from '../src/pass-warm.mjs';

// Records what a warm-up compiles and draws.
function recorder() {
  const log = { compiled: [], drawn: [], targets: [] };
  let target = null;
  return { log, renderer: {
    isWebGLRenderer: true, outputColorSpace: THREE.SRGBColorSpace,
    getRenderTarget: () => target, setRenderTarget: next => { target = next; },
    compileAsync: async (mesh, camera, scene) => { log.compiled.push([mesh.name, scene.name]); log.targets.push(target); },
    render: scene => { log.drawn.push(scene.children.filter(node => node.visible).map(node => node.name)); log.targets.push(target); },
  } };
}

function gunScene() {
  const scene = new THREE.Scene(); scene.name = 'gun';
  const add = (node, name, visible = true) => { node.name = name; node.visible = visible; scene.add(node); return node; };
  add(new THREE.DirectionalLight(), 'key');
  add(new THREE.Group(), 'rifle');
  const smoke = add(new THREE.Mesh(), 'smoke', false);
  return { scene, smoke };
}

test('hidden meshes compile and draw once under their own scene\'s lights, and everything is put back', async () => {
  const { scene, smoke } = gunScene();
  const { log, renderer } = recorder();
  await warmHidden(renderer, scene, new THREE.PerspectiveCamera());
  assert.deepEqual(log.compiled, [['smoke', 'gun']]);
  assert.deepEqual(log.drawn, [['key', 'smoke']], 'the gun, which may still be loading, is left out of the draw');
  assert.ok(log.targets.every(target => target?.isXRRenderTarget), 'compiled for the screen\'s encoding');
  assert.equal(renderer.getRenderTarget(), null);
  assert.equal(smoke.visible, false);
  assert.ok(scene.children.filter(node => node !== smoke).every(node => node.visible));
});

test('a mesh that play showed while its program compiled stays shown', async () => {
  const { scene, smoke } = gunScene();
  const { renderer } = recorder();
  const compile = renderer.compileAsync;
  renderer.compileAsync = async (...args) => { await compile(...args); smoke.visible = true; };
  await warmHidden(renderer, scene, new THREE.PerspectiveCamera());
  assert.equal(smoke.visible, true);
});

test('nothing hidden or a closed map costs no draw', async () => {
  const { scene, smoke } = gunScene();
  const { log, renderer } = recorder();
  await warmHidden(renderer, scene, new THREE.PerspectiveCamera(), { cancelled: () => true });
  assert.equal(log.drawn.length, 0);
  smoke.visible = true;
  await warmHidden(renderer, scene, new THREE.PerspectiveCamera());
  assert.equal(log.compiled.length, 1);
});

test('the picture weapons reflect is made by a compile, before any weapon is drawn', () => {
  const lightWeapon = createNativeWeaponLighting();
  const knife = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ metalnessMap: new THREE.Texture(), name: 'weapon_knife_m9' }));
  lightWeapon(knife);
  const asked = [], released = [];
  warmReflection({ isWebGLRenderer: true, compile(mesh, camera, scene) {
    assert.ok(scene.isScene && camera.isCamera);
    mesh.material.addEventListener('dispose', () => released.push(mesh.material));
    asked.push(mesh.material);
  } }, lightWeapon.reflection);
  // three blurs a picture for the standard materials only.
  assert.ok(asked.length === 1 && asked[0].isMeshStandardMaterial);
  assert.equal(asked[0].envMap, knife.material.envMap, 'the very picture the weapons use');
  assert.deepEqual(released, asked, 'the stand-in is let go');
  assert.doesNotThrow(() => warmReflection({ isWebGLRenderer: true, compile: assert.fail }, undefined));
});

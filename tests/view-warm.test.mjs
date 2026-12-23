import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { FIREFLY_SLOT, USP_SLOT, WEAPONS } from '../src/match.mjs';
import { createView } from '../src/view.mjs';

const HE_SLOT = WEAPONS.findIndex(weapon => weapon?.category === 'Grenade');

function worldWeapon(name) {
  const scene = new THREE.Group();
  scene.name = name;
  const texture = new THREE.Texture();
  texture.name = `${name}-texture`;
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: texture })));
  return { scene, animations: [] };
}

function spyRenderer() {
  let target = null;
  const spy = {
    isWebGLRenderer: true, outputColorSpace: 'srgb', autoClear: true, info: {}, domElement: { width: 1280, height: 720 },
    compiled: [], uploaded: [],
    getRenderTarget: () => target,
    setRenderTarget(next) { target = next; },
    render() {},
    clearDepth() {},
    properties: { get: () => ({}) },
    compileAsync(object, camera, scene) {
      assert.ok(target?.isXRRenderTarget, 'programs compile for the screen');
      spy.compiled.push([object.name, scene?.name ?? object.name]);
      return Promise.resolve(object);
    },
    initTexture(texture) { spy.uploaded.push(texture.name); },
  };
  return spy;
}

test('the map warm-up compiles the scope and the world models that join the scene mid-round', async () => {
  assert.ok(HE_SLOT > 0);
  const world = new THREE.Scene();
  world.name = 'World';
  const course = { solids: [], weapons: new Map([[0, worldWeapon('rifle')], [1, worldWeapon('pistol')],
    [USP_SLOT, worldWeapon('usp')], [FIREFLY_SLOT, worldWeapon('knife')], [HE_SLOT, worldWeapon('grenade')]]) };
  const view = createView(world, course);
  const renderer = spyRenderer();
  await view.warmWorld(renderer);
  assert.ok(renderer.compiled.some(([name]) => name === 'OperatorScope'), 'the scope overlay');
  const models = renderer.compiled.filter(([, scene]) => scene === 'World').map(([name]) => name).sort();
  assert.deepEqual(models, ['grenade', 'knife', 'pistol', 'usp'], 'against the map lights, and not the rifle only the player holds');
  assert.deepEqual(renderer.uploaded.filter(name => name.endsWith('-texture')).sort(),
    ['grenade-texture', 'knife-texture', 'pistol-texture', 'usp-texture']);
  assert.equal(renderer.getRenderTarget(), null);
  view.dispose();
});

test('a glove change warms the hotbar again; the same hands do not', async () => {
  const course = { solids: [], weapons: new Map([[0, worldWeapon('rifle')]]) };
  const view = createView(new THREE.Scene(), course);
  const renderer = spyRenderer();
  const viewmodelCompiles = () => renderer.compiled.filter(([, scene]) => scene === 'FirstPersonViewmodels').length;
  await view.warmHotbar(renderer, [0], 'ct');
  assert.equal(viewmodelCompiles(), 1);
  await view.warmHotbar(renderer, [0], 'ct');
  assert.equal(viewmodelCompiles(), 1);
  view.setGloveStyles({ ct: 'hardknuckle' });
  await view.warmHotbar(renderer, [0], 'ct');
  assert.equal(viewmodelCompiles(), 2);
  await view.warmHotbar(renderer, [0], 't');
  assert.equal(viewmodelCompiles(), 3, 'the other team wears other gloves');
  await view.warmHotbar(renderer, [0], 't');
  assert.equal(viewmodelCompiles(), 3);
  view.dispose();
});

test('a weapon released while its textures upload is not uploaded any further', async () => {
  const rifle = worldWeapon('rifle');
  const second = new THREE.Texture();
  second.name = 'rifle-second';
  rifle.scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: second })));
  const course = { solids: [], weapons: new Map([[0, rifle]]) };
  const view = createView(new THREE.Scene(), course);
  const renderer = spyRenderer();
  const upload = renderer.initTexture;
  renderer.initTexture = texture => { upload(texture); course.weapons.delete(0); };
  await view.warmHotbar(renderer, [0], 'ct');
  assert.deepEqual(renderer.uploaded, ['rifle-texture'], 'its images are closed by then');
  view.dispose();
});

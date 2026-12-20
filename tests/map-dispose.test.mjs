import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { mapOwnedTextures } from '../src/map-load.mjs';
import { createView } from '../src/view.mjs';

const watch = textures => {
  const disposed = new Set();
  for (const texture of textures) texture.addEventListener('dispose', () => disposed.add(texture));
  return disposed;
};

test('the baked-lighting textures only shader uniforms reach are listed for release with the map', () => {
  const irradiance = new THREE.Texture();
  const sunShadow = new THREE.Texture();
  const data = new THREE.DataTexture(new Float32Array(4), 1, 1);
  const grid = new THREE.DataTexture(new Uint32Array(2), 1, 1);
  const shadows = new THREE.Texture();
  const stationary = { count: 3, data, grid, gridFrame: new THREE.Vector3(), shadows, cookies: undefined, cookieTiles: 0 };
  assert.deepEqual(mapOwnedTextures(irradiance, { shadow: {}, sunShadow, stationary }), [irradiance, sunShadow, data, grid, shadows]);
  assert.deepEqual(mapOwnedTextures(undefined, undefined), []);
});

test('evicting a map releases textures sampled through uniforms, but not passes\' render targets', () => {
  const world = new THREE.Scene();
  const owned = new THREE.Texture();
  world.userData.ownedTextures = [owned];
  const atlas = new THREE.Texture();
  const target = new THREE.WebGLRenderTarget(4, 4, { depthTexture: new THREE.DepthTexture(4, 4) });
  const decals = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial({
    uniforms: { atlas: { value: atlas }, frame: { value: target.texture }, depth: { value: target.depthTexture } },
  }));
  world.add(decals);
  const view = createView(world, { solids: [] });
  const disposed = watch([owned, atlas, target.texture, target.depthTexture]);
  view.dispose();
  assert.ok(disposed.has(owned), 'a texture the map listed as its own');
  assert.ok(disposed.has(atlas), 'a shader material\'s sampled texture');
  assert.ok(!disposed.has(target.texture) && !disposed.has(target.depthTexture), 'render targets stay with their pass');
});

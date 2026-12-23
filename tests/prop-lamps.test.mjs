import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { VERTEX_LIGHT_ATTRIBUTE, VERTEX_LIGHT_RANGE } from '../src/cs-source1.mjs';
import { lampFalloff, lightPropsWithLamps } from '../src/prop-lamps.mjs';

const UNIT = 0.0254;
// A lamp 100 units over the origin, looking down, as bright as a full lightmap at that distance.
const SPOT = [0, 0, 100, 60000, 30000, 0, 50000, 0, 1, 0, 0, 0, -1, 1, 0.5, 1];
const POINT = [0, 0, 100, 10000, 10000, 10000, 0, 0, 1, 0];

function plate(place, geometry) {
  const mesh = new THREE.Mesh(geometry ?? plateGeometry());
  mesh.name = 'prop_plate';
  mesh.position.set(...place);
  return mesh;
}
// Two vertices, one facing up and one down.
function plateGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 0]), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, -1, 0]), 3));
  geometry.setAttribute(VERTEX_LIGHT_ATTRIBUTE, new THREE.BufferAttribute(new Uint8Array([20, 20, 20, 99, 20, 20, 20, 99]), 4, true));
  return geometry;
}
const lightOf = (mesh, i) => { const at = mesh.geometry.attributes[VERTEX_LIGHT_ATTRIBUTE]; return [at.getX(i), at.getY(i), at.getZ(i)].map(value => value * value * VERTEX_LIGHT_RANGE); };

test('a lamp falls off by distance and cone', () => {
  assert.ok(Math.abs(lampFalloff(SPOT, 0, 0, -1, 100) * 60000 - 1) < 1e-9);
  assert.equal(lampFalloff(SPOT, 1, 0, 0, 100), 0, 'beside the cone');
  assert.ok(lampFalloff(SPOT, Math.sqrt(1 - 0.75 ** 2), 0, -0.75, 100) * 60000 < 0.4, 'weaker towards its edge');
  assert.equal(lampFalloff([...POINT.slice(0, 9), 50], 0, 0, -1, 60), 0, 'past its radius');
});

test('only the props a lamp sees are lit, each vertex by its angle, and look-alikes keep their own light', () => {
  const shared = plateGeometry(), root = new THREE.Group(), under = plate([0, 0, 0], shared), away = plate([50, 0, 0], shared);
  root.add(under, away);
  assert.equal(lightPropsWithLamps(root, { lamps: { lights: [SPOT, POINT], props: { '0,0,0': [0, 1] } } }), 1);
  const base = (20 / 255) ** 2 * VERTEX_LIGHT_RANGE, [r, g, b] = lightOf(under, 0);
  assert.ok(Math.abs(r - base - 2) < 0.03 && Math.abs(g - base - 1.5) < 0.03 && Math.abs(b - base - 1) < 0.03, `${[r, g, b]}`);
  assert.ok(Math.abs(lightOf(under, 1)[0] - base) < 1e-3, 'its underside is not');
  assert.equal(under.geometry.attributes[VERTEX_LIGHT_ATTRIBUTE].getW(0), 99 / 255, 'the sun\'s share stays');
  assert.equal(away.geometry, shared);
  assert.ok(Math.abs(lightOf(away, 0)[0] - base) < 1e-3);
});

test('the lamp stands where the game has it: Source x is the scene\'s z', () => {
  const root = new THREE.Group(), prop = plate([0.5, 1, 2]);
  root.add(prop);
  const lamp = [2 / UNIT, 0.5 / UNIT, 1 / UNIT + 100, ...POINT.slice(3)];
  lightPropsWithLamps(root, { lamps: { lights: [lamp], props: { '50000,100000,200000': [0] } } });
  assert.ok(Math.abs(lightOf(prop, 0)[0] - 1 - (20 / 255) ** 2 * VERTEX_LIGHT_RANGE) < 0.02);
});

test('a pack without lamps, or with broken ones, is left as it is', () => {
  const root = new THREE.Group(), prop = plate([0, 0, 0]), { geometry } = prop;
  root.add(prop);
  for (const environment of [undefined, {}, { lamps: {} }, { lamps: { lights: [[1, 2]], props: { '0,0,0': [0] } } }, { lamps: { lights: [SPOT], props: { '0,0,0': [7] } } }]) {
    assert.equal(lightPropsWithLamps(root, environment), 0);
  }
  assert.equal(prop.geometry, geometry);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import * as THREE from 'three';
import { VERTEX_LIGHT_ATTRIBUTE } from '../src/cs-source1.mjs';
import { paintProps } from '../src/prop-paint.mjs';

const geometry = () => new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3))
  .setAttribute(VERTEX_LIGHT_ATTRIBUTE, new THREE.BufferAttribute(new Uint8Array(12).fill(200), 4, true));
const tank = (x, shape) => { const mesh = new THREE.Mesh(shape); mesh.name = 'prop_tank'; mesh.position.set(x, 0, 0); return mesh; };
const row = bytes => [bytes.length, gzipSync(Uint8Array.from(bytes)).toString('base64')];

test('a prop is toned by its second texture: its light by the square of the share, and the sun\'s part as much', async () => {
  const shape = geometry(), root = new THREE.Group(), first = tank(1, shape), other = tank(2, shape);
  root.add(first, other);
  assert.equal(await paintProps(root, { paint: { kinds: [row([1]), row([255, 128, 0])], props: { '100000,0,0': [1] } } }), 1);
  const light = first.geometry.attributes[VERTEX_LIGHT_ATTRIBUTE].array;
  assert.deepEqual([...light], [200, 200, 200, 200, 100, 100, 100, 50, 0, 0, 0, 0]);
  assert.equal(other.geometry, shape, 'one of the same shape elsewhere is not');
  assert.ok(shape.attributes[VERTEX_LIGHT_ATTRIBUTE].array.every(value => value === 200));
});

test('what does not fit changes nothing', async () => {
  const shape = geometry(), root = new THREE.Group(), prop = tank(1, shape);
  root.add(prop);
  for (const environment of [undefined, {}, { paint: 7 }, { paint: { kinds: {}, props: {} } },
    ...[row([1, 2]), [3, '!!'], [3, row([1, 2])[1]], 5].map(kind => ({ paint: { kinds: [kind], props: { '100000,0,0': [0, 9] } } }))]) {
    assert.equal(await paintProps(root, environment), 0);
  }
  assert.equal(prop.geometry, shape);
});

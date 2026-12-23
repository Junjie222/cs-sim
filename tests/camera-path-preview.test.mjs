import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { cameraPathPoints, createCameraPathPreview } from '../src/camera-path-preview.mjs';
import { normalizeCameraKeys } from '../src/editor-camera.mjs';

const keys = normalizeCameraKeys([
  { t: 1, x: 0, y: 2, z: 0, yaw: 0, pitch: 0 },
  { t: 3, x: 10, y: 2, z: -4, yaw: 1, pitch: 0.2 },
]);

test('the path is sampled from the first key to the last', () => {
  const points = cameraPathPoints(keys);
  assert.equal(points.length % 3, 0);
  assert.equal(points.length / 3, 61);
  assert.deepEqual(points.slice(0, 3), [0, 2, 0]);
  assert.deepEqual(points.slice(-3), [10, 2, -4]);
  assert.deepEqual(cameraPathPoints(keys.slice(0, 1)), []);
});

test('the preview rebuilds only when the keys change and leaves nothing behind', () => {
  const scene = new THREE.Scene();
  const preview = createCameraPathPreview(scene);
  assert.equal(preview.show(undefined), false);
  assert.equal(preview.show({ keys, interpolation: 'smooth' }), true);
  assert.equal(scene.children.length, 1);
  const [layer] = scene.children;
  assert.equal(layer.name, 'Camera Path Preview');
  // The curve, the camera frames, the key dots and the mark of where the film is.
  assert.equal(layer.children.length, 4);
  assert.equal(preview.show({ keys, interpolation: 'smooth' }), false);
  assert.equal(preview.show({ keys, interpolation: 'linear' }), true);
  // A single key has no curve but still shows where it is.
  assert.equal(preview.show({ keys: keys.slice(0, 1), interpolation: 'linear' }), true);
  assert.equal(scene.children[0].children.length, 2);
  assert.equal(preview.show(undefined), true);
  assert.equal(scene.children.length, 0);
});

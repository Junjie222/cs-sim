import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createCameraPathPreview } from '../src/camera-path-preview.mjs';
import { pathColor, pathWindow, playerPath } from '../src/player-path.mjs';

const walk = { placeAt: t => ({ x: t, y: 0, z: 0 }), unitsAt: () => 250 };
test('the path is between the marks, or around the playhead in steps of a second', () => {
  assert.deepEqual(pathWindow({ in: 2, out: 9 }, 30, 60), [2, 9]);
  assert.deepEqual(pathWindow(undefined, 30.2, 60), [25, 35]);
  assert.deepEqual(pathWindow(undefined, 30.4, 60), pathWindow(undefined, 29.6, 60));
  assert.deepEqual(pathWindow(undefined, 1, 4), [0, 4]);
});
test('faster is warmer', () => {
  const [slow, run, fast] = [0, 250, 500].map(units => pathColor(units));
  assert.ok(slow[2] > slow[0] && fast[0] > fast[2] && run[1] > fast[1]);
});
test('a line has a colour for each end, dots for the jumps and kills in it, and no piece across a cut or a teleport', () => {
  const path = playerPath(0, 4, { ...walk, jumps: [1, 9], kills: [2] });
  assert.equal(path.lines.length, 4 * 32 * 6);
  assert.equal(path.colors.length, path.lines.length);
  assert.deepEqual([path.jumps.length, path.kills[0]], [3, 2]);
  assert.equal(playerPath(0, 4, { ...walk, cut: (a, b) => a < 2 && b >= 2 }).lines.length, path.lines.length - 6);
  assert.equal(playerPath(0, 4, { ...walk, placeAt: t => ({ x: t < 2 ? 0 : 50, y: 0, z: 0 }) }).lines.length, path.lines.length - 6);
  assert.ok(playerPath(0, 900, walk).lines.length <= 1000 * 6);
});
test('it is drawn from buffers that are made once, and is gone when it is off', () => {
  const scene = new THREE.Scene(), preview = createCameraPathPreview(scene);
  const player = playerPath(0, 4, walk);
  assert.equal(preview.show({ player }), true);
  const [group] = scene.children, buffer = group.children[0].geometry.attributes.instanceStart.data;
  assert.equal(group.children[0].geometry.instanceCount, 128);
  assert.equal(preview.show({ player }), false);
  assert.equal(preview.show({ player: playerPath(0, 2, walk) }), true);
  assert.equal(group.children[0].geometry.attributes.instanceStart.data, buffer);
  assert.equal(group.children[0].geometry.instanceCount, 64);
  assert.equal(preview.show(undefined), true);
  assert.equal(group.visible, false);
  assert.equal(preview.show(undefined), false);
  preview.dispose();
  assert.equal(scene.children.length, 0);
});

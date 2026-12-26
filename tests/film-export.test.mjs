import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { cutOut, hasOverlays } from '../src/film-export.mjs';
import { exportSummary } from '../src/export-page.mjs';
import { hidesPlayers, isDataPass, solidMesh } from '../src/view-passes.mjs';
import { blendOffsets } from '../src/export-effects.mjs';
import { normalizeFrameSettings } from '../src/frame-pipeline.mjs';

test('cut-out players keep their own colour at a half-covered edge', () => {
  const plate = Uint8Array.of(0, 100, 200, 255, 10, 10, 10, 255, 50, 50, 50, 255);
  // A solid pixel, one the player covers half, and one without him.
  const frame = Uint8Array.of(90, 80, 70, 255, 105, 105, 105, 255, 50, 50, 50, 255);
  const matte = Uint8Array.of(255, 255, 255, 255, 128, 128, 128, 255, 0, 0, 0, 255);
  const cut = cutOut(frame, plate, matte);
  assert.deepEqual([...cut.subarray(0, 4)], [90, 80, 70, 255]);
  assert.ok(Math.abs(cut[4] - 199) <= 1, `the edge is ${cut[4]}`);
  assert.equal(cut[7], 128);
  assert.deepEqual([...cut.subarray(8)], [0, 0, 0, 0]);
});

test('the summary names what makes an export slower or larger', () => {
  const base = { format: 'mp4', width: 1920, height: 1080, fps: 60, seconds: 2, blend: { samples: 1 }, layers: [] };
  const clock = seconds => `0:0${seconds}`;
  assert.equal(exportSummary(base, clock), '1920×1080 · 60 fps · 0:02 · 120 frames');
  assert.match(exportSummary({ ...base, format: 'png', layers: ['matte'], blend: { samples: 8 } }, clock), /8× frame blending · 1 layer · about /);
  assert.match(exportSummary({ ...base, fit: { fits: false, megabytes: 10 } }, clock), /too long for 10 MB/);
});

test('data layers get no look and only the plate leaves the players out', () => {
  assert.deepEqual(['plate', 'matte', 'depth'].map(kind => [isDataPass({ kind }), hidesPlayers({ kind })]), [[false, true], [true, false], [true, false]]);
  assert.equal(isDataPass(undefined), false);
  const mesh = material => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(material));
  assert.equal(solidMesh(mesh({})), true);
  assert.equal(solidMesh(mesh({ blending: THREE.AdditiveBlending, transparent: true })), false);
  assert.equal(solidMesh(mesh({ side: THREE.BackSide })), false);
  assert.equal(solidMesh(new THREE.Object3D()), false);
});

test('a centred shutter opens as long before the frame as after it', () => {
  const after = blendOffsets(4, 60, 0.5), centred = blendOffsets(4, 60, 0.5, true);
  assert.equal(centred.length, 4);
  assert.ok(Math.abs(centred.reduce((sum, offset) => sum + offset, 0)) < 1e-9);
  assert.ok(Math.abs((centred[3] - centred[0]) - (after[3] - after[0])) < 1e-9, 'the shutter is open as long');
});

test('three times supersampling is really drawn at three times', () => {
  assert.equal(normalizeFrameSettings({ mode: 'off', scale: 3 }).scale, 3);
});

test('overlays are drawn only when one is asked for', () => {
  assert.equal(hasOverlays({ caption: { text: '' } }), false);
  assert.equal(hasOverlays({ speedo: true, caption: { text: '' } }), true);
});

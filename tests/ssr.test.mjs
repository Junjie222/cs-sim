import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  F0_DRY, F0_WATER, WET_DARKEN, fresnelSchlick, puddleCutoff, reflectionsActive, surfaceReflectance, viewZFromDepth,
} from '../src/ssr.mjs';

test('reflections run only when a reflection slider is up', () => {
  assert.equal(reflectionsActive(null), false);
  assert.equal(reflectionsActive({ reflections: 0, wetness: 0, puddles: 0 }), false);
  assert.equal(reflectionsActive({}), false);
  assert.equal(reflectionsActive({ reflections: 0.1 }), true);
  assert.equal(reflectionsActive({ wetness: 0.1 }), true);
  assert.equal(reflectionsActive({ puddles: 0.1 }), true);
});

test('Fresnel climbs from F0 straight on to a full mirror at grazing angles', () => {
  assert.equal(fresnelSchlick(1, F0_WATER), F0_WATER);
  assert.equal(fresnelSchlick(0, F0_WATER), 1);
  assert.ok(fresnelSchlick(0.5, F0_DRY) > F0_DRY && fresnelSchlick(0.5, F0_DRY) < 0.1);
  assert.equal(fresnelSchlick(2, F0_DRY), F0_DRY);
  assert.equal(fresnelSchlick(Number.NaN, F0_DRY), 1);
});

test('more puddles lower the cutoff the puddle noise has to clear', () => {
  assert.ok(puddleCutoff(0) > puddleCutoff(0.5));
  assert.ok(puddleCutoff(0.5) > puddleCutoff(1));
  assert.equal(puddleCutoff(-1), puddleCutoff(0));
  assert.equal(puddleCutoff(5), puddleCutoff(1));
});

test('standing water mirrors more than damp ground, which mirrors more than dry gloss straight on', () => {
  const grazing = 0.2;
  const dry = surfaceReflectance({ reflections: 1 }, 1, 0, grazing);
  const damp = surfaceReflectance({ wetness: 1 }, 1, 0, grazing);
  const pool = surfaceReflectance({ wetness: 1 }, 1, 1, grazing);
  assert.ok(pool.amount > damp.amount, 'a pool reflects more than a damp floor');
  assert.equal(pool.roughness, 0, 'a pool is a sharp mirror');
  assert.ok(damp.roughness < dry.roughness, 'water film is glossier than dry stone');
  assert.equal(damp.darken, WET_DARKEN, 'soaked ground darkens');
  assert.equal(dry.darken, 1, 'dry gloss keeps its brightness');
});

test('walls never get wet or glossy and nothing reflects with every slider at zero', () => {
  const wall = surfaceReflectance({ wetness: 1, reflections: 1 }, 0, 1, 0.3);
  assert.equal(wall.amount, 0);
  assert.equal(wall.darken, 1);
  const off = surfaceReflectance({}, 1, 0, 0.3);
  assert.equal(off.amount, 0);
});

test('depth-buffer values map back to the view-space depth the camera drew them at', () => {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.027, 450);
  camera.updateProjectionMatrix();
  for (const z of [-0.05, -1, -12.5, -300]) {
    const clip = new THREE.Vector4(0, 0, z, 1).applyMatrix4(camera.projectionMatrix);
    const depth = (clip.z / clip.w) * 0.5 + 0.5;
    assert.ok(Math.abs(viewZFromDepth(depth, camera.projectionMatrix) - z) < Math.abs(z) * 1e-6, `z ${z}`);
  }
});

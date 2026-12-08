import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWeather, dropCount, RAIN_DROPS, roofCovers, ROOF_SPAN, SNOW_FLAKES, weatherAmounts } from '../src/weather.mjs';
import { LOOK_PRESETS, lookForPreset, normalizeLook } from '../src/editor-look.mjs';

test('looks carry rain and snow amounts', () => {
  assert.deepEqual(weatherAmounts(normalizeLook({})), { rain: 0, snow: 0 });
  assert.deepEqual(weatherAmounts(normalizeLook({ rain: 3, snow: -1 })), { rain: 1, snow: 0 });
  assert.equal(lookForPreset('storm').rain, LOOK_PRESETS.storm.rain);
  assert.ok(lookForPreset('snowfall').snow > 0);
  assert.equal(dropCount(0, RAIN_DROPS), 0);
  assert.equal(dropCount(1, RAIN_DROPS), RAIN_DROPS);
  assert.ok(dropCount(0.5, RAIN_DROPS) < RAIN_DROPS / 2);
});

test('the roof map is redrawn once the camera strays from it', () => {
  const center = { x: 0, y: 0, z: 0 };
  assert.equal(roofCovers(null, center), false);
  assert.equal(roofCovers(center, { x: ROOF_SPAN / 5, y: 2, z: -ROOF_SPAN / 5 }), true);
  assert.equal(roofCovers(center, { x: ROOF_SPAN / 3, y: 0, z: 0 }), false);
  assert.equal(roofCovers(center, { x: 0, y: 500, z: 0 }), false);
});

test('weather shows, thins and lights its drops from the look', () => {
  const scene = new THREE.Scene();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial());
  sky.name = 'Sky dome';
  scene.add(wall, sky);
  const weather = createWeather(scene);
  const systems = scene.children.filter(child => child.name === 'Weather');
  assert.equal(systems.length, 2);
  // Map meshes shelter the drops; the sky never does.
  assert.ok(wall.layers.mask !== 1);
  assert.equal(sky.layers.mask, 1);

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.set(4, 2, -3);
  const renderer = { isWebGLRenderer: false, domElement: { height: 1080 } };
  const look = normalizeLook({});
  assert.equal(weather.update(renderer, camera, look, 1), false);
  assert.ok(systems.every(system => !system.visible));

  assert.equal(weather.update(renderer, camera, { ...look, rain: 1 }, 2.5), true);
  const [rain, snow] = systems;
  assert.equal(rain.visible, true);
  assert.equal(snow.visible, false);
  assert.equal(rain.geometry.drawRange.count, RAIN_DROPS * 6);
  assert.equal(rain.material.uniforms.lineWidth.value, 1.6);
  assert.equal(rain.material.uniforms.time.value, 2.5);
  assert.deepEqual(rain.material.uniforms.boxCenter.value.toArray(), [4, 2, -3]);
  const daylight = rain.material.uniforms.color.value.r;
  weather.update(renderer, camera, { ...look, rain: 1, sun: 0.1, ambient: 0.3 }, 2.5);
  assert.ok(rain.material.uniforms.color.value.r < daylight / 2, 'drops dim with the light');

  weather.update(renderer, camera, { ...look, snow: 0.5 }, 0);
  assert.equal(rain.visible, false);
  assert.equal(snow.geometry.drawRange.count, dropCount(0.5, SNOW_FLAKES));
  weather.hide();
  assert.ok(systems.every(system => !system.visible));

  weather.dispose();
  assert.equal(scene.children.filter(child => child.name === 'Weather').length, 0);
  assert.equal(wall.layers.mask, 1);
});

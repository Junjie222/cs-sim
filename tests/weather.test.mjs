import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  balanceRoofLayers, createWeather, dropCount, DUST_MOTES, lightningFlash, RAIN_DROPS, roofCovers, ROOF_LAYERS, roofNeed, ROOF_SPAN,
  SNOW_FLAKES, weatherAmounts,
} from '../src/weather.mjs';
import { LOOK_PRESETS, lookForPreset, normalizeLook } from '../src/editor-look.mjs';

test('looks carry rain and snow amounts', () => {
  assert.deepEqual(weatherAmounts(normalizeLook({})), { rain: 0, snow: 0, dust: 0 });
  assert.deepEqual(weatherAmounts(normalizeLook({ rain: 3, snow: -1, dust: 0.4 })), { rain: 1, snow: 0, dust: 0.4 });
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
  assert.equal(roofNeed(null, center), 'redraw');
  assert.equal(roofNeed(center, { x: ROOF_SPAN / 10, y: 0, z: 0 }), 'keep');
  assert.equal(roofNeed(center, { x: 0, y: 0, z: -ROOF_SPAN / 5 }), 'refresh');
  assert.equal(roofNeed(center, { x: ROOF_SPAN / 3, y: 0, z: 0 }), 'redraw');
});

test('roof casters split over the layers by triangle count', () => {
  const mesh = vertices => ({ geometry: { attributes: { position: { count: vertices } } } });
  const instanced = { geometry: { index: { count: 300 } }, count: 10 };
  const groups = balanceRoofLayers([mesh(3000), mesh(100), instanced, mesh(100), mesh(2900), mesh(50)], 3);
  assert.deepEqual(groups, [0, 1, 2, 1, 1, 0]);
  assert.deepEqual(balanceRoofLayers([], 4), []);
});

test('the roof map follows the camera a layer per frame and still covers it meanwhile', () => {
  const scene = new THREE.Scene();
  const boxes = Array.from({ length: 8 }, (_, index) => new THREE.Mesh(new THREE.BoxGeometry(1 + index, 1, 1), new THREE.MeshBasicMaterial()));
  scene.add(...boxes);
  const weather = createWeather(scene);
  const layered = boxes.map(box => ROOF_LAYERS.filter(layer => box.layers.isEnabled(layer)));
  assert.ok(layered.every(layers => layers.length === 1), 'each caster is on exactly one roof layer');
  assert.ok(ROOF_LAYERS.every(layer => layered.some(layers => layers[0] === layer)), 'every layer holds casters');

  const renders = [];
  let bound = null;
  const renderer = {
    isWebGLRenderer: true, autoClear: true, domElement: { width: 1920, height: 1080 },
    shadowMap: { autoUpdate: true, needsUpdate: false },
    getRenderTarget: () => bound,
    setRenderTarget(target) { bound = target; },
    clear() { renders.push({ clear: bound }); },
    render(_, camera) {
      assert.equal(this.shadowMap.autoUpdate, false, 'no shadow map is drawn with the roof layers alone');
      renders.push({ target: bound, mask: camera.layers.mask, x: camera.position.x });
    },
  };
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  const look = { ...normalizeLook({}), rain: 1 };
  const allLayers = ROOF_LAYERS.reduce((mask, layer) => mask | (1 << layer), 0);

  weather.update(renderer, camera, look, 0);
  assert.equal(renders.length, 2);
  assert.equal(renders[1].mask, allLayers, 'the first frame draws the whole map at once');
  const first = weather.shelter().depth;
  assert.ok(first);
  assert.equal(renderer.shadowMap.autoUpdate, true);
  assert.equal(bound, null);

  renders.length = 0;
  weather.update(renderer, camera, look, 0.1);
  assert.equal(renders.length, 0, 'nothing to draw near the middle');

  camera.position.x = ROOF_SPAN / 5;
  for (let frame = 0; frame < ROOF_LAYERS.length; frame++) {
    renders.length = 0;
    weather.update(renderer, camera, look, frame);
    const draws = renders.filter(entry => entry.mask);
    assert.equal(draws.length, 1);
    assert.equal(draws[0].mask, 1 << ROOF_LAYERS[frame]);
    assert.equal(draws[0].x, ROOF_SPAN / 5);
    assert.equal(renders.some(entry => 'clear' in entry), frame === 0, 'only the first layer clears the next map');
    if (frame < ROOF_LAYERS.length - 1) assert.equal(weather.shelter().depth, first, 'the old map serves until the new one is whole');
  }
  const second = weather.shelter().depth;
  assert.notEqual(second, first);
  renders.length = 0;
  weather.update(renderer, camera, look, 9);
  assert.equal(renders.length, 0, 'the new map is centred on the camera');

  camera.position.x = ROOF_SPAN * 2;
  renders.length = 0;
  weather.update(renderer, camera, look, 10);
  assert.equal(renders.filter(entry => entry.mask).length, 1);
  assert.equal(renders.find(entry => entry.mask).mask, allLayers, 'a cut draws the whole map at once');
  weather.dispose();
  assert.ok(boxes.every(box => box.layers.mask === 1));
});

test('weather shows, thins and lights its drops from the look', () => {
  const scene = new THREE.Scene();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial());
  sky.name = 'Sky dome';
  scene.add(wall, sky);
  const weather = createWeather(scene);
  const systems = scene.children.filter(child => child.name === 'Weather');
  assert.equal(systems.length, 3);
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
  const [rain, snow, dust] = systems;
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

  const sun = { direction: new THREE.Vector3(0, 0.6, -0.8), color: new THREE.Color(1, 0.9, 0.8), visible: true };
  assert.equal(weather.update(renderer, camera, { ...look, dust: 0.5 }, 3, sun), true);
  assert.equal(dust.visible, true);
  assert.equal(snow.visible, false);
  assert.equal(dust.geometry.drawRange.count, dropCount(0.5, DUST_MOTES));
  assert.deepEqual(dust.material.uniforms.sunDirection.value.toArray(), sun.direction.toArray());
  assert.ok(dust.material.uniforms.sunColor.value.r > 0, 'the sun lights the dust');
  weather.update(renderer, camera, { ...look, dust: 0.5 }, 3, { ...sun, visible: false });
  assert.equal(dust.material.uniforms.sunColor.value.r, 0, 'no sun, no sunlit dust');
  weather.hide();
  assert.ok(systems.every(system => !system.visible));

  weather.dispose();
  assert.equal(scene.children.filter(child => child.name === 'Weather').length, 0);
  assert.equal(wall.layers.mask, 1);
});

test('lightning flashes on the take clock, more often with more lightning', () => {
  assert.equal(lightningFlash(0, 12.3), 0);
  assert.equal(lightningFlash(1, Number.NaN), 0);
  const strikes = amount => {
    let count = 0;
    let lit = false;
    for (let time = 0; time < 400; time += 1 / 60) {
      const now = lightningFlash(amount, time) > 0.5;
      if (now && !lit) count++;
      lit = now;
    }
    return count;
  };
  const few = strikes(0.2), many = strikes(1);
  assert.ok(few > 0, 'some strikes at 0.2');
  assert.ok(many > few * 2, `more strikes at 1 (${many}) than at 0.2 (${few})`);
  // Seekable: the same moment always gives the same flash, and it never runs away.
  for (const time of [3.21, 77.7, 391.05]) {
    assert.equal(lightningFlash(0.6, time), lightningFlash(0.6, time));
    assert.ok(lightningFlash(1, time) <= 1.2);
  }
});

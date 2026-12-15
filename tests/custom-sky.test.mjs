import assert from 'node:assert/strict';
import test from 'node:test';
import { createCustomSky, SKY_IDS, SKY_PRESETS, skySettings } from '../src/custom-sky.mjs';
import { DEFAULT_LOOK, LOOK_PRESETS, lookForPreset, normalizeLook } from '../src/editor-look.mjs';

test('the editor offers the map sky and a set of custom skies', () => {
  assert.equal(SKY_IDS[0], 'map');
  assert.ok(SKY_IDS.length >= 12);
  assert.equal(skySettings('map'), null);
  for (const id of SKY_IDS.slice(1)) {
    const sky = skySettings(id);
    assert.ok(sky.name, id);
    for (const key of ['zenith', 'horizon', 'ground', 'sun', 'cloudColor', 'cloudShade']) assert.match(sky[key], /^#[0-9a-f]{6}$/i, `${id} ${key}`);
    assert.ok(sky.clouds >= 0 && sky.clouds <= 1, id);
  }
});

test('looks keep a known sky and fall back to the map sky', () => {
  assert.equal(DEFAULT_LOOK.skybox, 'map');
  assert.equal(normalizeLook({ skybox: 'aurora' }).skybox, 'aurora');
  assert.equal(normalizeLook({ skybox: 'nope' }).skybox, 'map');
  assert.equal(normalizeLook({ skybox: 'toString' }).skybox, 'map');
  assert.equal(lookForPreset('night').skybox, 'night');
  for (const [id, preset] of Object.entries(LOOK_PRESETS)) {
    if (preset.skybox) assert.ok(SKY_PRESETS[preset.skybox], `${id} names a sky that exists`);
  }
});

test('a custom sky shows only while one is picked and takes the look brightness and fog', () => {
  const sky = createCustomSky();
  assert.equal(sky.mesh.visible, false);
  assert.equal(sky.set('sunset', { brightness: 0.5, fog: 0.4, fogColor: '#ff0000' }), true);
  assert.equal(sky.mesh.visible, true);
  assert.equal(sky.current(), 'sunset');
  const { uniforms } = sky.mesh.material;
  assert.equal(uniforms.skyBrightness.value, 0.5);
  assert.ok(Math.abs(uniforms.skyFogMix.value - 0.34) < 1e-9);
  assert.ok(Math.abs(uniforms.skySunDirection.value.length() - 1) < 1e-9);
  sky.update(12.5);
  assert.equal(uniforms.skyTime.value, 12.5);
  assert.equal(sky.set('map'), false);
  assert.equal(sky.mesh.visible, false);
  sky.dispose();
});

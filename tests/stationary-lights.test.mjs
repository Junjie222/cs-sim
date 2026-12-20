import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CS_STATIONARY_PARAMS, stationaryLightTexels, validateStationaryLights,
} from '../src/cs-environment.mjs';

const params = (fill, cookie = 0) => {
  const values = Array.from({ length: CS_STATIONARY_PARAMS * 4 }, (_, i) => fill + i);
  values[5 * 4 + 3] = cookie;
  return values;
};
const descriptor = (overrides = {}) => ({
  schema: 'strafe-cs-stationary-lights-1', codename: 'de_train', scene: 'abc',
  shadows: { file: 'source-baked-lighting/stationary-shadows.png', width: 4096, convention: 'occlusion' },
  cookies: { file: 'source-baked-lighting/stationary-cookies.png', tiles: 2 },
  lights: [{ channel: 1, params: params(0, 2) }, { channel: 3, params: params(100) }],
  ...overrides,
});

test('stationary lights load only for their map and scene, with shadows', () => {
  assert.ok(validateStationaryLights(descriptor(), 'de_train', 'abc'));
  assert.equal(validateStationaryLights(descriptor(), 'de_nuke', 'abc'), undefined);
  assert.equal(validateStationaryLights(descriptor(), 'de_train', 'other'), undefined);
  assert.equal(validateStationaryLights(descriptor({ schema: 'x' }), 'de_train', 'abc'), undefined);
  assert.equal(validateStationaryLights(descriptor({ shadows: undefined }), 'de_train', 'abc'), undefined);
  assert.equal(validateStationaryLights(descriptor({ shadows: { file: 'source-baked-lighting/stationary-shadows.png', width: 8192, convention: 'occlusion' } }), 'de_train', 'abc'), undefined);
  assert.equal(validateStationaryLights(descriptor({ lights: [] }), 'de_train', 'abc'), undefined);
});

test('malformed lights are dropped and cookies the atlas lacks fall back to the soft edge', () => {
  const short = { channel: 1, params: params(0).slice(1) };
  const nan = { channel: 1, params: Object.assign(params(0), { 7: NaN }) };
  const badChannel = { channel: 4, params: params(0) };
  const outOfAtlas = { channel: 2, params: params(0, 3) };
  const result = validateStationaryLights(descriptor({ lights: [short, nan, badChannel, outOfAtlas, ...descriptor().lights] }), 'de_train', 'abc');
  assert.equal(result.lights.length, 3);
  assert.deepEqual(result.lights.map(light => [light.channel, light.cookie]), [[2, 0], [1, 2], [3, 0]]);
  assert.equal(result.cookies.tiles, 2);
  const noAtlas = validateStationaryLights(descriptor({ cookies: undefined }), 'de_train', 'abc');
  assert.equal(noAtlas.cookies, null);
  assert.deepEqual(noAtlas.lights.map(light => light.cookie), [0, 0]);
});

test('each light is one row of the constants texture', () => {
  const { lights } = validateStationaryLights(descriptor(), 'de_train', 'abc');
  const texels = stationaryLightTexels(lights);
  assert.equal(texels.length, 2 * CS_STATIONARY_PARAMS * 4);
  assert.equal(texels[0], 0);
  assert.equal(texels[CS_STATIONARY_PARAMS * 4], 100);
  assert.equal(texels[CS_STATIONARY_PARAMS * 4 + 5 * 4 + 3], 0);
  assert.equal(texels[5 * 4 + 3], 2);
});

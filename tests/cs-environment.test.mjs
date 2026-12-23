import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyLut, authoredExposure, clampExposure, CS2_LINEAR_TONEMAP, exposureRange, bakedAmbientHemisphere, bakedBrightness, buildEnvironment, CS2_DEFAULT_TONEMAP, cs2Tonemap, environmentSun,
  environmentTonemap, hemisphereFromAmbient, linearToSrgb, parseVentsEntities, parseVentsValue, parseVpostTonemap,
  skyAmbient, srgbByteToLinear, tonemapUniforms, validateEnvironment,
} from '../src/cs-environment.mjs';
import { CS_TONE_CURVE, createLutTexture, setCsDebugView, CS_DEBUG_VIEW } from '../src/cs-look.mjs';
import { csEnvironmentLighting } from '../src/local-scene.mjs';

const close = (actual, expected, epsilon = 1e-4) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`);

// Trimmed from de_dust2's default_ents.vents (Source2Viewer-CLI -d), with its CRLF line ends.
const DUST2_VENTS = [
  '====0====', 'classname                      "worldspawn"', 'skyname                        "foo"',
  '====300====', 'bakedshadowindex               "0"', 'color                          [ 255, 222, 189 ]',
  'brightness                     2.5', 'skycolor                       [ 211, 226, 248 ]', 'skyintensity                   0.960784',
  'skyambientbounce               [ 151, 151, 151 ]', 'brightnessscale                1.0', 'minroughness                   0.0',
  'enabled                        true', 'classname                      "light_environment"',
  'origin                         [ -1733.024414, 2222.490967, 72.0 ]', 'angles                         [ 50.0, 43.0, 0.0 ]',
  'hammerUniqueId                 "2:23513:19679"',
  '====301====', 'master                         true', 'maxexposure                    1.1', 'minexposure                    0.925',
  'enableexposure                 true',
  'postprocessing                 resource_name:"lighting/postprocessing/de_dust2_prefab/de_dust2_prefab.vpost"',
  'classname                      "post_processing_volume"',
  '====302====', 'cubemapfogmaxopacity           0.5', 'cubemapfogstartdistance        512.0', 'classname                      "env_cubemap_fog"',
  '====303====', 'classname                      "light_rect"', 'brightness                     -0.320312',
  '',
].join('\r\n');

const DUST2_VPOST = `{
	_class = "CPostProcessData"
	m_layers = [ {
			_class = "CToneMappingLayer"
			m_params = {
				m_flExposureBias = 0.0
				m_flShoulderStrength = 0.0
				m_flLinearStrength = 0.0009
				m_flLinearAngle = 0.0009
				m_flToeStrength = 1.0
				m_flToeNum = 1.0
				m_flToeDenom = 1.0
				m_flWhitePoint = 1.648926
			}
		}, {
			_class = "CColorLookupColorCorrectionLayer"
			m_nDim = 32
		} ]
}`;

test('parses .vents values', () => {
  assert.equal(parseVentsValue('true'), true);
  assert.equal(parseVentsValue(' false '), false);
  assert.equal(parseVentsValue('"0"'), '0');
  assert.equal(parseVentsValue('2.5'), 2.5);
  assert.equal(parseVentsValue('-0.320312'), -0.320312);
  assert.deepEqual(parseVentsValue('[ 255, 222, 189 ]'), [255, 222, 189]);
  assert.deepEqual(parseVentsValue('[  ]'), []);
  assert.equal(parseVentsValue('resource_name:"maps/x.vpost"'), 'maps/x.vpost');
  assert.equal(parseVentsValue('"-nan(ind)"'), '-nan(ind)');
});

test('splits a CRLF entity dump into entities', () => {
  const entities = parseVentsEntities(DUST2_VENTS);
  assert.deepEqual(entities.map(row => row.classname), ['worldspawn', 'light_environment', 'post_processing_volume', 'env_cubemap_fog', 'light_rect']);
  const light = entities[1];
  assert.deepEqual(light.color, [255, 222, 189]);
  assert.equal(light.brightness, 2.5);
  assert.equal(light.bakedshadowindex, '0');
  assert.deepEqual(light.angles, [50, 43, 0]);
});

test('reads the quoted vectors of maps compiled by older tools', () => {
  const [sun] = parseVentsEntities(['====12====', 'classname "light_environment"', 'origin "-1.5 0 72.25"', 'angles "50.0 194.0 0.0"', 'targetname "1 2 3"', ''].join('\n'));
  assert.deepEqual([sun.origin, sun.angles, sun.targetname], [[-1.5, 0, 72.25], [50, 194, 0], '1 2 3']);
});

test('builds an environment layer from the entities and the .vpost', () => {
  const tonemap = parseVpostTonemap(DUST2_VPOST);
  assert.deepEqual(tonemap, { exposureBias: 0, shoulderStrength: 0, linearStrength: 0.0009, linearAngle: 0.0009,
    toeStrength: 1, toeNum: 1, toeDenom: 1, whitePoint: 1.648926 });
  const environment = buildEnvironment(parseVentsEntities(DUST2_VENTS), { codename: 'de_dust2', tonemap,
    lut: { size: 2, base64: 'AAAA' }, postprocessing: 'lighting/x.vpost' });
  assert.equal(environment.schema, 'strafe-cs-environment-1');
  assert.equal(environment.lightEnvironment.brightness, 2.5);
  assert.equal(environment.lightEnvironment.hammerUniqueId, undefined);
  assert.equal(environment.postProcessingVolumes.length, 1);
  assert.equal(environment.cubemapFog[0].cubemapfogmaxopacity, 0.5);
  assert.equal(environment.light_rect, undefined);
  assert.equal(environment.bakedBrightness, 2.5);
  assert.equal(environment.postProcessing.file, 'lighting/x.vpost');
  assert.deepEqual(environment.postProcessing.tonemap, tonemap);
  assert.equal(validateEnvironment(JSON.parse(JSON.stringify(environment)), 'de_dust2')?.codename, 'de_dust2');
  assert.equal(validateEnvironment(environment, 'de_nuke'), undefined);
  assert.equal(validateEnvironment({ schema: 'other' }), undefined);
  assert.equal(parseVpostTonemap('_class = "CBloomLayer"'), undefined);
});

test('the baked atlas scale follows bake-lightmap.py: brightness * scale, or 1 without a sun', () => {
  assert.equal(bakedBrightness({ lightEnvironment: { brightness: 2.5, brightnessscale: 2 } }), 5);
  assert.equal(bakedBrightness({ lightEnvironment: { brightness: 0, brightnessscale: 1 } }), 1);
  assert.equal(bakedBrightness({}), 1);
});

test('the sun comes from light_environment in CS2 units and the scene frame', () => {
  const sun = environmentSun(buildEnvironment(parseVentsEntities(DUST2_VENTS)));
  close(sun.brightness, 2.5);
  // Pitch 50 down, yaw 43: towards the sun is -forward, Source (x, y, z) -> scene (y, z, x).
  close(sun.toSun[0], -Math.cos(50 * Math.PI / 180) * Math.sin(43 * Math.PI / 180));
  close(sun.toSun[1], Math.sin(50 * Math.PI / 180));
  close(sun.toSun[2], -Math.cos(50 * Math.PI / 180) * Math.cos(43 * Math.PI / 180));
  close(sun.color[0], 1);
  close(sun.color[1], srgbByteToLinear(222));
  close(sun.minRoughness, 0.04);
  assert.equal(sun.renderSpecular, true);
  assert.equal(sun.bakedShadowIndex, 0);
});

test('sRGB conversions round-trip', () => {
  for (const value of [0, 10, 64, 128, 200, 255]) close(linearToSrgb(srgbByteToLinear(value)) * 255, value, 1e-3);
});

test('sky ambient without bounce is the sky from above and black from below', () => {
  const environment = { lightEnvironment: { skycolor: [127, 179, 200], skyintensity: 2.5, skyambientbounce: [0, 0, 0],
    color: [241, 234, 209], brightness: 3.8, angles: [50, 43, 0] } };
  const ambient = skyAmbient(environment);
  const sky = [127, 179, 200].map(value => srgbByteToLinear(value) * 2.5);
  ambient.vertical.forEach((value, i) => close(value, sky[i] * 0.5));
  ambient.constant.forEach((value, i) => close(value, sky[i] * 0.5));
  const hemisphere = hemisphereFromAmbient(ambient);
  hemisphere.sky.forEach((value, i) => close(value, sky[i]));
  hemisphere.ground.forEach(value => close(value, 0));
});

test('sky ambient bounces the sky and the sun off the ground (WorldLightingInfo.UpdateAmbientLighting)', () => {
  const environment = buildEnvironment(parseVentsEntities(DUST2_VENTS));
  const ambient = skyAmbient(environment);
  const sky = [211, 226, 248].map(value => srgbByteToLinear(value) * 0.960784);
  const bounce = srgbByteToLinear(151);
  const sun = [255, 222, 189].map(value => srgbByteToLinear(value) * 2.5);
  const sunDown = -Math.sin(50 * Math.PI / 180);
  for (let i = 0; i < 3; i++) {
    close(ambient.vertical[i], sky[i] * 0.5 - sky[i] * bounce * 0.5 + sun[i] * bounce * 0.5 * sunDown);
    close(ambient.constant[i], sky[i] * 0.5 + sky[i] * bounce * 0.5 + sun[i] * bounce * 0.5 * Math.abs(sunDown));
  }
  const { sky: up, ground } = hemisphereFromAmbient(ambient);
  // Straight up sees the sky alone; straight down sees the bounced sky and sun.
  for (let i = 0; i < 3; i++) {
    close(up[i], sky[i]);
    close(ground[i], sky[i] * bounce + sun[i] * bounce * Math.abs(sunDown));
  }
  // An explicit ground colour replaces the bounce model.
  const grounded = skyAmbient({ lightEnvironment: { ...environment.lightEnvironment, groundcolor: [0, 0, 0] } });
  grounded.vertical.forEach((value, i) => close(value, sky[i] * 0.5));
  // A fallback bounce only stands in for a black or missing one.
  const authored = skyAmbient(environment, { fallbackBounce: [0, 0, 0] });
  authored.constant.forEach((value, i) => close(value, ambient.constant[i]));
  const black = { lightEnvironment: { ...environment.lightEnvironment, skyambientbounce: [0, 0, 0] } };
  const filled = hemisphereFromAmbient(skyAmbient(black, { fallbackBounce: [151, 151, 151] }));
  filled.ground.forEach((value, i) => close(value, ground[i]));
  hemisphereFromAmbient(skyAmbient(black)).ground.forEach(value => close(value, 0));
});

test('exposure follows VRF ExposureSettings: bounds, clamp and compensation', () => {
  // Dust II: min 0.925, max 1.1; with no measured view the app sits halfway between the clamp's two ends.
  close(authoredExposure(buildEnvironment(parseVentsEntities(DUST2_VENTS))), (0.925 + 1.1) / 2);
  const nuke = { postProcessingVolumes: [{ master: true, minexposure: 1, maxexposure: 0.85, enableexposure: true }] };
  // An inverted range: a bright view (scalar below the minimum) gets the minimum, any other the maximum.
  assert.equal(clampExposure(exposureRange(nuke), 0.5), 1);
  assert.equal(clampExposure(exposureRange(nuke), 3), 0.85);
  assert.equal(authoredExposure(nuke, 0.5), 1);
  close(authoredExposure(nuke), 0.925);
  assert.equal(authoredExposure({ postProcessingVolumes: [{ master: true, minexposure: 0.5, maxexposure: 2, enableexposure: false }] }), 1);
  // Compensation only applies with exposure control on.
  assert.equal(authoredExposure({ postProcessingVolumes: [{ minexposure: 0.8, maxexposure: 0.8, exposurecompensation: 1 }] }), 1);
  close(authoredExposure({ postProcessingVolumes: [{ minexposure: 0.8, maxexposure: 0.8, exposurecompensation: 1, enableexposure: true }] }), 1.6);
  // GetExposureBound: a positive linear bound, else 2^log, else the defaults 0.25 / 8.
  assert.deepEqual(exposureRange({ postProcessingVolumes: [{ enableexposure: true, minexposure: 0, minlogexposure: -1 }] }),
    { min: 0.5, max: 8, compensation: 0 });
  assert.equal(authoredExposure({}), 1);
});

test('the default CS2 curve keeps a linear toe and maps mid grey to 0.44 sRGB', () => {
  const slope = cs2Tonemap(1e-4) / 1e-4;
  close(slope, 1.0, 0.01);
  close(linearToSrgb(cs2Tonemap(0.18)), 0.439, 0.005);
  close(linearToSrgb(cs2Tonemap(1)), 0.773, 0.005);
  close(cs2Tonemap(1000), 1, 1e-6);
  // Monotonic.
  let previous = -1;
  for (let x = 0; x <= 8; x += 0.05) {
    const value = cs2Tonemap(x);
    assert.ok(value >= previous);
    previous = value;
  }
});

test('the dust2/mirage/nuke curve is linear up to its white point', () => {
  const tonemap = parseVpostTonemap(DUST2_VPOST);
  const white = 2 ** tonemap.whitePoint;
  close(cs2Tonemap(0.18, tonemap), 2.8 * 0.18 / white, 1e-3);
  close(cs2Tonemap(0.05, tonemap, 0.925), 2.8 * 0.925 * 0.05 / white, 1e-3);
  close(cs2Tonemap(white / 2.8, tonemap), 1, 1e-6);
  close(cs2Tonemap(5, tonemap), 1, 1e-6);
  const [a, b, c, d, e, f, w, scale] = tonemapUniforms(tonemap);
  assert.deepEqual([a, b, c, d, e, f], [0, 0.0009, 0.0009, 1, 1, 1]);
  close(w, white);
  assert.ok(scale < 0, 'the linear family divides two negative values');
});

test('environment tone curve falls back to the near-linear curve on a CS map without one, VRF defaults otherwise', () => {
  assert.deepEqual(environmentTonemap({}), { ...CS2_DEFAULT_TONEMAP });
  const overpass = buildEnvironment([], { codename: 'de_overpass' });
  assert.deepEqual(environmentTonemap(overpass), { ...CS2_LINEAR_TONEMAP });
  close(linearToSrgb(cs2Tonemap(0.18, CS2_LINEAR_TONEMAP)), 0.46, 0.01);
  close(cs2Tonemap(1000, CS2_LINEAR_TONEMAP), 1, 1e-6);
  assert.deepEqual(environmentTonemap({ postProcessing: { tonemap: { whitePoint: 2 } } }), { ...CS2_DEFAULT_TONEMAP });
});

test('LUT lookups use red-fastest texel order and interpolate', () => {
  const size = 2;
  const rgb = new Uint8Array(size ** 3 * 3);
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const index = (b * size * size + g * size + r) * 3;
    rgb.set([r * 255, g * 255, b * 255], index);
  }
  assert.deepEqual(applyLut([1, 0, 0], { size, rgb }), [1, 0, 0]);
  assert.deepEqual(applyLut([0, 0, 1], { size, rgb }), [0, 0, 1]);
  applyLut([0.25, 0.5, 0.75], { size, rgb }).forEach((value, i) => close(value, [0.25, 0.5, 0.75][i]));
  const texture = createLutTexture({ size, rgb });
  assert.equal(texture.image.width, 2);
  assert.deepEqual([...texture.image.data.slice(4, 8)], [255, 0, 0, 255]);
});

test('the CS2 curve is wired into CustomToneMapping and shared by every built-in material', () => {
  assert.match(THREE.ShaderChunk.tonemapping_pars_fragment, /uniform float csToneCurve\[ 8 \]/);
  assert.match(THREE.ShaderChunk.tonemapping_pars_fragment, /vec3 CustomToneMapping\( vec3 color \) \{\n\tif \( csToneCurve\[ 7 \] == 0\.0 \)/);
  const cloned = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms);
  assert.equal(cloned.csToneCurve.value, CS_TONE_CURVE);
  assert.equal(THREE.UniformsUtils.clone(THREE.ShaderLib.basic.uniforms).csToneCurve.value, CS_TONE_CURVE);
});

test('debug views take known names only', () => {
  assert.equal(setCsDebugView('roughness'), true);
  assert.equal(CS_DEBUG_VIEW.value, 3);
  setCsDebugView('nonsense');
  assert.equal(CS_DEBUG_VIEW.value, 0);
});

test('environment lighting calibrates the sun, atlas and exposure in CS2 units', () => {
  const tonemap = parseVpostTonemap(DUST2_VPOST);
  const environment = buildEnvironment(parseVentsEntities(DUST2_VENTS), { codename: 'de_dust2', tonemap });
  const lighting = csEnvironmentLighting(environment);
  close(lighting.sunIntensity, Math.PI * 2.5);
  close(lighting.lightMapIntensity, Math.PI * 2.5 * 2);
  close(lighting.exposure, (0.925 + 1.1) / 2);
  assert.deepEqual(lighting.curve, tonemapUniforms(tonemap));
  assert.equal(lighting.lut, undefined);
  assert.ok(lighting.hemisphere.sky[2] > lighting.hemisphere.ground[2]);
  assert.equal(csEnvironmentLighting({}), undefined);
  // The bake's shaded-texel mean, when measured, lights the props in the atlas's own units.
  const measured = buildEnvironment(parseVentsEntities(DUST2_VENTS), { bakedAmbient: { shade: [0.08, 0.06, 0.04] } });
  assert.deepEqual(measured.bakedAmbient, { shade: [0.08, 0.06, 0.04] });
  const { sky, ground } = csEnvironmentLighting(measured).hemisphere;
  [0.08, 0.06, 0.04].forEach((value, i) => {
    close(sky[i], value * 2.5 * 2 * 1.2);
    close(ground[i], value * 2.5 * 2 * 0.8);
  });
  assert.equal(bakedAmbientHemisphere(measured, 2).sky.length, 3);
  assert.equal(buildEnvironment([], { bakedAmbient: { shade: [1, 'x', 0] } }).bakedAmbient, undefined);
  assert.equal(bakedAmbientHemisphere({ bakedAmbient: { shade: [2, 0, 0] } }, 2), undefined);
});

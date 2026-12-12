import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  contrastBrightness, csSurfaceFeatures, csSurfaceKey, layerOcclusion, patchCsSurface, THREE_MIN_ROUGHNESS,
} from '../src/cs-surface.mjs';
import {
  bsplineWeights, CS_BAKED_LIGHTING_SCHEMA, sunShadowFilter, validateBakedLighting,
} from '../src/cs-environment.mjs';
import { bakeLighting, CS_SUN_SHADOW_TAP_SHIFT } from '../src/local-scene.mjs';

const close = (actual, expected, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);

function material(vmat, maps = {}) {
  const result = new THREE.MeshStandardMaterial({ normalMap: new THREE.Texture(), map: new THREE.Texture(), ...maps });
  result.userData.vmat = vmat;
  return result;
}

// The physical program with every #include expanded, as three.js compiles it.
function expand(source) {
  return source.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_, name) => expand(THREE.ShaderChunk[name]));
}
function compile(target) {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  target.onBeforeCompile(shader, {});
  return { ...shader, fragment: expand(shader.fragmentShader), vertex: expand(shader.vertexShader) };
}

test('roughness comes from the normal alpha on CS2 shaders, through ContrastBrightness on height layers', () => {
  const complex = csSurfaceFeatures(material({ ShaderName: 'csgo_complex.vfx' }));
  assert.deepEqual(complex, { roughness: 'normal-alpha' });
  const environment = csSurfaceFeatures(material({ ShaderName: 'csgo_environment.vfx',
    FloatParams: { g_fTextureRoughnessContrast1: 1.5, g_fTextureRoughnessBrightness1: 0.8 },
    VectorParams: { g_vAmbientOcclusionLevels1: [0.1, 0.6, 0.9, 0] } }));
  assert.equal(environment.roughness, 'normal-alpha');
  assert.deepEqual(environment.roughnessContrastBrightness, [1.5, 0.8]);
  assert.deepEqual(environment.occlusionLevels, [0.1, 0.6, 0.9]);
  // An adapted (ORM) export already has roughness in its green channel.
  const orm = new THREE.Texture();
  assert.equal(csSurfaceFeatures(material({ ShaderName: 'csgo_vertexlitgeneric.vfx', IntParams: { F_SPECULAR_DIRECT: 1 } },
    { aoMap: orm, roughnessMap: orm })), undefined);
  // Without a normal map there is nothing to read.
  assert.equal(csSurfaceFeatures(material({ ShaderName: 'csgo_complex.vfx' }, { normalMap: null })), undefined);
  assert.equal(csSurfaceFeatures(material({ ShaderName: 'csgo_glass.vfx' })), undefined);
});

test('legacy shaders draw a highlight only with F_SPECULAR_DIRECT', () => {
  assert.equal(csSurfaceFeatures(material({ ShaderName: 'csgo_lightmappedgeneric.vfx', IntParams: {} })).noDirectSpecular, true);
  assert.equal(csSurfaceFeatures(material({ ShaderName: 'csgo_vertexlitgeneric.vfx', IntParams: { F_SPECULAR_DIRECT: 1 } })).noDirectSpecular, undefined);
  assert.equal(csSurfaceFeatures(material({ ShaderName: 'csgo_complex.vfx' })).noDirectSpecular, undefined);
});

test('the sun minimum roughness only compiles in above three.js own floor', () => {
  const vmat = { ShaderName: 'csgo_complex.vfx' };
  assert.equal(csSurfaceFeatures(material(vmat), { minRoughness: 0.043 }).sunMinRoughness, undefined);
  assert.equal(csSurfaceFeatures(material(vmat), { minRoughness: 0.2 }).sunMinRoughness, 0.2);
  assert.ok(THREE_MIN_ROUGHNESS > 0.043);
});

test('static overlays: mod2x, multiply, unlit and the first flipbook cell', () => {
  const overlay = (ints, vectors) => csSurfaceFeatures(material({ ShaderName: 'csgo_static_overlay.vfx', IntParams: ints, VectorParams: vectors }, { normalMap: null }));
  assert.equal(overlay({ F_BLEND_MODE: 3 }).overlay, 'mod2x');
  assert.equal(overlay({ F_BLEND_MODE: 6 }).overlay, 'multiply');
  assert.equal(overlay({ F_BLEND_MODE: 1 }).overlay, 'unlit');
  assert.equal(overlay({ F_BLEND_MODE: 1, F_LIT: 1 }), undefined);
  assert.deepEqual(overlay({ F_BLEND_MODE: 3, F_TEXTURE_ANIMATION: 1 }, { g_vAnimationGrid: [8, 8, 0, 0] }).animationGrid, [8, 8]);
});

test('the program key names features only, so values never multiply programs', () => {
  const a = csSurfaceFeatures(material({ ShaderName: 'csgo_environment.vfx', FloatParams: { g_fTextureRoughnessContrast1: 2 } }));
  const b = csSurfaceFeatures(material({ ShaderName: 'csgo_environment.vfx', FloatParams: { g_fTextureRoughnessContrast1: 3 } }));
  assert.equal(csSurfaceKey(a), csSurfaceKey(b));
  assert.notEqual(csSurfaceKey(a), csSurfaceKey(csSurfaceFeatures(material({ ShaderName: 'csgo_complex.vfx' }))));
});

test('VRF LayerOcclusion and ContrastBrightness', () => {
  for (const value of [0, 0.25, 0.5, 1]) close(layerOcclusion(value, [0, 0.5, 1]), value, 1e-4);
  close(layerOcclusion(0.5, [0, 0.75, 1]), 0.25, 1e-3);
  close(layerOcclusion(1, [0, 0.5, 0.8]), 1);
  close(contrastBrightness(0.5, 3, 1), 0.5);
  close(contrastBrightness(0.6, 2, 0.5), 0.35);
});

test('the surface patch compiles in every hook it needs and patches compatible merged batches', () => {
  const environment = material({ ShaderName: 'csgo_environment.vfx' }, { roughnessMap: new THREE.Texture() });
  const features = patchCsSurface(environment, { minRoughness: 0.3 });
  assert.equal(environment.roughnessMap, null);
  assert.equal(environment.roughness, 1);
  assert.equal(patchCsSurface(environment), features, 'patched once');
  const { fragment, uniforms } = compile(environment);
  for (const marker of ['float csRoughness = texture2D( normalMap, vNormalMapUv ).a;', 'reflectedLight.directDiffuse *= csOcclusion;',
    'material.roughness = max( material.roughness, csSunMinRoughness );', 'material.roughness = csRoughnessBeforeSun;']) {
    assert.ok(fragment.includes(marker), marker);
  }
  assert.equal(uniforms.csSunMinRoughness.value, 0.3);
  const legacy = material({ ShaderName: 'csgo_lightmappedgeneric.vfx' });
  patchCsSurface(legacy);
  assert.ok(compile(legacy).fragment.includes('reflectedLight.directSpecular = vec3( 0.0 );'));
  const decal = material({ ShaderName: 'csgo_static_overlay.vfx', IntParams: { F_BLEND_MODE: 3 } }, { normalMap: null });
  patchCsSurface(decal);
  assert.equal(decal.blending, THREE.CustomBlending);
  assert.equal(decal.blendSrc, THREE.DstColorFactor);
  assert.equal(decal.blendDst, THREE.SrcColorFactor);
  assert.ok(compile(decal).fragment.includes('vec3 csFactor = 2.0 * mix( vec3( 0.5 )'));
  const merged = material({ ShaderName: 'csgo_complex.vfx' });
  merged.customProgramCacheKey = () => 'x:static-maps-3';
  assert.deepEqual(patchCsSurface(merged), { roughness: 'normal-alpha' });
  assert.equal(merged.roughnessMap, null);
});

test('the baked sun shadow layer: B-spline taps at LOD 0, centroid atlas coordinates, RGBM irradiance', () => {
  const sunShadow = { texture: new THREE.Texture(), bicubic: true };
  const wall = bakeLighting(new THREE.MeshStandardMaterial({ lightMap: new THREE.Texture() }),
    { shadowIsOcclusion: true, sunShadow, rgbmScale: 8 });
  const { fragment, vertex, uniforms } = compile(wall);
  assert.equal(uniforms.csSunShadow.value, sunShadow.texture);
  assert.equal(uniforms.csSunShadowTapShift, CS_SUN_SHADOW_TAP_SHIFT);
  assert.ok(fragment.includes('#define CS_SUN_SHADOW_BICUBIC'));
  assert.ok(fragment.includes('float bakedSun = 1.0 - csSampleSunShadow( vLightMapUv );'));
  assert.ok(fragment.includes('lightMapTexel.rgb * lightMapTexel.a * ( CS_LIGHTMAP_RGBM_SCALE * lightMapIntensity )'));
  assert.ok(!fragment.includes('textureLod( lightMap, vLightMapUv, 2.0 )') || fragment.includes('#else\n            float bakedSun = texture2D'));
  assert.match(vertex, /centroid varying vec2 vLightMapUv;/);
  assert.match(fragment, /centroid varying vec2 vLightMapUv;/);
  assert.match(wall.customProgramCacheKey(), /sun-shadow-bicubic:rgbm$/);
  // Without the layer the environment reading takes one LOD-0 tap of the atlas alpha.
  const plain = bakeLighting(new THREE.MeshStandardMaterial({ lightMap: new THREE.Texture() }), { shadowIsOcclusion: true });
  assert.ok(compile(plain).fragment.includes('float bakedSun = 1.0 - textureLod( lightMap, vLightMapUv, 0.0 ).a;'));
  assert.equal(compile(plain).uniforms.csSunShadow, undefined);
});

test('baked-lighting descriptors are pinned to their map and scene', () => {
  const descriptor = {
    schema: CS_BAKED_LIGHTING_SCHEMA, codename: 'de_nuke', scene: 'a'.repeat(64),
    shadow: { file: 'source-baked-lighting/baked-sun-shadow.png', width: 8192, sourceWidth: 8192, channel: 0, convention: 'occlusion' },
    irradiance: { file: 'source-baked-lighting/baked-irradiance-rgbm.png', width: 4096, encoding: 'rgbm', range: 16 },
  };
  assert.deepEqual(validateBakedLighting(descriptor, 'de_nuke', 'a'.repeat(64)),
    { shadow: { width: 8192, sourceWidth: 8192 }, irradiance: { width: 4096, range: 16 } });
  assert.equal(validateBakedLighting(descriptor, 'de_nuke', 'b'.repeat(64)), undefined);
  assert.equal(validateBakedLighting(descriptor, 'de_dust2', 'a'.repeat(64)), undefined);
  assert.deepEqual(Object.keys(validateBakedLighting({ ...descriptor, irradiance: { ...descriptor.irradiance, width: 8192 } }, 'de_nuke')), ['shadow']);
  assert.equal(validateBakedLighting({ ...descriptor, shadow: { ...descriptor.shadow, file: '../x.png' }, irradiance: undefined }), undefined);
});

test('CS2 filters the baked shadow with the B-spline only on atlases wider than 4096', () => {
  assert.deepEqual(sunShadowFilter({ width: 8192, sourceWidth: 8192 }), { bicubic: true, shift: -1 });
  assert.deepEqual(sunShadowFilter({ width: 4096, sourceWidth: 8192 }), { bicubic: true, shift: -0.5 });
  assert.deepEqual(sunShadowFilter({ width: 4096, sourceWidth: 4096 }), { bicubic: false, shift: 0 });
  for (const f of [0, 0.3, 0.5, 1]) close(bsplineWeights(f).reduce((a, b) => a + b, 0), 1);
  assert.deepEqual(bsplineWeights(0).map(w => Math.round(w * 6)), [1, 4, 1, 0]);
});

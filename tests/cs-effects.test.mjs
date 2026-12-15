import assert from 'node:assert/strict';
import test from 'node:test';
import { MeshStandardMaterial } from 'three';
import { csEffectSettings, patchCsEffectCard } from '../src/cs-effects.mjs';

const dust = () => Object.assign(new MeshStandardMaterial({ transparent: true }), { userData: { vmat: {
  ShaderName: 'csgo_effects.vfx',
  FloatParams: { g_flFadeDistance: 210, g_flFadeMin: 0, g_flFadeMax: 1, g_flFadeFalloff: 1, g_flFresnelExponent: 1.369,
    g_flFresnelMin: 0, g_flFresnelMax: 1, g_flOpacityScale: 1 },
  VectorParams: { g_vMask1Scale: [0.25, 1, 0, 0], g_vMask1PanSpeed: [0.015, 0, 0, 0] },
  TextureParams: { g_tMask1: 'materials/effects/smoke/dust_001_mask.vtex' },
} } });

test('csgo_effects cards read their fades and masks from the vmat', () => {
  const settings = csEffectSettings(dust());
  assert.deepEqual(settings.fresnel, [0, 1, 1.369]);
  assert.ok(Math.abs(settings.fade[2] - 210 * 0.0254) < 1e-9, 'fade distance is in scene metres');
  assert.deepEqual(settings.mask1, [0.25, 1, 0.015, 0]);
  assert.deepEqual(settings.mask2, [1, 1, 0, 0]);
  assert.equal(settings.masks, true);
  assert.equal(csEffectSettings(new MeshStandardMaterial()), null);
});

test('only csgo_effects materials are patched, once, with their own program key', () => {
  const plain = new MeshStandardMaterial();
  assert.equal(patchCsEffectCard(plain), false);
  assert.equal(plain.onBeforeCompile, MeshStandardMaterial.prototype.onBeforeCompile);
  const card = dust();
  assert.equal(patchCsEffectCard(card), true);
  assert.equal(card.depthWrite, false);
  assert.match(card.customProgramCacheKey(), /cs-effect$/);
  const compile = card.onBeforeCompile;
  assert.equal(patchCsEffectCard(card), true);
  assert.equal(card.onBeforeCompile, compile);
  const shader = { uniforms: {}, fragmentShader: '#include <common>\nvoid main() {\n#include <opaque_fragment>\n}' };
  card.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /csEffectMask\(vMapUv/);
  assert.match(shader.fragmentShader, /#include <opaque_fragment>/);
  assert.ok(shader.uniforms.csEffectTime && shader.uniforms.csEffectFade);
});

import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { CS_FOG, installWorldFog, setWorldFog, skyHarmonics, worldFogValues } from '../src/map-fog.mjs'

const near = (value, expected, slack = 1e-4) => assert.ok(Math.abs(value - expected) <= slack, `${value} is not ${expected}`)
/** The shader's gradient fog share at a distance and height (Source units). */
const gradientShare = (v, distance, height) => distance <= v[4] ? 0 : v[1] * Math.min(1, Math.max(1e-4, (distance - v[4]) * v[5])) ** v[6] * Math.min(1, Math.max(1e-4, height * v[8] + v[9])) ** v[7]

test('gradient fog follows its start, end, strongest share and heights', () => {
  const values = worldFogValues({ gradientFog: [{ fogstart: '500', fogend: '4500', fogmaxopacity: '0.4', fogfalloffexponent: '1', fogcolor: [255, 255, 255, 255], fogstrength: '2',
    heightfog: 'true', fogstartheight: '1000', fogendheight: '0', fogverticalexponent: '1' }] })
  near(gradientShare(values, 400, 1000), 0)
  near(gradientShare(values, 2500, 1000), 0.2)
  near(gradientShare(values, 9000, 1000), 0.4)
  near(gradientShare(values, 9000, 500), 0.2)
  near(gradientShare(values, 9000, -100), 0.4 * 1e-4)
  near(values[12], 2)
  const flat = worldFogValues({ gradientFog: [{ fogstart: 0, fogend: 100, fogcolor: [0, 0, 0] }] })
  near(gradientShare(flat, 100, -5000), 1)
})

test('a map without fog, or with fog that starts disabled, has none', () => {
  assert.equal(worldFogValues(undefined), null)
  assert.equal(worldFogValues({ gradientFog: [{ StartDisabled: 'true', fogstart: 0, fogend: 100 }], cubemapFog: [] }), null)
  assert.equal(worldFogValues({ cubemapFog: [{ cubemapfogstartdistance: 0, cubemapfogenddistance: 100 }] }), null, 'cubemap fog needs the sky')
})

test('the sky harmonics give back an even sky', () => {
  const pixels = new Uint8Array(16 * 8 * 4).fill(128), harmonics = skyHarmonics(pixels, 16, 8)
  const linear = ((128 / 255 + 0.055) / 1.055) ** 2.4
  near(harmonics[0] * 0.282095, -Math.log(1 - linear), 0.01)
  for (let i = 1; i < 9; i += 1) near(harmonics[i * 3], 0, 0.02)
})

test('installing twice patches the chunks once, and off is really off', () => {
  installWorldFog()
  const chunk = THREE.ShaderChunk.tonemapping_fragment
  installWorldFog()
  assert.equal(THREE.ShaderChunk.tonemapping_fragment, chunk)
  assert.ok(THREE.ShaderLib.standard.uniforms.csFog.value === CS_FOG)
  setWorldFog(new Float32Array(60).fill(1)); assert.equal(CS_FOG[0], 1)
  setWorldFog(null); assert.equal(CS_FOG[0], 0)
})

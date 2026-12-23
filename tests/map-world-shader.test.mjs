import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createWorldDepthMaterial, createWorldMaterial, worldBatchKey, worldDefines } from '../src/map-world-shader.mjs'
import { worldFeatures } from '../src/map-material-table.mjs'
import { createWorldLighting } from '../src/map-native-light.mjs'
import { BAKED_LIGHT_GLSL } from '../src/local-scene.mjs'

const texture = new THREE.Texture(), arrays = { C: 0, N: 1, H: -1, X: -1 }
const lighting = ({ baked, ...options } = {}) => createWorldLighting({ glsl: BAKED_LIGHT_GLSL, baked: { irradiance: texture, sunShadow: { texture, bicubic: true }, rgbmScale: 16, ...baked }, relight: { value: 0 }, tapShift: { value: 0 }, lightMapIntensity: 2, ...options })
const shared = light => ({ uniforms: { worldTable: { value: null } }, features: worldFeatures([]), textures: [texture, texture], blank: texture, light })
const compile = (material, library) => {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib[library].vertexShader, fragmentShader: THREE.ShaderLib[library].fragmentShader }
  material.onBeforeCompile(shader)
  return shader
}

test('materials share a batch only with the same family, sides, cutout, light and arrays', () => {
  const material = { family: 'E', masked: false, doubleSided: false, layers: [{}] }
  assert.equal(worldBatchKey(material, arrays, true).id, 'E|map|C0|N1|H-1|X-1')
  const ids = new Set([worldBatchKey(material, arrays, true).id, worldBatchKey(material, arrays, false).id, worldBatchKey({ ...material, masked: true }, arrays, true).id, worldBatchKey({ ...material, doubleSided: true }, arrays, true).id])
  assert.equal(ids.size, 4)
  // What is slow to compile stays out of the program of everything else.
  for (const layers of [[{}, {}, {}], [{ uv: 0 }], [{ detail: {} }]]) assert.equal(worldBatchKey({ ...material, layers }, arrays, true).id, 'Er|map|C0|N1|H-1|X-1')
})

test("every chunk of three's shader the materials replace is still there", () => {
  for (const family of ['E', 'G']) for (const light of [lighting(), lighting({ baked: { stationary: { count: 1, data: texture, grid: texture, gridFrame: texture, shadows: texture, cookies: texture, cookieTiles: 4 } } })]) {
    const material = createWorldMaterial(worldBatchKey({ family, masked: true, layers: [{}] }, arrays, true), shared(light), { paint: true })
    const shader = compile(material, 'physical')
    assert.ok(shader.uniforms.worldColorMaps.value && shader.uniforms.csSunShadow.value)
    assert.match(shader.fragmentShader, /worldSurface\(\)/); assert.match(shader.fragmentShader, /directLight\.color \*= bakedSun/)
    assert.equal(material.lightMapIntensity, 2)
  }
  const cutout = worldBatchKey({ family: 'G', masked: true }, arrays, true)
  assert.match(compile(createWorldDepthMaterial(cutout, shared(lighting()), 'depth'), 'depth').fragmentShader, /discard/)
  assert.match(compile(createWorldDepthMaterial(cutout, shared(lighting()), 'distance'), 'distance').fragmentShader, /discard/)
  assert.equal(createWorldDepthMaterial(worldBatchKey({ family: 'G' }, arrays, true), shared(lighting())), undefined)
})

test('a program holds only the parts its batch and its map need', () => {
  const none = worldFeatures([]), all = Object.fromEntries(Object.keys(none).map(name => [name, true]))
  const names = (key, attributes, features) => Object.keys(worldDefines(key, attributes, features, lighting()))
  const blend = worldBatchKey({ family: 'E', layers: [{}, {}] }, arrays, true), rich = worldBatchKey({ family: 'E', layers: [{}, {}, {}] }, arrays, true), model = worldBatchKey({ family: 'G', masked: true }, arrays, false)
  assert.ok(!names(blend, {}, all).includes('WORLD_BORDER'), 'borders need painted vertices')
  assert.ok(names(blend, { paint: true }, all).includes('WORLD_BORDER'))
  assert.ok(!names(blend, { paint: true }, all).some(name => /LAYER3|BIPLANAR|LAYER_DETAIL/.test(name)))
  assert.ok(names(rich, { paint: true }, all).includes('WORLD_LAYER3')); assert.ok(!names(rich, { paint: true }, none).includes('WORLD_LAYER3'))
  assert.deepEqual(names(model, {}, none).sort(), ['CS_FOG_RAY', 'WORLD_FAMILY_G', 'WORLD_MASKED'])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { buildVolumeGrid, createWorldLighting, lastVolumeOf, lightLevels, packWorldVolumes, validateWorldLight, VOLUME_NONE, VOLUME_TEXELS, WORLD_LIGHT_GLSL, WORLD_LIGHT_SCHEMA } from '../src/map-native-light.mjs'
import { BAKED_LIGHT_GLSL } from '../src/local-scene.mjs'
import { applySceneLook, normalizeLook } from '../src/editor-look.mjs'

const SCENE = 'a'.repeat(64), sha256 = 'b'.repeat(64)
const file = (name, format, width, height, more = {}) => {
  const row = { file: name, format, width, height, ...more }
  return { ...row, sha256, bytes: lightLevels({ ...row, layered: name === 'cubemaps.bin' }).reduce((sum, level) => sum + level.bytes, 0) }
}
const volume = (min, max, more = {}) => ({ worldToLocal: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], mins: min, maxs: max, edgeFade: [0, 0, 0], atlasOffset: [0, 0, 0], probeSize: [4, 4, 2], ...more })
const layer = change => {
  const json = { schema: WORLD_LIGHT_SCHEMA, map: 'de_test', scene: SCENE, files: { irradiance: file('irradiance.bin', 'bc6h', 64, 64), directional: file('directional.bin', 'bc7', 64, 64), shadows: file('shadows.bin', 'bc7', 64, 64),
    probes: file('probes.bin', 'bc6h', 32, 32, { depth: 12 }) }, volumes: [volume([0, 0, 0], [800, 800, 200])] }
  change?.(json)
  return json
}

test('the light layer is checked against the map, the scene and its own sizes', () => {
  const light = validateWorldLight(layer(), 'de_test', SCENE)
  assert.equal(light.volumes.length, 1)
  assert.equal(light.volumes[0].cube, -1)
  assert.throws(() => validateWorldLight(layer(), 'de_test', 'c'.repeat(64)), /another map or scene/)
  assert.throws(() => validateWorldLight(layer(json => { json.files.irradiance.bytes -= 16 }), 'de_test', SCENE), /wrong size/)
  assert.throws(() => validateWorldLight(layer(json => { delete json.files.shadows }), 'de_test', SCENE), /incomplete/)
})

test('levels of a volume halve in depth, those of cubemaps keep their layers', () => {
  assert.deepEqual(lightLevels({ format: 'bc6h', width: 16, height: 16, depth: 6, mips: 3 }).map(row => [row.width, row.depth, row.bytes]), [[16, 6, 1536], [8, 3, 192], [4, 1, 16]])
  assert.deepEqual(lightLevels({ format: 'bc6h', width: 8, height: 8, depth: 12, mips: 2, layered: true }).map(row => row.depth), [12, 12])
})

test('each cell names the first two volumes that reach it, in priority order', () => {
  const { volumes } = validateWorldLight(layer(json => { json.volumes = [volume([0, 0, 0], [80, 80, 80]), volume([0, 0, 0], [800, 80, 80]), volume([-900, -900, -900], [900, 900, 900], { edgeFade: [10, 10, 10] })] }), 'de_test', SCENE)
  const grid = buildVolumeGrid(volumes, { min: [-400, -400, -400], max: [900, 400, 400] }, 40)
  const at = (x, y, z) => { const cell = [x, y, z].map((value, i) => Math.floor((value - grid.origin[i]) / grid.cell)), start = ((cell[2] * grid.size[1] + cell[1]) * grid.size[0] + cell[0]) * 4; return [...grid.data.slice(start, start + 4)] }
  assert.deepEqual(at(20, 20, 20), [0, 1, VOLUME_NONE, VOLUME_NONE])
  assert.deepEqual(at(500, 60, 60), [1, 2, VOLUME_NONE, VOLUME_NONE])
  assert.deepEqual(at(-300, -300, -300), [2, VOLUME_NONE, VOLUME_NONE, VOLUME_NONE])
})

test('where neither volume of a cell holds a point, the one around the whole map lights it', () => {
  // Two rooms share a cell; the strip between them is in neither, only in the last volume, which the cell has no place for.
  const { volumes } = validateWorldLight(layer(json => {
    json.files.cubemaps = file('cubemaps.bin', 'bc6h', 8, 8, { depth: 18, mips: 1 })
    json.volumes = [volume([0, 0, 0], [15, 80, 80], { cube: 0 }), volume([25, 0, 0], [80, 80, 80], { cube: 1 }), volume([-900, -900, -900], [900, 900, 900], { cube: 2 })]
  }), 'de_test', SCENE)
  const grid = buildVolumeGrid(volumes, { min: [0, 0, 0], max: [40, 40, 40] }, 40)
  assert.deepEqual([...grid.data.slice(0, 4)], [0, 1, 0, 1])
  assert.equal(lastVolumeOf(volumes), 2)
  assert.equal(lastVolumeOf(volumes.slice(0, 1).map(row => ({ ...row, cube: -1 }))), -1, "a CS:GO map's one volume is never read twice")
  assert.equal(lastVolumeOf([]), -1)
  const lighting = native => createWorldLighting({ glsl: BAKED_LIGHT_GLSL, baked: { irradiance: null, sunShadow: {} }, relight: {}, tapShift: {}, lightMapIntensity: 1, native: { shadowWidth: 1, probes: {}, cubemaps: {}, grid: {}, frame: {}, ...native } })
  assert.equal(lighting({ lastVolume: 2 }).uniforms({ light: 'probe' }).worldVolumeLast.value, 2)
  assert.equal(lighting({}).uniforms({ light: 'probe' }).worldVolumeLast.value, -1)
  assert.match(WORLD_LIGHT_GLSL, /light\.a \) \) worldAddProbe\( uint\( worldVolumeLast \)/)
  // Reflections take the nearer room's picture there instead: the whole map's is the sky.
  assert.match(WORLD_LIGHT_GLSL, /if \( env\.a <= 0\.0 \) \{[^}]*worldAddCube\( second \? volumes\.w : volumes\.z/)
})

test('the grid stays small on a map with far-off volumes', () => {
  const grid = buildVolumeGrid([], { min: [0, 0, 0], max: [90000, 90000, 20000] })
  assert.ok(grid.data.length <= 16 * 1024 ** 2); assert.ok(grid.cell > 80)
})

test('volume rows map world space to the probe atlas', () => {
  const { volumes, files } = validateWorldLight(layer(json => { json.volumes[0].atlasOffset = [8, 16, 0] }), 'de_test', SCENE), width = 64
  const data = new Uint32Array(width * 3 * 4), floats = new Float32Array(data.buffer)
  packWorldVolumes(volumes, files.probes, data, width, 2)
  const row = texel => [...floats.slice((2 * width + texel) * 4, (2 * width + texel) * 4 + 3)]
  assert.deepEqual(row(9), [4 / 32, 4 / 32, 1])
  assert.deepEqual(row(10), [0.25, 0.5, 0])
  assert.ok(data.subarray(0, 2 * width * 4).every(value => value === 0))
  assert.ok(VOLUME_TEXELS <= width)
})

test('without the native layer the batches read the pack lightmap, and lamps only where they have shadows', () => {
  const texture = new THREE.Texture(), stationary = { count: 2, data: texture, grid: texture, gridFrame: texture, shadows: texture, cookies: null, cookieTiles: 0 }
  const make = options => createWorldLighting({ glsl: BAKED_LIGHT_GLSL, baked: { irradiance: texture, sunShadow: { texture, bicubic: false }, rgbmScale: 16, stationary }, relight: { value: 0 }, tapShift: { value: 0 }, lightMapIntensity: 1, ...options })
  const baked = make()
  assert.equal(baked.uniforms({ light: 'map' }).worldIrradiance.value, texture)
  assert.equal(baked.uniforms({ light: 'probe' }).worldIrradiance, undefined)
  assert.ok('CS_LIGHTMAP_RGBM_SCALE' in baked.defines({ light: 'map' }) && 'CS_STATIONARY_LIGHTS' in baked.defines({ light: 'map' }))
  assert.deepEqual(baked.defines({ light: 'probe' }), {})
  const native = make({ native: { irradiance: {}, directional: {}, shadows: {}, shadowWidth: 8192, lampShadows: false, probes: {}, grid: {}, frame: {} } })
  assert.ok('WORLD_NATIVE_LIGHT' in native.defines({ light: 'map' }) && !('CS_STATIONARY_LIGHTS' in native.defines({ light: 'map' })))
  assert.deepEqual(native.defines({ light: 'probe' }), { WORLD_PROBES: '' })
  assert.notEqual(native.cacheKey, baked.cacheKey)
})

test('the scene look dims and tints the probe light and gives it back', () => {
  const light = createWorldLighting({ glsl: BAKED_LIGHT_GLSL, baked: { irradiance: null, sunShadow: {} }, relight: {}, tapShift: {}, lightMapIntensity: 1 })
  const scene = new THREE.Scene(), group = new THREE.Group()
  group.userData.worldLight = light; scene.add(group)
  applySceneLook(scene, normalizeLook({ ambient: 0.5, ambientColor: '#ff0000' }))
  assert.deepEqual(light.ambient.value.toArray(), [0.5, 0, 0])
  applySceneLook(scene, normalizeLook({}))
  assert.deepEqual(light.ambient.value.toArray(), [1, 1, 1])
})

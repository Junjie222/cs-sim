import test from 'node:test'
import assert from 'node:assert/strict'
import { layerBytes, layerLevels, planWorldTextures, REF_CONSTANT, REF_PRESENT, REF_SRGB, tileBlocks } from '../src/map-texture-arrays.mjs'
import { validateWorldMaterials } from '../src/map-source-layer.mjs'
import { fixtureLayer, FIXTURE_SCENE, layerWriter } from './world-fixture.mjs'

const open = change => validateWorldMaterials(fixtureLayer(change).json, 'de_test', FIXTURE_SCENE)
const describe = plan => plan.arrays.map(array => `${array.family}:${array.format}:${array.size}x${array.layers}`)
const unpack = ref => ({ layer: ref & 2047, x: ref >> 11 & 15, y: ref >> 15 & 15 })

test('each family and size gets one array, and a material reads each family from one of them', () => {
  const pack = open(), plan = planWorldTextures(pack.textures, pack.materials, { cap: 1024 })
  assert.deepEqual(describe(plan).sort(), ['C:bc7:1024x2', 'C:bc7:512x1', 'H:bc5:512x1', 'H:bc7:512x2', 'N:bc7:512x2'])
  const [wall, blend, crate, glass, none] = plan.materialArrays
  assert.deepEqual(wall, blend)
  assert.equal(crate.N, -1, 'a flat normal map needs no array')
  assert.deepEqual([glass, none], [null, null])
  assert.equal(plan.bytes, plan.arrays.reduce((sum, array) => sum + array.layers * layerBytes(array.size), 0))
})

test('references carry the layer and how often a small or narrow texture repeats inside it', () => {
  const pack = open(), plan = planWorldTextures(pack.textures, pack.materials, { cap: 1024 }), rows = pack.materials
  const moss = unpack(plan.ref(1, rows[1].layers[1].color)[0]), wall = unpack(plan.ref(1, rows[1].layers[0].color)[0])
  assert.deepEqual([moss.x, moss.y, wall.x, wall.y], [1, 1, 0, 0])
  assert.notEqual(moss.layer, wall.layer)
  const height = unpack(plan.ref(0, rows[0].layers[0].height)[0])
  assert.deepEqual([height.x, height.y], [0, 1])
  const [flat, value] = plan.ref(2, rows[2].layers[0].normal)
  assert.equal(flat, REF_PRESENT | REF_CONSTANT)
  assert.deepEqual([value & 255, value >> 8 & 255, value >> 16 & 255, value >>> 24], [128, 128, 200, 255])
  assert.deepEqual(plan.ref(0, -1), [0, 0])
})

test('the size cap drops for the whole map when it does not fit', () => {
  const pack = open(), wide = planWorldTextures(pack.textures, pack.materials, { cap: 1024 })
  const small = planWorldTextures(pack.textures, pack.materials, { cap: 1024, budgetBytes: wide.bytes - 1 })
  assert.equal(small.cap, 512)
  assert.ok(small.arrays.every(array => array.size === 512))
  assert.equal(planWorldTextures(pack.textures, pack.materials, { cap: 2048, tiers: [512, 1024] }).cap, 1024)
  assert.equal(pack.textures[0].mips[small.top[0]].width, 512)
})

test('materials that nothing draws take no memory, and rare keys join a larger class', () => {
  const pack = open(), all = planWorldTextures(pack.textures, pack.materials, { cap: 1024, triangles: [100, 100, 0, 0, 0] })
  assert.equal(all.materialArrays[2], null)
  assert.ok(!describe(all).some(row => row.startsWith('H:bc5')))
  const files = layerWriter()
  const material = size => ({ shader: 'csgo_environment.vfx', family: 'E', layers: [{ color: files.texture('C', size, size), normal: files.texture('N', size, size), height: files.texture('H', size, size) }] })
  const list = [...Array.from({ length: 3 }, () => material(512)), material(256), material(1024)]
  const json = fixtureLayer(row => { row.materials = list; row.textures = files.textures; for (const tier of [512, 1024]) row.files[tier].bytes = files.sizes[tier] }).json
  const other = validateWorldMaterials(json, 'de_test', FIXTURE_SCENE)
  const folded = planWorldTextures(other.textures, other.materials, { cap: 1024, triangles: [5000, 5000, 5000, 10, 5000] })
  assert.equal(new Set(folded.materialArrays.map(row => JSON.stringify(row))).size, 2)
})

test('a full array sends whole materials to the next one', () => {
  const pack = open(), plan = planWorldTextures(pack.textures, pack.materials, { cap: 1024, maxLayers: 2 })
  for (const [index, material] of pack.materials.entries()) {
    if (!material || material.skip) continue
    for (const layer of material.layers) assert.ok(plan.ref(index, layer.color)[0] & REF_PRESENT)
  }
  assert.ok(plan.arrays.every(array => array.layers <= 2))
})

test('a tile fills its layer block by block and repeats its smallest stored level', () => {
  const block = value => new Uint8Array(16).fill(value)
  const source = new Uint8Array([...block(1), ...block(2)])
  const tiled = tileBlocks(source, 8, 4, 16, new Uint8Array(256))
  assert.deepEqual(Array.from({ length: 16 }, (_, i) => tiled[i * 16]), [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2])
  const files = layerWriter(); files.texture('C', 64, 16)
  const texture = { mips: files.textures[0].mips.map(([tier, offset, bytes, width, height]) => ({ tier: Number(tier), offset, bytes, width, height })) }
  const levels = layerLevels(texture, 0, 64)
  assert.deepEqual(levels.map(row => [row.size, row.mip.width, row.mip.height]), [[64, 64, 16], [32, 32, 8], [16, 16, 4], [8, 16, 4], [4, 16, 4]])
  assert.ok(REF_SRGB)
})

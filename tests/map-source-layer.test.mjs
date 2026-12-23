import test from 'node:test'
import assert from 'node:assert/strict'
import { loadWorldPack, positionHash, readWorldVertices, skippableImages, uncoveredMaterials, validateWorldMaterials } from '../src/map-source-layer.mjs'
import { fixtureLayer, FIXTURE_SCENE, vertexFile } from './world-fixture.mjs'

const file = (name, bytes) => new File([bytes], name)
const packFiles = ({ json, vertices }) => ({ materials: file('materials.json', JSON.stringify(json)), vertices: file('vertices.bin', vertices),
  512: { name: 'textures-512.bin', size: json.files[512].bytes, stream: () => null }, 1024: { name: 'textures-1024.bin', size: json.files[1024].bytes, stream: () => null } })

test('a layer opens with every default filled in', async () => {
  const layer = fixtureLayer(), pack = await loadWorldPack(packFiles(layer), 'de_test', FIXTURE_SCENE)
  const [wall, blend, crate, glass, none] = pack.materials
  assert.deepEqual([wall.reflectance, wall.cutoff, wall.masked, wall.layers[0].ao, wall.layers[0].uv, wall.aoOnDirect], [0.04, 0.5, false, [0, 0.5, 1], 1, true])
  assert.equal(blend.blend.upper[0].softness, 0.2)
  assert.deepEqual(blend.blend.upper[0].combine.color, [0, 1])
  assert.deepEqual([crate.masked, crate.cutoff, crate.generic.metal, crate.generic.metal2, crate.aoOnDirect, crate.generic.paintColor], [true, 0.4, 1, 1, false, true])
  assert.deepEqual(glass, { index: 3, shader: 'csgo_glass.vfx', skip: 'glass' })
  assert.equal(none, null)
  assert.deepEqual(crate.address, [0, 0], 'textures repeat unless the row says otherwise')
  assert.deepEqual([...pack.tiers.keys()], [512, 1024])
  assert.equal(pack.vertices.get(1, 0).paint[5], 200)
  assert.equal(pack.vertices.get(0, 0), undefined)
})

test('a layer for another map, scene or schema is refused, and so are broken entries', () => {
  const { json } = fixtureLayer()
  assert.throws(() => validateWorldMaterials(json, 'de_other', FIXTURE_SCENE), /made for de_test/)
  assert.throws(() => validateWorldMaterials(json, 'de_test', 'c'.repeat(64)), /another version/)
  const broken = change => assert.throws(() => validateWorldMaterials(fixtureLayer(change).json, 'de_test', FIXTURE_SCENE))
  broken(row => { row.schema = 'strafe-cs-source-textures-9' })
  broken(row => { row.textures[0].mips[0][1] = 1 })
  broken(row => { row.textures[0].mips[0][2] = 32 })
  broken(row => { row.textures[0].mips.at(-1)[1] = row.files[512].bytes })
  broken(row => { row.materials[0].layers[0].color = 99 })
  broken(row => { row.materials[0].layers[0].color = 1 })
  broken(row => { row.files[512].sha256 = 'nope' })
  broken(row => { row.materials[0].layers[0].xform = [1, 2] })
})

test('without the layer the reader returns nothing, and a short texture file is an error', async () => {
  assert.equal(await loadWorldPack({}, 'de_test', FIXTURE_SCENE), undefined)
  const files = packFiles(fixtureLayer())
  files[512] = { ...files[512], size: 7 }
  await assert.rejects(loadWorldPack(files, 'de_test', FIXTURE_SCENE), /wrong size/)
})

test('vertices.bin is read as views and checked', () => {
  const uv2 = new Float32Array([1, 2, 3, 4, 5, 6]), read = readWorldVertices(vertexFile([{ mesh: 2, primitive: 1, count: 3, uv2 }, { mesh: 2, primitive: 2, count: 1, params: new Uint8Array([9, 8, 7, 6]) }]))
  assert.deepEqual([...read.get(2, 1).uv2], [...uv2])
  assert.equal(read.get(2, 1).paint, undefined)
  assert.equal(read.get(2, 1).noLightmap, false)
  assert.equal(readWorldVertices(vertexFile([{ mesh: 0, primitive: 0, count: 3, uv2, marks: 1 }])).get(0, 0).noLightmap, true)
  assert.deepEqual([...read.get(2, 2).params], [9, 8, 7, 6])
  assert.throws(() => readWorldVertices(new ArrayBuffer(16)))
  assert.throws(() => readWorldVertices(vertexFile([{ mesh: 0, primitive: 0, count: 50, uv2 }])), /outside/)
  assert.equal(positionHash(new Uint8Array([])), 0x811c9dc5)
  assert.equal(positionHash(new TextEncoder().encode('a')), 0xe40c292c)
})

test('only images of batched materials are left out of the decode', () => {
  const pack = validateWorldMaterials(fixtureLayer().json, 'de_test', FIXTURE_SCENE)
  pack.vertices = { get: () => undefined }
  const slot = index => ({ pbrMetallicRoughness: { baseColorTexture: { index } } })
  const primitive = material => ({ material, attributes: { POSITION: 0, TEXCOORD_0: 1 } })
  const json = {
    images: [{}, {}, {}, {}], textures: [{ source: 0 }, { extensions: { EXT_texture_webp: { source: 1 } } }, { source: 2 }, { source: 3 }],
    materials: [slot(0), slot(1), { ...slot(2), normalTexture: { index: 3 } }, slot(3), slot(0)], accessors: [{ count: 4 }, { count: 4 }],
    meshes: [{ primitives: [primitive(0)] }, { primitives: [primitive(1)] }, { primitives: [primitive(2)] }, { primitives: [primitive(3)] }],
    nodes: [{ mesh: 0 }, { mesh: 1, name: 'wall_hole_cover_sheetmetal.panel1' }, { mesh: 2 }, { mesh: 3 }],
  }
  const keep = uncoveredMaterials(json, pack, { exclude: node => /^wall_hole/.test(node.name ?? '') })
  assert.deepEqual([...keep].sort(), [1, 3])
  // Image 0 is also used by a material without a row, image 1 by the excluded panel, image 3 by glass.
  assert.deepEqual([...skippableImages(json, pack, keep)], [2])
  json.nodes[0].skin = 0
  assert.ok(uncoveredMaterials(json, pack).has(0))
})

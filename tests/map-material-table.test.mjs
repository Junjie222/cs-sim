import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { objectTint, packWorldTable, WORLD_FLAGS, WORLD_TABLE_GLSL, WORLD_TABLE_WIDTH, worldFeatures } from '../src/map-material-table.mjs'
import { planWorldTextures, REF_PRESENT } from '../src/map-texture-arrays.mjs'
import { validateWorldMaterials } from '../src/map-source-layer.mjs'
import { fixtureLayer, FIXTURE_SCENE } from './world-fixture.mjs'

const halves = value => [THREE.DataUtils.fromHalfFloat(value & 65535), THREE.DataUtils.fromHalfFloat(value >>> 16)]
const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 2e-3, `${actual} is not ${expected}`))
const setup = change => {
  const pack = validateWorldMaterials(fixtureLayer(change).json, 'de_test', FIXTURE_SCENE), plan = planWorldTextures(pack.textures, pack.materials, { cap: 1024 })
  return { pack, plan, table: options => packWorldTable(pack.materials, plan, pack.textures, options) }
}
const texel = (table, row, at) => [...table.data.subarray((row * WORLD_TABLE_WIDTH + at) * 4, (row * WORLD_TABLE_WIDTH + at) * 4 + 4)]

test('a row holds flags, tints and the references of the plan', () => {
  const { pack, plan, table } = setup(), packed = table({ factors: [undefined, [0.25, 0.5, 1]] })
  assert.equal(packed.data.length, WORLD_TABLE_WIDTH * 5 * 4)
  const [flags, cutoff] = texel(packed, 1, 0)
  assert.ok(flags & WORLD_FLAGS.blend); assert.ok(flags & WORLD_FLAGS.aoOnDirect); assert.ok(!(flags & WORLD_FLAGS.masked))
  near(halves(cutoff).slice(0, 1), [0.5])
  near(halves(texel(packed, 1, 1)[0]), [0.5, 0.5])
  near(halves(texel(packed, 1, 2)[0]), [0.5, 1])
  assert.equal(texel(packed, 1, 4)[0], plan.ref(1, pack.materials[1].layers[0].color)[0])
  assert.equal(texel(packed, 1, 12)[0], plan.ref(1, pack.materials[1].layers[1].color)[0])
  near(halves(texel(packed, 1, 28)[1]).slice(0, 1), [0.2])
  const [crate, crateCutoff] = texel(packed, 2, 0)
  assert.ok(crate & WORLD_FLAGS.masked); assert.ok(!(crate & WORLD_FLAGS.aoOnDirect))
  near(halves(crateCutoff).slice(0, 1), [0.4])
  assert.deepEqual(texel(packed, 3, 0), [0, 0, 0, 0], 'a skipped material has an empty row')
})

test('every row of the light volumes lies after the materials', () => {
  const { table } = setup()
  assert.equal(table({ extraRows: 7 }).height, 12)
})

test('object tint is what the exporter multiplied on top of the material', () => {
  assert.deepEqual(objectTint(undefined, [0.5, 0.5, 0.5]), [1, 1, 1])
  assert.deepEqual(objectTint([0.25, 0.5, 0.5], [0.5, 0.5, 0.5]), [0.5, 1, 1])
  assert.deepEqual(objectTint([0.2, 0.2, 0.2], [0, 0.2, 0.2]), [1, 1, 1])
})

test('only the shader parts a map uses are switched on', () => {
  const { pack } = setup()
  assert.ok(Object.values(worldFeatures(pack.materials)).every(value => !value))
  const rich = setup(json => {
    json.textures.push({ name: 'soot', use: 'X', constant: [10, 10, 10, 255] })
    json.materials[1].overlay = { tex: json.textures.length - 1, uv: 2 }
    json.materials[2].generic.kind = 'twoway'
    json.materials[2].generic.emissive = { mask: json.textures.length - 1, tint: [1, 1, 1] }
  })
  const found = worldFeatures(rich.pack.materials)
  assert.deepEqual([found.overlay, found.uv2, found.twoway, found.emissive, found.layer3, found.biplanar], [true, true, true, true, false, false])
})

test('every texture a row refers to has a place in the arrays', () => {
  const { pack, plan } = setup(json => {
    const extra = name => json.textures.push({ ...json.textures.find(row => row.use === 'N'), name, use: 'X' }) - 1, parts = ['mod', 'metal', 'glow', 'decal', 'detail', 'mask', 'normal', 'leaf'].map(extra)
    const [mod, metalMap, glow, decal, detail, mask, normal, leaf] = parts, { layers } = json.materials[1]
    json.materials[2] = { shader: 'csgo_lightmappedgeneric.vfx', family: 'G', layers, generic: { kind: 'lightmapped', blend: { mod }, metalMap, emissive: { mask: glow }, decal: { tex: decal },
      details: [{ tex: detail, mask, normal }], transmissive: { tex: leaf } } }
  }), asked = []
  packWorldTable(pack.materials, { ...plan, ref: (index, id) => { const found = plan.ref(index, id); if (id >= 0) asked.push([pack.textures[id].name, Boolean(found[0] & REF_PRESENT)]); return found } }, pack.textures)
  assert.ok(asked.length > 14)
  assert.deepEqual(asked.filter(([, present]) => !present), [], 'a texture without a place is drawn white')
})

test('a texture that does not repeat is held at its edge, per axis', () => {
  const { pack, table } = setup(json => { json.materials[0].address = [2, 2]; json.materials[2].address = [1, 4] }), packed = table()
  const held = row => { const [flags] = texel(packed, row, 0); return [Boolean(flags & WORLD_FLAGS.clampU), Boolean(flags & WORLD_FLAGS.clampV)] }
  assert.deepEqual(held(2), [false, true], 'mirrored coordinates never leave 0..1')
  assert.deepEqual(held(0), [false, false], 'the environment shaders do not read it')
  assert.equal(worldFeatures(pack.materials).clamp, true)
})

test('the GLSL defines every flag once', () => {
  for (const bit of Object.values(WORLD_FLAGS)) assert.equal(Math.log2(bit) % 1, 0)
  assert.equal(new Set(Object.values(WORLD_FLAGS)).size, Object.keys(WORLD_FLAGS).length)
  assert.match(WORLD_TABLE_GLSL, /#define WF_AO_ON_DIRECT 8u/)
})

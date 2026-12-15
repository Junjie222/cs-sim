import assert from 'node:assert/strict'
import test from 'node:test'
import { Group, SRGBColorSpace } from 'three'
import { loadEmbeddedGlb } from '../src/local-scene.mjs'
import {
  MAX_PARALLEL_DECODES,
  budgetedImageSizes, disposeMapTextureSources, imageDimensions, MAP_TEXTURE_BUDGET, mapTextureBudget, mapTextureSourcesReleased,
  MIRAGE_TEXTURE_BUDGET, releaseMapBitmapsInSlices, releaseUploadedMapTextureSources,
} from '../src/map-textures.mjs'

function pngHeader(width, height) {
  const bytes = Buffer.alloc(24)
  bytes.writeBigUInt64BE(0x89504e470d0a1a0an)
  bytes.write('IHDR', 12)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

test('map image headers are read without decoding PNG, JPEG, or WebP', () => {
  const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xc2, 0, 7, 8, 2, 0, 4, 0)
  assert.deepEqual(imageDimensions(jpeg), [1024, 512])
  assert.equal(imageDimensions(jpeg.slice(0, -1)), null)
  const webp = Buffer.alloc(30)
  webp.write('RIFF', 0)
  webp.write('WEBPVP8X', 8)
  webp.writeUIntLE(1023, 24, 3)
  webp.writeUIntLE(511, 27, 3)
  assert.deepEqual(imageDimensions(webp), [1024, 512])
  assert.deepEqual(imageDimensions(pngHeader(2048, 1024)), [2048, 1024])
})

test('image budget preserves aspect ratio, small textures, and higher color detail', () => {
  const images = [pngHeader(2048, 1024), pngHeader(2048, 1024), pngHeader(2048, 1024), pngHeader(64, 64)]
  const textures = images.map((_, source) => ({ source }))
  const maxPixels = 500_000
  const sizes = budgetedImageSizes({
    images, textures,
    materials: [{
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 2 } },
      normalTexture: { index: 1 },
    }],
  }, image => image, { maxPixels })
  const [[colorW, colorH], [normalW], [metalW], small] = [...sizes.values()]
  assert.ok(colorW > normalW && normalW > metalW)
  assert.ok(Math.abs(colorW - colorH * 2) <= 1)
  assert.deepEqual(small, [64, 64])
  assert.ok([...sizes.values()].reduce((total, [w, h]) => total + w * h, 0) <= maxPixels)
})

function triangleWithImages() {
  const imageCount = 3
  const binary = Buffer.concat([Buffer.alloc(36), ...Array.from({ length: imageCount }, () => pngHeader(2048, 1024))])
  const imageDefs = Array.from({ length: imageCount }, (_, i) => ({ mimeType: 'image/png', bufferView: 1 + i }))
  const textureDefs = [0, 1, 2, 0].map((source, i) => ({ source, ...(i === 3 && { sampler: 0 }) }))
  const meshes = textureDefs.map((_, i) => ({
    primitives: [{ material: i, attributes: { POSITION: 0 } }],
  }))
  const doc = {
    asset: { version: '2.0' },
    scenes: [{ nodes: meshes.map((_, i) => i) }],
    nodes: meshes.map((_, mesh) => ({ mesh })),
    meshes,
    buffers: [{ byteLength: binary.length }],
    bufferViews: [{ buffer: 0, byteLength: 36 }, ...imageDefs.map((_, i) =>
      ({ buffer: 0, byteOffset: 36 + i * 24, byteLength: 24 }))],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }],
    samplers: [{ wrapS: 33071 }],
    images: imageDefs, textures: textureDefs,
    materials: textureDefs.map((_, index) => ({ pbrMetallicRoughness: { baseColorTexture: { index } } })),
  }
  const encoded = Buffer.from(JSON.stringify(doc))
  const jsonSize = Math.ceil(encoded.length / 4) * 4
  const output = Buffer.alloc(28 + jsonSize + binary.length)
  output.write('glTF')
  output.writeUInt32LE(2, 4)
  output.writeUInt32LE(output.length, 8)
  output.writeUInt32LE(jsonSize, 12)
  output.write('JSON', 16)
  output.fill(0x20, 20, 20 + jsonSize)
  encoded.copy(output, 20)
  output.writeUInt32LE(binary.length, 20 + jsonSize)
  output.write('BIN\0', 24 + jsonSize)
  binary.copy(output, 28 + jsonSize)
  return output.buffer
}

test('GLB map textures are decoded once at the planned resolution and closed on scene eviction', async (t) => {
  let inFlight = 0
  let peak = 0
  let closed = 0
  const calls = []
  t.mock.method(globalThis, 'fetch', () => assert.fail('Binary images should not allocate object URLs'))
  globalThis.createImageBitmap = async (blob, options) => {
    assert.equal(blob.type, 'image/png')
    calls.push(options)
    peak = Math.max(peak, ++inFlight)
    await new Promise(resolve => setImmediate(resolve))
    inFlight--
    return { width: options.resizeWidth, height: options.resizeHeight, close() { closed++ } }
  }
  t.after(() => { delete globalThis.createImageBitmap })
  const { scene } = await loadEmbeddedGlb(triangleWithImages(), { textureBudget: { maxColorSize: 512 } })
  // Decodes stay bounded by the shared limit (at least two lanes, at most six).
  assert.equal(peak, Math.min(3, MAX_PARALLEL_DECODES))
  assert.ok(MAX_PARALLEL_DECODES >= 2 && MAX_PARALLEL_DECODES <= 6)
  assert.equal(calls.length, 3)
  assert.ok(calls.every(options => options.resizeWidth === 512 && options.resizeHeight === 256 &&
    options.resizeQuality === 'high' && options.premultiplyAlpha === 'none' && options.colorSpaceConversion === 'none'))
  const maps = scene.children.map(node => node.material.map)
  assert.ok(maps.every(map => map.colorSpace === SRGBColorSpace && map.flipY === false))
  assert.equal(maps[0].source, maps[3].source)
  assert.notEqual(maps[0].wrapS, maps[3].wrapS)
  assert.equal(closed, 0)
  const world = new Group().add(scene)
  disposeMapTextureSources(world)
  disposeMapTextureSources(world)
  assert.equal(closed, 3)
})

test('map bitmaps close once every texture sampling them is uploaded, and only for releasable maps', async (t) => {
  const closed = []
  globalThis.createImageBitmap = async (blob, options) => {
    const bitmap = { width: options.resizeWidth, height: options.resizeHeight, close() { closed.push(bitmap) } }
    return bitmap
  }
  t.after(() => { delete globalThis.createImageBitmap })
  const { scene } = await loadEmbeddedGlb(triangleWithImages(), { textureBudget: { maxColorSize: 512 }, releaseAfterUpload: true })
  const { scene: weapon } = await loadEmbeddedGlb(triangleWithImages(), { textureBudget: { maxColorSize: 512 } })
  const world = new Group().add(scene, weapon)
  const maps = scene.children.map(node => node.material.map)
  // maps[0] and maps[3] share one bitmap with different samplers, so each needs its own upload.
  const uploaded = new Set(maps.filter(map => map !== maps[3]))
  for (const node of weapon.children) uploaded.add(node.material.map)

  assert.equal(releaseUploadedMapTextureSources(world, texture => uploaded.has(texture)), 2)
  assert.equal(closed.length, 2)
  assert.ok(!closed.includes(maps[0].image))
  assert.ok(weapon.children.every(node => !closed.includes(node.material.map.image)))
  assert.equal(mapTextureSourcesReleased(world), true)
  assert.equal(mapTextureSourcesReleased(weapon), false)

  uploaded.add(maps[3])
  assert.equal(releaseUploadedMapTextureSources(world, texture => uploaded.has(texture)), 1)
  assert.ok(closed.includes(maps[0].image))
  assert.equal(releaseUploadedMapTextureSources(world, () => true), 0)

  // Eviction closes the weapon's bitmaps and never closes a released bitmap twice.
  disposeMapTextureSources(world)
  assert.equal(closed.length, 6)
  assert.equal(new Set(closed).size, 6)
})

test('performance mode halves the map texture pixel budget and keeps the per-role size caps', () => {
  assert.equal(mapTextureBudget('local-mirage'), MIRAGE_TEXTURE_BUDGET)
  assert.equal(mapTextureBudget('local-nuke'), MAP_TEXTURE_BUDGET)
  const mirage = mapTextureBudget('local-mirage', true)
  assert.equal(mirage.maxPixels, MIRAGE_TEXTURE_BUDGET.maxPixels / 2)
  assert.equal(mirage.maxColorSize, MIRAGE_TEXTURE_BUDGET.maxColorSize)
  assert.equal(mirage.maxNormalSize, MIRAGE_TEXTURE_BUDGET.maxNormalSize)
  assert.equal(mapTextureBudget('local-nuke', true).maxPixels, MAP_TEXTURE_BUDGET.maxPixels / 2)
  // A tighter budget plans smaller images for the same map.
  const json = { images: [0, 1, 2].map(bufferView => ({ bufferView })), materials: [] }
  const header = () => pngHeader(2048, 2048)
  const pixels = sizes => [...sizes.values()].reduce((n, [w, h]) => n + w * h, 0)
  const tight = { ...MAP_TEXTURE_BUDGET, maxPixels: 4 * 1024 ** 2 }
  assert.ok(pixels(budgetedImageSizes(json, header, { ...tight, maxPixels: tight.maxPixels / 2 })) <= tight.maxPixels / 2)
  assert.ok(pixels(budgetedImageSizes(json, header, tight)) > tight.maxPixels / 2)
})

test('releaseMapBitmapsInSlices yields between frames and stops when cancelled', async (t) => {
  const closed = []
  globalThis.createImageBitmap = async (blob, options) => ({
    width: options.resizeWidth,
    height: options.resizeHeight,
    close() { closed.push(this) },
  })
  t.after(() => { delete globalThis.createImageBitmap })
  const { scene } = await loadEmbeddedGlb(triangleWithImages(), { textureBudget: { maxColorSize: 512 }, releaseAfterUpload: true })
  const world = new Group().add(scene)
  let yields = 0
  let cancel = false
  const released = await releaseMapBitmapsInSlices(world, () => true, () => 0, () => cancel, async () => {
    yields += 1
    if (yields === 2) cancel = true
  })
  assert.equal(released, 2)
  assert.equal(yields, 2)
  assert.equal(closed.length, 2)
  // Resume finishes the remaining bitmap cleanly.
  const rest = await releaseMapBitmapsInSlices(world, () => true, () => 100, () => false, async () => {})
  assert.equal(rest, 1)
  assert.equal(closed.length, 3)
})

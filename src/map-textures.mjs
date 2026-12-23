import { CompressedTexture, DataTexture, RGB_S3TC_DXT1_Format, RGBA_S3TC_DXT5_Format, Texture } from 'three'
import { decodeBitmap } from './bitmap-workers.mjs'
import { blockTextureSize } from './block-encoder.mjs'

// Budget the decoded bitmap sources. The renderer allocates another copy of
// these pixels plus their mip levels; map bitmaps close once that upload is done.
export const MAP_TEXTURE_BUDGET = Object.freeze({
  maxPixels: 220 * 1024 ** 2,
  maxColorSize: 2048,
  maxNormalSize: 1024,
  maxDataSize: 512,
})

// Mirage packs substantially more texture pixels than the other supplied
// scenes. Preserve crisp color & normal detail while staying lean on data maps.
export const MIRAGE_TEXTURE_BUDGET = Object.freeze({
  ...MAP_TEXTURE_BUDGET,
  maxPixels: 160 * 1024 ** 2,
  maxNormalSize: 1024,
  maxDataSize: 512,
})

export function mapTextureBudget(mapId) {
  return mapId === 'local-mirage' ? MIRAGE_TEXTURE_BUDGET : MAP_TEXTURE_BUDGET
}

const ownedSources = new WeakMap()
const preparedBitmaps = new WeakSet()
const decodeQueue = []
// Decoding runs off the main thread, so use the spare cores; each decode is already resized to its
// texture budget, which bounds the memory a wider queue can hold at once.
export const MAX_PARALLEL_DECODES = Math.max(2, Math.min(6, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 4) / 2)))
// While someone plays, decodes in the background (a weapon that joins the armory after the spawn) leave most cores to the game
// and the graphics driver.
export const PLAY_PARALLEL_DECODES = 2
let playing = () => false
/** `check()` says whether a round is being played right now. */
export const setDecodeGate = check => { playing = check }
const decodeLimit = () => playing() ? PLAY_PARALLEL_DECODES : MAX_PARALLEL_DECODES
let activeDecodes = 0

// Keep a small bound on decoded bitmaps awaiting GPU block compression so CPU decode workers and GPU
// block encoding overlap 100% in parallel without holding dozens of uncompressed bitmaps in RAM.
const MAX_PENDING_ENCODES = 8
const encodeQueue = []
let activeEncodes = 0
async function encodeWithLimit(run) {
  if (activeEncodes < MAX_PENDING_ENCODES) activeEncodes++
  else await new Promise(resolve => encodeQueue.push(resolve))
  try {
    return await run()
  } finally {
    const next = encodeQueue.shift()
    if (next) next()
    else activeEncodes--
  }
}

async function decodeWithLimit(decode, { priority = false } = {}) {
  if (activeDecodes < decodeLimit()) activeDecodes++
  else await new Promise(resolve => priority ? decodeQueue.unshift(resolve) : decodeQueue.push(resolve))
  try {
    return await decode()
  } finally {
    activeDecodes--
    // The limit may have changed since this one started.
    while (decodeQueue.length && activeDecodes < decodeLimit()) {
      activeDecodes++
      decodeQueue.shift()()
    }
  }
}

export async function decodePreparedMapBitmap(blob) {
  // The few prepared layers (lighting atlases, sky, masks) gate the map, so they skip ahead of
  // the hundreds of scene textures queued behind them.
  const bitmap = await decodeWithLimit(() =>
    decodeBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), { priority: true })
  preparedBitmaps.add(bitmap)
  return bitmap
}

export function disposePreparedMapBitmap(texture) {
  if (preparedBitmaps.delete(texture.image)) texture.image.close?.()
}

export function imageDimensions(bytes) {
  if (!bytes || bytes.byteLength < 10) return null
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength >= 24 && header.getUint32(0) === 0x89504e47 &&
      header.getUint32(4) === 0x0d0a1a0a && header.getUint32(12) === 0x49484452) {
    return [header.getUint32(16), header.getUint32(20)]
  }
  if (header.getUint16(0) === 0xffd8) {
    // JPEG dimensions are in the first Start of Frame segment after metadata.
    let offset = 2
    while (offset + 4 <= bytes.length && bytes[offset++] === 0xff) {
      while (bytes[offset] === 0xff) offset++
      const marker = bytes[offset++]
      if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return null
      const size = header.getUint16(offset)
      if (size < 2 || offset + size > bytes.length) return null
      if (size >= 7 && marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return [header.getUint16(offset + 5), header.getUint16(offset + 3)]
      }
      offset += size
    }
    return null
  }
  if (bytes.length >= 16 && header.getUint32(0) === 0x52494646 && header.getUint32(8) === 0x57454250) {
    const chunk = header.getUint32(12)
    if (chunk === 0x56503858 && bytes.length >= 30) { // VP8X extended WebP
      const uint24 = offset => bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
      return [uint24(24) + 1, uint24(27) + 1]
    }
    if (chunk === 0x5650384c && bytes.length >= 25 && bytes[20] === 0x2f) { // VP8L lossless
      const packed = header.getUint32(21, true)
      return [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1]
    }
    if (chunk === 0x56503820 && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return [header.getUint16(26, true) & 0x3fff, header.getUint16(28, true) & 0x3fff]
    }
  }
  return null
}

function imageRoles(json) {
  const roles = new Map()
  function visitSlots(value) {
    for (const [key, child] of Object.entries(value ?? {})) {
      if (!child || typeof child !== 'object' || key === 'extras') continue
      if (/texture$/i.test(key) && Number.isInteger(child.index)) {
        const texture = json.textures?.[child.index]
        const role = /basecolor|emissive|diffuse|color/i.test(key) ? 3 : /normal/i.test(key) ? 2 : 1
        for (const image of [texture?.source, texture?.extensions?.EXT_texture_webp?.source]) {
          if (Number.isInteger(image)) roles.set(image, Math.max(roles.get(image) ?? 0, role))
        }
      }
    }
  }
  for (const material of json.materials ?? []) {
    visitSlots(material)
    visitSlots(material.pbrMetallicRoughness)
    for (const extension of Object.values(material.extensions ?? {})) visitSlots(extension)
  }
  return roles
}

function scaledSize(width, height, limit) {
  const scale = Math.min(1, limit / Math.max(width, height))
  return [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))]
}

// Which images are block compressed: the colours, and the normal maps of packs that ask for it.
const encodesRole = (budget, role) => Boolean(budget?.encoder) && (role === 3 || role === 2 && budget.encodeNormals === true)

// With a block encoder (budget.encoder), colour images are block compressed: each side takes the power of two
// nearest its budgeted size, which every mip level of a block compressed texture needs.
export function budgetedImageSizes(json, readHeader, overrides, skip) {
  const budget = { ...MAP_TEXTURE_BUDGET, ...overrides }
  const roles = imageRoles(json)
  const images = new Map()
  for (const [index, image] of (json.images ?? []).entries()) {
    if (skip?.has(index)) continue
    const size = imageDimensions(readHeader(image))
    // Supported authored textures fit within this bound even before resizing.
    if (!size || size.some(value => !value || value > 8192)) continue
    images.set(index, { size, role: roles.get(index) ?? 3 })
  }
  const maximum = [0, budget.maxDataSize, budget.maxNormalSize, budget.maxColorSize]
  const relative = [0, 0.45, 0.65, 1]
  const sizeAt = ({ size, role }, quality) =>
    scaledSize(...size, Math.max(1, Math.min(maximum[role], Math.floor(relative[role] * quality))))
  const pixelsAt = quality => {
    let pixels = 0
    for (const image of images.values()) {
      const [w, h] = sizeAt(image, quality)
      pixels += w * h
    }
    return pixels
  }

  let upper = Math.ceil(Math.max(...maximum.map((size, role) => role ? size / relative[role] : 0)))
  let lower = 1
  while (lower < upper) {
    const halfway = Math.ceil((lower + upper) / 2)
    if (pixelsAt(halfway) <= budget.maxPixels) lower = halfway
    else upper = halfway - 1
  }
  return new Map(Array.from(images, ([index, image]) => {
    const size = sizeAt(image, lower)
    return [index, encodesRole(budget, image.role) ? size.map(blockTextureSize) : size]
  }))
}

function dataUriPrefix(uri) {
  const separator = uri.indexOf(',')
  // All local pack textures use binary buffer views. Read only the header of
  // data URLs from older or custom embedded packs when planning their budget.
  const prefix = uri.slice(separator + 1, separator + 1 + 87384)
  return Uint8Array.from(atob(prefix), char => char.charCodeAt(0))
}

function closeBitmapResources(resources) {
  resources.closed = true
  for (const bitmap of resources.bitmaps) bitmap.close?.()
  resources.bitmaps.clear()
}

// The hash of an image's encoded bytes. Models that embed the same image share one texture by it (asset-textures.mjs).
async function contentKeyOf(blob) {
  const digest = await globalThis.crypto?.subtle?.digest('SHA-256', await blob.arrayBuffer()).catch(() => null)
  return digest ? Array.from(new Uint8Array(digest, 0, 16), byte => byte.toString(16).padStart(2, '0')).join('') : undefined
}

// `skip` lists images nothing will draw (the batches of map-world.mjs read the source textures instead): they are
// neither decoded nor budgeted, and their materials share one white texel.
export function boundedImageLoader(json, bytes, binaryOffset, budget, { releasable = false, contentKeys = false, skip } = {}) {
  let sourceBytes = bytes
  const viewBytes = image => {
    const view = json.bufferViews?.[image.bufferView]
    if (view?.buffer === 0 && json.buffers?.[0] && !json.buffers[0].uri) {
      return sourceBytes && new Uint8Array(sourceBytes, binaryOffset + (view.byteOffset ?? 0), view.byteLength)
    }
    if (image.uri) return dataUriPrefix(image.uri)
    if (view && json.buffers[view.buffer]?.uri) {
      // Read an embedded buffer's header region without allocating the whole buffer.
      const uri = json.buffers[view.buffer].uri
      const start = view.byteOffset ?? 0
      const aligned = start - start % 3
      const encoded = uri.indexOf(',') + 1 + aligned / 3 * 4
      const end = encoded + Math.ceil((start - aligned + Math.min(view.byteLength, 65536)) / 3) * 4
      return Uint8Array.from(atob(uri.slice(encoded, end)), char => char.charCodeAt(0)).subarray(start - aligned)
    }
  }
  const sizes = budgetedImageSizes(json, viewBytes, budget, skip)
  // Only released sources are compressed: the blocks are dropped from memory once the GPU has them, as bitmaps are.
  const encoder = releasable ? budget?.encoder : null
  const roles = encoder ? imageRoles(json) : null
  const resources = { bitmaps: new Set(), closed: false, releasable, released: false }
  const plugin = parser => ({
    name: 'STRAFE_bounded_images',
    beforeRoot() {
      const sources = new Map()
      let blank
      parser.loadImageSource = (index) => {
        if (skip?.has(index)) return Promise.resolve((blank ??= whiteTexel()).clone())
        if (sources.has(index)) return sources.get(index).then(texture => texture.clone())
        const role = roles?.get(index) ?? 3
        const shouldEncode = Boolean(encoder) && encodesRole(budget, role)
        const pending = (async () => {
          const run = async () => {
            const { bitmap, image, mimeType, contentKey } = await decodeWithLimit(async () => {
              const size = sizes.get(index)
              if (!size || resources.closed) throw new Error('The embedded texture has invalid dimensions.')
              const image = json.images[index]
              const mimeType = image.mimeType ?? image.uri?.slice(5, image.uri.indexOf(';'))
              let blob
              if (image.uri) blob = await (await fetch(image.uri)).blob()
              else {
                const view = json.bufferViews[image.bufferView]
                const data = view.buffer === 0 && !json.buffers[0].uri
                  ? viewBytes(image) : await parser.getDependency('bufferView', image.bufferView)
                blob = new Blob([data], { type: mimeType })
              }
              const [resizeWidth, resizeHeight] = size
              const contentKey = contentKeys ? await contentKeyOf(blob) : undefined
              const bitmap = await decodeBitmap(blob, {
                resizeWidth, resizeHeight, resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
              })
              if (resources.closed) {
                bitmap.close?.()
                throw new Error('The embedded texture was released.')
              }
              return { bitmap, image, mimeType, contentKey }
            })
            if (shouldEncode) {
              const texture = await blockTexture(encoder, bitmap, resources, role === 3).catch(error => {
                if (resources.closed) throw error
                console.warn('A map colour texture stays uncompressed:', error)
                return null
              })
              if (texture) {
                texture.userData = { ...image.extras, mimeType }
                return texture
              }
            }
            resources.bitmaps.add(bitmap)
            const texture = new Texture(bitmap)
            texture.userData = { ...image.extras, mimeType, ...(contentKey && { contentKey }) }
            texture.needsUpdate = true
            return texture
          }
          return shouldEncode ? encodeWithLimit(run) : run()
        })()
        sources.set(index, pending)
        return pending
      }
    },
  })
  return {
    plugin,
    releaseInput: () => { sourceBytes = null },
    close: () => closeBitmapResources(resources),
    own: scene => ownedSources.set(scene, resources),
  }
}

// A block compressed texture from a decoded bitmap. Its image closes like a bitmap does: closing drops the blocks,
// which every clone of the texture shares.
async function blockTexture(encoder, bitmap, resources, srgb = true) {
  const { alpha, levels } = await encoder.encode(bitmap, { srgb })
  const { width, height } = bitmap
  bitmap.close?.()
  if (resources.closed) throw new Error('The embedded texture was released.')
  const mipmaps = levels.map(({ data, width, height }) => ({ data, width, height }))
  const texture = new CompressedTexture(mipmaps, width, height, alpha ? RGBA_S3TC_DXT5_Format : RGB_S3TC_DXT1_Format)
  texture.image.close = () => { for (const mipmap of mipmaps) mipmap.data = null }
  resources.bitmaps.add(texture.image)
  texture.needsUpdate = true
  return texture
}

function whiteTexel() {
  const texture = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  texture.needsUpdate = true
  return texture
}

function texturesByImage(root) {
  const seen = new Set()
  const users = new Map()
  root?.traverse(node => {
    for (const material of node.material ? [node.material].flat() : []) {
      if (!material || seen.has(material)) continue
      seen.add(material)
      const values = [...Object.values(material), ...Object.values(material.uniforms ?? {}).map(uniform => uniform?.value)]
      for (const value of values.flat()) {
        if (!value?.isTexture) continue
        const textures = users.get(value.image) ?? new Set()
        users.set(value.image, textures.add(value))
      }
    }
  })
  return users
}

// A decoded map bitmap is only read when the renderer uploads it. Close it once
// every texture sampling it is resident on the GPU. Bitmaps no scene material
// uses, and sources not marked releasable (weapons, actors), stay open.
export function releaseUploadedMapTextureSources(root, isUploaded) {
  let count = 0
  for (const _ of releaseBitmaps(root, isUploaded)) count++
  return count
}

// Bitmap.close can block while the driver finishes an upload. Yield between
// groups of closes so cleanup shares the same budget as map uploads.
export async function releaseMapBitmapsInSlices(root, isUploaded, budget, cancelled, nextFrame) {
  let count = 0
  let start = performance.now()
  for (const _ of releaseBitmaps(root, isUploaded)) {
    count++
    if (performance.now() - start < budget()) continue
    await nextFrame()
    if (cancelled()) break
    start = performance.now()
  }
  return count
}

function* releaseBitmaps(root, isUploaded) {
  const users = texturesByImage(root)
  const owners = new Set()
  root?.traverse(node => {
    const resources = ownedSources.get(node)
    if (resources?.releasable) owners.add(resources)
  })
  for (const resources of owners) {
    for (const bitmap of resources.bitmaps) {
      const textures = users.get(bitmap)
      if (!textures || ![...textures].every(isUploaded)) continue
      bitmap.close?.()
      resources.bitmaps.delete(bitmap)
      resources.released = true
      yield bitmap
    }
  }
}

// After a release, a lost WebGL context cannot re-upload these textures.
export function mapTextureSourcesReleased(root) {
  let released = false
  root?.traverse(node => { if (ownedSources.get(node)?.released) released = true })
  return released
}

// Hands the decoded bitmaps of a loaded model to another owner (asset-textures.mjs), which closes them from then on.
export function takeTextureSources(root) {
  const bitmaps = []
  root?.traverse(node => {
    const resources = ownedSources.get(node)
    if (!resources) return
    bitmaps.push(...resources.bitmaps)
    ownedSources.delete(node)
  })
  return bitmaps
}

// Keep live bitmaps available until they are uploaded (see above).
// The owning scene's eviction closes whatever is still open.
export function disposeMapTextureSources(root) {
  root?.traverse(node => {
    const resources = ownedSources.get(node)
    if (resources) closeBitmapResources(resources)
    ownedSources.delete(node)
  })
}

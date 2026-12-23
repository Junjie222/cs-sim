// Texture arrays of the batched CS2 world. planWorldTextures decides which array and layer each source texture goes to
// (pure, tested); createWorldTextures allocates the arrays and streams the pack's blocks into them in small slices, so
// no map's textures are ever held in RAM.
import * as THREE from 'three'
import { blockBytes, WORLD_TIERS } from './map-source-layer.mjs'

export const WORLD_TEXTURE_BUDGET = 900 * 1024 ** 2
const MAX_ARRAY_BYTES = 1536 * 1024 ** 2
const FOLD_SHARE = 0.01
const FOLD_BYTES = 16 * 1024 ** 2
const FAMILIES = ['C', 'N', 'H', 'X']

// A texture reference in the material table. map-material-table.mjs unpacks the same bits in GLSL.
export const REF_PRESENT = 1 << 19
export const REF_CONSTANT = 1 << 20
export const REF_SRGB = 1 << 21

export const arrayLevels = size => Math.log2(size) - 1
export const layerBytes = size => { let total = 0; for (let s = size; s >= 4; s >>= 1) total += blockBytes(s, s); return total }

/** The texture ids a material samples, by array family. */
export function materialTextures(material, textures) {
  const lists = { C: [], N: [], H: [], X: [] }
  const add = id => { if (id >= 0 && !textures[id].constant && !lists[textures[id].use].includes(id)) lists[textures[id].use].push(id) }
  for (const layer of material.layers) {
    add(layer.color); add(layer.normal); add(layer.height)
    if (layer.detail) add(layer.detail.normal)
  }
  if (material.overlay) add(material.overlay.tex)
  const generic = material.generic
  add(generic.metalMap)
  if (generic.blend) add(generic.blend.mod)
  if (generic.emissive) add(generic.emissive.mask)
  if (generic.decal) add(generic.decal.tex)
  if (generic.transmissive) add(generic.transmissive.tex)
  for (const detail of generic.details) { add(detail.tex); add(detail.mask); add(detail.normal) }
  return lists
}

/** The largest stored level of a texture that fits `limit` pixels and lies in an available file. */
function cappedMip(texture, limit, tiers) {
  const index = texture.mips.findIndex(mip => Math.max(mip.width, mip.height) <= limit && tiers.includes(mip.tier))
  return index < 0 ? texture.mips.length - 1 : index
}

function planAt(cap, textures, materials, { maxLayers, triangles, tiers }) {
  const classes = WORLD_TIERS.filter(size => size <= cap)
  const limits = { C: cap, N: cap, H: cap, X: cap >= 2048 ? 1024 : 512 }
  const top = textures.map(texture => texture.constant ? -1 : cappedMip(texture, limits[texture.use], tiers))
  const side = id => { const mip = textures[id].mips[top[id]]; return Math.max(mip.width, mip.height) }
  const classOf = id => classes.find(size => size >= side(id)) ?? classes[classes.length - 1]
  const rows = materials.map((material, index) => {
    // A material nothing draws takes no memory.
    if (!material || material.skip || triangles && !(triangles[index] > 0)) return null
    const lists = materialTextures(material, textures)
    const row = { index, material, lists, count: triangles?.[index] ?? 1, sizes: {}, formats: {} }
    for (const family of FAMILIES) {
      const ids = lists[family]
      row.sizes[family] = ids.length ? Math.max(...ids.map(classOf)) : 0
      row.formats[family] = ids.length ? textures[ids[0]].format : ''
      if (ids.some(id => textures[id].format !== row.formats[family])) return null
    }
    return row
  })
  const active = rows.filter(Boolean)
  const group = row => `${row.material.family}|${row.material.masked}|${row.material.doubleSided}`
  const arrayOf = (row, family) => row.sizes[family] ? `${family}:${row.formats[family]}:${row.sizes[family]}` : ''
  const contents = new Map()
  const place = row => {
    for (const family of FAMILIES) {
      const key = arrayOf(row, family)
      if (!key) continue
      if (!contents.has(key)) contents.set(key, new Set())
      for (const id of row.lists[family]) contents.get(key).add(id)
    }
  }
  active.forEach(place)
  // A key only a few triangles use costs a batch of its own: move it to a larger class when that costs little memory.
  const keys = new Map()
  for (const row of active) {
    const id = `${group(row)}|${FAMILIES.map(family => arrayOf(row, family)).join('|')}`
    if (!keys.has(id)) keys.set(id, { group: group(row), rows: [], count: 0, sample: row })
    const key = keys.get(id)
    key.rows.push(row); key.count += row.count
  }
  const total = active.reduce((sum, row) => sum + row.count, 0)
  const ranked = [...keys.values()].sort((a, b) => a.count - b.count)
  for (const key of ranked) {
    if (key.count >= total * FOLD_SHARE) break
    let best, bestCost = FOLD_BYTES
    for (const other of ranked) {
      if (other === key || other.group !== key.group || other.count <= key.count || !other.rows.length) continue
      let cost = 0
      for (const family of FAMILIES) {
        const from = key.sample.sizes[family], to = other.sample.sizes[family]
        if (!from || from === to && key.sample.formats[family] === other.sample.formats[family]) continue
        if (to < from || key.sample.formats[family] !== other.sample.formats[family]) { cost = Infinity; break }
        const held = contents.get(arrayOf(other.sample, family)), ids = new Set(key.rows.flatMap(row => row.lists[family]))
        for (const id of ids) if (!held?.has(id)) cost += layerBytes(to)
      }
      if (cost < bestCost) { best = other; bestCost = cost }
    }
    if (!best) continue
    for (const row of key.rows) {
      for (const family of FAMILIES) if (row.sizes[family]) row.sizes[family] = best.sample.sizes[family]
      best.rows.push(row)
    }
    best.count += key.count; key.rows = []
  }
  // Layers. A material's textures of one family must share an array, so a full array sends whole materials to the next.
  const open = new Map(), arrays = [], refs = new Map(), materialArrays = materials.map(() => null)
  for (const row of active) {
    const result = {}
    for (const family of FAMILIES) {
      const key = arrayOf(row, family)
      if (!key) { result[family] = -1; continue }
      const size = row.sizes[family], limit = Math.min(maxLayers, Math.floor(MAX_ARRAY_BYTES / layerBytes(size)))
      if (!open.has(key)) open.set(key, [])
      const list = open.get(key), ids = row.lists[family]
      let array = list.find(entry => entry.textures.length + ids.filter(id => !entry.slots.has(id)).length <= limit)
      if (!array) {
        array = { family, size, format: row.formats[family], srgb: family === 'C', levels: arrayLevels(size), textures: [], slots: new Map(), index: arrays.length }
        list.push(array); arrays.push(array)
      }
      for (const id of ids) {
        if (array.slots.has(id)) continue
        const layer = array.textures.length, mip = textures[id].mips[top[id]]
        array.slots.set(id, layer); array.textures.push(id)
        refs.set(`${array.index}:${id}`, (layer | Math.log2(size / Math.min(size, mip.width)) << 11 | Math.log2(size / Math.min(size, mip.height)) << 15 |
          REF_PRESENT | (textures[id].decode ? REF_SRGB : 0)) >>> 0)
      }
      result[family] = array.index
    }
    materialArrays[row.index] = result
  }
  // A material with nothing in a family can share a batch with any array there: join the largest matching key.
  const full = new Map()
  for (const row of active) {
    const own = materialArrays[row.index]
    const id = `${group(row)}|${FAMILIES.map(family => own[family]).join('|')}`
    if (!full.has(id)) full.set(id, { group: group(row), arrays: own, count: 0 })
    full.get(id).count += row.count
  }
  const choices = [...full.values()].sort((a, b) => b.count - a.count)
  const missing = row => FAMILIES.filter(family => row[family] < 0).length
  for (const row of active) {
    const own = materialArrays[row.index]
    if (!missing(own)) continue
    const match = choices.find(choice => choice.group === group(row) && missing(choice.arrays) < missing(own) &&
      FAMILIES.every(family => own[family] < 0 || own[family] === choice.arrays[family]))
    materialArrays[row.index] = match ? { ...match.arrays } : { ...own }
  }
  return {
    cap, arrays: arrays.map(({ slots, index, ...array }) => ({ ...array, layers: array.textures.length })), materialArrays,
    top, bytes: arrays.reduce((sum, array) => sum + array.textures.length * layerBytes(array.size), 0),
    /** The table reference and constant value of a texture in the array a material reads. */
    ref(material, id) {
      if (id < 0) return [0, 0]
      const texture = textures[id]
      if (texture.constant) {
        const [r, g, b, a] = texture.constant
        return [(REF_PRESENT | REF_CONSTANT | (texture.use === 'C' || texture.decode ? REF_SRGB : 0)) >>> 0, (r | g << 8 | b << 16 | a << 24) >>> 0]
      }
      return [refs.get(`${materialArrays[material]?.[texture.use]}:${id}`) ?? 0, 0]
    },
  }
}

/**
 * Give every texture of the covered materials an array and a layer. Over budget the whole size cap drops one step:
 * one map never mixes detail levels. `triangles` (per material) steers which rare batch keys are folded together.
 */
export function planWorldTextures(textures, materials, { cap = 1024, budgetBytes = WORLD_TEXTURE_BUDGET, maxLayers = 2048, triangles, tiers = WORLD_TIERS } = {}) {
  const usable = WORLD_TIERS.filter(size => size <= cap && tiers.includes(size))
  if (!usable.length) usable.push(512)
  let plan
  for (const size of usable.reverse()) {
    plan = planAt(size, textures, materials, { maxLayers: Math.min(maxLayers, 2048), triangles, tiers })
    if (plan.bytes <= budgetBytes) break
  }
  return plan
}

/** Which stored mip fills each level of a texture's layer: below 4 px a tile's own last level is repeated. */
export function layerLevels(texture, topMip, size) {
  const mips = texture.mips.slice(topMip).filter((mip, index) => index === 0 || Math.min(mip.width, mip.height) >= 4)
  return Array.from({ length: arrayLevels(size) }, (_, level) => ({ level, size: size >> level, mip: mips[Math.min(level, mips.length - 1)] }))
}

/** Repeat a tile of 4x4 blocks over a square level. */
export function tileBlocks(source, width, height, size, target) {
  const tileX = Math.max(1, width >> 2), tileY = Math.max(1, height >> 2), blocks = size >> 2
  for (let y = 0; y < blocks; y += 1) {
    const from = (y % tileY) * tileX * 16, row = y * blocks * 16
    for (let x = 0; x < blocks; x += tileX) {
      const count = Math.min(tileX, blocks - x) * 16
      target.set(source.subarray(from, from + count), row + x * 16)
    }
  }
  return target.subarray(0, blocks * blocks * 16)
}

const pause = () => new Promise(resolve => setTimeout(resolve, 0))

/** Allocate the planned arrays and return the stream that fills them. */
export function createWorldTextures(renderer, plan, pack) {
  const gl = renderer.getContext(), state = renderer.state
  const bptc = gl.getExtension('EXT_texture_compression_bptc'), rgtc = gl.getExtension('EXT_texture_compression_rgtc')
  const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic')
  const most = anisotropic ? gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1
  const anisotropy = { C: 8, N: 4, H: 4, X: 2 }
  const formatOf = array => array.format === 'bc5' ? rgtc.COMPRESSED_RED_GREEN_RGTC2_EXT
    : array.srgb ? bptc.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT : bptc.COMPRESSED_RGBA_BPTC_UNORM_EXT
  const target = gl.TEXTURE_2D_ARRAY
  let disposed = false
  const allocate = array => {
    const handle = gl.createTexture()
    state.activeTexture(gl.TEXTURE0)
    state.bindTexture(target, handle)
    gl.texStorage3D(target, array.levels, formatOf(array), array.size, array.size, Math.max(1, array.layers))
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.REPEAT)
    if (anisotropic) gl.texParameterf(target, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(most, anisotropy[array.family]))
    const texture = new THREE.ExternalTexture(handle)
    texture.isArrayTexture = true
    texture.name = `world ${array.family} ${array.size}`
    return { handle, texture, format: formatOf(array) }
  }
  // Earlier errors are not ours; the loop is bounded because a lost context reports one for ever.
  for (let i = 0; i < 8 && gl.getError(); i += 1);
  const gpu = plan.arrays.map(allocate)
  // One layer that batches bind where a map has no array of a family. It is never sampled.
  const blank = allocate({ family: 'X', format: 'bc7', srgb: false, size: 4, levels: 1, layers: 1 })
  state.unbindTexture()
  const problem = gl.getError()
  if (problem) { release(); throw new Error(`Could not allocate the world's texture arrays (GL error ${problem}).`) }

  const jobs = new Map()
  for (const [index, array] of plan.arrays.entries()) {
    for (const [layer, id] of array.textures.entries()) {
      for (const step of layerLevels(pack.textures[id], plan.top[id], array.size)) {
        const tier = step.mip.tier
        if (!jobs.has(tier)) jobs.set(tier, new Map())
        const byOffset = jobs.get(tier)
        if (!byOffset.has(step.mip.offset)) byOffset.set(step.mip.offset, { ...step.mip, targets: [] })
        byOffset.get(step.mip.offset).targets.push({ array: index, layer, level: step.level, size: step.size })
      }
    }
  }
  function release() {
    if (disposed) return
    disposed = true
    for (const entry of [...gpu, blank]) { gl.deleteTexture(entry.handle); renderer.properties.remove(entry.texture) }
  }

  async function streamTier(tier, rows, { signal, budgetMs, progress }) {
    const file = pack.tiers.get(tier)
    if (!file) throw new Error(`The world textures need the ${tier} px file, which the pack does not have.`)
    const queue = [...rows.values()].sort((a, b) => a.offset - b.offset)
    const largest = queue.reduce((most, row) => Math.max(most, row.bytes), 0)
    const mip = new Uint8Array(largest)
    const tiled = new Uint8Array(queue.reduce((most, row) => row.targets.reduce((value, item) => Math.max(value, blockBytes(item.size, item.size)), most), 16))
    const reader = (await file.stream()).getReader()
    let position = 0, next = 0, filled = 0, slice = performance.now()
    try {
      while (next < queue.length) {
        const { done, value } = await reader.read()
        if (done) throw new Error(`The ${tier} px texture file ended early.`)
        let at = 0
        while (at < value.length && next < queue.length) {
          const row = queue[next]
          const skip = row.offset + filled - position
          if (skip >= value.length - at) { position += value.length - at; break }
          at += skip; position += skip
          const take = Math.min(row.bytes - filled, value.length - at)
          mip.set(value.subarray(at, at + take), filled)
          at += take; position += take; filled += take
          if (filled < row.bytes) break
          filled = 0; next += 1
          if (disposed || signal?.aborted) throw new DOMException('The map load was cancelled.', 'AbortError')
          upload(row, mip, tiled)
          progress(row.bytes)
          if (performance.now() - slice > budgetMs) { await pause(); slice = performance.now() }
        }
      }
    } finally {
      reader.cancel().catch(() => {})
    }
  }
  function upload(row, mip, tiled) {
    state.activeTexture(gl.TEXTURE0)
    for (const item of row.targets) {
      const { handle, format } = gpu[item.array]
      state.bindTexture(target, handle)
      const whole = row.width === item.size && row.height === item.size
      const blocks = whole ? mip.subarray(0, row.bytes) : tileBlocks(mip, row.width, row.height, item.size, tiled)
      gl.compressedTexSubImage3D(target, item.level, 0, 0, item.layer, item.size, item.size, 1, format, blocks)
    }
    state.unbindTexture()
  }

  return {
    textures: gpu.map(entry => entry.texture),
    blank: blank.texture,
    bytes: plan.bytes,
    /** Fill the arrays from the pack's files. Yields to the page after every `budgetMs` of work. */
    async stream({ signal, budgetMs = 8, onProgress } = {}) {
      const total = [...jobs.values()].reduce((sum, rows) => { for (const row of rows.values()) sum += row.bytes; return sum }, 0)
      let sent = 0
      const progress = bytes => { sent += bytes; onProgress?.(sent, total) }
      for (const tier of [...jobs.keys()].sort((a, b) => a - b)) await streamTier(tier, jobs.get(tier), { signal, budgetMs, progress })
      const error = gl.getError()
      if (error && !gl.isContextLost()) throw new Error(`Uploading the world textures failed (GL error ${error}).`)
    },
    dispose: release,
  }
}

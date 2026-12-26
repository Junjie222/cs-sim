// The opaque and masked surfaces of a CS2 map as a few large meshes. Every triangle keeps its material as a number in
// the vertices, so one draw covers all materials that share a shader and a set of texture arrays. The meshes are cut
// into ranges by map cell; the occlusion culler (static-map.mjs) decides which ranges are seen, and a batch draws them
// with one multi-draw call. Vertices are baked to world space straight into GPU buffers, in pieces.
import * as THREE from 'three'
import { frustumContainsBox } from './occlusion-culler.mjs'

export const WORLD_CELL = Object.freeze([12, 6, 12])
/** Maps with very many ranges take larger cells: more overdraw, fewer box tests and draws. */
export const WORLD_WIDE_CELL = Object.freeze([20, 8, 20])
const WIDE_CELL_RANGES = 2200
/** A batch with more ranges than this gets its emptiest cells joined: thin ground far around a map would cost a test and a draw for every few triangles. */
const BATCH_RANGES = 400
/** Cells are joined up to this many triangles and into blocks of this many cells a side. */
const JOINED_TRIANGLES = 512
const WIDEST_JOIN = 32
const STAGING_VERTICES = 65536
const UPLOAD_BYTES = 4 * 1024 ** 2

/** A map cannot take the batched path. The caller loads it again on the old one. */
export class WorldBatchError extends Error {
  constructor(message, options) { super(message, options); this.name = 'WorldBatchError' }
}

/** Why this renderer cannot draw batched maps, or undefined when it can. */
export function worldRenderingProblem(renderer) {
  const gl = renderer?.getContext?.()
  if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return 'no WebGL 2'
  if (!gl.getExtension('EXT_texture_compression_bptc') || !gl.getExtension('EXT_texture_compression_rgtc')) return 'no BC7 or BC5 textures'
  if (gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) < 256 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 8192) return 'texture limits are too small'
  return undefined
}

const SCALES = new Map([[Int8Array, 1 / 127], [Uint8Array, 1 / 255], [Uint8ClampedArray, 1 / 255], [Int16Array, 1 / 32767], [Uint16Array, 1 / 65535]])
/** A vertex attribute as a plain strided view, whatever its type and layout. */
export function attributeView(attribute) {
  if (!attribute) return undefined
  const interleaved = attribute.isInterleavedBufferAttribute
  const array = interleaved ? attribute.data.array : attribute.array
  return { array, stride: interleaved ? attribute.data.stride : attribute.itemSize, offset: interleaved ? attribute.offset : 0, size: attribute.itemSize,
    count: attribute.count, scale: attribute.normalized ? SCALES.get(array.constructor) ?? 1 : 1 }
}

const cellKey = (x, y, z) => ((x + 2048) * 4096 + (y + 2048)) * 4096 + (z + 2048)
/** The key of the block of `step` cells a side that a cell lies in. */
const blockKey = (key, step) => (Math.floor(key / 4096 ** 2 / step) * 4096 + Math.floor(key / 4096 % 4096 / step)) * 4096 + Math.floor(key % 4096 / step)

/**
 * Sort one mesh's triangles into map cells. `part` is { position (attributeView), index (typed array or undefined),
 * indices (count), matrix (16 numbers) }. Fills part.used (vertices in first-use order), part.cells (cell number per
 * triangle, or undefined when all lie in one) and part.cellKeys, and adds the triangles to `cells`
 * (Map key -> { triangles, box: [minx, miny, minz, maxx, maxy, maxz] }).
 */
export function scanPart(part, scratch, size, cells) {
  const { position, index, matrix: m } = part, { array, stride, offset, scale } = position
  const { stamp, world } = scratch, generation = scratch.generation += 1
  const triangles = Math.floor(part.indices / 3), keys = [], numbers = new Map()
  let used = 0, cellOf = triangles > 65535 ? new Uint32Array(triangles) : new Uint16Array(triangles)
  for (let t = 0; t < triangles; t += 1) {
    let cx = 0, cy = 0, cz = 0, minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let corner = 0; corner < 3; corner += 1) {
      const v = index ? index[t * 3 + corner] : t * 3 + corner
      if (stamp[v] !== generation) {
        stamp[v] = generation; used += 1
        const at = offset + v * stride, x = array[at] * scale, y = array[at + 1] * scale, z = array[at + 2] * scale
        world[v * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]
        world[v * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
        world[v * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
      }
      const x = world[v * 3], y = world[v * 3 + 1], z = world[v * 3 + 2]
      cx += x; cy += y; cz += z
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z
    }
    const key = cellKey(Math.floor(cx / 3 / size[0]), Math.floor(cy / 3 / size[1]), Math.floor(cz / 3 / size[2]))
    let number = numbers.get(key)
    if (number === undefined) { number = keys.length; numbers.set(key, number); keys.push(key) }
    cellOf[t] = number
    let cell = cells.get(key)
    if (!cell) cells.set(key, cell = { triangles: 0, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] })
    cell.triangles += 1
    const box = cell.box
    if (minX < box[0]) box[0] = minX; if (minY < box[1]) box[1] = minY; if (minZ < box[2]) box[2] = minZ
    if (maxX > box[3]) box[3] = maxX; if (maxY > box[4]) box[4] = maxY; if (maxZ > box[5]) box[5] = maxZ
  }
  if (keys.length < 2) cellOf = undefined
  part.used = used; part.triangles = triangles; part.cells = cellOf; part.cellKeys = keys
}

export function createScratch(vertices) {
  return { generation: 0, stamp: new Int32Array(vertices), remap: new Uint32Array(vertices), world: new Float32Array(vertices * 3) }
}

/**
 * The pieces of a batch, [[{ key, cell }] with shadow, the same without]: its cells, and where there are too many, blocks of neighbouring cells
 * that hold few triangles together. Joined cells share one entry in `cells`, so a triangle still finds its place by its own cell.
 */
function joinCells(cells) {
  let groups = cells.map(group => [...group].map(([key, cell]) => ({ key, cell, keys: [key] })))
  for (let step = 2; step <= WIDEST_JOIN && groups[0].length + groups[1].length > BATCH_RANGES; step *= 2) {
    groups = groups.map((pieces, which) => {
      const blocks = new Map()
      for (const piece of pieces) {
        const key = blockKey(piece.key, step), block = blocks.get(key)
        if (block) { block.pieces.push(piece); block.triangles += piece.cell.triangles }
        else blocks.set(key, { pieces: [piece], triangles: piece.cell.triangles })
      }
      return [...blocks.values()].flatMap(({ pieces, triangles }) => {
        if (pieces.length < 2 || triangles > JOINED_TRIANGLES) return pieces
        const box = pieces[0].cell.box.slice(), keys = pieces.flatMap(piece => piece.keys), cell = { triangles, box }
        for (const { cell: { box: other } } of pieces) {
          for (let axis = 0; axis < 3; axis += 1) { box[axis] = Math.min(box[axis], other[axis]); box[axis + 3] = Math.max(box[axis + 3], other[axis + 3]) }
        }
        for (const key of keys) cells[which].set(key, cell)
        return [{ key: pieces.reduce((least, piece) => Math.min(least, piece.key), Infinity), cell, keys }]
      })
    })
  }
  return groups
}

/**
 * Group parts by batch key and shadow, and lay their triangles out cell after cell. Shadow casters come first, so all
 * of them are one run of indices. Returns [{ id, parts, vertices, indices, casters, ranges: [{ start, count, box, castShadow }] }].
 */
export function planWorldBatches(parts, { cell = WORLD_CELL } = {}) {
  const scratch = createScratch(parts.reduce((most, part) => Math.max(most, part.position.count), 0))
  const plan = size => {
    const batches = new Map()
    for (const part of parts) {
      if (!batches.has(part.key)) batches.set(part.key, { id: part.key, parts: [], vertices: 0, indices: 0, casters: 0, ranges: [], cells: [new Map(), new Map()] })
      const batch = batches.get(part.key)
      scanPart(part, scratch, size, batch.cells[part.castShadow ? 0 : 1])
      batch.parts.push(part)
      batch.vertices += part.used; batch.indices += part.triangles * 3
    }
    return batches
  }
  let batches = plan(cell)
  const ranges = [...batches.values()].reduce((sum, batch) => sum + batch.cells[0].size + batch.cells[1].size, 0)
  if (cell === WORLD_CELL && ranges > WIDE_CELL_RANGES) batches = plan(WORLD_WIDE_CELL)
  for (const batch of batches.values()) {
    let start = 0
    for (const [group, pieces] of joinCells(batch.cells).entries()) {
      // Neighbouring cells side by side: what is seen together merges into one draw.
      for (const { cell } of pieces.sort((a, b) => a.key - b.key)) {
        cell.start = start
        batch.ranges.push({ start, count: cell.triangles * 3, box: cell.box, castShadow: group === 0 })
        start += cell.triangles * 3
      }
      if (group === 0) batch.casters = start
    }
  }
  return [...batches.values()].filter(batch => batch.indices > 0).sort((a, b) => b.indices - a.indices)
}

/** Write one part's triangles into the batch's index array, each into its cell's range. */
export function writeIndices(part, batch, firstVertex, scratch, target) {
  const { index } = part, { stamp, remap } = scratch, generation = scratch.generation += 1
  // A breakable prop keeps where its triangles went: `runs` of indices, one a cell (map-breakables.mjs).
  const runs = part.prop ? part.runs = [] : null
  const cells = part.cellKeys.map(key => batch.cells[part.castShadow ? 0 : 1].get(key)), order = scratch.order = scratch.order?.length >= part.used ? scratch.order : new Uint32Array(part.used)
  let next = 0
  for (let t = 0; t < part.triangles; t += 1) {
    const cell = cells[part.cells ? part.cells[t] : 0]
    let at = cell.start + (cell.written ?? 0)
    cell.written = (cell.written ?? 0) + 3
    if (runs) {
      const run = runs.find(({ start, count }) => start + count === at)
      if (run) run.count += 3
      else runs.push({ start: at, count: 3 })
    }
    for (let corner = 0; corner < 3; corner += 1) {
      // A mirrored placement turns its triangles inside out; swapping two corners turns them back.
      const v0 = t * 3 + (part.mirrored && corner ? 3 - corner : corner), v = index ? index[v0] : v0
      if (stamp[v] !== generation) { stamp[v] = generation; remap[v] = next; order[next] = v; next += 1 }
      target[at] = firstVertex + remap[v]; at += 1
    }
  }
  return order
}

const byte = value => Math.round(Math.min(1, Math.max(0, value)) * 255)
const signed = value => Math.round(Math.min(1, Math.max(-1, value)) * 127)

/** The inverse transpose of a transform's upper 3x3, column major. */
export function normalMatrixOf(m) {
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10]
  const det = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e) || 1
  return [(e * i - f * h) / det, (f * g - d * i) / det, (d * h - e * g) / det, (c * h - b * i) / det, (a * i - c * g) / det, (b * g - a * h) / det,
    (b * f - c * e) / det, (c * d - a * f) / det, (a * e - b * d) / det]
}

/** Vertices `from` to `to` of a part, in the order writeIndices gave them, into the staging arrays at `at`. */
export function writeVertices(part, order, from, to, stage, at) {
  const { position, normal, uv, light, paint, color, uv2, matrix: m } = part, n = part.normalMatrix ??= normalMatrixOf(m)
  for (let k = from; k < to; k += 1, at += 1) {
    const v = order[k]
    let p = position.offset + v * position.stride
    const x = position.array[p] * position.scale, y = position.array[p + 1] * position.scale, z = position.array[p + 2] * position.scale
    stage.position[at * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]
    stage.position[at * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
    stage.position[at * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
    p = normal.offset + v * normal.stride
    const nx = normal.array[p], ny = normal.array[p + 1], nz = normal.array[p + 2]
    const wx = n[0] * nx + n[3] * ny + n[6] * nz, wy = n[1] * nx + n[4] * ny + n[7] * nz, wz = n[2] * nx + n[5] * ny + n[8] * nz
    const inverse = 1 / (Math.hypot(wx, wy, wz) || 1)
    stage.normal[at * 4] = signed(wx * inverse); stage.normal[at * 4 + 1] = signed(wy * inverse); stage.normal[at * 4 + 2] = signed(wz * inverse)
    p = uv.offset + v * uv.stride
    let u = uv.array[p] * uv.scale, w = uv.array[p + 1] * uv.scale
    // Trims whose texture repeats along a stretched placement instead of stretching with it.
    if (part.uvScale) { if (u >= 0) u *= part.uvScale[0]; if (w >= 0) w *= part.uvScale[1] }
    stage.uv[at * 2] = u; stage.uv[at * 2 + 1] = w
    stage.worldId[at * 2] = part.material; stage.worldId[at * 2 + 1] = (part.castShadow ? 1 : 0) | (part.depthBias ? 2 : 0)
    if (stage.worldLight) {
      if (light) { p = light.offset + v * light.stride; stage.worldLight[at * 2] = light.array[p] * light.scale; stage.worldLight[at * 2 + 1] = light.array[p + 1] * light.scale }
      else { stage.worldLight[at * 2] = 0; stage.worldLight[at * 2 + 1] = 0 }
    }
    if (stage.worldPaint) {
      for (let c = 0; c < 4; c += 1) stage.worldPaint[at * 4 + c] = paint ? byte(paint.array[paint.offset + v * paint.stride + c] * paint.scale) : c === 3 ? 255 : 0
    }
    if (stage.worldColor) {
      for (let c = 0; c < 4; c += 1) stage.worldColor[at * 4 + c] = color && c < color.size ? byte(color.array[color.offset + v * color.stride + c] * color.scale) : 255
    }
    if (stage.worldUv2) {
      if (uv2) { p = uv2.offset + v * uv2.stride; stage.worldUv2[at * 2] = uv2.array[p] * uv2.scale; stage.worldUv2[at * 2 + 1] = uv2.array[p + 1] * uv2.scale }
      else { stage.worldUv2[at * 2] = 0; stage.worldUv2[at * 2 + 1] = 0 }
    }
  }
}

/**
 * Join the visible ranges of a batch into runs, in the order of `order` or as they lie in the buffer. `starts` and
 * `counts` are filled in place; returns the number of runs.
 */
export function mergeRanges(ranges, visible, starts, counts, order) {
  let runs = 0
  for (let at = 0; at < ranges.length; at += 1) {
    const i = order ? order[at] : at
    if (!visible(ranges[i], i)) continue
    if (runs && starts[runs - 1] + counts[runs - 1] === ranges[i].start) counts[runs - 1] += ranges[i].count
    else { starts[runs] = ranges[i].start; counts[runs] = ranges[i].count; runs += 1 }
  }
  return runs
}

/**
 * Put the indices in `order` nearest first: a surface behind another then ends at the depth test instead of being shaded
 * and painted over. `keys` holds the squared distance of each box from the eye. The order of the last frame is nearly
 * right, which insertion sort finishes in one walk.
 */
export function sortNearest(order, keys, boxes, { x, y, z }, visible) {
  for (let i = 0; i < boxes.length; i += 1) {
    if (visible && !visible(boxes[i], i)) continue
    const { min, max } = boxes[i], dx = Math.max(min.x - x, 0, x - max.x), dy = Math.max(min.y - y, 0, y - max.y), dz = Math.max(min.z - z, 0, z - max.z)
    keys[i] = dx * dx + dy * dy + dz * dz
  }
  for (let i = 1; i < order.length; i += 1) {
    const moving = order[i], key = keys[moving]
    let at = i - 1
    for (; at >= 0 && keys[order[at]] > key; at -= 1) order[at + 1] = order[at]
    order[at + 1] = moving
  }
  return order
}

const ATTRIBUTES = { position: [Float32Array, 3], normal: [Int8Array, 4, true], uv: [Float32Array, 2], worldId: [Uint16Array, 2], worldLight: [Float32Array, 2],
  worldPaint: [Uint8Array, 4, true], worldColor: [Uint8Array, 4, true], worldUv2: [Float32Array, 2] }

function uploadBatch(renderer, batch, scratch, stage) {
  const gl = renderer.getContext(), names = ['position', 'normal', 'uv', 'worldId', ...(batch.key.light === 'map' ? ['worldLight'] : []),
    ...(batch.attributes.paint ? ['worldPaint'] : []), ...(batch.attributes.color ? ['worldColor'] : []), ...(batch.attributes.uv2 ? ['worldUv2'] : [])]
  const buffers = {}, types = new Map([[Float32Array, gl.FLOAT], [Int8Array, gl.BYTE], [Uint8Array, gl.UNSIGNED_BYTE], [Uint16Array, gl.UNSIGNED_SHORT]])
  let bytes = 0
  // An element buffer binding belongs to the bound vertex array: leave three's alone, and let it know nothing is bound.
  renderer.resetState()
  gl.bindVertexArray(null)
  for (const name of names) {
    const [Type, size] = ATTRIBUTES[name], length = batch.vertices * size * Type.BYTES_PER_ELEMENT
    buffers[name] = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[name])
    gl.bufferData(gl.ARRAY_BUFFER, length, gl.STATIC_DRAW)
    bytes += length
  }
  const target = {}
  for (const name of Object.keys(ATTRIBUTES)) target[name] = buffers[name] ? stage[name] ??= new ATTRIBUTES[name][0](STAGING_VERTICES * ATTRIBUTES[name][1]) : undefined
  const indices = new Uint32Array(batch.indices)
  let sent = 0, held = 0
  const flush = () => {
    if (!held) return
    for (const name of names) {
      const [Type, size] = ATTRIBUTES[name]
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[name])
      gl.bufferSubData(gl.ARRAY_BUFFER, sent * size * Type.BYTES_PER_ELEMENT, stage[name], 0, held * size)
    }
    sent += held; held = 0
  }
  let first = 0
  for (const part of batch.parts) {
    const order = writeIndices(part, batch, first, scratch, indices)
    for (let from = 0; from < part.used;) {
      const count = Math.min(part.used - from, STAGING_VERTICES - held)
      writeVertices(part, order, from, from + count, target, held)
      held += count; from += count
      if (held === STAGING_VERTICES) flush()
    }
    first += part.used
  }
  flush()
  const elements = gl.createBuffer()
  const pieces = batch.parts.filter(part => part.prop).map(({ prop, runs }) => {
    const rows = runs.map(({ start, count }) => ({ start, values: indices.slice(start, start + count) }))
    return [prop, visible => {
      // Bound here, the buffer leaves every vertex array's own binding alone.
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, elements)
      for (const { start, values } of rows) gl.bufferSubData(gl.COPY_WRITE_BUFFER, start * 4, visible ? values : new Uint32Array(values.length))
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, null)
    }]
  })
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices.byteLength, gl.STATIC_DRAW)
  for (let at = 0; at < indices.length; at += UPLOAD_BYTES / 4) gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, at * 4, indices, at, Math.min(UPLOAD_BYTES / 4, indices.length - at))
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null)
  gl.bindBuffer(gl.ARRAY_BUFFER, null)
  const geometry = new THREE.BufferGeometry()
  for (const name of names) {
    const [Type, size, normalized = false] = ATTRIBUTES[name]
    const attribute = new THREE.GLBufferAttribute(buffers[name], types.get(Type), size, Type.BYTES_PER_ELEMENT, batch.vertices, normalized)
    // Without this three reads the material number as a float.
    if (name === 'worldId') attribute.gpuType = THREE.IntType
    geometry.setAttribute(name, attribute)
  }
  geometry.setIndex(new THREE.GLBufferAttribute(elements, gl.UNSIGNED_INT, 1, 4, batch.indices))
  return { geometry, pieces, bytes: bytes + indices.byteLength }
}

const emptyBox = () => new THREE.Box3()

/** One batch as a mesh that draws the ranges in sight. `sky` is the scenery behind the map: seen from everywhere, by the eye only. */
function createBatchMesh(renderer, batch, geometry, { material, depth, distance }, sky) {
  const gl = renderer.getContext(), multi = gl.getExtension('WEBGL_multi_draw'), size = batch.ranges.length
  const proxies = batch.ranges.map(range => ({ visible: true, frustumCulled: true, isWorldRange: true }))
  const boxes = batch.ranges.map(({ box }) => new THREE.Box3(new THREE.Vector3(box[0], box[1], box[2]), new THREE.Vector3(box[3], box[4], box[5])).expandByScalar(0.01))
  const list = () => ({ starts: new Int32Array(size), offsets: new Int32Array(size), counts: new Int32Array(size), runs: 0, indices: 0, matrix: null, shadow: false })
  // The culled view of this frame, everything, everything that casts a shadow, and what one other camera sees.
  const seen = list(), whole = list(), casters = list(), others = [list(), list(), list(), list()], none = list()
  const finish = target => {
    target.indices = 0
    for (let i = 0; i < target.runs; i += 1) { target.offsets[i] = target.starts[i] * 4; target.indices += target.counts[i] }
    return target
  }
  const fill = (target, visible, order) => { target.runs = mergeRanges(batch.ranges, visible, target.starts, target.counts, order); return finish(target) }
  const order = Int32Array.from({ length: size }, (_, i) => i), distances = new Float64Array(size), eye = new THREE.Vector3()
  fill(whole, () => true)
  fill(casters, range => range.castShadow)
  const mesh = new THREE.Mesh(geometry, material)
  const bounds = boxes.reduce((box, other) => box.union(other), emptyBox())
  geometry.boundingBox = bounds
  geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere())
  mesh.name = `World ${batch.key.id}`
  mesh.userData.worldBatch = true
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false
  mesh.renderOrder = batch.key.masked ? -1 : -2
  mesh.castShadow = casters.runs > 0 && !sky
  // The lightmap carries the sun's shadow; only surfaces lit by probes look at the shadow map.
  mesh.receiveShadow = batch.key.light !== 'map' && !sky
  mesh.raycast = () => {}
  if (depth) mesh.customDepthMaterial = depth
  if (distance) mesh.customDistanceMaterial = distance
  let committed = false, culledCamera = null, current = whole, turn = 0, drawn = 0
  const matrix = new THREE.Matrix4(), frustum = new THREE.Frustum()
  const isSeen = (range, index) => proxies[index].visible
  let shadowOnly = false
  const inFrustum = (range, index) => (!shadowOnly || range.castShadow) && frustum.intersectsBox(boxes[index])
  // Another camera (a shadow, the weather's roof pass, a thumbnail, a frame that was not culled): test the ranges
  // against its own view. The last few views are kept, so later passes and still cameras do not test again.
  const listFor = (camera, shadow) => {
    if (committed && camera === culledCamera && !shadow) return seen
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    for (let i = 0; i < others.length; i += 1) if (others[i].matrix && others[i].shadow === shadow && others[i].matrix.equals(matrix)) return others[i]
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth)
    if (frustumContainsBox(frustum, bounds)) return shadow ? casters : whole
    const entry = others[turn = (turn + 1) % others.length]
    shadowOnly = shadow
    fill(entry, inFrustum)
    entry.matrix = (entry.matrix ?? new THREE.Matrix4()).copy(matrix); entry.shadow = shadow
    return entry
  }
  const begin = (camera, shadow, drawnWith) => {
    // Weather draws the scene from above to find roofs; hills on the horizon are not one.
    current = sky ? drawnWith === material ? whole : none : listFor(camera, shadow)
    if (current.runs) geometry.setDrawRange(current.starts[0], current.counts[0])
    else geometry.setDrawRange(0, 0)
  }
  // The first run was three's own draw call; its program, vertex array and uniforms are still bound.
  const rest = () => {
    const { runs, offsets, counts } = current
    if (runs > 1) {
      if (multi) multi.multiDrawElementsWEBGL(gl.TRIANGLES, counts, 1, gl.UNSIGNED_INT, offsets, 1, runs - 1)
      else for (let i = 1; i < runs; i += 1) gl.drawElements(gl.TRIANGLES, counts[i], gl.UNSIGNED_INT, offsets[i])
      renderer.info.update(current.indices - counts[0], gl.TRIANGLES, 1)
    }
    drawn = current.indices
  }
  mesh.onBeforeRender = (_renderer, _scene, camera, _geometry, drawnWith) => begin(camera, false, drawnWith)
  mesh.onAfterRender = rest
  mesh.onBeforeShadow = (_renderer, _object, _camera, shadowCamera) => begin(shadowCamera, true)
  mesh.onAfterShadow = rest
  return {
    mesh, bytes: 0,
    entries: proxies.map((proxy, index) => ({ mesh: proxy, boxes: [boxes[index]], unionBox: null, groups: null })),
    commit(camera) {
      fill(seen, isSeen, globalThis.strafeWorldSort === false ? undefined : sortNearest(order, distances, boxes, eye.setFromMatrixPosition(camera.matrixWorld), isSeen))
      committed = true; culledCamera = camera
      mesh.visible = seen.runs > 0
    },
    release() { committed = false; culledCamera = null; mesh.visible = true },
    stats: () => ({ id: batch.key.id, ranges: size, vertices: batch.vertices, triangles: batch.indices / 3, drawnTriangles: drawn / 3, runs: current.runs }),
  }
}

/** Whether a mesh has the form the batches take. Its material is judged by the pack. */
export function batchableMesh(node) {
  const geometry = node?.geometry
  return Boolean(node?.isMesh && !node.isSkinnedMesh && !node.isInstancedMesh && !node.isBatchedMesh && !node.children.length && !Array.isArray(node.material) &&
    !node.morphTargetInfluences?.length && !node.customDepthMaterial && !node.customDistanceMaterial && node.onBeforeRender === THREE.Object3D.prototype.onBeforeRender &&
    geometry?.getAttribute('position')?.count >= 3 && geometry.getAttribute('normal') && geometry.getAttribute('uv'))
}

/**
 * Move the covered meshes of `model` into batches. `describe(node)` returns { material (number), key (worldBatchKey),
 * light, paint, color, uv2 (attribute views or undefined) } or undefined for a mesh that stays. `materials(key,
 * attributes)` returns { material, depth, distance }. The meshes leave the model; the caller adds `group` to the scene.
 * With `sky` the batches are scenery that is always drawn whole.
 */
export function takeWorldBatches(model, { renderer, describe, materials, cell, sky = false }) {
  model.updateWorldMatrix(true, true)
  const parts = [], keys = new Map(), attributes = new Map(), taken = []
  model.traverseVisible(node => {
    const row = batchableMesh(node) ? describe(node) : undefined
    if (!row) return
    const geometry = node.geometry, index = geometry.index
    const part = { ...row, key: row.key.id, castShadow: Boolean(node.castShadow), matrix: node.matrixWorld.elements.slice(), mirrored: node.matrixWorld.determinant() < 0, prop: node.userData.mapProp,
      position: attributeView(geometry.getAttribute('position')), normal: attributeView(geometry.getAttribute('normal')), uv: attributeView(geometry.getAttribute('uv')),
      index: index ? index.array : undefined, indices: index ? index.count : geometry.getAttribute('position').count }
    if (part.indices < 3) return
    keys.set(row.key.id, row.key)
    const uses = attributes.get(row.key.id) ?? { paint: false, color: false, uv2: false }
    uses.paint ||= Boolean(row.paint); uses.color ||= Boolean(row.color); uses.uv2 ||= Boolean(row.uv2)
    attributes.set(row.key.id, uses)
    parts.push(part); taken.push(node)
  })
  if (!parts.length) throw new WorldBatchError('The map has no surface the batches could take.')
  const planned = planWorldBatches(parts, cell ? { cell } : undefined)
  const group = new THREE.Group()
  group.name = 'World batches'
  group.matrixAutoUpdate = false
  const batches = [], pieces = [], stage = {}, gl = renderer.getContext()
  const scratch = createScratch(parts.reduce((most, part) => Math.max(most, part.position.count), 0))
  const dispose = () => {
    for (const batch of batches) {
      batch.mesh.removeFromParent()
      batch.mesh.geometry.dispose()
      batch.mesh.material.dispose()
      batch.mesh.customDepthMaterial?.dispose()
      batch.mesh.customDistanceMaterial?.dispose()
      for (const buffer of batch.buffers) gl.deleteBuffer(buffer)
    }
    batches.length = 0
  }
  for (let i = 0; i < 8 && gl.getError(); i += 1);
  try {
    for (const plan of planned) {
      plan.key = keys.get(plan.id); plan.attributes = attributes.get(plan.id)
      const { geometry, bytes, pieces: props } = uploadBatch(renderer, plan, scratch, stage)
      pieces.push(...props)
      const batch = createBatchMesh(renderer, plan, geometry, materials(plan.key, plan.attributes), sky)
      batch.bytes = bytes
      batch.buffers = [...Object.values(geometry.attributes), geometry.index].map(attribute => attribute.buffer)
      batches.push(batch)
      group.add(batch.mesh)
      // The part's vertex views end here, so the memory of the model's buffers can go as its meshes do.
      plan.parts.length = 0; plan.cells.length = 0
    }
    const error = gl.getError()
    if (error && !gl.isContextLost()) throw new WorldBatchError(`The world's buffers could not be made (GL error ${error}).`)
  } catch (error) { dispose(); throw error }
  finally { renderer.resetState() }
  for (const node of taken) {
    let parent = node.parent
    node.removeFromParent()
    while (parent && parent !== model && parent.isGroup && parent.children.length === 0) { const empty = parent; parent = empty.parent; empty.removeFromParent() }
  }
  // What this function returns lives as long as the map; the model's vertex arrays must not.
  const meshes = taken.length
  parts.length = taken.length = planned.length = 0
  for (const name of Object.keys(stage)) delete stage[name]
  describe = materials = model = undefined
  let shown = true
  return {
    group, meshes, bytes: batches.reduce((sum, batch) => sum + batch.bytes, 0),
    entries: batches.flatMap(batch => batch.entries),
    /** What shows and hides the breakable props in here: [prop id, show(visible)]. */
    pieces,
    onCulled(camera) { for (let i = 0; i < batches.length; i += 1) batches[i].commit(camera) },
    onRestored() { for (let i = 0; i < batches.length; i += 1) batches[i].release() },
    setVisible(on) { shown = Boolean(on); group.visible = shown },
    stats: () => batches.map(batch => batch.stats()),
    dispose,
  }
}

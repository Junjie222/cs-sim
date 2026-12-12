import { BatchedMesh, Box3, BufferAttribute, InstancedMesh, Matrix4, Mesh, Object3D, Vector3 } from 'three'
import { collectOverlayBounds, multiMapMaterial, sourceMaterialKey } from './static-map-materials.mjs'

const CELL_SIZE = 16
// A guard against a malformed pack, not a budget: the supplied maps batch 45-170 MiB in total,
// and the page gives that memory back once the renderer has uploaded it (see below).
const MAX_BATCH_GEOMETRY_BYTES = 384 * 1024 ** 2
// WebGL2 guarantees 16 fragment samplers; leave room for the map, normal/roughness/AO and the shadow bindings.
const MAX_ALBEDO_MAPS = 8
const NORMAL_TOLERANCE = 1e-6
const SPARSE_VERTEX_USE = 0.9

function plainStaticGeometry(geometry) {
  const position = geometry.getAttribute('position')
  if (!geometry.index || !position || position.isInterleavedBufferAttribute || geometry.groups.length ||
      geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity ||
      Object.keys(geometry.morphAttributes).length) return false
  return Object.values(geometry.attributes).every(attribute =>
    !attribute.isInterleavedBufferAttribute && attribute.count === position.count)
}

function geometryLayout(geometry) {
  return Object.entries(geometry.attributes).sort(([a], [b]) => a.localeCompare(b)).map(([name, attribute]) =>
    `${name}:${attribute.array.constructor.name}:${attribute.itemSize}:${attribute.normalized}:${attribute.gpuType ?? ''}`)
}

// Counter-Strike exports hang many small draws off one shared vertex buffer: Mirage has 3,464
// draws over 680 buffers, and most index under half of the buffer they point at. Three reads each
// draw's bounds and batch size from the whole buffer, so nothing culls and batching copies the
// buffer once per draw. Give every sparse draw only the vertices it indexes.
export function compactSharedGeometry(model) {
  const geometries = new Set()
  const excluded = new Set()
  model.traverse(node => {
    if (!node.geometry?.isBufferGeometry) return
    if (node.isMesh && !node.isSkinnedMesh && !node.isInstancedMesh && !node.isBatchedMesh &&
        !node.morphTargetInfluences) geometries.add(node.geometry)
    else excluded.add(node.geometry)
  })
  let largest = 0
  for (const geometry of geometries) largest = Math.max(largest, geometry.getAttribute('position')?.count ?? 0)
  const seenAt = new Uint32Array(largest)
  const remap = new Uint32Array(largest)
  let pass = 0
  let compacted = 0
  let verticesBefore = 0
  let verticesAfter = 0
  for (const geometry of geometries) {
    if (excluded.has(geometry) || !plainStaticGeometry(geometry)) continue
    const index = geometry.index.array
    const count = geometry.getAttribute('position').count
    pass++
    let used = 0
    let valid = true
    for (let i = 0; i < index.length; i++) {
      const vertex = index[i]
      if (vertex >= count) { valid = false; break }
      if (seenAt[vertex] !== pass) {
        seenAt[vertex] = pass
        remap[vertex] = used++
      }
    }
    if (!valid || used === 0 || used > count * SPARSE_VERTEX_USE) continue

    const order = new Uint32Array(used)
    const nextIndex = new (used > 65535 ? Uint32Array : Uint16Array)(index.length)
    for (let i = 0; i < index.length; i++) {
      const vertex = index[i]
      order[remap[vertex]] = vertex
      nextIndex[i] = remap[vertex]
    }
    for (const [name, source] of Object.entries(geometry.attributes)) {
      const { itemSize } = source
      const values = new source.array.constructor(used * itemSize)
      for (let vertex = 0; vertex < used; vertex++) {
        const from = order[vertex] * itemSize
        for (let component = 0; component < itemSize; component++) {
          values[vertex * itemSize + component] = source.array[from + component]
        }
      }
      const attribute = new BufferAttribute(values, itemSize, source.normalized)
      attribute.name = source.name
      attribute.gpuType = source.gpuType
      attribute.usage = source.usage
      geometry.setAttribute(name, attribute)
    }
    geometry.setIndex(new BufferAttribute(nextIndex, 1))
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    compacted++
    verticesBefore += count
    verticesAfter += used
  }
  return { compacted, verticesBefore, verticesAfter }
}

// The renderer reads static scenery's vertex arrays once, when it uploads them. Swap each array
// for an empty one of the same type at that moment, so the page stops holding a second copy of
// the map (84 MiB on Mirage, 160 MiB on Nuke). Nothing else reads these arrays: collision is
// derived before the scene is built, and culling uses the bounds settled here.
export function releaseGeometryAfterUpload(model) {
  const state = { released: false }
  const kept = new Set()
  const buffersOf = geometry => [...Object.values(geometry.attributes), geometry.index]
    .filter(Boolean).map(attribute => attribute.isInterleavedBufferAttribute ? attribute.data : attribute)
  model.traverse(node => {
    // Animated rigs recompute their bounds from vertex data.
    if (node.geometry?.isBufferGeometry && (node.isSkinnedMesh || node.morphTargetInfluences)) {
      for (const buffer of buffersOf(node.geometry)) kept.add(buffer)
    }
  })
  const armed = new Set()
  model.traverse(node => {
    const geometry = node.geometry
    if (!geometry?.isBufferGeometry || node.isSkinnedMesh || node.morphTargetInfluences) return
    if (!node.isBatchedMesh) {
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    }
    for (const buffer of buffersOf(geometry)) {
      if (kept.has(buffer) || armed.has(buffer)) continue
      armed.add(buffer)
      buffer.onUpload(function releaseArray() {
        // Batches read the index element size every frame, so keep a typed array in place.
        this.array = new this.array.constructor(0)
        state.released = true
      })
    }
  })
  return state
}

const MATERIAL_KEY_SKIP = new Set(['uuid', 'name', 'version', 'id', '_listeners', 'userData'])
const materialKeys = new WeakMap()

// Two materials with the same program, textures, colours and surface settings are the same draw. CS2 exports often
// clone one authored material per draw, which turns one batch into dozens of identical ones. This key is deliberately
// conservative: unknown objects fall back to their type only, so a field that could affect the shader can never make
// two visibly different materials look identical.
function materialContentKey(material) {
  if (!material || material.isShaderMaterial || material.isRawShaderMaterial || Array.isArray(material)) return null
  const cached = materialKeys.get(material)
  if (cached) return cached
  const parts = [material.type, material.customProgramCacheKey?.() ?? '']
  for (const [name, value] of Object.entries(material)) {
    if (MATERIAL_KEY_SKIP.has(name) || typeof value === 'function') continue
    if (value?.isTexture) parts.push(`${name}:tex:${value.uuid}`)
    else if (value?.isColor) parts.push(`${name}:col:${value.getHexString()}`)
    else if (value?.isVector2 || value?.isVector3 || value?.isVector4 || value?.isMatrix3 || value?.isMatrix4) {
      parts.push(`${name}:${value.toArray().join(',')}`)
    } else if (value === null || ['number', 'string', 'boolean'].includes(typeof value)) parts.push(`${name}:${value}`)
    else if (value?.isMaterial) parts.push(`${name}:material:${value.uuid}`)
  }
  // CS2's authored surface data changes the patched shader; it must take part in identity.
  const vmat = material.userData?.vmat
  if (vmat) parts.push(`vmat:${JSON.stringify(vmat, (key, value) => typeof value === 'function' ? String(value) : value)}`)
  const key = parts.join('|')
  materialKeys.set(material, key)
  return key
}

/** Replaces duplicate static materials with one shared instance so batching can merge their draws. */
export function dedupeStaticMaterials(model) {
  const canonical = new Map()
  let merged = 0
  model.traverse(mesh => {
    if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.isBatchedMesh || Array.isArray(mesh.material)) return
    const material = mesh.material
    // Transparent and masked materials are ordered by the renderer; never collapse those instances.
    if (material.transparent || material.alphaTest > 0) return
    const key = materialContentKey(material)
    if (!key) return
    const first = canonical.get(key)
    if (!first) canonical.set(key, material)
    else if (first !== material) { mesh.material = first; merged++ }
  })
  return { merged, materials: canonical.size }
}

function instanceTransformIsSupported(matrix) {  const [x0, x1, x2, , y0, y1, y2, , z0, z1, z2] = matrix.elements
  const determinant = matrix.determinant()
  if (!Number.isFinite(determinant) || determinant <= 0) return false

  // Three's instanced normal transform supports independent axis scales and
  // rotation. Preserve the source draw for placements with shear or reflection.
  const x = Math.hypot(x0, x1, x2)
  const y = Math.hypot(y0, y1, y2)
  const z = Math.hypot(z0, z1, z2)
  return Math.abs(x0 * y0 + x1 * y1 + x2 * y2) <= NORMAL_TOLERANCE * x * y &&
    Math.abs(x0 * z0 + x1 * z1 + x2 * z2) <= NORMAL_TOLERANCE * x * z &&
    Math.abs(y0 * z0 + y1 * z1 + y2 * z2) <= NORMAL_TOLERANCE * y * z
}

const SKIN_WEIGHT_TOLERANCE = 1e-3

// Exported map props such as pots and crates arrive as SkinnedMesh with one bone that never moves.
// Bake that pose into a plain mesh so the prop can join the static batches instead of skinning every frame.
export function bakeStaticSkins(model) {
  model.updateMatrixWorld(true)
  const skinnedUsers = new Map()
  const candidates = []
  model.traverse(node => {
    if (!node.isSkinnedMesh) return
    skinnedUsers.set(node.geometry, (skinnedUsers.get(node.geometry) ?? 0) + 1)
    if (node.skeleton?.bones.length === 1 && !node.morphTargetInfluences && hasRigidWeights(node.geometry)) candidates.push(node)
  })
  const world = new Matrix4()
  const local = new Matrix4()
  const bakedBones = new Set()
  const bakedUsers = new Map()
  for (const skinned of candidates) {
    const [bone] = skinned.skeleton.bones
    world.multiplyMatrices(skinned.matrixWorld, skinned.bindMatrixInverse)
      .multiply(bone.matrixWorld).multiply(skinned.skeleton.boneInverses[0]).multiply(skinned.bindMatrix)
    const mesh = new Mesh(skinned.geometry, skinned.material)
    for (const key of ['name', 'visible', 'castShadow', 'receiveShadow', 'renderOrder', 'frustumCulled']) mesh[key] = skinned[key]
    mesh.layers.mask = skinned.layers.mask
    mesh.userData = skinned.userData
    const parent = skinned.parent
    local.copy(parent.matrixWorld).invert().multiply(world)
    local.decompose(mesh.position, mesh.quaternion, mesh.scale)
    parent.children[parent.children.indexOf(skinned)] = mesh
    mesh.parent = parent
    skinned.parent = null
    for (const child of [...skinned.children]) mesh.add(child)
    bakedBones.add(bone)
    bakedUsers.set(skinned.geometry, (bakedUsers.get(skinned.geometry) ?? 0) + 1)
  }
  // Drop the skin attributes only when no remaining rig shares the geometry.
  for (const [geometry, count] of bakedUsers) {
    if (skinnedUsers.get(geometry) !== count) continue
    geometry.deleteAttribute('skinIndex')
    geometry.deleteAttribute('skinWeight')
  }
  const liveBones = new Set()
  model.traverse(node => { if (node.isSkinnedMesh) for (const bone of node.skeleton.bones) liveBones.add(bone) })
  for (const bone of bakedBones) {
    let onlyBones = true
    bone.traverse(node => { if (node !== bone && !node.isBone) onlyBones = false })
    if (onlyBones && !liveBones.has(bone)) bone.removeFromParent()
  }
  model.updateMatrixWorld(true)
  return candidates.length
}

function hasRigidWeights(geometry) {
  const weights = geometry.getAttribute('skinWeight')
  const indices = geometry.getAttribute('skinIndex')
  if (!weights || !indices) return false
  for (let i = 0; i < weights.count; i++) {
    let total = 0
    for (let j = 0; j < weights.itemSize; j++) {
      const weight = weights.getComponent(i, j)
      if (weight !== 0 && indices.getComponent(i, j) !== 0) return false
      total += weight
    }
    if (Math.abs(total - 1) > SKIN_WEIGHT_TOLERANCE) return false
  }
  return true
}

export function batchStaticMap(model, { multiDraw = false, materialGroups = false } = {}) {
  const deduped = dedupeStaticMaterials(model)
  const debug = { meshes: 0, valid: 0, keys: new Set(), created: 0, transparent: 0 }
  const batches = new Map()
  const batchBounds = new Map()
  const materialBatches = new Map()
  const overlays = []
  const separatorIds = []
  const detailName = /decal|overlay|poster|mural|stain|graph|paint|floater|sticker/i
  const center = new Vector3()
  const local = new Matrix4()
  model.updateWorldMatrix(true, true)
  const rootInverse = new Matrix4().copy(model.matrixWorld).invert()

  model.traverseVisible(mesh => {
    const sourceKey = multiDraw && materialGroups && mesh.isMesh && !Array.isArray(mesh.material) ? sourceMaterialKey(mesh.material) : null
    if (mesh.isMesh && !Array.isArray(mesh.material)) {
      const material = mesh.material
      // Masked surfaces (murals, foliage) are the ones whose position in the opaque draw order matters. Transparent
      // decals run in a separate pass and must not fragment the opaque batches.
      if (material.alphaTest > 0) separatorIds.push(material.id)
    }
    if (multiDraw && materialGroups && mesh.isMesh) {
      collectOverlayBounds(mesh, overlays)
    }
    if (!mesh.isMesh || mesh === model || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.children.length ||
        mesh.morphTargetInfluences || !mesh.frustumCulled || Array.isArray(mesh.material) ||
        mesh.material.transparent || mesh.material.transmission > 0 ||
        mesh.customDepthMaterial || mesh.customDistanceMaterial ||
        mesh.onBeforeRender !== Object3D.prototype.onBeforeRender ||
        mesh.onAfterRender !== Object3D.prototype.onAfterRender) return

    local.multiplyMatrices(rootInverse, mesh.matrixWorld)
    if (!instanceTransformIsSupported(local)) return
    const geometry = mesh.geometry
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    geometry.boundingBox.getCenter(center).applyMatrix4(mesh.matrixWorld)
    const cell = [center.x, center.y, center.z].map(value => Math.floor(value / CELL_SIZE)).join(',')
    const materialKey = [mesh.material.id, mesh.layers.mask, mesh.renderOrder, mesh.castShadow, mesh.receiveShadow].join(':')
    if (multiDraw) {
      const layout = geometryLayout(geometry)
      // Materials that differ only in their albedo map share a source key; one multi-map batch can vary the map per
      // instance. The NUL separator keeps the key's JSON punctuation out of the layout slice.
      const groupKey = [sourceKey ?? materialKey, Boolean(geometry.index), ...layout].join('\u0001')
      let entries = materialBatches.get(groupKey)
      if (!entries) { entries = []; entries.layout = layout.join(':'); materialBatches.set(groupKey, entries) }
      entries.push(mesh)
      if (materialGroups) {
        debug.meshes += 1
        if (sourceKey) { debug.valid += 1; debug.keys.add(sourceKey) }
      }
    }
    const key = [geometry.id, cell, materialKey].join(':')
    let batch = batches.get(key)
    if (!batch) {
      batch = []
      batches.set(key, batch)
    }
    batch.push(mesh)
  })

  // Split every source-key group at masked / transparent materials so their native draw order survives, and never
  // fold a mesh that shares a depth plane with an authored overlay into a wider batch.
  const overlayBox = new Box3()
  const touchesOverlay = mesh => {
    overlayBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld)
    for (const overlay of overlays) if (overlayBox.intersectsBox(overlay)) return true
    return false
  }
  const drawGroups = []
  for (const meshes of materialBatches.values()) {
    if (meshes.length < 2) continue
    const sorted = meshes.slice().sort((a, b) => a.material.id - b.material.id)
    let segment = [sorted[0]]
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1].material.id, next = sorted[i].material.id
      if (separatorIds.some(id => id > previous && id < next)) { drawGroups.push(segment); segment = [] }
      segment.push(sorted[i])
    }
    if (segment.length) drawGroups.push(segment)
  }
  const safeGroups = []
  for (const segment of drawGroups) {
    // The multi-map shader needs one sampler per albedo; keep every batch within the fragment sampler budget while
    // preserving the native material order.
    let chunk = [], maps = new Set()
    const chunks = []
    for (const mesh of segment) {
      const map = mesh.material.map
      if (maps.size === MAX_ALBEDO_MAPS && !maps.has(map)) { chunks.push(chunk); chunk = []; maps = new Set() }
      maps.add(map); chunk.push(mesh)
    }
    if (chunk.length) chunks.push(chunk)
    for (const part of chunks) {
      let batch = []
      for (const mesh of part) {
        if (touchesOverlay(mesh)) {
          if (batch.length) safeGroups.push(batch)
          safeGroups.push([mesh])
          batch = []
        } else batch.push(mesh)
      }
      if (batch.length) safeGroups.push(batch)
    }
  }
  safeGroups.sort((a, b) => a[0].material.id - b[0].material.id)
  let batchGeometryBytes = 0
  for (const entries of safeGroups) {
    if (entries.length < 2) continue
    const geometries = new Set(entries.map(mesh => mesh.geometry))
    let vertices = 0
    let indices = 0
    let bytes = 0
    for (const geometry of geometries) {
      vertices += geometry.getAttribute('position').count
      indices += geometry.index?.count ?? 0
      for (const attribute of Object.values(geometry.attributes)) {
        const array = attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array
        bytes += attribute.count * attribute.itemSize * array.BYTES_PER_ELEMENT
      }
    }
    // Batching copies position/UV/normal/index buffers; the sources are dropped once every
    // mesh using them has joined a batch. Meshes beyond the guard still instance spatially.
    bytes += indices * 4
    if (batchGeometryBytes + bytes > MAX_BATCH_GEOMETRY_BYTES) continue
    batchGeometryBytes += bytes
    const group = materialGroups ? multiMapMaterial(entries) : null
    const mesh = new BatchedMesh(entries.length, vertices, indices, group?.material ?? entries[0].material)
    mesh.sortObjects = false
    const ids = new Map(Array.from(geometries, geometry => [geometry, mesh.addGeometry(geometry)]))
    for (const source of entries) {
      const instance = mesh.addInstance(ids.get(source.geometry))
      mesh.setMatrixAt(instance, local.multiplyMatrices(rootInverse, source.matrixWorld))
      group?.setSource(mesh, instance, source)
    }
    mesh.computeBoundingSphere()
    installBatch(model, mesh, entries, batchBounds)
    debug.created += 1
  }

  for (const entries of batches.values()) {
    const remaining = entries.filter(mesh => mesh.parent)
    if (remaining.length < 2) continue
    const first = remaining[0]
    const mesh = new InstancedMesh(first.geometry, first.material, remaining.length)
    for (const [index, source] of remaining.entries()) mesh.setMatrixAt(index, local.multiplyMatrices(rootInverse, source.matrixWorld))
    mesh.computeBoundingSphere()
    installBatch(model, mesh, remaining, batchBounds)
  }

  // Transparent decals cannot join the opaque batches. One material/cell can still share a sorted BatchedMesh; this
  // removes the per-decal draw calls without changing the authored material.
  const detailBatches = []
  const transparentGroups = new Map()
  model.traverseVisible(mesh => {
    const material = Array.isArray(mesh.material) ? null : mesh.material
    if (!mesh.isMesh || !material?.transparent || material.transmission > 0 ||
        !detailName.test(material.name || '') || mesh.children.length || !mesh.frustumCulled ||
        mesh.isInstancedMesh || mesh.isBatchedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences ||
        mesh.customDepthMaterial || mesh.customDistanceMaterial ||
        mesh.onBeforeRender !== Object3D.prototype.onBeforeRender ||
        mesh.onAfterRender !== Object3D.prototype.onAfterRender) return
    const geometry = mesh.geometry
    if (!plainStaticGeometry(geometry)) return
    const instanceMatrix = local.multiplyMatrices(rootInverse, mesh.matrixWorld)
    if (!instanceTransformIsSupported(instanceMatrix)) return
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    geometry.boundingBox.getCenter(center).applyMatrix4(mesh.matrixWorld)
    const cell = [center.x, center.y, center.z].map(value => Math.floor(value / CELL_SIZE)).join(',')
    const key = [material.id, cell, Boolean(geometry.index), ...geometryLayout(geometry)].join('\u0001')
    let entries = transparentGroups.get(key)
    if (!entries) transparentGroups.set(key, entries = [])
    entries.push(mesh)
  })
  for (const entries of transparentGroups.values()) {
    if (entries.length < 2) continue
    const geometries = new Set(entries.map(mesh => mesh.geometry))
    let vertices = 0, indices = 0, bytes = 0
    for (const geometry of geometries) {
      vertices += geometry.getAttribute('position').count
      indices += geometry.index?.count ?? 0
      for (const attribute of Object.values(geometry.attributes)) {
        const array = attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array
        bytes += attribute.count * attribute.itemSize * array.BYTES_PER_ELEMENT
      }
    }
    bytes += indices * 4
    if (batchGeometryBytes + bytes > MAX_BATCH_GEOMETRY_BYTES) continue
    batchGeometryBytes += bytes
    const mesh = new BatchedMesh(entries.length, vertices, indices, entries[0].material)
    mesh.sortObjects = true
    const ids = new Map(Array.from(geometries, geometry => [geometry, mesh.addGeometry(geometry)]))
    for (const source of entries) {
      const instance = mesh.addInstance(ids.get(source.geometry))
      mesh.setMatrixAt(instance, local.multiplyMatrices(rootInverse, source.matrixWorld))
    }
    mesh.computeBoundingSphere()
    installBatch(model, mesh, entries, batchBounds)
    detailBatches.push(mesh)
    debug.transparent += 1
  }

  // The prepared map stays at this world transform for the entire session.
  // Bake the new instance batches before disabling updates on the scenery.
  model.updateWorldMatrix(true, true, true)
  model.traverse(node => {
    node.matrixAutoUpdate = false
    node.matrixWorldAutoUpdate = false
  })
  // A single material batch can span the entire map. Three still binds its shader and
  // uploads the draw list even when no individual part is in the shot. Test the original
  // boxes first, before the geometry sources are released. Only static leaf meshes qualify.
  const details = []
  model.traverseVisible(mesh => {
    if (!mesh.isMesh || mesh.children.length || !mesh.frustumCulled || mesh.isInstancedMesh ||
        mesh.isBatchedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences) return
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    batchBounds.set(mesh, [worldBox(mesh)])
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!material?.transparent || !detailName.test(material.name || '')) return
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
    const sphere = mesh.geometry.boundingSphere
    details.push({ mesh, center: sphere.center.clone().applyMatrix4(mesh.matrixWorld),
      radius: sphere.radius * mesh.matrixWorld.getMaxScaleOnAxis() })
  })
  for (const batch of detailBatches) {
    if (!batch.boundingSphere) continue
    details.push({ mesh: batch, center: batch.boundingSphere.center.clone().applyMatrix4(batch.matrixWorld),
      radius: batch.boundingSphere.radius * batch.matrixWorld.getMaxScaleOnAxis() })
  }
  const hidden = []
  return {
    deduped,
    debug: { meshes: debug.meshes, valid: debug.valid, uniqueKeys: debug.keys.size, created: debug.created, transparent: debug.transparent, groups: materialBatches.size, overlays: overlays.length },
    cull(frustum, camera, detailLimit = Infinity) {
      for (const [mesh, boxes] of batchBounds) {
        if (!mesh.visible || !mesh.frustumCulled) continue
        let visible = false
        for (const box of boxes) {
          if (frustum.intersectsBox(box)) { visible = true; break }
        }
        if (!visible) {
          hidden.push(mesh)
          mesh.visible = false
        }
      }
      // Decals are tiny at distance; skipping far ones removes state changes without touching nearby detail.
      if (Number.isFinite(detailLimit) && camera) {
        for (const detail of details) {
          if (!detail.mesh.visible) continue
          if (detail.center.distanceTo(camera) - detail.radius > detailLimit) {
            hidden.push(detail.mesh)
            detail.mesh.visible = false
          }
        }
      }
    },
    restore() {
      for (const mesh of hidden) mesh.visible = true
      hidden.length = 0
    },
  }
}

function worldBox(mesh) {
  // Give the GPU's float32 instance transform a small margin at the frustum edge.
  return mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld).expandByScalar(0.01)
}

function installBatch(model, mesh, sources, batchBounds) {
  batchBounds.set(mesh, sources.map(worldBox))
  const first = sources[0]
  mesh.name = first.name ? `${first.name} (batch)` : 'Static batch'
  mesh.layers.mask = first.layers.mask
  mesh.renderOrder = first.renderOrder
  mesh.castShadow = first.castShadow
  mesh.receiveShadow = first.receiveShadow
  model.add(mesh)
  for (const source of sources) {
    let parent = source.parent
    source.removeFromParent()
    while (parent !== model && parent.isGroup && parent.children.length === 0) {
      const empty = parent
      parent = empty.parent
      empty.removeFromParent()
    }
  }
}

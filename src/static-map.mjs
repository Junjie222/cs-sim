import { BatchedMesh, BufferAttribute, InstancedMesh, Matrix4, Mesh, Object3D, Vector3 } from 'three'
import { collectOverlayBounds, multiMapMaterial, orderedMapGroups } from './static-map-materials.mjs'

const CELL_SIZE = 16
// A guard against a malformed pack, not a budget: the supplied maps batch 45-170 MiB in total,
// and the page gives that memory back once the renderer has uploaded it (see below).
const MAX_BATCH_GEOMETRY_BYTES = 384 * 1024 ** 2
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

function instanceTransformIsSupported(matrix) {
  const [x0, x1, x2, , y0, y1, y2, , z0, z1, z2] = matrix.elements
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
  const batches = new Map()
  const batchBounds = new Map()
  const materialBatches = new Map()
  const nativeUses = new Map()
  const overlays = []
  const center = new Vector3()
  const local = new Matrix4()
  model.updateWorldMatrix(true, true)
  const rootInverse = new Matrix4().copy(model.matrixWorld).invert()

  model.traverseVisible(mesh => {
    if (multiDraw && materialGroups && mesh.isMesh) {
      collectOverlayBounds(mesh, overlays)
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!material.transparent) nativeUses.set(material, (nativeUses.get(material) ?? 0) + 1)
      }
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
      const layout = Object.entries(geometry.attributes).sort(([a], [b]) => a.localeCompare(b)).map(([name, attribute]) =>
        `${name}:${attribute.array.constructor.name}:${attribute.itemSize}:${attribute.normalized}:${attribute.gpuType ?? ''}`)
      const groupKey = [materialKey, Boolean(geometry.index), ...layout].join(':')
      if (!materialBatches.has(groupKey)) materialBatches.set(groupKey, [])
      materialBatches.get(groupKey).push(mesh)
    }
    const key = [geometry.id, cell, materialKey].join(':')
    let batch = batches.get(key)
    if (!batch) {
      batch = []
      batches.set(key, batch)
    }
    batch.push(mesh)
  })

  const drawGroups = materialGroups ? orderedMapGroups(materialBatches, nativeUses, overlays) : materialBatches.values()
  let batchGeometryBytes = 0
  for (const entries of drawGroups) {
    if (entries.length < 2) continue
    const geometries = new Set(entries.map(mesh => mesh.geometry))
    // Small same-material groups can share a draw, while identical copies can
    // still use the spatial instancing path below.
    if (entries.length < 4 && (geometries.size === 1 ||
        entries.some(source => source.material !== entries[0].material))) continue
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
  model.traverseVisible(mesh => {
    if (!mesh.isMesh || mesh.children.length || !mesh.frustumCulled || mesh.isInstancedMesh ||
        mesh.isBatchedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences || !mesh.geometry.boundingBox) return
    batchBounds.set(mesh, [worldBox(mesh)])
  })
  const hidden = []
  return {
    cull(frustum) {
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

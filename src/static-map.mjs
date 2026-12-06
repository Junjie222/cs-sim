import { BatchedMesh, InstancedMesh, Matrix4, Mesh, Object3D, Vector3 } from 'three'
import { collectOverlayBounds, multiMapMaterial, orderedMapGroups } from './static-map-materials.mjs'

const CELL_SIZE = 16
const MAX_BATCH_GEOMETRY_BYTES = 40 * 1024 ** 2
const NORMAL_TOLERANCE = 1e-6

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
    // Batching copies position/UV/normal/index buffers. Keep that temporary copy bounded;
    // meshes beyond the cap still share unchanged geometry through spatial instancing.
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
    installBatch(model, mesh, entries)
  }

  for (const entries of batches.values()) {
    const remaining = entries.filter(mesh => mesh.parent)
    if (remaining.length < 2) continue
    const first = remaining[0]
    const mesh = new InstancedMesh(first.geometry, first.material, remaining.length)
    for (const [index, source] of remaining.entries()) mesh.setMatrixAt(index, local.multiplyMatrices(rootInverse, source.matrixWorld))
    mesh.computeBoundingSphere()
    installBatch(model, mesh, remaining)
  }

  // The prepared map stays at this world transform for the entire session.
  // Bake the new instance batches before disabling updates on the scenery.
  model.updateWorldMatrix(true, true, true)
  model.traverse(node => {
    node.matrixAutoUpdate = false
    node.matrixWorldAutoUpdate = false
  })
}

function installBatch(model, mesh, sources) {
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

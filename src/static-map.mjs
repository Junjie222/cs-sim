import { BatchedMesh, Box3, BufferAttribute, BufferGeometry, InstancedMesh, Matrix3, Matrix4, Mesh, Object3D, Vector3 } from 'three'
import { csEffectSettings } from './cs-effects.mjs'
import { csSurfaceFeatures } from './cs-surface.mjs'
import { mergedPieces } from './map-breakables.mjs'
import { createOcclusionCuller, frustumContainsBox } from './occlusion-culler.mjs'
import { collectOverlayBounds, multiMapMaterial, sourceMaterialKey } from './static-map-materials.mjs'

const CELL_SIZE = 24
const DETAIL_CELL_SIZE = 32
const MERGE_CELL_XZ = 44
const MERGE_CELL_Y = 12
// A material with fewer triangles than this merges map-wide instead of per cell. The draw call costs far more CPU
// (~25 µs) than the GPU spends on its few triangles, and the merged mesh is still skipped when none of its parts is
// in view; it only loses occlusion culling. Train and Nuke carry hundreds of such materials spread over many cells.
const SMALL_MERGE_INDICES = 15000
// Batches with more source boxes than this test them in spatial groups (see groupBoxes).
const BOX_GROUP_MIN = 16
// A guard against a malformed pack, not a budget: the supplied maps batch 45-170 MiB in total,
// and the page gives that memory back once the renderer has uploaded it (see below).
const MAX_BATCH_GEOMETRY_BYTES = 384 * 1024 ** 2
// WebGL2 guarantees 16 fragment samplers; leave room for the map, normal/roughness/AO and the shadow bindings.
const MAX_ALBEDO_MAPS = 8
const NORMAL_TOLERANCE = 1e-6
const SPARSE_VERTEX_USE = 0.9

function plainStaticGeometry(geometry, { allowInterleaved = false } = {}) {
  const position = geometry.getAttribute('position')
  if (!geometry.index || !position || (!allowInterleaved && position.isInterleavedBufferAttribute) || geometry.groups.length ||
      geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity ||
      Object.keys(geometry.morphAttributes).length) return false
  return Object.values(geometry.attributes).every(attribute =>
    (allowInterleaved || !attribute.isInterleavedBufferAttribute) && attribute.count === position.count)
}

function attrBufferInfo(attribute) {
  if (attribute.isInterleavedBufferAttribute) {
    return { array: attribute.data.array, stride: attribute.data.stride, offset: attribute.offset }
  }
  return { array: attribute.array, stride: attribute.itemSize, offset: 0 }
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
    if (excluded.has(geometry) || !plainStaticGeometry(geometry, { allowInterleaved: true })) continue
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
      const { array: srcArray, stride, offset } = attrBufferInfo(source)
      const values = new srcArray.constructor(used * itemSize)
      for (let vertex = 0; vertex < used; vertex++) {
        const from = order[vertex] * stride + offset
        const to = vertex * itemSize
        for (let component = 0; component < itemSize; component++) {
          values[to + component] = srcArray[from + component]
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
      if (kept.has(buffer) || armed.has(buffer) || geometry.userData.keepIndex && buffer === geometry.index) continue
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
const materialTintlessKeys = new WeakMap()

// Two materials with the same program, textures, colours and surface settings are the same draw. CS2 exports often
// clone one authored material per draw, which turns one batch into dozens of identical ones. This key is deliberately
// conservative: unknown objects fall back to their type only, so a field that could affect the shader can never make
// two visibly different materials look identical.
function materialContentKey(material, { ignoreColor = false } = {}) {
  if (!material || material.isShaderMaterial || material.isRawShaderMaterial || Array.isArray(material)) return null
  const cache = ignoreColor ? materialTintlessKeys : materialKeys
  const cached = cache.get(material)
  if (cached) return cached
  const parts = [material.type, material.customProgramCacheKey?.() ?? '']
  for (const [name, value] of Object.entries(material)) {
    if (MATERIAL_KEY_SKIP.has(name) || typeof value === 'function') continue
    if (ignoreColor && name === 'color') continue
    if (value?.isTexture) parts.push(`${name}:tex:${value.uuid}`)
    else if (value?.isColor) parts.push(`${name}:col:${value.getHexString()}`)
    else if (value?.isVector2 || value?.isVector3 || value?.isVector4 || value?.isMatrix3 || value?.isMatrix4) {
      parts.push(`${name}:${value.toArray().join(',')}`)
    } else if (value === null || ['number', 'string', 'boolean'].includes(typeof value)) parts.push(`${name}:${value}`)
    else if (value?.isMaterial) parts.push(`${name}:material:${value.uuid}`)
  }
  // Only the vmat fields that still affect shaders after static batching (patchCsSurface / patchCsEffectCard)
  // belong in material identity. Authoring metadata like vmat.Name, unused TextureParams, or already-baked UV
  // transforms split identical CS2 surfaces into hundreds of duplicate draw calls (e.g. Train 1,151 -> ~392).
  const vmat = material.userData?.vmat
  if (vmat) {
    const shader = typeof vmat.ShaderName === 'string' ? vmat.ShaderName.replace(/\.vfx$/, '') : ''
    if (shader) {
      const features = csSurfaceFeatures(material, null)
      const effect = csEffectSettings(material)
      parts.push(`vmat:${shader}:${features ? JSON.stringify(features) : ''}:${effect ? JSON.stringify(effect) : ''}`)
    } else {
      parts.push(`vmat:${JSON.stringify(vmat, (key, value) => typeof value === 'function' ? String(value) : value)}`)
    }
  }
  // CS:GO glass (cs-windows.mjs): the same picture may mirror another place.
  if (material.userData?.csWindow) parts.push(`window:${material.userData.csWindow}`)
  const key = parts.join('|')
  cache.set(material, key)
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

function mergeStaticGroup(entries, rootInverse, tintFoldCache = null) {
  const firstGeo = entries[0].geometry
  const attrNames = Object.keys(firstGeo.attributes)
  const indexed = Boolean(firstGeo.index)
  let totalVerts = 0
  let totalIndices = 0
  const firstColor = entries[0].material?.color
  let needsTintFold = false
  for (let e = 0; e < entries.length; e += 1) {
    const geo = entries[e].geometry
    if (Boolean(geo.index) !== indexed ||
        geo.drawRange.start !== 0 || geo.drawRange.count !== Infinity) return null
    const pos = geo.getAttribute('position')
    if (!pos) return null
    for (let a = 0; a < attrNames.length; a += 1) {
      const attr = geo.getAttribute(attrNames[a])
      if (!attr || attr.count !== pos.count) return null
    }
    const c = entries[e].material?.color
    if (firstColor && c && (c.r !== firstColor.r || c.g !== firstColor.g || c.b !== firstColor.b)) {
      needsTintFold = true
    }
    totalVerts += pos.count
    if (indexed) totalIndices += geo.index.count
  }

  const merged = new BufferGeometry()
  const outArrays = new Map()
  const existingColorAttr = firstGeo.getAttribute('color')
  const colorItemSize = existingColorAttr ? existingColorAttr.itemSize : 3
  for (let a = 0; a < attrNames.length; a += 1) {
    const name = attrNames[a]
    if (needsTintFold && name === 'color') continue
    const sample = firstGeo.getAttribute(name)
    const transformedVec = name === 'position' || name === 'normal' || name === 'tangent'
    const ArrayCtor = transformedVec ? Float32Array : attrBufferInfo(sample).array.constructor
    const dst = new ArrayCtor(totalVerts * sample.itemSize)
    outArrays.set(name, {
      dst,
      itemSize: sample.itemSize,
      normalized: transformedVec ? false : sample.normalized,
      gpuType: transformedVec ? undefined : sample.gpuType,
    })
  }
  const foldedColors = needsTintFold ? new Float32Array(totalVerts * colorItemSize) : null
  const outIndex = indexed ? new (totalVerts > 65535 ? Uint32Array : Uint16Array)(totalIndices) : null

  const local = new Matrix4()
  const normalMat = new Matrix3()
  const vec = new Vector3()
  let vertOffset = 0
  let indexOffset = 0
  for (let e = 0; e < entries.length; e += 1) {
    const source = entries[e]
    const geo = source.geometry
    const count = geo.getAttribute('position').count
    local.multiplyMatrices(rootInverse, source.matrixWorld)
    normalMat.getNormalMatrix(local)
    const me = local.elements
    const identity =
      me[0] === 1 && me[1] === 0 && me[2] === 0 && me[3] === 0 &&
      me[4] === 0 && me[5] === 1 && me[6] === 0 && me[7] === 0 &&
      me[8] === 0 && me[9] === 0 && me[10] === 1 && me[11] === 0 &&
      me[12] === 0 && me[13] === 0 && me[14] === 0 && me[15] === 1

    const m0 = me[0], m1 = me[1], m2 = me[2]
    const m4 = me[4], m5 = me[5], m6 = me[6]
    const m8 = me[8], m9 = me[9], m10 = me[10]
    const m12 = me[12], m13 = me[13], m14 = me[14]
    const ne = normalMat.elements
    const n0 = ne[0], n1 = ne[1], n2 = ne[2]
    const n3 = ne[3], n4 = ne[4], n5 = ne[5]
    const n6 = ne[6], n7 = ne[7], n8 = ne[8]

    for (let a = 0; a < attrNames.length; a += 1) {
      const name = attrNames[a]
      if (needsTintFold && name === 'color') continue
      const src = geo.getAttribute(name)
      const { dst, itemSize } = outArrays.get(name)
      const base = vertOffset * itemSize
      const { array: sa, stride, offset } = attrBufferInfo(src)
      const contiguous = !src.isInterleavedBufferAttribute && !src.normalized
      if (name === 'position') {
        if (identity && contiguous && sa instanceof Float32Array) {
          dst.set(sa, base)
        } else if (!src.normalized && !identity) {
          for (let i = 0; i < count; i += 1) {
            const si = i * stride + offset
            const vx = sa[si], vy = sa[si + 1], vz = sa[si + 2]
            const di = base + i * 3
            dst[di] = m0 * vx + m4 * vy + m8 * vz + m12
            dst[di + 1] = m1 * vx + m5 * vy + m9 * vz + m13
            dst[di + 2] = m2 * vx + m6 * vy + m10 * vz + m14
          }
        } else {
          for (let i = 0; i < count; i += 1) {
            const j = i * 3
            if (src.normalized) vec.set(src.getX(i), src.getY(i), src.getZ(i))
            else {
              const si = i * stride + offset
              vec.set(sa[si], sa[si + 1], sa[si + 2])
            }
            if (!identity) vec.applyMatrix4(local)
            dst[base + j] = vec.x
            dst[base + j + 1] = vec.y
            dst[base + j + 2] = vec.z
          }
        }
      } else if (name === 'normal') {
        if (identity && contiguous && sa instanceof Float32Array) {
          dst.set(sa, base)
        } else if (!src.normalized && !identity) {
          for (let i = 0; i < count; i += 1) {
            const si = i * stride + offset
            const vx = sa[si], vy = sa[si + 1], vz = sa[si + 2]
            const nx = n0 * vx + n3 * vy + n6 * vz
            const ny = n1 * vx + n4 * vy + n7 * vz
            const nz = n2 * vx + n5 * vy + n8 * vz
            const len = Math.hypot(nx, ny, nz) || 1
            const inv = 1 / len
            const di = base + i * 3
            dst[di] = nx * inv
            dst[di + 1] = ny * inv
            dst[di + 2] = nz * inv
          }
        } else {
          for (let i = 0; i < count; i += 1) {
            const j = i * 3
            if (src.normalized) vec.set(src.getX(i), src.getY(i), src.getZ(i))
            else {
              const si = i * stride + offset
              vec.set(sa[si], sa[si + 1], sa[si + 2])
            }
            if (!identity) vec.applyMatrix3(normalMat).normalize()
            dst[base + j] = vec.x
            dst[base + j + 1] = vec.y
            dst[base + j + 2] = vec.z
          }
        }
      } else if (name === 'tangent') {
        if (identity && contiguous && sa instanceof Float32Array) {
          dst.set(sa, base)
        } else if (!src.normalized && !identity) {
          for (let i = 0; i < count; i += 1) {
            const si = i * stride + offset
            const vx = sa[si], vy = sa[si + 1], vz = sa[si + 2]
            const tx = m0 * vx + m4 * vy + m8 * vz
            const ty = m1 * vx + m5 * vy + m9 * vz
            const tz = m2 * vx + m6 * vy + m10 * vz
            const inv = 1 / (Math.hypot(tx, ty, tz) || 1)
            const di = base + i * itemSize
            dst[di] = tx * inv
            dst[di + 1] = ty * inv
            dst[di + 2] = tz * inv
            if (itemSize === 4) dst[di + 3] = sa[si + 3]
          }
        } else {
          for (let i = 0; i < count; i += 1) {
            const j = i * itemSize
            if (src.normalized) {
              vec.set(src.getX(i), src.getY(i), src.getZ(i))
              if (!identity) vec.transformDirection(local)
              dst[base + j] = vec.x
              dst[base + j + 1] = vec.y
              dst[base + j + 2] = vec.z
              if (itemSize === 4) dst[base + j + 3] = src.getW(i)
            } else {
              const si = i * stride + offset
              vec.set(sa[si], sa[si + 1], sa[si + 2])
              if (!identity) vec.transformDirection(local)
              dst[base + j] = vec.x
              dst[base + j + 1] = vec.y
              dst[base + j + 2] = vec.z
              if (itemSize === 4) dst[base + j + 3] = sa[si + 3]
            }
          }
        }
      } else if (!src.isInterleavedBufferAttribute) {
        dst.set(sa, base)
      } else {
        for (let i = 0; i < count; i += 1) {
          const si = i * stride + offset
          const di = base + i * itemSize
          for (let c = 0; c < itemSize; c += 1) dst[di + c] = sa[si + c]
        }
      }
    }
    if (foldedColors) {
      const matColor = source.material?.color
      const cr = matColor ? matColor.r : 1
      const cg = matColor ? matColor.g : 1
      const cb = matColor ? matColor.b : 1
      const srcCol = source.material.vertexColors && geo.getAttribute('color')
      const base = vertOffset * colorItemSize
      if (srcCol) {
        for (let i = 0; i < count; i += 1) {
          const di = base + i * colorItemSize
          foldedColors[di] = srcCol.getX(i) * cr
          foldedColors[di + 1] = srcCol.getY(i) * cg
          foldedColors[di + 2] = srcCol.getZ(i) * cb
          if (colorItemSize === 4) foldedColors[di + 3] = srcCol.getW(i)
        }
      } else {
        for (let i = 0; i < count; i += 1) {
          const di = base + i * colorItemSize
          foldedColors[di] = cr
          foldedColors[di + 1] = cg
          foldedColors[di + 2] = cb
          if (colorItemSize === 4) foldedColors[di + 3] = 1
        }
      }
    }
    if (indexed) {
      const si = geo.index.array
      for (let i = 0; i < si.length; i += 1) outIndex[indexOffset + i] = si[i] + vertOffset
      indexOffset += si.length
    }
    vertOffset += count
  }

  for (const [name, { dst, itemSize, normalized, gpuType }] of outArrays) {
    const attr = new BufferAttribute(dst, itemSize, normalized)
    if (gpuType !== undefined) attr.gpuType = gpuType
    merged.setAttribute(name, attr)
  }
  if (foldedColors) merged.setAttribute('color', new BufferAttribute(foldedColors, colorItemSize, false))
  if (outIndex) merged.setIndex(new BufferAttribute(outIndex, 1))
  merged.computeBoundingBox()
  merged.computeBoundingSphere()

  let material = entries[0].material
  if (needsTintFold) {
    const tintKey = materialContentKey(material, { ignoreColor: true })
    let shared = tintFoldCache?.get(tintKey)
    if (!shared) {
      shared = material.clone()
      // Preserve custom onBeforeCompile / userData patches (baked lightmap, CS2 surface uniforms)
      // because Three's Material.clone() drops onBeforeCompile and shallow-copies userData.
      shared.onBeforeCompile = material.onBeforeCompile
      shared.customProgramCacheKey = material.customProgramCacheKey
      shared.userData = { ...material.userData }
      shared.color?.setRGB(1, 1, 1)
      shared.vertexColors = true
      tintFoldCache?.set(tintKey, shared)
    }
    material = shared
  }
  const mesh = new Mesh(merged, material)
  mesh.userData.staticMerged = true
  return mesh
}

// `extra` joins scenery that is not in the model to the same culling (map-batches.mjs): { entries, onCulled(camera),
// onRestored(), dispose() }.
export function batchStaticMap(model, { multiDraw = false, materialGroups = false, mergeStatic = false, extra = null } = {}) {
  const deduped = dedupeStaticMaterials(model)
  const debug = { meshes: 0, valid: 0, keys: new Set(), created: 0, merged: 0, transparent: 0 }
  const batches = new Map()
  const batchBounds = new Map()
  const materialBatches = new Map()
  // What shows and hides the breakable props inside merged meshes (map-breakables.mjs).
  const pieces = []
  const overlays = []
  const separatorIds = []
  const detailName = /decal|overlay|poster|mural|stain|graph|paint|floater|sticker/i
  // Decals/overlays are batched per cell AND distance-culled past 32m.
  const isDetailMaterial = material => Boolean(material?.transparent) && (
    detailName.test(material.name || '') ||
    /csgo_static_overlay/i.test(material.userData?.vmat?.ShaderName || '') ||
    /parking|arrow|stripe|scuff|logo|caustic|decal|sign|grime|dirt/i.test(material.name || '')
  )
  // Static glass/windows batch per cell to remove redundant draw calls, but never distance-cull. So does whatever else a
  // CS:GO map blends (plants, puddles, fences): it comes as one mesh per prop.
  const isGlassMaterial = material => Boolean(material?.transparent) && (
    material.userData?.vmat?.Source1 === 1 ||
    /csgo_glass/i.test(material.userData?.vmat?.ShaderName || '') ||
    /glass|window/i.test(material.name || '')
  )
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
    if (multiDraw || mergeStatic) {
      const layout = geometryLayout(geometry)
      // When merging static geometry, fold materials that differ only by baseColorFactor tint into one
      // shared material with per-vertex colors (cuts Nuke's 521 materials down to ~269 with zero shader cost).
      const tintless = mergeStatic && !materialGroups && !mesh.material.alphaTest && mesh.material.color?.isColor
        ? materialContentKey(mesh.material, { ignoreColor: true })
        : null
      const baseKey = sourceKey ?? (tintless
        ? `${tintless}:${mesh.layers.mask}:${mesh.renderOrder}:${mesh.castShadow}:${mesh.receiveShadow}`
        : materialKey)
      // Materials that differ only in their albedo map share a source key; one multi-map batch can vary the map per
      // instance. The NUL separator keeps the key's JSON punctuation out of the layout slice.
      const groupKey = [baseKey, Boolean(geometry.index), ...layout].join('\u0001')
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
      if (materialGroups && separatorIds.some(id => id > previous && id < next)) { drawGroups.push(segment); segment = [] }
      segment.push(sorted[i])
    }
    if (segment.length) drawGroups.push(segment)
  }
  const safeGroups = []
  const groupSpanBox = new Box3()
  const groupSpanSize = new Vector3()
  const memberBox = new Box3()
  const memberCenter = new Vector3()
  for (const segment of drawGroups) {
    // When merging single-material static geometry, keep compact materials as one single draw call,
    // and split map-spanning materials into room/floor-sized spatial cells so occlusion culling
    // can discard hidden rooms and lower floors without fragmenting local surfaces. Low-poly materials stay whole.
    if (mergeStatic && !materialGroups) {
      groupSpanBox.makeEmpty()
      let segmentIndices = 0
      for (let i = 0; i < segment.length; i += 1) {
        memberBox.copy(segment[i].geometry.boundingBox).applyMatrix4(segment[i].matrixWorld)
        groupSpanBox.union(memberBox)
        segmentIndices += segment[i].geometry.index?.count ?? segment[i].geometry.getAttribute('position').count
      }
      groupSpanBox.getSize(groupSpanSize)
      const spansCells = groupSpanSize.x > MERGE_CELL_XZ || groupSpanSize.z > MERGE_CELL_XZ || groupSpanSize.y > MERGE_CELL_Y
      if (spansCells && segmentIndices >= SMALL_MERGE_INDICES) {
        const byCell = new Map()
        for (let i = 0; i < segment.length; i += 1) {
          const mesh = segment[i]
          mesh.geometry.boundingBox.getCenter(memberCenter).applyMatrix4(mesh.matrixWorld)
          const cellKey = `${Math.floor(memberCenter.x / MERGE_CELL_XZ)},${Math.floor(memberCenter.y / MERGE_CELL_Y)},${Math.floor(memberCenter.z / MERGE_CELL_XZ)}`
          let bucket = byCell.get(cellKey)
          if (!bucket) byCell.set(cellKey, bucket = [])
          bucket.push(mesh)
        }
        for (const bucket of foldSingletonBuckets([...byCell.values()], MERGE_CELL_XZ * 1.5)) safeGroups.push(bucket)
      } else {
        safeGroups.push(segment)
      }
      continue
    }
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
  const tintFoldCache = new Map()
  for (const entries of safeGroups) {
    if (entries.length < 2) continue
    const geometries = new Set(entries.map(mesh => mesh.geometry))
    let uniqueBytes = 0
    let vertices = 0
    let indices = 0
    for (const geometry of geometries) {
      vertices += geometry.getAttribute('position').count
      indices += geometry.index?.count ?? 0
      for (const attribute of Object.values(geometry.attributes)) {
        const array = attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array
        uniqueBytes += attribute.count * attribute.itemSize * array.BYTES_PER_ELEMENT
      }
    }
    uniqueBytes += indices * 4
    // Static single-material map geometry is far faster as one plain merged Mesh than a BatchedMesh:
    // zero per-frame perObjectFrustumCulled JS work, zero batching texture binds/fetches, and one native DrawIndexed.
    if (mergeStatic && !materialGroups) {
      let mergedVerts = 0
      let mergedIndices = 0
      let mergedBytes = 0
      for (const source of entries) {
        const geo = source.geometry
        mergedVerts += geo.getAttribute('position').count
        mergedIndices += geo.index?.count ?? 0
        for (const attribute of Object.values(geo.attributes)) {
          const array = attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array
          mergedBytes += attribute.count * attribute.itemSize * array.BYTES_PER_ELEMENT
        }
      }
      mergedBytes += mergedIndices * (mergedVerts > 65535 ? 4 : 2)
      // Leave heavily instanced high-poly props to InstancedMesh so VRAM stays compact.
      const blowsUpMemory = mergedBytes > uniqueBytes * 2 && mergedBytes > 2 * 1024 * 1024
      if (!blowsUpMemory && batchGeometryBytes + mergedBytes <= MAX_BATCH_GEOMETRY_BYTES) {
        const merged = mergeStaticGroup(entries, rootInverse, tintFoldCache)
        if (merged) {
          batchGeometryBytes += mergedBytes
          pieces.push(...mergedPieces(merged, entries))
          installBatch(model, merged, entries, batchBounds)
          debug.merged += 1
          continue
        }
      }
      // A BatchedMesh fallback has one material and cannot restore per-source tints.
      if (blowsUpMemory || entries.some(mesh => mesh.material !== entries[0].material)) continue
    }
    // Only a merged mesh can lose a breakable again; elsewhere it stays a mesh of its own.
    if (!multiDraw || entries.some(mesh => mesh.userData.mapProp)) continue
    if (batchGeometryBytes + uniqueBytes > MAX_BATCH_GEOMETRY_BYTES) continue
    batchGeometryBytes += uniqueBytes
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
    const remaining = entries.filter(mesh => mesh.parent && !mesh.userData.mapProp)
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
    const batchableTrans = isDetailMaterial(material) || (mergeStatic && isGlassMaterial(material))
    if (!mesh.isMesh || !batchableTrans || material.transmission > 0 ||
        mesh.children.length || !mesh.frustumCulled ||
        mesh.isInstancedMesh || mesh.isBatchedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences ||
        mesh.customDepthMaterial || mesh.customDistanceMaterial ||
        mesh.onBeforeRender !== Object3D.prototype.onBeforeRender ||
        mesh.onAfterRender !== Object3D.prototype.onAfterRender) return
    const geometry = mesh.geometry
    if (!plainStaticGeometry(geometry, { allowInterleaved: mergeStatic })) return
    const instanceMatrix = local.multiplyMatrices(rootInverse, mesh.matrixWorld)
    if (!instanceTransformIsSupported(instanceMatrix)) return
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    geometry.boundingBox.getCenter(center).applyMatrix4(mesh.matrixWorld)
    const cell = [center.x, center.y, center.z].map(value => Math.floor(value / DETAIL_CELL_SIZE)).join(',')
    const detailKey = mergeStatic && material.color?.isColor
      ? materialContentKey(material, { ignoreColor: true }) ?? material.id
      : material.id
    const key = cell + '\u0002' + [detailKey, mesh.layers.mask, mesh.renderOrder, mesh.castShadow, mesh.receiveShadow,
      Boolean(geometry.index), ...geometryLayout(geometry)].join('\u0001')
    let entries = transparentGroups.get(key)
    if (!entries) transparentGroups.set(key, entries = [])
    entries.push(mesh)
  })
  // A lone decal in its cell still costs a draw; join it to the nearest same-material cell close by.
  const transparentByKey = new Map()
  for (const [key, entries] of transparentGroups) {
    const base = key.slice(key.indexOf('\u0002') + 1)
    let buckets = transparentByKey.get(base)
    if (!buckets) transparentByKey.set(base, buckets = [])
    buckets.push(entries)
  }
  const transparentBuckets = []
  for (const buckets of transparentByKey.values()) transparentBuckets.push(...foldSingletonBuckets(buckets, DETAIL_CELL_SIZE * 1.5))
  for (const entries of transparentBuckets) {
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
    if (mergeStatic) {
      const merged = mergeStaticGroup(entries, rootInverse, tintFoldCache)
      if (merged) {
        batchGeometryBytes += bytes
        pieces.push(...mergedPieces(merged, entries))
        installBatch(model, merged, entries, batchBounds)
        if (isDetailMaterial(entries[0].material)) detailBatches.push(merged)
        debug.transparent += 1
        continue
      }
    }
    if (entries.some(mesh => mesh.material !== entries[0].material || mesh.userData.mapProp)) continue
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
    if (isDetailMaterial(entries[0].material)) detailBatches.push(mesh)
    debug.transparent += 1
  }

  // The prepared map stays at this world transform for the entire session.
  // Bake the new instance batches before disabling updates on the scenery.
  model.updateWorldMatrix(true, true, true)
  model.traverse(node => {
    node.matrixAutoUpdate = false
    node.matrixWorldAutoUpdate = false
  })
  // Skip traversing thousands of frozen static map nodes inside Three's per-frame scene.updateMatrixWorld().
  model.updateMatrixWorld = () => {}
  // A single material batch can span the entire map. Three still binds its shader and
  // uploads the draw list even when no individual part is in the shot. Test the original
  // boxes first, before the geometry sources are released. Only static leaf meshes qualify.
  const details = []
  model.traverseVisible(mesh => {
    if (batchBounds.has(mesh) || !mesh.isMesh || mesh.children.length || !mesh.frustumCulled || mesh.isInstancedMesh ||
        mesh.isBatchedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences) return
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    batchBounds.set(mesh, [worldBox(mesh)])
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
    const sphere = mesh.geometry.boundingSphere
    const worldRadius = sphere.radius * mesh.matrixWorld.getMaxScaleOnAxis()
    if (isDetailMaterial(material)) {
      details.push({ mesh, center: sphere.center.clone().applyMatrix4(mesh.matrixWorld), radius: worldRadius })
    }
  })
  for (const batch of detailBatches) {
    const sphere = batch.boundingSphere ?? batch.geometry?.boundingSphere
    if (!sphere) continue
    details.push({ mesh: batch, center: sphere.center.clone().applyMatrix4(batch.matrixWorld),
      radius: sphere.radius * batch.matrixWorld.getMaxScaleOnAxis() })
  }
  const cullEntries = []
  for (const [mesh, boxes] of batchBounds) {
    let unionBox = null
    if (boxes.length > 1) {
      unionBox = boxes[0].clone()
      for (let i = 1; i < boxes.length; i += 1) unionBox.union(boxes[i])
    }
    cullEntries.push({ mesh, boxes, unionBox, groups: boxes.length > BOX_GROUP_MIN ? groupBoxes(boxes) : null })
  }
  if (extra) for (const entry of extra.entries) cullEntries.push(entry)
  const occlusion = createOcclusionCuller(cullEntries)
  const hidden = []
  const cullEntry = (entry, frustum) => {
    const mesh = entry.mesh
    if (!mesh.visible || !mesh.frustumCulled) return
    if (entry.unionBox && !frustum.intersectsBox(entry.unionBox)) {
      hidden.push(mesh)
      mesh.visible = false
      return
    }
    let visible = false
    const groups = entry.groups
    if (groups) {
      for (let j = 0; j < groups.length && !visible; j += 1) {
        if (frustum.intersectsBox(groups[j].box)) visible = anyBoxInFrustum(groups[j].boxes, frustum)
      }
    } else visible = anyBoxInFrustum(entry.boxes, frustum)
    if (!visible) {
      hidden.push(mesh)
      mesh.visible = false
    }
  }
  const hideEntries = entries => {
    for (let k = 0; k < entries.length; k += 1) {
      const mesh = entries[k].mesh
      if (mesh.visible && mesh.frustumCulled) {
        hidden.push(mesh)
        mesh.visible = false
      }
    }
  }
  // A node's box holds every box of its entries: wholly inside the frustum, they are all in the shot and need no
  // test of their own. With the grouped boxes this drops about a third of Train's box tests per frame.
  const cullNodeEntries = (node, frustum) => {
    if (frustumContainsBox(frustum, node.unionBox)) return
    const entries = node.entries
    for (let k = 0; k < entries.length; k += 1) cullEntry(entries[k], frustum)
  }
  let occlusionActive = false
  // The culling closures below share this scope, so the source meshes the batches were built from would stay in
  // memory with their vertex data (about 20 MB on Train) unless the lists that grouped them are let go.
  const groups = materialBatches.size
  batches.clear()
  materialBatches.clear()
  return {
    deduped,
    pieces,
    debug: { meshes: debug.meshes, valid: debug.valid, uniqueKeys: debug.keys.size, created: debug.created, merged: debug.merged, transparent: debug.transparent, groups, overlays: overlays.length },
    cull(frustum, cameraPos, detailLimit = Infinity, occlusionRenderer = null, occlusionCamera = null) {
      const state = occlusion.beginFrame(occlusionRenderer, occlusionCamera, frustum, Boolean(occlusionRenderer && occlusionCamera))
      occlusionActive = state.enabled
      if (state.enabled) {
        for (let i = 0; i < state.alwaysEntries.length; i += 1) cullEntry(state.alwaysEntries[i], frustum)
        for (let i = 0; i < state.clusters.length; i += 1) {
          const cluster = state.clusters[i]
          const children = cluster.children
          if (!cluster.inFrustum || cluster.occluded) {
            if (cluster.inFrustum && cluster.occluded) occlusion.recordCulledCluster(cluster.meshCount)
            for (let j = 0; j < children.length; j += 1) hideEntries(children[j].entries)
            continue
          }
          for (let j = 0; j < children.length; j += 1) {
            const sub = children[j]
            const entries = sub.entries
            if (!sub.inFrustum || sub.occluded) {
              if (sub.inFrustum && sub.occluded) occlusion.recordCulledMesh(entries.length)
              hideEntries(entries)
              continue
            }
            cullNodeEntries(sub, frustum)
          }
        }
      } else {
        // Without occlusion (playback, renders, depth of field) the clusters still serve as a frustum hierarchy.
        for (let i = 0; i < state.alwaysEntries.length; i += 1) cullEntry(state.alwaysEntries[i], frustum)
        for (let i = 0; i < state.clusters.length; i += 1) {
          const cluster = state.clusters[i]
          const children = cluster.children
          if (!frustum.intersectsBox(cluster.unionBox)) {
            for (let j = 0; j < children.length; j += 1) hideEntries(children[j].entries)
            continue
          }
          if (frustumContainsBox(frustum, cluster.unionBox)) continue
          for (let j = 0; j < children.length; j += 1) {
            const sub = children[j]
            if (frustum.intersectsBox(sub.unionBox)) cullNodeEntries(sub, frustum)
            else hideEntries(sub.entries)
          }
        }
      }
      // Retain the existing distance limit for decals during live play.
      if (Number.isFinite(detailLimit) && cameraPos) {
        for (let i = 0; i < details.length; i += 1) {
          const detail = details[i]
          if (!detail.mesh.visible) continue
          const limit = detailLimit + detail.radius
          if (limit < 0 || detail.center.distanceToSquared(cameraPos) > limit * limit) {
            hidden.push(detail.mesh)
            detail.mesh.visible = false
          }
        }

      }
      extra?.onCulled(occlusionCamera)
    },
    testOcclusion(renderer, camera, target = null) {
      if (occlusionActive) occlusion.issueQueries(renderer, camera, target)
    },
    occlusionStats: () => occlusion.stats(),
    restore() {
      for (let i = 0; i < hidden.length; i += 1) hidden[i].visible = true
      hidden.length = 0
      extra?.onRestored()
    },
    dispose() {
      occlusion.dispose()
      extra?.dispose()
    },
  }
}

function anyBoxInFrustum(boxes, frustum) {
  for (let i = 0; i < boxes.length; i += 1) if (frustum.intersectsBox(boxes[i])) return true
  return false
}

// A map-wide batch can carry hundreds of source boxes. Grouped by cell under a box of their own, the frustum test
// skips whole groups off screen; a group's box holds its members', so the answer is the same as testing each.
function groupBoxes(boxes) {
  const byCell = new Map()
  const center = new Vector3()
  for (const box of boxes) {
    box.getCenter(center)
    const key = `${Math.floor(center.x / CELL_SIZE)},${Math.floor(center.y / CELL_SIZE)},${Math.floor(center.z / CELL_SIZE)}`
    let group = byCell.get(key)
    if (!group) byCell.set(key, group = { box: box.clone(), boxes: [] })
    else group.box.union(box)
    group.boxes.push(box)
  }
  return [...byCell.values()]
}

function worldBox(mesh) {
  // Give the GPU's float32 instance transform a small margin at the frustum edge.
  return mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld).expandByScalar(0.01)
}

const foldCenter = new Vector3()
function bucketCenter(meshes, target) {
  target.set(0, 0, 0)
  for (const mesh of meshes) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    target.add(mesh.geometry.boundingBox.getCenter(foldCenter).applyMatrix4(mesh.matrixWorld))
  }
  return target.divideScalar(meshes.length)
}

/**
 * Spatial merge cells leave a lone mesh wherever a material only just reaches into a cell, and a lone mesh is never
 * merged, so it costs a draw call of its own. Fold each lone mesh into the nearest bucket of the same material within
 * maxDistance (two lone meshes pair up). Buckets keep their original centres, so a chain cannot creep across the map.
 */
export function foldSingletonBuckets(buckets, maxDistance) {
  const info = buckets.map(meshes => ({ meshes: [...meshes], center: bucketCenter(meshes, new Vector3()) }))
  for (const single of info) {
    if (single.meshes.length !== 1) continue
    let best = null, bestDistance = maxDistance
    for (const other of info) {
      if (other === single || !other.meshes.length) continue
      const distance = other.center.distanceTo(single.center)
      if (distance < bestDistance) { bestDistance = distance; best = other }
    }
    if (best) { best.meshes.push(single.meshes[0]); single.meshes = [] }
  }
  return info.map(bucket => bucket.meshes).filter(meshes => meshes.length)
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

import { Box3 } from 'three'
import { loadEmbeddedGlb } from './local-scene.mjs'

export const MAX_LOCAL_WEAPON_GLB_BYTES = 64 * 1024 ** 2
const MAX_WEAPON_ACCESSOR_ELEMENTS = 8_000_000

function hasFiniteBounds(box) {
  return box.min.toArray().every(Number.isFinite) && box.max.toArray().every(Number.isFinite)
}

function validateMeshBounds(scene) {
  const geometryBounds = new Map()
  const bounds = new Box3()
  const transformed = new Box3()
  scene.updateMatrixWorld(true)

  scene.traverseVisible(node => {
    if (!node.isMesh) return
    const position = node.geometry.getAttribute('position')
    if (!position || position.count < 3 || (node.geometry.index && node.geometry.index.count < 3)) return

    let local = geometryBounds.get(node.geometry)
    if (!local) {
      // glTF metadata can describe bounds that differ from the actual vertices.
      local = new Box3().setFromBufferAttribute(position)
      if (!hasFiniteBounds(local)) throw new Error('Weapon mesh vertices must be finite.')
      geometryBounds.set(node.geometry, local)
    }
    if (local.max.equals(local.min)) return

    if (node.isInstancedMesh) {
      node.geometry.boundingBox = local
      node.computeBoundingBox()
      local = node.boundingBox
    }
    if (local.isEmpty()) return
    transformed.copy(local).applyMatrix4(node.matrixWorld)
    if (!hasFiniteBounds(transformed)) throw new Error('Weapon mesh bounds must be finite.')
    if (!transformed.max.equals(transformed.min)) bounds.union(transformed)
  })
  if (bounds.isEmpty()) throw new Error('The weapon GLB must contain visible mesh geometry.')
}

function nameAnimationTargets(scene, animations) {
  const unnamed = new Map()
  scene.traverse(node => {
    if (!node.name) unnamed.set(node.uuid, node)
  })

  // The loader falls back to UUIDs for unnamed nodes. Clones have new UUIDs.
  for (const clip of animations) {
    for (const track of clip.tracks) {
      const property = track.name.indexOf('.')
      if (property < 0) continue
      const target = unnamed.get(track.name.slice(0, property))
      if (!target) continue
      target.name ||= `weapon-node-${target.uuid}`
      track.name = target.name + track.name.slice(property)
    }
  }
}

export async function loadLocalWeapon(bytes) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > MAX_LOCAL_WEAPON_GLB_BYTES) {
    throw new Error('Choose a weapon GLB file up to 64 MiB.')
  }
  const { scene, animations } = await loadEmbeddedGlb(bytes, { maxAccessorElements: MAX_WEAPON_ACCESSOR_ELEMENTS })
  validateMeshBounds(scene)
  nameAnimationTargets(scene, animations)
  return { scene, animations }
}

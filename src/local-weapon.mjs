import { Box3, DataTexture, EquirectangularReflectionMapping } from 'three'
import { loadEmbeddedGlb } from './local-scene.mjs'
import { disposeMapTextureSources } from './map-textures.mjs'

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

async function limitTextureSize(scene, size) {
  const sources = new Set()
  scene.traverse(node => {
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!material) continue
      for (const texture of Object.values(material)) {
        if (texture?.isTexture) sources.add(texture.source)
      }
    }
  })
  for (const source of sources) {
    const image = source.data
    const dimension = Math.max(image?.width, image?.height)
    if (!(dimension > size) || typeof image.close !== 'function') continue
    const ratio = size / dimension
    const resized = await createImageBitmap(image, {
      resizeWidth: Math.max(1, Math.round(image.width * ratio)),
      resizeHeight: Math.max(1, Math.round(image.height * ratio)),
      resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
    }).catch(() => null)
    if (!resized) continue
    source.data = resized
    image.close()
  }
}

const DARK_NATIVE_METALS = /^weapon_(?:knife_m9|knife_default_ct|knife_butterfly|smokegrenade)$/
const BRIGHT_NATIVE_METALS = /^weapon_pist_deagle$/

export function createNativeWeaponLighting() {
  const width = 64, height = 32
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const sky = Math.sin(Math.PI * (y + 0.5) / height)
    for (let x = 0; x < width; x++) {
      const panel = Math.max(0, Math.cos(2 * Math.PI * (x + 0.5) / width)) ** 8
      const value = Math.round(35 + 65 * sky + 140 * panel * sky)
      pixels.set([value, value, value, 255], 4 * (y * width + x))
    }
  }
  const environment = new DataTexture(pixels, width, height)
  environment.mapping = EquirectangularReflectionMapping
  environment.needsUpdate = true
  return scene => {
    scene.traverse(node => {
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (!material?.isMeshStandardMaterial || !material.metalnessMap) continue
        if (BRIGHT_NATIVE_METALS.test(material.name)) {
          // Source 2 packs metalness into the blue channel of this map; the
          // CS2 Deagle atlas leaves it at zero, which makes the silver slide
          // render as flat paper. Drive metalness from the material instead
          // and keep the map's green channel for roughness variation. The
          // viewmodel pass has no baked environment for this material, so a
          // tinted gunmetal finish plus the normal map gives it readable
          // shading without adding an envMap that breaks the skinned mesh.
          material.metalnessMap = null
          material.metalness = 0.22
          material.roughness = 0.52
          material.color?.setRGB(0.66, 0.69, 0.74)
          material.normalScale?.set(1.25, 1.25)
          material.needsUpdate = true
        } else if (DARK_NATIVE_METALS.test(material.name)) {
          material.envMap = environment
        }
      }
    })
  }
}

export async function loadLocalWeapon(bytes, { maxTextureSize, textureBudget, lightWeapon } = {}) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > MAX_LOCAL_WEAPON_GLB_BYTES) {
    throw new Error('Choose a weapon GLB file up to 64 MiB.')
  }
  const { scene, animations } = await loadEmbeddedGlb(bytes, { maxAccessorElements: MAX_WEAPON_ACCESSOR_ELEMENTS, textureBudget })
  try {
    validateMeshBounds(scene)
    nameAnimationTargets(scene, animations)
    if (maxTextureSize) await limitTextureSize(scene, maxTextureSize)
    lightWeapon?.(scene)
    return { scene, animations }
  } catch (error) {
    disposeLocalWeapon({ scene })
    throw error
  }
}

export function disposeLocalWeapon(asset) {
  const textures = new Set()
  const materials = new Set()
  const geometries = new Set()
  for (const scene of [asset.scene, asset.firstPerson?.scene].filter(Boolean)) {
    disposeMapTextureSources(scene)
    scene.traverse(node => {
      if (node.geometry) geometries.add(node.geometry)
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (material) materials.add(material)
      }
    })
    scene.clear()
  }
  for (const material of materials) {
    for (const [key, value] of Object.entries(material)) {
      // The armory owns a shared fallback for reflective equipment.
      if (key !== 'envMap' && value?.isTexture) textures.add(value)
    }
    material.dispose()
  }
  for (const texture of textures) texture.dispose()
  for (const geometry of geometries) geometry.dispose()
}

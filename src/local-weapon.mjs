import { Box3, DataTexture, EquirectangularReflectionMapping, Group } from 'three'
import { loadEmbeddedGlb } from './local-scene.mjs'
import { prepareLegacyPov } from './legacy-pov.mjs'
import { fitPairMuzzle, fitSpeedloader } from './weapon-rig-extras.mjs'
import { isPooledTexture } from './asset-textures.mjs'
import { disposeMapTextureSources, takeTextureSources } from './map-textures.mjs'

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

// Source 2 Viewer exports two metallic-roughness layouts. Packed `*_orm_*` maps follow glTF
// (G roughness, B metalness). CS2 weapon `*_rough_*` maps keep the Source 2 layout instead:
// R roughness, G metalness. Read as glTF, the near-black green channel made every gun almost
// mirror-smooth. Repack those sources once at load into the glTF layout.
const CS2_ROUGH_MAP = /_rough_/i
// When the viewer cannot bake a glove/arm roughness map it writes a 16 px black
// `default_metal` / `*_vmat_g_tmetalness_*` placeholder, which reads as roughness 0 ("wet").
// Replace it with the mean roughness measured from the real CS2 ORM maps for that surface.
const CS2_PLACEHOLDER_MR = /(?:^default_metal_tga|_vmat_g_tmetalness_)/i
const MEASURED_ROUGHNESS = [
  [/bare_arm/i, 0.65], // bare_arm_133 ORM green mean
  [/glove_hardknuckle/i, 0.42], // glove_hardknuckle ORM green mean
  [/glove_fingerless/i, 0.71], // glove_fingerless ORM green mean
  [/sleeve/i, 0.3], // sleeve_sas ORM green mean
  [/glove/i, 0.6],
]

async function repackRoughMetal(source) {
  const image = source.data
  const { width, height } = image ?? {}
  if (!(width > 0 && height > 0) || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') return null
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, width, height)
  const data = pixels.data
  let metal = 0
  for (let i = 0; i < data.length; i += 4) {
    const roughness = data[i], metalness = data[i + 1]
    if (metalness > 127) metal++
    data[i] = 255
    data[i + 1] = roughness
    data[i + 2] = metalness
    data[i + 3] = 255
  }
  const bitmap = await createImageBitmap(pixels, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch(() => null)
  if (!bitmap) return null
  source.data = bitmap
  source.needsUpdate = true
  image.close?.()
  return { metalShare: metal / (width * height) }
}

export async function normalizeCs2Materials(scene) {
  const roughSources = new Map()
  const materials = new Set()
  scene.traverse(node => {
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (material?.isMeshStandardMaterial && material.roughnessMap?.isTexture) materials.add(material)
    }
  })
  for (const material of materials) {
    const map = material.roughnessMap
    const name = map.name ?? ''
    const width = map.source?.data?.width ?? map.image?.width ?? 0
    if (CS2_PLACEHOLDER_MR.test(name) && width <= 16) {
      material.roughnessMap = null
      if (material.metalnessMap === map) material.metalnessMap = null
      material.roughness = MEASURED_ROUGHNESS.find(([pattern]) => pattern.test(material.name))?.[1] ?? 0.6
      material.metalness = 0
      material.needsUpdate = true
    } else if (CS2_ROUGH_MAP.test(name) && !/_orm_/i.test(name)) {
      if (!roughSources.has(map.source)) roughSources.set(map.source, repackRoughMetal(map.source))
      const repacked = await roughSources.get(map.source)
      if (repacked) {
        // Identical images are shared between models; this one no longer shows what its bytes say.
        map.userData.variant = 'cs2-rough'
        material.userData.cs2RoughMetal = true
        material.userData.cs2MetalShare = repacked.metalShare
        material.needsUpdate = true
      }
    }
  }
}

// Bayonet 0.36, karambit 0.27, Deagle 0.79; the HD AK is near 0, the legacy AK is 0.81.
const CS2_REFLECTIVE_METAL_SHARE = 0.2
// The node of a CS2 gun's CS:GO body; its children carry their own names. The loader drops the dot before "body".
const OLD_BODY = /body_legacy(?:_\d+)?$/
const DARK_NATIVE_METALS = /^weapon_(?:knife_m9|knife_default_ct|knife_butterfly|smokegrenade)$/
const BRIGHT_NATIVE_METALS = /^weapon_pist_deagle$/

function inOldBody(node) {
  for (let at = node; at; at = at.parent) if (OLD_BODY.test(at.name)) return true
  return false
}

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
  const lightWeapon = scene => {
    scene.traverse(node => {
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (!material?.isMeshStandardMaterial || !material.metalnessMap && !material.userData.cs2MetalShare) continue
        if (material.userData.cs2RoughMetal || !material.metalnessMap) {
          // Metalness now comes from the map's real data; metal reads as black without a reflection.
          // The studio panorama also adds grey ambient light, which washes painted and wooden
          // weapons out, so only materials that are mostly bare metal get it. The worn edges of the
          // others are drawn in the colour of their texture. Legacy bodies keep their authored metalness.
          const share = material.userData.cs2MetalShare
          if (share >= CS2_REFLECTIVE_METAL_SHARE) {
            material.envMap = environment
            // The legacy receiver is mostly metallic even under its dark finish.
            // Keep highlights without reflecting a full-bright studio in the paint.
            if (material.userData.painted) material.envMapIntensity = 0.42
          } else if (share > 0 && !inOldBody(node)) material.metalness = 0
        } else if (BRIGHT_NATIVE_METALS.test(material.name)) {
          // Source 2 packs metalness into the blue channel of this map; the CS2 Deagle atlas leaves it at
          // zero, which rendered the silver slide as flat paper. The gun is polished steel: drive metalness
          // from the material, keep the map's green channel for roughness variation, and give it the
          // studio reflection (the knives use the same one) so the slide, barrel and grip read as metal.
          material.metalnessMap = null
          material.metalness = 0.92
          material.roughness = 0.62
          material.envMap = environment
          material.envMapIntensity = 1.15
          material.color?.setRGB(0.86, 0.88, 0.92)
          material.normalScale?.set(1.1, 1.1)
          material.needsUpdate = true
        } else if (DARK_NATIVE_METALS.test(material.name)) {
          material.envMap = environment
        }
      }
    })
  }
  // The one picture every weapon reflects, for whoever makes it ready before a weapon is drawn.
  return Object.assign(lightWeapon, { reflection: environment })
}

// With `textures` (asset-textures.mjs) the model's textures belong to that pool: identical images are shared with the
// other models in it and decoded copies close once uploaded. disposeLocalWeapon hands them back.
export async function loadLocalWeapon(bytes, { discardInput = false, maxTextureSize, textureBudget, lightWeapon, orphanNodes, legacyPov, textures } = {}) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > MAX_LOCAL_WEAPON_GLB_BYTES) {
    throw new Error('Choose a weapon GLB file up to 64 MiB.')
  }
  const { scene, animations, orphans, setPainted } = await loadEmbeddedGlb(bytes, {
    discardInput, maxAccessorElements: MAX_WEAPON_ACCESSOR_ELEMENTS, textureBudget, orphanNodes, contentKeys: Boolean(textures),
    preparePov: legacyPov ? prepareLegacyPov : undefined,
  })
  // Kept outside the scene so actor clones never copy them.
  const extras = orphans?.length ? new Group().add(...orphans) : null
  try {
    validateMeshBounds(scene)
    nameAnimationTargets(scene, animations)
    fitSpeedloader(scene)
    fitPairMuzzle(scene)
    if (maxTextureSize) await limitTextureSize(scene, maxTextureSize)
    await normalizeCs2Materials(scene)
    if (extras) await normalizeCs2Materials(extras)
    lightWeapon?.(scene)
    const owned = textures?.adopt([scene, extras], takeTextureSources(scene))
    return { scene, animations, ...(extras && { extras }), ...(setPainted && { setPainted }), ...(owned && { textures: owned }) }
  } catch (error) {
    disposeLocalWeapon({ scene, extras })
    throw error
  }
}

export function disposeLocalWeapon(asset) {
  // Pooled textures go with the last model sampling them.
  for (const owned of new Set([asset.textures, asset.firstPerson?.textures])) owned?.release()
  const textures = new Set()
  const materials = new Set()
  const geometries = new Set()
  for (const scene of [asset.scene, asset.firstPerson?.scene, asset.extras].filter(Boolean)) {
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
      if (key !== 'envMap' && value?.isTexture && !isPooledTexture(value)) textures.add(value)
    }
    material.dispose()
  }
  for (const texture of textures) texture.dispose()
  for (const geometry of geometries) geometry.dispose()
}

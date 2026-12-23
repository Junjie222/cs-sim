import { RepeatWrapping, SRGBColorSpace, Texture } from 'three'
import maps from './legacy-pov-maps.json' with { type: 'json' }

// tools/cs2/build-legacy-pov.py copies the listed sheets out of the local weapon export, at the size they are sampled
// (colour 1024 px, the rest 512 px, the AWP's twice that), so packaged builds carry them.
const SCOPE_GLASS = /shared_scope_vmat_g_tcolor/
export const LEGACY_SHEET_FOLDER = 'assets/legacy-pov/'

// Only use known local export paths. Never resolve an image URI supplied by a GLB.
async function readSheet(file) {
  const response = await fetch(new URL(LEGACY_SHEET_FOLDER + file, document.baseURI))
  if (!response.ok) throw new Error('Missing local color sheet')
  const blob = await response.blob()
  // Alpha is a material mask. A canvas would premultiply and discard RGB.
  return createImageBitmap(blob, { premultiplyAlpha: 'none' })
}

// The packer leaves the older geometry in the file with an empty sibling
// node. Reactivate it only for an exact pair with every color sheet available.
export function prepareLegacyPov(json, read = readSheet) {
  const nodes = json.nodes ?? []
  const hd = nodes.find(n => /^Weapon_weapon_.*\.body_hd$/.test(n.name) && n.mesh != null && n.skin != null)
  if (!hd || !nodes.some(n => n.name === 'CS2_FirstPerson')) return
  const name = hd.name.slice(7).replace(/body_hd$/, 'body_legacy')
  const paths = maps[name]
  const legacy = nodes.find(n => n.name === 'Weapon_' + name)
  const mesh = json.meshes?.findIndex(m => m.name === name) ?? -1
  if (!paths || !legacy || legacy.mesh != null || mesh < 0 ||
      json.meshes[mesh].primitives.length !== paths.length ||
      !nodes.some(n => n.children?.includes(nodes.indexOf(hd)) && n.children.includes(nodes.indexOf(legacy)))) return
  legacy.mesh = mesh
  legacy.skin = hd.skin
  return async parser => {
    const stock = await parser.getDependency('node', nodes.indexOf(legacy))
    const painted = await parser.getDependency('node', nodes.indexOf(hd))
    const parts = []
    stock.traverse(node => { if (node.isMesh) parts.push(node) })
    stock.visible = false
    if (parts.length !== paths.length || !parts.every(p => p.isSkinnedMesh && p.material?.isMeshStandardMaterial)) return

    // Some multi-part models already have complete sheets for shared parts.
    // Read only stripped materials, keeping the HD variant if a color is missing.
    const pending = []
    parts.forEach((part, i) => {
      if (part.material.map) return
      part.material = part.material.clone()
      for (const [key, file] of Object.entries(paths[i])) {
        pending.push({ part, key, file })
      }
    })
    const images = await Promise.allSettled(pending.map(async ({ file, key }) => read(file, key)))
    if (images.some((result, i) => result.status === 'rejected' && pending[i].key === 'map')) {
      for (const result of images) result.value?.close()
      return
    }
    images.forEach((result, i) => {
      if (result.status !== 'fulfilled') return
      const { part, key, file } = pending[i]
      const texture = new Texture(result.value)
      texture.addEventListener('dispose', () => texture.image?.close?.())
      texture.name = file
      texture.flipY = false
      texture.wrapS = texture.wrapT = RepeatWrapping
      if (key === 'map') texture.colorSpace = SRGBColorSpace
      texture.needsUpdate = true
      part.material[key] = texture
      if (key === 'roughnessMap') part.material.metalnessMap = texture
    })
    parts.forEach(({ material }, i) => {
      if (SCOPE_GLASS.test(paths[i].map)) {
        // The glass's own roughness/metal sheet is one texel: roughness 70, metal 255. It mirrors what is around it.
        material.metalness = 1
        material.roughness = 70 / 255
        material.userData.cs2MetalShare = 1
        return
      }
      if (!material.metalnessMap) material.metalness = 0
      if (!material.roughnessMap) material.roughness = 0.6
    })
    // Paint kits use HD UV coordinates. Both bodies follow the same animated skeleton.
    const setPainted = enabled => {
      stock.visible = !enabled
      painted.visible = enabled
    }
    setPainted(false)
    return setPainted
  }
}

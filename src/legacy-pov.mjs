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

// The parts of an old body a finish covers. The rest are the glass, the shells, the sticker gaps and the pieces it borrows
// from the new body.
const UNPAINTED_OLD_PART = /^weapon_|scope|sticker|bullet/i

// A CS2 gun has two bodies, CS:GO's and a new one, and a finish is drawn for one of them. The packer keeps one and leaves
// the other's geometry in the file beside an empty node. Which one a gun shows is `setPainted(true)` for the new body.
export function prepareLegacyPov(json, read = readSheet) {
  const nodes = json.nodes ?? []
  const held = nodes.some(n => n.name === 'CS2_FirstPerson')
  const prefix = held ? 'Weapon_' : ''
  const hd = nodes.find(n => n.name?.startsWith(prefix + 'weapon_') && n.name.endsWith('.body_hd'))
  if (!hd) return
  const name = hd.name.slice(prefix.length).replace(/body_hd$/, 'body_legacy')
  const legacy = nodes.find(n => n.name === prefix + name)
  if (!legacy || !nodes.some(n => n.children?.includes(nodes.indexOf(hd)) && n.children.includes(nodes.indexOf(legacy)))) return
  const [present, missing] = legacy.mesh == null ? [hd, legacy] : [legacy, hd]
  const mesh = json.meshes?.findIndex(m => m.name === missing.name.slice(prefix.length)) ?? -1
  if (present.mesh == null || present.skin == null || missing.mesh != null || mesh < 0) return
  const count = json.meshes[mesh].primitives?.length
  const paths = held && missing === legacy ? maps[name] : undefined
  if (paths && count !== paths.length) return
  missing.mesh = mesh
  missing.skin = present.skin
  if (!paths) return parser => bareBody(parser, nodes, { legacy, hd, missing, count })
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
      part.material = part.material.clone()
      if (part.material.map) return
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
    return bodySwitch(stock, painted, false)
  }
}

const meshesOf = root => { const list = []; root.traverse(node => { if (node.isMesh) list.push(node) }); return list }

// Both bodies follow the same animated skeleton.
function bodySwitch(old, current, showNew) {
  old.userData.gunBody = 'old'
  current.userData.gunBody = 'new'
  for (const part of meshesOf(old)) part.material.userData.painted = !UNPAINTED_OLD_PART.test(part.material.name)
  const setPainted = enabled => {
    old.visible = !enabled
    current.visible = enabled
  }
  setPainted(showNew)
  return Object.assign(setPainted, { old, current })
}

// The file has this body's geometry and no pictures for it. It stays out of sight until pairGunBodies lends it the
// materials of the same body in the gun's other file.
async function bareBody(parser, nodes, { legacy, hd, missing, count }) {
  const old = await parser.getDependency('node', nodes.indexOf(legacy))
  const current = await parser.getDependency('node', nodes.indexOf(hd))
  const bare = missing === legacy ? old : current
  bare.visible = false
  if (meshesOf(bare).length !== count) return
  return Object.assign(() => {}, { old, current, bare })
}

/** Gives a gun in the world and the same gun in the hands both bodies, each dressing the one the other has no pictures for. */
export function pairGunBodies(world, held) {
  const files = [[world, held], [held, world]].filter(([file]) => file?.setPainted?.bare)
  for (const [file, other] of files) {
    const { bare, old, current } = file.setPainted
    const side = bare === old ? 'old' : 'current'
    const lender = other?.setPainted && other.setPainted.bare !== other.setPainted[side] ? meshesOf(other.setPainted[side]) : []
    const parts = meshesOf(bare)
    if (parts.length !== lender.length) {
      bare.removeFromParent()
      for (const part of parts) part.geometry.dispose()
      delete file.setPainted
      continue
    }
    parts.forEach((part, i) => { part.material = lender[i].material.clone() })
    file.setPainted = Object.assign(bodySwitch(old, current, bare === old), { dressed: true })
  }
}

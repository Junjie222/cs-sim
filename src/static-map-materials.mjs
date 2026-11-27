import { Box3, Material, Vector4 } from 'three'

// WebGL2 guarantees 16 fragment samplers. Leave room for the map's shadow
// comparison texture, environment lighting and the renderer's own bindings.
const MAX_MAPS = 8
const defaultProgram = new Material().customProgramCacheKey()
const excluded = new Set(['uuid', 'name', 'color', 'map', 'version', 'userData', '_listeners'])

function sourceMaterialKey(material) {
  const map = material.map
  if (material.type !== 'MeshStandardMaterial' || !map || map.isVideoTexture ||
      material.alphaTest || material.alphaHash || material.alphaToCoverage || material.transparent ||
      material.vertexColors || material.wireframe || material.opacity !== 1) return null
  const program = material.customProgramCacheKey()
  if (program !== defaultProgram && program !== defaultProgram + ':prepared-haven-fog') return null
  const settings = {}
  for (const [key, value] of Object.entries(material)) {
    if (excluded.has(key) || typeof value === 'function') continue
    if (value?.isTexture) return null
    settings[key] = value
  }
  if (map.matrixAutoUpdate) map.updateMatrix()
  return JSON.stringify([settings, program, map.channel, map.matrix.elements])
}

function splitMapGroups(materialGroups) {
  const result = []
  let maps = new Set()
  let entries = []
  for (const group of materialGroups) {
    const map = group[0].material.map
    if (!maps.has(map) && maps.size === MAX_MAPS) {
      result.push(entries)
      maps = new Set()
      entries = []
    }
    maps.add(map)
    entries.push(...group)
  }
  if (entries.length) result.push(entries)
  return result
}

const overlayName = /decal|floater|mural|poster|sticker/i

export function collectOverlayBounds(mesh, bounds) {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  if (!mesh.geometry?.attributes.position || !materials.some(material => material.polygonOffset || overlayName.test(material.name))) return
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
  bounds.push(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld).expandByScalar(0.01))
}

export function orderedMapGroups(batches, nativeUses, overlays) {
  const byMaterial = new Map()
  for (const [key, meshes] of batches) {
    const material = meshes[0].material
    if (!byMaterial.has(material)) byMaterial.set(material, [])
    byMaterial.get(material).push({ layout: key.slice(key.indexOf(':')), meshes })
  }
  const ordered = [], box = new Box3()
  overlays.sort((a, b) => a.min.x - b.min.x)
  function touchesOverlay(mesh) {
    box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld)
    for (const overlay of overlays) {
      if (overlay.min.x > box.max.x) break
      if (box.intersectsBox(overlay)) return true
    }
    return false
  }
  let run = [], lastKey = null
  function flush() {
    ordered.push(...splitMapGroups(run))
    run = []
  }
  // A masked mural and its wall can share a single 24-bit depth value.
  // Preserve their native draw order, including any original draws between
  // two candidate materials and those that still need individual transforms.
  for (const material of [...nativeUses.keys()].sort((a, b) => a.id - b.id)) {
    const groups = byMaterial.get(material) ?? []
    const first = groups[0]
    // Direct meshes multiply view and model on the CPU. Changing those to
    // batching can round fragment depth differently even with the same draw
    // order. Keep near-coplanar decals and their supporting geometry on the
    // same path as the native one-material batches.
    const compatible = groups.length === 1 && first.meshes.length === nativeUses.get(material) &&
      (first.meshes.length >= 4 || !first.meshes.some(touchesOverlay)) && sourceMaterialKey(material)
    if (!compatible) {
      flush()
      ordered.push(...groups.map(group => group.meshes))
      lastKey = null
      continue
    }
    const key = compatible + first.layout
    if (key !== lastKey) flush()
    lastKey = key
    run.push(first.meshes)
  }
  flush()
  return ordered
}

// The default WebGL opaque sort, using the first source material's position
// for a draw covering a contiguous run of native materials.
const sourceOrder = new WeakMap()
export function sortOpaqueDraws(a, b) {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder ||
    (sourceOrder.get(a.material) ?? a.material.id) - (sourceOrder.get(b.material) ?? b.material.id) ||
    a.materialVariant - b.materialVariant || a.z - b.z || a.id - b.id
}

export function multiMapMaterial(sources) {
  const first = sources[0].material
  if (sources.every(source => source.material === first)) return null
  const material = first.clone()
  sourceOrder.set(material, first.id)
  const textures = [...new Set(sources.map(source => source.material.map))]
  const slots = new Map(textures.map((texture, i) => [texture, i]))
  const program = first.customProgramCacheKey()
  const uniforms = textures.slice(1).map((texture, i) => {
    const name = 'staticMap' + (i + 1)
    // Keep the native textures reachable by the view's normal resource disposal.
    material[name] = texture
    return { name, texture }
  })
  material.color.setRGB(1, 1, 1)
  material.customProgramCacheKey = () => program + ':static-maps-' + textures.length
  material.onBeforeCompile = (shader, renderer) => {
    first.onBeforeCompile.call(material, shader, renderer)
    for (const { name, texture } of uniforms) shader.uniforms[name] = { value: texture }
    shader.vertexShader = 'flat out int staticMapSlot;\n' + shader.vertexShader.replace(
      '#include <color_vertex>',
      `#include <color_vertex>
      staticMapSlot = int(vColor.a);
      vColor.a = 1.0;`)
    shader.fragmentShader = 'flat in int staticMapSlot;\n' +
      uniforms.map(({ name }) => 'uniform sampler2D ' + name + ';\n').join('') +
      shader.fragmentShader.replace('#include <map_fragment>', `
        vec2 dx = dFdx(vMapUv), dy = dFdy(vMapUv);
        switch (staticMapSlot) {
          ${uniforms.map(({ name }, i) => `case ${i+1}: diffuseColor *= textureGrad(${name}, vMapUv, dx, dy); break;`).join('\n')}
          default: diffuseColor *= textureGrad(map, vMapUv, dx, dy); break;
        }`)
  }
  const tint = new Vector4()
  return {
    material,
    setSource(mesh, index, source) {
      const { color, map } = source.material
      mesh.setColorAt(index, tint.set(color.r, color.g, color.b, slots.get(map)))
    },
  }
}

import { Vector4 } from 'three'
import { csSurfaceFeatures, csSurfaceKey } from './cs-surface.mjs'

const excluded = new Set(['uuid', 'name', 'color', 'map', 'version', 'userData', '_listeners'])

export function sourceMaterialKey(material) {
  const map = material.map
  if (material.type !== 'MeshStandardMaterial' || !map || map.isVideoTexture ||
      material.alphaTest || material.alphaHash || material.alphaToCoverage || material.transparent ||
      material.vertexColors || material.wireframe || material.opacity !== 1) return null
  const program = material.customProgramCacheKey()
  const vmat = material.userData?.vmat
  const shader = typeof vmat?.ShaderName === 'string' ? vmat.ShaderName.replace(/\.vfx$/, '') : ''
  // csgo_environment reads its ambient occlusion from the colour texture's alpha. That channel is per albedo map, so
  // those materials keep their own draw instead of sharing the first material's alpha.
  if (shader === 'csgo_environment' || shader === 'csgo_environment_blend') return null
  // Static overlays blend into the surface; they cannot share a plain opaque batch.
  const features = csSurfaceFeatures(material, null)
  if (features?.overlay) return null
  const settings = {}
  for (const [key, value] of Object.entries(material)) {
    if (excluded.has(key) || typeof value === 'function') continue
    // The albedo map is what the multi-map shader varies per instance. Every other texture (normal, roughness, AO)
    // must be identical across the group, so its identity belongs in the key.
    if (value?.isTexture) { settings[key] = 'tex:' + value.uuid; continue }
    settings[key] = value
  }
  if (vmat) {
    // Only the fields csSurfaceFeatures reads take part in identity. Per-material tints/values stay per instance, so
    // albedo variants of the same surface can share one multi-map draw instead of one draw each.
    settings.vmat = `${shader}|${csSurfaceKey(features)}`
    // Layer/blend textures are sampled from the first source's material. They must match, or a stair/wall blend
    // would use another surface's layer. The primary albedo (g_tColor) is the texture the batch varies per instance.
    settings.vmatLayers = Object.entries(vmat.TextureParams ?? {})
      .filter(([name]) => name !== 'g_tColor')
      .map(([name, path]) => `${name}:${path}`)
      .sort()
      .join('|')
  }
  // The multi-map shader samples every albedo through the first source's sampler and UV transform. Different
  // colour spaces, wrapping or UV matrices cannot share that draw or the wrong texture region appears.
  settings.mapSampler = [map.colorSpace, map.wrapS, map.wrapT, map.magFilter, map.minFilter, map.flipY, map.channel,
    map.matrix.elements.join(',')].join('|')
  if (map.matrixAutoUpdate) map.updateMatrix()
  // A custom program (the CS2 surface patch, baked lighting) is safe to share only when both the cache key and the
  // patch itself are identical: the merged material runs the first source's onBeforeCompile for every instance.
  return JSON.stringify([settings, program, material.onBeforeCompile?.toString() ?? '', map.channel, map.matrix.elements])
}

const overlayName = /decal|floater|mural|poster|sticker/i

export function collectOverlayBounds(mesh, bounds) {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  // Masked murals share a depth plane with the wall they sit on; transparent/polygon-offset decals do not change the
  // opaque order. Only the masked overlays need a native draw around them.
  if (!mesh.geometry?.attributes.position || !materials.some(material => !material.transparent &&
    material.alphaTest > 0 && (material.polygonOffset || overlayName.test(material.name)))) return
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
  bounds.push(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld).expandByScalar(0.01))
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

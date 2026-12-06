import { Matrix3, ShaderChunk, SRGBColorSpace } from 'three'

const identity = new Matrix3()
const mapFragment = ShaderChunk.map_fragment.replace('diffuseColor *= sampledDiffuseColor;', `
  float paint = clamp(mirageLayerPaint, 0.0, 1.0);
  sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, texture2D(mirageLayerMap, vMapUv).rgb, paint);
  diffuseColor *= sampledDiffuseColor;
`)

function usesBaseUv(texture) {
  if (!texture || texture.channel !== 0 || texture.colorSpace !== SRGBColorSpace || texture.isVideoTexture) return false
  if (texture.matrixAutoUpdate) texture.updateMatrix()
  return texture.matrix.equals(identity)
}

function installColorLayer(material, layer) {
  const compile = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  // Keep this existing texture visible to the world resource disposal path.
  material.mirageLayerMap = layer
  material.customProgramCacheKey = () => `${key}:mirage-color-layer`
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms.mirageLayerMap = { value: layer }
    shader.vertexShader = 'attribute vec4 _texcoord_4;\nvarying float mirageLayerPaint;\n' +
      shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nmirageLayerPaint = _texcoord_4.x;')
    shader.fragmentShader = 'uniform sampler2D mirageLayerMap;\nvarying float mirageLayerPaint;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', mapFragment)
  }
  material.needsUpdate = true
}

export function restoreMirageMaterialLayers(meshes, materials) {
  const maps = new Map()
  for (const { map } of materials) {
    if (usesBaseUv(map)) maps.set(map.name.toLowerCase(), map)
  }
  const layers = new Map()
  for (const material of materials) {
    const vmat = material.userData.vmat
    const flags = vmat?.IntParams
    if (vmat?.ShaderName !== 'csgo_lightmappedgeneric.vfx' || flags?.F_LAYERS !== 1 || flags.F_TEXTURETRANSFORMS ||
        flags.F_OVERLAY || !material.isMeshStandardMaterial || material.transparent || material.alphaTest ||
        material.alphaMap || material.polygonOffset || material.emissiveMap || material.emissive.getHex() !== 0 ||
        !usesBaseUv(material.map) || material.mirageLayerMap) continue
    const name = vmat.TextureParams?.g_tLayer2Color
    if (typeof name !== 'string') continue
    const layer = maps.get(name.split('/').at(-1).toLowerCase())
    const base = material.map
    if (layer && layer !== base && layer.flipY === base.flipY && layer.wrapS === base.wrapS && layer.wrapT === base.wrapT) {
      layers.set(material, layer)
    }
  }

  const painted = new Set()
  const withoutPaint = []
  for (const mesh of meshes) {
    const paint = mesh.geometry.getAttribute('_texcoord_4')
    const used = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (paint?.itemSize === 4 && paint.count === mesh.geometry.attributes.position.count) {
      for (const material of used) if (layers.has(material)) painted.add(material)
    } else if (used.some(material => layers.has(material))) {
      withoutPaint.push(mesh)
    }
  }

  const fallbacks = new Map()
  function keepUnpainted(material) {
    if (!painted.has(material)) return material
    if (!fallbacks.has(material)) {
      const plain = material.clone()
      plain.onBeforeCompile = material.onBeforeCompile
      plain.customProgramCacheKey = material.customProgramCacheKey
      fallbacks.set(material, plain)
      materials.add(plain)
    }
    return fallbacks.get(material)
  }
  for (const mesh of withoutPaint) {
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(keepUnpainted) : keepUnpainted(mesh.material)
  }
  // The export retains TEXCOORD4 paint and drops the texture that modulated it.
  // Use the paint directly and keep the authored first layer's normals and alpha.
  for (const material of painted) installColorLayer(material, layers.get(material))
}

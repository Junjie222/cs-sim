// CS:GO maps (tools/csgo) carry hundreds of materials that differ in nothing but their pictures. This puts the pictures
// into a few texture arrays and the surfaces into the batches of map-batches.mjs, so a view costs some twenty draws
// instead of a thousand. Every batch wears the patched material the map would have had anyway (its light, sun and fog):
// only where it reads its textures changes, so the picture stays the same.
import * as THREE from 'three'
import { hasVertexLight, VERTEX_LIGHT_ATTRIBUTE } from './cs-source1.mjs'
import { patchCsSurface, csSurfaceFeatures } from './cs-surface.mjs'
import { patchCsDebugViews } from './cs-look.mjs'
import { attributeView, batchableMesh, takeWorldBatches } from './map-batches.mjs'
import { arrayLevels, layerLevels } from './map-texture-arrays.mjs'
import { worldBatchesOff } from './map-world.mjs'

// Smaller pictures share the layers of the next class: repeated over the layer, texel for texel.
export const LAYER_SIZES = [512, 1024, 2048]
// Texels of csTable per material, see packTable.
const ROW = 4
const NO_TEXTURE = -1

const isPicture = texture => Boolean(texture?.isCompressedTexture && texture.mipmaps?.[0]?.data && texture.channel === 0 &&
  texture.wrapS === THREE.RepeatWrapping && texture.wrapT === THREE.RepeatWrapping)
const identity = new THREE.Matrix3()
const plainUv = texture => { if (texture.matrixAutoUpdate) texture.updateMatrix(); return texture.matrix.equals(identity) }
const plain = texture => isPicture(texture) && plainUv(texture)
const formatOf = texture => texture.format === THREE.RGBA_S3TC_DXT5_Format ? 'bc3' : 'bc1'

// Overlays lie flat on their wall and are drawn before all other see-through surfaces, so they need no sorting.
const isOverlay = ({ userData: { vmat }, blending }) => vmat.IntParams?.F_OVERLAY === 1 && blending === THREE.NormalBlending

/** How a mesh is lit, when the batches can take it: 'map' (lightmap), 'vertex' (vrad's vertex light) or undefined. */
export function source1Light(node) {
  const { material, geometry } = node
  if (!batchableMesh(node) || !material.isMeshStandardMaterial || !material.userData.vmat?.Source1 || material.transmission > 0 ||
      material.userData.csWindow || (material.transparent || material.polygonOffset) && !isOverlay(material) || material.emissiveMap || material.emissive.getHex() !== 0 || material.alphaMap || material.aoMap || material.roughnessMap ||
      material.metalnessMap || material.envMap || material.userData.csSurfaceShaded || node.receiveShadow || !plain(material.map) ||
      material.normalMap && !plain(material.normalMap) || material.mirageLayerMap && !plain(material.mirageLayerMap)) return undefined
  // Both of a blend's pictures stand in one array.
  if (material.mirageLayerMap && (formatOf(material.mirageLayerMap) !== formatOf(material.map) || !geometry.getAttribute('_texcoord_4'))) return undefined
  if (material.lightMap) return material.lightMap.channel === 1 && geometry.getAttribute('uv1') ? 'map' : undefined
  return hasVertexLight(geometry) ? 'vertex' : undefined
}

// What a batch may mix: the pictures, their tint and the alpha a surface is cut out at come from the table.
const FREE = new Set(['uuid', 'name', 'version', 'id', '_listeners', 'userData', 'map', 'normalMap', 'mirageLayerMap', 'color', 'vertexColors', 'alphaTest', '_alphaTest'])

/** Materials with the same key differ only in what the table holds. */
export function source1Key(material) {
  const parts = [material.type, material.customProgramCacheKey(), material.alphaTest > 0, Boolean(material.normalMap), Boolean(material.mirageLayerMap),
    JSON.stringify(csSurfaceFeatures(material, null) ?? null)]
  for (const [name, value] of Object.entries(material)) {
    if (FREE.has(name) || typeof value === 'function' || value === undefined) continue
    if (value?.isTexture) parts.push(`${name}:${value.uuid}`)
    else if (value?.isColor) parts.push(`${name}:${value.getHexString()}`)
    else if (typeof value?.toArray === 'function') parts.push(`${name}:${value.toArray().join(',')}`)
    else if (value === null || typeof value !== 'object') parts.push(`${name}:${value}`)
  }
  return parts.join('|')
}

/** The class of layer that holds these pictures. */
export const layerSize = pictures => {
  const side = Math.max(...pictures.flatMap(texture => [texture.mipmaps[0].width, texture.mipmaps[0].height]))
  return LAYER_SIZES.find(size => size >= side) ?? side
}

/**
 * Gives every picture of the materials an array and a layer. Returns { arrays: [{ family, format, size, pictures }],
 * rows: Map(material -> { id, base, layer, normal: { array, layer, repeat }, key }) }; a repeat is the share of the layer
 * one turn of the picture takes up.
 */
export function planPictures(materials) {
  const arrays = [], open = new Map(), rows = new Map()
  const place = (family, pictures) => {
    const size = layerSize(pictures), format = formatOf(pictures[0]), name = `${family}:${format}:${size}`
    let array = open.get(name)
    if (!array || array.pictures.length + pictures.length > array.limit) {
      array = { index: arrays.length, family, format, size, pictures: [], layers: new Map(), limit: 1024 }
      open.set(name, array); arrays.push(array)
    }
    return pictures.map(texture => {
      // Clones of a texture share the blocks of one image.
      const image = texture.mipmaps[0]
      if (!array.layers.has(image)) { array.layers.set(image, array.pictures.length); array.pictures.push(texture) }
      return { array: array.index, layer: array.layers.get(image), repeat: [image.width / size, image.height / size] }
    })
  }
  for (const material of materials) {
    const [base, layer] = place('color', [material.map, ...(material.mirageLayerMap ? [material.mirageLayerMap] : [])])
    const [normal] = material.normalMap ? place('normal', [material.normalMap]) : []
    rows.set(material, { id: rows.size, base, layer, normal, key: `${source1Key(material)}|${base.array}|${normal?.array ?? NO_TEXTURE}` })
  }
  return { arrays, rows }
}

/** Four texels a material: base layer, repeat, cut-out alpha; the same of the normal map; tint; the second layer. */
export function packTable(rows) {
  const data = new Float32Array(Math.max(1, rows.size) * ROW * 4)
  for (const [material, { id, base, layer, normal }] of rows) {
    const at = id * ROW * 4
    data.set([base.layer, ...base.repeat, material.alphaTest], at)
    if (normal) data.set([normal.layer, ...normal.repeat], at + 4)
    data.set(material.color.toArray(), at + 8)
    if (layer) data.set([layer.layer, ...layer.repeat], at + 12)
  }
  return data
}

/** Repeats a picture's compressed blocks (`bytes` a block) over a square level. */
export function repeatBlocks(source, width, height, size, bytes) {
  const wide = Math.max(1, width >> 2), high = Math.max(1, height >> 2), blocks = Math.max(1, size >> 2)
  if (wide === blocks && high === blocks) return source
  const target = new Uint8Array(blocks * blocks * bytes)
  for (let y = 0; y < blocks; y += 1) {
    const from = (y % high) * wide * bytes
    for (let x = 0; x < blocks; x += wide) {
      target.set(source.subarray(from, from + Math.min(wide, blocks - x) * bytes), (y * blocks + x) * bytes)
    }
  }
  return target
}

function createArrays(renderer, plan) {
  const gl = renderer.getContext(), target = gl.TEXTURE_2D_ARRAY
  const s3tc = renderer.extensions.get('WEBGL_compressed_texture_s3tc'), srgb = renderer.extensions.get('WEBGL_compressed_texture_s3tc_srgb')
  const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic')
  const most = anisotropic ? gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1
  // Earlier errors are not ours; the loop is bounded because a lost context reports one for ever.
  for (let i = 0; i < 8 && gl.getError(); i += 1);
  renderer.resetState()
  let bytes = 0
  const made = plan.arrays.map(({ family, format, size, pictures }) => {
    const color = family === 'color', block = format === 'bc3' ? 16 : 8
    const internal = format === 'bc3' ? color ? srgb.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT : s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT
      : color ? srgb.COMPRESSED_SRGB_S3TC_DXT1_EXT : s3tc.COMPRESSED_RGB_S3TC_DXT1_EXT
    const handle = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(target, handle)
    gl.texStorage3D(target, arrayLevels(size), internal, size, size, pictures.length)
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.REPEAT)
    if (anisotropic) gl.texParameterf(target, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(most, color ? 8 : 4))
    for (const [layer, { mipmaps }] of pictures.entries()) {
      for (const { level, size: side, mip } of layerLevels({ mips: mipmaps }, 0, size)) {
        const blocks = repeatBlocks(mip.data, mip.width, mip.height, side, block)
        gl.compressedTexSubImage3D(target, level, 0, 0, layer, side, side, 1, internal, blocks)
        bytes += blocks.length
      }
    }
    const texture = new THREE.ExternalTexture(handle)
    texture.isArrayTexture = true
    texture.name = `csgo ${family} ${size}`
    return { handle, texture }
  })
  gl.bindTexture(target, null)
  renderer.resetState()
  const dispose = () => { for (const { handle, texture } of made.splice(0)) { gl.deleteTexture(handle); renderer.properties.remove(texture) } }
  const error = gl.getError()
  if (error) { dispose(); throw new Error(`Could not make the map's texture arrays (GL error ${error}).`) }
  return { textures: made.map(({ texture }) => texture), bytes, dispose }
}

const READ = `
flat varying highp uint vCsRow;
uniform highp sampler2D csTable;
uniform highp sampler2DArray csColorLayers;
vec4 csRow( int at ) { return texelFetch( csTable, ivec2( int( vCsRow ) * ${ROW} + at, 0 ), 0 ); }
vec4 csColor( int at, vec2 uv ) { vec4 row = csRow( at ); return texture( csColorLayers, vec3( uv * row.yz, row.x ) ); }
`
const NORMALS = `
uniform highp sampler2DArray csNormalLayers;
vec4 csNormal( vec2 uv ) { vec4 row = csRow( 1 ); return texture( csNormalLayers, vec3( uv * row.yz, row.x ) ); }
`

/** Makes a shader read its pictures, tint and cut-out alpha from the arrays and the table. The last patch of its material. */
export function readArrays(shader, normals) {
  shader.vertexShader = `attribute highp uvec2 worldId;\nflat varying highp uint vCsRow;\n${shader.vertexShader}`
    .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvCsRow = worldId.x;')
  let fragment = shader.fragmentShader
  for (const name of ['map_fragment', 'normal_fragment_maps', 'alphatest_fragment']) fragment = fragment.replace(`#include <${name}>`, THREE.ShaderChunk[name])
  shader.fragmentShader = READ + (normals ? NORMALS : '') + fragment
    .replaceAll('texture2D( map, ', 'csColor( 0, ').replaceAll('texture2D(mirageLayerMap, ', 'csColor( 3, ').replaceAll('texture2D( normalMap, ', 'csNormal( ')
    .replaceAll('diffuseColor *= sampledDiffuseColor;', 'diffuseColor *= sampledDiffuseColor;\n\tdiffuseColor.rgb *= csRow( 2 ).rgb;')
    .replaceAll('diffuseColor.a < alphaTest', 'diffuseColor.a < csRow( 0 ).w')
  return shader
}

const white = colorSpace => {
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  texture.colorSpace = colorSpace
  texture.needsUpdate = true
  return texture
}

/**
 * The batches of a CS:GO map, with the interface createLocalWorldFromModel knows from map-world.mjs. Returns undefined
 * for other maps and where the graphics card cannot do it; the map is then drawn mesh by mesh.
 */
export function openSource1World(mapCode, renderer) {
  const gl = renderer?.getContext?.()
  if (!/^csgo_/.test(mapCode ?? '') || worldBatchesOff() || typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext) ||
      !renderer.extensions.has('WEBGL_compressed_texture_s3tc') || !renderer.extensions.has('WEBGL_compressed_texture_s3tc_srgb')) return undefined
  const owned = []
  let batches
  const dispose = () => {
    batches?.dispose()
    batches = undefined
    for (const release of owned.splice(0)) release()
  }
  return {
    active: true,
    begin: () => new Set(),
    attach() {},
    // The meshes get the map's materials first; build() then takes them as they are.
    covers: () => false,
    light() {},
    get batches() { return batches },
    own(release) { owned.push(release) },
    async ready() {},
    build(model, { sun }) {
      const lights = new Map(), materials = new Set()
      model.traverseVisible(node => {
        const light = node.isMesh && source1Light(node)
        if (light) { lights.set(node, light); materials.add(node.material) }
      })
      if (!materials.size) return undefined
      try {
        const plan = planPictures(materials), arrays = createArrays(renderer, plan)
        owned.push(arrays.dispose)
        const table = new THREE.DataTexture(packTable(plan.rows), plan.rows.size * ROW, 1, THREE.RGBAFormat, THREE.FloatType)
        table.needsUpdate = true
        const color = white(THREE.SRGBColorSpace), normal = white(THREE.NoColorSpace)
        for (const texture of [table, color, normal]) owned.push(() => texture.dispose())
        const samples = new Map()
        for (const [material, row] of plan.rows) if (!samples.has(row.key)) samples.set(row.key, { material, row })
        batches = takeWorldBatches(model, {
          renderer,
          describe(node) {
            const light = lights.get(node), row = plan.rows.get(node.material)
            if (!light || !row) return undefined
            const { geometry, material } = node, view = name => attributeView(geometry.getAttribute(name))
            return { material: row.id, key: { id: `${light}|${row.key}`, light, masked: material.alphaTest > 0, row: row.key },
              light: light === 'map' ? view('uv1') : undefined,
              paint: light === 'vertex' ? view(VERTEX_LIGHT_ATTRIBUTE) : material.mirageLayerMap ? view('_texcoord_4') : undefined,
              color: material.vertexColors ? view('color') : undefined }
          },
          materials(key, attributes) {
            const { material: source, row } = samples.get(key.row)
            return arrayMaterial(source, row, { arrays: arrays.textures, table, color, normal, sun, vertexColors: attributes.color })
          },
        })
        for (const mesh of batches.group.children) {
          renameAttributes(mesh.geometry)
          // The bake holds every shadow on these surfaces.
          mesh.receiveShadow = false
        }
        freePictures(model, plan)
        const stats = batches.stats()
        console.info(`${mapCode}: ${batches.meshes} meshes of ${plan.rows.size} materials in ${stats.length} batches (${batches.entries.length} ranges), ` +
          `${Math.round((arrays.bytes + batches.bytes) / 1024 ** 2)} MiB on the graphics card.`)
        return batches
      } catch (error) {
        dispose()
        console.warn(`${mapCode} is drawn mesh by mesh:`, error)
        return undefined
      } finally { lights.clear(); materials.clear() }
    },
    dispose,
  }
}

// The batches' own attribute names, back to those the materials read.
function renameAttributes(geometry) {
  const { attributes } = geometry
  const lit = Boolean(attributes.worldLight)
  for (const [from, to] of [['worldLight', 'uv1'], ['worldPaint', lit ? '_texcoord_4' : VERTEX_LIGHT_ATTRIBUTE], ['worldColor', 'color']]) {
    if (!attributes[from]) continue
    geometry.setAttribute(to, attributes[from])
    geometry.deleteAttribute(from)
  }
}

function arrayMaterial(source, row, { arrays, table, color, normal, sun, vertexColors }) {
  const uniforms = { csTable: { value: table }, csColorLayers: { value: arrays[row.base.array] }, ...(row.normal && { csNormalLayers: { value: arrays[row.normal.array] } }) }
  const material = source.clone()
  material.name = `csgo ${source.name}`
  material.onBeforeCompile = source.onBeforeCompile
  material.customProgramCacheKey = source.customProgramCacheKey
  // The same handles, so the editor's looks reach these surfaces as well.
  material.userData = { ...source.userData }
  material.vertexColors = Boolean(vertexColors)
  material.color.set(0xffffff)
  patchCsSurface(material, sun)
  patchCsDebugViews(material)
  // Stand-ins: they switch three's texture code on, the arrays are what it reads.
  material.map = color
  if (row.normal) material.normalMap = normal
  const prepare = material.onBeforeCompile, key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `${key}:arrays`
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    readArrays(shader, Boolean(row.normal))
  }
  if (!(material.alphaTest > 0)) return { material }
  // The shadow of a cut-out surface needs its picture too.
  const depth = new THREE.MeshDepthMaterial()
  depth.customProgramCacheKey = () => 'csgo-arrays'
  depth.onBeforeCompile = shader => { Object.assign(shader.uniforms, uniforms); readArrays(shader, false) }
  return { material, depth }
}

// The graphics card has the pictures now. Those no other surface shows can go.
function freePictures(model, plan) {
  const kept = new Set()
  model.traverse(node => {
    for (const material of [node.material].flat()) {
      if (material) for (const value of Object.values(material)) if (value?.isCompressedTexture) kept.add(value.mipmaps[0])
    }
  })
  for (const { pictures } of plan.arrays) for (const texture of pictures) if (!kept.has(texture.mipmaps[0])) texture.image?.close?.()
}

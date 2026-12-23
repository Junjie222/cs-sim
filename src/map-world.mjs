// A CS2 map's source-texture layer from open to dispose: it decides what the batches take over, starts the texture
// upload next to the scene's own load, and builds the batches once the scene's surfaces are known. Everything a map
// load, the scene builder and the view need goes through the one object openWorld returns.
import * as THREE from 'three'
import { attributeView, batchableMesh, takeWorldBatches, WorldBatchError, worldRenderingProblem } from './map-batches.mjs'
import { patchCsDebugViews } from './cs-look.mjs'
import { createNativeLight, createWorldLighting, packWorldVolumes, validateWorldLight, WORLD_LIGHT_FILES } from './map-native-light.mjs'
import { createWorldTable, packWorldTable, worldFeatures } from './map-material-table.mjs'
import { probeLightSource, releaseProbeLight } from './map-probe-light.mjs'
import { createWorldTextures, planWorldTextures } from './map-texture-arrays.mjs'
import { loadWorldPack, skippableImages, uncoveredMaterials } from './map-source-layer.mjs'
import { createWorldDepthMaterial, createWorldMaterial, worldBatchKey } from './map-world-shader.mjs'

export { WorldBatchError }

/** The World detail setting. Original keeps the renderer without the source textures. */
export const WORLD_DETAILS = Object.freeze({ original: 0, medium: 512, high: 1024, ultra: 2048 })
export const DEFAULT_WORLD_DETAIL = 'original'
export const normalizeWorldDetail = value => Object.hasOwn(WORLD_DETAILS, value) ? value : DEFAULT_WORLD_DETAIL

/** globalThis.strafeMapBatches = false (or 'off') keeps every map on the old path, for A/B checks. */
export const worldBatchesOff = () => globalThis.strafeMapBatches === false || globalThis.strafeMapBatches === 'off'

/** The pixel size of the largest texture file a map read should bring along; 0 asks for none. */
export const worldDetailPixels = detail => worldBatchesOff() ? 0 : WORLD_DETAILS[normalizeWorldDetail(detail)]

/**
 * A pack record of the layer's big files as something loadWorldPack can read: { name, size, stream() }. The file is
 * fetched only when it is streamed to the graphics card, and never held as a whole.
 */
export function worldStreamFile({ relativePath, url, size, bytes }) {
  return { name: relativePath.split('/').at(-1), size: bytes ? bytes.byteLength : size, webkitRelativePath: relativePath,
    async stream() {
      if (bytes) return new Blob([bytes]).stream()
      const response = await fetch(url)
      if (!response.ok || !response.body) throw new Error(`A map file changed while loading (${response.status}). Try again.`)
      return response.body
    } }
}

/** The layer's files among a map's records (their webkitRelativePath starts with `prefix`), as openWorld takes them. */
export function worldLayerFiles(files, prefix) {
  const find = name => files.find(file => file.webkitRelativePath === `${prefix}${name}`)
  const materials = find('source-textures/materials.json'), descriptor = find('source-light/light.json'), sky = find('source-skybox/skybox.json')
  if (!materials) return {}
  return { ...(sky && { skyboxFiles: { descriptor: sky, scene: find('source-skybox/skybox.glb'), ...worldLayerFiles(files, `${prefix}source-skybox/`) } }),
    worldFiles: { materials, vertices: find('source-textures/vertices.bin'), ...Object.fromEntries([512, 1024, 2048].map(size => [size, find(`source-textures/textures-${size}.bin`)])) },
    ...(descriptor && { worldLightFiles: { descriptor, ...Object.fromEntries(Object.entries(WORLD_LIGHT_FILES).map(([key, name]) => [key, find(`source-light/${name}`)])) } }) }
}

// Nodes that map-props.mjs lifts out of the scene to break or move them: they keep their own materials and images.
const PROP_NODES = /^wall_hole_(?:b_)?cover_sheetmetal\.|^nuke_window_|_window_additive_/

/** Triangles and base colour factors per glTF material, counted over the placed meshes of the pack's materials. */
export function worldUsage(json, pack) {
  const triangles = new Float64Array((json.materials ?? []).length), placed = new Map()
  for (const node of json.nodes ?? []) if (node.mesh !== undefined) placed.set(node.mesh, (placed.get(node.mesh) ?? 0) + 1)
  for (const [mesh, count] of placed) {
    for (const primitive of json.meshes?.[mesh]?.primitives ?? []) {
      if (!pack.materials[primitive.material] || pack.materials[primitive.material].skip) continue
      const accessor = json.accessors?.[primitive.indices ?? primitive.attributes?.POSITION]
      triangles[primitive.material] += count * Math.floor((accessor?.count ?? 0) / 3)
    }
  }
  return { triangles, factors: (json.materials ?? []).map(row => row.pbrMetallicRoughness?.baseColorFactor?.slice(0, 3)) }
}

const usesUv2 = row => row.layers.some(layer => layer.uv === 2 || layer.detail?.uv === 2) || row.overlay?.uv === 2 || row.generic.aoUv === 2 || row.generic.maskUv === 2 || row.generic.decal?.uv === 2 ||
  row.generic.emissive?.uv === 2 || row.generic.details.some(detail => detail.uv === 2 || detail.maskUv === 2)
const plainWhite = view => {
  const full = view.scale === 1 ? 1 : Math.round(1 / view.scale)
  for (let i = 0; i < view.count; i += 1) for (let c = 0; c < view.size; c += 1) if (view.array[view.offset + i * view.stride + c] !== full) return false
  return true
}
const axisScale = m => [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])]
const sideView = (array, size, count, scale) => array && { array, stride: size, offset: 0, size, count, scale }

/** What a mesh brings to its batch besides position, normal and UV. `unit` is the scale of the whole scene (a 3D sky's). */
export function worldPartOf(node, material, side, lightAttribute, unit = 1) {
  const geometry = node.geometry, count = geometry.getAttribute('position').count
  const light = lightAttribute ? attributeView(geometry.getAttribute(lightAttribute)) : undefined
  let paint, color, uv2
  if (material.layers.length > 1) paint = sideView(side?.paint, 4, count, 1 / 255) ?? attributeView(geometry.getAttribute('_texcoord_4'))
  else if (material.generic.foliage) paint = sideView(side?.params, 4, count, 1 / 255) ?? attributeView(geometry.getAttribute('_color_0'))
  if (paint && paint.size < 4) paint = undefined
  if ((material.family === 'E' || material.generic.paintColor) && geometry.getAttribute('color')) { color = attributeView(geometry.getAttribute('color')); if (plainWhite(color)) color = undefined }
  if (usesUv2(material)) uv2 = sideView(side?.uv2, 2, count, 1) ?? attributeView(geometry.getAttribute(lightAttribute === 'uv1' ? 'uv2' : 'uv1'))
  // The scale of the placement along the model's own axes; glTF's x, y, z are Source's y, z, x.
  const scale = material.scaleUv[0] || material.scaleUv[1] ? axisScale(node.matrixWorld.elements) : undefined
  const along = axis => axis ? scale[[2, 0, 1][axis - 1]] / unit : 1
  return { light, paint, color, uv2, depthBias: material.depthBias, ...(scale && { uvScale: [along(material.scaleUv[0]), along(material.scaleUv[1])] }) }
}

/**
 * Open the layer of a map. `files` holds the pack's records (see loadWorldPack) and `light` those of the native light.
 * Returns undefined when the map has no layer, the setting is Original or the graphics card cannot draw it: the old
 * path then runs unchanged. `place` puts a 3D sky's own space into the map's: { origin, scale, reference }.
 */
export async function openWorld({ files, light: lightFiles }, { renderer, mapCode, sceneSha256, detail = DEFAULT_WORLD_DETAIL, signal, place } = {}) {
  const cap = WORLD_DETAILS[normalizeWorldDetail(detail)]
  if (!files?.materials || !renderer || !cap || worldBatchesOff()) return undefined
  const problem = worldRenderingProblem(renderer)
  if (problem) { console.warn(`The source textures of ${mapCode} stay off: ${problem}.`); return undefined }
  let pack, lightLayer
  try { pack = await loadWorldPack(files, mapCode, sceneSha256) } catch (error) { console.warn(`The source textures of ${mapCode} stay off:`, error); return undefined }
  if (lightFiles?.descriptor && globalThis.strafeNativeLight !== false) {
    try { lightLayer = validateWorldLight(JSON.parse(await lightFiles.descriptor.text()), mapCode, sceneSha256) } catch (error) { console.warn(`The native light of ${mapCode} stays off:`, error) }
  }
  if (lightLayer && place) for (const row of lightLayer.volumes) row.worldToLocal = placedVolume(row.worldToLocal, place)
  return createWorld({ pack, lightLayer, lightFiles, renderer, cap, signal, mapCode, place })
}

// The scenery is cut into few pieces: it is never culled. What only shows from close by would cost its programs seconds
// to compile.
const SKY_CELL = [4000, 4000, 4000], SKY_LEAVES_OUT = { border: false, bevel: false, facing: false, layerDetail: false, detail: false, decal: false }

/** A light volume's world-to-local transform for a scene that stands at (p - origin) * scale + reference in the map. */
export function placedVolume(m, { origin, scale, reference }) {
  return [0, 1, 2].flatMap(axis => {
    const row = m.slice(axis * 4, axis * 4 + 3)
    return [...row.map(value => value / scale), m[axis * 4 + 3] + row.reduce((sum, value, i) => sum + value * (origin[i] - reference[i] / scale), 0)]
  })
}

const gridBounds = volumes => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const row of volumes) {
    const m = row.worldToLocal, scale = m[0] ** 2 + m[1] ** 2 + m[2] ** 2 || 1
    for (let corner = 0; corner < 8; corner += 1) {
      const local = [0, 1, 2].map(axis => (corner >> axis & 1 ? row.maxs : row.mins)[axis] - m[axis * 4 + 3])
      for (let axis = 0; axis < 3; axis += 1) {
        const value = (m[axis] * local[0] + m[4 + axis] * local[1] + m[8 + axis] * local[2]) / scale
        min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value)
      }
    }
  }
  return { min, max }
}

function createWorld({ pack, lightLayer, lightFiles, renderer, cap, signal, mapCode, place }) {
  let plan, textures, native, table, source, batches, probes, usage, failed = false, streaming, streamError, disposed = false
  let skipped = new Set(), kept = new Set()
  const owned = []
  const rows = new Map(), lights = new Map()
  const abort = new AbortController()
  signal?.addEventListener('abort', () => abort.abort(), { once: true })
  const release = () => {
    if (disposed) return
    disposed = true
    abort.abort()
    if (!place) globalThis.strafeWorldInfo = undefined
    releaseProbeLight(probes)
    for (const dispose of owned.splice(0)) dispose()
    batches?.dispose(); textures?.dispose(); native?.dispose(); table?.dispose()
  }
  const rowOf = node => {
    if (rows.has(node)) return rows.get(node)
    let row
    const at = source?.associations.get(node), material = at?.meshes === undefined ? undefined : source.json.meshes[at.meshes]?.primitives[at.primitives ?? 0]?.material
    const packed = pack?.materials[material]
    if (packed && !packed.skip && plan.materialArrays[material] && batchableMesh(node)) {
      const side = pack.vertices.get(at.meshes, at.primitives ?? 0)
      if (!side || side.count === node.geometry.getAttribute('position').count) row = { index: material, material: packed, side }
    }
    // Its images were never decoded, so the old path cannot draw it either.
    if (!row && material !== undefined && skipped.has(material)) throw new WorldBatchError(`Material ${material} (${packed?.shader}) was left to the batches, but "${node.name}" cannot join them.`)
    rows.set(node, row)
    return row
  }
  return {
    get active() { return !failed && Boolean(plan) },
    get batches() { return batches },
    /** What players and weapons read this map's probe light from (map-probe-light.mjs), once built. */
    get probes() { return probes },
    /**
     * Called with the GLB's JSON before its images are read. Plans the texture arrays, starts filling them and returns
     * the images only the batches use. A plan that fails leaves the map on the old path.
     */
    begin(json) {
      try {
        kept = uncoveredMaterials(json, pack, { exclude: node => PROP_NODES.test(node.name ?? '') })
        usage = worldUsage(json, pack)
        plan = planWorldTextures(pack.textures, pack.materials, { cap, triangles: usage.triangles, tiers: [...pack.tiers.keys()],
          maxLayers: renderer.getContext().getParameter(renderer.getContext().MAX_ARRAY_TEXTURE_LAYERS) })
        // A material the arrays cannot hold (mixed formats) stays on the old path with its images.
        for (const [index, material] of pack.materials.entries()) if (material && !material.skip && !plan.materialArrays[index]) kept.add(index)
        textures = createWorldTextures(renderer, plan, pack)
        if (lightLayer) {
          try { native = createNativeLight(renderer, lightLayer, lightFiles, gridBounds(lightLayer.volumes)) } catch (error) { console.warn(`The native light of ${mapCode} stays off:`, error) }
        }
        const start = performance.now()
        streaming = Promise.all([textures.stream({ signal: abort.signal }), native?.stream({ signal: abort.signal })]).then(() => {
          try { performance.measure('load:world textures', { start }) } catch { /* best-effort */ }
        })
        // Awaited in ready(); a scene that fails first must not leave the rejection unhandled.
        streaming.catch(error => { streamError = error })
        const images = skippableImages(json, pack, kept)
        for (const [index, material] of pack.materials.entries()) if (material && !material.skip && !kept.has(index)) skipped.add(index)
        return images
      } catch (error) {
        console.warn(`The source textures of ${mapCode} stay off:`, error)
        failed = true; plan = undefined; skipped = new Set()
        textures?.dispose(); native?.dispose()
        return new Set()
      }
    },
    /** The parsed GLB: { json, associations } of the glTF parser. */
    attach(parsed) { source = parsed },
    covers: node => !failed && Boolean(plan) && Boolean(rowOf(node)),
    /** Which UV set of a covered mesh holds its lightmap coordinates; undefined lights it from probes. */
    light(node, attribute) { if (attribute) lights.set(node, attribute) },
    /** The shared tint and strength of the probe light, once built. */
    get ambient() { return batches?.group.userData.worldLight?.ambient },
    get nativeLight() { return Boolean(native) },
    /** Something that goes when this world does. */
    own(dispose) { if (disposed) dispose(); else owned.push(dispose) },
    /**
     * Build the batches out of the covered meshes left in `model`. `lighting` is createWorldLighting's input without
     * `native`; `sky` are the uniforms of a 3D sky's materials.
     */
    build(model, lighting, sky) {
      const light = createWorldLighting({ ...lighting, native, volumeRows: pack.materials.length, lightMapIntensity: native ? Math.PI : lighting.lightMapIntensity })
      const volumes = native?.grid ? lightLayer.volumes : []
      const packed = packWorldTable(pack.materials, plan, pack.textures, { factors: usage.factors, extraRows: volumes.length })
      if (volumes.length) packWorldVolumes(volumes, lightLayer.files.probes, packed.data, packed.width, pack.materials.length)
      table = createWorldTable(packed)
      if (volumes.length && !sky) probes = probeLightSource({ native, table, volumeRows: pack.materials.length, ambient: light.ambient })
      const drawn = pack.materials.filter((material, index) => material && !material.skip && plan.materialArrays[index] && usage.triangles[index] > 0)
      const shared = { uniforms: { worldTable: { value: table } }, features: { ...worldFeatures(drawn), ...(sky && SKY_LEAVES_OUT) }, textures: textures.textures, blank: textures.blank, light, sky }
      batches = takeWorldBatches(model, {
        renderer, sky: Boolean(sky), ...(sky && { cell: SKY_CELL }),
        describe(node) {
          const row = rowOf(node)
          if (!row) return undefined
          const lightAttribute = row.side?.noLightmap ? undefined : lights.get(node)
          return { material: row.index, key: worldBatchKey(row.material, plan.materialArrays[row.index], Boolean(lightAttribute)), ...worldPartOf(node, row.material, row.side, lightAttribute, place?.scale) }
        },
        materials: (key, attributes) => ({ material: patchCsDebugViews(createWorldMaterial(key, shared, attributes)),
          depth: createWorldDepthMaterial(key, shared, 'depth'), distance: createWorldDepthMaterial(key, shared, 'distance') }),
      })
      if (!sky) batches.group.userData.worldLight = light
      const info = { cap: plan.cap, textures: textures.bytes, geometry: batches.bytes, light: native?.bytes ?? 0, batches: batches.stats().length, ranges: batches.entries.length, meshes: batches.meshes,
        nativeLight: Boolean(native) }
      if (!sky) globalThis.strafeWorldInfo = info
      console.info(`${sky ? '3D sky' : 'World detail'} ${plan.cap}: ${info.meshes} meshes in ${info.batches} batches (${info.ranges} ranges), ${Math.round((info.textures + info.geometry + info.light) / 1024 ** 2)} MiB on the graphics card.`)
      // The parsed scene and the layer's own description are only needed to build.
      source = undefined; rows.clear(); lights.clear(); usage = undefined
      return batches
    },
    /** Resolves when every texture is on the graphics card. */
    async ready() {
      if (failed || !streaming) return
      try { await streaming } catch { /* reported below */ }
      pack = undefined
      if (streamError) throw streamError.name === 'AbortError' ? streamError : new WorldBatchError('The source textures could not be read.', { cause: streamError })
    },
    dispose: release,
  }
}

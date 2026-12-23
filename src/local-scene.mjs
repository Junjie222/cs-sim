import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { PLAYER_RADIUS, STAND_HEIGHT } from './movement.mjs'
import { bakeStaticSkins, batchStaticMap, compactSharedGeometry, releaseGeometryAfterUpload } from './static-map.mjs'
import { patchCsEffectCard } from './cs-effects.mjs'
import { collectPieces } from './map-breakables.mjs'
import { restoreMirageMaterialLayers } from './mirage-materials.mjs'
import { addGlow, addSource1Fog, beachFoam, hasVertexLight, liftOverlay, lightFromVertices, mirrorSky, skyboxFog, skyboxMaterial } from './cs-source1.mjs'
import { patchWindow, windowMaterials } from './cs-windows.mjs'
import { sortOpaqueDraws } from './static-map-materials.mjs'
import { boundedImageLoader, decodePreparedMapBitmap, disposePreparedMapBitmap } from './map-textures.mjs'
import prepared from './prepared-catalog.cjs'
import { MAP_LOCATIONS_LIMIT, parseMapLocations } from './map-locations.mjs'
import { authoredExposure, bakedAmbientHemisphere, bakedBrightness, CS_BAKED_LIGHTING_LIMITS, CS_IRRADIANCE_RGBM_FILE,
  CS_STATIONARY_COOKIES_FILE, CS_STATIONARY_FILE, CS_STATIONARY_LIMITS, CS_STATIONARY_PARAMS, CS_STATIONARY_SHADOWS_FILE,
  CS_SUN_SHADOW_FILE, stationaryLightGrid, stationaryLightTexels, sunShadowFilter, validateStationaryLights, environmentLut, environmentSun, environmentTonemap,
  hemisphereFromAmbient, skyAmbient, tonemapUniforms } from './cs-environment.mjs'
import { createLutTexture, patchCsDebugViews } from './cs-look.mjs'
import { patchCsSurface } from './cs-surface.mjs'
import { panoramaHarmonics, worldFogValues } from './map-fog.mjs'
import { EYE_RATIO } from './eye-exposure.mjs'
import { ambientProbeSource } from './map-ambient.mjs'

export const MAX_LOCAL_SCENE_TEXT_BYTES = 1024 ** 2
export const MAX_LOCAL_SCENE_GLB_BYTES = 448 * 1024 ** 2

const MAX_SOLIDS = 4096
const MAX_LOCAL_COORDINATE = 100000
const MAX_GLTF_DEFINITIONS = 50000
const MAX_ACCESSOR_COUNT = 8000000
const MAX_ACCESSOR_ELEMENTS = 128000000
const ACCESSOR_SIZES = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT2', 4], ['MAT3', 9], ['MAT4', 16]])
const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942
const MAX_GLTF_JSON_BYTES = 32 * 1024 ** 2
const SPAWN_TOLERANCE = 0.00001
const IDENTIFIER = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const HEX_COLOR = /^#[a-f\d]{6}$/i
const IMAGE_MIME = /^image\/(?:jpeg|png|webp)$/i
const IMAGE_DATA = /^data:image\/(?:jpeg|png|webp);base64,[a-z\d+/]+={0,2}$/i
const BUFFER_DATA = /^data:(?:application\/(?:octet-stream|gltf-buffer))?;base64,[a-z\d+/]+={0,2}$/i

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function identifier(value, label) {
  if (typeof value !== 'string' || value.length > 60 || !IDENTIFIER.test(value)) {
    throw new Error(`${label} must use lowercase letters, numbers, and single hyphens, with a maximum of 60 characters.`)
  }
  return value
}

function labelText(value, label, max, optional = false) {
  if (value === undefined && optional) return ''
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.trim().length > max) {
    throw new Error(`${label} must contain 1–${max} characters.`)
  }
  return value.trim()
}

function finite(value, bound = MAX_LOCAL_COORDINATE) {
  return Number.isFinite(value) && Math.abs(value) <= bound
}

function solidBox(value, index) {
  if (!plainObject(value)) throw new Error(`Solid ${index + 1} must be a collision box.`)
  const { x, y, z, w, h, d } = value
  if (![w, h, d].every(size => finite(size, 2 * MAX_LOCAL_COORDINATE) && size > 0)) {
    throw new Error(`Solid ${index + 1} must have positive w, h, and d dimensions.`)
  }
  if (!finite(x) || !finite(y) || !finite(z) ||
      Math.abs(x) + w / 2 > MAX_LOCAL_COORDINATE ||
      Math.abs(y) + h / 2 > MAX_LOCAL_COORDINATE ||
      Math.abs(z) + d / 2 > MAX_LOCAL_COORDINATE) {
    throw new Error(`Solid ${index + 1} is outside the local scene coordinate range.`)
  }
  return { x, y, z, w, h, d }
}

function spawnPose(value, solids, label) {
  if (!plainObject(value)) throw new Error(`${label} must be a pose.`)
  const { x, y, z, yaw = 0, pitch = 0 } = value
  if (!finite(x) || !finite(y) || !finite(z) || !finite(yaw, Math.PI) || !finite(pitch, Math.PI / 2)) {
    throw new Error(`${label} requires finite x, y, z and angles in radians.`)
  }

  let floor = null
  for (const box of solids) {
    if (Math.abs(x - box.x) >= box.w / 2 + PLAYER_RADIUS - SPAWN_TOLERANCE ||
        Math.abs(z - box.z) >= box.d / 2 + PLAYER_RADIUS - SPAWN_TOLERANCE) continue
    const top = box.y + box.h / 2
    if (y + STAND_HEIGHT > box.y - box.h / 2 + SPAWN_TOLERANCE && y < top - SPAWN_TOLERANCE) {
      throw new Error(`${label} intersects a solid. Leave room for a standing player.`)
    }
    if (Math.abs(y - top) <= SPAWN_TOLERANCE) floor = Math.max(floor ?? -Infinity, top)
  }
  if (floor === null) throw new Error(`${label} must stand on top of a collision box.`)

  return { x, y: floor, z, yaw, pitch }
}

function sceneMatchSpawns(value, spawn, solids) {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length !== 2 ||
      !Array.isArray(value[0]) || value[0].length !== 4 ||
      !Array.isArray(value[1]) || value[1].length !== 5) {
    throw new Error('matchSpawns must contain four ally spawn poses and five opponent spawn poses.')
  }

  const occupied = [spawn]
  return value.map((team, side) => team.map((position, index) => {
    const label = `${side === 0 ? 'Ally' : 'Opponent'} spawn ${index + 1}`
    const point = spawnPose(position, solids, label)
    if (occupied.some(other => Math.abs(point.x - other.x) < 2 * PLAYER_RADIUS &&
        Math.abs(point.z - other.z) < 2 * PLAYER_RADIUS &&
        Math.abs(point.y - other.y) < STAND_HEIGHT)) {
      throw new Error(`${label} overlaps another spawn.`)
    }
    occupied.push(point)
    return point
  }))
}

export function parseLocalScene(text) {
  if (typeof text !== 'string' || text.length > MAX_LOCAL_SCENE_TEXT_BYTES ||
      new TextEncoder().encode(text).length > MAX_LOCAL_SCENE_TEXT_BYTES) {
    throw new Error('Local scene JSON must fit within 1 MiB.')
  }

  let value
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('The scene sidecar is not valid JSON.')
  }
  if (!plainObject(value) || value.version !== 1) throw new Error('The scene sidecar requires version 1.')
  const id = identifier(value.id, 'Scene id')
  const name = labelText(value.name, 'Scene name', 80)
  const description = labelText(value.description, 'Scene description', 200, true) || 'Imported local scene.'
  const sky = value.sky ?? '#8497ad'
  if (typeof sky !== 'string' || !HEX_COLOR.test(sky)) throw new Error('Scene sky must be a six-digit hex color.')
  if (!Array.isArray(value.solids) || value.solids.length < 1 || value.solids.length > MAX_SOLIDS) {
    throw new Error(`The scene sidecar requires 1–${MAX_SOLIDS} collision boxes in solids.`)
  }
  const solids = value.solids.map(solidBox)
  const spawn = spawnPose(value.spawn, solids, 'Scene spawn')
  const seen = new Set(['spawn'])
  const rawCheckpoints = value.checkpoints ?? []
  if (!Array.isArray(rawCheckpoints) || rawCheckpoints.length > 64) {
    throw new Error('The scene sidecar supports up to 64 checkpoints.')
  }
  const checkpoints = [{ ...spawn, id: 'spawn', name: 'Spawn', description: 'Return to the scene spawn.' }]
  for (const [index, raw] of rawCheckpoints.entries()) {
    if (!plainObject(raw)) throw new Error(`Checkpoint ${index + 1} must be an object.`)
    const pointId = identifier(raw.id, `Checkpoint ${index + 1} id`)
    if (seen.has(pointId)) throw new Error(`Checkpoint id "${pointId}" is duplicate or reserved.`)
    seen.add(pointId)
    const pointName = labelText(raw.name, `Checkpoint ${pointId} name`, 80)
    const detail = labelText(raw.description, `Checkpoint ${pointId} description`, 200, true) || 'Start at this checkpoint.'
    checkpoints.push({ ...spawnPose(raw, solids, `Checkpoint ${pointId}`), id: pointId, name: pointName, description: detail })
  }

  return {
    id: `local-${id}`,
    kind: 'local',
    name,
    description,
    palette: { sky, fog: sky, accent: '#e4b777', secondary: '#76d9ca', ground: '#888f98', wall: '#a6adb4' },
    spawn,
    checkpoints,
    solids,
    matchSpawns: sceneMatchSpawns(value.matchSpawns, spawn, solids),
  }
}

function parseGlbChunks(bytes) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 20 || bytes.byteLength > MAX_LOCAL_SCENE_GLB_BYTES) {
    throw new Error('Select a GLB file that fits within 448 MiB.')
  }
  const layout = new DataView(bytes)
  if (layout.getUint32(0, true) !== GLB_MAGIC || layout.getUint32(4, true) !== 2 ||
      layout.getUint32(8, true) !== bytes.byteLength) {
    throw new Error('The file has an invalid GLB 2.0 header.')
  }
  if (layout.getUint32(16, true) !== JSON_CHUNK) {
    throw new Error('A GLB file must begin with a JSON chunk.')
  }

  let jsonLength
  let binaryLength = 0
  let binaryOffset = 0
  for (let start = 12; start < bytes.byteLength;) {
    if (start + 8 > bytes.byteLength) throw new Error('The GLB has a truncated chunk header.')
    const length = layout.getUint32(start, true)
    const type = layout.getUint32(start + 4, true)
    const end = start + 8 + length
    if (length % 4 !== 0 || end > bytes.byteLength) throw new Error('The GLB has invalid chunk bounds.')
    if (type === JSON_CHUNK) {
      if (start !== 12 || length === 0 || length > MAX_GLTF_JSON_BYTES) throw new Error('The GLB has an invalid JSON chunk.')
      jsonLength = length
    }
    if (type === BIN_CHUNK) {
      if (start !== 20 + jsonLength || length === 0) throw new Error('The GLB has an invalid BIN chunk.')
      binaryLength = length
      binaryOffset = start + 8
    }
    start = end
  }

  let json
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes, 20, jsonLength)))
  } catch {
    throw new Error('The GLB JSON chunk could not be decoded.')
  }
  if (!plainObject(json) || json.asset?.version !== '2.0' ||
      (json.asset.minVersion !== undefined && json.asset.minVersion !== '2.0')) {
    throw new Error('The model requires an unsupported glTF version.')
  }
  return { json, binaryLength, binaryOffset }
}

function definitions(json, name) {
  const values = json[name] ?? []
  if (!Array.isArray(values) || values.length > MAX_GLTF_DEFINITIONS || !values.every(plainObject)) {
    throw new Error(`The GLB contains invalid ${name} definitions.`)
  }
  return values
}

function embeddedResources(json, binaryLength, maxAccessorElements) {
  const sizes = definitions(json, 'buffers').map(({ byteLength, uri }, index) => {
    if (uri !== undefined && (typeof uri !== 'string' || !BUFFER_DATA.test(uri))) {
      throw new Error('GLB buffers must be embedded in the file.')
    }
    if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > MAX_LOCAL_SCENE_GLB_BYTES) {
      throw new Error('The GLB contains an invalid buffer size.')
    }
    if (uri === undefined) {
      if (index !== 0 || byteLength > binaryLength || binaryLength - byteLength > 3) {
        throw new Error('The GLB BIN chunk does not match the buffer declaration.')
      }
    } else {
      const base64 = uri.slice(uri.indexOf(',') + 1)
      const octets = Math.floor(base64.replace(/=+$/, '').length * 3 / 4)
      if (octets !== byteLength) throw new Error('The GLB contains an incorrect embedded buffer size.')
    }
    return byteLength
  })

  const views = definitions(json, 'bufferViews')
  for (const { buffer, byteOffset = 0, byteLength } of views) {
    if (!Number.isInteger(buffer) || sizes[buffer] === undefined ||
        !Number.isInteger(byteOffset) || byteOffset < 0 ||
        !Number.isInteger(byteLength) || byteLength <= 0 || byteOffset + byteLength > sizes[buffer]) {
      throw new Error('The GLB contains a buffer view outside its embedded buffer.')
    }
  }

  for (const { uri, mimeType, bufferView } of definitions(json, 'images')) {
    if (uri !== undefined) {
      if (typeof uri !== 'string' || !IMAGE_DATA.test(uri)) {
        throw new Error('GLB images must use embedded PNG, JPEG, or WebP data.')
      }
    } else if (!Number.isInteger(bufferView) || !views[bufferView] || !IMAGE_MIME.test(mimeType)) {
      throw new Error('The GLB contains an invalid embedded image.')
    }
  }
  let elements = 0
  for (const { count, type } of definitions(json, 'accessors')) {
    const size = ACCESSOR_SIZES.get(type)
    if (!size || !Number.isInteger(count) || count < 1 || count > MAX_ACCESSOR_COUNT) {
      throw new Error('The GLB contains an invalid accessor type or count.')
    }
    elements += count * size
    if (elements > maxAccessorElements) throw new Error('The GLB scene has too many geometry or animation elements.')
  }
}

function validateGraph(json) {
  const nodes = definitions(json, 'nodes')
  const scenes = definitions(json, 'scenes')
  const meshes = definitions(json, 'meshes')
  const sceneIndex = json.scene ?? 0
  if (!Number.isInteger(sceneIndex) || !scenes[sceneIndex] || meshes.length === 0) {
    throw new Error('The GLB must contain a scene with visible mesh geometry.')
  }

  // Bound tree depth as the renderer traverses descendants recursively.
  const state = new Uint8Array(nodes.length)
  function check(nodeIndex, depth) {
    if (!Number.isInteger(nodeIndex) || nodes[nodeIndex] === undefined) throw new Error('The GLB refers to a missing node.')
    if (state[nodeIndex] === 1) throw new Error('The GLB contains a node hierarchy cycle.')
    if (state[nodeIndex] === 2) return
    if (depth > 128) throw new Error('The GLB scene hierarchy is too deep.')
    state[nodeIndex] = 1
    const children = nodes[nodeIndex].children ?? []
    if (!Array.isArray(children) || children.length > nodes.length) throw new Error('The GLB contains an invalid node child list.')
    for (const index of children) check(index, depth + 1)
    state[nodeIndex] = 2
  }
  for (const scene of scenes) {
    const roots = scene.nodes ?? []
    if (!Array.isArray(roots) || roots.length > nodes.length) throw new Error('The GLB contains an invalid scene root list.')
    for (const index of roots) check(index, 0)
  }
  for (let index = 0; index < nodes.length; index += 1) check(index, 0)
}

function checkedGlb(bytes, { maxAccessorElements = MAX_ACCESSOR_ELEMENTS } = {}) {
  const chunks = parseGlbChunks(bytes)
  embeddedResources(chunks.json, chunks.binaryLength, maxAccessorElements)
  validateGraph(chunks.json)
  return chunks
}

export function validateLocalGlb(bytes, options) {
  checkedGlb(bytes, options)
}

export async function loadEmbeddedGlb(bytes, options) {
  const { json, binaryOffset } = checkedGlb(bytes, options)
  const manager = new THREE.LoadingManager().setURLModifier(url => {
    if (url.startsWith('blob:') || IMAGE_DATA.test(url) || BUFFER_DATA.test(url)) return url
    throw new Error('The GLB attempted to load a resource outside its embedded data.')
  })
  const loader = new GLTFLoader(manager)
  const boundedImages = options?.textureBudget && typeof createImageBitmap === 'function'
    ? boundedImageLoader(json, bytes, binaryOffset, options.textureBudget,
      { releasable: options.releaseAfterUpload === true, contentKeys: options.contentKeys === true, skip: options.world?.begin(json) })
    : null
  // Three's binary extension slices the entire BIN chunk before slicing the
  // vertex views. The original GLB is already validated, so ordinary embedded
  // models can read each needed region straight from it.
  let binary = binaryOffset && json.buffers?.[0] && !json.buffers[0].uri && !json.buffers[0].type &&
      !(Array.isArray(json.extensionsUsed) && json.extensionsUsed.some(name => name === 'EXT_meshopt_compression' || name === 'KHR_meshopt_compression'))
    ? bytes : null
  if (binary) loader.register(() => ({
    name: 'STRAFE_embedded_views',
    loadBufferView(index) {
      const view = json.bufferViews[index]
      if (!binary || view.buffer !== 0) return null
      const start = binaryOffset + (view.byteOffset ?? 0)
      return Promise.resolve(binary.slice(start, start + view.byteLength))
    },
  }))
  if (boundedImages) loader.register(boundedImages.plugin)
  try {
    const bindBody = binary && options?.preparePov?.(json)
    const result = await loader.parseAsync(binary ? json : bytes, '')
    if (bindBody) result.setPainted = await bindBody(result.parser)
    if (options?.orphanNodes) result.orphans = await loadOrphanNodes(json, result.parser, options.orphanNodes)
    boundedImages?.own(result.scene)
    // Which glTF mesh and material each node came from: the map's source textures are listed by those numbers.
    options?.world?.attach({ json, associations: result.parser.associations })
    return result
  } catch (error) {
    boundedImages?.close()
    throw new Error('The GLB could not be loaded. Re-export it with embedded images and without mesh or texture compression.', { cause: error })
  } finally {
    binary = null
    boundedImages?.releaseInput()
  }
}

// Source 2 exports keep some meshes (CS2 agents' first-person sleeves) as nodes
// that no glTF scene references, so the loader never builds them on its own.
function loadOrphanNodes(json, parser, pattern) {
  const reachable = new Set()
  const walk = index => {
    if (reachable.has(index) || !json.nodes?.[index]) return
    reachable.add(index)
    for (const child of json.nodes[index].children ?? []) walk(child)
  }
  for (const scene of json.scenes ?? []) for (const root of scene.nodes ?? []) walk(root)
  const wanted = (json.nodes ?? []).flatMap((node, index) =>
    !reachable.has(index) && node.mesh !== undefined && pattern.test(node.name ?? '') ? [index] : [])
  return Promise.all(wanted.map(index => parser.getDependency('node', index)))
}

async function loadPreparedHavenPng(blob, name, dimensionLimit, colorSpace = THREE.SRGBColorSpace, byteLimit = 2 * 1024 ** 2) {
  if (!(blob instanceof Blob) || blob.size < 24 || blob.size > byteLimit) {
    throw new Error('Invalid prepared Haven texture.')
  }
  const header = new DataView(await blob.slice(0, 24).arrayBuffer())
  const width = header.getUint32(16)
  const height = header.getUint32(20)
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(12) !== 0x49484452 || width < 1 || height < 1 || width > dimensionLimit || height > dimensionLimit) {
    throw new Error('The prepared Haven texture has invalid PNG dimensions.')
  }
  const bitmap = await decodePreparedMapBitmap(blob)
  const texture = new THREE.Texture(bitmap)
  texture.name = name
  texture.colorSpace = colorSpace
  texture.flipY = false
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.needsUpdate = true
  return texture
}

export function loadHavenTerrainTexture(blob) {
  return loadPreparedHavenPng(blob, 'Stone_M1_RoughStoneTiles_DF', 4096)
}

export const SKY_PANORAMA_FILE = 'sky-panorama.png'

// The sky panorama from bake-sky.py: column u faces Source azimuth -360u (from +x towards +y) and the top row is
// the zenith. The sphere's own UVs run the other way round from -X, so the texture is mirrored and shifted a
// quarter turn onto them.
export async function loadMapSkyPanorama(blob, code) {
  if (!(blob instanceof Blob) || blob.name !== SKY_PANORAMA_FILE) return undefined
  const texture = await loadPreparedHavenPng(blob, `${code} sky`, 2048, THREE.SRGBColorSpace, 8 * 1024 ** 2)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.repeat.set(-1, -1)
  texture.offset.set(0.25, 1)
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.userData.horizon = skyHorizonColor(texture.image)
  return texture
}

// The average colour just above the horizon, for fog and the background behind the sky.
function skyHorizonColor(image) {
  if (typeof OffscreenCanvas !== 'function' || !image) return undefined
  try {
    const canvas = new OffscreenCanvas(64, 32)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0, 64, 32)
    const { data } = context.getImageData(0, 14, 64, 2)
    const sum = [0, 0, 0]
    for (let index = 0; index < data.length; index += 4) for (let channel = 0; channel < 3; channel++) sum[channel] += data[index + channel]
    const count = data.length / 4
    return new THREE.Color().setRGB(sum[0] / count / 255, sum[1] / count / 255, sum[2] / count / 255, THREE.SRGBColorSpace)
  } catch {
    return undefined
  }
}

// A camera-centred sphere drawn at the far plane behind the world. Its name and material colour let the editor's
// looks dim and fog it like the gradient sky.
export function createSkyPanorama(texture) {
  const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.BackSide, depthWrite: false, fog: false,
    toneMapped: false })
  material.customProgramCacheKey = () => 'cs-sky-panorama'
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      vec4 mvPosition = vec4( mat3( viewMatrix ) * transformed, 1.0 );
      gl_Position = projectionMatrix * mvPosition;
      gl_Position.z = gl_Position.w;`)
    // The picture has the map's fixed exposure in it; the eye's is on top of that (1 on every map without).
    shader.uniforms.csEyeRatio = EYE_RATIO
    shader.fragmentShader = `uniform float csEyeRatio;\n${shader.fragmentShader}`
      .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb *= csEyeRatio;')
  }
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), material)
  sky.name = 'Daylight sky'
  sky.frustumCulled = false
  sky.renderOrder = 1000
  return sky
}

export const BAKED_LIGHTING_FILE = 'baked-irradiance.png'
// bake-lightmap.py stores irradiance / (sun brightness * BAKED_LIGHT_RANGE).
export const BAKED_LIGHT_RANGE = 2

const BAKED_SUN = 'getDirectionalLightInfo( directionalLight, directLight );'

// Where the cubic B-spline's taps sit, in texels of the sun-shadow layer, relative to the textbook positions. VRF
// (lighting.slang SampleLightmapShadowsBicubic) puts them one texel lower on CS2's atlas; a uniform so it can be checked
// against a reference (window.strafeCsShadowTapShift in the app).
export const CS_SUN_SHADOW_TAP_SHIFT = { value: -1 }

// 1 while the World page has moved the sun (sun-placement.mjs): the baked sun shadow belongs to the map's own sun, so
// every baked surface takes the sun's live shadow map instead. Shared by every baked program; the view sets it per draw.
export const CS_SUN_RELIGHT = { value: 0 }
const SUN_RELIGHT = `
  uniform float csSunRelight;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    float csRelightSunVisibility() {
      DirectionalLightShadow sunShadow = directionalLightShadows[ 0 ];
      return getShadow( directionalShadowMap[ 0 ], sunShadow.shadowMapSize, 1.0, sunShadow.shadowBias,
        sunShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] );
    }
  #endif
`

// The baked sun shadow of the CS2-fidelity layer, ported from VRF (MIT) lighting.slang SampleLightmapShadows and
// SampleLightmapShadowsBicubic: four bilinear taps at LOD 0 weighted as a cubic B-spline when CS2's atlas is wider than
// 4096 (CS_SUN_SHADOW_BICUBIC), else one tap.
const SUN_SHADOW_SAMPLER = `
  uniform sampler2D csSunShadow;
  uniform float csSunShadowTapShift;
  float csSampleSunShadow( vec2 uv ) {
    #ifdef CS_SUN_SHADOW_BICUBIC
      vec2 size = vec2( textureSize( csSunShadow, 0 ) );
      vec2 texel = uv * size - 0.5;
      vec2 base = floor( texel );
      vec2 f = texel - base;
      vec2 f2 = f * f;
      vec2 f3 = f2 * f;
      vec2 w0 = ( -f3 + 3.0 * f2 - 3.0 * f + 1.0 ) / 6.0;
      vec2 w1 = ( 3.0 * f3 - 6.0 * f2 + 4.0 ) / 6.0;
      vec2 w2 = ( -3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0 ) / 6.0;
      vec2 w3 = f3 / 6.0;
      vec2 g0 = w0 + w1;
      vec2 g1 = w2 + w3;
      vec2 uv0 = ( base + w1 / g0 - 0.5 + csSunShadowTapShift ) / size;
      vec2 uv1 = ( base + w3 / g1 + 1.5 + csSunShadowTapShift ) / size;
      return textureLod( csSunShadow, uv0, 0.0 ).r * g0.x * g0.y +
        textureLod( csSunShadow, vec2( uv1.x, uv0.y ), 0.0 ).r * g1.x * g0.y +
        textureLod( csSunShadow, vec2( uv0.x, uv1.y ), 0.0 ).r * g0.x * g1.y +
        textureLod( csSunShadow, uv1, 0.0 ).r * g1.x * g1.y;
    #else
      return textureLod( csSunShadow, uv, 0.0 ).r;
    #endif
  }
`

// CS2 gives many triangles no real lightmap chart: props, fences and window bars, and on Dust2 whole out-of-bounds roof
// quads, have all three corners on one atlas point (on a texel corner) or on a line a few texels long. Their texels say
// nothing about the triangle, so open roofs came out as a mosaic of lit and shadowed 2x2-pixel cells: interpolating
// three equal coordinates still jitters by a rounding error, so a plain fwidth == 0 test flipped per pixel quad between
// the one-tap and the (shifted) B-spline reading. Such fragments are told apart by their atlas density, the lightmap
// area per world area across the pixel (it does not depend on the view angle), and take the sun's static whole-map
// shadow map instead, at full strength like the bake (receiveShadow stays off on lightmapped meshes; the map and its
// coordinates are bound in every lit program). CS_COLLAPSED_UV_PER_METRE is about half a texel per metre on CS2's
// 8192 atlas: real charts have two or more, and the rounding jitter of a point stays below it beyond ~0.6 m.
const COLLAPSED_SUN_SHADOW = `
  #define CS_COLLAPSED_UV_PER_METRE 6.0e-5
  bool csLightmapCollapsed( vec2 uv ) {
    vec2 uvX = dFdx( uv );
    vec2 uvY = dFdy( uv );
    float uvArea = abs( uvX.x * uvY.y - uvX.y * uvY.x );
    float worldArea = length( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
    return uvArea <= CS_COLLAPSED_UV_PER_METRE * CS_COLLAPSED_UV_PER_METRE * worldArea;
  }
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    float csStaticSunVisibility() {
      DirectionalLightShadow sunShadow = directionalLightShadows[ 0 ];
      return getShadow( directionalShadowMap[ 0 ], sunShadow.shadowMapSize, 1.0, sunShadow.shadowBias,
        sunShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] );
    }
  #endif
`

// Inverse-square light with a clamped near distance: Karis, "Real Shading in Unreal Engine 4" (2013);
// Lagarde and de Rousiers, "Moving Frostbite to PBR" (2014).
const LAMP = /* glsl */`
// Unit vector along v. Where v has no length there is no direction, so the caller says what to use.
vec3 lmDirection( vec3 v, float squared, vec3 otherwise ) {
  return squared > 1e-12 ? v * inversesqrt( squared ) : otherwise;
}

float lampReach( vec4 place, vec4 fades, vec4 axis, vec4 tube, vec3 point, float depth, out vec3 toLamp ) {
  float reach = 1.0;
  if ( fades.x > 0.0 ) reach = clamp( depth * fades.x, 0.0, 1.0 );
  if ( fades.y > 0.0 ) reach *= clamp( ( 1.0 - depth ) * fades.y, 0.0, 1.0 );

  toLamp = place.xyz;
  if ( place.w == 0.0 ) return reach;

  vec3 offset = place.xyz - point;
  float squared = dot( offset, offset );
  // A point inside the lamp counts as straight in front of it.
  toLamp = lmDirection( offset, squared, - axis.xyz );

  // Same as min( 1, place.w / squared ), but the divisor is never 0.
  reach *= place.w / max( squared, place.w );
  reach *= clamp( fades.z + fades.w * sqrt( squared ), 0.0, 1.0 );

  // The nearest point of the tube is place + along * tube, with along in -1..1. A tube without length gives 0.
  float along = clamp( - dot( offset, tube.xyz ) / max( dot( tube.xyz, tube.xyz ), 1e-12 ), - 1.0, 1.0 );
  vec3 nearest = offset + along * tube.xyz;
  float c = dot( axis.xyz, lmDirection( nearest, dot( nearest, nearest ), - axis.xyz ) );
  return reach * clamp( axis.w + tube.w * c, 0.0, 1.0 );
}
`;

// Superellipse barn doors: Gritz, "uberlight", in Apodaca and Gritz, "Advanced RenderMan" (1999);
// Pellacini and Vidimce, "Cinematic Lighting", GPU Gems (2004).
const MASK = /* glsl */`
// How many times the superellipse with half axes 1 has to grow to pass through p: ( x^n + y^n )^( 1/n ), p >= 0.
// The larger side is taken out first, so a high power of a small number cannot vanish.
float lmGrowth( vec2 p, float n ) {
  float large = max( max( p.x, p.y ), 1e-6 );
  return large * pow( 1.0 + pow( min( p.x, p.y ) / large, n ), 1.0 / n );
}

float lampMask( vec4 shape, vec2 at ) {
  vec2 p = abs( at );

  if ( shape.z <= 0.0 ) {
    vec2 lit = clamp( ( 1.0 - p ) / max( 1.0 - shape.xy, 1e-6 ), 0.0, 1.0 );
    lit *= lit * ( 3.0 - 2.0 * lit );
    return lit.x * lit.y;
  }

  float n = 2.0 / max( shape.z, 0.01 );
  float outer = lmGrowth( p, n );
  float inner = max( lmGrowth( p / max( shape.xy, 1e-4 ), n ), 1e-3 );
  // With the point at distance 1 along its ray, the edges are crossed at 1 / inner and 1 / outer.
  // This is ( 1 / outer - 1 ) / ( 1 / outer - 1 / inner ) without the divisions: 1 at the inner edge, 0 at the outer.
  // The lower limits light the centre and make a hard end where the edges coincide.
  float lit = clamp( inner * ( 1.0 - outer ) / max( inner - outer, 1e-6 ), 0.0, 1.0 );
  return lit * lit * ( 3.0 - 2.0 * lit );
}
`;

// CS2's stationary lights (light_barn and light_omni2 with directlight 3): lit live, their shadows baked into the
// G/B/A channels of direct_light_shadows. What a lamp gives a point is its colour * its reach (distance,
// angle and depth) * its mask or cookie * (1 - baked shadow) * N.L, added to the baked irradiance; nothing outside its beam
// or its box. tools/cs2/install-stationary-lights.py writes the 15 numbers rows of each lamp. Positions are in Source
// units; the scene frame is Source (y, z, x) in metres. Diffuse only.
// Each fragment loops only over its cell's light list (stationaryLightGrid): the lights whose bounding sphere reaches
// its column, in the same order, so the sum is the one the full loop gives. On Train a fragment tests about 1.4 lights
// instead of all 34, and a third of the lightmapped area has an empty list and skips the shadow fetch too.
const STATIONARY_LIGHTS_VERTEX = `
  varying vec3 csStationaryWorld;
`
const STATIONARY_LIGHTS_WORLD = `
  {
    vec4 csWorld = vec4( transformed, 1.0 );
    #ifdef USE_BATCHING
      csWorld = batchingMatrix * csWorld;
    #endif
    #ifdef USE_INSTANCING
      csWorld = instanceMatrix * csWorld;
    #endif
    csStationaryWorld = ( modelMatrix * csWorld ).xyz;
  }
`
const STATIONARY_LIGHTS_FRAGMENT = `
  uniform highp sampler2D csStationaryData;
  uniform highp usampler2D csStationaryGrid;
  uniform vec3 csStationaryGridFrame;
  uniform sampler2D csStationaryShadows;
  #ifdef CS_STATIONARY_COOKIES
    uniform sampler2D csStationaryCookies;
  #endif
  varying vec3 csStationaryWorld;
  vec4 csStationaryParam( int light, int index ) {
    return texelFetch( csStationaryData, ivec2( index, light ), 0 );
  }
  ${LAMP}
  ${MASK}
  vec3 csStationaryIrradiance( vec2 lightmapUv, vec3 worldNormal ) {
    vec3 p = vec3( csStationaryWorld.z, csStationaryWorld.x, csStationaryWorld.y ) * 39.37007874;
    vec3 total = vec3( 0.0 );
    // The cell's light list; outside the grid no light reaches.
    ivec2 cell = ivec2( floor( ( p.xy - csStationaryGridFrame.xy ) * csStationaryGridFrame.z ) );
    if ( any( lessThan( cell, ivec2( 0 ) ) ) || any( greaterThanEqual( cell, textureSize( csStationaryGrid, 0 ) ) ) ) return total;
    uvec2 lists = texelFetch( csStationaryGrid, cell, 0 ).rg;
    if ( lists == uvec2( 0u ) ) return total;
    vec3 n = normalize( vec3( worldNormal.z, worldNormal.x, worldNormal.y ) );
    vec4 baked = textureLod( csStationaryShadows, lightmapUv, 0.0 );
    while ( lists != uvec2( 0u ) ) {
      // The lowest listed light, so lights add up in the full loop's order. GLSL ES 3.00 has no findLSB; log2 of a
      // power of two is exact to well within the rounding.
      bool low = lists.x != 0u;
      uint list = low ? lists.x : lists.y;
      uint bit = list & ( ~list + 1u );
      if ( low ) lists.x ^= bit; else lists.y ^= bit;
      int i = ( low ? 0 : 32 ) + int( log2( float( bit ) ) + 0.5 );
      float visibility = 1.0 - dot( baked, csStationaryParam( i, 13 ) );
      if ( visibility <= 0.0 ) continue;
      vec4 sphere = csStationaryParam( i, 14 );
      vec3 fromCentre = p - sphere.xyz;
      if ( dot( fromCentre, fromCentre ) > sphere.w ) continue;
      // Where the point lies in the lamp's beam: across it (-1..1) and along it (0..1).
      vec4 here = vec4( p, 1.0 );
      vec4 beam = csStationaryParam( i, 0 ) * p.x + csStationaryParam( i, 1 ) * p.y + csStationaryParam( i, 2 ) * p.z + csStationaryParam( i, 3 );
      if ( beam.w <= 0.0 || max( abs( beam.x ), abs( beam.y ) ) >= beam.w || beam.z <= 0.0 || beam.z >= beam.w ) continue;
      beam.xyz /= beam.w;
      // The box a mapper put around what the lamp may light; all zeros when there is none.
      if ( abs( dot( csStationaryParam( i, 10 ), here ) ) > 1.0 || abs( dot( csStationaryParam( i, 11 ), here ) ) > 1.0 ||
        abs( dot( csStationaryParam( i, 12 ), here ) ) > 1.0 ) continue;
      vec3 direction;
      float strength = visibility * lampReach( csStationaryParam( i, 4 ), csStationaryParam( i, 6 ), csStationaryParam( i, 8 ),
        csStationaryParam( i, 9 ), p, beam.z, direction ) * max( 0.0, dot( n, direction ) );
      if ( strength <= 0.0 ) continue;
      // The colour's fourth number is the lamp's cookie, counted from 1; a lamp without one has a mask.
      vec4 color = csStationaryParam( i, 5 );
      vec3 light = color.rgb * strength;
      #ifdef CS_STATIONARY_COOKIES
        if ( color.w > 0.0 ) {
          vec2 tile = clamp( 0.5 - 0.5 * beam.xy, 0.0, 1.0 );
          light *= textureLod( csStationaryCookies, vec2( ( tile.x + color.w - 1.0 ) / float( CS_STATIONARY_COOKIES ), tile.y ), 0.0 ).rgb;
        } else
      #endif
      light *= lampMask( csStationaryParam( i, 7 ), beam.xy );
      total += light;
    }
    return total;
  }
`

// The same light for the map's batches (map-native-light.mjs builds their shader from these parts).
export const BAKED_LIGHT_GLSL = { sunCall: BAKED_SUN, relight: SUN_RELIGHT, sunShadow: SUN_SHADOW_SAMPLER, collapsed: COLLAPSED_SUN_SHADOW,
  lamps: STATIONARY_LIGHTS_FRAGMENT }

// CS2 lights a lightmapped surface with albedo * (baked sky and bounce light + sun * N.L * baked sun shadow).
// The baked light replaces ambient and hemisphere light, and the sun is darkened by the baked shadow.
// - Maps with an environment layer read the shadow as CS2 does, as the sun's occlusion (VRF: 1 - dot(shadows, mask)),
//   with centroid-interpolated atlas coordinates (VRF baked_lighting_vs: thin geometry never samples a gutter under
//   MSAA). With the CS2-fidelity layer (`sunShadow`: { texture, bicubic, shift }) it comes from that native-size,
//   gutter-filled texture with CS2's filter; without it, from the atlas alpha in one LOD-0 tap.
//   `rgbmScale` decodes an RGBM irradiance atlas (rgb * a * range) into the BAKED_LIGHT_RANGE units lightMapIntensity
//   expects.
// - Maps without one keep the old reading (visibility) and its ghost-bar mip filter, plus userData.bakedTint and
//   userData.bakedShadowLift.
export function bakeLighting(material, { shadowLift = 0, shadowIsOcclusion = false, sunShadow, rgbmScale, stationary } = {}) {
  const prepare = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  const tint = new THREE.Color(1, 1, 1)
  const liftUniform = { value: shadowLift }
  const shadowMap = shadowIsOcclusion && sunShadow?.texture ? sunShadow : undefined
  const rgbm = shadowIsOcclusion && Number.isFinite(rgbmScale) && rgbmScale > 0 ? rgbmScale : undefined
  // CS2's stationary lights, only on the CS2-fidelity path that reads direct_light_shadows as CS2 does.
  const lamps = shadowMap && stationary?.count > 0 ? stationary : undefined
  material.userData.bakedTint = tint
  material.userData.bakedShadowLift = liftUniform
  const variant = !shadowIsOcclusion ? '' : `:occlusion${shadowMap ? `:sun-shadow${shadowMap.bicubic ? '-bicubic' : ''}` : ''}${rgbm ? ':rgbm' : ''}${lamps ? `:stationary${lamps.cookies ? `-cookies${lamps.cookieTiles}` : ''}` : ''}`
  material.customProgramCacheKey = () => `${key}:baked-lighting${variant}`
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer)
    shader.uniforms.bakedTint = { value: tint }
    shader.uniforms.bakedShadowLift = liftUniform
    shader.uniforms.csSunRelight = CS_SUN_RELIGHT
    const defines = [
      '#define CS_BAKED_SUN',
      shadowIsOcclusion && '#define CS_BAKED_SHADOW_OCCLUSION',
      shadowMap && '#define CS_SUN_SHADOW_MAP',
      shadowMap?.bicubic && '#define CS_SUN_SHADOW_BICUBIC',
      rgbm && `#define CS_LIGHTMAP_RGBM_SCALE ${rgbm.toFixed(6)}`,
      // The loop walks the grid's light lists, not a compiled-in count, so one program serves any number of lights.
      lamps && '#define CS_STATIONARY_LIGHTS',
      lamps?.cookies && `#define CS_STATIONARY_COOKIES ${lamps.cookieTiles}`,
    ].filter(Boolean).join('\n')
    if (shadowMap) {
      shader.uniforms.csSunShadow = { value: shadowMap.texture }
      shader.uniforms.csSunShadowTapShift = CS_SUN_SHADOW_TAP_SHIFT
    }
    if (lamps) {
      shader.uniforms.csStationaryData = { value: lamps.data }
      shader.uniforms.csStationaryGrid = { value: lamps.grid }
      shader.uniforms.csStationaryGridFrame = { value: lamps.gridFrame }
      shader.uniforms.csStationaryShadows = { value: lamps.shadows }
      if (lamps.cookies) shader.uniforms.csStationaryCookies = { value: lamps.cookies }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${STATIONARY_LIGHTS_VERTEX}`)
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${STATIONARY_LIGHTS_WORLD}`)
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_pars_begin>',
        `#include <lights_pars_begin>\n${STATIONARY_LIGHTS_FRAGMENT}`)
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
      `#include <shadowmap_pars_fragment>\n${SUN_RELIGHT}`)
    if (shadowIsOcclusion) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
        `#include <shadowmap_pars_fragment>\n${COLLAPSED_SUN_SHADOW}`)
      const centroid = chunk => chunk.replace('varying vec2 vLightMapUv;', 'centroid varying vec2 vLightMapUv;')
      shader.vertexShader = shader.vertexShader.replace('#include <uv_pars_vertex>', centroid(THREE.ShaderChunk.uv_pars_vertex))
      shader.fragmentShader = shader.fragmentShader.replace('#include <uv_pars_fragment>', centroid(THREE.ShaderChunk.uv_pars_fragment))
    }
    shader.fragmentShader = `${defines}\nuniform vec3 bakedTint;\nuniform float bakedShadowLift;\n${shadowMap ? SUN_SHADOW_SAMPLER : ''}${shader.fragmentShader}`
      .replace('#include <lights_fragment_begin>', `#ifdef USE_LIGHTMAP
          #if defined( CS_BAKED_SHADOW_OCCLUSION )
            #if defined( CS_SUN_SHADOW_MAP )
              float bakedSun = 1.0 - csSampleSunShadow( vLightMapUv );
            #else
              // direct_light_shadows stores how much of the sun is blocked (VRF: 1 - dot(shadows, mask)). This atlas was
              // downsampled with its gutters, so it is read in one tap at full resolution.
              float bakedSun = 1.0 - textureLod( lightMap, vLightMapUv, 0.0 ).a;
            #endif
            #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
              if ( csLightmapCollapsed( vLightMapUv ) ) bakedSun = csStaticSunVisibility();
            #endif
          #else
            float bakedSun = texture2D( lightMap, vLightMapUv ).a;
            #if __VERSION__ >= 300
              // The atlas keeps the shadows of ladders, rails, steps and other thin props at one-texel width, which
              // shows as dark ghost silhouettes on the wall behind them. A wide mip blur lets a shadow that covers
              // only part of the neighbourhood fade out while building-sized shadows stay dark, with a soft edge.
              float bakedWide = 0.5 * textureLod( lightMap, vLightMapUv, 2.0 ).a + 0.5 * textureLod( lightMap, vLightMapUv, 3.0 ).a;
              bakedSun = smoothstep( 0.30, 0.82, mix( bakedSun, bakedWide, 0.85 ) );
            #endif
          #endif
        #else
          float bakedSun = 1.0;
        #endif
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          // A placed sun (World page): the baked shadow was cast by the map's own sun, so the live shadow map takes over.
          if ( csSunRelight > 0.5 ) bakedSun = csRelightSunVisibility();
        #endif
        ${THREE.ShaderChunk.lights_fragment_begin.replace(BAKED_SUN, `${BAKED_SUN}\n\t\tdirectLight.color *= bakedSun;`)}`)
      .replace('#include <lights_fragment_maps>',
        THREE.ShaderChunk.lights_fragment_maps.replace(
          'vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;',
          `#ifdef CS_LIGHTMAP_RGBM_SCALE
            vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapTexel.a * ( CS_LIGHTMAP_RGBM_SCALE * lightMapIntensity );
          #else
            vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;
          #endif`,
        ).replace(
          'irradiance += lightMapIrradiance;',
          'irradiance = lightMapIrradiance * bakedTint;\n\t\tif ( bakedShadowLift > 0.0 ) { float lmLum = max( max( irradiance.r, irradiance.g ), irradiance.b ); float darkMask = exp( -lmLum * 1.6 ); irradiance += bakedTint * ( bakedShadowLift * 1.35 * darkMask ); irradiance *= 1.0 + ( bakedShadowLift * 0.35 ) / ( lmLum + 0.45 ); }' +
          // CS2 units: three's Lambert divides irradiance by pi, CS2's does not (as lightMapIntensity carries).
          '\n\t\t#ifdef CS_STATIONARY_LIGHTS\n\t\t\tirradiance += PI * csStationaryIrradiance( vLightMapUv, inverseTransformDirection( normal, viewMatrix ) );\n\t\t#endif',
        ))
  }
  material.needsUpdate = true
  return material
}

// The CS2 baked-lighting atlas. Lightmapped world surfaces keep their atlas coordinates in the second
// UV set at scale 1 (the world's m_vLightmapUvScale of 8/7 does not apply to the exported coordinates),
// and pack-cs-map.py --keep-lightmap-uv keeps that set only on lightmapped primitives, so meshes lit by
// light probes still use the sun and sky. Older irradiance layers paired with every UV set never lined
// up and stay unused. The RGBM atlas of the CS2-fidelity layer is raw data (rgb * alpha * range); its gutters are
// filled, so its mips stay inside the charts.
export async function loadMapIrradiance(blob, code) {
  const rgbm = blob instanceof Blob && blob.name === CS_IRRADIANCE_RGBM_FILE
  if (!(blob instanceof Blob) || (blob.name !== BAKED_LIGHTING_FILE && !rgbm)) return undefined
  const texture = await loadPreparedHavenPng(blob, `${code} baked lighting`, CS_BAKED_LIGHTING_LIMITS.irradianceSize,
    rgbm ? THREE.NoColorSpace : THREE.SRGBColorSpace, CS_BAKED_LIGHTING_LIMITS.irradiance)
  texture.channel = 1
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  if (rgbm) texture.userData.rgbm = true
  closeBitmapOnUpload(texture)
  return texture
}

// The baked-lighting atlases decode to large RGBA bitmaps (an 8192 shadow is 256 MB) that nothing reads once they are on
// the GPU, so they are closed right after the upload. Like the scene's own textures, they cannot be re-uploaded after a
// lost context; the view reloads the map then (textureSourcesReleased).
function closeBitmapOnUpload(texture) {
  texture.onUpdate = () => {
    texture.onUpdate = null
    disposePreparedMapBitmap(texture)
  }
}

// The CS2-fidelity sun shadow: one channel (the sun's occlusion) at the atlas's native size, uploaded as R8 with no
// mips (CS2 samples it at LOD 0).
export async function loadMapSunShadow(blob, code) {
  if (!(blob instanceof Blob) || blob.name !== CS_SUN_SHADOW_FILE) return undefined
  const texture = await loadPreparedHavenPng(blob, `${code} baked sun shadow`, CS_BAKED_LIGHTING_LIMITS.shadowSize,
    THREE.NoColorSpace, CS_BAKED_LIGHTING_LIMITS.shadow)
  texture.format = THREE.RedFormat
  texture.internalFormat = 'R8'
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping
  texture.generateMipmaps = false
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  closeBitmapOnUpload(texture)
  return texture
}

// CS2's stationary lights (install-stationary-lights.py) for bakeLighting: the lights' constants as a float texture (one
// row of CS_STATIONARY_PARAMS texels per light), their grid of light lists, direct_light_shadows (RGBA8, LOD 0 like the
// sun shadow) and the cookie atlas (sRGB). Undefined when the pack has none for this scene.
export async function loadMapStationaryLights({ descriptor, shadows, cookies } = {}, code, sceneSha256) {
  if (!(descriptor instanceof Blob) || descriptor.name !== CS_STATIONARY_FILE || descriptor.size > CS_STATIONARY_LIMITS.descriptor) return undefined
  const data = validateStationaryLights(JSON.parse(await descriptor.text()), code, sceneSha256)
  if (!data || !(shadows instanceof Blob) || shadows.name !== CS_STATIONARY_SHADOWS_FILE) return undefined
  const [shadowTexture, cookieTexture] = await Promise.all([
    loadPreparedHavenPng(shadows, `${code} stationary light shadows`, CS_STATIONARY_LIMITS.shadowSize, THREE.NoColorSpace,
      CS_STATIONARY_LIMITS.shadows),
    data.cookies && cookies instanceof Blob && cookies.name === CS_STATIONARY_COOKIES_FILE
      ? loadPreparedHavenPng(cookies, `${code} stationary light cookies`, 256 * CS_STATIONARY_LIMITS.cookieTiles, THREE.SRGBColorSpace,
        CS_STATIONARY_LIMITS.cookies).catch(() => undefined)
      : undefined,
  ])
  shadowTexture.wrapS = shadowTexture.wrapT = THREE.ClampToEdgeWrapping
  shadowTexture.generateMipmaps = false
  shadowTexture.minFilter = shadowTexture.magFilter = THREE.LinearFilter
  closeBitmapOnUpload(shadowTexture)
  if (cookieTexture) {
    cookieTexture.wrapS = cookieTexture.wrapT = THREE.ClampToEdgeWrapping
    cookieTexture.generateMipmaps = false
    cookieTexture.minFilter = cookieTexture.magFilter = THREE.LinearFilter
    closeBitmapOnUpload(cookieTexture)
  }
  // Without the atlas every light falls back to its soft edge.
  const lights = cookieTexture ? data.lights : data.lights.map(light => {
    const params = light.params.slice()
    params[5 * 4 + 3] = 0
    return { ...light, params }
  })
  const texture = new THREE.DataTexture(stationaryLightTexels(lights), CS_STATIONARY_PARAMS, lights.length, THREE.RGBAFormat, THREE.FloatType)
  texture.name = `${code} stationary lights`
  texture.minFilter = texture.magFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  const { grid, gridFrame } = stationaryLightGridTexture(lights, code)
  return { count: lights.length, data: texture, grid, gridFrame, shadows: shadowTexture, cookies: cookieTexture,
    cookieTiles: cookieTexture ? data.cookies.tiles : 0 }
}

// The lights' grid of light lists (stationaryLightGrid) as an RG32UI texture, read with texelFetch, and the uniform that
// places it: Source x/y of its corner and cells per Source unit.
export function stationaryLightGridTexture(lights, code = 'map') {
  const { width, height, origin, scale, masks } = stationaryLightGrid(lights)
  const grid = new THREE.DataTexture(masks, width, height, THREE.RGIntegerFormat, THREE.UnsignedIntType)
  grid.name = `${code} stationary light grid`
  grid.internalFormat = 'RG32UI'
  grid.minFilter = grid.magFilter = THREE.NearestFilter
  grid.generateMipmaps = false
  grid.needsUpdate = true
  return { grid, gridFrame: new THREE.Vector3(origin[0], origin[1], scale) }
}

export async function loadHavenSky(model, image, parts) {
  const rows = Array.isArray(parts) && parts.length > 0 && parts.length <= 17 ? parts : [{ model, texture: image }]
  const multi = rows.length > 1
  if (!multi) return loadSkyPart(rows[0], false)
  const [base, ...extras] = await Promise.all(rows.map((row, index) =>
    index === 0 ? loadSkyPart(row, true) : loadSkyPart(row, true).catch(() => undefined)))
  if (!base) return base
  const sky = new THREE.Group()
  sky.name = 'Prepared sky parts'
  sky.renderOrder = -10000
  sky.add(base)
  for (const extra of extras) if (extra) sky.add(extra)
  // Compare authored surfaces within the sky before allowing ordinary world depth
  // writes. This also works when the world is drawn into a private render target.
  let last
  let order = 0
  sky.traverse(node => {
    if (node.isGroup) node.renderOrder = -10000
    if (node.isMesh) {
      node.renderOrder = -10000 + order++
      last = node
    }
  })
  if (last) last.onAfterRender = renderer => renderer.clearDepth()
  return sky
}

async function loadSkyPart({ model, texture: image, emission }, privateDepth) {
  if (!(model instanceof Blob) || model.size > 2 * 1024 ** 2 || !(image instanceof Blob)) return undefined
  const { scene } = await loadEmbeddedGlb(await model.arrayBuffer())
  const map = await loadPreparedHavenPng(image, image.name ?? 'Prepared sky', 2048)
  scene.name = 'Prepared sky'
  const material = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, depthTest: privateDepth,
    depthWrite: privateDepth, fog: false, toneMapped: false })
  if (Array.isArray(emission) && emission.length === 3 && emission.every(n => Number.isFinite(n) && n >= 0 && n <= 16)) {
    material.color.setRGB(...emission)
  }
  material.customProgramCacheKey = () => privateDepth ? 'prepared-sky-depth' : 'prepared-sky'
  material.onBeforeCompile = shader => {
    // Keep the native dome placement and UVs even beyond the play camera's far plane.
    const depth = privateDepth ? 'max(-gl_Position.w, gl_Position.w - 2.0)' : 'gl_Position.w'
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
      `#include <project_vertex>\ngl_Position.z = ${depth};`)
  }
  const water = scene.children.find(node => node.isMesh &&
    node.userData.mvmSourceMaterial === '/Game/Environment/Pitt/VFX/Dome/M_Pitt_Water_Surface' &&
    Number.isFinite(node.userData.mvmPanoramaTurns) && Math.abs(node.userData.mvmPanoramaTurns) <= 1)
  if (water) {
    const projectSky = material.onBeforeCompile
    map.wrapT = THREE.ClampToEdgeWrapping
    material.customProgramCacheKey = () => privateDepth ? 'native-water-panorama-depth' : 'native-water-panorama'
    material.onBeforeCompile = shader => {
      projectSky(shader)
      shader.uniforms.panoramaTurns = { value: water.userData.mvmPanoramaTurns }
      shader.vertexShader = 'varying vec3 panoramaRay;\n' + shader.vertexShader.replace('#include <worldpos_vertex>',
        '#include <worldpos_vertex>\npanoramaRay = (modelMatrix * vec4(transformed, 1.)).xyz - cameraPosition;')
      shader.fragmentShader = 'varying vec3 panoramaRay;\nuniform float panoramaTurns;\n' +
        shader.fragmentShader.replace('#include <map_fragment>', `
          vec3 ray = normalize(panoramaRay);
          vec2 panoramaUv = vec2(0.5 + atan(ray.z, ray.x) / (2.0 * PI) + panoramaTurns,
                                 0.5 - asin(clamp(ray.y, -1.0, 1.0)) / PI);
          diffuseColor *= texture2D(map, panoramaUv);`)
    }
  }
  scene.traverse(node => {
    if (!node.isMesh) return
    node.material = material
    node.renderOrder = -1000
    node.frustumCulled = false
  })
  return scene
}

function ownsMapComponent(document, actor, code) {
  const owner = document.Outer?.ObjectName
  if (typeof owner !== 'string') return false
  const [level, name] = owner.split(':PersistentLevel.')
  return Boolean(name) && (level === `${actor}'${code}` || level.startsWith(`${actor}'${code}_`))
}

export async function loadMapLocations(file, sceneSha256) {
  if (!(file instanceof Blob) || !file.size || file.size > MAP_LOCATIONS_LIMIT) return {}
  return parseMapLocations(JSON.parse(await file.text()), sceneSha256)
}

export async function loadMapSites(file) {
  return (await loadMapLocations(file)).sites
}

export async function loadHavenFog(file, code = 'Triad') {
  if (!(file instanceof Blob) || file.size > 32 * 1024) return undefined
  const document = JSON.parse((await file.text()).replace(/^\uFEFF/, ''))
  const properties = document?.Properties
  if (document?.Type !== 'ExponentialHeightFogComponent' || !properties ||
      !ownsMapComponent(document, 'ExponentialHeightFog', code)) return undefined
  const { FogDensity, FogMaxOpacity, StartDistance, FogInscatteringLuminance } = properties
  const color = FogInscatteringLuminance?.Hex
  if (!/^[a-f0-9]{6}$/i.test(color) || ![FogDensity, FogMaxOpacity, StartDistance].every(Number.isFinite) ||
      FogDensity < 0 || FogDensity > 1 || FogMaxOpacity < 0 || FogMaxOpacity > 1 || StartDistance < 0 || StartDistance > 25000) return undefined
  return { color: `#${color}`, density: FogDensity / 10, opacity: FogMaxOpacity, start: StartDistance / 100 }
}

function installHavenFog(scene, materials, { color, density, opacity, start }) {
  scene.fog = new THREE.Fog(color, start, 450)
  for (const material of materials) {
    if (!material.fog) continue
    const prepare = material.onBeforeCompile
    const key = material.customProgramCacheKey()
    material.customProgramCacheKey = () => `${key}:prepared-haven-fog`
    material.onBeforeCompile = function(shader, renderer) {
      prepare.call(this, shader, renderer)
      shader.uniforms.havenFogDensity = { value: density }
      shader.uniforms.havenFogOpacity = { value: opacity }
      shader.fragmentShader = 'uniform float havenFogDensity, havenFogOpacity;\n' + shader.fragmentShader.replace('#include <fog_fragment>',
        `#ifdef USE_FOG
          float fogDistance = max(0.0, vFogDepth - fogNear);
          float haze = min(havenFogOpacity, 1.0 - exp2(-fogDistance * havenFogDensity));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, haze);
        #endif`)
    }
    material.needsUpdate = true
  }
}

export async function loadHavenSourceColors(files, fromColourDirectory = false) {
  // IndexedDB preserves a File's name but drops its picker-relative directory.
  const pathOf = file => fromColourDirectory ? `pack/source-colour/${file.name}` : file.webkitRelativePath
  const manifest = files.find(file => pathOf(file)?.endsWith('/source-colour/source-colour-bindings.json'))
  if (!manifest || manifest.size > 512 * 1024) return new Map()
  const payload = JSON.parse(await manifest.text())
  if (!/^[0-9a-f]{64}$/.test(payload?.SceneSha256) || !Array.isArray(payload.Bindings) || payload.Bindings.length > 256) {
    return new Map()
  }
  const manifestPath = pathOf(manifest)
  const prefix = manifestPath.slice(0, manifestPath.lastIndexOf('/') + 1)
  const byPath = new Map(files.map(file => [pathOf(file), file]))
  const images = new Map()
  const matched = []
  for (const entry of payload.Bindings) {
    const imageName = entry?.DiffuseReference?.match?.(/\.([A-Za-z0-9_-]+)$/)?.[1]
    if (typeof entry?.Material !== 'string' || entry.EffectiveBlendMode !== 0 || entry.IsTranslucent !== false ||
        !Array.isArray(entry.Provenance) || !entry.Provenance.some(record => record?.GlbAlphaMode === 'OPAQUE') ||
        !imageName || !/^[0-9a-f]{12}-[A-Za-z0-9_.-]+\.png$/.test(entry.File)) continue
    const blob = byPath.get(prefix + entry.File)
    if (!blob) continue

    // These are straight RGB source textures; alpha does not encode opacity
    // for the authored opaque material, and must not premultiply away RGB.
    if (!images.has(blob)) images.set(blob, loadPreparedHavenPng(blob, imageName, 2048).catch(() => null))
    matched.push({ material: entry.Material, imageName, blob })
  }
  const decoded = new Map()
  const entries = [...images.entries()]
  const textures = await Promise.all(entries.map(([, promise]) => promise))
  for (let i = 0; i < entries.length; i++) decoded.set(entries[i][0], textures[i])
  const colors = new Map()
  for (const { material, imageName, blob } of matched) {
    const texture = decoded.get(blob)
    if (texture) colors.set(material, { imageName, texture })
  }
  return colors
}

export async function loadHavenEmissive(manifest, masks) {
  const recovered = new Map()
  if (!(manifest instanceof Blob) || manifest.size > 32 * 1024 || !masks?.length) return recovered
  const { Materials } = JSON.parse(await manifest.text())
  if (!Materials || Array.isArray(Materials) || typeof Materials !== 'object' || Object.keys(Materials).length > 32) return recovered
  const images = new Map(masks.map(file => [file.name, file]))
  const pending = []
  for (const [name, entry] of Object.entries(Materials)) {
    // The off variant uses the same mask as its powered fixture in the prepared pack.
    if (entry?.Mode !== 1 || name.endsWith('_Off') || typeof entry.SourceTexture !== 'string' ||
        !Array.isArray(entry.Mult) || entry.Mult.length !== 3 ||
        entry.Mult.some(value => !Number.isFinite(value) || value < 0 || value > 100)) continue
    const image = images.get(entry.Mask)
    if (!image) continue
    pending.push({ name, entry, texture: loadPreparedHavenPng(image, entry.Mask, 1024, THREE.NoColorSpace).catch(() => null) })
  }
  const textures = await Promise.all(pending.map(item => item.texture))
  for (let i = 0; i < pending.length; i++) {
    const texture = textures[i]
    if (texture) recovered.set(pending[i].name, { source: pending[i].entry.SourceTexture, multiplier: pending[i].entry.Mult, texture })
  }
  return recovered
}

function applyEmissive(material, recovered) {
  if (!recovered || recovered.source !== material.map.name || material.transparent) return
  const { texture, multiplier } = recovered
  texture.channel = material.map.channel
  texture.offset.copy(material.map.offset)
  texture.repeat.copy(material.map.repeat)
  texture.center.copy(material.map.center)
  texture.rotation = material.map.rotation
  texture.wrapS = material.map.wrapS
  texture.wrapT = material.map.wrapT
  material.emissive.setRGB(...multiplier)
  material.emissiveMap = texture
  material.emissiveIntensity = 1
  const previousCompile = material.onBeforeCompile.bind(material)
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `${key}:prepared-haven-emissive`
  material.onBeforeCompile = (shader, renderer) => {
    previousCompile(shader, renderer)
    // Match Director's baked input: linear base color × mask × authored tint.
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= diffuseColor.rgb;')
  }
  material.needsUpdate = true
}

function restoreOpaqueColors(materials, sourceColors) {
  if (!sourceColors?.size) return
  const recoveredMaps = new Map()
  for (const material of materials) {
    const recovered = sourceColors.get(material.name)
    if (recovered && material.userData.mvmBlendMode === 'BLEND_Opaque' &&
        !material.transparent && material.alphaTest === 0 && recovered.imageName === material.map.name) {
      const key = `${material.map.id}:${recovered.texture.id}`
      if (!recoveredMaps.has(key)) {
        // The GLB's texture may be block compressed by now, and a compressed texture draws its own blocks whatever its
        // source is: a plain texture takes over the sampler and the recovered picture.
        const texture = new THREE.Texture().copy(material.map)
        texture.source = recovered.texture.source
        if (material.map.isCompressedTexture) {
          texture.format = recovered.texture.format
          texture.mipmaps = []
          texture.generateMipmaps = true
        }
        texture.needsUpdate = true
        recoveredMaps.set(key, texture)
      }
      material.map = recoveredMaps.get(key)
    }
  }
}

const MAP_LIGHTING = Object.freeze({
  'local-haven': { hemiSky: '#eff5ff', hemiGround: '#606474', hemiIntensity: 1.75, sunIntensity: 2.1 },
  'local-bind': { hemiSky: '#fff2de', hemiGround: '#82674e', hemiIntensity: 1.56, sunIntensity: 2.0 },
  'local-corrode': { hemiSky: '#dfe9f4', hemiGround: '#565d68', hemiIntensity: 1.55, sunIntensity: 1.95 },
  'local-lotus': { hemiSky: '#f7eee0', hemiGround: '#665b4c', hemiIntensity: 1.5, sunIntensity: 1.95 },
  'local-abyss': { hemiSky: '#d4e9fa', hemiGround: '#435364', hemiIntensity: 1.65, sunIntensity: 2.15 },
  'local-infinity': { hemiSky: '#b7ceef', hemiGround: '#4a5568', hemiIntensity: 1.65, sunIntensity: 1.95 },
  'local-ascent': { hemiSky: '#ffe7d4', hemiGround: '#786258', hemiIntensity: 1.68, sunIntensity: 2.05 },
  'local-breeze': { hemiSky: '#e8f6ff', hemiGround: '#877862', hemiIntensity: 1.72, sunIntensity: 2.15 },
  'local-fracture': { hemiSky: '#fff1dc', hemiGround: '#7c6551', hemiIntensity: 1.66, sunIntensity: 2.1 },
  'local-icebox': { hemiSky: '#e4f0ff', hemiGround: '#606d80', hemiIntensity: 1.68, sunIntensity: 2.0 },
  'local-pearl': { hemiSky: '#c7e3fa', hemiGround: '#5d6878', hemiIntensity: 1.65, sunIntensity: 1.95 },
  'local-split': { hemiSky: '#eef5ff', hemiGround: '#686d78', hemiIntensity: 1.72, sunIntensity: 2.08 },
  'local-sunset': { hemiSky: '#ffe2c2', hemiGround: '#7a5d52', hemiIntensity: 1.64, sunIntensity: 2.05 },
  'local-mirage': { hemiSky: '#fff6ea', hemiGround: '#d8be9e', hemiIntensity: 2.05, sunIntensity: 4.1,
    bakedShadowLift: 0.22,
    zenith: '#579af0', horizon: '#d3e9fb', hazeStart: 75, hazeEnd: 320 },
  // Dark-only ambient bounce floor lifts baked prop silhouettes (ladders, steps, boxes) and alley shadows
  // without washing out sunlit walls, paired with neutral perceptual grading and bright prop hemisphere fill.
  'local-nuke': { hemiSky: '#e8f3ff', hemiGround: '#9aaaba', hemiIntensity: 2.0, sunIntensity: 2.35,
    bakedScale: 1.12, bakedShadowLift: 0.36, daylightGrade: { contrast: 0.14, saturation: 1.08, gain: 1.06 },
    zenith: '#3979cf', horizon: '#b4d3ee', hazeStart: 115, hazeEnd: 460 },
  'local-dust2': { hemiSky: '#fff5e6', hemiGround: '#d6be9c', hemiIntensity: 1.95, sunIntensity: 2.8,
    bakedScale: 1.10, bakedShadowLift: 0.24,
    zenith: '#4f8fd4', horizon: '#d8e6f1', hazeStart: 105, hazeEnd: 420 },
  'local-inferno': { hemiSky: '#fff3e2', hemiGround: '#c9b096', hemiIntensity: 1.95, sunIntensity: 2.6,
    bakedScale: 1.12, bakedShadowLift: 0.34, daylightGrade: { contrast: 0.12, saturation: 1.08, gain: 1.08 },
    zenith: '#5492d2', horizon: '#d8e4ef', hazeStart: 100, hazeEnd: 400 },
  'local-ancient': { hemiSky: '#f0f7ea', hemiGround: '#98a484', hemiIntensity: 1.9, sunIntensity: 2.35,
    bakedScale: 1.14, bakedShadowLift: 0.34, daylightGrade: { contrast: 0.12, saturation: 1.08, gain: 1.08 },
    zenith: '#5e8fb6', horizon: '#c8d8d2', hazeStart: 90, hazeEnd: 360 },
  'local-anubis': { hemiSky: '#fff5e6', hemiGround: '#d2bc9a', hemiIntensity: 1.95, sunIntensity: 2.75,
    bakedScale: 1.10, bakedShadowLift: 0.26, daylightGrade: { contrast: 0.12, saturation: 1.08, gain: 1.06 },
    zenith: '#4b8ed6', horizon: '#d6e7f4', hazeStart: 105, hazeEnd: 420 },
  'local-overpass': { hemiSky: '#f0f6fc', hemiGround: '#9ea8a4', hemiIntensity: 1.95, sunIntensity: 2.35,
    bakedScale: 1.12, bakedShadowLift: 0.32, daylightGrade: { contrast: 0.12, saturation: 1.08, gain: 1.08 },
    zenith: '#6298cc', horizon: '#cfe0eb', hazeStart: 105, hazeEnd: 420 },
  'local-vertigo': { hemiSky: '#f0f6ff', hemiGround: '#aab6c6', hemiIntensity: 1.95, sunIntensity: 2.5,
    bakedScale: 1.08, bakedShadowLift: 0.26, daylightGrade: { contrast: 0.12, saturation: 1.06, gain: 1.04 },
    zenith: '#4e88d0', horizon: '#c7ddf2', hazeStart: 120, hazeEnd: 480 },
  'local-train': { hemiSky: '#eef4fa', hemiGround: '#9ca4ae', hemiIntensity: 1.95, sunIntensity: 1.9,
    bakedShadowLift: 0.36, daylightGrade: { contrast: 0.12, saturation: 1.08, gain: 1.14 },
    zenith: '#7a9cbd', horizon: '#cdd7e0', hazeStart: 100, hazeEnd: 400 },
})

const BIND_FLOOR_FIXES = Object.freeze({
  Concrete_M2_LargeSquareTilesC_MI: { texture: ['Concrete_M2_LargeSquareTiles_DF', 'Tile_M8_MediumLightBasic_DF', 'Stone_M3_StoneSandGroundTiles_DF'], color: '#d0c2ab', roughness: 0.92 },
  Tile_M6_MoroccanA_MI: { texture: ['Stone_M3_StoneSandGroundTiles_DF', 'Tile_M8_MediumLightBasic_DF', 'Stone_M2_DF'], color: '#cbb99e', roughness: 0.9 },
  Tile_M6_MoroccanB_MI: { texture: ['Stone_M3_StoneSandGroundTiles_DF', 'Tile_M8_MediumLightBasic_DF', 'Stone_M2_DF'], color: '#c4b195', roughness: 0.9 },
  Tile_M6_MoroccanDamagedA_MI: { texture: ['Stone_M3_StoneSandGroundTiles_DF', 'Stone_M2_DF'], color: '#c0aa8d', roughness: 0.92 },
  Tile_M6_MoroccanDamagedB_MI: { texture: ['Stone_M3_StoneSandGroundTiles_DF', 'Stone_M2_DF'], color: '#b8a184', roughness: 0.92 },
  Tile_M5_StarShape_MI: { texture: ['Stone_M3_StoneSandGroundTiles_DF', 'Tile_M8_MediumLightBasic_DF'], color: '#cbbba3', roughness: 0.9 },
  Sand_M2_SandWhispyCurves_MI: { color: '#cba67b', roughness: 0.95 },
  Sand_M3_SandPackedDirt_MI: { texture: ['Dirt_M2_PackedDirt_DF', 'Stone_M4_StoneGroundBricksSand_DF'], color: '#c49f74', roughness: 0.95 },
  Sand_M1_SandWoodB_MI: { texture: ['Wood_M10_DF', 'Wood_M10_Soft_DF', 'Dirt_M2_PackedDirt_DF'], color: '#ad8c68', roughness: 0.9 },
  Destruction_M0_SolidBrokenBlend_MI: { texture: ['Adobe_M0_AdobeFlatWall_DF', 'Stone_M2_DF'], color: '#b7a186', roughness: 0.94 },
  Water_M2_MI: { color: '#395753', roughness: 0.24 },
  ColorPalette_M2_DualityBlendIcePlaster_MI: { color: '#c7b79e', roughness: 0.9 },
})

function isNearWhite(color) {
  return color && color.r >= 0.94 && color.g >= 0.94 && color.b >= 0.94
}

function swapMaterialTexture(material, replacement, cache) {
  if (!replacement) return
  if (!material.map) {
    material.map = replacement
    return
  }
  const key = `${material.map.id}:${replacement.id}`
  if (!cache.has(key)) {
    const cloned = material.map.clone()
    cloned.source = replacement.source
    cloned.name = replacement.name
    cloned.needsUpdate = true
    cache.set(key, cloned)
  }
  material.map = cache.get(key)
}

function applyEmissiveFixtureFallback(material) {
  if (material.emissiveMap || material.emissive.getHex() !== 0 || /_Off$/i.test(material.name)) return false
  const name = material.name
  let fallback = null
  let intensity = 0.7
  if (/^Mat_Emissive_Warm|^Emissive_KingdomLight(?:Less)?Warm|^Lights_M0_Ceiling|^Candle_0_M0_AFlame/.test(name)) {
    fallback = '#ffcf86'
    intensity = 0.72
  } else if (/^Mat_Emissive_Yello/.test(name)) {
    fallback = '#ffe588'
    intensity = 0.65
  } else if (/^Mat_Emissive_Orange/.test(name)) {
    fallback = '#ff9e4a'
    intensity = 0.72
  } else if (/^Mat_Emissive_Red|^ColorPalette_ShatterHuntEmissiveSignRedLight/.test(name)) {
    fallback = '#e84a3c'
    intensity = 0.75
  } else if (/^Mat_Emissive_Green/.test(name)) {
    fallback = '#4dd97b'
    intensity = 0.7
  } else if (/^Mat_Emissive_Sun/.test(name)) {
    fallback = '#ffe9bf'
    intensity = 0.75
  } else if (/^Emissive_KingdomLightCool/.test(name)) {
    fallback = '#a6d4db'
    intensity = 0.72
  }
  if (!fallback) return false
  if (isNearWhite(material.color) && (!material.map || /^(?:Blank_M0_DF|WhiteColorSwatch)$/.test(material.map.name))) {
    material.color.set(fallback)
  }
  if (isNearWhite(material.color)) material.emissive.set(fallback)
  else material.emissive.copy(material.color)
  material.emissiveIntensity = intensity
  material.needsUpdate = true
  return true
}

function applyPreparedMapPolish(materials, mapId, maps) {
  const swapCache = new Map()
  const pickMap = names => {
    for (const name of names ?? []) {
      const found = maps.get(name)
      if (found) return found
    }
    return undefined
  }
  for (const material of materials) {
    if (!material.isMeshStandardMaterial) continue

    // Universal foliage & leaf white-mask fixes across all prepared maps (greyscale leaf masks exported with white factor).
    if (/^(?:Range)?Foliage_1_M0_VegetationLeaves_MI/.test(material.name) && isNearWhite(material.color)) {
      material.color.set('#536938')
      material.roughness = Math.max(material.roughness ?? 0.85, 0.85)
      material.needsUpdate = true
      continue
    }
    if (material.name === 'Plant_0_M0_Fallenleaves01_MI' && isNearWhite(material.color)) {
      material.color.set('#6e5c3e')
      material.roughness = Math.max(material.roughness ?? 0.88, 0.88)
      material.needsUpdate = true
      continue
    }
    if (material.name === 'Plant_0_M0_Dead_MI' && isNearWhite(material.color)) {
      material.color.set('#6f6148')
      material.roughness = Math.max(material.roughness ?? 0.88, 0.88)
      material.needsUpdate = true
      continue
    }
    if (material.name === 'Ground_M0_BlendGrassRadialPattern_ConcreteCallout_MI_V5_MRA_Inst' && !material.map && isNearWhite(material.color)) {
      material.color.set('#5c6368')
      material.roughness = 0.9
      material.needsUpdate = true
      continue
    }

    // Universal unpowered emissive light fixtures exported with Blank_M0_DF / WhiteColorSwatch.
    if (applyEmissiveFixtureFallback(material)) continue

    // Universal glossy opaque architectural windows & untextured engine grid placeholders.
    if (/^Glass_M0_OpaqueShiny/.test(material.name)) {
      material.roughness = Math.min(material.roughness ?? 1, 0.18)
      material.metalness = Math.max(material.metalness ?? 0, 0.22)
      material.needsUpdate = true
      continue
    }
    if (material.name === 'Glass_M0_OpaqueFrosted_MI') {
      material.roughness = Math.min(material.roughness ?? 1, 0.32)
      material.needsUpdate = true
      continue
    }
    if (material.name === 'WorldGridMaterial' && !material.map) {
      material.color.set('#6d7278')
      material.roughness = 0.88
      material.needsUpdate = true
      continue
    }

    // Bind (Duality): replace white blend-mask floor exports with their authored textures & warm desert tints.
    if (mapId === 'local-bind') {
      const fix = BIND_FLOOR_FIXES[material.name]
      if (fix) {
        if (fix.texture) swapMaterialTexture(material, pickMap(fix.texture), swapCache)
        material.color.set(fix.color)
        if (fix.roughness !== undefined) material.roughness = Math.max(material.roughness ?? 0.85, fix.roughness)
        material.needsUpdate = true
        continue
      }
      if (/^Adobe_M(?:3|10)_BrickBlend/.test(material.name) && isNearWhite(material.color)) {
        const tint = /Orange/i.test(material.name) ? '#c98c5f'
          : /Red/i.test(material.name) ? '#b46753'
          : /Blue/i.test(material.name) ? '#6e879c'
          : '#d6c8b2'
        material.color.set(tint)
        material.roughness = Math.max(material.roughness ?? 0.85, 0.9)
        material.needsUpdate = true
        continue
      }
      if (material.map?.name === 'Sand_M2_SandWhispyCurvesLow_DF' && isNearWhite(material.color)) {
        material.color.set('#c7a277')
        material.roughness = Math.max(material.roughness ?? 0.85, 0.94)
        material.needsUpdate = true
        continue
      }
    }

    // Breeze (Foxtrot): restore Caribbean turquoise ocean, warm beach sand blends, and scrap metal panels.
    if (mapId === 'local-breeze') {
      if (material.name === 'EnvOcean_MAT') {
        material.map = null
        material.color.set('#1f8ea6')
        material.emissive.set('#0a3b47')
        material.emissiveIntensity = 0.28
        material.roughness = 0.16
        material.metalness = 0.08
        material.transparent = false
        material.opacity = 1
        material.needsUpdate = true
        continue
      }
      if (material.name === 'M_Foxtrot_Flag_Invisible') {
        material.visible = false
        material.needsUpdate = true
        continue
      }
      if (material.map?.name === 'Sand_M6_BeachSandSmooth_DF' && isNearWhite(material.color)) {
        swapMaterialTexture(material, pickMap(['Sand_M6_BeachSand_DF']), swapCache)
        const tint = /WetSand/i.test(material.name) ? '#b8966b'
          : /Concrete/i.test(material.name) ? '#c6b69d'
          : /Gravel/i.test(material.name) ? '#c9ae88'
          : '#d8be96'
        material.color.set(tint)
        material.roughness = /WetSand/i.test(material.name) ? 0.72 : 0.94
        material.needsUpdate = true
        continue
      }
      if (material.name === 'Sand_M2_SandWhispyCurves_MI' && isNearWhite(material.color)) {
        material.color.set('#d6ba91')
        material.roughness = 0.95
        material.needsUpdate = true
        continue
      }
      if (material.map?.name === 'Albedo_DF' && /^Metal_M21_ScrapJunkPanels/.test(material.name) && isNearWhite(material.color)) {
        swapMaterialTexture(material, pickMap(['Metal_M21_ScrapJunkPanelsB_DF', 'Metal_M21_ScrapJunkPanelsC_DF']), swapCache)
        material.color.set('#9e8670')
        material.roughness = Math.max(material.roughness ?? 0.7, 0.75)
        material.needsUpdate = true
        continue
      }
      if (material.name === 'Mud_M3B_MudAlphaBlend_MI' && !material.map) {
        material.color.set('#7c6a54')
        material.roughness = 0.94
        material.needsUpdate = true
        continue
      }
    }

    // Sunset (Juliett): restore Spanish slate-blue adobe walls and tone down pure-white wear/destruction floaters.
    if (mapId === 'local-sunset') {
      if (material.name === 'Adobe_M0_AdobeSpanishBlue_MI' && isNearWhite(material.color)) {
        material.color.set('#56728c')
        material.roughness = Math.max(material.roughness ?? 0.85, 0.88)
        material.needsUpdate = true
        continue
      }
      if (material.name === 'Adobe_M0_AdobeSpanishBlueDark_MI' && isNearWhite(material.color)) {
        material.color.set('#3e5469')
        material.roughness = Math.max(material.roughness ?? 0.85, 0.88)
        material.needsUpdate = true
        continue
      }
      if (/^(?:Floater_12_M0_PlasterDestruction_MI|AdobeBricks_M1_WearAndTear_MI)$/.test(material.name) && isNearWhite(material.color)) {
        material.color.set('#bfa88f')
        material.roughness = Math.max(material.roughness ?? 0.88, 0.92)
        material.needsUpdate = true
        continue
      }
    }

    // Ascent: tone down pure-white plaster/archway floaters.
    if (mapId === 'local-ascent') {
      if (material.name === 'Brick_M0_ThinSmallPlaster_MI' && isNearWhite(material.color)) {
        material.color.set('#c8b49a')
        material.roughness = Math.max(material.roughness ?? 0.88, 0.9)
        material.needsUpdate = true
        continue
      }
      if (material.name === 'Plaster_M0_OldWorn_MI' && isNearWhite(material.color)) {
        material.color.set('#cfc0aa')
        material.roughness = Math.max(material.roughness ?? 0.88, 0.92)
        material.needsUpdate = true
        continue
      }
    }

    // Fracture (Canyon): restore subtle desert water sheen on blank water material.
    if (mapId === 'local-fracture' && material.name === 'Water_M0_Subtle_MI' && isNearWhite(material.color)) {
      material.color.set('#3a6c73')
      material.roughness = 0.2
      material.metalness = 0.08
      material.needsUpdate = true
      continue
    }

    // Abyss (Infinity): restore icy stone-pool water tint.
    if (mapId === 'local-infinity' && material.name === 'Stone_M0_HexagonWaterA_MI' && isNearWhite(material.color)) {
      material.color.set('#3e5361')
      material.roughness = 0.26
      material.metalness = 0.1
      material.needsUpdate = true
      continue
    }

    // Pearl (Pitt): restore sewer water sheen & grill finish.
    if (mapId === 'local-pearl') {
      if (/^(?:Water_M0_Sewer_Edge_MI|M_Bonsai_Sewer_Ripples)$/.test(material.name) && (!material.map || isNearWhite(material.color))) {
        material.color.set('#2e5a63')
        material.roughness = 0.22
        material.metalness = 0.08
        material.needsUpdate = true
        continue
      }
      if (material.name === 'M_Bonsai_Sewer_Grill' && !material.map) {
        material.color.set('#4e545c')
        material.roughness = 0.6
        material.metalness = 0.55
        material.needsUpdate = true
        continue
      }
    }

    // Corrode (Rook): restore authored scrap metal, concrete blends, and tank glass.
    if (mapId === 'local-corrode') {
      if (material.map?.name === 'Albedo_DF' && /^Metal_M0_ScrapJunkPanels/.test(material.name) && isNearWhite(material.color)) {
        swapMaterialTexture(material, pickMap(['Metal_M0_ScrapJunkPanelsA_DF']), swapCache)
        const tint = /Orange/i.test(material.name) ? '#d69c6d'
          : /Dark/i.test(material.name) ? '#5a524e'
          : '#8a6656'
        material.color.set(tint)
        material.roughness = Math.max(material.roughness ?? 0.7, 0.72)
        material.needsUpdate = true
        continue
      }
      if (/^Blend(?:able)?_ColorPalette_Dark/.test(material.name) && isNearWhite(material.color)) {
        material.color.set(/Snow/i.test(material.name) ? '#73797f' : '#535750')
        material.roughness = Math.max(material.roughness ?? 0.85, 0.9)
        material.needsUpdate = true
        continue
      }
      if (material.name === 'M_Rook_Cauldron_TankWindow' && (!material.map || material.map.name === 'DefaultDiffuse')) {
        material.color.set('#2b3d44')
        material.roughness = 0.2
        material.metalness = 0.15
        material.needsUpdate = true
        continue
      }
    }

    // Lotus (Jam): tone down pure-white edge-wear floater.
    if (mapId === 'local-lotus' && material.name === 'Floater_26_M0_EdgeWear_MI1' && isNearWhite(material.color)) {
      material.color.set('#a4927a')
      material.needsUpdate = true
      continue
    }

    // Summit (Plummet): ground untextured white grass/wood/interior/radianite meshes so they blend naturally.
    if (mapId === 'local-abyss') {
      if (!material.map && material.name === 'Ground_M0_Grass__PlayerSpaceMI_V5_MRA_MI') {
        material.color.set('#556847')
        material.roughness = 0.92
        material.needsUpdate = true
        continue
      }
      if (!material.map && material.name === 'Trim_M0_GardenWoodA_Lighter_MI') {
        material.color.set('#876a4e')
        material.roughness = 0.86
        material.needsUpdate = true
        continue
      }
      if (!material.map && material.name === 'Trim_M0_Academy_Modern_Interior_01_Composite_MI' && isNearWhite(material.color)) {
        material.color.set('#9ea4ab')
        material.roughness = 0.72
        material.needsUpdate = true
        continue
      }
      if (/^M(?:I)?_Radianite_Emerald_|^MI_Emerald_Breakable/.test(material.name) && (!material.map || material.map.name === 'DefaultDiffuse')) {
        material.color.set('#2c7a62')
        material.roughness = 0.36
        material.metalness = 0.25
        material.needsUpdate = true
        continue
      }
    }

    // Non-Haven pure-white brick/edge destruction floaters exported without tint.
    if (mapId !== 'local-haven' &&
        /^(?:Floater_1_M0_EdgeDestructionDecal_MI|Floater_13_M0_LongBricksDestruction(?:Horizontal|Patches)_MI\d*)$/.test(material.name) &&
        isNearWhite(material.color)) {
      material.color.set('#b8a48c')
      material.roughness = Math.max(material.roughness ?? 0.88, 0.92)
      material.needsUpdate = true
    }
  }
}

function applyHavenMaterials(materials, terrainBase, sourceColors, emissive, mapId) {
  const authored = Array.from(materials).filter(material => {
    const source = material.userData.mvmSourceMaterial
    return material.map && typeof source === 'string' && source.endsWith(`/${material.name}.uasset`)
  })
  restoreOpaqueColors(authored, sourceColors)
  const maps = new Map(Array.from(materials, ({ map }) => [map?.name, map]))
  applyPreparedMapPolish(materials, mapId, maps)
  for (const material of authored) {
    if (!material.isMeshStandardMaterial) continue

    // The prepared GLB exports only the grass layer of these opaque two-layer
    // surfaces. Use a stone layer behind the grass texture's missing coverage.
    const roughStone = /^Stone_M1_RoughStoneTilesGrassBlend(?:ST)?_MI$/.test(material.name)
    const fallback = maps.get(material.name.includes('DirtGrass') ? 'Dirt_M2_PackedDirt_DF' : 'Stone_M8_StoneTileWalkway_DF')
    const base = roughStone ? terrainBase ?? fallback : fallback
    if (base && material.map.name === 'Grass_M0_Triad_DF' && !material.transparent && material.alphaTest === 0) {
      material.havenTerrainBase = base
      const grassKey = material.customProgramCacheKey()
      material.customProgramCacheKey = () => `${grassKey}:prepared-haven-grass`
      material.onBeforeCompile = shader => {
        shader.uniforms.havenTerrainBase = { value: base }
        shader.fragmentShader = 'uniform sampler2D havenTerrainBase;\n' + shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
            vec4 sampledDiffuseColor = texture2D(map, vMapUv);
            vec3 stone = texture2D(havenTerrainBase, vMapUv).rgb;
            float coverage = smoothstep(0.025, 0.34, sampledDiffuseColor.a);
            diffuseColor.rgb *= mix(stone, sampledDiffuseColor.rgb, coverage);
          #endif`,
        )
      }
      material.needsUpdate = true
    }

    applyEmissive(material, emissive?.get(material.name))

    // Restore some of the fill missing from the prepared foliage lighting.
    // Multiply emissive by material.color so white-mask leaves tinted green never blow out to pure white!
    if (/^(Tree|Foliage|Plant|Grass)_/.test(material.name) && material.alphaTest > 0 &&
        !material.emissiveMap && material.emissive.getHex() === 0) {
      material.emissive.copy(material.color)
      material.emissiveMap = material.map
      material.emissiveIntensity = 0.35
      material.needsUpdate = true
    }
  }
}

export async function loadHavenSun(file, code = 'Triad') {
  if (!(file instanceof Blob) || file.size > 32 * 1024) return undefined
  const data = JSON.parse(await file.text())
  if (data?.Type !== 'DirectionalLightComponent' ||
      !ownsMapComponent(data, 'DirectionalLight', code)) return undefined
  const { RelativeRotation: rotation, LightColor: color } = data.Properties ?? {}
  const { Pitch: pitch, Yaw: yaw } = rotation ?? {}
  const { R: r, G: g, B: b } = color ?? {}
  if (!Number.isFinite(pitch) || pitch >= 0 || pitch < -90 || !Number.isFinite(yaw) ||
      ![r, g, b].every(value => Number.isInteger(value) && value >= 0 && value <= 255) || r + g + b === 0) return undefined
  // A purely vertical (-90°) sun flattens vertical walls; tilt slightly so architectural facades keep depth.
  const effectivePitch = pitch <= -85 ? -64 : pitch
  const elevation = THREE.MathUtils.degToRad(effectivePitch)
  const bearing = THREE.MathUtils.degToRad(yaw % 360)
  const flat = Math.cos(elevation)
  // The map GLB converts UE's (X, Y, Z) into (X, Z, Y). Place the light opposite its ray direction.
  return {
    toLight: new THREE.Vector3(-flat * Math.cos(bearing), -Math.sin(elevation), -flat * Math.sin(bearing)),
    color: new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace),
  }
}

function addLocalLights(scene, point, hasAuthoredLights, staticShadows, sun, mapId, usesMapAmbient, csLighting) {
  const lighting = MAP_LIGHTING[mapId] ?? { hemiSky: '#eff5ff', hemiGround: '#606474', hemiIntensity: 1.75, sunIntensity: 2.1 }
  if (csLighting?.hemisphere) {
    // The light_environment sky ambient (CS2 units: diffuse = albedo * L, so three's Lambert needs pi).
    const { sky, ground } = csLighting.hemisphere
    scene.add(new THREE.HemisphereLight(new THREE.Color().setRGB(...sky, THREE.LinearSRGBColorSpace),
      new THREE.Color().setRGB(...ground, THREE.LinearSRGBColorSpace), Math.PI))
  } else {
    scene.add(new THREE.HemisphereLight(lighting.hemiSky, lighting.hemiGround,
      hasAuthoredLights && !usesMapAmbient ? 0.55 : lighting.hemiIntensity))
  }
  if (hasAuthoredLights) return

  const key = new THREE.DirectionalLight(sun?.color ?? '#fff2db', lighting.sunIntensity)
  key.target.position.set(point.x, point.y, point.z)
  key.position.copy(key.target.position)
  if (sun) key.position.addScaledVector(sun.toLight, 45)
  else key.position.add(new THREE.Vector3(-25, 36, 12))
  key.castShadow = true
  key.shadow.mapSize.set(4096, 4096)
  Object.assign(key.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 115 })
  // What the shadow map covers, so a sun moved on the World page can be refitted around the same ground.
  key.userData.shadowBounds = new THREE.Box3().setFromCenterAndSize(key.target.position, new THREE.Vector3(90, 90, 90))
  key.shadow.normalBias = 0.025
  key.shadow.bias = -0.00014
  key.shadow.radius = 2.5
  if (staticShadows) {
    key.shadow.autoUpdate = false
    key.shadow.needsUpdate = true
    key.shadow.intensity = 0.84
  }
  scene.add(key, key.target)
}

function addImportedAtmosphere(scene, { zenith, horizon, hazeStart, hazeEnd }, sun, panorama) {
  // Distant geometry fades into the panorama's own horizon when the map has one.
  const horizonColor = panorama?.userData?.horizon?.isColor ? panorama.userData.horizon.clone() : new THREE.Color(horizon ?? '#cfdce8')
  scene.background = horizonColor
  if (Number.isFinite(hazeStart) && Number.isFinite(hazeEnd)) scene.fog ??= new THREE.Fog(horizonColor, hazeStart, hazeEnd)
  if (panorama?.isTexture) {
    scene.add(createSkyPanorama(panorama))
    return
  }
  const sunDirection = sun ? sun.getWorldPosition(new THREE.Vector3()).sub(sun.target.getWorldPosition(new THREE.Vector3()))
    : new THREE.Vector3(-25, 36, 12)
  const sky = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    uniforms: {
      horizonColor: { value: horizonColor },
      zenithColor: { value: new THREE.Color(zenith) },
      sunColor: { value: sun?.color ?? new THREE.Color('#fff2db') },
      sunDirection: { value: sunDirection.normalize() },
    },
    vertexShader: `
      varying vec3 skyDirection;
      void main() {
        skyDirection = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: `
      varying vec3 skyDirection;
      uniform vec3 horizonColor, zenithColor, sunColor, sunDirection;
      void main() {
        vec3 direction = normalize(skyDirection);
        float elevation = smoothstep(0.0, 0.78, direction.y);
        vec3 color = mix(horizonColor, zenithColor, elevation);
        float daylight = pow(max(0.0, dot(direction, sunDirection)), 13.0) * elevation;
        gl_FragColor = vec4(mix(color, sunColor, daylight * 0.28), 1.0);
        #include <colorspace_fragment>
      }`,
  }))
  sky.name = 'Daylight sky'
  sky.frustumCulled = false
  sky.renderOrder = 1000
  scene.add(sky)
}

function configureImportedSun(scene, light, model, meshes, map) {
  const bounds = new THREE.Box3()
  const meshBounds = new THREE.Box3()
  model.updateWorldMatrix(true, true)
  for (const mesh of meshes) {
    if (!mesh.castShadow) continue
    mesh.geometry.boundingBox ?? mesh.geometry.computeBoundingBox()
    bounds.union(meshBounds.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld))
  }
  if (bounds.isEmpty()) return

  // Keep distant outer cityscape / vista meshes from stretching the shadow frustum across hundreds of metres.
  const size = bounds.getSize(new THREE.Vector3())
  const playSpawns = map?.matchSpawns?.flat() ?? []
  if ((size.x > 240 || size.z > 240) && playSpawns.length >= 2) {
    const playBounds = new THREE.Box3()
    const pts = [map.spawn, ...(map.checkpoints ?? []), ...playSpawns]
    for (const p of pts) {
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
        playBounds.expandByPoint(new THREE.Vector3(p.x, p.y, p.z))
      }
    }
    if (!playBounds.isEmpty()) {
      playBounds.expandByVector(new THREE.Vector3(72, 42, 72))
      bounds.intersect(playBounds)
    }
  }

  const target = bounds.getCenter(new THREE.Vector3())
  const toLight = light.getWorldPosition(new THREE.Vector3()).sub(light.target.getWorldPosition(new THREE.Vector3()))
  if (toLight.lengthSq() === 0) return

  // glTF places the target a unit from the light. Move the shadow camera
  // above the geometry while preserving the imported sunlight direction.
  scene.add(light, light.target)
  light.target.position.copy(target)
  light.position.copy(target).addScaledVector(toLight.normalize(), bounds.getSize(new THREE.Vector3()).length() / 2 + 4)
  light.castShadow = true
  const shadow = light.shadow
  shadow.mapSize.set(4096, 4096)
  shadow.autoUpdate = false
  shadow.needsUpdate = true
  shadow.normalBias = 0.03
  shadow.bias = -0.00012
  shadow.radius = 2.5
  // Keep indoor / shaded dynamic props (ladders, steps, crates, railings) softly shadowed instead of pitch black.
  shadow.intensity = 0.55
  // What the shadow map covers, so a sun moved on the World page can be refitted around the same ground.
  light.userData.shadowBounds = bounds.clone()
  scene.updateMatrixWorld(true)
  shadow.updateMatrices(light)
  bounds.applyMatrix4(shadow.camera.matrixWorldInverse)
  Object.assign(shadow.camera, {
    left: bounds.min.x - 2, right: bounds.max.x + 2,
    bottom: bounds.min.y - 2, top: bounds.max.y + 2,
    near: -bounds.max.z - 2, far: -bounds.min.z + 2,
  })
  shadow.camera.updateProjectionMatrix()
}

function castsImportedShadow(material) {
  const exported = material.userData.vmat
  return !material.transparent && !material.transmission && material.depthWrite && !material.polygonOffset &&
    !exported?.IntParams?.F_OVERLAY && exported?.ShaderName !== 'csgo_static_overlay.vfx'
}

export function setMirageColorGrade(scene, contrast, saturation) {
  const grade = scene.userData.mirageColorGrade
  if (!grade) return false
  const nextContrast = Number.isFinite(contrast) ? THREE.MathUtils.clamp(contrast, 0, 2) : grade.mirageContrast.value
  const nextSaturation = Number.isFinite(saturation) ? THREE.MathUtils.clamp(saturation, 0, 1.6) : grade.mirageSaturation.value
  if (nextContrast === grade.mirageContrast.value && nextSaturation === grade.mirageSaturation.value) return false
  grade.mirageContrast.value = nextContrast
  grade.mirageSaturation.value = nextSaturation
  return true
}

function gradeMirageScenery(scene, model) {
  const grade = { mirageContrast: { value: 1 }, mirageSaturation: { value: 1.1 } }
  scene.userData.mirageColorGrade = grade
  const materials = new Set()
  model.traverse(node => {
    if (node.isMesh) for (const material of [node.material].flat()) materials.add(material)
  })
  for (const material of materials) {
    if (!material.toneMapped || !(material.isMeshStandardMaterial || material.isMeshBasicMaterial)) continue
    const compile = material.onBeforeCompile
    const key = material.customProgramCacheKey()
    material.customProgramCacheKey = () => `${key}:mirage-daylight`
    material.onBeforeCompile = function(shader, renderer) {
      compile.call(this, shader, renderer)
      Object.assign(shader.uniforms, grade)
      shader.fragmentShader = 'uniform float mirageContrast;\nuniform float mirageSaturation;\n' +
        shader.fragmentShader.replace('#include <tonemapping_fragment>', `
        #ifdef TONE_MAPPING
          vec3 daylight = NeutralToneMapping(max(gl_FragColor.rgb, vec3(0.0)) * 1.14);
          vec3 srgb = pow(max(daylight, vec3(0.0)), vec3(1.0 / 2.2));
          float luminance = dot(srgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 chroma = srgb - luminance;
          float contrastLuminance = clamp(luminance + (mirageContrast * 0.24) * luminance * (1.0 - luminance) * (luminance - 0.45), 0.0, 1.0);
          float positive = max(max(chroma.r, chroma.g), chroma.b);
          float negative = -min(min(chroma.r, chroma.g), chroma.b);
          float saturation = min(mirageSaturation, min((1.0 - contrastLuminance) / max(0.0001, positive), contrastLuminance / max(0.0001, negative)));
          gl_FragColor.rgb = pow(clamp(contrastLuminance + saturation * chroma, 0.0, 1.0), vec3(2.2));
        #endif
      `)
    }
  }
}

function gradeDaylightScenery(scene, model, { contrast = 0.14, saturation = 1.08, gain = 1.06, keySuffix = 'cs-daylight' } = {}) {
  const materials = new Set()
  model.traverse(node => {
    if (node.isMesh) for (const material of [node.material].flat()) materials.add(material)
  })
  const cStr = contrast.toFixed(4)
  const sStr = saturation.toFixed(4)
  const gStr = gain.toFixed(4)
  for (const material of materials) {
    if (!material.toneMapped || !(material.isMeshStandardMaterial || material.isMeshBasicMaterial)) continue
    const compile = material.onBeforeCompile
    const key = material.customProgramCacheKey()
    material.customProgramCacheKey = () => `${key}:${keySuffix}`
    material.onBeforeCompile = function(shader, renderer) {
      compile.call(this, shader, renderer)
      shader.fragmentShader = shader.fragmentShader.replace('#include <tonemapping_fragment>', `
        #ifdef TONE_MAPPING
          vec3 daylight = NeutralToneMapping(max(gl_FragColor.rgb, vec3(0.0)) * ${gStr});
          vec3 srgb = pow(max(daylight, vec3(0.0)), vec3(1.0 / 2.2));
          float luminance = dot(srgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 chroma = srgb - luminance;
          float contrastLuminance = clamp(luminance + ${cStr} * luminance * (1.0 - luminance) * (luminance - 0.44), 0.0, 1.0);
          float positive = max(max(chroma.r, chroma.g), chroma.b);
          float negative = -min(min(chroma.r, chroma.g), chroma.b);
          float sat = min(${sStr}, min((1.0 - contrastLuminance) / max(0.0001, positive), contrastLuminance / max(0.0001, negative)));
          gl_FragColor.rgb = pow(clamp(contrastLuminance + sat * chroma, 0.0, 1.0), vec3(2.2));
        #endif
      `)
    }
  }
}

export async function createLocalWorld(map, glbArrayBuffer, options) {
  const { scene: model } = await loadEmbeddedGlb(glbArrayBuffer)
  return createLocalWorldFromModel(map, model, options)
}

// CS2 metals rely on cubemap reflections. With no environment map three.js renders metal black, so CS map
// materials are shaded as dielectrics (their colour maps already carry the metal's look).
export function flattenUnmappedMetal(material) {
  if (!material?.isMeshStandardMaterial) return material
  material.metalness = 0
  material.metalnessMap = null
  material.needsUpdate = true
  return material
}

// GLTFLoader enables vertexColors whenever COLOR_0 is present, but csgo_environment and csgo_environment_blend
// store layer/paint masks in COLOR_0 unless g_nVertexColorMode1 is 1 (e.g. Train's bomb-site flatbed has 95% zeros).
export function fixCsEnvironmentVertexColors(material) {
  if (!material?.isMeshStandardMaterial || !material.vertexColors) return false
  const vmat = material.userData?.vmat
  const shader = typeof vmat?.ShaderName === 'string' ? vmat.ShaderName.replace(/\.vfx$/, '') : ''
  if (shader !== 'csgo_environment' && shader !== 'csgo_environment_blend') return false
  if (Number(vmat?.IntParams?.g_nVertexColorMode1) === 1) return false
  material.vertexColors = false
  material.needsUpdate = true
  return true
}

// Some CS2 props export a TEXCOORD_1 attribute filled with zeros (1,931 meshes on Train, 526 on Ancient).
// Treating them as lightmapped forces them to sample corner (0, 0) of the atlas (black on Ancient/Inferno,
// 100% shadowed by stationary lights on Train) instead of the scene's ambient and sun lighting.
export function hasValidLightmapUv(geometry, attributeName) {
  const attribute = geometry?.getAttribute?.(attributeName)
  if (!attribute || attribute.count < 1 || attribute.itemSize < 2) return false
  for (let i = 0; i < attribute.count; i += 1) {
    if (attribute.getX(i) !== 0 || attribute.getY(i) !== 0) return true
  }
  return false
}

// csgo_water_fancy exports as a blank white blend material: CS2 draws it from its own parameters. Shade it as a
// glossy, tinted, see-through surface: the tint is the water's fog colour and the water fog strength sets how much
// of the bed shows through.
export const CS_WATER_SHADER = 'csgo_water_fancy.vfx'
export function shadeCsWater(material) {
  const vmat = material?.userData?.vmat
  if (!material?.isMeshStandardMaterial || vmat?.ShaderName !== CS_WATER_SHADER || material.map) return false
  const fogColor = vmat.VectorParams?.g_vWaterFogColor
  const tint = Array.isArray(fogColor) && fogColor.slice(0, 3).every(Number.isFinite)
    ? new THREE.Color().setRGB(...fogColor.slice(0, 3), THREE.SRGBColorSpace) : new THREE.Color(0x6b6250)
  const strength = Number(vmat.FloatParams?.g_flWaterFogStrength)
  material.color.copy(tint).multiplyScalar(0.5)
  material.opacity = THREE.MathUtils.clamp(1 - Math.exp(-0.6 * (Number.isFinite(strength) ? strength : 1)), 0.2, 0.9)
  material.transparent = true
  material.depthWrite = false
  material.roughness = 0.12
  material.metalness = 0
  material.roughnessMap = null
  material.metalnessMap = null
  material.needsUpdate = true
  return true
}

// csgo_glass exports as an opaque white blend material too. Panes are mostly clear with a faint tint; frosted, dirty
// and wet panes let less through.
export const CS_GLASS_SHADER = 'csgo_glass.vfx'
export function shadeCsGlass(material) {
  const vmat = material?.userData?.vmat
  if (!material?.isMeshStandardMaterial || vmat?.ShaderName !== CS_GLASS_SHADER || material.map) return false
  const tint = vmat.VectorParams?.GlassTintColor
  if (Array.isArray(tint) && tint.slice(0, 3).every(Number.isFinite)) {
    material.color.multiply(new THREE.Color().setRGB(...tint.slice(0, 3), THREE.SRGBColorSpace))
  }
  material.color.multiplyScalar(0.6)
  material.opacity = /frost|dirty|wet|grime/i.test(material.name) ? 0.5 : 0.28
  material.transparent = true
  material.depthWrite = false
  material.roughness = 0.06
  material.metalness = 0
  material.roughnessMap = null
  material.metalnessMap = null
  material.needsUpdate = true
  return true
}

// csgo_black_unlit seals the world's outside faces and gaps; CS2 draws it plain black.
export const CS_BLACK_SHADER = 'csgo_black_unlit.vfx'
export function shadeCsBlack(material) {
  if (!material?.isMeshStandardMaterial || material.userData?.vmat?.ShaderName !== CS_BLACK_SHADER) return false
  material.color.setRGB(0, 0, 0)
  material.map = null
  material.roughness = 1
  material.metalness = 0
  material.needsUpdate = true
  return true
}

// Materials are shared between meshes, so each one is shaded once.
export function shadeCsSurface(material) {
  if (!material?.userData || material.userData.csSurfaceShaded) return false
  const shaded = shadeCsWater(material) || shadeCsGlass(material) || shadeCsBlack(material)
  if (shaded) material.userData.csSurfaceShaded = true
  return shaded
}

// A CS map with an environment layer is lit and exposed in CS2's own units: the sun is pi * linear(color) *
// brightness (three's Lambert divides by pi, CS2's does not), the atlas is restored with the brightness it was baked
// against, props take an interim ambient (see below), and the frame goes through the map's tone curve, exposure and
// colour-correction LUT. It replaces the hand-tuned sun cap, baked scale and shadow lift and the per-map grades.
export function csEnvironmentLighting(environment) {
  const sun = environmentSun(environment)
  if (!sun) return undefined
  // CS2 lights props, players and the viewmodel from light probe volumes. Until those are read this is a
  // heuristic stopgap, not CS2's sky ambient: the mean of the bake's shaded chart texels, a little brighter facing up
  // (x1.2) than down (x0.8). Every installed layer carries that measurement. The ported VRF sky ambient
  // (UpdateAmbientLighting) is the fallback without it, and globalThis.strafeCsPropAmbient = 'sky' selects it for A/B
  // checks; its neutral bounce where skyambientbounce is missing or black is an invented value too.
  const ambient = skyAmbient(environment, { fallbackBounce: [140, 140, 140] })
  const measured = globalThis.strafeCsPropAmbient === 'sky' ? undefined : bakedAmbientHemisphere(environment, BAKED_LIGHT_RANGE)
  const hemisphere = measured ?? (ambient && hemisphereFromAmbient(ambient))
  const tonemap = environmentTonemap(environment)
  const decode = text => Uint8Array.from(atob(text), char => char.charCodeAt(0))
  return {
    sun,
    sunIntensity: Math.PI * sun.brightness,
    lightMapIntensity: Math.PI * bakedBrightness(environment) * BAKED_LIGHT_RANGE,
    hemisphere,
    tonemap,
    exposure: authoredExposure(environment) * 2 ** tonemap.exposureBias,
    curve: tonemapUniforms(tonemap),
    lut: environmentLut(environment, decode),
  }
}

export function createLocalWorldFromModel(map, model, { castShadows = true, terrainBase, sourceColors, multiDraw, materialGroups, sky, fog, emissive, sun, irradiance, skyPanorama, environment, bakedLighting, world } = {}) {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(map.palette.sky)
  const definition = prepared.maps.find(row => row.id === map.id)
  const preparedMap = Boolean(definition)
  const csLighting = definition?.external && environment ? csEnvironmentLighting(environment) : undefined
  if (sky && preparedMap) scene.add(sky)
  const havenMaterials = preparedMap ? new Set() : null
  const havenMeshes = havenMaterials ? [] : null
  // Lightmapped surfaces get their own copy of each material: one without atlas coordinates would sample the
  // atlas corner.
  const bakedMaterials = new Map()
  // Some CS2 prop materials keep a detail map in UV1 and their lightmap atlas in UV2 (F_FORCE_UV2). Sampling the
  // lightmap with UV1 overlays the atlas's rainbow RGBM gutters on those props, so those materials get a second
  // lightmap texture that reads UV2 instead.
  let irradiance2
  const lightMapAt = channel => {
    if (channel !== 2 || !irradiance) return irradiance
    if (!irradiance2) {
      irradiance2 = irradiance.clone()
      irradiance2.channel = 2
      irradiance2.needsUpdate = true
    }
    return irradiance2
  }
  const shadowLift = csLighting ? 0 : MAP_LIGHTING[map.id]?.bakedShadowLift ?? 0
  // The atlas's red channel holds the sun's occlusion (1 = shadowed), as CS2 reads it; an override is kept for A/B checks.
  const shadowConvention = globalThis.strafeCsBakedShadow ?? 'occlusion'
  const shadowIsOcclusion = Boolean(csLighting) && shadowConvention === 'occlusion'
  // The CS2-fidelity layers (bake-lightmap.py --layers), when the pack has them and the map is lit from its environment:
  // a native-size sun shadow filtered as CS2 filters it, and an unclipped RGBM irradiance atlas.
  const csBaked = shadowIsOcclusion ? bakedLighting : undefined
  let sunShadow
  if (csBaked?.sunShadow && csBaked.shadow) {
    const filter = sunShadowFilter(csBaked.shadow)
    sunShadow = { texture: csBaked.sunShadow, bicubic: filter.bicubic }
    CS_SUN_SHADOW_TAP_SHIFT.value = filter.shift
  }
  const rgbmScale = sunShadow && irradiance?.userData?.rgbm && csBaked.irradiance ? csBaked.irradiance.range / BAKED_LIGHT_RANGE : undefined
  // An RGBM atlas keeps no shadow in its alpha, so without the shadow layer and the environment reading it is unusable.
  if (irradiance?.userData?.rgbm && !rgbmScale) irradiance = undefined
  // What the CS map is lit with, for the off-screen checks (tools/smoke) and the console.
  if (definition?.external) globalThis.strafeCsBakedLightingInfo = { environment: Boolean(csLighting), occlusion: shadowIsOcclusion,
    sunShadow: Boolean(sunShadow), bicubic: Boolean(sunShadow?.bicubic), rgbm: Boolean(rgbmScale), atlas: Boolean(irradiance),
    stationaryLights: sunShadow ? csBaked.stationary?.count ?? 0 : 0 }
  // CS2's stationary lights ride on the sun-shadow layer's reading of direct_light_shadows.
  const stationary = sunShadow ? csBaked.stationary : undefined
  const bakeMaterial = (material, channel = 1) => {
    if (!material.isMeshStandardMaterial) return material
    const key = `${material.id}:${channel}`
    if (!bakedMaterials.has(key)) {
      const baked = material.clone()
      baked.lightMap = lightMapAt(channel)
      bakeLighting(baked, { shadowLift, shadowIsOcclusion, sunShadow, rgbmScale, stationary })
      const cacheKey = baked.customProgramCacheKey
      baked.customProgramCacheKey = () => `${cacheKey()}:uv${channel}`
      bakedMaterials.set(key, baked)
    }
    return bakedMaterials.get(key)
  }
  // CS:GO glass and windows: what they mirror and how they glow (cs-windows.mjs).
  const windows = csLighting && environment.windows?.rows ? environment.windows : undefined, windowMaterial = windows && windowMaterials(windows)
  const vertexLitMaterials = new Map(), skyMaterials = new Map(), clearMaterials = new Map()
  // Materials the map takes out of its fog: Nuke's sky dome and clouds are models, and its haze buried them.
  const clearMaterial = material => {
    if (!clearMaterials.has(material)) {
      const clear = material.clone()
      Object.assign(clear, { fog: false, onBeforeCompile: material.onBeforeCompile, customProgramCacheKey: material.customProgramCacheKey })
      clearMaterials.set(material, clear)
    }
    return clearMaterials.get(material)
  }
  const skyFog = csLighting && skyboxFog(environment, csLighting.exposure)
  if (skyFog) scene.userData.csSkyFog = { shown: skyFog, values: Float32Array.from(skyFog) }
  const vertexLitMaterial = material => {
    if (!material.isMeshStandardMaterial) return material
    if (!vertexLitMaterials.has(material)) vertexLitMaterials.set(material, lightFromVertices(material.clone(), CS_SUN_RELIGHT))
    return vertexLitMaterials.get(material)
  }
  let hasGeometry = false
  let hasAuthoredLights = false
  let importedSun
  let hasSourcePlacements = false
  model.traverse(node => {
    if (node.isLight) {
      hasAuthoredLights = true
      if (csLighting && node.isDirectionalLight) {
        node.color.setRGB(...csLighting.sun.color, THREE.LinearSRGBColorSpace)
        node.intensity = csLighting.sunIntensity
        importedSun ??= node
      } else if (definition?.external) {
        // Some maps export their sun with no brightness (Train's light_environment has none), which would leave
        // the sun and the baked atlas, scaled by it, black; those take the map's own sun.
        const sunCap = MAP_LIGHTING[map.id]?.sunIntensity ?? 1.25
        node.intensity = node.isDirectionalLight && !(node.intensity > 0) ? sunCap : Math.min(node.intensity, sunCap)
        if (node.isDirectionalLight) importedSun ??= node
      }
    }
    if (typeof node.userData.mvmSourceMap === 'string') hasSourcePlacements = true
    if (node.isMesh && node.geometry.getAttribute('position')?.count >= 3) {
      hasGeometry = true
      // The batches of the map's source textures shade this mesh; it only counts for shadows and lightmap here.
      const batched = Boolean(world?.covers(node))
      if (definition?.external && !batched) {
        for (const material of [node.material].flat()) {
          flattenUnmappedMetal(material)
          fixCsEnvironmentVertexColors(material)
          shadeCsSurface(material)
          liftOverlay(material) || addGlow(material)
        }
        if (windowMaterial) node.material = Array.isArray(node.material)
          ? node.material.map(material => windowMaterial(node, material)) : windowMaterial(node, node.material)
      }
      const materials = [node.material].flat().filter(Boolean)
      const forceUv2 = materials.some(material => Boolean(material.userData?.vmat?.IntParams?.F_FORCE_UV2))
      // F_FORCE_UV2 props keep their lightmap in the third UV set. A mesh that has only the detail UV set is
      // not lightmapped and must keep the live sun; sampling the atlas with the detail UV is the rainbow-box bug.
      const useUv2 = forceUv2 && hasValidLightmapUv(node.geometry, 'uv2')
      const lightmapChannel = useUv2 ? 2 : 1
      const hasLightmapUv = forceUv2 ? useUv2 : hasValidLightmapUv(node.geometry, 'uv1')
      const baked = definition?.external && irradiance && hasLightmapUv && !node.isSkinnedMesh
      if (batched) world.light(node, baked ? useUv2 ? 'uv2' : 'uv1' : undefined)
      else if (baked) node.material = Array.isArray(node.material)
        ? node.material.map(material => bakeMaterial(material, lightmapChannel))
        : bakeMaterial(node.material, lightmapChannel)
      // CS:GO props carry vrad's light in their vertices (tools/csgo): the sun's shadow is in there too.
      const vertexLit = Boolean(csLighting) && !baked && !node.isSkinnedMesh && hasVertexLight(node.geometry)
      if (vertexLit) node.material = Array.isArray(node.material) ? node.material.map(vertexLitMaterial) : vertexLitMaterial(node.material)
      if (environment?.noFog?.includes(node.material.name)) node.material = clearMaterial(node.material)
      if (skyFog && node.material.fog && node.name.startsWith('skybox3d_')) {
        if (!skyMaterials.has(node.material)) skyMaterials.set(node.material, skyboxMaterial(node.material, skyFog))
        node.material = skyMaterials.get(node.material)
      }
      // Ladder rungs are too thin for either shadow map; they only leave ghost bars on the wall behind them.
      node.castShadow = castShadows && !(definition?.external && /ladder/i.test(node.name))
      // The atlas carries the sun's shadow for the static world, which is all the static shadow map holds.
      node.receiveShadow = !baked && !vertexLit
      if (havenMaterials) {
        havenMeshes.push(node)
        const materials = Array.isArray(node.material) ? node.material : [node.material]
        for (const material of materials) havenMaterials.add(material)
      }
    }
  })
  if (!hasGeometry) throw new Error('The GLB default scene does not contain any triangle meshes.')
  // The atlas stores sky and bounce light relative to the map's sun brightness.
  const sunIntensity = importedSun?.intensity ?? MAP_LIGHTING[map.id]?.sunIntensity ?? 2.1
  const bakedScale = MAP_LIGHTING[map.id]?.bakedScale ?? 1
  for (const baked of bakedMaterials.values()) {
    baked.lightMapIntensity = csLighting ? csLighting.lightMapIntensity : sunIntensity * BAKED_LIGHT_RANGE * bakedScale
  }
  if (havenMaterials) applyHavenMaterials(havenMaterials, terrainBase, sourceColors, emissive, map.id)
  // Two-layer csgo_lightmappedgeneric blends paint their second layer in where its texture is in the scene.
  if (definition?.external && havenMaterials) restoreMirageMaterialLayers(havenMeshes, havenMaterials)
  // Older Director environments identify their static placements on nodes, while
  // newer exports also carry the original material paths.
  const staticEnvironment = preparedMap && (definition.external || (!hasAuthoredLights && (hasSourcePlacements ||
    Array.from(havenMaterials).some(material => typeof material.userData.mvmSourceMaterial === 'string'))))
  if (staticEnvironment) {
    if (fog) installHavenFog(scene, havenMaterials, fog)
    for (const material of havenMaterials) {
      if (material.transparent && material.side === THREE.DoubleSide && !material.transmission) material.forceSinglePass = true
      if (material.map) material.map.anisotropy = 8
      if (material.normalMap) material.normalMap.anisotropy = 4
      if (material.roughnessMap) material.roughnessMap.anisotropy = 4
    }
    for (const mesh of havenMeshes) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      mesh.castShadow = definition.external ? materials.every(castsImportedShadow) && !/ladder/i.test(mesh.name)
        : materials.every(material => !material.transparent && !(material.transmission > 0))
    }
    // Train's light_environment has no brightness: CS2 lights it from the bake alone.
    if (importedSun && importedSun.intensity > 0) configureImportedSun(scene, importedSun, model, havenMeshes, map)
    // With the map's own ambient light in the shade, nobody there gets a share of the sun as well.
    if (csLighting && importedSun?.shadow) importedSun.shadow.intensity = 1
    bakeStaticSkins(model)
    const batches = world?.active ? world.build(model, { glsl: BAKED_LIGHT_GLSL, baked: { irradiance, sunShadow, rgbmScale, stationary },
      relight: CS_SUN_RELIGHT, tapShift: CS_SUN_SHADOW_TAP_SHIFT, lightMapIntensity: csLighting?.lightMapIntensity, sun: csLighting?.sun }) : undefined
    compactSharedGeometry(model)
    scene.userData.staticVisibility = batchStaticMap(model, { multiDraw, materialGroups, mergeStatic: Boolean(multiDraw && !materialGroups),
      extra: batches && { ...batches, dispose: world.dispose } })
    if (batches) scene.add(batches.group)
    // CS:GO maps bring their ambient cubes instead of CS2's volumes.
    const cubes = csLighting && environment.ambientCubes ? ambientProbeSource(environment.ambientCubes) : undefined
    if (cubes) scene.userData.worldLight = cubes.source
    scene.userData.worldProbes = cubes?.source ?? (batches && world.probes)
    scene.userData.ownedTextures = [...(cubes?.textures ?? []), ...(windows?.textures ?? [])]
    if (windows) scene.userData.windowTint = windows.tint
    scene.userData.mapPieces = collectPieces(model, batches?.pieces, scene.userData.staticVisibility.pieces)
    scene.userData.geometrySources = releaseGeometryAfterUpload(model)
    // CS2 dust and haze cards (csgo_effects) fade edge-on and drift; drawn plain they hang in the sky as flat slabs.
    model.traverse(node => {
      if (node.isMesh) for (const material of [node.material].flat()) patchCsEffectCard(material)
    })
    if (csLighting) {
      // CS2 material inputs (roughness, specular flags, occlusion, overlay blend modes), then the debug views over them.
      model.traverse(node => {
        if (node.isMesh) for (const material of [node.material].flat()) if (!mirrorSky(material, skyPanorama, csLighting.exposure) && !beachFoam(material)) {
          patchCsSurface(material, csLighting.sun)
          patchWindow(material, windows)
        }
      })
      model.traverse(node => {
        if (node.isMesh) for (const material of [node.material].flat()) patchCsDebugViews(material)
      })
    } else if (map.id === 'local-mirage') gradeMirageScenery(scene, model)
    else if (MAP_LIGHTING[map.id]?.daylightGrade) gradeDaylightScenery(scene, model, MAP_LIGHTING[map.id].daylightGrade)
    if (multiDraw && materialGroups) {
      const configured = new WeakSet()
      scene.onBeforeRender = renderer => {
        if (!configured.has(renderer)) {
          renderer.setOpaqueSort(sortOpaqueDraws)
          configured.add(renderer)
        }
      }
    }
    scene.userData.staticScenery = true
  }
  addLocalLights(scene, map.spawn, hasAuthoredLights, staticEnvironment, staticEnvironment && sun, map.id, importedSun?.castShadow,
    csLighting)
  if (csLighting) {
    scene.userData.csToneMapping = { exposure: csLighting.exposure, curve: csLighting.curve, lut: createLutTexture(csLighting.lut) }
    // CS2's own fog comes with the source textures; without them a map keeps the picture it had. Programs read it only
    // when the scene has a fog, so one that starts beyond every map stands in.
    scene.userData.csFog = scene.userData.staticVisibility && world?.active ? worldFogValues(environment, panoramaHarmonics(skyPanorama)) : null
    if (scene.userData.csFog) scene.fog ??= new THREE.Fog(map.palette.sky, 1e6, 2e6)
    else addSource1Fog(scene, environment, csLighting.exposure)
  }
  scene.add(model)
  const atmosphere = MAP_LIGHTING[map.id]
  if (definition?.external && !sky && (atmosphere?.horizon || skyPanorama?.isTexture)) {
    addImportedAtmosphere(scene, atmosphere ?? {}, importedSun, skyPanorama)
  }
  // The materials' program keys are closures over this scope, so this list would keep every mesh the static batches
  // replaced, vertex data and all: about 250 MB on Train.
  havenMeshes?.splice(0)
  return scene
}

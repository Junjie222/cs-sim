// Reader of a CS2 map pack's source-texture layer (source-textures/, written by tools/cs2/pack-source-textures.py):
// Valve's own texture blocks, one row of material parameters per glTF material, and the vertex data the map packer
// dropped. Everything here is plain data; map-texture-arrays.mjs puts the blocks on the GPU.

export const WORLD_TEXTURES_SCHEMA = 'strafe-cs-source-textures-1'
export const WORLD_VERTICES_MAGIC = 0x31585653
/** The texture files by the largest mip they hold. */
export const WORLD_TIERS = [512, 1024, 2048]
/** Largest size of each file, in bytes. The pack reader applies the same limits. */
export const WORLD_LAYER_LIMITS = { materials: 8 * 1024 ** 2, vertices: 64 * 1024 ** 2,
  512: 512 * 1024 ** 2, 1024: 1024 ** 3, 2048: 3 * 1024 ** 3 }

const MAX_TEXTURES = 16384
const MAX_MATERIALS = 8192
const MAX_SIDE = 8192
const FAMILY_FORMATS = { C: ['bc7'], N: ['bc7'], H: ['bc7', 'bc5'], X: ['bc7'] }
const KINDS = ['lightmapped', 'complex', 'simple', 'vertexlit', 'foliage', 'twoway']
const SHA256 = /^[a-f\d]{64}$/

const fail = message => { throw new Error(`Source textures: ${message}`) }
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const powerOfTwo = value => Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0
export const blockBytes = (width, height) => Math.max(1, (width + 3) >> 2) * Math.max(1, (height + 3) >> 2) * 16

function numbers(value, length, fallback, label) {
  if (value === undefined || value === null) return fallback
  if (!Array.isArray(value) || value.length !== length || !value.every(Number.isFinite)) fail(`${label} must hold ${length} numbers.`)
  return value
}

function number(value, fallback, label) {
  if (value === undefined || value === null) return fallback
  if (!Number.isFinite(value)) fail(`${label} must be a number.`)
  return value
}

function choice(value, options, fallback, label) {
  if (value === undefined || value === null) return fallback
  if (!options.includes(value)) fail(`${label} has the unknown value ${JSON.stringify(value)}.`)
  return value
}

function validateFiles(files) {
  if (!plain(files)) fail('the file list is missing.')
  const result = {}
  for (const key of ['512', '1024', '2048', 'vertices']) {
    const row = files[key]
    if (row === undefined || row === null) { result[key] = null; continue }
    const name = key === 'vertices' ? 'vertices.bin' : `textures-${key}.bin`
    if (!plain(row) || row.file !== name || !Number.isSafeInteger(row.bytes) || row.bytes < 0 ||
        row.bytes > WORLD_LAYER_LIMITS[key] || !SHA256.test(row.sha256 ?? '')) fail(`the entry of ${name} is not valid.`)
    result[key] = { file: name, bytes: row.bytes, sha256: row.sha256 }
  }
  if (!result['512']) fail('textures-512.bin is missing.')
  return result
}

function validateTexture(row, index, files) {
  if (!plain(row) || !FAMILY_FORMATS[row.use]) fail(`texture ${index} has no known use.`)
  const base = { id: index, name: String(row.name ?? index), use: row.use, decode: row.decode === 'srgb' }
  if (row.constant !== undefined) {
    const constant = numbers(row.constant, 4, null, `texture ${index} constant`)
    if (!constant || constant.some(value => value < 0 || value > 255)) fail(`texture ${index} has no valid constant.`)
    return { ...base, constant: constant.map(Math.round), mips: [] }
  }
  if (!FAMILY_FORMATS[row.use].includes(row.format) || Boolean(row.srgb) !== (row.use === 'C')) {
    fail(`texture ${index} has the format ${row.format}${row.srgb ? ' sRGB' : ''}, which its use ${row.use} cannot take.`)
  }
  if (!powerOfTwo(row.width) || !powerOfTwo(row.height) || Math.max(row.width, row.height) > MAX_SIDE) fail(`texture ${index} has the size ${row.width} x ${row.height}.`)
  if (!Array.isArray(row.mips) || !row.mips.length) fail(`texture ${index} has no mips.`)
  // The largest stored mip can be smaller than the source (4096 px levels are not packed). The tool writes the size of
  // every level; without it the first is found by its bytes.
  let [, , first, width, height] = row.mips[0] ?? []
  width ??= row.width; height ??= row.height
  while (blockBytes(width, height) !== first && Math.max(width, height) > 4) { width = Math.max(1, width >> 1); height = Math.max(1, height >> 1) }
  const mips = row.mips.map((mip, level) => {
    if (!Array.isArray(mip) || mip.length < 3) fail(`texture ${index} mip ${level} is not valid.`)
    const [tier, offset, bytes] = mip
    const w = Math.max(1, width >> level), h = Math.max(1, height >> level)
    if (!WORLD_TIERS.includes(Number(tier)) || !Number.isSafeInteger(offset) || offset < 0 || offset % 16 || bytes !== blockBytes(w, h)) {
      fail(`texture ${index} mip ${level} does not fit a ${w} x ${h} level.`)
    }
    const file = files[tier]
    if (file && offset + bytes > file.bytes) fail(`texture ${index} mip ${level} lies outside ${file.file}.`)
    return { tier: Number(tier), offset, bytes, width: w, height: h }
  })
  return { ...base, format: row.format, width: row.width, height: row.height, mean: numbers(row.mean, 4, [0.5, 0.5, 0.5, 1], `texture ${index} mean`), mips }
}

function materialDefaults(row, index, textures) {
  const label = `material ${index}`
  const texture = (id, uses, fallback = -1) => {
    if (id === undefined || id === null || id === -1) return fallback
    if (!Number.isInteger(id) || !textures[id]) fail(`${label} refers to the missing texture ${id}.`)
    if (!uses.includes(textures[id].use)) fail(`${label} uses texture ${id} (${textures[id].use}) as ${uses}.`)
    return id
  }
  const xform = value => numbers(value, 6, [1, 0, 0, 0, 1, 0], `${label} UV transform`)
  const pair = (value, fallback) => numbers(value, 2, fallback, `${label} pair`)
  const triple = (value, fallback) => numbers(value, 3, fallback, `${label} triple`)
  const matrix = value => numbers(value, 12, null, `${label} colour matrix`)
  const border = value => plain(value) ? { spread: number(value.spread, 0, label), softness: number(value.softness, 0, label),
    offset: number(value.offset, 0, label), tint: triple(value.tint, [1, 1, 1]), layers: pair(value.layers, [1, 0]), masked: Boolean(value.masked),
    mode: number(value.mode, 0, label), roughness: value.roughness ?? null, strength: number(value.strength, 1, label) } : null
  const bevel = value => plain(value) ? { spread: number(value.spread, 0, label), softness: number(value.softness, 0, label), offset: number(value.offset, 0, label),
    strength: number(value.strength, 0, label), curve: number(value.curve, 1, label), layers: pair(value.layers, [1, 1]) } : null
  const layer = value => {
    if (!plain(value)) fail(`${label} has a broken layer.`)
    const detail = plain(value.detail) ? { normal: texture(value.detail.normal, 'XN'), uv: number(value.detail.uv, -1, label), xform: xform(value.detail.xform),
      spin: pair(value.detail.spin, [1, 0]), scale: pair(value.detail.scale, [1, 1]), contrast: number(value.detail.contrast, 1, label) } : null
    return {
      color: texture(value.color, 'C'), normal: texture(value.normal, 'N'), height: texture(value.height, 'H'),
      uv: choice(value.uv, [0, 1, 2], 1, `${label} uv`), xform: xform(value.xform), spin: pair(value.spin, [1, 0]), scale: pair(value.scale, [1, 1]),
      // The layers of csgo_lightmappedgeneric turn their normal map on its own; without a row it follows the colour.
      normalXform: numbers(value.normalXform, 6, null, `${label} normal transform`),
      adjust: matrix(value.adjust), colorAdjust: matrix(value.colorAdjust), tintMask: pair(value.tintMask, [1, 1]), roughness: pair(value.roughness, [1, 1]),
      ao: triple(value.ao, [0, 0.5, 1]), normalContrast: number(value.normalContrast, 1, label), heightScale: number(value.heightScale, 1, label),
      heightZero: number(value.heightZero, 0.5, label), metal: value.metal !== false, modelTint: value.modelTint !== false,
      vertexColor: choice(value.vertexColor, [0, 1, 2], 0, `${label} vertex colour`), detail: detail?.normal >= 0 ? detail : null,
    }
  }
  const layers = Array.isArray(row.layers) ? row.layers.map(layer) : []
  if (!layers.length || layers.length > 3) fail(`${label} has ${layers.length} layers.`)
  const family = choice(row.family, ['E', 'G'], 'G', `${label} family`)
  const generic = plain(row.generic) ? row.generic : {}
  const combine = value => ({ color: pair(value?.color, [0, 1]), normal: pair(value?.normal, [0, 1]), ao: pair(value?.ao, [0, 1]),
    roughness: pair(value?.roughness, [0, 1]), metal: pair(value?.metal, [0, 1]) })
  const upper = value => ({ softness: number(value.softness, 0.01, label), underlying: number(value.underlying, 1, label),
    maskWithHeight: number(value.maskWithHeight, 0, label), combine: combine(value.combine),
    facing: plain(value.facing) ? { dir: triple(value.facing.dir, [0, 0, 1]), spread: number(value.facing.spread, 0.5, label),
      normal: number(value.facing.normal, 1, label), softness: number(value.facing.softness, 0.1, label) } : null,
    border: border(value.border), bevel: bevel(value.bevel) })
  const blend = plain(row.blend) && layers.length > 1
    ? { new: Boolean(row.blend.new), rangeStrength: number(row.blend.rangeStrength, 1, label),
        upper: layers.slice(1).map((_, i) => upper(row.blend.upper?.[i] ?? {})) } : null
  const overlay = plain(row.overlay) && texture(row.overlay.tex, 'X') >= 0
    ? { tex: row.overlay.tex, uv: choice(row.overlay.uv, [0, 1, 2], 2, `${label} overlay uv`), xform: xform(row.overlay.xform), scale: number(row.overlay.scale, 1, label),
        dark: number(row.overlay.dark, 1, label), bright: number(row.overlay.bright, 1, label), mode: number(row.overlay.mode, 0, label), mask: number(row.overlay.mask, 0, label),
        layerStrengths: triple(row.overlay.layerStrengths, [1, 1, 1]), maskStrengths: triple(row.overlay.maskStrengths, [0, 0, 0]) } : null
  const details = (Array.isArray(generic.details) ? generic.details : []).slice(0, 2).map(value => ({ tex: texture(value?.tex, 'X'), mode: number(value?.mode, 1, label),
    xform: xform(value?.xform), tint: triple(value?.tint, [1, 1, 1]), amount: number(value?.amount, 1, label), toFull: number(value?.toFull, 0, label),
    mask: texture(value?.mask, 'XH'), normal: texture(value?.normal, 'XN'), strength: number(value?.strength, 1, label),
    uv: choice(value?.uv, [1, 2], 1, `${label} detail uv`), maskUv: choice(value?.maskUv, [1, 2], 1, `${label} detail mask uv`) })).filter(value => value.tex >= 0 || value.normal >= 0)
  const mod = plain(generic.blend) ? generic.blend : null
  const decal = plain(generic.decal) && texture(generic.decal.tex, 'X') >= 0
    ? { tex: generic.decal.tex, uv: choice(generic.decal.uv, [1, 2], 1, `${label} decal uv`), multiply: Boolean(generic.decal.mode) } : null
  const emissive = plain(generic.emissive) ? { mask: texture(generic.emissive.mask, 'X'), tint: triple(generic.emissive.tint, [1, 1, 1]), albedo: number(generic.emissive.albedo, 1, label),
    uv: choice(generic.emissive.uv, [1, 2], 1, `${label} emissive uv`) } : null
  // Light through the back of a leaf or a cloth: its own colour, a texture or one colour.
  const through = plain(generic.transmissive) ? { albedo: Boolean(generic.transmissive.albedo), tex: texture(generic.transmissive.tex, 'X'), color: triple(generic.transmissive.color, [1, 1, 1]) } : null
  // The rounded edge of a lightmapped blend is stored by the shader's own three numbers.
  const edge = plain(mod?.bevel) ? { softness: number(mod.softness, 0, label) * number(mod.bevel.width, 1, label), strength: number(mod.bevel.strength, 0, label),
    sharpness: number(mod.bevel.sharpness, 0, label) } : null
  const foliage = plain(generic.foliage) ? { gradientPower: number(generic.foliage.gradientPower, 1, label), gradientAmount: number(generic.foliage.gradientAmount, 0, label),
    aoPower: number(generic.foliage.aoPower, 1, label), aoAmount: number(generic.foliage.aoAmount, 0, label), grazing: number(generic.foliage.grazing, 0, label),
    boost: number(generic.foliage.boost, 1, label), boostDistance: number(generic.foliage.boostDistance, 1, label) } : null
  return {
    index, shader: String(row.shader ?? ''), family, skip: row.skip ? String(row.skip) : null, masked: choice(row.alpha, ['opaque', 'mask'], 'opaque', `${label} alpha`) === 'mask',
    cutoff: number(row.cutoff, 0.5, label), aaEdge: number(row.aaEdge, 1, label), doubleSided: Boolean(row.doubleSided), tint: triple(row.tint, [1, 1, 1]),
    modelTint: number(row.modelTint, 1, label), reflectance: number(row.reflectance, 0.04, label), directSpecular: row.directSpecular !== false,
    indirectSpecular: row.indirectSpecular !== false, aoOnDirect: row.aoOnDirect !== false, flatLightmap: Boolean(row.flatLightmap),
    depthBias: Boolean(row.depthBias), scaleUv: pair(row.scaleUv, [0, 0]), address: pair(row.address, [0, 0]), layers, blend, overlay,
    generic: {
      kind: choice(generic.kind, KINDS, 'lightmapped', `${label} kind`),
      blend: mod && layers.length > 1 ? { fancy: number(mod.fancy, 0, label), mod: texture(mod.mod, 'X'), modXform: xform(mod.modXform), softness: number(mod.softness, 0, label),
        tint1: triple(mod.tint1, [1, 1, 1]), tint2: triple(mod.tint2, [1, 1, 1]), border: border(mod.border), bevel: edge } : null,
      aoUv: choice(generic.aoUv, [1, 2], 1, `${label} aoUv`), maskUv: choice(generic.maskUv, [1, 2], 1, `${label} maskUv`), aoScale: number(generic.aoScale, 0, label),
      aoXform: numbers(generic.aoXform, 6, null, `${label} occlusion transform`), aoFromAlpha: Boolean(generic.aoFromAlpha), paintColor: Boolean(generic.paintColor),
      normalStrength: number(generic.normalStrength, 1, label), metal: number(generic.metal, 0, label), metal2: number(generic.metal2, number(generic.metal, 0, label), label), metalMap: texture(generic.metalMap, 'X'), metalFromAlpha: Boolean(generic.metalFromAlpha),
      vertexTint: choice(generic.vertexTint, ['all', 'masked', 'none'], 'all', `${label} vertex tint`), colorAdjust: matrix(generic.colorAdjust),
      emissive, decal, details, foliage, transmissive: through,
    },
  }
}

/** Check materials.json against its map and scene and fill every default of the contract. Throws on anything odd. */
export function validateWorldMaterials(json, mapCode, sceneSha256) {
  if (!plain(json) || json.schema !== WORLD_TEXTURES_SCHEMA) fail('unknown schema.')
  if (json.map !== mapCode) fail(`made for ${json.map}, not ${mapCode}.`)
  if (!SHA256.test(sceneSha256 ?? '') || json.scene !== sceneSha256) fail('made for another version of the scene.')
  const files = validateFiles(json.files)
  if (!Array.isArray(json.textures) || json.textures.length > MAX_TEXTURES) fail('the texture list is not valid.')
  if (!Array.isArray(json.materials) || json.materials.length > MAX_MATERIALS) fail('the material list is not valid.')
  const textures = json.textures.map((row, index) => validateTexture(row, index, files))
  const materials = json.materials.map((row, index) => {
    if (row === null) return null
    if (!plain(row)) fail(`material ${index} is not valid.`)
    // A skipped material stays on the old path; its other fields may be missing.
    return row.skip ? { index, shader: String(row.shader ?? ''), skip: String(row.skip) } : materialDefaults(row, index, textures)
  })
  return { map: json.map, scene: json.scene, files, textures, materials }
}

/** The dropped vertex data of a primitive, as views into the file. */
export function readWorldVertices(buffer) {
  const data = buffer instanceof ArrayBuffer ? buffer : buffer?.buffer
  if (!(data instanceof ArrayBuffer) || data.byteLength < 16 || data.byteLength % 4) fail('vertices.bin is not valid.')
  const head = new Uint32Array(data, 0, 4)
  if (head[0] !== WORLD_VERTICES_MAGIC || head[1] !== 1) fail('vertices.bin has an unknown format.')
  const count = head[2]
  if (16 + count * 32 > data.byteLength) fail('vertices.bin is cut short.')
  const records = new Uint32Array(data, 16, count * 8), rows = new Map()
  const view = (Type, offset, length) => {
    if (!offset) return undefined
    if (offset % 4 || offset + length * Type.BYTES_PER_ELEMENT > data.byteLength) fail('vertices.bin points outside itself.')
    return new Type(data, offset, length)
  }
  for (let i = 0; i < count; i += 1) {
    const [mesh, primitive, vertices, hash, paint, params, uv2, marks] = records.subarray(i * 8, i * 8 + 8)
    rows.set(`${mesh}:${primitive}`, { count: vertices, hash, paint: view(Uint8Array, paint, vertices * 4), params: view(Uint8Array, params, vertices * 4),
      uv2: view(Float32Array, uv2, vertices * 2),
      // The packed scene's lightmap set of this mesh is this second UV set: the map packer mistook it.
      noLightmap: Boolean(marks & 1) })
  }
  return { size: rows.size, get: (mesh, primitive) => rows.get(`${mesh}:${primitive}`) }
}

/** FNV-1a over a primitive's position bytes, the check value of vertices.bin. */
export function positionHash(bytes) {
  let hash = 0x811c9dc5
  for (let i = 0; i < bytes.length; i += 1) hash = Math.imul(hash ^ bytes[i], 0x01000193) >>> 0
  return hash >>> 0
}

const streamOf = file => typeof file?.stream === 'function' ? file : undefined

/**
 * Open a map's source-texture layer. `files` holds the pack records by role: { materials, vertices, 512, 1024, 2048 };
 * the texture files stay closed until they are streamed to the GPU. Undefined when the pack has no layer.
 */
export async function loadWorldPack(files, mapCode, sceneSha256) {
  if (!files?.materials) return undefined
  if (files.materials.size > WORLD_LAYER_LIMITS.materials) fail('materials.json is too large.')
  const world = validateWorldMaterials(JSON.parse(await files.materials.text()), mapCode, sceneSha256)
  let vertices = { size: 0, get: () => undefined }
  if (world.files.vertices) {
    if (!files.vertices || files.vertices.size !== world.files.vertices.bytes) fail('vertices.bin is missing.')
    if (files.vertices.size) vertices = readWorldVertices(await files.vertices.arrayBuffer())
  }
  const tiers = new Map()
  for (const tier of WORLD_TIERS) {
    const entry = world.files[tier], file = streamOf(files[tier])
    if (!entry || !file) continue
    if (Number.isFinite(file.size) && file.size !== entry.bytes) fail(`${entry.file} has the wrong size.`)
    tiers.set(tier, { size: entry.bytes, stream: () => file.stream() })
  }
  if (!tiers.has(512)) fail('textures-512.bin is missing.')
  return { ...world, vertices, tiers }
}

/** The glTF primitives the batches cannot take, judged from the JSON alone. Returns the materials they still need. */
export function uncoveredMaterials(json, pack, { exclude } = {}) {
  const keep = new Set(), counts = new Map()
  const reject = (mesh, only) => {
    for (const [index, primitive] of (json.meshes?.[mesh]?.primitives ?? []).entries()) {
      if ((only === undefined || only === index) && primitive.material !== undefined) keep.add(primitive.material)
    }
  }
  for (const [mesh, row] of (json.meshes ?? []).entries()) {
    for (const [index, primitive] of (row.primitives ?? []).entries()) {
      const material = pack.materials[primitive.material]
      const vertices = json.accessors?.[primitive.attributes?.POSITION]?.count
      const side = pack.vertices.get(mesh, index)
      counts.set(`${mesh}:${index}`, vertices)
      if (!material || material.skip || primitive.targets?.length || (primitive.mode ?? 4) !== 4 || primitive.attributes?.TEXCOORD_0 === undefined ||
          (side && side.count !== vertices)) reject(mesh, index)
    }
  }
  for (const [index, node] of (json.nodes ?? []).entries()) {
    if (node.mesh === undefined) continue
    if (node.skin !== undefined || node.children?.length || node.extensions?.EXT_mesh_gpu_instancing || exclude?.(node, index)) reject(node.mesh)
  }
  return keep
}

/**
 * The GLB's images that only batched materials use: the batches read the source blocks instead, so decoding these would
 * be wasted. `keep` lists the materials something else still draws.
 */
export function skippableImages(json, pack, keep) {
  const used = new Map()
  const visit = (value, material) => {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (key === 'extras') continue
      if (plain(child) && Number.isInteger(child.index) && /texture$/i.test(key)) {
        const texture = json.textures?.[child.index]
        const image = texture?.source ?? Object.values(texture?.extensions ?? {}).find(row => Number.isInteger(row?.source))?.source
        if (Number.isInteger(image)) used.set(image, (used.get(image) ?? true) && Boolean(pack.materials[material]) && !pack.materials[material].skip && !keep.has(material))
      }
      visit(child, material)
    }
  }
  for (const [index, material] of (json.materials ?? []).entries()) visit(material, index)
  return new Set([...used].filter(([, only]) => only).map(([image]) => image))
}

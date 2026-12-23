// The material table of the batched CS2 world: one row of 64 RGBA32UI texels per glTF material, read by the fragment
// shader. The packer and the GLSL that reads it live here together; nothing else knows a texel number.
import * as THREE from 'three'
import { REF_CONSTANT, REF_PRESENT, REF_SRGB } from './map-texture-arrays.mjs'

export const WORLD_TABLE_WIDTH = 64

const T = { base: 0, layer: 4, upper: 28, overlay: 38, detail: 42, generic: 42 }
const LAYER_TEXELS = 8, UPPER_TEXELS = 5, DETAIL_TEXELS = 3

export const WORLD_FLAGS = { masked: 1, directSpecular: 2, indirectSpecular: 4, aoOnDirect: 8, flatLightmap: 16, overlay: 32, blend: 64, layer3: 128,
  tintMasked: 256, tintNone: 512, metalFromAlpha: 1024, metalMap: 2048, colorAdjust: 4096, emissive: 8192, decal: 16384, decalMultiply: 32768,
  foliage: 65536, twoway: 131072, border: 262144, bevel: 524288, aoUv2: 1048576, maskUv2: 2097152, decalUv2: 4194304, newBlend: 8388608, vertexlit: 16777216, aoXform: 33554432,
  aoFromAlpha: 67108864, emissiveUv2: 134217728, transmissive: 268435456, clampU: 536870912, clampV: 1073741824 }
const LAYER = { uvShift: 0, adjust: 4, colorAdjust: 8, metal: 16, modelTint: 32, vertexShift: 6, detail: 256, normalXform: 512 }
const UPPER = { border: 1, masked: 2, modeShift: 2, roughness: 16, bevel: 32, facing: 64 }

const half = (a, b = 0) => (THREE.DataUtils.toHalfFloat(clampHalf(a)) | THREE.DataUtils.toHalfFloat(clampHalf(b)) << 16) >>> 0
// Clamp, border and mirror-once textures do not repeat. Only plain materials (family G) use them; a mirrored one never leaves 0..1.
const held = (row, axis) => row.family === 'G' && row.address[axis] >= 2
const clampHalf = value => Math.min(65504, Math.max(-65504, value))
const floatView = new Float32Array(1), bitsView = new Uint32Array(floatView.buffer)
const bits = value => { floatView[0] = value; return bitsView[0] }

/** The tint of the placed object: the GLB's factor without the material's own colour tint. */
export function objectTint(factor, tint) {
  if (!factor) return [1, 1, 1]
  return [0, 1, 2].map(i => { const value = tint[i] > 1e-4 ? factor[i] / tint[i] : 1; return Math.abs(value - 1) < 0.004 ? 1 : value })
}

/** Which optional shader parts a map needs at all; the rest is left out of its programs. */
export function worldFeatures(materials) {
  const found = { layer3: false, biplanar: false, uv2: false, overlay: false, border: false, bevel: false, facing: false, layerDetail: false, detail: false,
    decal: false, emissive: false, foliage: false, twoway: false, metalMap: false, clamp: false }
  for (const row of materials) {
    if (!row || row.skip) continue
    found.layer3 ||= row.layers.length > 2
    for (const layer of row.layers) {
      found.biplanar ||= layer.uv === 0 || layer.detail?.uv === 0
      found.uv2 ||= layer.uv === 2 || layer.detail?.uv === 2
      found.layerDetail ||= row.family === 'E' && Boolean(layer.detail)
    }
    found.overlay ||= Boolean(row.overlay); found.clamp ||= held(row, 0) || held(row, 1)
    found.biplanar ||= row.overlay?.uv === 0
    found.uv2 ||= row.overlay?.uv === 2 || row.generic.aoUv === 2 || row.generic.maskUv === 2 || row.generic.decal?.uv === 2 ||
      row.generic.emissive?.uv === 2 || row.generic.details.some(detail => detail.uv === 2 || detail.maskUv === 2)
    for (const upper of row.blend?.upper ?? []) {
      found.border ||= Boolean(upper.border); found.bevel ||= Boolean(upper.bevel); found.facing ||= Boolean(upper.facing)
    }
    found.border ||= Boolean(row.generic.blend?.border); found.bevel ||= Boolean(row.generic.blend?.bevel)
    found.detail ||= row.generic.details.length > 0
    found.decal ||= Boolean(row.generic.decal); found.emissive ||= Boolean(row.generic.emissive)
    found.foliage ||= Boolean(row.generic.foliage); found.twoway ||= row.generic.kind === 'twoway'; found.metalMap ||= row.generic.metalMap >= 0; found.transmissive ||= Boolean(row.generic.transmissive)
  }
  return found
}

/**
 * Pack the rows of the covered materials. `plan` supplies the texture references. `factors` holds the GLB's base colour
 * factor per material: the exporter multiplied the material's own tint with the tint of the object that uses it, and the
 * shaders treat those two differently. `extraRows` are left empty after the materials (the light volumes go there).
 */
export function packWorldTable(materials, plan, textures, { factors, extraRows = 0 } = {}) {
  const height = Math.max(1, materials.length + extraRows), data = new Uint32Array(WORLD_TABLE_WIDTH * height * 4)
  for (const [index, row] of materials.entries()) {
    if (!row || row.skip || !plan.materialArrays[index]) continue
    const start = index * WORLD_TABLE_WIDTH * 4
    const put = (texel, ...values) => data.set(values, start + texel * 4)
    const ref = id => plan.ref(index, id)
    const matrix = (texel, offset, values) => { for (let i = 0; i < 6; i += 1) data[start + texel * 4 + offset + i] = values ? half(values[i * 2], values[i * 2 + 1]) : 0 }
    const generic = row.generic, blend = generic.blend, F = WORLD_FLAGS
    let flags = 0
    const flag = (on, bit) => { if (on) flags |= bit }
    flag(row.masked, F.masked); flag(row.directSpecular, F.directSpecular); flag(row.indirectSpecular, F.indirectSpecular)
    flag(row.aoOnDirect, F.aoOnDirect); flag(row.flatLightmap, F.flatLightmap); flag(row.overlay, F.overlay)
    flag(row.layers.length > 1, F.blend); flag(row.layers.length > 2, F.layer3)
    flag(generic.vertexTint === 'masked', F.tintMasked); flag(generic.vertexTint === 'none', F.tintNone)
    flag(generic.metalFromAlpha, F.metalFromAlpha); flag(generic.metalMap >= 0, F.metalMap); flag(generic.colorAdjust, F.colorAdjust)
    flag(generic.emissive, F.emissive); flag(generic.decal, F.decal); flag(generic.decal?.multiply, F.decalMultiply); flag(generic.foliage, F.foliage)
    flag(generic.kind === 'twoway', F.twoway); flag(blend?.border && blend.fancy > 1, F.border); flag(blend?.bevel && blend.fancy > 1, F.bevel)
    flag(generic.aoUv === 2, F.aoUv2); flag(generic.maskUv === 2, F.maskUv2); flag(generic.decal?.uv === 2, F.decalUv2)
    flag(row.blend?.new, F.newBlend); flag(generic.kind === 'vertexlit', F.vertexlit)
    flag(generic.aoXform, F.aoXform); flag(generic.aoFromAlpha, F.aoFromAlpha); flag(generic.emissive?.uv === 2, F.emissiveUv2); flag(generic.transmissive, F.transmissive)
    flag(held(row, 0), F.clampU); flag(held(row, 1), F.clampV)
    put(0, flags >>> 0, half(row.cutoff, row.aaEdge), half(row.reflectance, row.modelTint), half(generic.normalStrength, generic.aoScale))
    put(1, half(row.tint[0], row.tint[1]), half(row.tint[2], generic.metal), half(row.blend?.rangeStrength ?? 1, blend?.softness ?? 0), blend?.fancy ?? 0)
    const object = objectTint(factors?.[index], row.tint)
    put(2, half(object[0], object[1]), half(object[2]), 0, 0)
    for (const [i, layer] of row.layers.entries()) {
      const at = T.layer + i * LAYER_TEXELS
      const size = layer.height >= 0 && !textures[layer.height].constant ? textures[layer.height] : { width: 1, height: 1 }
      // A biplanar layer has no mesh UVs: its rows carry the scale of the projection instead.
      const xform = layer.uv === 0 ? [layer.scale[0], 0, 0, 0, layer.scale[1], 0] : layer.xform
      const own = layer.normalXform
      const kind = layer.uv << LAYER.uvShift | (layer.adjust ? LAYER.adjust : 0) | (layer.colorAdjust ? LAYER.colorAdjust : 0) | (layer.metal ? LAYER.metal : 0) |
        (layer.modelTint ? LAYER.modelTint : 0) | layer.vertexColor << LAYER.vertexShift | (layer.detail ? LAYER.detail : 0) | (own ? LAYER.normalXform : 0)
      put(at, ...ref(layer.color), ...ref(layer.normal))
      put(at + 1, ...ref(layer.height), kind, half(Math.log2(size.width), Math.log2(size.height)))
      put(at + 2, bits(xform[0]), bits(xform[1]), bits(xform[2]), half(layer.spin[0], layer.spin[1]))
      put(at + 3, bits(xform[3]), bits(xform[4]), bits(xform[5]), half(layer.heightZero, layer.heightScale))
      matrix(at + 4, 0, layer.adjust)
      // Family G has no second matrix; a separate transform of the normal map takes its place, as floats.
      if (row.family === 'G' && own) data.set(own.map(bits), start + (at + 5) * 4 + 2)
      else matrix(at + 5, 2, layer.colorAdjust)
      put(at + 7, half(...layer.tintMask), half(...layer.roughness), half(layer.ao[0], layer.ao[1]), half(layer.ao[2], layer.normalContrast))
      if (row.family === 'E' && layer.detail) {
        const detail = layer.detail, set = detail.uv < 0 ? layer.uv : detail.uv, scale = detail.scale
        const rows = set === 0 ? [scale[0], 0, 0, 0, scale[1], 0] : detail.xform
        const to = T.detail + i * DETAIL_TEXELS
        put(to, ...ref(detail.normal), set, half(detail.spin[0], detail.spin[1]))
        put(to + 1, bits(rows[0]), bits(rows[1]), bits(rows[2]), half(detail.contrast))
        put(to + 2, bits(rows[3]), bits(rows[4]), bits(rows[5]), 0)
      }
    }
    for (const [i, upper] of (row.blend?.upper ?? []).entries()) {
      const at = T.upper + i * UPPER_TEXELS, border = upper.border, bevel = upper.bevel, facing = upper.facing, combine = upper.combine
      const kind = (border ? UPPER.border : 0) | (border?.masked ? UPPER.masked : 0) | (border?.mode ?? 0) << UPPER.modeShift |
        (border && border.roughness !== null ? UPPER.roughness : 0) | (bevel ? UPPER.bevel : 0) | (facing ? UPPER.facing : 0)
      put(at, kind, half(upper.softness, upper.maskWithHeight), half(...combine.color), half(...combine.normal))
      put(at + 1, half(...combine.ao), half(...combine.roughness), half(...combine.metal), half(upper.underlying))
      put(at + 2, half(border?.spread ?? 0, border?.softness ?? 0), half(border?.offset ?? 0, border?.roughness ?? 0), half(border?.tint[0] ?? 1, border?.tint[1] ?? 1),
        half(border?.tint[2] ?? 1, border?.layers[0] ?? 0))
      put(at + 3, half(border?.layers[1] ?? 0, bevel?.spread ?? 0), half(bevel?.softness ?? 0, bevel?.offset ?? 0), half(bevel?.strength ?? 0, bevel?.curve ?? 0),
        half(bevel?.layers[0] ?? 0, bevel?.layers[1] ?? 0))
      put(at + 4, half(facing?.dir[0] ?? 0, facing?.dir[1] ?? 0), half(facing?.dir[2] ?? 1, facing?.spread ?? 0), half(facing?.normal ?? 0, facing?.softness ?? 0), 0)
    }
    if (row.overlay) {
      const overlay = row.overlay, rows = overlay.uv === 0 ? [overlay.xform[0] * overlay.scale, 0, 0, 0, overlay.xform[4] * overlay.scale, 0] : overlay.xform
      put(T.overlay, ...ref(overlay.tex), overlay.uv | overlay.mode << 2 | overlay.mask << 5, half(overlay.dark, overlay.bright))
      put(T.overlay + 1, bits(rows[0]), bits(rows[1]), bits(rows[2]), half(overlay.layerStrengths[0], overlay.layerStrengths[1]))
      put(T.overlay + 2, bits(rows[3]), bits(rows[4]), bits(rows[5]), half(overlay.layerStrengths[2], overlay.maskStrengths[0]))
      put(T.overlay + 3, half(overlay.maskStrengths[1], overlay.maskStrengths[2]), 0, 0, 0)
    }
    if (row.family !== 'G') continue
    const g = T.generic, border = blend?.border, bevel = blend?.bevel, mod = blend?.modXform ?? [1, 0, 0, 0, 1, 0], tint2 = blend?.tint2 ?? [1, 1, 1]
    put(g, ...ref(blend?.mod ?? -1), half(border?.offset ?? 0, border?.softness ?? 0), half(border?.strength ?? 0, border?.tint[0] ?? 1))
    put(g + 1, bits(mod[0]), bits(mod[1]), bits(mod[2]), half(border?.tint[1] ?? 1, border?.tint[2] ?? 1))
    put(g + 2, bits(mod[3]), bits(mod[4]), bits(mod[5]), half(tint2[0], tint2[1]))
    put(g + 3, half(tint2[2], bevel?.softness ?? 0), half(bevel?.strength ?? 0, bevel?.sharpness ?? 0), generic.details.length, 0)
    for (const [i, detail] of generic.details.entries()) {
      const to = g + 4 + i * 4
      put(to, ...ref(detail.tex), detail.mode | (detail.uv === 2 ? 8 : 0) | (detail.maskUv === 2 ? 16 : 0), half(detail.amount, detail.toFull))
      put(to + 1, bits(detail.xform[0]), bits(detail.xform[1]), bits(detail.xform[2]), half(detail.tint[0], detail.tint[1]))
      put(to + 2, bits(detail.xform[3]), bits(detail.xform[4]), bits(detail.xform[5]), half(detail.tint[2], detail.strength))
      put(to + 3, ...ref(detail.mask), ...ref(detail.normal))
    }
    put(g + 12, ...ref(generic.metalMap), ...ref(generic.decal?.tex ?? -1))
    const glow = generic.emissive, leaf = generic.foliage
    put(g + 14, ...ref(glow?.mask ?? -1), half(glow?.tint[0] ?? 0, glow?.tint[1] ?? 0), half(glow?.tint[2] ?? 0, glow?.albedo ?? 0))
    put(g + 15, half(leaf?.gradientPower ?? 1, leaf?.gradientAmount ?? 0), half(leaf?.aoPower ?? 1, leaf?.aoAmount ?? 0), half(leaf?.grazing ?? 0, leaf?.boost ?? 1), half(leaf?.boostDistance ?? 1))
    if (generic.colorAdjust) matrix(g + 16, 0, generic.colorAdjust)
    // The room family E uses for the effects of its upper layers.
    const ao = generic.aoXform ?? [1, 0, 0, 0, 1, 0], first = blend?.tint1 ?? [1, 1, 1], through = generic.transmissive, look = row.layers[0]
    put(T.upper, bits(ao[0]), bits(ao[1]), bits(ao[2]), half(first[0], first[1]))
    put(T.upper + 1, bits(ao[3]), bits(ao[4]), bits(ao[5]), half(first[2], generic.metal2))
    put(T.upper + 2, ...ref(through?.tex ?? -1), half(through?.color[0] ?? 0, through?.color[1] ?? 0), half(through?.color[2] ?? 0, through?.albedo ? 1 : 0))
    put(T.upper + 3, half(...look.roughness), half(look.normalContrast), 0, 0)
  }
  return { data, width: WORLD_TABLE_WIDTH, height }
}

export function createWorldTable(packed) {
  const texture = new THREE.DataTexture(packed.data, packed.width, packed.height, THREE.RGBAIntegerFormat, THREE.UnsignedIntType)
  texture.internalFormat = 'RGBA32UI'
  texture.minFilter = texture.magFilter = THREE.NearestFilter
  texture.needsUpdate = true
  return texture
}

const define = (prefix, values) => Object.entries(values).map(([name, value]) => `#define ${prefix}${name.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()} ${value}`)

/** Accessors for one row. The including shader defines `worldId`, a flat uint. */
export const WORLD_TABLE_GLSL = `
${define('WF_', Object.fromEntries(Object.entries(WORLD_FLAGS).map(([name, bit]) => [name, `${bit}u`]))).join('\n')}
#define WL_ADJUST ${LAYER.adjust}u
#define WL_COLOR_ADJUST ${LAYER.colorAdjust}u
#define WL_METAL ${LAYER.metal}u
#define WL_MODEL_TINT ${LAYER.modelTint}u
#define WL_DETAIL ${LAYER.detail}u
#define WL_NORMAL_XFORM ${LAYER.normalXform}u
#define WU_BORDER ${UPPER.border}u
#define WU_MASKED ${UPPER.masked}u
#define WU_ROUGHNESS ${UPPER.roughness}u
#define WU_BEVEL ${UPPER.bevel}u
#define WU_FACING ${UPPER.facing}u
uniform highp usampler2D worldTable;
uvec4 worldRow( int texel ) { return texelFetch( worldTable, ivec2( texel, int( worldId ) ), 0 ); }
int worldLayerRow( int layer ) { return ${T.layer} + layer * ${LAYER_TEXELS}; }
int worldUpperRow( int upper ) { return ${T.upper} + upper * ${UPPER_TEXELS}; }
int worldDetailRow( int layer ) { return ${T.detail} + layer * ${DETAIL_TEXELS}; }
#define WORLD_OVERLAY_ROW ${T.overlay}
#define WORLD_GENERIC_ROW ${T.generic}
#define WORLD_GENERIC_MORE ${T.upper}
uint worldLayerUvSet( uint kind ) { return kind & 3u; }
uint worldLayerVertexColor( uint kind ) { return ( kind >> ${LAYER.vertexShift} ) & 3u; }
uint worldBorderMode( uint kind ) { return ( kind >> ${UPPER.modeShift} ) & 3u; }
vec3 worldSrgbToLinear( vec3 c ) { return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) ); }
vec3 worldLinearToSrgb( vec3 c ) { return mix( c * 12.92, 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) ); }
// One texture of the row: a constant from the table, or its layer of the array, repeated inside the layer when smaller.
vec4 worldFetch( highp sampler2DArray maps, uint ref, uint constant, vec2 uv, vec2 dx, vec2 dy, vec4 missing ) {
  if ( ( ref & ${REF_PRESENT}u ) == 0u ) return missing;
  vec4 value;
  if ( ( ref & ${REF_CONSTANT}u ) != 0u ) value = unpackUnorm4x8( constant );
  else {
    vec2 repeat = exp2( - vec2( float( ( ref >> 11 ) & 15u ), float( ( ref >> 15 ) & 15u ) ) );
    value = textureGrad( maps, vec3( uv * repeat, float( ref & 2047u ) ), dx * repeat, dy * repeat );
  }
  if ( ( ref & ${REF_SRGB}u ) != 0u ) value.rgb = worldSrgbToLinear( value.rgb );
  return value;
}
// Coordinates of a texture that does not repeat: its edge goes on instead. They stay half a read away from the edge, or the
// filter would mix in the other side.
vec2 worldClamp( uint flags, vec2 uv, vec2 dx, vec2 dy ) {
  vec2 inside = clamp( max( abs( dx ), abs( dy ) ) * 0.5, 1.0 / 1024.0, 0.5 ), kept = clamp( uv, inside, 1.0 - inside );
  return vec2( ( flags & WF_CLAMP_U ) != 0u ? kept.x : uv.x, ( flags & WF_CLAMP_V ) != 0u ? kept.y : uv.y );
}
// A 3x4 colour matrix, row major, from six packed uints.
vec3 worldColorMatrix( uvec4 a, uvec2 b, vec3 c ) {
  vec4 v = vec4( c, 1.0 );
  return vec3( dot( vec4( unpackHalf2x16( a.x ), unpackHalf2x16( a.y ) ), v ), dot( vec4( unpackHalf2x16( a.z ), unpackHalf2x16( a.w ) ), v ),
    dot( vec4( unpackHalf2x16( b.x ), unpackHalf2x16( b.y ) ), v ) );
}
`

// unpackUnorm4x8 is GLSL ES 3.1; three compiles 3.0.
export const WORLD_UNPACK_GLSL = `
vec4 unpackUnorm4x8( uint v ) { return vec4( float( v & 255u ), float( ( v >> 8 ) & 255u ), float( ( v >> 16 ) & 255u ), float( v >> 24 ) ) / 255.0; }
`

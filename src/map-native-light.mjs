// The light of the batched CS2 world. createWorldLighting picks its source: the map's native light layer (source-light/:
// Valve's own HDR lightmap with its light direction, the probe volumes and the cubemaps) or, without one, the baked
// layers the old path reads. The formulas are ports of ValveResourceFormat (MIT) lighting.slang, lighting_lpv.slang,
// envmap.slang and pbr.slang. Volumes and positions are in Source units and axes.
import * as THREE from 'three'

export const WORLD_LIGHT_SCHEMA = 'strafe-cs-native-light-1'
export const WORLD_LIGHT_FILE = 'light.json'
/** The block files of the layer. Probe light and cubemaps are optional. */
export const WORLD_LIGHT_FILES = { irradiance: 'irradiance.bin', directional: 'directional.bin', shadows: 'shadows.bin', probes: 'probes.bin',
  probeShadows: 'probe-shadows.bin', cubemaps: 'cubemaps.bin' }
export const WORLD_LIGHT_LIMIT = 128 * 1024 ** 2
const FORMATS = { bc1: 8, bc4: 8, bc5: 16, bc6h: 16, bc7: 16 }
const SHA256 = /^[a-f\d]{64}$/
const CELL = 2 * 39.37007874
const GRID_CELLS = 4 * 1024 ** 2
const EXTEND = 0.1
export const VOLUME_NONE = 255
export const VOLUME_TEXELS = 15

const fail = message => { throw new Error(`Native light: ${message}`) }
const levelBytes = (format, width, height, depth) => Math.max(1, (width + 3) >> 2) * Math.max(1, (height + 3) >> 2) * FORMATS[format] * depth

/** Every level of a light file in file order: largest first, each with all its slices or layers. */
export function lightLevels({ format, width, height, depth = 1, mips = 1, layered = false }) {
  return Array.from({ length: mips }, (_, level) => {
    const w = Math.max(1, width >> level), h = Math.max(1, height >> level), d = layered ? depth : Math.max(1, depth >> level)
    return { level, width: w, height: h, depth: d, bytes: levelBytes(format, w, h, d) }
  })
}

export function validateWorldLight(json, mapCode, sceneSha256) {
  if (json?.schema !== WORLD_LIGHT_SCHEMA) fail('unknown schema.')
  if (json.map !== mapCode || !SHA256.test(sceneSha256 ?? '') || json.scene !== sceneSha256) fail('made for another map or scene.')
  const files = {}
  for (const [key, name] of Object.entries(WORLD_LIGHT_FILES)) {
    const row = json.files?.[key]
    if (!row) continue
    const sizes = [row.width, row.height, row.depth ?? 1, row.mips ?? 1]
    if (row.file !== name || !FORMATS[row.format] || !SHA256.test(row.sha256 ?? '') || !sizes.every(value => Number.isInteger(value) && value > 0 && value <= 16384)) fail(`the entry of ${name} is not valid.`)
    const entry = { file: name, bytes: row.bytes, sha256: row.sha256, format: row.format, width: row.width, height: row.height, depth: row.depth ?? 1, mips: row.mips ?? 1, layered: key === 'cubemaps' }
    if (entry.bytes !== lightLevels(entry).reduce((sum, level) => sum + level.bytes, 0) || entry.bytes > WORLD_LIGHT_LIMIT) fail(`${name} has the wrong size.`)
    files[key] = entry
  }
  if (!files.irradiance || !files.directional || !files.shadows) fail('the lightmap is incomplete.')
  const list = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite)
  const volumes = (Array.isArray(json.volumes) ? json.volumes : []).filter(row => list(row?.worldToLocal, 12) && list(row.mins, 3) && list(row.maxs, 3))
    .slice(0, 254).map(row => ({ worldToLocal: row.worldToLocal, mins: row.mins, maxs: row.maxs, edgeFade: list(row.edgeFade, 3) ? row.edgeFade : [0, 0, 0],
      boxMins: list(row.boxMins, 3) ? row.boxMins : row.mins, boxMaxs: list(row.boxMaxs, 3) ? row.boxMaxs : row.maxs,
      probes: files.probes && list(row.atlasOffset, 3) && list(row.probeSize, 3) ? { offset: row.atlasOffset, size: row.probeSize } : null,
      cube: files.cubemaps && Number.isInteger(row.cube) && row.cube >= 0 && row.cube * 6 + 5 < files.cubemaps.depth ? row.cube : -1,
      sh: list(row.sh, 4) ? row.sh : [0, 0, 0, 0] }))
  return { files, volumes }
}

/** The light volumes as table rows after the materials (texel by texel, see the GLSL). `atlas` is the probe file's size. */
export function packWorldVolumes(volumes, atlas, data, width, firstRow) {
  const floats = new Float32Array(data.buffer, data.byteOffset, data.length)
  for (const [index, row] of volumes.entries()) {
    const start = (firstRow + index) * width * 4
    const put = (texel, values) => floats.set(values, start + texel * 4)
    const size = row.maxs.map((value, i) => Math.max(1e-3, value - row.mins[i])), m = row.worldToLocal
    put(0, m.slice(0, 4)); put(1, m.slice(4, 8)); put(2, m.slice(8, 12))
    put(3, [...row.mins, row.probes ? 1 : 0])
    put(4, [...size.map(value => 1 / value), row.cube])
    put(5, size.map(value => EXTEND / value))
    put(6, row.edgeFade.map((value, i) => value > 0 ? size[i] / value : 1e6))
    if (row.probes && atlas) {
      const { offset, size: grid } = row.probes, dims = [atlas.width, atlas.height, atlas.depth / 6], third = [1, 1, 1 / 6]
      put(7, grid.map((value, i) => 0.5 * third[i] / value)); put(8, grid.map((value, i) => (value - 0.5) * third[i] / value))
      put(9, grid.map((value, i) => value / dims[i])); put(10, offset.map((value, i) => value / dims[i]))
    }
    put(11, row.boxMins); put(12, row.boxMaxs); put(13, row.edgeFade.map(value => value > 0 ? 1 / value : 1e6)); put(14, row.sh)
  }
}

const inside = (row, x, y, z, reach) => {
  const m = row.worldToLocal
  // A 3D sky's volumes stand in a space of their own scale.
  reach *= Math.hypot(m[0], m[1], m[2])
  for (let axis = 0; axis < 3; axis += 1) {
    const at = m[axis * 4] * x + m[axis * 4 + 1] * y + m[axis * 4 + 2] * z + m[axis * 4 + 3]
    if (at < row.mins[axis] - reach || at > row.maxs[axis] + reach) return -Infinity
  }
  let depth = Infinity
  for (let axis = 0; axis < 3; axis += 1) {
    const at = m[axis * 4] * x + m[axis * 4 + 1] * y + m[axis * 4 + 2] * z + m[axis * 4 + 3]
    depth = Math.min(depth, at - row.mins[axis], row.maxs[axis] - at)
  }
  return depth
}

/**
 * For every cell the two probe volumes and the two cubemaps to read, in the volumes' own priority order. It stands in for
 * the reference's per-tile bit masks. `bounds` is { min, max } in Source units.
 */
export function buildVolumeGrid(volumes, bounds, cell = CELL) {
  // A map with far-off volumes takes larger cells rather than a grid of hundreds of megabytes.
  while (bounds.max.reduce((cells, value, i) => cells * Math.max(1, Math.ceil((value - bounds.min[i]) / cell)), 1) > GRID_CELLS) cell *= 1.25
  const size = bounds.max.map((value, i) => Math.min(512, Math.max(1, Math.ceil((value - bounds.min[i]) / cell))))
  const data = new Uint8Array(size[0] * size[1] * size[2] * 4).fill(VOLUME_NONE), reach = cell * Math.sqrt(3) / 2
  const covered = new Float32Array(size[0] * size[1] * size[2] * 2)
  for (const [index, row] of volumes.entries()) {
    // The cells the volume's box can touch: its corners back in world space.
    const m = row.worldToLocal, scale = m[0] ** 2 + m[1] ** 2 + m[2] ** 2 || 1, low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
    for (let corner = 0; corner < 8; corner += 1) {
      const local = [0, 1, 2].map(axis => (corner >> axis & 1 ? row.maxs : row.mins)[axis] - m[axis * 4 + 3])
      for (let axis = 0; axis < 3; axis += 1) {
        const value = (m[axis] * local[0] + m[4 + axis] * local[1] + m[8 + axis] * local[2]) / scale
        low[axis] = Math.min(low[axis], value); high[axis] = Math.max(high[axis], value)
      }
    }
    const from = low.map((value, i) => Math.max(0, Math.floor((value - reach - bounds.min[i]) / cell))), to = high.map((value, i) => Math.min(size[i] - 1, Math.floor((value + reach - bounds.min[i]) / cell)))
    for (let z = from[2]; z <= to[2]; z += 1) for (let y = from[1]; y <= to[1]; y += 1) for (let x = from[0]; x <= to[0]; x += 1) {
      const depth = inside(row, bounds.min[0] + (x + 0.5) * cell, bounds.min[1] + (y + 0.5) * cell, bounds.min[2] + (z + 0.5) * cell, reach)
      if (depth === -Infinity) continue
      const at = (z * size[1] + y) * size[0] + x
      // A volume that holds the whole cell away from its fading edge leaves nothing for the ones after it.
      const whole = depth > reach * Math.hypot(m[0], m[1], m[2]) + Math.max(...row.edgeFade) ? 1 : 0
      for (const [kind, has] of [[0, Boolean(row.probes)], [1, row.cube >= 0]]) {
        if (!has || covered[at * 2 + kind]) continue
        const slot = at * 4 + kind * 2
        if (data[slot] === VOLUME_NONE) { data[slot] = index; covered[at * 2 + kind] = whole }
        else if (data[slot + 1] === VOLUME_NONE) { data[slot + 1] = index; covered[at * 2 + kind] = 1 }
      }
    }
  }
  return { data, size, origin: bounds.min, cell }
}

/** The volume read where a cell's two do not reach: a CS2 map lists the one around all of it last. -1 without one. */
export function lastVolumeOf(volumes) {
  const last = volumes.at(-1)
  return last?.probes && last.cube >= 0 ? volumes.length - 1 : -1
}

// The light volumes and the probes in them. Also part of the players' and weapons' materials (map-probe-light.mjs).
export const WORLD_PROBE_GLSL = `
  #if defined( WORLD_PROBES ) || defined( WORLD_CUBEMAPS )
    precision highp usampler3D;
    uniform highp usampler3D worldVolumeGrid;
    uniform vec4 worldVolumeFrame;
    uniform int worldVolumeRows;
    uniform int worldVolumeLast;
    uvec4 worldVolumesAt( vec3 p ) {
      ivec3 cell = ivec3( floor( ( p - worldVolumeFrame.xyz ) * worldVolumeFrame.w ) );
      if ( any( lessThan( cell, ivec3( 0 ) ) ) || any( greaterThanEqual( cell, textureSize( worldVolumeGrid, 0 ) ) ) ) return uvec4( ${VOLUME_NONE}u );
      return texelFetch( worldVolumeGrid, cell, 0 );
    }
    // A cell names two volumes. Where neither holds the point, the last one of the map, which holds all of it, does.
    bool worldNeedsLast( uint first, uint second, float share ) {
      return share < 0.99 && second != ${VOLUME_NONE}u && worldVolumeLast >= 0 && uint( worldVolumeLast ) != first && uint( worldVolumeLast ) != second;
    }
    vec4 worldVolume( uint volume, int texel ) { return uintBitsToFloat( texelFetch( worldTable, ivec2( texel, worldVolumeRows + int( volume ) ), 0 ) ); }
    vec3 worldVolumeLocal( uint volume, vec4 p ) { return vec3( dot( worldVolume( volume, 0 ), p ), dot( worldVolume( volume, 1 ), p ), dot( worldVolume( volume, 2 ), p ) ); }
  #endif
  #ifdef WORLD_PROBES
    precision highp sampler3D;
    uniform highp sampler3D worldProbes;
    void worldAddProbe( uint volume, vec3 p, vec3 n, inout vec4 light ) {
      vec3 local = ( worldVolumeLocal( volume, vec4( p, 1.0 ) ) - worldVolume( volume, 3 ).xyz ) * worldVolume( volume, 4 ).xyz;
      vec3 reach = worldVolume( volume, 5 ).xyz, edge = worldVolume( volume, 6 ).xyz;
      vec3 near = clamp( ( local + reach ) * edge, 0.0, 1.0 ), far = clamp( ( 1.0 - local + reach ) * edge, 0.0, 1.0 );
      vec3 least = min( near, far );
      float weight = smoothstep( 0.0, 1.0, min( least.x, min( least.y, least.z ) ) ) * ( 1.0 - light.a );
      if ( weight <= 0.0 ) return;
      vec3 c = local;
      c.z /= 6.0;
      c = clamp( c, worldVolume( volume, 7 ).xyz, worldVolume( volume, 8 ).xyz );
      c.z *= 6.0;
      c = c * worldVolume( volume, 9 ).xyz + worldVolume( volume, 10 ).xyz;
      c.z /= 6.0;
      // The ambient cube: one of two faces per axis, weighted by the squared normal.
      vec3 slice = mix( vec3( 3.0, 4.0, 5.0 ), vec3( 0.0, 1.0, 2.0 ), vec3( greaterThan( n, vec3( 0.0 ) ) ) ) / 6.0, w = n * n;
      vec3 sum = textureLod( worldProbes, c + vec3( 0.0, 0.0, slice.x ), 0.0 ).rgb * w.x + textureLod( worldProbes, c + vec3( 0.0, 0.0, slice.y ), 0.0 ).rgb * w.y +
        textureLod( worldProbes, c + vec3( 0.0, 0.0, slice.z ), 0.0 ).rgb * w.z;
      light += vec4( sum * weight, weight );
    }
    // The light of the probe volumes at p, and how much of it they cover.
    vec4 worldProbeIrradiance( vec3 p, vec3 n ) {
      vec4 light = vec4( 0.0 );
      uvec4 volumes = worldVolumesAt( p );
      if ( volumes.x != ${VOLUME_NONE}u ) worldAddProbe( volumes.x, p, n, light );
      if ( volumes.y != ${VOLUME_NONE}u && light.a < 0.99 ) worldAddProbe( volumes.y, p, n, light );
      if ( worldNeedsLast( volumes.x, volumes.y, light.a ) ) worldAddProbe( uint( worldVolumeLast ), p, n, light );
      return light.a > 0.0 ? vec4( light.rgb / light.a, light.a ) : light;
    }
  #endif
`

export const WORLD_LIGHT_GLSL = `
  uniform vec3 worldAmbient;
  #ifdef WORLD_LIGHTMAP
    uniform sampler2D worldIrradiance;
    #ifdef WORLD_NATIVE_LIGHT
      uniform sampler2D worldDirection;
      // The texture holds the light's dominant direction in the frame of UV1 and, in z, the share that comes from all
      // around. Flat surfaces get a stronger direction, which brings their normal maps out in the shade.
      vec3 worldBakedIrradiance( vec2 uv, vec3 n, bool flatLight ) {
        vec3 light = texture( worldIrradiance, uv ).rgb;
        if ( flatLight ) return light;
        vec3 d = texture( worldDirection, uv ).rgb;
        vec2 xy = d.xy * 2.0 - 1.0;
        xy *= 0.99619 / max( 0.99619, length( xy ) );
        float up = sqrt( max( 0.0, 1.0 - dot( xy, xy ) ) );
        float curvature = length( abs( dFdx( wN ) ) + abs( dFdy( wN ) ) ) / max( length( abs( wDx ) + abs( wDy ) ) * 39.37007874, 1e-6 );
        float lift = ( 1.0 - smoothstep( 0.01, 0.1, curvature ) ) * 0.8;
        vec3 l = normalize( vec3( xy, up * mix( 1.0, mix( 0.1, 2.0, clamp( ( 1.0 - up ) * 1.5, 0.0, 1.0 ) ), lift ) ) );
        vec3 base = light * clamp( d.z, 0.0, 1.0 );
        return max( 0.0, dot( l, n ) ) * ( light - base ) / max( l.z, 1e-3 ) + base;
      }
    #else
      vec3 worldBakedIrradiance( vec2 uv, vec3 n, bool flatLight ) {
        vec4 texel = texture( worldIrradiance, uv );
        #ifdef CS_LIGHTMAP_RGBM_SCALE
          return texel.rgb * texel.a * CS_LIGHTMAP_RGBM_SCALE;
        #else
          return texel.rgb;
        #endif
      }
    #endif
  #endif
  ${WORLD_PROBE_GLSL}
  #ifdef WORLD_CUBEMAPS
    uniform highp sampler2DArray worldCubes;
    uniform float worldCubeLods;
    vec3 worldCube( vec3 d, float cube, float lod ) {
      vec3 a = abs( d );
      float face, major;
      vec2 at;
      if ( a.x >= a.y && a.x >= a.z ) { major = a.x; face = d.x > 0.0 ? 0.0 : 1.0; at = vec2( d.x > 0.0 ? - d.z : d.z, - d.y ); }
      else if ( a.y >= a.z ) { major = a.y; face = d.y > 0.0 ? 2.0 : 3.0; at = vec2( d.x, d.y > 0.0 ? d.z : - d.z ); }
      else { major = a.z; face = d.z > 0.0 ? 4.0 : 5.0; at = vec2( d.z > 0.0 ? d.x : - d.x, - d.y ); }
      // Stay half a texel of the coarser mip inside the face: an array does not filter across a cube's edges.
      float margin = 0.5 * exp2( ceil( lod ) ) / float( textureSize( worldCubes, 0 ).x );
      vec2 uv = clamp( at / major * 0.5 + 0.5, margin, 1.0 - margin );
      return textureLod( worldCubes, vec3( uv, cube * 6.0 + face ), lod ).rgb;
    }
    // How far p stands outside a volume's box.
    float worldPastCube( uint volume, vec3 p ) {
      vec3 local = worldVolumeLocal( volume, vec4( p, 1.0 ) ), past = max( worldVolume( volume, 11 ).xyz - local, local - worldVolume( volume, 12 ).xyz );
      return max( past.x, max( past.y, past.z ) );
    }
    void worldAddCube( uint volume, vec3 p, vec3 r, float roughness, float lod, float least, inout vec4 env, inout vec4 sh ) {
      vec3 local = worldVolumeLocal( volume, vec4( p, 1.0 ) ), low = worldVolume( volume, 11 ).xyz, high = worldVolume( volume, 12 ).xyz, edge = worldVolume( volume, 13 ).xyz;
      vec3 near = min( clamp( ( local - low + ${EXTEND} ) * edge, 0.0, 1.0 ), clamp( ( high - local + ${EXTEND} ) * edge, 0.0, 1.0 ) );
      float weight = max( least, smoothstep( 0.0, 1.0, min( near.x, min( near.y, near.z ) ) ) * ( 1.0 - env.a ) );
      if ( weight <= 0.0 ) return;
      local = clamp( local, low, high );
      vec3 dir = normalize( worldVolumeLocal( volume, vec4( r, 0.0 ) ) ), inv = 1.0 / ( abs( dir ) + 1e-6 ) * sign( dir + 1e-9 );
      vec3 farthest = max( ( low - local ) * inv, ( high - local ) * inv );
      vec3 hit = normalize( local + dir * max( 0.0, min( farthest.x, min( farthest.y, farthest.z ) ) ) );
      env += vec4( worldCube( mix( hit, dir, roughness ), worldVolume( volume, 4 ).w, lod ) * weight, weight );
      sh += worldVolume( volume, 14 ) * weight;
    }
    // The cubemaps' reflection with the BRDF of CS2. taken is the energy the diffuse light gives up for it.
    vec3 worldReflection( vec3 p, vec3 n, vec3 v, float roughness, vec3 f0, vec2 dfg, vec3 irradianceHere, out vec3 taken ) {
      taken = vec3( 0.0 );
      uvec4 volumes = worldVolumesAt( p );
      if ( volumes.z == ${VOLUME_NONE}u ) return vec3( 0.0 );
      float rr = roughness * roughness, smoothness = clamp( 1.0 - rr, 0.0, 1.0 );
      vec3 r = normalize( mix( n, reflect( - v, n ), smoothness * ( sqrt( smoothness ) + rr ) ) );
      float lod = sqrt( roughness ) * worldCubeLods;
      vec4 env = vec4( 0.0 ), sh = vec4( 0.0 );
      worldAddCube( volumes.z, p, r, roughness, lod, 0.0, env, sh );
      if ( volumes.w != ${VOLUME_NONE}u && env.a < 0.99 ) worldAddCube( volumes.w, p, r, roughness, lod, 0.0, env, sh );
      if ( env.a <= 0.0 ) {
        // Just past the edge of both, as on a wall behind a room's box: the nearer one's picture. The picture of the whole
        // map would be the sky in the middle of a hall, and none at all leaves bare metal black.
        bool second = volumes.w != ${VOLUME_NONE}u && worldPastCube( volumes.w, p ) < worldPastCube( volumes.z, p );
        worldAddCube( second ? volumes.w : volumes.z, p, r, roughness, lod, 1.0, env, sh );
      }
      if ( env.a <= 0.0 ) return vec3( 0.0 );
      env.rgb /= env.a; sh /= env.a;
      vec2 lut = vec2( dfg.y, dfg.x + dfg.y );
      vec3 single = mix( vec3( lut.x ), vec3( lut.y ), f0 ), average = f0 + ( 1.0 - f0 ) / 21.0;
      float missing = 1.0 - lut.y;
      vec3 whole = single + single * average / ( 1.0 - average * missing ) * missing;
      // A cube shot in the light must not glow in a dark corner: scale by the light here over the light there.
      float there = dot( vec4( n, 1.0 ), sh );
      float occlusion = there > 0.0 ? min( dot( irradianceHere, vec3( 0.2125, 0.7154, 0.0721 ) ) / there, 1.0 ) : 1.0;
      taken = whole * env.a;
      return env.rgb * whole * occlusion * env.a;
    }
  #endif
`

const LAMP_SHINE = `
  // CS2's highlight of a stationary light (pbr.slang). light already holds its colour, fades, shadow and N.L.
  vec3 worldLampNormal, worldLampView, worldLampF0, worldLampSpecular;
  float worldLampRoughness;
  void worldLampShine( vec3 l, vec3 light ) {
    if ( worldLampF0.x < 0.0 ) return;
    vec3 h = normalize( l + worldLampView );
    float nh = clamp( dot( worldLampNormal, h ), 0.0, 1.0 ), nv = clamp( dot( worldLampNormal, worldLampView ), 0.0, 1.0 ), nl = clamp( dot( worldLampNormal, l ), 0.0, 1.0 );
    float vh = clamp( dot( worldLampView, h ), 0.0, 1.0 ), r = worldLampRoughness, a = max( r * r, 1e-4 );
    float k = min( a / ( ( 1.0 - nh * nh ) + ( nh * a ) * ( nh * a ) ), 453.5 ), s = ( r + 1.0 ) * ( r + 1.0 ) / 8.0;
    float vis = 1.0 / ( 4.0 * max( ( nl * ( 1.0 - s ) + s ) * ( nv * ( 1.0 - s ) + s ), 1e-4 ) );
    vec3 f = worldLampF0 + ( 1.0 - worldLampF0 ) * pow( 1.0 - vh, 5.0 );
    worldLampSpecular += light * ( k * k * vis ) * f * ( 1.0 + worldLampF0 * 0.125 * pow( 2.0 * r, 4.0 ) * nv );
  }
`
const LAMP_SETUP = `
  #ifdef CS_STATIONARY_LIGHTS
    csStationaryWorld = wWorld;
    worldLampSpecular = vec3( 0.0 );
    worldLampNormal = worldShaded.zxy;
    worldLampView = normalize( cameraPosition - wWorld ).zxy;
    worldLampRoughness = material.roughness;
    worldLampF0 = ( worldFlagBits & WF_DIRECT_SPECULAR ) != 0u ? worldReflectance : vec3( - 1.0 );
  #endif
`

/**
 * What the world materials read for light. `glsl` holds the shader parts of the old path (local-scene.mjs) so both
 * paths filter the sun's shadow and walk the lamps the same way; `baked` its textures; `native` createNativeLight's.
 */
export function createWorldLighting({ glsl, baked, native, volumeRows = 0, relight, tapShift, lightMapIntensity, ambient = { value: new THREE.Color(1, 1, 1) } }) {
  const lamps = baked.stationary?.count > 0 && (!native || native.lampShadows) ? baked.stationary : undefined
  const bicubic = native ? native.shadowWidth > 4096 : baked.sunShadow.bicubic
  const uniforms = { worldAmbient: ambient }
  if (native?.grid) Object.assign(uniforms, { worldVolumeGrid: { value: native.grid }, worldVolumeFrame: { value: native.frame }, worldVolumeRows: { value: volumeRows }, worldVolumeLast: { value: native.lastVolume ?? -1 } })
  if (native?.probes) uniforms.worldProbes = { value: native.probes }
  if (native?.cubemaps) Object.assign(uniforms, { worldCubes: { value: native.cubemaps }, worldCubeLods: { value: native.cubeLods } })
  const mapped = {
    worldIrradiance: { value: native?.irradiance ?? baked.irradiance }, csSunShadow: { value: native?.shadows ?? baked.sunShadow.texture },
    csSunShadowTapShift: tapShift, csSunRelight: relight,
    ...(native && { worldDirection: { value: native.directional } }),
    ...(lamps && { csStationaryData: { value: lamps.data }, csStationaryGrid: { value: lamps.grid }, csStationaryGridFrame: { value: lamps.gridFrame },
      ...(!native && { csStationaryShadows: { value: lamps.shadows } }), ...(lamps.cookies && { csStationaryCookies: { value: lamps.cookies } }) }),
  }
  const lampCode = lamps ? `${LAMP_SHINE}${glsl.lamps
    .replace('varying vec3 csStationaryWorld;', 'vec3 csStationaryWorld;')
    .replace('uniform sampler2D csStationaryShadows;', native ? '#define csStationaryShadows csSunShadow' : 'uniform sampler2D csStationaryShadows;')
    .replace('total += light;', 'total += light;\n      worldLampShine( direction, light );')}` : ''
  if (lamps && (!lampCode.includes('worldLampShine( direction') || lampCode.includes('varying vec3 csStationaryWorld'))) throw new Error('The lamp shader changed; map-native-light.mjs has to follow.')
  return {
    native: Boolean(native), lightMapIntensity,
    cacheKey: [native ? 'native' : 'baked', bicubic ? 'bicubic' : '', lamps ? `lamps${lamps.cookies ? lamps.cookieTiles : ''}` : ''].join(':'),
    defines: key => ({
      ...(key.light === 'map' ? { CS_BAKED_SUN: '', ...(bicubic && { CS_SUN_SHADOW_BICUBIC: '' }), ...(native ? { WORLD_NATIVE_LIGHT: '' } : baked.rgbmScale ? { CS_LIGHTMAP_RGBM_SCALE: baked.rgbmScale.toFixed(6) } : {}),
        ...(lamps && { CS_STATIONARY_LIGHTS: '', ...(lamps.cookies && { CS_STATIONARY_COOKIES: lamps.cookieTiles }) }) } : { ...(native?.probes && { WORLD_PROBES: '' }) }),
      ...(native?.cubemaps && { WORLD_CUBEMAPS: '' }),
    }),
    uniforms: key => ({ ...uniforms, ...(key.light === 'map' && mapped) }),
    ambient: uniforms.worldAmbient,
    shadowPars: `#ifdef WORLD_LIGHTMAP
      ${glsl.sunShadow}
      ${glsl.relight}
      ${glsl.collapsed}
      #ifdef CS_STATIONARY_LIGHTS
        ${lampCode}
      #endif
    #endif`,
    lampSetup: LAMP_SETUP,
    directLights: `
      #ifdef WORLD_LIGHTMAP
        float bakedSun = 1.0 - csSampleSunShadow( vWorldLight );
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          if ( csLightmapCollapsed( vWorldLight ) ) bakedSun = csStaticSunVisibility();
          if ( csSunRelight > 0.5 ) bakedSun = csRelightSunVisibility();
        #endif
      #else
        float bakedSun = 1.0;
      #endif
      ${THREE.ShaderChunk.lights_fragment_begin.replace(glsl.sunCall, `${glsl.sunCall}
        directLight.color *= bakedSun;
        #ifdef WORLD_TRANSMISSIVE
          // Leaves and cloth let the sun through from behind.
          reflectedLight.directDiffuse += worldThroughColor * directLight.color * ( RECIPROCAL_PI * max( 0.0, - dot( worldFaceNormal, inverseTransformDirection( directLight.direction, viewMatrix ) ) ) );
        #endif`)}`,
  }
}

const pause = () => new Promise(resolve => setTimeout(resolve, 0))

/** Allocate the native light's textures. stream() fills them from the pack's files in pieces of at most 1 MiB. */
export function createNativeLight(renderer, light, files, bounds) {
  const gl = renderer.getContext(), state = renderer.state
  const bptc = gl.getExtension('EXT_texture_compression_bptc'), rgtc = gl.getExtension('EXT_texture_compression_rgtc'), s3tc = gl.getExtension('WEBGL_compressed_texture_s3tc')
  const formats = { bc6h: bptc.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT, bc7: bptc.COMPRESSED_RGBA_BPTC_UNORM_EXT, bc5: rgtc.COMPRESSED_RED_GREEN_RGTC2_EXT, bc4: rgtc.COMPRESSED_RED_RGTC1_EXT, bc1: s3tc?.COMPRESSED_RGB_S3TC_DXT1_EXT }
  const made = []
  const create = (key, target, mipmapped) => {
    const row = light.files[key]
    if (!row || !files[key]) return undefined
    if (!formats[row.format]) fail(`this graphics card cannot read ${row.format}.`)
    const handle = gl.createTexture()
    state.activeTexture(gl.TEXTURE0)
    state.bindTexture(target, handle)
    if (target === gl.TEXTURE_2D) gl.texStorage2D(target, row.mips, formats[row.format], row.width, row.height)
    else gl.texStorage3D(target, row.mips, formats[row.format], row.width, row.height, row.depth)
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mipmapped && row.mips > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(target, wrap, gl.CLAMP_TO_EDGE)
    let texture
    if (target === gl.TEXTURE_3D) {
      // three's 3D binder does not take an ExternalTexture: hand it a Data3DTexture that is already uploaded.
      texture = new THREE.Data3DTexture(null, row.width, row.height, row.depth)
      Object.assign(renderer.properties.get(texture), { __webglTexture: handle, __webglInit: true, __version: texture.version })
    } else {
      texture = new THREE.ExternalTexture(handle)
      if (target === gl.TEXTURE_2D_ARRAY) texture.isArrayTexture = true
    }
    texture.name = `world light ${key}`
    made.push({ key, row, handle, texture, target, format: formats[row.format] })
    return texture
  }
  for (let i = 0; i < 8 && gl.getError(); i += 1);
  const irradiance = create('irradiance', gl.TEXTURE_2D, true), directional = create('directional', gl.TEXTURE_2D, true), shadows = create('shadows', gl.TEXTURE_2D, false)
  const probes = create('probes', gl.TEXTURE_3D, false), cubemaps = create('cubemaps', gl.TEXTURE_2D_ARRAY, true)
  state.unbindTexture()
  let disposed = false, gridTexture
  const release = () => {
    if (disposed) return
    disposed = true
    for (const row of made) { gl.deleteTexture(row.handle); renderer.properties.remove(row.texture) }
    gridTexture?.dispose()
  }
  if (!irradiance || !directional || !shadows || gl.getError()) { release(); fail('its textures could not be created.') }
  let frame, lastVolume = -1
  if (light.volumes.length && (probes || cubemaps)) {
    const grid = buildVolumeGrid(light.volumes, bounds)
    gridTexture = new THREE.Data3DTexture(grid.data, ...grid.size)
    Object.assign(gridTexture, { format: THREE.RGBAIntegerFormat, type: THREE.UnsignedByteType, internalFormat: 'RGBA8UI', minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, unpackAlignment: 1, needsUpdate: true })
    frame = new THREE.Vector4(...grid.origin, 1 / grid.cell)
    lastVolume = lastVolumeOf(light.volumes)
  }
  async function upload(entry, { signal, budgetMs }) {
    const { row, handle, target, format } = entry, reader = (await files[entry.key].stream()).getReader(), piece = new Uint8Array(1024 ** 2)
    let slice = performance.now(), rest = new Uint8Array(0)
    const read = async length => {
      let filled = 0
      while (filled < length) {
        if (!rest.length) { const { done, value } = await reader.read(); if (done) fail(`${row.file} ended early.`); rest = value; continue }
        const take = Math.min(rest.length, length - filled)
        piece.set(rest.subarray(0, take), filled)
        filled += take; rest = rest.subarray(take)
      }
      return piece.subarray(0, length)
    }
    try {
      for (const level of lightLevels(row)) {
        const line = Math.max(1, (level.width + 3) >> 2) * FORMATS[row.format], lines = Math.max(1, (level.height + 3) >> 2), most = Math.max(1, Math.floor(piece.length / line))
        for (let z = 0; z < level.depth; z += 1) for (let y = 0; y < lines; y += most) {
          const count = Math.min(most, lines - y), bytes = await read(count * line), height = Math.min(level.height - y * 4, count * 4)
          if (disposed || signal?.aborted) throw new DOMException('The map load was cancelled.', 'AbortError')
          state.activeTexture(gl.TEXTURE0)
          state.bindTexture(target, handle)
          if (target === gl.TEXTURE_2D) gl.compressedTexSubImage2D(target, level.level, 0, y * 4, level.width, height, format, bytes)
          else gl.compressedTexSubImage3D(target, level.level, 0, y * 4, z, level.width, height, 1, format, bytes)
          state.unbindTexture()
          if (performance.now() - slice > budgetMs) { await pause(); slice = performance.now() }
        }
      }
    } finally { reader.cancel().catch(() => {}) }
  }
  return {
    irradiance, directional, shadows, probes, cubemaps, grid: gridTexture, frame, lastVolume, shadowWidth: light.files.shadows.width, cubeLods: (light.files.cubemaps?.mips ?? 1) - 1,
    // A one-channel file holds the sun alone.
    lampShadows: light.files.shadows.format !== 'bc4', bytes: made.reduce((sum, row) => sum + row.row.bytes, 0),
    async stream(options = {}) {
      for (const entry of made) await upload(entry, { budgetMs: 8, ...options })
      const error = gl.getError()
      if (error && !gl.isContextLost()) fail(`the upload failed (GL error ${error}).`)
    },
    dispose: release,
  }
}

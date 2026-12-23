// CS2's authored fog (env_gradient_fog and env_cubemap_fog) for every material of a map, ported from
// ValveResourceFormat (MIT) common/fog.slang. CS2 fogs the linear colour before the tone curve, three after it, so this
// sits in front of three's tone mapping chunk. One shared uniform array drives every program: while its first float is
// 0 the patched chunks draw exactly what three's own do. The cubemap's colours are nine spherical harmonics of the
// map's sky, so no material needs an extra sampler.
import * as THREE from 'three'
import { srgbByteToLinear } from './cs-environment.mjs'

const VECTORS = 15
/** [0] on, gradient opacity, cubemap opacity; [1-3] gradient; [4-5] cubemap; [6-14] the sky's harmonics. */
export const CS_FOG = new Float32Array(VECTORS * 4)

const PARS = `
#ifdef USE_FOG
  uniform vec4 csFog[ ${VECTORS} ];
  #ifndef CS_FOG_RAY
    varying vec3 vCsFogRay;
  #endif
  vec3 csFogSky( vec3 d ) {
    return max( vec3( 0.0 ), csFog[ 6 ].rgb * 0.282095 + 0.488603 * ( csFog[ 7 ].rgb * d.y + csFog[ 8 ].rgb * d.z + csFog[ 9 ].rgb * d.x ) +
      1.092548 * ( csFog[ 10 ].rgb * d.x * d.y + csFog[ 11 ].rgb * d.y * d.z + csFog[ 13 ].rgb * d.x * d.z ) +
      0.315392 * csFog[ 12 ].rgb * ( 3.0 * d.z * d.z - 1.0 ) + 0.546274 * csFog[ 14 ].rgb * ( d.x * d.x - d.y * d.y ) );
  }
  // ray: camera to fragment in the scene's axes, metres.
  vec3 csApplyFog( vec3 color, vec3 ray ) {
    float dist = length( ray ) * 39.37007874, height = ( cameraPosition.y + ray.y ) * 39.37007874;
    if ( csFog[ 0 ].y > 0.0 ) {
      float a = pow( clamp( ( dist - csFog[ 1 ].x ) * csFog[ 1 ].y, 1e-4, 1.0 ), csFog[ 1 ].z ) * pow( clamp( height * csFog[ 2 ].x + csFog[ 2 ].y, 1e-4, 1.0 ), csFog[ 1 ].w );
      if ( dist > csFog[ 1 ].x ) color = mix( color, csFog[ 3 ].rgb, a * csFog[ 0 ].y );
    }
    if ( csFog[ 0 ].z > 0.0 && dist > csFog[ 5 ].z ) {
      float b = clamp( pow( max( dist * csFog[ 4 ].x + csFog[ 4 ].y, 1e-4 ), csFog[ 4 ].z ), 0.0, 1.0 ) *
        clamp( pow( max( height * csFog[ 5 ].x + csFog[ 5 ].y, 1e-4 ), csFog[ 4 ].w ), 0.0, 1.0 );
      color = mix( color, csFogSky( normalize( ray ).zxy ), b * csFog[ 0 ].z );
    }
    return color;
  }
#endif
`
const APPLY = `
#ifdef USE_FOG
  #ifndef CS_FOG_RAY
    #define CS_FOG_RAY vCsFogRay
  #endif
  if ( csFog[ 0 ].x > 0.0 ) gl_FragColor.rgb = csApplyFog( gl_FragColor.rgb, CS_FOG_RAY );
#endif
`

let installed = false
/** Put the fog in three's shader chunks. Must run before the first program compiles; it is idempotent. */
export function installWorldFog() {
  if (installed) return
  installed = true
  const chunks = THREE.ShaderChunk
  if (!chunks.fog_vertex.includes('mvPosition')) throw new Error('three.js changed its fog chunks.')
  chunks.fog_pars_vertex += '\n#if defined( USE_FOG ) && ! defined( CS_FOG_RAY )\n\tvarying vec3 vCsFogRay;\n#endif\n'
  chunks.fog_vertex += '\n#if defined( USE_FOG ) && ! defined( CS_FOG_RAY )\n\tvCsFogRay = mvPosition.xyz * mat3( viewMatrix );\n#endif\n'
  chunks.fog_pars_fragment += PARS
  chunks.tonemapping_fragment = APPLY + chunks.tonemapping_fragment
  for (const shader of Object.values(THREE.ShaderLib)) {
    if (shader?.uniforms && !shader.uniforms.csFog) shader.uniforms.csFog = { value: CS_FOG }
  }
}

const number = (value, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback }
const on = value => value === true || value === 1 || value === '1' || value === 'true'
const active = list => (Array.isArray(list) ? list : []).find(row => row && !on(row.StartDisabled))

/**
 * The shader's fog values of a map: `environment` is its environment layer, `sky` the harmonics of skyHarmonics().
 * Null when the map has no fog. Distances and heights stay in Source units.
 */
export function worldFogValues(environment, sky) {
  const values = new Float32Array(VECTORS * 4), gradient = active(environment?.gradientFog), cube = active(environment?.cubemapFog)
  if (gradient && number(gradient.fogend) > number(gradient.fogstart)) {
    const start = number(gradient.fogstart), high = number(gradient.fogstartheight), low = number(gradient.fogendheight), heights = on(gradient.heightfog) && high !== low
    const scale = heights ? 1 / (high - low) : 0
    values[1] = Math.min(1, Math.max(0, number(gradient.fogmaxopacity, 1)))
    values.set([start, 1 / (number(gradient.fogend) - start), number(gradient.fogfalloffexponent, 1), heights ? number(gradient.fogverticalexponent, 1) : 0], 4)
    values.set([scale, heights ? -low * scale : 1], 8)
    const strength = number(gradient.fogstrength, 1), color = Array.isArray(gradient.fogcolor) ? gradient.fogcolor : [0, 0, 0]
    values.set(color.slice(0, 3).map(channel => srgbByteToLinear(channel) * strength), 12)
  }
  if (cube && sky && number(cube.cubemapfogenddistance) > number(cube.cubemapfogstartdistance)) {
    const start = number(cube.cubemapfogstartdistance), span = 1 / (number(cube.cubemapfogenddistance) - start)
    const from = number(cube.cubemapfogheightstart), to = number(cube.cubemapfogheightend), heights = on(cube.cubemapheightfog) && from !== to
    const scale = heights ? 1 / (from - to) : 0
    values[2] = Math.min(1, Math.max(0, number(cube.cubemapfogmaxopacity, 1)))
    values.set([span, -start * span, number(cube.cubemapfogfalloffexponent, 1), heights ? number(cube.cubemapfogheightexponent, 1) : 0], 16)
    values.set([scale, heights ? 1 - from * scale : 1, start], 20)
    for (let i = 0; i < 9; i += 1) values.set(sky.slice(i * 3, i * 3 + 3), 24 + i * 4)
  }
  if (!values[1] && !values[2]) return null
  values[0] = 1
  return values
}

/** The gradient's colour in `into`, `ratio` times weaker: Source 1 mixes its fog in after the exposure, here before (cs-source1.mjs). */
export function dimFogColor(into, values, ratio) {
  for (let i = 12; i < 15; i += 1) into[i] = values[i] / ratio
}

/** Switch the fog on (with worldFogValues) or off (null) for every program at once. `ratio` is eyeRatio's, 1 on a CS2 map. */
export function setWorldFog(values, ratio = 1) {
  if (!values) { CS_FOG[0] = 0; return }
  CS_FOG.set(values)
  if (ratio !== 1) dimFogColor(CS_FOG, values, ratio)
}

/**
 * Nine harmonics (RGB, Source axes) of a sky panorama of tools/cs2/bake-sky.py: column u faces the azimuth -360u, the
 * top row is the zenith, and a texel holds sRGB(1 - exp(-radiance)), which this undoes.
 */
export function skyHarmonics(pixels, width, height) {
  const result = new Float64Array(27), curve = Float64Array.from({ length: 256 }, (_, i) => -Math.log(1 - Math.min(0.996, srgbByteToLinear(i))))
  let total = 0
  for (let y = 0; y < height; y += 1) {
    const polar = (y + 0.5) / height * Math.PI, z = Math.cos(polar), ring = Math.sin(polar)
    for (let x = 0; x < width; x += 1) {
      const azimuth = -(x + 0.5) / width * Math.PI * 2, dx = Math.cos(azimuth) * ring, dy = Math.sin(azimuth) * ring, at = (y * width + x) * 4
      const basis = [0.282095, 0.488603 * dy, 0.488603 * z, 0.488603 * dx, 1.092548 * dx * dy, 1.092548 * dy * z, 0.315392 * (3 * z * z - 1), 1.092548 * dx * z, 0.546274 * (dx * dx - dy * dy)]
      total += ring
      for (let channel = 0; channel < 3; channel += 1) {
        const value = curve[pixels[at + channel]] * ring
        for (let i = 0; i < 9; i += 1) result[i * 3 + channel] += value * basis[i]
      }
    }
  }
  // A light window keeps the sun's side from ringing into dark or negative colours on the other.
  const soften = [1, 0.95, 0.95, 0.95, 0.82, 0.82, 0.82, 0.82, 0.82]
  return Array.from(result, (value, i) => value * 4 * Math.PI / total * soften[Math.floor(i / 3)])
}

/** The harmonics of a loaded panorama texture, or undefined where its pixels cannot be read. */
export function panoramaHarmonics(texture) {
  const image = texture?.image
  if (!image || typeof OffscreenCanvas !== 'function') return undefined
  try {
    const canvas = new OffscreenCanvas(128, 64), context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0, 128, 64)
    return skyHarmonics(context.getImageData(0, 0, 128, 64).data, 128, 64)
  } catch {
    return undefined
  }
}

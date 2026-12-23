// CS2's probe light on what moves: players, held weapons and the first-person hands. They sample the map's light volumes at
// their posed position, in place of the one hemisphere light of the whole map, so they darken in a tunnel and take the
// colour of the wall beside them. CS2 maps with a native light layer and CS:GO maps (map-ambient.mjs) have it; materials are
// shared between maps, so the volumes sit in uniforms that every patched material reads and a map without them turns back to
// the hemisphere. The first-person pass has no shadow maps of its own: it reads the sun's from the world, so a weapon is in
// the sun only where the player is.
import * as THREE from 'three'
import { WORLD_PROBE_GLSL } from './map-native-light.mjs'

const SOURCE_UNITS = '39.37007874'
const eye = new THREE.Vector4(), turn = new THREE.Matrix3()
const uniforms = {
  worldTable: { value: null }, worldVolumeGrid: { value: null }, worldVolumeFrame: { value: new THREE.Vector4() }, worldVolumeRows: { value: 0 }, worldVolumeLast: { value: -1 },
  worldProbes: { value: null }, worldAmbient: { value: new THREE.Color(1, 1, 1) }, csProbeShare: { value: 0 }, csProbeEye: { value: eye }, csProbeTurn: { value: turn },
  csSunMap: { value: null }, csSunMatrix: { value: new THREE.Matrix4() }, csSunFrame: { value: new THREE.Vector4() },
  csAssetLight: { value: 1 },
}
const SUN = 'getDirectionalLightInfo( directionalLight, directLight );'
const patched = new WeakSet()
// `source` starts as null, not undefined: the first map must bind the blank textures even when it has no volumes, because a
// sampler with a texture of another type makes the browser drop the whole draw (the weapon vanished).
let blanks, source = null, everUsed = false
// The mean of the reflection picture bare metal wears (local-weapon.mjs): its light is taken out, its shape stays.
const REFLECTION_MEAN = 0.397

// A sampler must have a texture of its own type bound even when no pixel reads it.
function blankTextures() {
  if (blanks) return blanks
  const table = new THREE.DataTexture(new Uint32Array(4), 1, 1, THREE.RGBAIntegerFormat, THREE.UnsignedIntType)
  const grid = new THREE.Data3DTexture(new Uint8Array(4).fill(255), 1, 1, 1), probes = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1)
  Object.assign(table, { internalFormat: 'RGBA32UI', needsUpdate: true })
  Object.assign(grid, { format: THREE.RGBAIntegerFormat, type: THREE.UnsignedByteType, internalFormat: 'RGBA8UI', needsUpdate: true })
  probes.needsUpdate = true
  return blanks = { table, grid, probes }
}

/** What a map's probe light is read from, for useProbeLight; undefined for a map without light volumes. */
export function probeLightSource({ native, table, volumeRows, ambient }) {
  return native?.probes && native.grid ? { table, grid: native.grid, frame: native.frame, rows: volumeRows, last: native.lastVolume ?? -1, probes: native.probes, ambient } : undefined
}

/** Light the patched materials with this map's volumes, or with the hemisphere when it has none. Called every frame. */
export function useProbeLight(next) {
  if (next === source) return
  source = next
  if (next) everUsed = true
  const { table, grid, probes } = next ?? blankTextures()
  uniforms.worldTable.value = table; uniforms.worldVolumeGrid.value = grid; uniforms.worldProbes.value = probes
  uniforms.csProbeShare.value = next ? 1 : 0
  uniforms.csAssetLight.value = next?.assetLight ?? 1
  if (!next) return
  uniforms.worldVolumeFrame.value = next.frame; uniforms.worldVolumeRows.value = next.rows; uniforms.worldVolumeLast.value = next.last ?? -1; uniforms.worldAmbient.value = next.ambient.value
}

/** From now on materials are patched on maps without light volumes too: a map with a sun of its own shades the weapon with it. */
export function shadeWithSun() { everUsed = true }

/** Around the first-person pass: the world's sun, whose shadow map the weapon reads. Null (or a sun without one) means no shadow. */
export function sunAtEye(sun) {
  const map = sun?.castShadow && sun.shadow?.map?.depthTexture
  uniforms.csSunMap.value = map || null
  if (!map) { uniforms.csSunFrame.value.w = 0; return false }
  uniforms.csSunMatrix.value = sun.shadow.matrix
  uniforms.csSunFrame.value.set(sun.shadow.radius / sun.shadow.mapSize.x, sun.shadow.radius / sun.shadow.mapSize.y, sun.shadow.bias, 1)
  return true
}

/** The map's textures are about to go: nothing may read them any more. */
export function releaseProbeLight(gone) { if (gone && gone === source) useProbeLight(undefined) }

/** Around the first-person pass: its hands and weapon stand at the player's eye and turn with the camera. Null ends it. */
export function probeLightAtEye(camera) {
  // Also without volumes: the sun's shadow is read at the same place.
  if (!camera) { eye.w = 0; return }
  const m = camera.matrixWorld.elements
  eye.set(m[12], m[13], m[14], 1)
  turn.setFromMatrix4(camera.matrixWorld)
}

/** The shader part that puts the probe light in the place of the hemisphere's. */
export function probeLightShader(fragment) {
  const pars = '#include <lights_pars_begin>', maps = '#include <lights_fragment_maps>', direct = '#include <lights_fragment_begin>'
  // A material copied with its hooks is already done.
  if (!fragment.includes(pars) || !fragment.includes(maps) || fragment.includes('csProbeShare')) return fragment
  return fragment.replace(pars, () => `${pars}
    #define WORLD_PROBES
    uniform highp usampler2D worldTable;
    uniform vec3 worldAmbient;
    uniform float csProbeShare;
    uniform float csAssetLight;
    uniform vec4 csProbeEye;
    uniform mat3 csProbeTurn;
    ${WORLD_PROBE_GLSL}
    #if __VERSION__ >= 300
      uniform highp sampler2DShadow csSunMap;
      uniform mat4 csSunMatrix;
      uniform vec4 csSunFrame;
      // How much of the sun reaches a point of the scene, from the world's own shadow map.
      float csSunAt( vec3 at ) {
        vec3 spot = ( csSunMatrix * vec4( at, 1.0 ) ).xyz;
        #ifdef USE_REVERSED_DEPTH_BUFFER
          spot.z -= csSunFrame.z;
        #else
          spot.z += csSunFrame.z;
        #endif
        if ( any( lessThan( spot, vec3( 0.0 ) ) ) || any( greaterThan( spot, vec3( 1.0 ) ) ) ) return 1.0;
        vec2 r = csSunFrame.xy;
        return 0.2 * ( texture( csSunMap, spot ) + texture( csSunMap, spot + vec3( r.x, 0.0, 0.0 ) ) + texture( csSunMap, spot - vec3( r.x, 0.0, 0.0 ) ) +
          texture( csSunMap, spot + vec3( 0.0, r.y, 0.0 ) ) + texture( csSunMap, spot - vec3( 0.0, r.y, 0.0 ) ) );
      }
    #endif`)
    .replace(direct, () => THREE.ShaderChunk.lights_fragment_begin.replace(SUN, `${SUN}
        #if __VERSION__ >= 300
          if ( csSunFrame.w > 0.5 && csProbeEye.w > 0.5 ) directLight.color *= csSunAt( csProbeEye.xyz - csProbeTurn * vViewPosition );
        #endif`))
    .replace(maps, () => `
    #if defined( RE_IndirectDiffuse )
      if ( csProbeShare > 0.0 ) {
        vec3 probeAt = cameraPosition - vViewPosition * mat3( viewMatrix ), probeNormal = geometryNormal * mat3( viewMatrix );
        if ( csProbeEye.w > 0.5 ) { probeAt = csProbeEye.xyz; probeNormal = csProbeTurn * probeNormal; }
        vec4 probeLight = worldProbeIrradiance( probeAt.zxy * ${SOURCE_UNITS}, probeNormal.zxy );
        irradiance = mix( irradiance, probeLight.rgb * PI * worldAmbient, probeLight.a );
      }
    #endif
    ${maps}
    #if defined( RE_IndirectDiffuse ) && defined( RE_IndirectSpecular )
      if ( csProbeShare > 0.0 ) {
        // Reflections show the light around the player as well, as the game scales a weapon's reflection picture by it.
        vec3 mirrored = reflect( - geometryViewDir, geometryNormal );
        mirrored = normalize( mix( mirrored, geometryNormal, material.roughness * material.roughness ) );
        vec3 mirrorAt = cameraPosition - vViewPosition * mat3( viewMatrix ), mirrorWay = mirrored * mat3( viewMatrix );
        if ( csProbeEye.w > 0.5 ) { mirrorAt = csProbeEye.xyz; mirrorWay = csProbeTurn * mirrored; }
        vec4 around = worldProbeIrradiance( mirrorAt.zxy * ${SOURCE_UNITS}, mirrorWay.zxy );
        #if defined( USE_ENVMAP )
          vec3 picture = radiance * ${(1 / REFLECTION_MEAN).toFixed(4)};
          iblIrradiance *= 1.0 - around.a;
        #else
          vec3 picture = vec3( 1.0 );
        #endif
        radiance = mix( radiance, around.rgb * worldAmbient * picture, around.a );
      }
    #endif`)
    // CS2's models in a map lit for CS:GO's darker ones (map-ambient.mjs).
    .replace('#include <aomap_fragment>', chunk => `
    reflectedLight.directDiffuse *= csAssetLight; reflectedLight.directSpecular *= csAssetLight;
    reflectedLight.indirectDiffuse *= csAssetLight; reflectedLight.indirectSpecular *= csAssetLight;
    ${chunk}`)
}

/**
 * Let a material take the map's probe light. Without any map that has light volumes this does nothing, so the programs
 * stay as they are; the first such map patches what its view puts into the scene from then on.
 */
export function adoptProbeLight(material) {
  if (!everUsed || !material?.isMeshStandardMaterial || patched.has(material)) return
  patched.add(material)
  const prepare = material.onBeforeCompile, key = material.customProgramCacheKey
  const program = key.call(material)
  material.customProgramCacheKey = () => `${program}:probes`
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.fragmentShader = probeLightShader(shader.fragmentShader)
  }
  material.needsUpdate = true
}

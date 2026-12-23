// What CS:GO (Source 1) map surfaces need beside the CS2 material patches: the light vrad baked into prop vertices, decals
// that lie on their wall, and the map's own fog. tools/csgo writes the data; maps without it are not touched.
import * as THREE from 'three';
import { CS_EFFECT_TIME } from './cs-effects.mjs';
import { CS_FOG, worldFogValues } from './map-fog.mjs';
import { fogCurve } from './fog-curve.mjs';

// _BAKEDLIGHT: rgb = sqrt(light without the sun / VERTEX_LIGHT_RANGE), a = how much of the sun reaches the vertex. The range
// is (2 * 255 / 255) ^ 2.2, the brightest colour a CS:GO vertex lighting file holds (tools/csgo/props.py LIGHT_RANGE).
export const VERTEX_LIGHT_ATTRIBUTE = '_bakedlight';
export const VERTEX_LIGHT_RANGE = 4.6;

export const hasVertexLight = geometry => geometry?.getAttribute?.(VERTEX_LIGHT_ATTRIBUTE)?.itemSize === 4;

const SUN = 'getDirectionalLightInfo( directionalLight, directLight );';

/**
 * Lights a prop material from its vertices instead of the ambient light: `relight` is the shared uniform that hands the
 * sun's shadow back to the live shadow map when the World page moves the sun (local-scene.mjs CS_SUN_RELIGHT).
 */
export function lightFromVertices(material, relight) {
  const prepare = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const tint = new THREE.Color(1, 1, 1);
  // The same handle baked surfaces have, so the editor's looks grade props and walls alike.
  material.userData.bakedTint = tint;
  material.customProgramCacheKey = () => `${key}:vertex-light`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    shader.uniforms.csVertexTint = { value: tint };
    shader.uniforms.csSunRelight = relight;
    shader.vertexShader = `attribute vec4 ${VERTEX_LIGHT_ATTRIBUTE};\nvarying vec4 vCsVertexLight;\n${shader.vertexShader}`
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vCsVertexLight = vec4( ${VERTEX_LIGHT_ATTRIBUTE}.rgb * ${VERTEX_LIGHT_ATTRIBUTE}.rgb * ${VERTEX_LIGHT_RANGE.toFixed(4)}, ${VERTEX_LIGHT_ATTRIBUTE}.a );`);
    shader.fragmentShader = `varying vec4 vCsVertexLight;\nuniform vec3 csVertexTint;\nuniform float csSunRelight;\n${shader.fragmentShader}`
      .replace('#include <lights_fragment_begin>', `
        float csVertexSun = vCsVertexLight.a;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          if ( csSunRelight > 0.5 ) {
            DirectionalLightShadow csSunShadowInfo = directionalLightShadows[ 0 ];
            csVertexSun = getShadow( directionalShadowMap[ 0 ], csSunShadowInfo.shadowMapSize, 1.0, csSunShadowInfo.shadowBias,
              csSunShadowInfo.shadowRadius, vDirectionalShadowCoord[ 0 ] );
          }
        #endif
        ${THREE.ShaderChunk.lights_fragment_begin.replace(SUN, `${SUN}\n\t\tdirectLight.color *= csVertexSun;`)}
        // Game units: three's Lambert divides by pi, Source's does not.
        #if defined( RE_IndirectDiffuse )
          irradiance = PI * vCsVertexLight.rgb * csVertexTint;
        #endif`);
  };
  material.needsUpdate = true;
  return material;
}

/** CS:GO decals and overlays (tools/csgo marks them) sit a hair off their wall: a depth offset keeps them from flickering far away. */
export function liftOverlay(material) {
  const vmat = material?.userData?.vmat;
  if (!vmat?.Source1 || vmat.IntParams?.F_OVERLAY !== 1 || material.polygonOffset) return false;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -4;
  return true;
}

/** CS:GO's additive glass shine, glows and light shafts: their light is added to what is behind them, so fog only fades them. */
export function addGlow(material) {
  const vmat = material?.userData?.vmat;
  if (!vmat?.Source1 || vmat.IntParams?.F_ADDITIVE !== 1) return false;
  material.blending = THREE.AdditiveBlending;
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  return true;
}

const FOAM = /* glsl */`
// One wash. phase 0..1 is its whole life, stir -1..1.
float lmWash( sampler2D picture, vec2 at, float phase, float stir ) {
  // The water's edge is thrown up the beach and falls back like a ball on a slope: a parabola,
  // steep on the way up and wide on the way back. It is 0 at both ends, so the loop has no jump.
  const float turn = 0.22;
  float since = phase - turn;
  float age = since / ( since < 0.0 ? turn : 1.0 - turn );
  float run = 1.0 - age * age;

  // The picture stretches with the run, so the foam travels with the water and never leaves the picture.
  vec3 masks = texture( picture, vec2( at.x * ( 1.0 - 0.25 * run ), at.y ) ).rgb;
  float front = run * ( 0.6 + 0.33 * masks.b + 0.04 * stir );
  float covered = smoothstep( 0.0, 0.05, front - at.x );

  // On the way back the foam breaks up: only the thicker parts of the picture stay.
  float worn = 0.7 * max( age, 0.0 );
  float foam = smoothstep( worn, worn + 0.5, masks.r );
  float strength = min( run, 1.0 - age );
  return foam * covered * strength * ( 1.0 - 0.6 * clamp( at.x, 0.0, 1.0 ) );
}

float foamWash( sampler2D picture, vec2 at, float seconds ) {
  float phase = fract( seconds / 16.0 );
  // The stirring drifts one picture along the beach per wash, so it closes the loop too.
  float stir = 2.0 * texture( picture, vec2( at.x, at.y + phase ) ).g - 1.0;
  float first = lmWash( picture, at, phase, stir );
  float second = lmWash( picture, at + vec2( 0.0, 0.5 ), fract( phase + 0.5 ), stir );
  return first + second - first * second;
}
`;

/**
 * The foam CS:GO's beaches wash with (Boyard, Anubis). Its picture holds three masks, not colours: red the foam,
 * green a slow stirring, blue where the front runs ahead. Returns true when the
 * material is such foam. The foam moves well, but its sheet still shows as a pale patch on the water (Anubis), so it stays
 * hidden unless the page sets globalThis.strafeBeachFoam = 'on' before the map loads.
 */
export function beachFoam(material, shown = globalThis.strafeBeachFoam === 'on') {
  const vmat = material?.userData?.vmat;
  if (material?.userData?.csFoam) return true;
  if (!vmat?.Source1 || vmat.IntParams?.F_BEACHFOAM !== 1 || !material.emissiveMap) return false;
  if (!shown) { material.visible = false; return true; }
  material.userData.csFoam = true;
  const prepare = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}:beach-foam`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    shader.uniforms.csEffectTime = CS_EFFECT_TIME;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <emissivemap_pars_fragment>', `#include <emissivemap_pars_fragment>\n  uniform float csEffectTime;\n${FOAM}`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= foamWash( emissiveMap, vEmissiveMapUv, csEffectTime );');
  };
  material.needsUpdate = true;
  return true;
}

// Where a scene direction lands on the raw sky panorama: column u looks at Source azimuth -360u, the zenith is row 0.
const WATER = `
  vec3 csWaterEye = normalize( vViewPosition );
  float csWaterEdge = 1.0 - saturate( dot( csWaterEye, normal ) );
  vec3 csWaterRay = inverseTransformDirection( reflect( - csWaterEye, normal ), viewMatrix );
  csWaterRay.y = abs( csWaterRay.y );
  vec2 csWaterSky = vec2( fract( 1.0 - atan( csWaterRay.x, csWaterRay.z ) * RECIPROCAL_PI2 ), acos( clamp( csWaterRay.y, 0.0, 1.0 ) ) * RECIPROCAL_PI );
  vec3 csWaterImage = textureLod( csWaterPanorama, csWaterSky, 1.5 ).rgb * csWaterTint;
  #ifdef CS_WATER_SOLID
    // Measured in the game's pictures of Lake and Canals. It rises little towards the horizon, where the game mirrors the far shore.
    outgoingLight = mix( outgoingLight, csWaterImage, 0.3 + 0.35 * csWaterEdge * csWaterEdge * csWaterEdge );
  #else
    float csWaterMirror = 0.02 + 0.98 * pow( csWaterEdge, 5.0 );
    outgoingLight = mix( outgoingLight, csWaterImage, csWaterMirror );
    diffuseColor.a = mix( diffuseColor.a, 1.0, csWaterMirror );
  #endif
  #include <opaque_fragment>`;
const RIPPLES = `
  #ifdef USE_NORMALMAP_TANGENTSPACE
    vec3 csRipple = texture2D( normalMap, vNormalMapUv + csEffectTime * vec2( 0.021, 0.013 ) ).xyz
      + texture2D( normalMap, vNormalMapUv * 0.37 - csEffectTime * vec2( 0.006, 0.011 ) ).xyz - 1.0;
    csRipple.xy *= normalScale;
    normal = normalize( tbn * csRipple );
  #endif`;

/**
 * CS:GO water shows its fog colour under a mirror image of the sky. Water that refracts mirrors at shallow angles only and
 * lets its bed through; the rest is solid. `sky` is the map's panorama, which has `exposure` in it already. Returns true
 * when the material is such water.
 */
export function mirrorSky(material, sky, exposure = 1) {
  const vmat = material?.userData?.vmat;
  if (material?.userData?.csMirror) return true;
  if (!vmat?.Source1 || !/water/.test(vmat.ShaderName ?? '') || !sky?.isTexture || !material.isMeshStandardMaterial) return false;
  material.userData.csMirror = true;
  // Its light is the mirrored sky's, not a sun highlight.
  material.roughness = 1;
  // shadeCsWater halves the colour for CS2's lit water; vrad's light on this one is the whole of it.
  material.color.multiplyScalar(2);
  const solid = vmat.IntParams?.F_REFRACT === 0;
  if (solid) material.opacity = Number(vmat.FloatParams?.g_flWaterOpacity ?? 1);
  const mirror = vmat.VectorParams?.g_vReflectTint;
  const tint = new THREE.Color().setRGB(...(Array.isArray(mirror) && mirror.length >= 3 ? mirror.slice(0, 3) : [1, 1, 1]))
    .multiplyScalar(1 / Math.max(exposure, 0.01));
  const prepare = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}:sky-water${solid ? ':solid' : ''}`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    Object.assign(shader.uniforms, { csWaterPanorama: { value: sky }, csWaterTint: { value: tint }, csEffectTime: CS_EFFECT_TIME });
    shader.fragmentShader = `${solid ? '#define CS_WATER_SOLID\n' : ''}uniform sampler2D csWaterPanorama;\nuniform vec3 csWaterTint;\nuniform float csEffectTime;\n${shader.fragmentShader}`
      .replace('#include <normal_fragment_maps>', RIPPLES)
      .replace('#include <opaque_fragment>', WATER);
  };
  material.needsUpdate = true;
  return true;
}

const METRES = 0.0254;

/**
 * The fog of env_fog_controller or sky_camera ({ color: bytes, start and end: metres, maxDensity }) as the values of
 * map-fog.mjs, or null. The game squares the fog after its maximum has cut it, so it stays thin for far longer than it reads
 * in the map: Nuke's 0.8 hides 64 % at most and 1 % at 1000 units. It is mixed in after the exposure, here before.
 */
export function source1Fog(fog, exposure = 1) {
  if (!fog || !Array.isArray(fog.color) || fog.color.length !== 3 || !fog.color.every(value => value >= 0 && value <= 255) ||
      ![fog.start, fog.end, fog.maxDensity].every(Number.isFinite) || fog.end <= fog.start || fog.maxDensity < 0.02) return null;
  const { start, end, power, most } = fogCurve(fog);
  return worldFogValues({ gradientFog: [{ fogcolor: fog.color, fogstrength: 1 / Math.max(exposure, 0.01), fogmaxopacity: most,
    fogfalloffexponent: power, fogstart: start / METRES, fogend: end / METRES }] });
}

// Fog that is switched on and hides nothing.
const clear = () => Float32Array.from({ length: CS_FOG.length }, (_, i) => i === 0 ? 1 : 0);

/** The 3D skybox's own fog, or null where it shares the map's. */
export const skyboxFog = (environment, exposure) => environment?.skyFog ? source1Fog(environment.skyFog, exposure) ?? clear() : null;

/** Gives a scene its CS:GO fog. Programs only read it when the scene has a fog, so one beyond every map stands in. */
export function addSource1Fog(scene, environment, exposure) {
  const own = source1Fog(environment?.fog, exposure);
  if (!own && !source1Fog(environment?.skyFog)) return false;
  // A map whose 3D skybox alone is fogged still has to switch the fog on.
  scene.userData.csFog = own ?? clear();
  scene.fog ??= new THREE.Fog(0x000000, 1e6, 2e6);
  return true;
}

/** A material for the 3D skybox (its meshes are named skybox3d_...), whose fog is sky_camera's and not the map's. */
export function skyboxMaterial(source, values) {
  const material = source.clone();
  material.userData = { ...source.userData };
  // As it is now: a source the map draws as well gets patches later that this copy gets on its own.
  const prepare = source.onBeforeCompile, key = source.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}:sky-fog`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    shader.uniforms.csSkyFog = { value: values };
    // The switch, csFog[ 0 ].x, stays the scene's.
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_pars_fragment>',
      `#ifdef USE_FOG\n\tuniform vec4 csSkyFog[ 4 ];\n#endif\n${THREE.ShaderChunk.fog_pars_fragment.replace(/csFog\[ ([123]) \]|csFog\[ (0) \]\.y/g,
        (_, vector, first) => first ? 'csSkyFog[ 0 ].y' : `csSkyFog[ ${vector} ]`)}`);
  };
  return material;
}

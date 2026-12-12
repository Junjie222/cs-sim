import * as THREE from 'three';

// CS2 material inputs for CS map surfaces: roughness from the normal map's alpha, the legacy
// shaders' direct-specular flag, csgo_environment's ambient occlusion, the sun's minimum roughness and the unlit and
// modulate blend modes of csgo_static_overlay. One patch per material; the features it uses form its program cache key,
// and per-material values are uniforms, so materials with the same features share one program.
//
// Ported from ValveResourceFormat (MIT, https://github.com/ValveResourceFormat/ValveResourceFormat):
// Renderer/Shaders/csgo/*.frag.slang GetMaterial and main (RoughnessTex = normalTexture.bb, which Source2Viewer's
// HemiOctRB decode moves to alpha; DirectSpecular = F_SPECULAR_DIRECT on csgo_lightmappedgeneric and
// csgo_vertexlitgeneric), common/surface_height_layers.slang SampleHeightLayer and LayerOcclusion, common/texturing.slang
// ContrastBrightness, common/lighting_barn.slang ApplyMinRoughness, common/surface_shading.slang ApplyBlendModeOutput and
// ValveResourceFormat/IO/ShaderDataProvider.cs GetBlendState (static overlay modes 3 and 6).

const shaderBase = name => typeof name === 'string' ? name.replace(/\.vfx$/, '') : '';
// Shaders whose normal texture carries perceptual roughness (VRF DecodeGenericNormal / GetMaterial).
const NORMAL_ROUGHNESS = new Set([
  'csgo_complex', 'csgo_simple', 'csgo_vertexlitgeneric', 'csgo_lightmappedgeneric', 'csgo_environment',
  'csgo_environment_blend', 'csgo_foliage', 'csgo_static_overlay', 'csgo_simple_2way_blend',
  'csgo_lightmapped_4wayblend', 'csgo_simple_3layer_parallax', 'generic',
]);
// Height-layer shaders: roughness through ContrastBrightness, ambient occlusion in the colour texture's alpha.
const HEIGHT_LAYERS = new Set(['csgo_environment', 'csgo_environment_blend']);
// Legacy shaders that draw a light's highlight only with F_SPECULAR_DIRECT.
const SPECULAR_FLAGGED = new Set(['csgo_lightmappedgeneric', 'csgo_vertexlitgeneric']);
// three.js never lets the GGX roughness below this (lights_physical_fragment), so a smaller minimum is already met.
export const THREE_MIN_ROUGHNESS = 0.0525;

const finite = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

/**
 * The CS2 features of one exported material: plain data, from its vmat extras and the textures three.js bound.
 * `material` needs { userData.vmat, normalMap, roughnessMap, aoMap, map, transparent }; `sun` is environmentSun().
 */
export function csSurfaceFeatures(material, sun) {
  const vmat = material?.userData?.vmat;
  const shader = shaderBase(vmat?.ShaderName);
  if (!shader) return undefined;
  const ints = vmat.IntParams ?? {};
  const floats = vmat.FloatParams ?? {};
  const vectors = vmat.VectorParams ?? {};
  const features = {};
  // A --gltf_textures_adapt export (Mirage) binds an ORM texture as both aoMap and roughnessMap: its green channel is
  // already the roughness.
  const orm = Boolean(material.aoMap && material.aoMap === material.roughnessMap);
  if (NORMAL_ROUGHNESS.has(shader) && material.normalMap && !orm) {
    features.roughness = 'normal-alpha';
    if (HEIGHT_LAYERS.has(shader)) {
      features.roughnessContrastBrightness = [
        finite(floats.g_fTextureRoughnessContrast1, 1), finite(floats.g_fTextureRoughnessBrightness1, 1)];
    }
  }
  if (SPECULAR_FLAGGED.has(shader) && Number(ints.F_SPECULAR_DIRECT) !== 1) features.noDirectSpecular = true;
  // csgo_environment's occlusion is the colour alpha (height.b when alpha-tested, which this export does not bind); it
  // darkens the direct diffuse light too (DefaultSurfaceOptions OccludeDirectDiffuse).
  if (HEIGHT_LAYERS.has(shader) && material.map && !orm && Number(ints.F_ALPHA_TEST) !== 1 && !material.transparent) {
    const levels = vectors.g_vAmbientOcclusionLevels1 ?? vectors.g_vAmbientOcclusionLevels;
    features.occlusionLevels = Array.isArray(levels) && levels.slice(0, 3).every(Number.isFinite)
      ? levels.slice(0, 3) : [0, 0.5, 1];
  }
  if (sun && sun.minRoughness > THREE_MIN_ROUGHNESS) features.sunMinRoughness = sun.minRoughness;
  if (shader === 'csgo_static_overlay') {
    const mode = Number(ints.F_BLEND_MODE) || 0;
    const lit = Number(ints.F_LIT) === 1;
    if (mode === 3) features.overlay = 'mod2x';
    else if (mode === 6) features.overlay = 'multiply';
    else if (!lit) features.overlay = 'unlit';
    const grid = vectors.g_vAnimationGrid;
    if (Number(ints.F_TEXTURE_ANIMATION) === 1 && Array.isArray(grid) && grid[0] >= 1 && grid[1] >= 1 &&
        (grid[0] > 1 || grid[1] > 1)) features.animationGrid = [grid[0], grid[1]];
  }
  return Object.keys(features).length ? features : undefined;
}

/** The program cache key of a feature set: which code paths it compiles, never per-material values. */
export function csSurfaceKey(features) {
  if (!features) return '';
  return ['cs-surface', features.roughness ?? '-', features.roughnessContrastBrightness ? 'cb' : '-',
    features.noDirectSpecular ? 'nospec' : '-', features.occlusionLevels ? 'ao' : '-',
    features.sunMinRoughness ? 'sunrough' : '-', features.overlay ?? '-', features.animationGrid ? 'anim' : '-'].join(':');
}

/** VRF LayerOcclusion: the authored low / mid / high levels remap the texture's occlusion. */
export function layerOcclusion(occlusion, [low, mid, high]) {
  const exponent = -1.4427 * Math.log(Math.max(0.0001, 1 - mid));
  const value = -low + (2 - high - -low) * Math.max(occlusion, 0) ** exponent;
  return Math.min(Math.max(value, 0), 1);
}

/** VRF ContrastBrightness. */
export function contrastBrightness(value, contrast, brightness) {
  return Math.min(Math.max(((value - 0.5) * contrast + 0.5) * brightness, 0), 1);
}

const overlayBlending = {
  // CS2 mod2x: dst * src + src * dst = 2 * src * dst.
  mod2x: { blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor },
  // The output is the multiplier itself (CS2 writes c * a with DestColor / InvSrcAlpha, which is dst * mix(1, c, a)).
  multiply: { blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor },
};

/**
 * Patches a CS map material with its CS2 features. Run it after every other patch (the baked lighting, the static
 * batching) so it wraps them; materials merged from several sources by the multi-map batching are left alone.
 * Returns the features it applied, or undefined.
 */
export function patchCsSurface(material, sun) {
  if (!material?.isMeshStandardMaterial || material.userData.csSurface !== undefined) return material.userData?.csSurface;
  const key = material.customProgramCacheKey();
  // A static-map multi-material batch is only built from sources with the same CS2 feature key, so the first
  // source's surface patch applies to every instance in the batch.
  const features = csSurfaceFeatures(material, sun);
  material.userData.csSurface = features ?? null;
  if (!features) return undefined;

  const uniforms = {
    csRoughnessContrastBrightness: { value: new THREE.Vector2(...(features.roughnessContrastBrightness ?? [1, 1])) },
    csOcclusionLevels: { value: new THREE.Vector3(...(features.occlusionLevels ?? [0, 0.5, 1])) },
    csSunMinRoughness: { value: features.sunMinRoughness ?? 0 },
    csAnimationGrid: { value: new THREE.Vector2(...(features.animationGrid ?? [1, 1])) },
  };
  if (features.roughness) {
    material.roughness = 1;
    material.roughnessMap = null;
  }
  const blend = overlayBlending[features.overlay];
  if (blend) {
    Object.assign(material, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, premultipliedAlpha: false,
      transparent: true, depthWrite: false }, blend);
  }
  const prepare = material.onBeforeCompile;
  const featureKey = csSurfaceKey(features);
  material.customProgramCacheKey = () => `${key}:${featureKey}`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const defines = [
      features.roughness && '#define CS_NORMAL_ROUGHNESS',
      features.roughnessContrastBrightness && '#define CS_ROUGHNESS_CONTRAST_BRIGHTNESS',
      features.noDirectSpecular && '#define CS_NO_DIRECT_SPECULAR',
      features.occlusionLevels && '#define CS_COLOR_OCCLUSION',
      features.sunMinRoughness && '#define CS_SUN_MIN_ROUGHNESS',
      features.overlay === 'mod2x' && '#define CS_OVERLAY_MOD2X',
      features.overlay === 'multiply' && '#define CS_OVERLAY_MULTIPLY',
      features.overlay && '#define CS_OVERLAY_UNLIT',
    ].filter(Boolean).join('\n');
    if (features.animationGrid) {
      // The first cell of a flipbook atlas (CS2 animates through them; a still frame is better than the whole sheet).
      shader.vertexShader = `uniform vec2 csAnimationGrid;\n${shader.vertexShader}`.replace('#include <uv_vertex>',
        `#include <uv_vertex>
        #ifdef USE_MAP
          vMapUv /= csAnimationGrid;
        #endif`);
    }
    let fragment = `${defines}
uniform vec2 csRoughnessContrastBrightness;
uniform vec3 csOcclusionLevels;
uniform float csSunMinRoughness;
${shader.fragmentShader}`
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        #if defined( CS_NORMAL_ROUGHNESS ) && defined( USE_NORMALMAP )
          // CS2 reads perceptual roughness from the normal texture (Source2Viewer moves it to alpha).
          float csRoughness = texture2D( normalMap, vNormalMapUv ).a;
          #ifdef CS_ROUGHNESS_CONTRAST_BRIGHTNESS
            csRoughness = saturate( ( ( csRoughness - 0.5 ) * csRoughnessContrastBrightness.x + 0.5 ) * csRoughnessContrastBrightness.y );
          #endif
          roughnessFactor *= csRoughness;
        #endif`)
      .replace('#include <lights_fragment_end>', `
        #ifdef CS_NO_DIRECT_SPECULAR
          reflectedLight.directSpecular = vec3( 0.0 );
        #endif
        #include <lights_fragment_end>`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        #if defined( CS_COLOR_OCCLUSION ) && defined( USE_MAP )
          // LayerOcclusion of the colour alpha; it darkens the direct diffuse light as well.
          float csOcclusion = saturate( mix( -csOcclusionLevels.x, 2.0 - csOcclusionLevels.z,
            pow( max( texture2D( map, vMapUv ).a, 0.0 ), -1.4427 * log( max( 0.0001, 1.0 - csOcclusionLevels.y ) ) ) ) );
          reflectedLight.directDiffuse *= csOcclusion;
          reflectedLight.indirectDiffuse *= csOcclusion;
          reflectedLight.directSpecular *= csOcclusion;
          reflectedLight.indirectSpecular *= csOcclusion;
        #endif`)
      .replace('#include <opaque_fragment>', `
        #ifdef CS_OVERLAY_UNLIT
          // csgo_static_overlay without F_LIT: the colour texture times the tint, no lighting.
          outgoingLight = diffuseColor.rgb;
        #endif
        #include <opaque_fragment>`)
      .replace('#include <fog_fragment>', `#include <fog_fragment>
        #if defined( CS_OVERLAY_MOD2X ) || defined( CS_OVERLAY_MULTIPLY )
        {
          float csFog = 0.0;
          #ifdef USE_FOG
            #ifdef FOG_EXP2
              csFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
            #else
              csFog = smoothstep( fogNear, fogFar, vFogDepth );
            #endif
          #endif
          // CS2 blends these into its linear HDR buffer; this canvas holds encoded colour, so the multiplier is carried
          // through the output encoding at mid grey.
          vec3 csGrey = linearToOutputTexel( vec4( vec3( 0.2 ), 1.0 ) ).rgb;
          #ifdef CS_OVERLAY_MOD2X
            // ToBlendModeColor (gamma colour) and ApplyBlendModeOutput: mix(0.5, colour, alpha), fogged towards 0.5.
            vec3 csFactor = 2.0 * mix( vec3( 0.5 ), sRGBTransferOETF( vec4( clamp( diffuseColor.rgb, 0.0, 1.0 ), 1.0 ) ).rgb, diffuseColor.a );
            csFactor = mix( csFactor, vec3( 1.0 ), csFog );
            gl_FragColor = vec4( 0.5 * linearToOutputTexel( vec4( csFactor * 0.2, 1.0 ) ).rgb / csGrey, 1.0 );
          #else
            vec3 csFactor = mix( vec3( 1.0 ), diffuseColor.rgb, diffuseColor.a );
            csFactor = mix( csFactor, vec3( 1.0 ), csFog );
            gl_FragColor = vec4( linearToOutputTexel( vec4( csFactor * 0.2, 1.0 ) ).rgb / csGrey, 1.0 );
          #endif
        }
        #endif`);
    if (features.sunMinRoughness) {
      if (fragment.includes('#include <lights_fragment_begin>')) {
        fragment = fragment.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin);
      }
      // ApplyMinRoughness for the sun's highlight. Directional lights come after point and spot lights in the chunk;
      // what follows them (the indirect light) is unaffected because the floor is restored after the loop.
      fragment = fragment.replace('getDirectionalLightInfo( directionalLight, directLight );',
        'getDirectionalLightInfo( directionalLight, directLight );\n\t\tfloat csRoughnessBeforeSun = material.roughness; material.roughness = max( material.roughness, csSunMinRoughness );')
        .replace(/(getDirectionalLightInfo\( directionalLight, directLight \);[\s\S]*?RE_Direct\([^;]*;)/,
          '$1\n\t\tmaterial.roughness = csRoughnessBeforeSun;');
    }
    shader.fragmentShader = fragment;
  };
  material.needsUpdate = true;
  return features;
}

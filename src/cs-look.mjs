import * as THREE from 'three';
import { CS2_DEFAULT_TONEMAP, CS2_PRE_TONEMAP_SCALE, tonemapUniforms } from './cs-environment.mjs';
import { frameImageShader, frameImageUniforms, setFrameImage } from './frame-image.mjs';
import { EYE_RATIO, eyeRatio } from './eye-exposure.mjs';
import { dimFogColor, installWorldFog, setWorldFog } from './map-fog.mjs';

// The CS2 output pipeline for maps with an environment layer: Valve's tone curve as THREE.CustomToneMapping, the
// map's colour-correction LUT as a screen pass and the debug render modes. Ported from ValveResourceFormat (MIT)
// Renderer/Shaders/post_processing.frag.slang (TonemapColor, ApplyColorCorrection, DitherColor).

// [A, B, C, D, E, F, white, 1 / curve(white)] of the curve in use. Every built-in material shares this array by
// reference (UniformsUtils.clone keeps typed arrays), so changing it in place retunes every program without recompiling.
export const CS_TONE_CURVE = new Float32Array(tonemapUniforms(CS2_DEFAULT_TONEMAP));

const CUSTOM_TONE_MAPPING = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
const CS_TONE_MAPPING = `uniform float csToneCurve[ 8 ];
vec3 csToneCurveU2( vec3 x ) {
	return ( x * ( csToneCurve[ 0 ] * x + csToneCurve[ 2 ] * csToneCurve[ 1 ] ) + csToneCurve[ 3 ] * csToneCurve[ 4 ] ) /
		( x * ( csToneCurve[ 0 ] * x + csToneCurve[ 1 ] ) + csToneCurve[ 3 ] * csToneCurve[ 5 ] ) - csToneCurve[ 4 ] / csToneCurve[ 5 ];
}
// CS2 TonemapColor: the exposed colour times ${CS2_PRE_TONEMAP_SCALE}, clamped to the white point, through the Uncharted curve and divided by
// the curve at white. A program without the curve uniforms (a custom ShaderMaterial) keeps ACES.
vec3 CustomToneMapping( vec3 color ) {
	if ( csToneCurve[ 7 ] == 0.0 ) return ACESFilmicToneMapping( color );
	vec3 c = min( ${CS2_PRE_TONEMAP_SCALE.toFixed(1)} * toneMappingExposure * max( color, vec3( 0.0 ) ), vec3( csToneCurve[ 6 ] ) );
	return clamp( csToneCurveU2( c ) * csToneCurve[ 7 ], 0.0, 1.0 );
}`;

let installed = false;
/** Puts the CS2 curve behind THREE.CustomToneMapping. Must run before the first program compiles; it is idempotent. */
export function installCsToneMapping() {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  if (!chunk.includes(CUSTOM_TONE_MAPPING)) throw new Error('three.js changed its CustomToneMapping stub.');
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(CUSTOM_TONE_MAPPING, CS_TONE_MAPPING);
  for (const shader of Object.values(THREE.ShaderLib)) {
    if (shader?.uniforms && !shader.uniforms.csToneCurve) shader.uniforms.csToneCurve = { value: CS_TONE_CURVE };
  }
}
installCsToneMapping();
installWorldFog();

/**
 * Selects the tone curve for the next frames: the map's CS2 curve, or ACES at the app's exposure otherwise. `eye` is the exposure the
 * eye has got used to on a CS:GO map (eye-exposure.mjs), undefined for the map's fixed one.
 */
export function useSceneToneMapping(renderer, scene, eye) {
  const tone = scene?.userData?.csToneMapping, ratio = EYE_RATIO.value = tone ? eyeRatio(eye, tone.exposure) : 1;
  setWorldFog(scene?.userData?.csFog ?? null, ratio);
  const skyFog = scene?.userData?.csSkyFog;
  if (skyFog) dimFogColor(skyFog.shown, skyFog.values, ratio);
  if (tone) {
    if (CS_TONE_CURVE.some((value, i) => value !== tone.curve[i])) CS_TONE_CURVE.set(tone.curve);
    renderer.toneMapping = THREE.CustomToneMapping;
    return tone.exposure * ratio;
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  return null;
}

/** The map's colour-correction LUT as a 3D texture (N³, red fastest), or undefined. */
export function createLutTexture(lut) {
  if (!lut) return undefined;
  const { size, rgb } = lut;
  const data = new Uint8Array(size ** 3 * 4);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    data[j] = rgb[i];
    data[j + 1] = rgb[i + 1];
    data[j + 2] = rgb[i + 2];
    data[j + 3] = 255;
  }
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.ClampToEdgeWrapping;
  texture.unpackAlignment = 1;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const lutVertex = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const lutFragment = `
  precision highp sampler3D;
  uniform sampler3D lut;
  uniform float lutSize;
  varying vec2 screenUv;
  ${frameImageShader}
  float csHash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
  void main() {
    vec3 color = frameImage( screenUv );
    // ApplyColorCorrection: the gamma-encoded colour indexes texel centres.
    vec3 coords = clamp( color, 0.0, 1.0 ) * ( ( lutSize - 1.0 ) / lutSize ) + 0.5 / lutSize;
    color = texture( lut, coords ).rgb;
    // DitherColor: one step of 8-bit noise breaks up banding in the flat sky.
    color += ( csHash( gl_FragCoord.xy ) - 0.5 ) / 255.0;
    gl_FragColor = vec4( color, 1.0 );
  }`;

// Maps without a LUT show the finished frame as it is.
const plainFragment = `
  varying vec2 screenUv;
  ${frameImageShader}
  void main() { gl_FragColor = vec4( frameImage( screenUv ), 1.0 ); }`;

/**
 * The last pass of a frame without a grade: draws the finished frame (`image`, frame-pipeline.mjs end()) onto the canvas
 * through the map's CS2 colour-correction LUT, or as it is when there is no LUT.
 */
export function createLutPass(texture = null) {
  const scene = new THREE.Scene();
  scene.name = 'FramePresent';
  const camera = new THREE.Camera();
  const uniforms = frameImageUniforms();
  if (texture) {
    uniforms.lut = { value: texture };
    uniforms.lutSize = { value: texture.image.width };
  }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: lutVertex, fragmentShader: texture ? lutFragment : plainFragment, depthTest: false, depthWrite: false,
    toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  const size = new THREE.Vector2();
  function render(renderer, image) {
    if (!image || renderer.getRenderTarget()) return false;
    if (renderer.getDrawingBufferSize) renderer.getDrawingBufferSize(size);
    else size.set(image.targetWidth, image.targetHeight);
    setFrameImage(uniforms, image, size.x, size.y);
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try { renderer.render(scene, camera); } finally { renderer.autoClear = autoClear; }
    return true;
  }
  return { render, passes: () => [{ scene, camera, screen: true }], dispose() {
    quad.geometry.dispose();
    material.dispose();
  } };
}

// Debug render modes for CS map surfaces, after VRF's render modes. Set the mode with setCsDebugView (or
// globalThis.strafeCsDebugView in the app); 0 renders normally.
export const CS_DEBUG_VIEWS = Object.freeze({
  off: 0, 'lightmap-shadow': 1, irradiance: 2, roughness: 3, metalness: 4, normals: 5,
});
export const CS_DEBUG_VIEW = { value: 0 };

export function setCsDebugView(mode) {
  const value = typeof mode === 'number' ? mode : CS_DEBUG_VIEWS[mode] ?? 0;
  const next = Number.isInteger(value) && value >= 0 && value <= 5 ? value : 0;
  const changed = next !== CS_DEBUG_VIEW.value;
  CS_DEBUG_VIEW.value = next;
  return changed;
}

/**
 * Adds the debug render modes to a CS map material. The irradiance view goes through the tone curve like the scene
 * (it is light, in scene units); the others write their value straight to the screen.
 */
export function patchCsDebugViews(material) {
  if (!material?.isMeshStandardMaterial || material.userData.csDebugViews) return material;
  material.userData.csDebugViews = true;
  const prepare = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}:cs-debug`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    shader.uniforms.csDebugView = CS_DEBUG_VIEW;
    shader.fragmentShader = `uniform int csDebugView;\n${shader.fragmentShader}`
      .replace('#include <tonemapping_fragment>', `
        // A white surface under the indirect light alone (three's Lambert divides by pi).
        if ( csDebugView == 2 ) gl_FragColor.rgb = irradiance / 3.14159265;
        #include <tonemapping_fragment>`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if ( csDebugView == 1 ) {
          #if defined( USE_LIGHTMAP ) && defined( CS_BAKED_SUN )
            gl_FragColor = vec4( vec3( bakedSun ), 1.0 );
          #else
            gl_FragColor = vec4( 1.0, 0.0, 1.0, 1.0 );
          #endif
        } else if ( csDebugView == 3 ) {
          gl_FragColor = vec4( vec3( roughnessFactor ), 1.0 );
        } else if ( csDebugView == 4 ) {
          gl_FragColor = vec4( vec3( metalnessFactor ), 1.0 );
        } else if ( csDebugView == 5 ) {
          gl_FragColor = vec4( inverseTransformDirection( normal, viewMatrix ) * 0.5 + 0.5, 1.0 );
        }`);
  };
  material.needsUpdate = true;
  return material;
}

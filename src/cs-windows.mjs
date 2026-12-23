/**
 * What CS:GO's glass and windows show beside their colour (tools/csgo/windows.py): the cube map ($envmap) of what stands around them,
 * and the light of the windows that glow by the alpha of their mask ($selfillum_envmapmask_alpha, the window rows of Nuke). It is
 * `windows` in environment.json; a pack without it is drawn as before.
 * How strong the reflection and the glow are is in window-glass.mjs.
 */
import * as THREE from 'three';
import { WINDOW } from './window-glass.mjs';

const MAX_CUBES = 80, MAX_MASKS = 64, MAX_MATERIALS = 200, MAX_SPOTS = 4000, MAX_SIDE = 256, FACES = 6;
const finite = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
const row = (list, count, low, high) => Array.isArray(list) && list.length === count && list.every(value => finite(value, low, high));

async function decodeJpeg(text) {
  const bytes = Uint8Array.from(atob(text), char => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/** The six faces of a decoded picture (one under the other) as a cube map in the game's light and axes. */
export function cubeTexture({ width, height, data }, side, range) {
  if (width !== side || height !== side * FACES) throw new Error('A cube map of the windows has the wrong size.');
  // One curve for all texels of the picture.
  const curve = Uint16Array.from({ length: 256 }, (_, byte) => THREE.DataUtils.toHalfFloat(Math.min(65000, (byte / 255) ** 2.2 * range)));
  const one = THREE.DataUtils.toHalfFloat(1), texels = side * side * 4;
  const faces = Array.from({ length: FACES }, (_, face) => {
    const values = new Uint16Array(texels);
    for (let i = 0; i < texels; i += 1) values[i] = i % 4 === 3 ? one : curve[data[face * texels + i]];
    return new THREE.DataTexture(values, side, side, THREE.RGBAFormat, THREE.HalfFloatType);
  });
  const texture = new THREE.CubeTexture(faces, THREE.CubeReflectionMapping, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping,
    THREE.LinearFilter, THREE.LinearMipmapLinearFilter, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** A decoded grey picture as a mask that repeats with the surface's own picture. */
export function maskTexture({ width, height, data }) {
  const values = new Uint8Array(width * height);
  for (let i = 0; i < values.length; i += 1) values[i] = data[i * 4];
  const texture = new THREE.DataTexture(values, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function checkMaterial(value, masks, cubes) {
  const { env, glow, mask, blend, spots } = value ?? {}, out = { blend: blend === 1 };
  const isMask = number => Number.isInteger(number) && number >= 0 && number < masks;
  if (env && Array.isArray(spots) && spots.length && spots.length <= MAX_SPOTS && spots.every(spot => row(spot, 4, -1e6, 1e6) && cubes[spot[3]]) &&
      row(env.tint, 3, 0, 1000) && finite(env.contrast, -10, 10) && finite(env.saturation, -10, 10)) {
    out.env = { tint: env.tint, contrast: env.contrast, saturation: env.saturation,
      fresnel: row(env.fresnel, 3, -100, 100) ? env.fresnel : [1, 0, 1], light: row(env.light, 3, -1000, 1000) ? env.light : null, clamp: env.clamp === 1,
      ...(row(env.rim, 3, -100, 100) && { rim: env.rim }) };
    out.spots = spots;
    if (isMask(mask)) out.mask = mask;
  }
  if (glow && isMask(glow.mask) && row(glow.tint, 3, 0, 1000)) out.glow = glow;
  return out.env || out.glow ? out : null;
}

/** The windows of an environment layer, ready to draw, or undefined. `decode` turns the base64 of a JPEG into { width, height, data }. */
export async function readWindows(environment, decode = decodeJpeg) {
  const { cubes, masks, materials } = environment?.windows ?? {};
  if (globalThis.strafeCsWindows === 'off' || !Array.isArray(cubes) || cubes.length > MAX_CUBES || !Array.isArray(masks) || masks.length > MAX_MASKS ||
      !materials || typeof materials !== 'object' || Object.keys(materials).length > MAX_MATERIALS) return undefined;
  if (!cubes.every(cube => Array.isArray(cube) && Number.isInteger(cube[0]) && finite(cube[0], 4, MAX_SIDE) && finite(cube[1], 0, 60000) && typeof cube[2] === 'string') ||
      !masks.every(mask => typeof mask === 'string')) return undefined;
  const rows = Object.entries(materials).map(([key, value]) => [key, checkMaterial(value, masks.length, cubes)]).filter(([, value]) => value);
  if (!rows.length) return undefined;
  const [cubeTextures, maskTextures] = await Promise.all([
    Promise.all(cubes.map(async ([side, range, text]) => cubeTexture(await decode(text), side, range))),
    Promise.all(masks.map(async text => maskTexture(await decode(text)))),
  ]);
  return { rows: rows.map(([, value]) => value), numbers: new Map(rows.map(([key], number) => [key, number])),
    cubes: cubeTextures, masks: maskTextures, textures: [...cubeTextures, ...maskTextures],
    // What the editor's looks make of the daylight in and on the glass (editor-look.mjs).
    tint: new THREE.Color(1, 1, 1) };
}

const KINDS = { 'csgo_vertexlitgeneric.vfx': 'model', 'csgo_lightmappedgeneric.vfx': 'world' };

/** The name tools/csgo/windows.py knows a material of the scene by. World and prop materials of one name have different kinds. */
export function windowKey(material) {
  const vmat = material?.userData?.vmat, kind = vmat?.Source1 && vmat.IntParams?.F_OVERLAY !== 1 && KINDS[vmat.ShaderName];
  return kind ? `${material.name}|${kind}|${material.map?.name ?? ''}` : '';
}

const middle = new THREE.Vector3();

/** The number of the cube map a mesh shows: that of the spot nearest to its middle, as the game gives glass its nearest cube map. */
export function nearestCube(spots, { x, y, z }) {
  let found = spots[0], least = Infinity;
  for (const spot of spots) {
    const distance = (spot[0] / 10 - x) ** 2 + (spot[1] / 10 - y) ** 2 + (spot[2] / 10 - z) ** 2;
    if (distance < least) { least = distance; found = spot; }
  }
  return found[3];
}

/**
 * Hands out the materials of glass: material(node, its material) is a copy that knows its cube map, one for each cube map, or the
 * material itself when it is no such glass. Before the map's light and batches, which copy it further.
 */
export function windowMaterials(windows) {
  const copies = new Map();
  return (node, material) => {
    const number = windows.numbers.get(windowKey(material));
    if (number === undefined || !material.isMeshStandardMaterial) return material;
    const { spots } = windows.rows[number];
    let cube = -1;
    if (spots) {
      if (spots.length === 1) [[, , , cube]] = spots;
      else {
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        node.updateWorldMatrix(true, false);
        cube = nearestCube(spots, node.geometry.boundingBox.getCenter(middle).applyMatrix4(node.matrixWorld));
      }
    }
    const key = `${material.uuid}:${cube}`;
    if (!copies.has(key)) {
      const copy = material.clone();
      copy.userData.csWindow = `${number}:${cube}`;
      copies.set(key, copy);
    }
    return copies.get(key);
  };
}

// The light on the surface, albedo left out: $envmaplightscale works with it.
const LIGHT = `#include <lights_physical_fragment>
  vec3 csWindowAlbedo = material.diffuseContribution;
  material.diffuseContribution = vec3( 1.0 );`;
const COLOR = `
  vec3 csWindowLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  reflectedLight.directDiffuse *= csWindowAlbedo;
  reflectedLight.indirectDiffuse *= csWindowAlbedo;
  #include <aomap_fragment>`;
const SHINE = `
  #ifdef CS_WINDOW_GLOW
  {
    outgoingLight += windowGlow( diffuseColor.rgb, totalDiffuse, texture2D( csWindowGlowMask, vMapUv ).r, csWindowGlow * csWindowTint );
  }
  #endif
  #ifdef CS_WINDOW_CUBE
  {
    vec3 csEye = normalize( vViewPosition );
    float csEdge = windowEdge( dot( csEye, normal ) );
    #ifdef CS_WINDOW_RANGES
      float csRim = windowRanges( csEdge, csWindowRim );
    #else
      float csRim = windowPower( csEdge, csWindowRim );
    #endif
    // The cube has the game's axes: x, y, z of the game are z, x, y of the scene.
    vec3 csAround = inverseTransformDirection( reflect( - csEye, normal ), viewMatrix ).zxy;
    vec3 csShine = textureCube( csWindowCube, csAround ).rgb * csWindowColor;
    #ifdef CS_WINDOW_MASK
      csShine *= texture2D( csWindowMask, vMapUv ).r;
    #endif
    #ifdef CS_WINDOW_LIGHT
      csShine *= windowShare( csWindowLight, csWindowScale, CS_WINDOW_WALL );
    #endif
    // Contrast and saturation change a prop's reflection with its rim, a wall's before it.
    csShine = CS_WINDOW_WALL ? windowTone( csShine, csWindowTone.x, csWindowTone.y ) * csRim : windowTone( csShine * csRim, csWindowTone.x, csWindowTone.y );
    outgoingLight += csShine * csWindowTint;
  }
  #endif
  #include <opaque_fragment>`;
// The game mixes glass with what is behind it in linear light; this canvas holds encoded colour, where the same share of a dark pane
// hides far more. What the pane lets through is encoded as well, and its own light is right over a middling background.
const BLEND = `
  #ifdef CS_WINDOW_BLEND
  {
    float csBehind = 0.18, csClear = csBehind * ( 1.0 - gl_FragColor.a );
    vec3 csPane = linearToOutputTexel( vec4( csClear + gl_FragColor.rgb * gl_FragColor.a, 1.0 ) ).rgb;
    float csFull = linearToOutputTexel( vec4( vec3( csBehind ), 1.0 ) ).g, csThrough = linearToOutputTexel( vec4( vec3( csClear ), 1.0 ) ).g / csFull;
    gl_FragColor = vec4( csPane - csThrough * csFull, 1.0 - csThrough );
  }
  #else
    #include <colorspace_fragment>
  #endif`;

// The fog of an editor look comes after that. A pane takes as much of it as it covers; the rest is on what stands behind.
const HAZE = `
  #if defined( CS_WINDOW_BLEND ) && defined( USE_FOG )
    float csCover = max( gl_FragColor.a, 1e-3 );
    gl_FragColor.rgb /= csCover;
    #include <fog_fragment>
    gl_FragColor.rgb *= csCover;
  #else
    #include <fog_fragment>
  #endif`;

/** Puts the reflection and the glow into a material windowMaterials() made. The last patch that changes its colour. */
export function patchWindow(material, windows) {
  const mark = material?.userData?.csWindow;
  if (!windows || typeof mark !== 'string' || material.userData.csWindowDrawn) return false;
  const [number, cube] = mark.split(':').map(Number), entry = windows.rows[number], { env, glow } = entry;
  const shines = Boolean(env && windows.cubes[cube]), glows = Boolean(glow && material.map);
  // Additive panes only add their light, which needs no such care.
  const blends = entry.blend && material.transparent && material.blending === THREE.NormalBlending;
  if (!shines && !glows && !blends) return false;
  material.userData.csWindowDrawn = true;
  const masked = shines && entry.mask !== undefined && Boolean(material.map);
  // Walls limit the light's share and put the rim last, props do neither.
  const world = material.userData.vmat.ShaderName === 'csgo_lightmappedgeneric.vfx';
  const defines = [glows && 'CS_WINDOW_GLOW', shines && 'CS_WINDOW_CUBE', masked && 'CS_WINDOW_MASK', shines && env.light && 'CS_WINDOW_LIGHT',
    shines && `CS_WINDOW_WALL ${world}`, shines && env.rim && 'CS_WINDOW_RANGES', blends && 'CS_WINDOW_BLEND'].filter(Boolean);
  const uniforms = { csWindowTint: { value: windows.tint } };
  if (glows) Object.assign(uniforms, { csWindowGlowMask: { value: windows.masks[glow.mask] }, csWindowGlow: { value: new THREE.Vector3(...glow.tint) } });
  if (shines) Object.assign(uniforms, { csWindowCube: { value: windows.cubes[cube] }, csWindowColor: { value: new THREE.Vector3(...env.tint) },
    csWindowRim: { value: new THREE.Vector3(...env.rim ?? env.fresnel) }, csWindowTone: { value: new THREE.Vector2(env.contrast, env.saturation) } });
  if (masked) uniforms.csWindowMask = { value: windows.masks[entry.mask] };
  if (shines && env.light) uniforms.csWindowScale = { value: new THREE.Vector3(...env.light) };
  if (blends) Object.assign(material, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
  const prepare = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}:${defines.join('+')}`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = `${defines.map(name => `#define ${name}\n`).join('')}
uniform vec3 csWindowTint;
#ifdef CS_WINDOW_GLOW
  uniform sampler2D csWindowGlowMask;
  uniform vec3 csWindowGlow;
#endif
#ifdef CS_WINDOW_CUBE
  uniform samplerCube csWindowCube;
  uniform vec3 csWindowColor, csWindowRim;
  uniform vec2 csWindowTone;
#endif
#ifdef CS_WINDOW_MASK
  uniform sampler2D csWindowMask;
#endif
#ifdef CS_WINDOW_LIGHT
  uniform vec3 csWindowScale;
#endif
${WINDOW}
${shader.fragmentShader}`
      .replace('#include <lights_physical_fragment>', LIGHT)
      .replace('#include <aomap_fragment>', COLOR)
      .replace('#include <opaque_fragment>', SHINE)
      .replace('#include <colorspace_fragment>', BLEND)
      .replace('#include <fog_fragment>', HAZE);
  };
  material.needsUpdate = true;
  return true;
}

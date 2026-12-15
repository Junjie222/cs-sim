// CS2 csgo_effects.vfx cards (drifting dust and haze sheets such as Mirage's dust_002). CS2 draws them faded out edge-on
// (fresnel), faded near the camera, and broken up by two panning mask textures. The export carries only the colour
// sheet, and drawn as a plain transparent quad each card reads as a flat beige slab hanging in the sky. This
// approximates the shader from the material's own parameters, with value noise standing in for the missing masks.

// Seconds for the mask pan; the view sets it from its clock each frame.
export const CS_EFFECT_TIME = { value: 0 };
// Hammer units per metre-scale scene unit.
const UNITS_PER_METRE = 1 / 0.0254;

const vector2 = (value, fallback) => Array.isArray(value) && value.length >= 2 && value.every((v, i) => i > 1 || Number.isFinite(v))
  ? [value[0], value[1]] : fallback;
const number = (value, fallback) => Number.isFinite(value) ? value : fallback;

/** The fade and mask settings of a csgo_effects material, or null for any other material. */
export function csEffectSettings(material) {
  const vmat = material?.userData?.vmat;
  if (!/csgo_effects\.vfx$/i.test(vmat?.ShaderName ?? '')) return null;
  const f = vmat.FloatParams ?? {}, v = vmat.VectorParams ?? {};
  return {
    fresnel: [number(f.g_flFresnelMin, 0), number(f.g_flFresnelMax, 1), Math.max(0.01, number(f.g_flFresnelExponent, 1))],
    fade: [number(f.g_flFadeMin, 1), number(f.g_flFadeMax, 1), Math.max(0, number(f.g_flFadeDistance, 0)) / UNITS_PER_METRE,
      Math.max(0.01, number(f.g_flFadeFalloff, 1))],
    opacity: number(f.g_flOpacityScale, 1),
    mask1: [...vector2(v.g_vMask1Scale, [1, 1]), ...vector2(v.g_vMask1PanSpeed, [0, 0])],
    mask2: [...vector2(v.g_vMask2Scale, [1, 1]), ...vector2(v.g_vMask2PanSpeed, [0, 0])],
    masks: Boolean(vmat.TextureParams?.g_tMask1 || vmat.TextureParams?.g_tMask2),
  };
}

const header = `
  uniform float csEffectTime;
  uniform vec3 csEffectFresnel;
  uniform vec4 csEffectFade, csEffectMask1, csEffectMask2;
  uniform float csEffectOpacity, csEffectMasks;
  float csEffectHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float csEffectNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(csEffectHash(i), csEffectHash(i + vec2(1.0, 0.0)), u.x),
      mix(csEffectHash(i + vec2(0.0, 1.0)), csEffectHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float csEffectMask(vec2 uv) {
    float n = csEffectNoise(uv * 3.0) * 0.6 + csEffectNoise(uv * 7.0 + 3.7) * 0.3 + csEffectNoise(uv * 15.0 + 9.1) * 0.1;
    return smoothstep(0.3, 0.85, n);
  }`;

const body = `
  {
    float csFacing = abs(dot(normalize(normal), normalize(vViewPosition)));
    float csAlpha = mix(csEffectFresnel.x, csEffectFresnel.y, pow(csFacing, csEffectFresnel.z));
    if (csEffectFade.z > 0.0) {
      float csNear = clamp(length(vViewPosition) / csEffectFade.z, 0.0, 1.0);
      csAlpha *= mix(csEffectFade.x, csEffectFade.y, pow(csNear, csEffectFade.w));
    }
    #ifdef USE_MAP
    if (csEffectMasks > 0.5) {
      csAlpha *= csEffectMask(vMapUv * csEffectMask1.xy + csEffectMask1.zw * csEffectTime);
      csAlpha *= 0.35 + 0.65 * csEffectMask(vMapUv * csEffectMask2.xy + csEffectMask2.zw * csEffectTime + 0.5);
    }
    #endif
    diffuseColor.a *= clamp(csAlpha * csEffectOpacity, 0.0, 1.0);
  }
  #include <opaque_fragment>`;

/** Gives a csgo_effects card its fades and masks. Returns true when the material is one. */
export function patchCsEffectCard(material) {
  if (!material?.isMeshStandardMaterial || material.userData.csEffect !== undefined) return Boolean(material?.userData?.csEffect);
  const settings = csEffectSettings(material);
  material.userData.csEffect = settings;
  if (!settings) return false;
  const uniforms = {
    csEffectTime: CS_EFFECT_TIME,
    csEffectFresnel: { value: settings.fresnel },
    csEffectFade: { value: settings.fade },
    csEffectMask1: { value: settings.mask1 },
    csEffectMask2: { value: settings.mask2 },
    csEffectOpacity: { value: settings.opacity },
    csEffectMasks: { value: settings.masks ? 1 : 0 },
  };
  material.transparent = true;
  material.depthWrite = false;
  const prepare = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}:cs-effect`;
  material.onBeforeCompile = function(shader, renderer) {
    prepare.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${header}`)
      .replace('#include <opaque_fragment>', body);
  };
  material.needsUpdate = true;
  return true;
}

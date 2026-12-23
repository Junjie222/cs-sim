// CS2 (Source 2) environment data and the light and post-processing math that goes with it. Pure functions only (no
// three.js), so the pipeline tools and the unit tests share them with the app.
//
// The sky-ambient and tone-curve formulas are ported from ValveResourceFormat (MIT, https://github.com/ValveResourceFormat/
// ValveResourceFormat): Renderer/Renderer/World/WorldLightingInfo.cs UpdateAmbientLighting and StoreSunLight,
// Renderer/Renderer/SceneEnvironment/ScenePostProcessVolume.cs TonemapSettings and
// Renderer/Shaders/post_processing.frag.slang TonemapColor and ApplyColorCorrection.

export const CS_ENVIRONMENT_SCHEMA = 'strafe-cs-environment-1';
export const CS_ENVIRONMENT_FILE = 'environment.json';
export const CS_ENVIRONMENT_MAX_BYTES = 1024 * 1024;

// Entity classes the environment layer keeps, by the key they are stored under.
export const CS_ENVIRONMENT_CLASSES = Object.freeze({
  light_environment: 'lightEnvironment',
  env_sky: 'sky',
  env_gradient_fog: 'gradientFog',
  env_cubemap_fog: 'cubemapFog',
  post_processing_volume: 'postProcessingVolumes',
  env_tonemap_controller: 'tonemapControllers',
  env_combined_light_probe_volume: 'lightProbeVolumes',
  env_light_probe_volume: 'lightProbeVolumes',
  env_cubemap: 'cubemaps',
  env_cubemap_box: 'cubemaps',
});
const DROPPED_KEYS = /^(hammerUniqueId|compile_source_id|steamaudio_|ambient_occlusion_proxy_)/;

// VRF ScenePostProcessVolume TonemapSettings() defaults, used when a map has no .vpost tone mapping layer.
export const CS2_DEFAULT_TONEMAP = Object.freeze({
  exposureBias: 0, shoulderStrength: 0.15, linearStrength: 0.5, linearAngle: 0.1,
  toeStrength: 0.2, toeNum: 0.02, toeDenom: 0.3, whitePoint: 4,
});
// VRF TonemapSettings.Linear(): the near-linear curve CS2 uses where no post processing gives a curve, because
// gameinfo.gi sets Tonemapping_DefaultFilmicLinear 1 for maps without an env_tonemap_controller (de_overpass has no
// basepostprocess.vpost).
export const CS2_LINEAR_TONEMAP = Object.freeze({
  exposureBias: 0, shoulderStrength: 0, linearStrength: 0.001, linearAngle: 0.001,
  toeStrength: 1, toeNum: 1, toeDenom: 1, whitePoint: 1.5,
});
// post_processing.frag TonemapColor scales the exposed colour by this before the curve.
export const CS2_PRE_TONEMAP_SCALE = 2.8;

/** One value of a .vents (Source2Viewer entity dump) line. */
export function parseVentsValue(raw) {
  const text = raw.trim();
  if (text === 'true') return true;
  if (text === 'false') return false;
  const resource = /^resource_name:"(.*)"$/.exec(text);
  if (resource) return resource[1];
  const quoted = /^"(.*)"$/.exec(text);
  if (quoted) return quoted[1];
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim();
    if (!inner) return [];
    const parts = inner.split(',').map(part => Number(part.trim()));
    return parts.every(Number.isFinite) ? parts : text;
  }
  const number = Number(text);
  return text !== '' && Number.isFinite(number) ? number : text;
}

// Maps compiled by older tools (Italy, Office, Baggage) write their vectors as quoted strings: angles "50.0 194.0 0.0".
function parseVentsVector(key, value) {
  if (typeof value !== 'string' || !/^(?:origin|angles|scales)$/.test(key)) return value;
  const parts = value.trim().split(/\s+/).map(Number);
  return parts.length === 3 && parts.every(Number.isFinite) ? parts : value;
}

/** The entities of a Source2Viewer default_ents.vents dump, each a plain object of its keys. */
export function parseVentsEntities(text) {
  const entities = [];
  for (const block of String(text).replace(/\r\n?/g, '\n').split(/^====\d+====$/m)) {
    const entity = {};
    for (const line of block.split('\n')) {
      const match = /^([A-Za-z_][\w.:]*)\s+(.*)$/.exec(line);
      if (match) entity[match[1]] = parseVentsVector(match[1], parseVentsValue(match[2]));
    }
    if (typeof entity.classname === 'string') entities.push(entity);
  }
  return entities;
}

function keptKeys(entity) {
  return Object.fromEntries(Object.entries(entity).filter(([key]) => !DROPPED_KEYS.test(key)));
}

/** A value of a decoded .vpost KV3 text: the first `name = value` whose value is a number. */
function vpostNumber(text, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(-?[\\d.]+(?:e-?\\d+)?)`).exec(text);
  return match ? Number(match[1]) : undefined;
}

/**
 * The tone mapping parameters of a decoded .vpost (Source2Viewer -d), or undefined when it has no tone mapping layer.
 * Returns ScenePostProcessVolume TonemapSettings field names.
 */
export function parseVpostTonemap(text) {
  if (!/CToneMappingLayer/.test(text)) return undefined;
  const section = text.slice(text.indexOf('CToneMappingLayer'));
  const fields = {
    exposureBias: 'm_flExposureBias', shoulderStrength: 'm_flShoulderStrength', linearStrength: 'm_flLinearStrength',
    linearAngle: 'm_flLinearAngle', toeStrength: 'm_flToeStrength', toeNum: 'm_flToeNum', toeDenom: 'm_flToeDenom',
    whitePoint: 'm_flWhitePoint',
  };
  const tonemap = {};
  for (const [field, key] of Object.entries(fields)) {
    const value = vpostNumber(section, key);
    if (!Number.isFinite(value)) return undefined;
    tonemap[field] = value;
  }
  return tonemap;
}

/**
 * The environment layer for a map: the entities that set its light, sky, fog, exposure and probes, plus the tone curve
 * and colour-correction LUT of its master post-processing volume when they were decoded.
 * `lut` is { size, base64 } with base64 the N³ RGB8 bytes of the .vpost .raw file (red fastest).
 */
export function buildEnvironment(entities, { codename, tonemap, lut, postprocessing, bakedAmbient } = {}) {
  const environment = { schema: CS_ENVIRONMENT_SCHEMA, codename };
  for (const entity of entities) {
    const key = CS_ENVIRONMENT_CLASSES[entity.classname];
    if (!key) continue;
    if (key === 'lightEnvironment') {
      // CS2 uses the first enabled light_environment.
      if (!environment.lightEnvironment || (environment.lightEnvironment.enabled === false && entity.enabled !== false)) {
        environment.lightEnvironment = keptKeys(entity);
      }
      continue;
    }
    (environment[key] ??= []).push(keptKeys(entity));
  }
  environment.bakedBrightness = bakedBrightness(environment);
  const shade = ambientShade(bakedAmbient);
  if (shade) environment.bakedAmbient = { shade };
  const post = { };
  if (postprocessing) post.file = postprocessing;
  if (tonemap) post.tonemap = tonemap;
  if (lut && Number.isInteger(lut.size) && typeof lut.base64 === 'string') post.lut = { size: lut.size, rgb: lut.base64 };
  if (Object.keys(post).length) environment.postProcessing = post;
  return environment;
}

/** Checks the shape of a parsed environment layer; returns it, or undefined when it is not one for this map. */
export function validateEnvironment(data, codename) {
  if (!data || typeof data !== 'object' || data.schema !== CS_ENVIRONMENT_SCHEMA) return undefined;
  if (codename && data.codename !== codename) return undefined;
  const light = data.lightEnvironment;
  if (light !== undefined && (typeof light !== 'object' || light === null)) return undefined;
  return data;
}

function ambientShade(bakedAmbient) {
  const shade = bakedAmbient?.shade;
  return Array.isArray(shade) && shade.length === 3 && shade.every(value => Number.isFinite(value) && value >= 0 && value <= 1)
    ? shade.slice() : undefined;
}

/**
 * Stand-in light for surfaces off the atlas (props, characters, the viewmodel) until light probe volumes are read.
 * A heuristic, not a CS2 formula: the mean irradiance of the bake's shaded chart texels (baked-ambient.py) in CS2 units, as a hemisphere a
 * little brighter facing up than down. Undefined when the layer has no measurement.
 */
export function bakedAmbientHemisphere(environment, rangeScale) {
  const shade = ambientShade(environment?.bakedAmbient);
  if (!shade) return undefined;
  const scale = bakedBrightness(environment) * rangeScale;
  return { sky: shade.map(value => value * scale * 1.2), ground: shade.map(value => value * scale * 0.8) };
}

/** sRGB 0-255 to linear 0-1, as ColorSpace.SrgbGammaToLinear. */
export function srgbByteToLinear(value) {
  const c = Math.min(Math.max(Number(value) || 0, 0), 255) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearColor(rgb, fallback = [255, 255, 255]) {
  const source = Array.isArray(rgb) && rgb.length >= 3 && rgb.slice(0, 3).every(Number.isFinite) ? rgb : fallback;
  return source.slice(0, 3).map(srgbByteToLinear);
}

/** Source forward vector (x, y, z up) of pitch/yaw/roll angles in degrees. */
export function sourceForward(angles) {
  const [pitch = 0, yaw = 0] = Array.isArray(angles) ? angles : [];
  const p = pitch * Math.PI / 180;
  const y = yaw * Math.PI / 180;
  return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
}

/** A Source direction in the scene frame the CS map exporter writes: (x, y, z) -> (y, z, x). */
export function sourceToScene([x, y, z]) {
  return [y, z, x];
}

/**
 * The atlas scale bake-lightmap.py divides irradiance by (before BAKED_LIGHT_RANGE): the first light_environment's
 * brightness * brightnessscale when positive, otherwise 1.
 */
export function bakedBrightness(environment) {
  const light = environment?.lightEnvironment;
  const value = Number(light?.brightness) * (Number.isFinite(Number(light?.brightnessscale)) ? Number(light.brightnessscale) : 1);
  return value > 0 ? value : 1;
}

/**
 * The sun of light_environment in CS2 units (WorldLightingInfo.StoreSunLight): linear colour, brightness
 * (brightness * brightnessscale, the irradiance on a surface facing it), the direction towards it in the scene frame,
 * the highlight's minimum roughness (CS2 never lets it below 0.04) and whether it draws a highlight at all.
 */
export function environmentSun(environment) {
  const light = environment?.lightEnvironment;
  if (!light) return undefined;
  const scale = Number.isFinite(Number(light.brightnessscale)) ? Number(light.brightnessscale) : 1;
  const brightness = Math.max(0, (Number.isFinite(Number(light.brightness)) ? Number(light.brightness) : 1) * scale);
  const toSun = sourceForward(light.angles).map(value => -value);
  return {
    color: linearColor(light.color),
    brightness,
    toSunSource: toSun,
    toSun: sourceToScene(toSun),
    minRoughness: Math.max(0.04, Number.isFinite(Number(light.minroughness)) ? Number(light.minroughness) : 0.04),
    renderSpecular: light.renderspecular === undefined ? true : Number(light.renderspecular) === 1 || light.renderspecular === true,
    bakedShadowIndex: Number.isInteger(Number(light.bakedshadowindex)) ? Number(light.bakedshadowindex) : -1,
  };
}

/**
 * The sky ambient that lights everything no probe volume covers, as WorldLightingInfo.UpdateAmbientLighting builds it:
 * L(n) = vertical * n.up + constant per channel, in CS2 units (diffuse = albedo * L, no 1/pi). CS2 maps set neither
 * groundcolor nor lower_hemisphere_is_black, so the sky blends by the bounce alpha (1 when the key has three channels).
 * fallbackBounce (sRGB bytes) stands in for a skyambientbounce that is missing or black.
 */
export function skyAmbient(environment, { fallbackBounce } = {}) {
  const light = environment?.lightEnvironment;
  if (!light) return undefined;
  const intensity = Number.isFinite(Number(light.skyintensity)) ? Number(light.skyintensity) : 1;
  const sky = linearColor(light.skycolor).map(value => value * intensity);
  if (Array.isArray(light.groundcolor)) {
    const ground = linearColor(light.groundcolor).map(value => value * intensity);
    return {
      vertical: sky.map((value, i) => (value - ground[i]) * 0.5),
      constant: sky.map((value, i) => (value + ground[i]) * 0.5),
    };
  }
  const sun = environmentSun(environment);
  const sunColor = sun.color.map(value => value * sun.brightness);
  const authored = linearColor(light.skyambientbounce, [0, 0, 0]);
  const bounce = fallbackBounce && Math.max(...authored) <= 0 ? linearColor(fallbackBounce) : authored;
  const bounceAlpha = Array.isArray(light.skyambientbounce) && Number.isFinite(light.skyambientbounce[3])
    ? light.skyambientbounce[3] / 255 : 1;
  const sunDown = -sun.toSunSource[2];
  const sunBounce = sunColor.map((value, i) => value * bounce[i] * 0.5);
  let vertical;
  let constant;
  if (light.lower_hemisphere_is_black !== undefined) {
    const black = light.lower_hemisphere_is_black !== false && light.lower_hemisphere_is_black !== 0;
    const lit = sky.map(value => (black ? value * 0.5 : value));
    const upper = black ? lit : [0, 0, 0];
    const skyBounce = lit.map((value, i) => value * bounce[i] * 0.5);
    vertical = upper.map((value, i) => value - skyBounce[i] + sunBounce[i] * sunDown);
    constant = lit.map((value, i) => value + skyBounce[i] + sunBounce[i] * Math.abs(sunDown));
  } else {
    const halfBounce = 0.5 * bounceAlpha;
    const skyBounce = sky.map((value, i) => value * bounce[i] * halfBounce);
    const bouncedSun = sunBounce.map(value => value * bounceAlpha);
    vertical = sky.map((value, i) => value * halfBounce - skyBounce[i] + bouncedSun[i] * sunDown);
    constant = sky.map((value, i) => value * (1 - halfBounce) + skyBounce[i] + bouncedSun[i] * Math.abs(sunDown));
  }
  return { vertical, constant };
}

/** The sky ambient as a hemisphere light: the colour facing straight up and straight down. */
export function hemisphereFromAmbient({ vertical, constant }) {
  return {
    sky: constant.map((value, i) => Math.max(0, value + vertical[i])),
    ground: constant.map((value, i) => Math.max(0, value - vertical[i])),
  };
}

// VRF ExposureSettings defaults for a bound a volume does not author.
export const CS2_DEFAULT_EXPOSURE_RANGE = Object.freeze({ min: 0.25, max: 8 });

// ExposureSettings.GetExposureBound: a positive linear bound wins, otherwise 2^log bound, otherwise the default.
function exposureBound(volume, linearKey, logKey, fallback) {
  const linear = Number(volume[linearKey]);
  if (linear > 0) return linear;
  const log = Number(volume[logKey]);
  return volume[logKey] !== undefined && Number.isFinite(log) ? 2 ** log : fallback;
}

/**
 * The auto-exposure settings of the master post_processing_volume (or env_tonemap_controller), as
 * ScenePostProcessVolume ExposureSettings.LoadFromEntity reads them, or undefined when the map has no exposure control
 * (enableexposure missing or false: CS2 then leaves the scalar at 1 and ignores the compensation).
 */
export function exposureRange(environment) {
  const volumes = [...(environment?.tonemapControllers ?? []), ...(environment?.postProcessingVolumes ?? [])];
  const volume = volumes.find(row => row.master === true) ?? volumes[0];
  if (!volume || !(volume.enableexposure === true || Number(volume.enableexposure) === 1)) return undefined;
  const compensation = Number(volume.exposurecompensation);
  return {
    min: exposureBound(volume, 'minexposure', 'minlogexposure', CS2_DEFAULT_EXPOSURE_RANGE.min),
    max: exposureBound(volume, 'maxexposure', 'maxlogexposure', CS2_DEFAULT_EXPOSURE_RANGE.max),
    compensation: Number.isFinite(compensation) ? compensation : 0,
  };
}

/**
 * PostProcessRenderer.AutoAdjustExposure's clamp of a view's exposure scalar (0.18 / average luminance): the minimum
 * when the scalar is below it, otherwise min(max, scalar). Authored ranges can be locked or even inverted (Nuke: min 1,
 * max 0.85), so a bright view gets the minimum and any other the maximum.
 */
export function clampExposure(range, scalar) {
  return scalar < range.min ? range.min : Math.min(range.max, scalar);
}

/**
 * The exposure the app uses until it measures the view: halfway between what the clamp gives
 * a bright daylight view and a view in shade, times 2^exposurecompensation. Without exposure control the scalar is 1.
 * Pass `scalar` to clamp a measured view instead.
 */
export function authoredExposure(environment, scalar) {
  const range = exposureRange(environment);
  if (!range) return 1;
  const exposure = Number.isFinite(scalar) ? clampExposure(range, scalar)
    : (clampExposure(range, 0) + clampExposure(range, Infinity)) / 2;
  return exposure * 2 ** range.compensation;
}

function uncharted(x, t) {
  const num = x * (x * t.shoulderStrength + t.linearAngle * t.linearStrength) + t.toeStrength * t.toeNum;
  const den = x * (x * t.shoulderStrength + t.linearStrength) + t.toeStrength * t.toeDenom;
  return num / den - t.toeNum / t.toeDenom;
}

/**
 * The validated tone curve of an environment: its .vpost parameters, else CS2's default for a map without a curve
 * (the near-linear filmic curve, CS2_LINEAR_TONEMAP), else VRF's TonemapSettings() defaults for anything that is not an
 * environment layer.
 */
export function environmentTonemap(environment) {
  const tonemap = environment?.postProcessing?.tonemap;
  if (tonemap && Object.keys(CS2_DEFAULT_TONEMAP).every(key => Number.isFinite(tonemap[key])) &&
      tonemap.toeDenom !== 0 && tonemap.toeStrength * tonemap.toeDenom > 0) return { ...tonemap };
  return environment?.schema === CS_ENVIRONMENT_SCHEMA ? { ...CS2_LINEAR_TONEMAP } : { ...CS2_DEFAULT_TONEMAP };
}

/**
 * The shader constants of a tone curve: [A, B, C, D, E, F, white, 1 / curve(white)] in the order the
 * CustomToneMapping chunk reads them, with the white point already raised to 2^whitePoint.
 */
export function tonemapUniforms(tonemap) {
  const white = 2 ** tonemap.whitePoint;
  const whiteValue = uncharted(white, tonemap);
  return [tonemap.shoulderStrength, tonemap.linearStrength, tonemap.linearAngle, tonemap.toeStrength, tonemap.toeNum,
    tonemap.toeDenom, white, whiteValue !== 0 ? 1 / whiteValue : 0];
}

/** The CS2 tone curve of one linear channel, as the shader computes it (before sRGB encoding). */
export function cs2Tonemap(x, tonemap = CS2_DEFAULT_TONEMAP, exposure = 1) {
  const [, , , , , , white, whiteScale] = tonemapUniforms(tonemap);
  const c = Math.min(CS2_PRE_TONEMAP_SCALE * exposure * 2 ** tonemap.exposureBias * x, white);
  return uncharted(c, tonemap) * whiteScale;
}

/** Linear 0-1 to sRGB 0-1. */
export function linearToSrgb(value) {
  const c = Math.min(Math.max(value, 0), 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

/** The decoded colour-correction LUT of an environment layer: { size, rgb: Uint8Array } or undefined. */
export function environmentLut(environment, decodeBase64) {
  const lut = environment?.postProcessing?.lut;
  if (!lut || !Number.isInteger(lut.size) || lut.size < 2 || lut.size > 64 || typeof lut.rgb !== 'string') return undefined;
  const rgb = decodeBase64(lut.rgb);
  return rgb?.length === lut.size ** 3 * 3 ? { size: lut.size, rgb } : undefined;
}

/** Looks up one sRGB colour (0-1) in an N³ RGB8 LUT with trilinear filtering, as ApplyColorCorrection samples it. */
export function applyLut([r, g, b], { size, rgb }) {
  const coords = [r, g, b].map(value => Math.min(Math.max(value, 0), 1) * (size - 1));
  const base = coords.map(Math.floor).map(value => Math.min(value, size - 2));
  const f = coords.map((value, i) => value - base[i]);
  const out = [0, 0, 0];
  for (let corner = 0; corner < 8; corner++) {
    const o = [corner & 1, (corner >> 1) & 1, (corner >> 2) & 1];
    const weight = o.reduce((w, bit, i) => w * (bit ? f[i] : 1 - f[i]), 1);
    const index = ((base[2] + o[2]) * size * size + (base[1] + o[1]) * size + (base[0] + o[0])) * 3;
    for (let channel = 0; channel < 3; channel++) out[channel] += weight * rgb[index + channel] / 255;
  }
  return out;
}

// The CS2-fidelity baked-lighting layers (bake-lightmap.py --layers, install-baked-lighting.py): a native-size sun
// shadow and an RGBM irradiance atlas, both gutter-filled. Packs without them keep baked-irradiance.png.
export const CS_BAKED_LIGHTING_SCHEMA = 'strafe-cs-baked-lighting-1';
export const CS_BAKED_LIGHTING_DIR = 'source-baked-lighting';
export const CS_BAKED_LIGHTING_FILE = 'baked-lighting.json';
export const CS_SUN_SHADOW_FILE = 'baked-sun-shadow.png';
export const CS_IRRADIANCE_RGBM_FILE = 'baked-irradiance-rgbm.png';
export const CS_BAKED_LIGHTING_LIMITS = Object.freeze({ descriptor: 64 * 1024, shadow: 64 * 1024 ** 2, irradiance: 48 * 1024 ** 2,
  shadowSize: 8192, irradianceSize: 4096 });

const positiveSize = value => Number.isInteger(value) && value >= 1 && value <= 16384;

/**
 * Checks a baked-lighting descriptor against the map and scene it is loaded for. Returns { shadow, irradiance } with the
 * entries that are usable (either may be missing), or undefined when the descriptor is not for this scene.
 */
export function validateBakedLighting(data, codename, sceneSha256) {
  if (!data || typeof data !== 'object' || data.schema !== CS_BAKED_LIGHTING_SCHEMA) return undefined;
  if (codename && data.codename !== codename) return undefined;
  if (sceneSha256 && data.scene !== sceneSha256) return undefined;
  const result = {};
  const shadow = data.shadow;
  if (shadow?.file === `${CS_BAKED_LIGHTING_DIR}/${CS_SUN_SHADOW_FILE}` && positiveSize(shadow.width) &&
      shadow.width <= CS_BAKED_LIGHTING_LIMITS.shadowSize && Number.isInteger(shadow.channel) && shadow.convention === 'occlusion') {
    const sourceWidth = positiveSize(shadow.sourceWidth) ? shadow.sourceWidth : shadow.width;
    result.shadow = { width: shadow.width, sourceWidth };
  }
  const irradiance = data.irradiance;
  if (irradiance?.file === `${CS_BAKED_LIGHTING_DIR}/${CS_IRRADIANCE_RGBM_FILE}` && irradiance.encoding === 'rgbm' &&
      Number.isFinite(irradiance.range) && irradiance.range > 0 && positiveSize(irradiance.width) &&
      irradiance.width <= CS_BAKED_LIGHTING_LIMITS.irradianceSize) {
    result.irradiance = { width: irradiance.width, range: irradiance.range };
  }
  return result.shadow || result.irradiance ? result : undefined;
}

// CS2's stationary lights (tools/cs2/install-stationary-lights.py): light_barn and light_omni2 entities with directlight 3,
// which CS2 lights live and only bakes the shadow of (a channel of direct_light_shadows). Each light is the shader's
// constants as CS_STATIONARY_PARAMS vec4s in Source units; the shadows are direct_light_shadows (RGBA, 1 = blocked).
export const CS_STATIONARY_SCHEMA = 'strafe-cs-stationary-lights-1';
export const CS_STATIONARY_FILE = 'stationary-lights.json';
export const CS_STATIONARY_SHADOWS_FILE = 'stationary-shadows.png';
export const CS_STATIONARY_COOKIES_FILE = 'stationary-cookies.png';
export const CS_STATIONARY_PARAMS = 15;
export const CS_STATIONARY_LIMITS = Object.freeze({ descriptor: 256 * 1024, shadows: 32 * 1024 ** 2, cookies: 4 * 1024 ** 2,
  lights: 64, shadowSize: 4096, cookieTiles: 16 });

/**
 * Checks a stationary-lights descriptor against the map and scene it is loaded for. Returns { lights, shadows, cookies }
 * (lights: { channel, cookie, params: 56 floats }, cookies: { tiles } or null), or undefined when it is not usable.
 */
export function validateStationaryLights(data, codename, sceneSha256) {
  if (!data || typeof data !== 'object' || data.schema !== CS_STATIONARY_SCHEMA) return undefined;
  if (codename && data.codename !== codename) return undefined;
  if (sceneSha256 && data.scene !== sceneSha256) return undefined;
  const shadows = data.shadows;
  if (shadows?.file !== `${CS_BAKED_LIGHTING_DIR}/${CS_STATIONARY_SHADOWS_FILE}` || shadows.convention !== 'occlusion' ||
      !positiveSize(shadows.width) || shadows.width > CS_STATIONARY_LIMITS.shadowSize) return undefined;
  const cookies = data.cookies;
  const tiles = cookies?.file === `${CS_BAKED_LIGHTING_DIR}/${CS_STATIONARY_COOKIES_FILE}` && Number.isInteger(cookies.tiles) &&
    cookies.tiles >= 1 && cookies.tiles <= CS_STATIONARY_LIMITS.cookieTiles ? cookies.tiles : 0;
  if (!Array.isArray(data.lights) || data.lights.length > CS_STATIONARY_LIMITS.lights) return undefined;
  const lights = [];
  for (const light of data.lights) {
    const params = light?.params;
    if (!Array.isArray(params) || params.length !== CS_STATIONARY_PARAMS * 4 || !params.every(Number.isFinite)) continue;
    if (!Number.isInteger(light.channel) || light.channel < 0 || light.channel > 3) continue;
    const values = params.slice();
    // A cookie tile the atlas does not have (or no atlas at all) falls back to the soft edge.
    const cookie = values[5 * 4 + 3];
    if (!(Number.isInteger(cookie) && cookie >= 1 && cookie <= tiles)) values[5 * 4 + 3] = 0;
    lights.push({ channel: light.channel, cookie: values[5 * 4 + 3], params: values });
  }
  if (!lights.length) return undefined;
  return { lights, shadows: { width: shadows.width }, cookies: tiles ? { tiles } : null };
}

/** The lights' constants as the rows of a CS_STATIONARY_PARAMS-wide RGBA float texture, one row per light. */
export function stationaryLightTexels(lights) {
  const texels = new Float32Array(lights.length * CS_STATIONARY_PARAMS * 4);
  lights.forEach((light, row) => texels.set(light.params, row * CS_STATIONARY_PARAMS * 4));
  return texels;
}

// How far past its bounding sphere a light is still listed, in Source units. The shader finds its cell and tests the
// sphere in 32-bit floats, which can put a point on the sphere's edge a fraction of a unit outside the CPU's cell or
// sphere; 1 unit (2.5 cm) is thousands of times that error, so a light the loop would accept is never left out.
const STATIONARY_GRID_MARGIN = 1;

/**
 * The light list of the stationary-light loop: a grid over Source x/y (the scene's z/x) with a 64-bit mask per cell
 * (`masks`, two uint32 per cell, light i in word i >> 5, bit i & 31) of the lights whose bounding sphere (param 14:
 * centre, radius squared) reaches the cell's column. A point in a cell can only pass the loop's sphere test for the
 * lights in that cell's mask, and a point outside the grid for none. Cells are `cellMetres` wide, larger when the
 * lights spread over more than `maxCells` of them. The shader finds a point's cell as floor((p.xy - origin) * scale).
 */
export function stationaryLightGrid(lights, { cellMetres = 2, maxCells = 256 } = {}) {
  if (lights.length > CS_STATIONARY_LIMITS.lights) throw new RangeError(`At most ${CS_STATIONARY_LIMITS.lights} stationary lights fit the grid.`);
  // A sphere with a negative radius squared fails the loop's test everywhere, so it is never listed.
  const spheres = lights.map(({ params }, index) => ({ index, x: params[56], y: params[57], w: params[59] }))
    .filter(sphere => sphere.w >= 0)
    .map(sphere => ({ ...sphere, r: Math.sqrt(sphere.w) + STATIONARY_GRID_MARGIN }));
  if (!spheres.length) return { width: 1, height: 1, origin: [0, 0], cellSize: 1, scale: 1, masks: new Uint32Array(2) };
  const minX = Math.min(...spheres.map(s => s.x - s.r)), maxX = Math.max(...spheres.map(s => s.x + s.r));
  const minY = Math.min(...spheres.map(s => s.y - s.r)), maxY = Math.max(...spheres.map(s => s.y + s.r));
  const cellSize = Math.max(cellMetres / 0.0254, (maxX - minX) / maxCells, (maxY - minY) / maxCells);
  const width = Math.max(1, Math.ceil((maxX - minX) / cellSize));
  const height = Math.max(1, Math.ceil((maxY - minY) / cellSize));
  const masks = new Uint32Array(width * height * 2);
  for (const { index, x, y, r } of spheres) {
    const bit = 2 ** (index & 31) >>> 0;
    const word = index >> 5;
    const firstX = Math.max(0, Math.floor((x - r - minX) / cellSize)), lastX = Math.min(width - 1, Math.floor((x + r - minX) / cellSize));
    const firstY = Math.max(0, Math.floor((y - r - minY) / cellSize)), lastY = Math.min(height - 1, Math.floor((y + r - minY) / cellSize));
    for (let cy = firstY; cy <= lastY; cy++) {
      const low = minY + cy * cellSize;
      const dy = Math.max(low - y, 0, y - low - cellSize);
      for (let cx = firstX; cx <= lastX; cx++) {
        const left = minX + cx * cellSize;
        const dx = Math.max(left - x, 0, x - left - cellSize);
        if (dx * dx + dy * dy <= r * r) masks[(cy * width + cx) * 2 + word] |= bit;
      }
    }
  }
  return { width, height, origin: [minX, minY], cellSize, scale: 1 / cellSize, masks };
}

/**
 * How CS2 filters the baked sun shadow (VRF lighting.slang SampleLightmapShadows, lighting_profile.slang): the cubic
 * B-spline only when its atlas is wider than 4096, else one bilinear tap. `shift` is where the B-spline's taps sit
 * relative to the textbook positions, in texels of the stored atlas (VRF: one texel lower on CS2's atlas).
 */
export function sunShadowFilter({ width, sourceWidth }, vrfShift = -1) {
  const bicubic = sourceWidth > 4096;
  return { bicubic, shift: bicubic ? vrfShift * width / sourceWidth : 0 };
}

/** The cubic B-spline weights of a texel fraction, as SampleLightmapShadowsBicubic computes them. */
export function bsplineWeights(f) {
  const f2 = f * f;
  const f3 = f2 * f;
  return [(-f3 + 3 * f2 - 3 * f + 1) / 6, (3 * f3 - 6 * f2 + 4) / 6, (-3 * f3 + 3 * f2 + 3 * f + 1) / 6, f3 / 6];
}

import * as THREE from 'three';
import { SKY_PRESETS } from './custom-sky.mjs';
import { EXTRA_COLORS, EXTRA_FIELDS, EXTRA_PRESETS, LOOK_CHOICES, pictureStyleIsNeutral } from './look-extra.mjs';
import { lensFocus } from './look-focus.mjs';

// Scene and grade settings for the replay editor. Every field is a plain number or hex color so a
// look can be saved with a take, in settings, and copied between maps.
export const LOOK_FIELDS = Object.freeze({
  sun: { min: 0, max: 2, step: 0.01, value: 1, label: 'Sun brightness' },
  ambient: { min: 0, max: 2, step: 0.01, value: 1, label: 'Ambient light' },
  sky: { min: 0, max: 2, step: 0.01, value: 1, label: 'Sky brightness' },
  exposure: { min: 0.2, max: 2.5, step: 0.01, value: 1, label: 'Exposure' },
  // Where the sun sits once it is placed (sunPlace 'placed'): degrees around the vertical axis (custom-sky.mjs convention)
  // and above the horizon. While sunPlace is 'map' the map's own sun is used and these two wait.
  sunAzimuth: { min: -180, max: 180, step: 1, value: 0, label: 'Sun direction', unit: '°', wrap: true },
  sunElevation: { min: -10, max: 90, step: 0.5, value: 45, label: 'Sun height', unit: '°' },
  // Shadow-map softness; 0.25 keeps the map's own.
  sunSoftness: { min: 0, max: 1, step: 0.01, value: 0.25, label: 'Shadow softness' },
  fog: { min: 0, max: 1, step: 0.01, value: 0, label: 'Fog' },
  // Screen-space atmosphere (world-fx.mjs), drawn on the world before the viewmodel. Height fog thickens below fogHeight
  // (world metres) and thins above it at fogFalloff.
  heightFog: { min: 0, max: 1, step: 0.01, value: 0, label: 'Ground fog' },
  fogHeight: { min: -100, max: 400, step: 0.5, value: 0, label: 'Ground fog height', unit: 'm' },
  fogFalloff: { min: 0, max: 1, step: 0.01, value: 0.35, label: 'Ground fog falloff' },
  shafts: { min: 0, max: 1, step: 0.01, value: 0, label: 'Light shafts' },
  ao: { min: 0, max: 1, step: 0.01, value: 0, label: 'Ambient occlusion' },
  aoRadius: { min: 0.1, max: 3, step: 0.05, value: 0.8, label: 'AO radius', unit: 'm' },
  // Screen-space ray-traced reflections (ssr.mjs): glossy floors, soaked ground and standing puddles.
  reflections: { min: 0, max: 1, step: 0.01, value: 0, label: 'Floor reflections' },
  wetness: { min: 0, max: 1, step: 0.01, value: 0, label: 'Wet ground' },
  puddles: { min: 0, max: 1, step: 0.01, value: 0, label: 'Puddles' },
  rain: { min: 0, max: 1, step: 0.01, value: 0, label: 'Rain' },
  snow: { min: 0, max: 1, step: 0.01, value: 0, label: 'Snow' },
  // Sunlit dust drifting around the camera, and lightning flashes (how often) on the take's clock (weather.mjs).
  dust: { min: 0, max: 1, step: 0.01, value: 0, label: 'Dust' },
  lightning: { min: 0, max: 1, step: 0.01, value: 0, label: 'Lightning' },
  saturation: { min: 0, max: 2, step: 0.01, value: 1, label: 'Saturation' },
  contrast: { min: 0.5, max: 1.6, step: 0.01, value: 1, label: 'Contrast' },
  temperature: { min: -1, max: 1, step: 0.01, value: 0, label: 'Temperature' },
  tint: { min: -1, max: 1, step: 0.01, value: 0, label: 'Tint' },
  vignette: { min: 0, max: 1, step: 0.01, value: 0, label: 'Vignette' },
  grain: { min: 0, max: 1, step: 0.01, value: 0, label: 'Film grain' },
  sharpen: { min: 0, max: 1, step: 0.01, value: 0, label: 'Sharpen' },
  bloom: { min: 0, max: 1, step: 0.01, value: 0, label: 'Bloom' },
  bloomSize: { min: 0, max: 1, step: 0.01, value: 0.5, label: 'Bloom size' },
  halation: { min: 0, max: 1, step: 0.01, value: 0, label: 'Halation' },
  flare: { min: 0, max: 1, step: 0.01, value: 0, label: 'Lens flare' },
  streak: { min: 0, max: 1, step: 0.01, value: 0, label: 'Anamorphic flare' },
  chromatic: { min: 0, max: 1, step: 0.01, value: 0, label: 'Chromatic aberration' },
  distortion: { min: -1, max: 1, step: 0.01, value: 0, label: 'Lens distortion' },
  grainSize: { min: 0.5, max: 3, step: 0.05, value: 1, label: 'Grain size' },
  grainColor: { min: 0, max: 1, step: 0.01, value: 0, label: 'Grain colour' },
  dof: { min: 0, max: 1, step: 0.01, value: 0, own: true, label: 'Depth of field' },
  // Meters to the focus plane; 0 focuses on the centre of the frame. `own` fields have their control in a panel (look-tools.mjs).
  focus: { min: 0, max: 200, step: 0.25, value: 0, own: true, label: 'Focus distance', unit: 'm' },
  ...EXTRA_FIELDS,
});
export const LOOK_COLORS = Object.freeze({ fogColor: '#9ba8b5', sunColor: '#ffffff', ambientColor: '#ffffff', ...EXTRA_COLORS });
export const LETTERBOX_RATIOS = Object.freeze([0, 1.85, 2, 2.39]);

export const DEFAULT_LOOK = Object.freeze({
  preset: 'default',
  ...Object.fromEntries(Object.entries(LOOK_FIELDS).map(([name, field]) => [name, field.value])),
  ...LOOK_COLORS,
  letterbox: 0,
  // 'map' keeps the map's own sky; any other id is one of custom-sky.mjs's SKY_PRESETS.
  skybox: 'map',
  // 'map' lights the map with its own sun; 'placed' moves it to sunAzimuth / sunElevation (sun-placement.mjs).
  sunPlace: 'map',
  ...Object.fromEntries(Object.entries(LOOK_CHOICES).map(([name, field]) => [name, field.value])),
});
export const SUN_PLACES = Object.freeze(['map', 'placed']);

export const LOOK_PRESETS = Object.freeze({
  default: { name: 'Map default' },
  night: { name: 'Night', sun: 0.06, ambient: 0.46, sky: 0.08, exposure: 1.25, fog: 0.22, fogColor: '#0b1320',
    sunColor: '#9db7ff', ambientColor: '#a6bbe8', saturation: 0.72, contrast: 1.12, temperature: -0.42, vignette: 0.4, bloom: 0.35,
    skybox: 'night' },
  dusk: { name: 'Dusk', sun: 0.62, ambient: 0.72, sky: 0.68, fog: 0.24, fogColor: '#c8875c', sunColor: '#ffad6b', ambientColor: '#e2d2d6',
    saturation: 1.08, contrast: 1.06, temperature: 0.38, tint: 0.06, vignette: 0.28, bloom: 0.25, skybox: 'sunset' },
  overcast: { name: 'Overcast', sun: 0.22, ambient: 1.12, sky: 0.82, fog: 0.3, fogColor: '#a9b2ba', ambientColor: '#e6edf5',
    saturation: 0.82, contrast: 0.96, temperature: -0.1, skybox: 'overcast' },
  storm: { name: 'Rainstorm', sun: 0.16, ambient: 0.62, sky: 0.45, exposure: 1.1, fog: 0.36, fogColor: '#5d6a78', sunColor: '#c9d6ff',
    ambientColor: '#c4cedb', saturation: 0.78, contrast: 1.08, temperature: -0.22, vignette: 0.3, rain: 0.85, skybox: 'storm',
    wetness: 0.85, puddles: 0.45, lightning: 0.3 },
  snowfall: { name: 'Snowfall', sun: 0.42, ambient: 1.08, sky: 0.86, fog: 0.4, fogColor: '#c9d2dc', ambientColor: '#e8eef6',
    saturation: 0.8, contrast: 0.98, temperature: -0.28, snow: 0.7, skybox: 'overcast' },
  fog: { name: 'Heavy fog', sun: 0.55, ambient: 1.05, sky: 0.9, fog: 0.82, fogColor: '#b7c0c8', saturation: 0.86, contrast: 0.94 },
  cinematic: { name: 'Cinematic', contrast: 1.12, saturation: 0.94, temperature: 0.06, vignette: 0.32, grain: 0.14,
    bloom: 0.2, letterbox: 2.39, dof: 0.25 },
  vivid: { name: 'Vivid', saturation: 1.34, contrast: 1.1, sharpen: 0.35, bloom: 0.12 },
  csgo: { name: 'CS:GO classic', saturation: 1.12, contrast: 1.08, temperature: 0.08, sharpen: 0.2 },
  noir: { name: 'Noir', saturation: 0, contrast: 1.32, vignette: 0.55, grain: 0.3, exposure: 0.95 },
  golden: { name: 'Golden hour', sun: 0.92, ambient: 0.86, sunColor: '#ffc98a', ambientColor: '#f1dccb', fogColor: '#e2b88a', fog: 0.12,
    saturation: 1.1, contrast: 1.05, temperature: 0.3, bloom: 0.22, skybox: 'golden' },
  aurora: { name: 'Aurora night', sun: 0.05, ambient: 0.5, sky: 1, exposure: 1.3, fogColor: '#08141c', fog: 0.15,
    sunColor: '#9fe8d0', ambientColor: '#9fc8d8', saturation: 0.9, contrast: 1.1, temperature: -0.3, vignette: 0.35, bloom: 0.3,
    skybox: 'aurora' },
  toxic: { name: 'Toxic', sun: 0.8, ambient: 0.9, sunColor: '#e4ff9a', ambientColor: '#cfe8b0', fogColor: '#7fae55', fog: 0.28,
    saturation: 1.05, contrast: 1.08, tint: -0.2, skybox: 'toxic' },
  neon: { name: 'Neon dusk', sun: 0.55, ambient: 0.75, sunColor: '#ffb06a', ambientColor: '#e0b6e8', fogColor: '#8a3a8c', fog: 0.2,
    saturation: 1.2, contrast: 1.1, temperature: 0.1, tint: 0.25, bloom: 0.35, vignette: 0.3, skybox: 'neon' },
  ...EXTRA_PRESETS,
});

const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
/** A value of a field that goes round (an angle), brought into its range: 190° is -170°. */
export function wrapField(value, field) {
  const span = field.max - field.min;
  const wrapped = ((value - field.min) % span + span) % span + field.min;
  // The top of the range is the same angle as the bottom; keep the top, as the slider shows it.
  return wrapped === field.min && value !== field.min ? field.max : wrapped;
}

export function normalizeLook(look) {
  const result = { ...DEFAULT_LOOK };
  if (!look || typeof look !== 'object') return result;
  for (const [name, field] of Object.entries(LOOK_FIELDS)) {
    if (Number.isFinite(look[name])) result[name] = field.wrap ? wrapField(look[name], field) : clamp(look[name], field.min, field.max);
  }
  for (const name of Object.keys(LOOK_COLORS)) if (HEX.test(look[name] ?? '')) result[name] = look[name].toLowerCase();
  if (LETTERBOX_RATIOS.includes(look.letterbox)) result.letterbox = look.letterbox;
  if (typeof look.skybox === 'string' && Object.hasOwn(SKY_PRESETS, look.skybox)) result.skybox = look.skybox;
  if (SUN_PLACES.includes(look.sunPlace)) result.sunPlace = look.sunPlace;
  for (const [name, field] of Object.entries(LOOK_CHOICES)) if (look[name] !== undefined) result[name] = field.clean(look[name]) ?? field.value;
  if (typeof look.preset === 'string' && (Object.hasOwn(LOOK_PRESETS, look.preset) || look.preset === 'custom' || /^user:[a-z0-9-]{1,40}$/.test(look.preset))) {
    result.preset = look.preset;
  }
  return result;
}

export function lookForPreset(id) {
  const preset = LOOK_PRESETS[id];
  if (!preset) return normalizeLook(DEFAULT_LOOK);
  const { name: _name, ...values } = preset;
  return normalizeLook({ ...DEFAULT_LOOK, ...values, preset: id });
}

/** True when the scene needs no lighting change for this look. */
export function sceneLookIsNeutral(look) {
  return look.sun === 1 && look.ambient === 1 && look.sky === 1 && look.fog === 0 && look.sunColor === '#ffffff' &&
    look.ambientColor === '#ffffff' && look.sunPlace !== 'placed';
}

/** True when the frame needs no screen-space grade pass. */
export function gradeIsNeutral(look) {
  return look.saturation === 1 && look.contrast === 1 && look.temperature === 0 && look.tint === 0 &&
    look.vignette === 0 && look.grain === 0 && look.sharpen === 0 && look.bloom === 0 && look.chromatic === 0 && !look.letterbox &&
    look.halation === 0 && look.flare === 0 && look.streak === 0 && look.distortion === 0 && !(look.lightning > 0) && pictureStyleIsNeutral(look);
}

/** True when the world needs no screen-space pass: no atmosphere (world-fx.mjs) and no reflections (ssr.mjs). */
export function worldFxIsNeutral(look) {
  return !(look.heightFog > 0) && !(look.shafts > 0) && !(look.ao > 0) &&
    !(look.reflections > 0) && !(look.wetness > 0) && !(look.puddles > 0);
}

/** Linear fog distances for a 0-1 fog amount, in scene meters. */
export function fogRange(amount) {
  const thin = 1 - clamp(amount, 0, 1);
  const near = 0.5 + thin * 30;
  return { near, far: near + 6 + thin * thin * 380 };
}

const lookBase = new WeakMap();

function baseFor(scene) {
  let base = lookBase.get(scene);
  if (base) return base;
  base = { lights: [], lightmaps: [], skyUniforms: [], skyColors: [], background: null, fog: scene.fog };
  if (scene.fog?.isFog) base.fogValues = { color: scene.fog.color.clone(), near: scene.fog.near, far: scene.fog.far };
  if (scene.background?.isColor) base.background = scene.background.clone();
  scene.traverse(node => {
    if (node.isDirectionalLight || node.isSpotLight || node.isPointLight) {
      base.lights.push({ light: node, kind: 'sun', intensity: node.intensity, color: node.color.clone() });
    } else if (node.isHemisphereLight || node.isAmbientLight) {
      base.lights.push({ light: node, kind: 'ambient', intensity: node.intensity, color: node.color.clone(),
        groundColor: node.groundColor?.clone() });
    } else if (node.userData.worldLight) {
      // The probe light of a batched map's props (map-native-light.mjs).
      base.probeLight = node.userData.worldLight.ambient;
    }
    if (!node.material) return;
    const sky = node.renderOrder <= -1000 || /sky/i.test(node.name) || /sky/i.test(node.parent?.name ?? '');
    for (const material of [node.material].flat()) {
      if (material.lightMap && Number.isFinite(material.lightMapIntensity)) {
        // Baked CS2 lighting carries a tint uniform (see bakeLighting in local-scene.mjs).
        const tint = material.userData.bakedTint?.isColor ? material.userData.bakedTint : undefined;
        base.lightmaps.push({ material, intensity: material.lightMapIntensity, tint, tintBase: tint?.clone() });
      }
      const uniforms = material.uniforms;
      if (uniforms?.horizonColor?.value?.isColor && uniforms?.zenithColor?.value?.isColor) {
        base.skyUniforms.push({ uniforms, horizon: uniforms.horizonColor.value.clone(), zenith: uniforms.zenithColor.value.clone(),
          sun: uniforms.sunColor?.value?.clone() });
      } else if (sky && material.color?.isColor) {
        base.skyColors.push({ material, color: material.color.clone() });
      }
    }
  });
  lookBase.set(scene, base);
  return base;
}

/**
 * Applies the lighting part of a look to a map scene. The first call records the map's own values so
 * the default look restores the scene exactly. Returns true when anything changed.
 */
export function applySceneLook(scene, look) {
  if (!scene) return false;
  const neutral = sceneLookIsNeutral(look);
  const known = lookBase.get(scene);
  if (!known && neutral) return false;
  const base = baseFor(scene);
  const sunColor = new THREE.Color(look.sunColor);
  const ambientColor = new THREE.Color(look.ambientColor);
  const fogColor = new THREE.Color(look.fogColor);
  for (const row of base.lights) {
    if (row.kind === 'sun') {
      row.light.intensity = row.intensity * look.sun;
      row.light.color.copy(row.color).multiply(sunColor);
    } else {
      row.light.intensity = row.intensity * look.ambient;
      row.light.color.copy(row.color).multiply(ambientColor);
      row.light.groundColor?.copy(row.groundColor).multiply(ambientColor);
    }
  }
  base.probeLight?.value.copy(ambientColor).multiplyScalar(look.ambient);
  // The daylight in and on the glass of a CS:GO map (cs-windows.mjs).
  scene.userData.windowTint?.copy(ambientColor).multiplyScalar(look.ambient);
  // Baked lightmaps hold both sun and bounce light.
  const baked = look.sun * 0.55 + look.ambient * 0.45;
  for (const row of base.lightmaps) {
    row.material.lightMapIntensity = row.intensity * baked;
    // The atlas holds sky and bounce light, which take the ambient color.
    row.tint?.copy(row.tintBase).multiply(ambientColor);
  }
  const skyFog = look.fog * 0.85;
  for (const row of base.skyUniforms) {
    row.uniforms.horizonColor.value.copy(row.horizon).multiplyScalar(look.sky).lerp(fogColor, skyFog);
    row.uniforms.zenithColor.value.copy(row.zenith).multiplyScalar(look.sky).lerp(fogColor, skyFog * 0.8);
    row.uniforms.sunColor?.value.copy(row.sun).multiply(sunColor).multiplyScalar(Math.min(1, look.sun + 0.1));
  }
  for (const row of base.skyColors) row.material.color.copy(row.color).multiplyScalar(look.sky).lerp(fogColor, skyFog);
  if (base.background) {
    if (!scene.background?.isColor) scene.background = base.background.clone();
    scene.background.copy(base.background).multiplyScalar(look.sky).lerp(fogColor, skyFog);
  }
  if (look.fog > 0) {
    const { near, far } = fogRange(look.fog);
    // Keep the map's Fog object where there is one: replacing it would recompile every map material.
    if (base.fog?.isFog) {
      scene.fog = base.fog;
      scene.fog.color.copy(fogColor);
      // Never thin out a map's own haze.
      scene.fog.near = Math.min(near, base.fogValues.near);
      scene.fog.far = Math.min(far, base.fogValues.far);
    } else {
      if (!scene.fog?.isFog || scene.fog === base.fog) scene.fog = new THREE.Fog(fogColor, near, far);
      scene.fog.color.copy(fogColor);
      scene.fog.near = near;
      scene.fog.far = far;
    }
  } else if (base.fog?.isFog) {
    scene.fog = base.fog;
    scene.fog.color.copy(base.fogValues.color).multiplyScalar(Math.max(look.sky, 0.05));
    scene.fog.near = base.fogValues.near;
    scene.fog.far = base.fogValues.far;
  } else scene.fog = base.fog ?? null;
  return true;
}

const vertexShader = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const fragmentShader = `
  #ifdef USE_CS_LUT
  precision highp sampler3D;
  uniform sampler3D lut;
  uniform float lutSize;
  #endif
  uniform sampler2D image;
  uniform vec2 resolution;
  uniform float saturation, contrast, temperature, tint, vignette, grain, sharpen, bloom, chromatic, letterbox, time;
  varying vec2 screenUv;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  vec3 sampleImage(vec2 uv) {
    vec3 c = texture2D(image, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
    #ifdef USE_CS_LUT
    vec3 coords = clamp(c, 0.0, 1.0) * ((lutSize - 1.0) / lutSize) + 0.5 / lutSize;
    c = texture(lut, coords).rgb + (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    #endif
    return c;
  }

  void main() {
    vec2 uv = screenUv;
    vec2 texel = 1.0 / resolution;
    vec3 color;
    if (chromatic > 0.0) {
      vec2 offset = (uv - 0.5) * chromatic * 0.012;
      color = vec3(sampleImage(uv + offset).r, sampleImage(uv).g, sampleImage(uv - offset).b);
    } else color = sampleImage(uv);
    if (sharpen > 0.0 || bloom > 0.0) {
      vec3 near = (sampleImage(uv + vec2(texel.x, 0.0)) + sampleImage(uv - vec2(texel.x, 0.0)) +
        sampleImage(uv + vec2(0.0, texel.y)) + sampleImage(uv - vec2(0.0, texel.y))) * 0.25;
      color += (color - near) * sharpen * 1.6;
      if (bloom > 0.0) {
        vec3 glow = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          float angle = float(i) * 0.7853982;
          vec2 direction = vec2(cos(angle), sin(angle)) * texel;
          glow += max(sampleImage(uv + direction * 6.0) - 0.62, 0.0);
          glow += max(sampleImage(uv + direction * 14.0) - 0.62, 0.0) * 0.6;
        }
        color += glow * bloom * 0.22;
      }
    }
    color *= vec3(1.0 + temperature * 0.11 + tint * 0.04, 1.0 - tint * 0.07, 1.0 - temperature * 0.13 + tint * 0.04);
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = mix(vec3(luma), color, saturation);
    color = (color - 0.45) * contrast + 0.45;
    if (vignette > 0.0) {
      vec2 centered = (uv - 0.5) * vec2(resolution.x / resolution.y, 1.0);
      float edge = length(centered) / length(vec2(resolution.x / resolution.y, 1.0) * 0.5);
      color *= 1.0 - vignette * 0.75 * smoothstep(0.32, 1.05, edge);
    }
    if (grain > 0.0) color += (hash(uv * resolution + fract(time * 13.37) * 97.0) - 0.5) * grain * 0.11;
    if (letterbox > 0.0) {
      float aspect = resolution.x / resolution.y;
      float visible = min(1.0, aspect / letterbox);
      float bar = (1.0 - visible) * 0.5;
      if (uv.y < bar || uv.y > 1.0 - bar) color = vec3(0.0);
    }
    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }`;

/** A full-frame grade applied after the world, viewmodel and scope have drawn. */
export function createGradePass(csLut = null) {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const uniforms = {
    image: { value: null }, resolution: { value: new THREE.Vector2(1, 1) }, time: { value: 0 },
    saturation: { value: 1 }, contrast: { value: 1 }, temperature: { value: 0 }, tint: { value: 0 },
    vignette: { value: 0 }, grain: { value: 0 }, sharpen: { value: 0 }, bloom: { value: 0 }, chromatic: { value: 0 },
    letterbox: { value: 0 },
  };
  if (csLut) {
    uniforms.lut = { value: csLut };
    uniforms.lutSize = { value: csLut.image.width };
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    defines: csLut ? { USE_CS_LUT: 1 } : undefined,
    vertexShader, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  let texture;

  function render(renderer, look, time = 0) {
    if (!renderer.copyFramebufferToTexture || renderer.getRenderTarget()) return false;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (!texture || texture.image.width !== size.x || texture.image.height !== size.y) {
      texture?.dispose();
      texture = new THREE.FramebufferTexture(size.x, size.y);
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      material.uniforms.image.value = texture;
    }
    renderer.copyFramebufferToTexture(texture);
    const uniforms = material.uniforms;
    uniforms.resolution.value.copy(size);
    uniforms.time.value = time;
    for (const name of ['saturation', 'contrast', 'temperature', 'tint', 'vignette', 'grain', 'sharpen', 'bloom', 'chromatic', 'letterbox']) {
      uniforms[name].value = look[name];
    }
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try { renderer.render(scene, camera); } finally { renderer.autoClear = autoClear; }
    return true;
  }

  return { render, dispose() {
    texture?.dispose();
    quad.geometry.dispose();
    material.dispose();
  } };
}

const blurLooks = new WeakMap();
/**
 * The look to draw with while the camera motion blur is `blur` (0 is off). Depth of field takes over the world pass and
 * leaves no room for the blur, so with both on the blur used to vanish: Cinematic and any look with depth of field made the
 * Motion blur slider do nothing, in the preview and in renders. Blur wins and the depth of field waits. The same look comes
 * back for the same input, so callers can compare them by identity.
 */
export function lookForMotionBlur(look, blur) {
  // Focus of the newer kind is drawn before the blur gathers (view.mjs), so the two go together.
  if (!(blur > 0) || !(look.dof > 0) || lensFocus(look)) return look;
  let derived = blurLooks.get(look);
  if (!derived) blurLooks.set(look, derived = { ...look, dof: 0 });
  return derived;
}

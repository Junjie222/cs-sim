import * as THREE from 'three';

// Procedural skies for the replay editor's World page. Each one is a gradient, a sun (or moon) with its glow,
// drifting clouds and, at night, stars or an aurora, all drawn in one shader on a sphere behind the map. Colours are
// sRGB hex; angles are degrees (sun elevation above the horizon, azimuth around the map's vertical axis).
const SKY = {
  zenith: '#2f6fc0', horizon: '#a9cbe8', ground: '#7d8186', sun: '#fff4dc', elevation: 50, azimuth: 35, sunSize: 0.6,
  glow: 0.6, haze: 0.25, clouds: 0, cloudColor: '#ffffff', cloudShade: '#a3adbb', cloudScale: 1, cloudSpeed: 0.006,
  stars: 0, aurora: 0,
};

export const SKY_PRESETS = Object.freeze({
  map: { name: 'Map sky' },
  clear: { name: 'Clear day', clouds: 0.12 },
  cumulus: { name: 'Fair-weather clouds', zenith: '#3874c2', horizon: '#b6d2ea', clouds: 0.5, cloudShade: '#94a2b6', cloudScale: 1.2 },
  cirrus: { name: 'High cirrus', zenith: '#2c68b8', horizon: '#b4cfe6', clouds: 0.5, cloudScale: 0.45, cloudShade: '#c8d4e2',
    cloudSpeed: 0.01, elevation: 62 },
  golden: { name: 'Golden hour', zenith: '#4c6ea2', horizon: '#f0b878', ground: '#5d4d42', sun: '#ffd08c', elevation: 9,
    azimuth: 210, sunSize: 0.8, glow: 1, haze: 0.45, clouds: 0.3, cloudColor: '#ffd9ac', cloudShade: '#a47462' },
  sunset: { name: 'Sunset', zenith: '#27386a', horizon: '#ff7b45', ground: '#3a2a2a', sun: '#ff9b55', elevation: 2,
    azimuth: 250, sunSize: 1, glow: 1.3, haze: 0.6, clouds: 0.42, cloudColor: '#ffa07a', cloudShade: '#55375a' },
  dawn: { name: 'Pastel dawn', zenith: '#6c7ec2', horizon: '#f6bac9', ground: '#5c5462', sun: '#ffe2d2', elevation: 4,
    azimuth: 80, sunSize: 0.8, glow: 0.9, haze: 0.5, clouds: 0.3, cloudColor: '#ffd5e2', cloudShade: '#9886b0' },
  bluehour: { name: 'Blue hour', zenith: '#0d1a3d', horizon: '#4b6090', ground: '#10141c', sun: '#8197d0', elevation: -5,
    glow: 0.7, haze: 0.4, clouds: 0.18, cloudColor: '#5d6d96', cloudShade: '#1c2440', stars: 0.35 },
  night: { name: 'Starry night', zenith: '#02040b', horizon: '#0c182c', ground: '#020306', sun: '#dfe8ff', elevation: 34,
    azimuth: 140, sunSize: 0.7, glow: 0.22, haze: 0.2, clouds: 0.1, cloudColor: '#26324a', cloudShade: '#080c16', stars: 1 },
  aurora: { name: 'Aurora', zenith: '#020611', horizon: '#0a1b2a', ground: '#020407', sun: '#000000', elevation: -20,
    glow: 0, haze: 0.2, stars: 0.8, aurora: 1 },
  bloodmoon: { name: 'Blood moon', zenith: '#11030a', horizon: '#4a1018', ground: '#0a0204', sun: '#ff5a3c', elevation: 22,
    azimuth: 300, sunSize: 1.1, glow: 0.55, haze: 0.4, clouds: 0.2, cloudColor: '#5a1820', cloudShade: '#14040a', stars: 0.5 },
  overcast: { name: 'Overcast', zenith: '#8c97a3', horizon: '#c2c8ce', ground: '#6e737a', sun: '#f3f1ea', sunSize: 0,
    glow: 0.12, haze: 0.3, clouds: 0.95, cloudColor: '#c8cdd3', cloudShade: '#7b838d', cloudScale: 0.8 },
  storm: { name: 'Thunderstorm', zenith: '#2c333e', horizon: '#5a6472', ground: '#24272c', sun: '#aab4c2', sunSize: 0,
    glow: 0.05, haze: 0.35, clouds: 1, cloudColor: '#6a737f', cloudShade: '#20252c', cloudScale: 0.9, cloudSpeed: 0.02 },
  desert: { name: 'Desert haze', zenith: '#6c9bcc', horizon: '#e7d3b1', ground: '#a88e6c', sun: '#fff1d2', elevation: 64,
    glow: 0.8, haze: 0.9, clouds: 0.05 },
  toxic: { name: 'Toxic sky', zenith: '#0f3a2a', horizon: '#9fd56b', ground: '#2a3a20', sun: '#e9ff9c', elevation: 28,
    sunSize: 1.4, glow: 0.9, haze: 0.5, clouds: 0.4, cloudColor: '#c4ee7a', cloudShade: '#2e5832' },
  neon: { name: 'Neon dusk', zenith: '#190a3a', horizon: '#ff3fa3', ground: '#1a0b24', sun: '#ffcc4d', elevation: 7,
    azimuth: 260, sunSize: 3.5, glow: 1.1, haze: 0.5, clouds: 0.22, cloudColor: '#ff7ab8', cloudShade: '#3a1458', stars: 0.25 },
});

export const SKY_IDS = Object.freeze(Object.keys(SKY_PRESETS));

const vertexShader = `
  varying vec3 skyDirection;
  void main() {
    skyDirection = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww;
  }`;

const fragmentShader = `
  uniform vec3 skyZenith, skyHorizon, skyGround, skySun, skyCloud, skyCloudShade, skyFog, skySunDirection;
  uniform float skySunSize, skyGlow, skyHaze, skyCover, skyCloudScale, skyCloudSpeed, skyStars, skyAurora;
  uniform float skyBrightness, skyFogMix, skyTime;
  varying vec3 skyDirection;

  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float sum = 0.0, amp = 0.5;
    for (int i = 0; i < 5; i++) { sum += amp * noise(p); p = p * 2.03 + vec2(17.1, 9.2); amp *= 0.5; }
    return sum;
  }

  void main() {
    vec3 d = normalize(skyDirection);
    float h = d.y;
    vec3 color = h >= 0.0
      ? mix(skyHorizon, skyZenith, pow(smoothstep(0.0, 1.0, h), 0.55))
      : mix(skyHorizon, skyGround, smoothstep(0.0, 0.22, -h));
    color = mix(color, skyHorizon * 1.08, skyHaze * exp(-abs(h) * 11.0));
    float above = smoothstep(-0.02, 0.06, h);

    if (skyStars > 0.0) {
      vec3 p = d * 230.0;
      vec3 cell = floor(p);
      float r = hash3(cell);
      float star = step(1.0 - 0.006 * skyStars, r) * smoothstep(0.42, 0.0, length(fract(p) - 0.5));
      float twinkle = 0.65 + 0.35 * sin(skyTime * 2.7 + r * 517.0);
      color += vec3(0.9, 0.94, 1.0) * star * twinkle * skyStars * smoothstep(0.02, 0.25, h) * 1.6;
    }

    if (skyAurora > 0.0 && h > 0.0) {
      vec2 p = d.xz / (h + 0.25);
      float flow = fbm(p * 0.7 + vec2(skyTime * 0.02, 0.0));
      float curtain = pow(max(0.0, sin(p.x * 1.7 + p.y * 0.6 + flow * 6.0 + skyTime * 0.08)), 4.0);
      float streaks = 0.45 + 0.9 * fbm(vec2(p.x * 9.0 + flow * 3.0, skyTime * 0.15));
      float band = smoothstep(0.06, 0.3, h) * (1.0 - smoothstep(0.55, 0.92, h));
      vec3 tint = mix(vec3(0.15, 1.0, 0.55), vec3(0.55, 0.25, 1.0), smoothstep(0.2, 0.6, h));
      color += tint * curtain * streaks * band * skyAurora * 0.7;
    }

    float sunDot = dot(d, skySunDirection);
    float sunVisible = smoothstep(-0.03, 0.02, skySunDirection.y + 0.02) ;
    color += skySun * (pow(max(sunDot, 0.0), 7.0) * 0.28 + pow(max(sunDot, 0.0), 90.0) * 0.6) * skyGlow * sunVisible;
    if (skySunSize > 0.0) {
      float radius = radians(skySunSize) * 0.5;
      float disc = smoothstep(cos(radius * 1.25), cos(radius), sunDot) * above;
      color = mix(color, skySun * 1.4, disc);
    }

    if (skyCover > 0.0) {
      vec2 uv = d.xz / (max(h, 0.0) + 0.1) * 0.55 * skyCloudScale + vec2(skyTime, skyTime * 0.37) * skyCloudSpeed;
      float n = fbm(uv);
      float coverage = smoothstep(1.02 - skyCover, 1.02 - skyCover + 0.32, n + skyCover * 0.22);
      float lit = fbm(uv + skySunDirection.xz * 0.06);
      vec3 cloud = mix(skyCloudShade, skyCloud, clamp(0.55 + (lit - n) * 4.0 + (1.0 - coverage) * 0.35, 0.0, 1.0));
      cloud += skySun * pow(max(sunDot, 0.0), 5.0) * 0.35 * (1.0 - coverage * 0.6) * sunVisible;
      color = mix(color, cloud, coverage * smoothstep(-0.01, 0.16, h) * 0.97);
    }

    color = mix(color, skyFog, skyFogMix * (1.0 - smoothstep(0.0, 0.6, h) * 0.45));
    gl_FragColor = vec4(color * skyBrightness, 1.0);
    #include <colorspace_fragment>
  }`;

const color = hex => new THREE.Color(hex);

export function skySettings(id) {
  const preset = SKY_PRESETS[id];
  return preset && id !== 'map' ? { ...SKY, ...preset } : null;
}

/** One sky sphere for a scene; `set` picks the sky, `update` moves its clouds and stars with the replay clock. */
export function createCustomSky() {
  const uniforms = {
    skyZenith: { value: new THREE.Color() }, skyHorizon: { value: new THREE.Color() }, skyGround: { value: new THREE.Color() },
    skySun: { value: new THREE.Color() }, skyCloud: { value: new THREE.Color() }, skyCloudShade: { value: new THREE.Color() },
    skyFog: { value: new THREE.Color() }, skySunDirection: { value: new THREE.Vector3(0, 1, 0) },
    skySunSize: { value: 0 }, skyGlow: { value: 0 }, skyHaze: { value: 0 }, skyCover: { value: 0 }, skyCloudScale: { value: 1 },
    skyCloudSpeed: { value: 0 }, skyStars: { value: 0 }, skyAurora: { value: 0 },
    skyBrightness: { value: 1 }, skyFogMix: { value: 0 }, skyTime: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: THREE.BackSide,
    depthWrite: false, fog: false, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), material);
  mesh.name = 'Editor sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000;
  mesh.visible = false;
  let current = 'map';

  function set(id, { brightness = 1, fog = 0, fogColor = '#9ba8b5' } = {}) {
    const sky = skySettings(id);
    current = sky ? id : 'map';
    mesh.visible = Boolean(sky);
    if (!sky) return false;
    uniforms.skyZenith.value.copy(color(sky.zenith));
    uniforms.skyHorizon.value.copy(color(sky.horizon));
    uniforms.skyGround.value.copy(color(sky.ground));
    uniforms.skySun.value.copy(color(sky.sun));
    uniforms.skyCloud.value.copy(color(sky.cloudColor));
    uniforms.skyCloudShade.value.copy(color(sky.cloudShade));
    uniforms.skyFog.value.copy(color(fogColor));
    const elevation = THREE.MathUtils.degToRad(sky.elevation), azimuth = THREE.MathUtils.degToRad(sky.azimuth);
    uniforms.skySunDirection.value.set(Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth));
    uniforms.skySunSize.value = sky.sunSize;
    uniforms.skyGlow.value = sky.glow;
    uniforms.skyHaze.value = sky.haze;
    uniforms.skyCover.value = sky.clouds;
    uniforms.skyCloudScale.value = sky.cloudScale;
    uniforms.skyCloudSpeed.value = sky.cloudSpeed;
    uniforms.skyStars.value = sky.stars;
    uniforms.skyAurora.value = sky.aurora;
    uniforms.skyBrightness.value = brightness;
    uniforms.skyFogMix.value = Math.min(1, fog) * 0.85;
    return true;
  }

  return {
    mesh,
    set,
    current: () => current,
    /** Points the sun disc and its glow along { x, y, z } (toward the sun), after `set`. */
    setSunDirection({ x, y, z }) { uniforms.skySunDirection.value.set(x, y, z).normalize(); },
    update(time) { if (mesh.visible && Number.isFinite(time)) uniforms.skyTime.value = time; },
    dispose() { mesh.geometry.dispose(); material.dispose(); },
  };
}

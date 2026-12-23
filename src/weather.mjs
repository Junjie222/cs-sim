import * as THREE from 'three';
import { screenSize } from './screen-target.mjs';

// Rain, snow, dust motes and lightning for the replay editor's looks. Drops live in a box that follows the camera and fall on
// the take's clock, entirely on the GPU, so slow motion slows the rain and frame blending averages it like
// everything else. A top-down depth map of the map around the camera keeps them out from under roofs, and keeps
// wet ground and puddles (ssr.mjs) out from under them too.

export const RAIN_DROPS = 20000;
export const SNOW_FLAKES = 26000;
export const DUST_MOTES = 6000;
// Meters around the camera that hold the drops (x, y, z).
const RAIN_BOX = [44, 26, 44];
const SNOW_BOX = [30, 18, 30];
const DUST_BOX = [14, 7, 14];
// Fall velocity in m/s, with a little wind; dust only drifts.
const RAIN_VELOCITY = [1.4, -9.5, 0.7];
const SNOW_VELOCITY = [0.35, -1.1, 0.2];
const DUST_VELOCITY = [0.05, 0.02, 0.03];
// Each rain streak covers this much of its fall, like a film camera's shutter.
const RAIN_STREAK_SECONDS = 0.032;
// The roof map covers this many meters around the camera and is redrawn when the camera strays past a
// quarter of it. Its camera sits high above, looking straight down.
export const ROOF_SPAN = 140;
const ROOF_RESOLUTION = 2048;
const ROOF_HEIGHT = 220;
const ROOF_DEPTH = 480;
// The map's casters are split over these layers, about the same number of triangles on each. A camera past an eighth
// of the span gets a fresh map drawn one layer per frame while the old one still covers it, so moving through rain
// never pays for the whole depth pass in one frame (5-15 ms on the big maps).
export const ROOF_LAYERS = Object.freeze([26, 27, 28, 29]);

/** How much rain, snow and dust a look asks for, 0 to 1 each. */
export function weatherAmounts(look) {
  const amount = value => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
  return { rain: amount(look?.rain), snow: amount(look?.snow), dust: amount(look?.dust) };
}

const slotHash = (slot, salt) => {
  const value = Math.sin(slot * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
};
// A strike's flickers: delay in seconds and strength. Each decays over LIGHTNING_DECAY seconds, over a faint afterglow.
const LIGHTNING_PULSES = [[0, 1], [0.08, 0.45], [0.19, 0.85], [0.27, 0.3]];
const LIGHTNING_DECAY = 0.045;
const LIGHTNING_GLOW = 0.35;
// At lightning 1 about one second in four has a strike.
const LIGHTNING_RATE = 0.25;

/** How bright one strike is `since` seconds after it began, about 1 at its peak. */
export function strikeAt(since) {
  if (!(since >= 0) || since > 3) return 0;
  let strike = 0.12 * Math.exp(-since / LIGHTNING_GLOW);
  for (const [delay, pulse] of LIGHTNING_PULSES) if (since >= delay) strike += pulse * Math.exp(-(since - delay) / LIGHTNING_DECAY);
  return strike;
}

/**
 * Lightning brightness at `time` seconds for a 0-1 `amount`: 0 between strikes, about 1 at a strike's peak. The strikes
 * come from the take's clock alone, so scrubbing and every render of a take flash at the same moments.
 */
export function lightningFlash(amount, time) {
  const rate = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) * LIGHTNING_RATE : 0;
  if (!(rate > 0) || !Number.isFinite(time)) return 0;
  let flash = 0;
  const slot = Math.floor(time);
  // A strike starts inside its second and flickers on for under half a second, so only this second and the last matter.
  for (let index = slot - 1; index <= slot; index++) {
    if (slotHash(index, 1) >= rate) continue;
    const since = time - (index + slotHash(index, 2) * 0.7);
    if (since < 0) continue;
    flash = Math.max(flash, strikeAt(since) * (0.45 + 0.55 * slotHash(index, 3)));
  }
  return Math.min(1.2, flash);
}

/** Drops drawn for `amount` of a system holding `capacity`: none at 0, all at 1. */
export function dropCount(amount, capacity) {
  return Math.round(capacity * Math.min(1, Math.max(0, amount)) ** 1.3);
}

/** Whether the roof map drawn around `center` still covers a camera at `position`. */
export function roofCovers(center, position, span = ROOF_SPAN) {
  return Boolean(center) && Math.abs(position.x - center.x) < span / 4 && Math.abs(position.z - center.z) < span / 4 &&
    Math.abs(position.y - center.y) < ROOF_HEIGHT / 3;
}

/**
 * What the roof map around `center` needs for a camera at `position`: 'keep' near its middle, 'refresh' past an eighth of
 * the span (a new map is drawn a layer per frame while this one still covers), 'redraw' once it no longer covers the
 * camera (the first frame, a cut), which draws the whole map at once.
 */
export function roofNeed(center, position, span = ROOF_SPAN) {
  if (!roofCovers(center, position, span)) return 'redraw';
  return roofCovers(center, position, span / 2) ? 'keep' : 'refresh';
}

/** Splits meshes over `count` groups of about the same triangle count: the group index for each mesh, in order. */
export function balanceRoofLayers(meshes, count = ROOF_LAYERS.length) {
  const loads = new Array(count).fill(0);
  return meshes.map(mesh => {
    const geometry = mesh.geometry;
    const vertices = geometry?.index?.count ?? geometry?.attributes?.position?.count ?? 0;
    const group = loads.indexOf(Math.min(...loads));
    loads[group] += vertices * (mesh.count ?? 1);
    return group;
  });
}

// A deterministic spread of drops, so every render of a take rains the same way.
function seeds(count, salt) {
  const values = new Float32Array(count * 4);
  let state = 0x9e3779b9 ^ salt;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  for (let index = 0; index < values.length; index++) values[index] = next();
  return values;
}

const SHARED_VERTEX = `
  uniform vec3 boxSize;
  uniform vec3 boxCenter;
  uniform vec3 velocity;
  uniform float time;
  uniform mat4 roofMatrix;
  uniform sampler2D roofDepth;
  uniform float roofReady;
  attribute vec4 seed;
  varying float fade;

  // The drop's place: its seed spread through the box, carried by its velocity and wrapped around the camera.
  vec3 dropPosition(float sway) {
    vec3 drift = velocity * time * (0.85 + 0.3 * seed.w);
    vec3 local = mod(seed.xyz * boxSize + drift - boxCenter + boxSize * 0.5, boxSize) - boxSize * 0.5;
    local.x += sway * sin(time * (0.7 + seed.w) + seed.y * 40.0);
    local.z += sway * cos(time * (0.6 + seed.x) + seed.z * 40.0);
    return boxCenter + local;
  }

  // 0 under a roof, 1 in the open. Drops thin out towards the box's edges so they never pop.
  float openSky(vec3 world) {
    vec3 edge = abs(world - boxCenter) / (boxSize * 0.5);
    float soft = 1.0 - smoothstep(0.72, 1.0, max(edge.x, max(edge.y, edge.z)));
    if (roofReady < 0.5) return soft;
    vec4 roof = roofMatrix * vec4(world, 1.0);
    vec3 ndc = roof.xyz / roof.w;
    vec2 uv = ndc.xy * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return soft;
    float depth = ndc.z * 0.5 + 0.5;
    return depth > texture2D(roofDepth, uv).r + 0.0004 ? 0.0 : soft;
  }
`;

// Each streak is a quad from its head to its tail, widened on screen so it stays visible at any resolution.
const RAIN_VERTEX = `${SHARED_VERTEX}
  uniform float streak;
  uniform vec2 resolution;
  uniform float lineWidth;
  attribute float tail;
  attribute float side;
  void main() {
    vec3 head = dropPosition(0.0);
    fade = openSky(head);
    vec4 headClip = projectionMatrix * viewMatrix * vec4(head, 1.0);
    vec4 tailClip = projectionMatrix * viewMatrix * vec4(head - velocity * streak, 1.0);
    if (fade <= 0.0 || headClip.w <= 0.05 || tailClip.w <= 0.05) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec2 along = (tailClip.xy / tailClip.w - headClip.xy / headClip.w) * resolution;
    vec2 across = length(along) > 1e-4 ? normalize(vec2(-along.y, along.x)) : vec2(1.0, 0.0);
    vec4 clip = mix(headClip, tailClip, tail);
    clip.xy += across * side * lineWidth / resolution * clip.w;
    gl_Position = clip;
    fade *= 1.0 - 0.75 * tail;
  }
`;

const RAIN_FRAGMENT = `
  uniform vec3 color;
  uniform float opacity;
  varying float fade;
  void main() {
    gl_FragColor = vec4(color, opacity * fade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SNOW_VERTEX = `${SHARED_VERTEX}
  uniform float pointScale;
  uniform float flakeSize;
  void main() {
    vec3 world = dropPosition(0.6);
    fade = openSky(world);
    vec4 view = viewMatrix * vec4(world, 1.0);
    gl_Position = fade > 0.0 ? projectionMatrix * view : vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = max(1.0, flakeSize * (0.6 + 0.8 * seed.w) * pointScale / max(0.1, -view.z));
  }
`;

const SNOW_FRAGMENT = `
  uniform vec3 color;
  uniform float opacity;
  varying float fade;
  void main() {
    float radius = length(gl_PointCoord - 0.5) * 2.0;
    float soft = 1.0 - smoothstep(0.35, 1.0, radius);
    if (soft <= 0.0) discard;
    gl_FragColor = vec4(color, opacity * fade * soft);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Dust motes drift around the camera and light up in the sun, most when looking toward it (forward scattering,
// Henyey-Greenstein with g = 0.6); under a roof only the ambient light shows them. They twinkle as they turn.
const DUST_VERTEX = `${SHARED_VERTEX}
  uniform float pointScale;
  uniform float moteSize;
  uniform vec3 sunDirection;
  varying float lit;
  void main() {
    vec3 world = dropPosition(0.3);
    vec3 edge = abs(world - boxCenter) / (boxSize * 0.5);
    float soft = 1.0 - smoothstep(0.72, 1.0, max(edge.x, max(edge.y, edge.z)));
    float cosine = dot(normalize(world - cameraPosition), sunDirection);
    float phase = 0.64 / pow(1.36 - 1.2 * cosine, 1.5);
    float twinkle = 0.55 + 0.45 * sin(time * (1.3 + seed.w * 2.4) + seed.x * 60.0);
    vec4 view = viewMatrix * vec4(world, 1.0);
    // Motes right at the lens would be blurred blobs: they fade out inside the first metre.
    fade = soft * smoothstep(0.25, 0.8, -view.z);
    lit = openSky(world) * phase * twinkle;
    gl_Position = fade > 0.0 ? projectionMatrix * view : vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = clamp(moteSize * (0.5 + seed.w) * pointScale / max(0.1, -view.z), 1.0, 5.0);
  }
`;

const DUST_FRAGMENT = `
  uniform vec3 color;
  uniform vec3 sunColor;
  uniform float opacity;
  varying float fade;
  varying float lit;
  void main() {
    float radius = length(gl_PointCoord - 0.5) * 2.0;
    float soft = 1.0 - smoothstep(0.2, 1.0, radius);
    if (soft <= 0.0) discard;
    gl_FragColor = vec4(color * 0.35 + sunColor * lit * 0.25, opacity * fade * soft);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function weatherMaterial(vertexShader, fragmentShader, box, velocity, roof, extra = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      boxSize: { value: new THREE.Vector3(...box) },
      boxCenter: { value: new THREE.Vector3() },
      velocity: { value: new THREE.Vector3(...velocity) },
      time: { value: 0 },
      roofMatrix: roof.matrix,
      roofDepth: roof.texture,
      roofReady: roof.ready,
      color: { value: new THREE.Color() },
      opacity: { value: 0 },
      ...extra,
    },
    vertexShader, fragmentShader, transparent: true, depthWrite: false, fog: false,
  });
}

/**
 * Rain and snow in `scene`. `update(renderer, camera, look, time)` before each world render shows,
 * moves and lights them; it returns true while any weather is visible.
 */
export function createWeather(scene) {
  // Only what is in the scene now is the map: actors, previews and effects come later and never shelter.
  const casters = [];
  scene.traverse(node => {
    const sky = node.renderOrder <= -1000 || /sky/i.test(node.name) || /sky/i.test(node.parent?.name ?? '');
    if (node.isMesh && !node.isSkinnedMesh && !sky) casters.push(node);
  });
  const casterLayers = balanceRoofLayers(casters).map(group => ROOF_LAYERS[group]);
  casters.forEach((mesh, index) => mesh.layers.enable(casterLayers[index]));
  const allRoofLayers = ROOF_LAYERS.reduce((mask, layer) => mask | (1 << layer), 0);

  const roof = {
    matrix: { value: new THREE.Matrix4() },
    texture: { value: null },
    ready: { value: 0 },
    target: null,
    center: null,
    // The next map, drawn a layer per frame into `spare` while `target` is in use: { center, layer } until it swaps in.
    spare: null,
    next: null,
    camera: new THREE.OrthographicCamera(-ROOF_SPAN / 2, ROOF_SPAN / 2, ROOF_SPAN / 2, -ROOF_SPAN / 2, 0.5, ROOF_DEPTH),
    material: new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false }),
  };
  roof.camera.up.set(0, 0, -1);

  const rainGeometry = new THREE.BufferGeometry();
  {
    // Four corners per drop: head and tail, on either side of the streak.
    const drops = seeds(RAIN_DROPS, 1);
    const seed = new Float32Array(RAIN_DROPS * 16);
    const tail = new Float32Array(RAIN_DROPS * 4);
    const side = new Float32Array(RAIN_DROPS * 4);
    const index = new Uint32Array(RAIN_DROPS * 6);
    for (let drop = 0; drop < RAIN_DROPS; drop++) {
      for (let corner = 0; corner < 4; corner++) {
        const vertex = drop * 4 + corner;
        seed.set(drops.subarray(drop * 4, drop * 4 + 4), vertex * 4);
        tail[vertex] = corner >> 1;
        side[vertex] = corner & 1 ? 1 : -1;
      }
      const base = drop * 4;
      index.set([base, base + 1, base + 2, base + 2, base + 1, base + 3], drop * 6);
    }
    rainGeometry.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    rainGeometry.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    rainGeometry.setAttribute('side', new THREE.BufferAttribute(side, 1));
    rainGeometry.setIndex(new THREE.BufferAttribute(index, 1));
    // The shader places every drop; positions only satisfy three.js.
    rainGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_DROPS * 12), 3));
  }
  const rain = new THREE.Mesh(rainGeometry, weatherMaterial(RAIN_VERTEX, RAIN_FRAGMENT, RAIN_BOX, RAIN_VELOCITY, roof,
    { streak: { value: RAIN_STREAK_SECONDS }, resolution: { value: new THREE.Vector2(1920, 1080) }, lineWidth: { value: 1.6 } }));
  rain.material.side = THREE.DoubleSide;

  const snowGeometry = new THREE.BufferGeometry();
  snowGeometry.setAttribute('seed', new THREE.BufferAttribute(seeds(SNOW_FLAKES, 2), 4));
  snowGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SNOW_FLAKES * 3), 3));
  const snow = new THREE.Points(snowGeometry, weatherMaterial(SNOW_VERTEX, SNOW_FRAGMENT, SNOW_BOX, SNOW_VELOCITY, roof,
    { pointScale: { value: 1 }, flakeSize: { value: 0.05 } }));

  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('seed', new THREE.BufferAttribute(seeds(DUST_MOTES, 3), 4));
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST_MOTES * 3), 3));
  const dust = new THREE.Points(dustGeometry, weatherMaterial(DUST_VERTEX, DUST_FRAGMENT, DUST_BOX, DUST_VELOCITY, roof,
    { pointScale: { value: 1 }, moteSize: { value: 0.006 }, sunDirection: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() } }));
  dust.material.blending = THREE.AdditiveBlending;

  for (const system of [rain, snow, dust]) {
    system.name = 'Weather';
    system.frustumCulled = false;
    system.visible = false;
    system.renderOrder = 1500;
    scene.add(system);
  }

  const roofTarget = () => new THREE.WebGLRenderTarget(ROOF_RESOLUTION, ROOF_RESOLUTION, {
    depthTexture: new THREE.DepthTexture(ROOF_RESOLUTION, ROOF_RESOLUTION), depthBuffer: true,
  });

  // Draws the casters on `layerMask` into `target`'s depth from straight above `at`: anything lower than that surface is
  // under cover. `clear` starts the map afresh; later layers add to it.
  function drawRoofLayers(renderer, target, at, layerMask, clear) {
    roof.camera.position.set(at.x, at.y + ROOF_HEIGHT, at.z);
    roof.camera.lookAt(at.x, at.y, at.z);
    roof.camera.updateMatrixWorld();
    roof.camera.layers.mask = layerMask;
    const shadows = renderer.shadowMap;
    const previous = { target: renderer.getRenderTarget(), override: scene.overrideMaterial, background: scene.background,
      autoClear: renderer.autoClear, systems: [rain.visible, snow.visible, dust.visible],
      shadowAuto: shadows?.autoUpdate, shadowNeeded: shadows?.needsUpdate };
    rain.visible = snow.visible = dust.visible = false;
    scene.overrideMaterial = roof.material;
    scene.background = null;
    // three would draw any due shadow map inside this render, with only this pass's layers: the frame's own render
    // draws it with everything.
    if (shadows) shadows.autoUpdate = shadows.needsUpdate = false;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    if (clear) renderer.clear(true, true, true);
    renderer.render(scene, roof.camera);
    renderer.setRenderTarget(previous.target);
    renderer.autoClear = previous.autoClear;
    if (shadows) {
      shadows.autoUpdate = previous.shadowAuto;
      shadows.needsUpdate = previous.shadowNeeded;
    }
    scene.background = previous.background;
    scene.overrideMaterial = previous.override;
    [rain.visible, snow.visible, dust.visible] = previous.systems;
  }

  // The whole roof map around `at` at once, replacing any map half drawn.
  function drawRoof(renderer, at) {
    roof.target ??= roofTarget();
    roof.next = null;
    drawRoofLayers(renderer, roof.target, at, allRoofLayers, true);
    roof.center = { x: at.x, y: at.y, z: at.z };
    roof.matrix.value.multiplyMatrices(roof.camera.projectionMatrix, roof.camera.matrixWorldInverse);
    roof.texture.value = roof.target.depthTexture;
    roof.ready.value = 1;
  }

  // One more layer of the next roof map around `at` (where the camera was when it started); the last one swaps it in.
  function refreshRoof(renderer, at) {
    roof.spare ??= roofTarget();
    roof.next ??= { center: { x: at.x, y: at.y, z: at.z }, layer: 0 };
    const next = roof.next;
    drawRoofLayers(renderer, roof.spare, next.center, 1 << ROOF_LAYERS[next.layer], next.layer === 0);
    next.layer += 1;
    if (next.layer < ROOF_LAYERS.length) return;
    [roof.target, roof.spare] = [roof.spare, roof.target];
    roof.next = null;
    roof.center = next.center;
    roof.matrix.value.multiplyMatrices(roof.camera.projectionMatrix, roof.camera.matrixWorldInverse);
    roof.texture.value = roof.target.depthTexture;
  }

  const sceneLight = look => Math.min(1.4, Math.max(0.08, 0.35 * look.sun + 0.65 * look.ambient));

  return {
    /** `sun` ({ direction, color, visible }, towards the sun) lights the dust. */
    update(renderer, camera, look, time = 0, sun = null) {
      const { rain: rainAmount, snow: snowAmount, dust: dustAmount } = weatherAmounts(look);
      rain.visible = rainAmount > 0;
      snow.visible = snowAmount > 0;
      dust.visible = dustAmount > 0;
      // Wet ground needs the roofs too, rain or not: floors under cover stay dry.
      const wet = look?.wetness > 0 || look?.puddles > 0;
      if ((rain.visible || snow.visible || dust.visible || wet) && renderer.isWebGLRenderer) {
        const need = roofNeed(roof.center, camera.position);
        if (need === 'redraw') drawRoof(renderer, camera.position);
        else if (need === 'refresh' || roof.next) refreshRoof(renderer, camera.position);
      }
      if (!rain.visible && !snow.visible && !dust.visible) return false;
      const light = sceneLight(look);
      const seconds = Number.isFinite(time) ? time : 0;
      const { width, height } = renderer.domElement ? screenSize(renderer) : { width: 1920, height: 1080 };
      if (rain.visible) {
        rain.geometry.setDrawRange(0, dropCount(rainAmount, RAIN_DROPS) * 6);
        rain.material.uniforms.resolution.value.set(width, height);
        // About 1.6 pixels across at 1080p, wider at higher resolutions so 4K rain reads the same.
        rain.material.uniforms.lineWidth.value = Math.max(1, 1.6 * height / 1080);
        rain.material.uniforms.boxCenter.value.copy(camera.position);
        rain.material.uniforms.time.value = seconds;
        // Drops catch the sky and read brighter than the walls behind them, as rain does on camera.
        rain.material.uniforms.color.value.setRGB(0.74, 0.79, 0.86).multiplyScalar(1.7 * light);
        rain.material.uniforms.opacity.value = 0.26 + 0.24 * rainAmount;
      }
      if (snow.visible) {
        snow.geometry.setDrawRange(0, dropCount(snowAmount, SNOW_FLAKES));
        snow.material.uniforms.boxCenter.value.copy(camera.position);
        snow.material.uniforms.time.value = seconds;
        snow.material.uniforms.pointScale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
        snow.material.uniforms.color.value.setRGB(0.92, 0.94, 0.97).multiplyScalar(light);
        snow.material.uniforms.opacity.value = 0.85;
      }
      if (dust.visible) {
        const uniforms = dust.material.uniforms;
        dust.geometry.setDrawRange(0, dropCount(dustAmount, DUST_MOTES));
        uniforms.boxCenter.value.copy(camera.position);
        uniforms.time.value = seconds;
        uniforms.pointScale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
        uniforms.color.value.setRGB(1, 0.96, 0.9).multiplyScalar(light);
        if (sun?.visible) uniforms.sunColor.value.copy(sun.color).multiplyScalar(Number.isFinite(look.sun) ? look.sun : 1);
        else uniforms.sunColor.value.setRGB(0, 0, 0);
        if (sun?.direction) uniforms.sunDirection.value.copy(sun.direction);
        uniforms.opacity.value = 0.9;
      }
      return true;
    },
    hide() {
      rain.visible = snow.visible = dust.visible = false;
    },
    /** The roof map, once drawn: `matrix` takes world positions to its clip space and `depth` is its depth texture. */
    shelter() {
      return roof.ready.value ? { matrix: roof.matrix.value, depth: roof.target.depthTexture } : null;
    },
    dispose() {
      for (const system of [rain, snow, dust]) {
        system.removeFromParent();
        system.geometry.dispose();
        system.material.dispose();
      }
      casters.forEach((mesh, index) => mesh.layers.disable(casterLayers[index]));
      for (const target of [roof.target, roof.spare]) {
        target?.depthTexture?.dispose();
        target?.dispose();
      }
      roof.material.dispose();
    },
  };
}

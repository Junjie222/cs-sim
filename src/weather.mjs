import * as THREE from 'three';

// Rain and snow for the replay editor's looks. Drops live in a box that follows the camera and fall on
// the take's clock, entirely on the GPU, so slow motion slows the rain and frame blending averages it like
// everything else. A top-down depth map of the map around the camera keeps them out from under roofs.

export const RAIN_DROPS = 20000;
export const SNOW_FLAKES = 26000;
// Meters around the camera that hold the drops (x, y, z).
const RAIN_BOX = [44, 26, 44];
const SNOW_BOX = [30, 18, 30];
// Fall velocity in m/s, with a little wind.
const RAIN_VELOCITY = [1.4, -9.5, 0.7];
const SNOW_VELOCITY = [0.35, -1.1, 0.2];
// Each rain streak covers this much of its fall, like a film camera's shutter.
const RAIN_STREAK_SECONDS = 0.032;
// The roof map covers this many meters around the camera and is redrawn when the camera strays past a
// quarter of it. Its camera sits high above, looking straight down.
export const ROOF_SPAN = 140;
const ROOF_RESOLUTION = 2048;
const ROOF_HEIGHT = 220;
const ROOF_DEPTH = 480;
const ROOF_LAYER = 29;

/** How much rain and snow a look asks for, 0 to 1 each. */
export function weatherAmounts(look) {
  const amount = value => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
  return { rain: amount(look?.rain), snow: amount(look?.snow) };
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
  for (const mesh of casters) mesh.layers.enable(ROOF_LAYER);

  const roof = {
    matrix: { value: new THREE.Matrix4() },
    texture: { value: null },
    ready: { value: 0 },
    target: null,
    center: null,
    camera: new THREE.OrthographicCamera(-ROOF_SPAN / 2, ROOF_SPAN / 2, ROOF_SPAN / 2, -ROOF_SPAN / 2, 0.5, ROOF_DEPTH),
    material: new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false }),
  };
  roof.camera.layers.set(ROOF_LAYER);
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

  for (const system of [rain, snow]) {
    system.name = 'Weather';
    system.frustumCulled = false;
    system.visible = false;
    system.renderOrder = 1500;
    scene.add(system);
  }

  // Draws the map's depth from straight above the camera: anything lower than that surface is under cover.
  function drawRoof(renderer, at) {
    roof.target ??= new THREE.WebGLRenderTarget(ROOF_RESOLUTION, ROOF_RESOLUTION, {
      depthTexture: new THREE.DepthTexture(ROOF_RESOLUTION, ROOF_RESOLUTION), depthBuffer: true,
    });
    roof.center = { x: at.x, y: at.y, z: at.z };
    roof.camera.position.set(at.x, at.y + ROOF_HEIGHT, at.z);
    roof.camera.lookAt(at.x, at.y, at.z);
    roof.camera.updateMatrixWorld();
    roof.matrix.value.multiplyMatrices(roof.camera.projectionMatrix, roof.camera.matrixWorldInverse);
    const previous = { target: renderer.getRenderTarget(), override: scene.overrideMaterial, background: scene.background,
      autoClear: renderer.autoClear, systems: [rain.visible, snow.visible] };
    rain.visible = snow.visible = false;
    scene.overrideMaterial = roof.material;
    scene.background = null;
    renderer.autoClear = true;
    renderer.setRenderTarget(roof.target);
    renderer.clear(true, true, true);
    renderer.render(scene, roof.camera);
    renderer.setRenderTarget(previous.target);
    renderer.autoClear = previous.autoClear;
    scene.background = previous.background;
    scene.overrideMaterial = previous.override;
    [rain.visible, snow.visible] = previous.systems;
    roof.texture.value = roof.target.depthTexture;
    roof.ready.value = 1;
  }

  const sceneLight = look => Math.min(1.4, Math.max(0.08, 0.35 * look.sun + 0.65 * look.ambient));

  return {
    update(renderer, camera, look, time = 0) {
      const { rain: rainAmount, snow: snowAmount } = weatherAmounts(look);
      rain.visible = rainAmount > 0;
      snow.visible = snowAmount > 0;
      if (!rain.visible && !snow.visible) return false;
      if (renderer.isWebGLRenderer && !roofCovers(roof.center, camera.position)) drawRoof(renderer, camera.position);
      const light = sceneLight(look);
      const seconds = Number.isFinite(time) ? time : 0;
      const width = renderer.domElement?.width ?? 1920;
      const height = renderer.domElement?.height ?? 1080;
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
      return true;
    },
    hide() {
      rain.visible = snow.visible = false;
    },
    dispose() {
      for (const system of [rain, snow]) {
        system.removeFromParent();
        system.geometry.dispose();
        system.material.dispose();
      }
      for (const mesh of casters) mesh.layers.disable(ROOF_LAYER);
      roof.target?.depthTexture?.dispose();
      roof.target?.dispose();
      roof.material.dispose();
    },
  };
}

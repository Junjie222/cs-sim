/**
 * Draws what grenades do: smoke as a lit volume, fire, explosions, a flashbang's white, the shaking of an HE, and the practice
 * helpers. What there is to draw comes from the timeline of the frame (`pose.utility` and `pose.utilityTime`, see utility.mjs)
 * and from nothing else, so a take shows any moment the same way, at any speed and in any order.
 *
 * A frame with something to draw goes: the world as always, a copy of its depth, every visible smoke at half size into its own
 * layer, then sprites and smoke layers from far to near over the world in one pass. The scope and the weapon come after that,
 * and the white of a flashbang last. A frame with nothing to draw costs one look at the timeline.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { worldCast } from './match.mjs';
import { carvesAt, cameraShake, effectsAt, grenadeKind, groundedBodies, playerBlind, smokeFill, timelineActive, whiteSeconds, DECOY, FLASH, HE, SMOKE } from './utility.mjs';
import { smokeBaking, smokeBounds, smokeFront, smokeThin } from './utility-smoke.mjs';
import { createSpriteList, listSprites, MAX_SPRITES, SPRITE_FLOATS } from './utility-particles.mjs';
import { SPRITE_COLUMNS, SPRITE_ROWS } from './utility-sprites.mjs';
import { compositeFragment, MAX_CARVES, ribbonFragment, ribbonVertex, screenVertex, smokeFragment, smokeVertex, spriteFragment, spriteVertex,
  whiteFragment } from './utility-shaders.mjs';

const SPRITES_URL = 'assets/utility/sprites.webp';
const NOISE_URL = 'assets/utility/noise.png';
const NOISE_SIZE = 64;
/** Steps of the march through a smoke, and their length in metres. Low draws smoke with sprites instead. */
export const SMOKE_QUALITY = Object.freeze({
  low: null,
  medium: Object.freeze({ steps: 30, fineStep: 0.24, detailLight: false }),
  high: Object.freeze({ steps: 44, fineStep: 0.17, detailLight: true }),
  ultra: Object.freeze({ steps: 80, fineStep: 0.10, detailLight: true }),
});
// Smokes drawn into layers of their own, nearest first. Any more share the farthest one.
const LAYERS = 4;
const KEPT_VOLUMES = 8;
const BAKE_MS = 1.4; // a frame, while a new smoke's light is worked out in the running game
const GRENADE_COLORS = { [HE]: 0xff6a55, [FLASH]: 0xfff2b0, [SMOKE]: 0xd5dde6, [DECOY]: 0x9fe08a };
const FIRE_COLOR = 0xff9a3c;
const NONE = Object.freeze([]);
// Frames without an effect before the targets the size of the picture are given back. The next effect makes them again.
const IDLE_FRAMES = 1200;

const covering = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, glslVersion: THREE.GLSL3 };

/** The noise CS2's smoke is made of, as a volume: its slices lie side by side in one picture. */
function noiseVolume(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  const S = NOISE_SIZE, columns = image.width / S, volume = new Uint8Array(S * S * S * 4);
  for (let z = 0; z < S; z++) {
    const left = z % columns * S, top = Math.floor(z / columns) * S;
    for (let y = 0; y < S; y++) {
      const from = ((top + y) * image.width + left) * 4;
      volume.set(data.subarray(from, from + S * 4), (y + z * S) * S * 4);
    }
  }
  return volume;
}
function volumeTexture(data, nx, ny, nz, wrap) {
  const texture = new THREE.Data3DTexture(data, nx, ny, nz);
  texture.format = THREE.RGBAFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = wrap;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/**
 * `scene` is the map's scene, `sun()` gives its sun as a DirectionalLight or undefined, and the sky's light is read from the
 * scene's own lights. `loaded` runs when the pictures are there and a frame that lacked them should be drawn again.
 */
export function createUtilityFx({ map, scene, sun = () => undefined, loaded = () => {} }) {
  const over = new THREE.Scene(), marching = new THREE.Scene(), screen = new THREE.Scene();
  const flatCamera = new THREE.Camera();
  const quad = new THREE.PlaneGeometry(2, 2);
  const list = createSpriteList();
  // Shared by every material.
  const near = { value: 0.027 }, far = { value: 450 }, worldDepth = { value: null };
  const sunLight = { value: new THREE.Color() }, skyLight = { value: new THREE.Color() }, groundLight = { value: new THREE.Color() };
  const spriteSun = { value: new THREE.Color() }, spriteSky = { value: new THREE.Color() };
  const toSun = { value: new THREE.Vector3(0, 1, 0) }, forward = { value: new THREE.Vector3() };
  const running = [], smokes = [], bodies = [], carves = [];
  const box = new THREE.Box3(), frustum = new THREE.Frustum(), matrix = new THREE.Matrix4(), scratch = new THREE.Vector3();
  const clearColor = new THREE.Color(), shaken = new THREE.Vector3();
  let shakeRoll = 0;
  let assets = null, sprites, layers, white, depthCopy, afterImage;
  let compiled = false, uploaded = false, frameNumber = 0, idleFrames = 0;

  // --- Pictures and materials, made when the first grenade is taken in hand ---------------------------------------

  function load() {
    if (assets) return assets.ready;
    assets = { atlas: new THREE.Texture(), noise: volumeTexture(new Uint8Array(4).fill(60), 1, 1, 1, THREE.RepeatWrapping), sprites: false };
    const { atlas } = assets;
    atlas.flipY = false;
    atlas.minFilter = THREE.LinearMipmapLinearFilter;
    if (typeof document === 'undefined') return assets.ready = Promise.resolve();
    const loader = new THREE.ImageLoader();
    // Without the pictures (they are not in git) smoke still hides and a flash still blinds; only the sprites are missing.
    return assets.ready = Promise.all([
      loader.loadAsync(SPRITES_URL).then(image => { atlas.image = image; atlas.needsUpdate = true; assets.sprites = true; }).catch(() => {}),
      loader.loadAsync(NOISE_URL).then(image => {
        assets.noise.dispose();
        assets.noise = volumeTexture(noiseVolume(image), NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, THREE.RepeatWrapping);
        for (const layer of layers ?? []) layer.march.material.uniforms.noise.value = assets.noise;
      }).catch(() => {}),
    ]).then(loaded);
  }

  function build() {
    load();
    const corners = new Float32Array(MAX_SPRITES * 18);
    for (let n = 0; n < MAX_SPRITES; n++) {
      [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]].forEach(([x, y], corner) => corners.set([x, y, n], (n * 6 + corner) * 3));
    }
    const position = new THREE.BufferAttribute(corners, 3);
    const rows = new THREE.DataTexture(new Float32Array(MAX_SPRITES * SPRITE_FLOATS), SPRITE_FLOATS / 4, MAX_SPRITES, THREE.RGBAFormat, THREE.FloatType);
    const material = new THREE.ShaderMaterial({ ...covering, depthTest: false, side: THREE.DoubleSide, vertexShader: spriteVertex, fragmentShader: spriteFragment,
      uniforms: { rows: { value: rows }, atlas: { value: assets.atlas }, grid: { value: new THREE.Vector2(SPRITE_COLUMNS, SPRITE_ROWS) }, pixels: { value: 1000 },
        worldDepth, near, far, sunLight: spriteSun, skyLight: spriteSky } });
    // A group of sprites behind each smoke layer and one before them all: every group is a stretch of the same sorted rows.
    sprites = { rows, material, order: new Uint32Array(MAX_SPRITES), keys: new Float32Array(MAX_SPRITES), groups: [] };
    for (let n = 0; n <= LAYERS; n++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', position);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = n * 2;
      over.add(mesh);
      sprites.groups.push(mesh);
    }
    const vectors = () => Array.from({ length: MAX_CARVES }, () => new THREE.Vector4());
    layers = Array.from({ length: LAYERS }, (_, n) => {
      const geometry = new THREE.BoxGeometry(1, 1, 1);
      const march = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ ...covering, depthTest: false, side: THREE.BackSide, vertexShader: smokeVertex,
        fragmentShader: smokeFragment, uniforms: { volume: { value: null }, noise: { value: assets.noise }, worldDepth, near, far, boxLow: { value: new THREE.Vector3() },
          boxHigh: { value: new THREE.Vector3() }, eye: { value: new THREE.Vector3() }, forward, center: { value: new THREE.Vector3() }, toSun, sunLight, skyLight: { value: new THREE.Color() },
          groundLight: { value: new THREE.Color() }, front: { value: 0 }, thin: { value: 0 }, age: { value: 0 }, fineStep: { value: 0.2 }, steps: { value: 32 }, detailLight: { value: true },
          carveCount: { value: 0 }, carveFrom: { value: vectors() }, carveTo: { value: vectors() } } }));
      const composite = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ ...covering, side: THREE.BackSide, toneMapped: false, vertexShader: smokeVertex,
        fragmentShader: compositeFragment, uniforms: { smokeColor: { value: null }, smokeFront: { value: null }, worldDepth, near, far, multisampled: { value: false } } }));
      march.frustumCulled = composite.frustumCulled = march.visible = composite.visible = false;
      composite.renderOrder = n * 2 + 1;
      marching.add(march);
      over.add(composite);
      return { march, composite, geometry, unit: geometry.attributes.position.array.slice(), target: null, distance: 0 };
    });
    white = new THREE.Mesh(quad, new THREE.ShaderMaterial({ ...covering, depthTest: false, toneMapped: false, vertexShader: screenVertex, fragmentShader: whiteFragment,
      uniforms: { seen: { value: null }, white: { value: 0 }, ghost: { value: 0 } } }));
    white.frustumCulled = false;
    screen.add(white);
  }

  /** Loads the pictures and compiles the shaders ahead of the first effect. The promise is for the pictures. */
  function prepare(renderer, camera) {
    const ready = load();
    if (!sprites) build();
    if (!uploaded && renderer?.initTexture) {
      uploaded = true;
      // Sent to the GPU now and not in the frame of the first explosion.
      void ready.then(() => {
        renderer.initTexture(assets.noise);
        if (assets.sprites) renderer.initTexture(assets.atlas);
      });
    }
    if (!compiled && renderer?.compileAsync && camera) {
      compiled = true;
      for (const { march, composite } of layers) march.visible = composite.visible = true;
      void Promise.all([renderer.compileAsync(over, camera), renderer.compileAsync(marching, camera), renderer.compileAsync(screen, flatCamera)]).catch(() => {});
      for (const { march, composite } of layers) march.visible = composite.visible = false;
    }
    return ready;
  }

  // --- Light ------------------------------------------------------------------------------------------------------

  let fills;
  const addLight = (sum, color, strength) => { sum.r += color.r * strength; sum.g += color.g * strength; sum.b += color.b * strength; };
  // What the map's lights give to a white surface that faces them, which is close to what smoke sends on.
  function readLights() {
    fills ??= scene.children.filter(object => object.isHemisphereLight || object.isAmbientLight);
    skyLight.value.setRGB(0, 0, 0);
    groundLight.value.setRGB(0, 0, 0);
    for (const light of fills) {
      if (!light.visible) continue;
      addLight(skyLight.value, light.color, light.intensity / Math.PI);
      addLight(groundLight.value, light.groundColor ?? light.color, light.intensity / Math.PI);
    }
    sunLight.value.setRGB(0, 0, 0);
    const light = sun();
    if (!light?.visible || !(light.intensity > 0)) return;
    light.getWorldPosition(toSun.value).sub(light.target.getWorldPosition(scratch)).normalize();
    addLight(sunLight.value, light.color, light.intensity / Math.PI);
  }

  /**
   * The light around a smoke on a map with light of its own for every place (a CS:GO map's ambient cubes): smoke in a dark room is dark.
   * Null elsewhere, where the light of the whole map is all there is. Asked for once per smoke.
   */
  function placeLight(fill) {
    const look = scene.userData.worldLight?.look;
    if (!look) return null;
    const sky = new THREE.Color(0, 0, 0), ground = new THREE.Color(0, 0, 0);
    let found = 0;
    for (let k = 0; k < fill.nz; k += 2) for (let j = 0; j < fill.ny; j += 2) for (let i = 0; i < fill.nx; i += 2) {
      if (fill.weight[i + fill.nx * (j + fill.ny * k)] > 0.3 && look(fill.x + i * fill.cell, fill.y + j * fill.cell, fill.z + k * fill.cell, sky, ground)) found++;
    }
    return found ? { sky: sky.multiplyScalar(1 / found), ground: ground.multiplyScalar(1 / found) } : null;
  }

  /** Whether the sun reaches a place: 1, 0, or -1 inside a wall, where a ray answers nothing in any direction (worldCast). */
  function sunReaches(cast, from, way) {
    if (cast(from, way, 70)) return 0;
    return way[1] < 0 || cast(from, [0, -1, 0], 200) ? 1 : -1;
  }

  // The dust of an explosion and the smoke of a fire: lit as the place of the newest is, in the sun or out of it.
  const spots = new WeakMap(); // effect -> { sunKey, open, light }
  function lightSprites(timeline, time) {
    let newest = null;
    for (const effect of effectsAt(timeline, time, null, running)) if (effect.kind !== 'smoke' && (!newest || effect.at > newest.at)) newest = effect;
    spriteSun.value.copy(sunLight.value);
    spriteSky.value.copy(skyLight.value);
    if (!newest) return;
    const { x, y, z } = toSun.value, sunKey = x * 1e4 + y * 100 + z;
    let spot = spots.get(newest);
    if (!spot) {
      const sky = new THREE.Color(0, 0, 0), ground = new THREE.Color(0, 0, 0);
      const found = scene.userData.worldLight?.look?.(newest.x, newest.y + 0.8, newest.z, sky, ground);
      spots.set(newest, spot = { sunKey: NaN, open: 1, light: found ? { sky: sky.lerp(ground, 0.4) } : null });
    }
    if (spot.sunKey !== sunKey) { spot.sunKey = sunKey; spot.open = Math.max(0, sunReaches(worldCast(map), [newest.x, newest.y + 0.8, newest.z], [x, y, z])); }
    spriteSun.value.multiplyScalar(spot.open);
    if (!spot.light) return;
    spriteSky.value.copy(spot.light.sky);
    const dim = scene.userData.worldLight.ambient?.value;
    if (dim) spriteSky.value.multiply(dim);
  }

  // Where the map's shadow falls across a smoke: a few rays toward the sun, blended between.
  const RAYS = [4, 3, 4];
  function* sunThrough(fill, direction) {
    const { low, high } = smokeBounds(fill), cast = worldCast(map), { nx, ny, nz, cell: size, weight } = fill;
    const open = new Float32Array(RAYS[0] * RAYS[1] * RAYS[2]).fill(-1), way = direction.toArray();
    // Each ray starts where there is smoke: above the ceiling of a room, or behind its wall, the sun shines but not on the smoke in it.
    const from = new Int32Array(open.length).fill(-1), away = new Float32Array(open.length).fill(Infinity);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const index = i + nx * (j + ny * k);
      if (!(weight[index] > 0.2) || fill.solid[index]) continue;
      const gx = (i + 0.5) / nx * RAYS[0], gy = (j + 0.5) / ny * RAYS[1], gz = (k + 0.5) / nz * RAYS[2], a = Math.floor(gx), b = Math.floor(gy), c = Math.floor(gz);
      const n = a + RAYS[0] * (b + RAYS[1] * c), off = (gx - a - 0.5) ** 2 + (gy - b - 0.5) ** 2 + (gz - c - 0.5) ** 2;
      if (off < away[n]) { away[n] = off; from[n] = index; }
    }
    for (let n = 0; n < open.length; n++) {
      const index = from[n];
      if (index >= 0) open[n] = sunReaches(cast, [fill.x + index % nx * size, fill.y + Math.floor(index / nx) % ny * size, fill.z + Math.floor(index / (nx * ny)) * size], way);
      if (n % 4 === 3) yield;
    }
    const cell = [0, 0, 0], share = [0, 0, 0];
    return (x, y, z) => {
      for (let axis = 0; axis < 3; axis++) {
        const point = axis === 0 ? x : axis === 1 ? y : z;
        const at = Math.max(0, Math.min(RAYS[axis] - 1.001, (point - low[axis]) / (high[axis] - low[axis]) * RAYS[axis] - 0.5));
        cell[axis] = Math.floor(at);
        share[axis] = at - cell[axis];
      }
      let sum = 0, known = 0;
      for (let n = 0; n < 8; n++) {
        const i = n & 1, j = n >> 1 & 1, k = n >> 2, seen = open[cell[0] + i + RAYS[0] * (cell[1] + j + RAYS[1] * (cell[2] + k))];
        if (seen < 0) continue;
        const part = (i ? share[0] : 1 - share[0]) * (j ? share[1] : 1 - share[1]) * (k ? share[2] : 1 - share[2]);
        sum += seen * part;
        known += part;
      }
      return known > 0 ? sum / known : 0;
    };
  }

  // --- Smoke volumes ----------------------------------------------------------------------------------------------

  const volumes = new Map(); // effect -> { texture, steps, sunKey, used }
  function* bake(effect) {
    const fill = smokeFill(map, effect), { r, g, b } = sunLight.value;
    const direction = r + g + b > 0 ? toSun.value.clone() : null;
    return yield* smokeBaking(fill, direction, direction ? yield* sunThrough(fill, direction) : null);
  }
  /** The lit volume of a smoke, or null while it is still being worked out. Only the running game may spread that over frames. */
  function volumeOf(effect, age, live) {
    const { r, g, b } = sunLight.value, { x, y, z } = toSun.value;
    const sunKey = r + g + b > 0 ? Math.round(x * 50) * 1e6 + Math.round(y * 50) * 1e3 + Math.round(z * 50) : 0;
    let volume = volumes.get(effect);
    if (!volume) {
      if (volumes.size >= KEPT_VOLUMES) {
        const [oldest, { texture }] = [...volumes].reduce((a, b) => b[1].used < a[1].used ? b : a);
        texture?.dispose();
        volumes.delete(oldest);
      }
      volumes.set(effect, volume = { texture: null, steps: null, sunKey: null, used: 0, light: placeLight(smokeFill(map, effect)) });
    }
    volume.used = frameNumber;
    // A sun moved in the editor lights the smoke anew.
    if (volume.sunKey !== sunKey) { volume.sunKey = sunKey; volume.steps = bake(effect); }
    if (!volume.steps) return volume.texture;
    const until = live && age < 0.4 ? performance.now() + BAKE_MS : Infinity;
    do {
      const { done, value } = volume.steps.next();
      if (!done) continue;
      const { nx, ny, nz } = smokeFill(map, effect);
      volume.texture?.dispose();
      volume.texture = volumeTexture(value, nx, ny, nz, THREE.ClampToEdgeWrapping);
      volume.steps = null;
    } while (volume.steps && performance.now() < until);
    return volume.texture;
  }

  // --- Targets ----------------------------------------------------------------------------------------------------

  function layerTarget(renderer, layer, width, height) {
    if (layer.target) {
      if (layer.target.width !== width || layer.target.height !== height) layer.target.setSize(width, height);
      return layer.target;
    }
    layer.target = new THREE.WebGLRenderTarget(width, height, { count: 2, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      generateMipmaps: false, internalFormat: 'RGBA8', colorSpace: renderer.outputColorSpace });
    const front = layer.target.textures[1];
    front.format = THREE.RedFormat;
    front.type = THREE.HalfFloatType;
    front.internalFormat = 'R16F';
    front.colorSpace = THREE.NoColorSpace;
    // Drawn with the scene's tone mapping, like the frame it goes onto (frame-pipeline.mjs).
    layer.target.isXRRenderTarget = true;
    return layer.target;
  }

  /** The depth of the frame being drawn, as a texture: a copy, because a target cannot be read while it is drawn to. */
  function copyDepth(renderer, target) {
    const { width, height } = target;
    if (depthCopy?.width !== width || depthCopy.height !== height) {
      releaseDepth();
      const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedInt248Type);
      depthTexture.format = THREE.DepthStencilFormat;
      depthCopy = new THREE.WebGLRenderTarget(width, height, { depthTexture, stencilBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        generateMipmaps: false, format: THREE.RedFormat, internalFormat: 'R8' });
      renderer.initRenderTarget(depthCopy);
    }
    const gl = renderer.getContext(), { properties, state } = renderer, from = properties.get(target);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, from.__webglMultisampledFramebuffer ?? from.__webglFramebuffer);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, properties.get(depthCopy).__webglFramebuffer);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    renderer.setRenderTarget(target);
    return depthCopy.depthTexture;
  }
  // The volumes stay: they are small, and a paused take may need them again.
  function releaseTargets() {
    releaseDepth();
    for (const layer of layers ?? []) {
      layer.target?.dispose();
      layer.target = null;
    }
  }
  function releaseDepth() {
    depthCopy?.depthTexture.dispose();
    depthCopy?.dispose();
    depthCopy = undefined;
  }

  // --- One frame --------------------------------------------------------------------------------------------------

  function draw(renderer, root, camera) {
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try { renderer.render(root, camera); } finally { renderer.autoClear = autoClear; }
  }

  // The corners of a layer's box are its vertices, in the world.
  function setBox({ geometry, unit }, { min, max }) {
    const { position } = geometry.attributes;
    for (let n = 0; n < unit.length; n += 3) {
      position.array[n] = unit[n] > 0 ? max.x : min.x;
      position.array[n + 1] = unit[n + 1] > 0 ? max.y : min.y;
      position.array[n + 2] = unit[n + 2] > 0 ? max.z : min.z;
    }
    position.needsUpdate = true;
  }

  /** The smokes in view, farthest first. */
  function placeSmokes(timeline, time, camera, live) {
    for (const effect of effectsAt(timeline, time, 'smoke', running)) {
      const { low, high } = smokeBounds(smokeFill(map, effect));
      box.min.fromArray(low);
      box.max.fromArray(high);
      if (!frustum.intersectsBox(box)) continue;
      const texture = volumeOf(effect, time - effect.at, live);
      if (!texture) continue;
      // Seen from inside, all of it is around the camera and nearly everything else is behind its front.
      smokes.push({ effect, texture, low, high, light: volumes.get(effect).light, distance: box.containsPoint(camera.position) ? 0.6 : camera.position.distanceTo(box.getCenter(scratch)) });
    }
    smokes.sort((a, b) => b.distance - a.distance);
  }

  /** Marches one smoke into the target that is bound. */
  function march(renderer, camera, layer, { effect, texture, low, high, light }, time, quality) {
    const { uniforms } = layer.march.material, age = time - effect.at;
    lightSmoke(uniforms, light);
    uniforms.volume.value = texture;
    box.min.copy(uniforms.boxLow.value.fromArray(low));
    box.max.copy(uniforms.boxHigh.value.fromArray(high));
    uniforms.eye.value.copy(camera.position);
    uniforms.center.value.set(effect.x + effect.seed % 13, effect.y, effect.z + effect.seed % 17);
    uniforms.front.value = smokeFront(age);
    uniforms.thin.value = smokeThin(age);
    uniforms.age.value = age + effect.seed % 97;
    uniforms.steps.value = quality.steps;
    uniforms.fineStep.value = quality.fineStep;
    uniforms.detailLight.value = quality.detailLight;
    uniforms.carveCount.value = carves.length;
    for (let n = 0; n < carves.length; n++) {
      const { at, from, to, radius, life } = carves[n];
      // A hole opens at once and closes over the last part of its life.
      uniforms.carveFrom.value[n].set(from[0], from[1], from[2], radius * Math.min(1, (1 - (time - at) / life) / 0.55));
      uniforms.carveTo.value[n].set(to[0], to[1], to[2], 0);
    }
    setBox(layer, box);
    layer.march.visible = true;
    draw(renderer, marching, camera);
    layer.march.visible = false;
  }

  /** The sky's light for one smoke: of its own place, or of the whole map. */
  function lightSmoke(uniforms, light) {
    // The editor dims the light of the places through this colour (editor-look.mjs).
    const dim = light && scene.userData.worldLight?.ambient?.value;
    if (light) { uniforms.skyLight.value.copy(light.sky); uniforms.groundLight.value.copy(light.ground); } else { uniforms.skyLight.value.copy(skyLight.value); uniforms.groundLight.value.copy(groundLight.value); }
    if (dim) { uniforms.skyLight.value.multiply(dim); uniforms.groundLight.value.multiply(dim); }
  }

  const whole = new THREE.Box3();
  function drawSmokes(renderer, camera, target, timeline, time, quality, ownDepth) {
    const width = Math.ceil(target.width / 2), height = Math.ceil(target.height / 2);
    camera.getWorldDirection(forward.value);
    carvesAt(timeline, time, MAX_CARVES, carves);
    // Layer 0 is the farthest and also holds the smokes there is no layer for.
    const spare = Math.max(0, smokes.length - LAYERS);
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColor);
    renderer.setClearColor(0, 0);
    for (let n = 0; n < layers.length && n + spare < smokes.length; n++) {
      const layer = layers[n], { uniforms } = layer.composite.material;
      const half = layerTarget(renderer, layer, width, height);
      // The frame may fill only part of its target (dynamic resolution); the layer then fills the same part.
      half.viewport.set(0, 0, Math.ceil(target.viewport.z / 2), Math.ceil(target.viewport.w / 2));
      renderer.setRenderTarget(half);
      renderer.clear(true, false, false);
      whole.makeEmpty();
      for (let at = n ? n + spare : 0; at <= n + spare; at++) {
        march(renderer, camera, layer, smokes[at], time, quality);
        whole.union(box);
        layer.distance = smokes[at].distance;
      }
      setBox(layer, whole);
      layer.composite.visible = true;
      // Only the frame's own depth can be tested against: another pass's is in its texture, and has shaped the smoke already.
      layer.composite.material.depthTest = !ownDepth;
      uniforms.smokeColor.value = layer.target.textures[0];
      uniforms.smokeFront.value = layer.target.textures[1];
      uniforms.multisampled.value = !ownDepth && (target.samples || target.userData?.samples) > 0;
    }
    renderer.setClearColor(clearColor, clearAlpha);
    renderer.setRenderTarget(target);
  }

  /** Sorts the sprites from far to near and hands each stretch between two smokes to its group. */
  function placeSprites(camera, count) {
    const { order, keys, rows, groups } = sprites, { data } = list, { x, y, z } = camera.position;
    for (let n = 0; n < count; n++) {
      const at = n * SPRITE_FLOATS;
      order[n] = n;
      keys[n] = Math.hypot(data[at] - x, data[at + 1] - y, data[at + 2] - z);
    }
    order.subarray(0, count).sort((a, b) => keys[b] - keys[a]);
    const out = rows.image.data;
    for (let n = 0; n < count; n++) {
      const from = order[n] * SPRITE_FLOATS, to = n * SPRITE_FLOATS;
      for (let i = 0; i < SPRITE_FLOATS; i++) out[to + i] = data[from + i];
    }
    if (count) rows.needsUpdate = true;
    let start = 0;
    for (let n = 0; n < groups.length; n++) {
      const layer = layers[n];
      let end = layer ? start : count;
      if (layer?.composite.visible) while (end < count && keys[order[end]] > layer.distance) end++;
      groups[n].visible = end > start;
      groups[n].geometry.setDrawRange(start * 6, (end - start) * 6);
      start = end;
    }
  }

  /** Draws the effects of the moment over the world. `ownDepth` is the world's depth where the bound target does not hold it. */
  function render(renderer, camera, pose, ownDepth = null) {
    const { utility, utilityTime: time } = pose;
    if (!utility || !timelineActive(utility.timeline, time)) return;
    const target = renderer.getRenderTarget();
    if (!target) return;
    const { timeline } = utility;
    if (!sprites) build();
    frameNumber += 1;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    near.value = camera.near;
    far.value = camera.far;
    readLights();
    // A picture or a video that is kept gets at least the normal smoke, whatever the preview runs at.
    const kept = pose.playback && !pose.throttleSunShadow;
    const quality = SMOKE_QUALITY[kept && utility.quality === 'medium' ? 'high' : utility.quality];
    const listed = listSprites(list, map, timeline, time, quality === null), count = assets.sprites ? listed : 0;
    smokes.length = 0;
    for (const layer of layers) layer.composite.visible = false;
    if (quality) placeSmokes(timeline, time, camera, !pose.playback);
    if (!count && !smokes.length) return;
    worldDepth.value = ownDepth ?? copyDepth(renderer, target);
    if (smokes.length) drawSmokes(renderer, camera, target, timeline, time, quality, ownDepth);
    sprites.material.uniforms.pixels.value = target.viewport.w / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    if (count) lightSprites(timeline, time);
    placeSprites(camera, count);
    draw(renderer, over, camera);
  }

  // --- A flashed player -------------------------------------------------------------------------------------------

  const flashEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  /**
   * The white of a flashbang, over everything in the player's own view. The picture that stays in the eye is drawn once, from
   * where the player stood at that moment; `showAll` makes the parts of the map visible again that this frame left out, and
   * `drawWeapon` draws the weapon over the world.
   */
  function whiteOut(renderer, camera, pose, showAll, drawWeapon) {
    const { utility, utilityTime: time } = pose;
    if (!utility?.timeline?.blinds.length) { if (afterImage) releaseAfterImage(); return; }
    const flashed = playerBlind(utility.timeline, time), target = renderer.getRenderTarget();
    if (!flashed || !target) {
      if (afterImage && (time > afterImage.until || time < afterImage.blind.at)) releaseAfterImage();
      return;
    }
    if (!sprites) build();
    const { blind, amount } = flashed;
    if (afterImage?.blind !== blind) {
      const width = Math.ceil(target.width / 2), height = Math.ceil(target.height / 2);
      if (afterImage && (afterImage.target.width !== width || afterImage.target.height !== height)) releaseAfterImage();
      if (!afterImage) {
        const picture = new THREE.WebGLRenderTarget(width, height, { colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', stencilBuffer: true, generateMipmaps: false });
        picture.isXRRenderTarget = true;
        picture.userData = { screen: true };
        afterImage = { target: picture, camera: new THREE.PerspectiveCamera(), blind: null, until: 0 };
      }
      afterImage.blind = blind;
      afterImage.until = blind.at + whiteSeconds(blind) + 5;
      const eye = afterImage.camera;
      eye.copy(camera, false);
      eye.position.fromArray(blind.eye);
      eye.quaternion.setFromEuler(flashEuler.set(blind.pitch, blind.yaw, 0));
      if (eye.position.distanceTo(camera.position) > 0.2 || eye.quaternion.angleTo(camera.quaternion) > 0.05) showAll();
      renderer.setRenderTarget(afterImage.target);
      renderer.render(scene, eye);
      drawWeapon();
      renderer.setRenderTarget(target);
    }
    const { uniforms } = white.material;
    uniforms.seen.value = afterImage.target.texture;
    uniforms.white.value = amount * amount;
    uniforms.ghost.value = 0.75 * Math.sqrt(amount);
    draw(renderer, screen, flatCamera);
  }
  function releaseAfterImage() {
    afterImage?.target.dispose();
    afterImage = undefined;
  }

  // --- Practice helpers -------------------------------------------------------------------------------------------

  const PATH_POINTS = 640, MARKS = 40;
  let helpers;
  function buildHelpers() {
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['toward', 3], ['side', 1], ['along', 1]]) {
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(PATH_POINTS * 2 * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    const index = [];
    for (let n = 0; n < (PATH_POINTS - 1) * 2; n += 2) index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
    geometry.setIndex(index);
    const line = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: ribbonVertex, fragmentShader: ribbonFragment, glslVersion: THREE.GLSL3, transparent: true,
      depthWrite: false, toneMapped: false, side: THREE.DoubleSide, uniforms: { color: { value: new THREE.Color() }, screen: { value: new THREE.Vector2(1, 1) }, width: { value: 4 } } }));
    line.name = 'Grenade Path';
    // A ring on the floor with a thin post in it, because a ring far away is seen from the side.
    const ring = new THREE.RingGeometry(0.13, 0.2, 32).rotateX(-Math.PI / 2), post = [0, Math.PI / 2].map(turn => new THREE.PlaneGeometry(0.02, 0.5).translate(0, 0.25, 0).rotateY(turn));
    const rings = new THREE.InstancedMesh(mergeGeometries([ring, ...post]),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, forceSinglePass: true }), MARKS);
    rings.name = 'Grenade Marks';
    line.frustumCulled = rings.frustumCulled = false;
    helpers = { group: new THREE.Group(), line, rings, path: null, color: new THREE.Color(), at: new THREE.Matrix4(), shown: {} };
    helpers.group.add(line, rings);
    scene.add(helpers.group);
  }
  const colorOf = slot => GRENADE_COLORS[slot] ?? FIRE_COLOR;
  function showPath(path, slot) {
    const { line } = helpers;
    line.visible = Boolean(path);
    if (!path || path === helpers.path) return;
    helpers.path = path;
    const { position, toward, side, along } = line.geometry.attributes, count = Math.min(PATH_POINTS, path.points.length / 3);
    const points = path.points.slice(0, count * 3);
    // The path starts in the eye, where it would be a line straight ahead and hide behind the crosshair. Its first metres are
    // drawn from beside the right hand instead.
    const ahead = Math.hypot(points[3] - points[0], points[5] - points[2]) || 1, rightX = -(points[5] - points[2]) / ahead, rightZ = (points[3] - points[0]) / ahead;
    for (let n = 0, flown = 0; n < count; n++) {
      if (n) flown += Math.hypot(path.points[n * 3] - path.points[n * 3 - 3], path.points[n * 3 + 1] - path.points[n * 3 - 2], path.points[n * 3 + 2] - path.points[n * 3 - 1]);
      if (flown >= 7) break;
      const share = (1 - flown / 7) ** 2;
      points[n * 3] += rightX * 0.22 * share;
      points[n * 3 + 1] -= 0.14 * share;
      points[n * 3 + 2] += rightZ * 0.22 * share;
    }
    for (let n = 0; n < count; n++) {
      const next = Math.min(n + 1, count - 1), back = Math.max(0, next - 1);
      for (let s = 0; s < 2; s++) {
        const at = n * 2 + s;
        for (let axis = 0; axis < 3; axis++) {
          position.array[at * 3 + axis] = points[n * 3 + axis];
          toward.array[at * 3 + axis] = points[n * 3 + axis] + points[next * 3 + axis] - points[back * 3 + axis];
        }
        side.array[at] = s ? 1 : -1;
        along.array[at] = n * 0.06;
      }
    }
    for (const attribute of [position, toward, side, along]) attribute.needsUpdate = true;
    line.geometry.setDrawRange(0, Math.max(0, count - 1) * 6);
    line.material.uniforms.color.value.setHex(colorOf(slot));
  }
  function putRing(count, x, y, z, scale, slot) {
    const { rings, at, color } = helpers;
    if (count >= MARKS) return count;
    rings.setMatrixAt(count, at.makeScale(scale, 1, scale).setPosition(x, y + 0.03, z));
    rings.setColorAt(count, color.setHex(colorOf(slot)));
    return count + 1;
  }
  /** The path of the grenade in the hand and rings where thrown ones went off, in the world. Returns whether that changes the picture. */
  function showHelpers(pose, width, height) {
    const path = pose?.utility?.preview ?? null, marks = pose?.utility?.marks ?? null;
    if (!path && !marks) {
      if (!helpers?.group.visible) return false;
      helpers.group.visible = false;
      return true;
    }
    if (!helpers) buildHelpers();
    const { group, line, rings, shown } = helpers, last = marks?.at(-1), number = marks?.length ?? 0;
    // Marks that lie there cost nothing: the picture only changes with them, the path or its size.
    if (group.visible && shown.path === path && shown.last === last && shown.number === number && shown.weapon === pose.weapon &&
        shown.width === width && shown.height === height) return false;
    Object.assign(shown, { path, last, number, weapon: pose.weapon, width, height });
    group.visible = true;
    line.material.uniforms.screen.value.set(width, height);
    showPath(path, pose.weapon);
    let count = 0;
    if (path) {
      count = putRing(count, path.end.x, path.end.y, path.end.z, 2, pose.weapon);
      for (let n = 0; n < path.bounces.length && n < 12; n++) count = putRing(count, ...path.bounces[n], 0.55, pose.weapon);
    }
    for (const { slot, x, y, z } of marks ?? NONE) count = putRing(count, x, y, z, 1.4, slot);
    rings.count = count;
    rings.instanceMatrix.needsUpdate = true;
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    return true;
  }

  return {
    /** Whether this frame has anything to draw over the world, so it needs a target whose depth can be read. */
    active: pose => Boolean(pose.utility) && timelineActive(pose.utility.timeline, pose.utilityTime),
    prepare,
    /** Before the world is drawn: gets ready for a grenade in the hand, and shakes the camera for an HE nearby. */
    begin(renderer, camera, pose) {
      shakeRoll = 0;
      shaken.set(0, 0, 0);
      const timeline = pose.utility?.timeline;
      if (timeline && timelineActive(timeline, pose.utilityTime)) idleFrames = 0;
      else if (++idleFrames === IDLE_FRAMES) releaseTargets();
      if (!timeline) return;
      if (!compiled && (timeline.effects.length || grenadeKind(pose.weapon))) prepare(renderer, camera);
      const { x, y, z } = camera.position, shake = timeline.effects.length ? cameraShake(timeline, x, y, z, pose.utilityTime) : null;
      if (!shake) return;
      camera.position.add(shaken.set(shake.x, shake.y, shake.z));
      camera.rotateZ(shakeRoll = shake.roll);
    },
    /** Puts the camera back after the frame, so nothing else takes the shake for its place. */
    end(camera) {
      if (!shakeRoll && !shaken.lengthSq()) return;
      camera.position.sub(shaken);
      camera.rotateZ(-shakeRoll);
      shakeRoll = 0;
      shaken.set(0, 0, 0);
    },
    /** The bodies to draw: grenades in the air, and the ones that lie there smoking or shooting. */
    grenades(pose) {
      const flying = pose.thrownGrenades ?? NONE, timeline = pose.utility?.timeline;
      if (!timeline?.effects.length) return flying;
      groundedBodies(timeline, pose.utilityTime, bodies);
      return bodies.length ? [...flying, ...bodies] : flying;
    },
    render,
    whiteOut,
    showHelpers,
    dispose() {
      for (const { texture } of volumes.values()) texture?.dispose();
      volumes.clear();
      releaseAfterImage();
      releaseDepth();
      for (const { target, geometry, march, composite } of layers ?? []) for (const part of [target, geometry, march.material, composite.material]) part?.dispose();
      for (const { geometry } of sprites?.groups ?? []) geometry.dispose();
      for (const part of [sprites?.rows, sprites?.material, assets?.atlas, assets?.noise, white?.material, quad]) part?.dispose();
      if (!helpers) return;
      helpers.group.removeFromParent();
      for (const { geometry, material } of [helpers.line, helpers.rings]) { geometry.dispose(); material.dispose(); }
      helpers.rings.dispose();
    },
  };
}

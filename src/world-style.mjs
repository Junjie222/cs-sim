// What a look does to the world itself, between the world's own drawing and its focus, blur and atmosphere: a grey, dark or one-colour
// world around the highlighted players, waves from kills, ink outlines, players seen through walls, film lights and the film's own
// shader. It works in the frame's own surface (frame-pipeline.mjs worldSource), whose depth it reads and leaves as it was, so whatever
// follows treats the result as the world. Nothing here is made, and nothing runs, while the look uses none of it (worldStyleIsNeutral).
import * as THREE from 'three';
import { LIGHT_COUNT, lightsOn, shaderOn } from './look-extra.mjs';
import { WAVE_LIMIT, wavesAt } from './look-cues.mjs';
import { createShaderPass } from './look-shader.mjs';
import { solidMesh } from './view-passes.mjs';

const CAST_LAYER = 25;   // weather uses 26 to 29 and the matte 30
const RAD = Math.PI / 180;

const vertexShader = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
// Colour and depth of the world drawn so far, and where a pixel is.
const readWorld = `
  uniform sampler2D worldColor;
  uniform highp sampler2D worldDepth;
  uniform vec2 worldSize, worldTexel, cameraRange, viewSpan;
  uniform mat4 cameraWorld;
  varying vec2 screenUv;
  vec2 worldUv(vec2 uv) { return clamp(uv * worldSize, vec2(0.5), worldSize - 0.5) * worldTexel; }
  // One over the distance along the view: 0 for the sky. It runs straight across a flat surface.
  float nearness(vec2 uv) {
    float stored = texture2D(worldDepth, worldUv(uv)).x;
    return stored >= 1.0 ? 0.0 : (1.0 - stored) / cameraRange.x + stored / cameraRange.y;
  }
  vec3 viewAt(vec2 uv, float near) { return vec3((uv * 2.0 - 1.0) * viewSpan, -1.0) / max(near, 1e-5); }
  vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  vec3 toScreen(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
  float grey(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }`;
const waveUniforms = `
  uniform vec4 waves[${WAVE_LIMIT}];
  uniform float waveLeft[${WAVE_LIMIT}];
  uniform int waveCount, waveStyle;
  uniform float waveAmount;
  uniform vec3 waveColor;`;

const paintFragment = `${readWorld}${waveUniforms}
  uniform float worldGrey, worldDark, worldFlat, worldShade, skyFlat;
  uniform vec3 worldTint, skyTint;
  void main() {
    vec4 drawn = texture2D(worldColor, worldUv(screenUv));
    vec3 color = drawn.rgb;
    float near = nearness(screenUv);
    bool sky = near <= 0.0;
    float reached = 0.0;
    if (waveCount > 0 && waveStyle != 2) {
      vec3 place = (cameraWorld * vec4(viewAt(screenUv, max(near, 1.0 / 90.0)), 1.0)).xyz;
      for (int i = 0; i < waveCount; i++) reached = max(reached, waveLeft[i] * (1.0 - smoothstep(waves[i].w - 2.5, waves[i].w, distance(place, waves[i].xyz))));
    }
    float dull = worldGrey, plain = sky ? 0.0 : worldFlat;
    if (waveStyle == 0) dull = max(dull, waveAmount * (1.0 - reached));
    else if (waveStyle == 1) dull = max(dull, waveAmount * reached);
    else if (waveStyle == 3 && !sky) plain = max(plain, waveAmount * reached);
    color = mix(color, vec3(grey(color)), dull);
    if (plain > 0.0) {
      // The surface's own light and dark, with most of the picture's range opened up, over one colour.
      float shade = clamp(pow(grey(drawn.rgb), 0.62) * 1.32, 0.0, 1.0);
      color = mix(color, worldTint * mix(1.0, shade, worldShade), plain);
    }
    if (sky) color = mix(color, skyTint, skyFlat);
    color *= 1.0 - worldDark * 0.94;
    gl_FragColor = vec4(color, drawn.a);
  }`;

const overFragment = `${readWorld}${waveUniforms}
  uniform float ink, inkStep;
  uniform vec3 inkTint;
  uniform vec2 pixel;
  // Each light in the camera's space: place and one over its reach, the way it points and its cone, and its colour with its strength.
  uniform vec4 lightPlace[${LIGHT_COUNT}], lightWay[${LIGHT_COUNT}];
  uniform vec3 lightTint[${LIGHT_COUNT}];
  uniform int lightCount;
  uniform float beams, seed;

  float grit(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  // How much of light \`i\` reaches a place: 0 at its reach, and nothing outside its cone.
  float lit(int i, vec3 toLight, float far) {
    float share = far * lightPlace[i].w;
    float fall = clamp(1.0 - share * share * share * share, 0.0, 1.0);
    fall = fall * fall / (1.0 + far * far * 0.12);
    if (lightWay[i].w < -0.999) return fall;
    return fall * smoothstep(lightWay[i].w, mix(lightWay[i].w, 1.0, 0.4), dot(-toLight / far, lightWay[i].xyz));
  }
  vec3 normalAt(vec2 uv, float near, vec3 place) {
    // From the nearer neighbour on each axis, so an edge does not bend the surface beside it.
    float l = nearness(uv - vec2(pixel.x, 0.0)), r = nearness(uv + vec2(pixel.x, 0.0));
    float d = nearness(uv - vec2(0.0, pixel.y)), u = nearness(uv + vec2(0.0, pixel.y));
    vec3 across = abs(l - near) < abs(r - near) ? place - viewAt(uv - vec2(pixel.x, 0.0), l) : viewAt(uv + vec2(pixel.x, 0.0), r) - place;
    vec3 along = abs(d - near) < abs(u - near) ? place - viewAt(uv - vec2(0.0, pixel.y), d) : viewAt(uv + vec2(0.0, pixel.y), u) - place;
    return normalize(cross(across, along));
  }
  // What stands between a surface and a light, as far as the picture shows it.
  float open(vec3 from, vec3 to, float shift) {
    float left = 1.0;
    for (int i = 0; i < 18; i++) {
      vec3 at = mix(from, to, (float(i) + shift) / 18.0);
      if (at.z > -0.05) break;
      vec2 uv = at.xy / -at.z / viewSpan * 0.5 + 0.5;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      float behind = -at.z - 1.0 / max(nearness(uv), 1e-5);
      if (behind > 0.04 && behind < 0.7) left -= 0.34;
      if (left <= 0.0) return 0.0;
    }
    return max(left, 0.0);
  }

  void main() {
    vec4 drawn = texture2D(worldColor, worldUv(screenUv));
    vec3 color = drawn.rgb;
    float near = nearness(screenUv);
    if (lightCount > 0) {
      float shift = grit(gl_FragCoord.xy + seed);
      vec3 place = viewAt(screenUv, max(near, 1.0 / 400.0));
      vec3 glow = vec3(0.0);
      if (near > 0.0) {
        vec3 normal = normalAt(screenUv, near, place);
        vec3 base = toLinear(color);
        // The surface's own colour, with the light the map has on it taken out as well as the picture allows.
        vec3 surface = base / (grey(base) + 0.09) * 0.36;
        for (int i = 0; i < lightCount; i++) {
          vec3 toLight = lightPlace[i].xyz - place;
          float far = max(length(toLight), 0.01);
          float falls = far * lightPlace[i].w < 1.0 ? lit(i, toLight, far) * max(dot(normal, toLight / far), 0.0) : 0.0;
          if (falls > 0.001) glow += surface * lightTint[i] * falls * open(place + normal * (0.03 + 0.004 / near), lightPlace[i].xyz, shift);
        }
      }
      if (beams > 0.0) {
        // Light on the air between the camera and the surface.
        float reach = min(length(place), 60.0);
        vec3 ray = normalize(place), air = vec3(0.0);
        for (int i = 0; i < lightCount; i++) {
          // Only the stretch of the ray inside the light's reach.
          float middle = dot(lightPlace[i].xyz, ray), limit = 1.0 / lightPlace[i].w;
          float aside = dot(lightPlace[i].xyz, lightPlace[i].xyz) - middle * middle;
          float span = sqrt(max(limit * limit - aside, 0.0));
          float from = max(middle - span, 0.0), to = min(middle + span, reach);
          if (to <= from) continue;
          float width = (to - from) / 20.0, sum = 0.0;
          for (int j = 0; j < 20; j++) {
            vec3 toLight = lightPlace[i].xyz - ray * (from + (float(j) + shift) * width);
            sum += lit(i, toLight, max(length(toLight), 0.05));
          }
          air += lightTint[i] * sum * width;
        }
        glow += air * beams * 0.05;
      }
      // Bright light rolls off instead of clipping.
      color = toScreen(1.0 - (1.0 - toLinear(color)) * exp(-glow));
    }
    if (waveCount > 0) {
      vec3 place = (cameraWorld * vec4(viewAt(screenUv, max(near, 1.0 / 90.0)), 1.0)).xyz;
      float ring = 0.0;
      if (near > 0.0) for (int i = 0; i < waveCount; i++) {
        float behind = waves[i].w - distance(place, waves[i].xyz);
        ring += waveLeft[i] * (behind > 0.0 ? exp(-behind * 1.1) : exp(behind * 9.0));
      }
      color = 1.0 - (1.0 - color) * exp(-waveColor * ring * waveAmount * (waveStyle == 2 ? 1.5 : 0.35));
    }
    if (ink > 0.0) {
      vec2 reach = pixel * inkStep;
      float bend = abs(nearness(screenUv + vec2(reach.x, 0.0)) + nearness(screenUv - vec2(reach.x, 0.0)) - 2.0 * near) +
        abs(nearness(screenUv + vec2(0.0, reach.y)) + nearness(screenUv - vec2(0.0, reach.y)) - 2.0 * near);
      float own = max(near, max(nearness(screenUv + reach), nearness(screenUv - reach)));
      float line = own > 0.0 ? smoothstep(0.012, 0.05, bend / own) * smoothstep(1.0 / 140.0, 1.0 / 60.0, own) : 0.0;
      color = mix(color, inkTint, line * ink);
    }
    gl_FragColor = vec4(color, drawn.a);
  }`;

const UP = new THREE.Vector3(0, 1, 0);
const place = new THREE.Vector3(), way = new THREE.Vector3(), anchor = new THREE.Vector3(), tint = new THREE.Color();

/**
 * The lights of a look in the camera's space, into the pass's uniforms. `player` ({ x, y, z, yaw }) carries the ones fixed to the
 * player. Returns how many are on.
 */
export function placeLights(look, camera, player, uniforms) {
  let count = 0;
  for (let n = 1; n <= LIGHT_COUNT; n++) {
    const power = look[`light${n}`];
    if (!(power > 0)) continue;
    place.set(look[`light${n}X`], look[`light${n}Y`], look[`light${n}Z`]);
    const yaw = look[`light${n}Yaw`] * RAD, pitch = look[`light${n}Pitch`] * RAD;
    way.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const holder = look[`light${n}On`];
    if (holder !== 'camera') {
      if (holder === 'player' && player) {
        place.applyAxisAngle(UP, player.yaw).add(anchor.set(player.x, player.y, player.z));
        way.applyAxisAngle(UP, player.yaw);
      }
      place.applyMatrix4(camera.matrixWorldInverse);
      way.transformDirection(camera.matrixWorldInverse);
    }
    const cone = look[`light${n}Cone`];
    uniforms.lightPlace.value[count].set(place.x, place.y, place.z, 1 / look[`light${n}Reach`]);
    uniforms.lightWay.value[count].set(way.x, way.y, way.z, cone >= 180 ? -1 : Math.cos(cone * RAD / 2));
    tint.set(look[`light${n}Color`]).multiplyScalar(power * 5);
    uniforms.lightTint.value[count].set(tint.r, tint.g, tint.b);
    count += 1;
  }
  return count;
}

const WAVE_STYLES = { colour: 0, drain: 1, light: 2, white: 3 };
const vectors = (length, Type) => Array.from({ length }, () => new Type());

/** True when the world gets a colour of its own, which the highlighted players then keep out of. */
export const paintsWorld = look => look.worldGrey > 0 || look.worldDark > 0 || look.worldFlat > 0 || look.skyFlat > 0 || (look.killWave > 0 && look.waveStyle !== 'light');

export function createWorldStyle() {
  const quadScene = new THREE.Scene(), quadCamera = new THREE.Camera();
  quadScene.name = 'WorldStyle';
  const shared = {
    worldColor: { value: null }, worldDepth: { value: null }, worldSize: { value: new THREE.Vector2(1, 1) }, worldTexel: { value: new THREE.Vector2(1, 1) },
    cameraRange: { value: new THREE.Vector2() }, viewSpan: { value: new THREE.Vector2() }, cameraWorld: { value: new THREE.Matrix4() },
    waves: { value: vectors(WAVE_LIMIT, THREE.Vector4) }, waveLeft: { value: new Array(WAVE_LIMIT).fill(0) }, waveCount: { value: 0 }, waveStyle: { value: 0 },
    waveAmount: { value: 0 }, waveColor: { value: new THREE.Color() },
  };
  const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ uniforms: { ...shared, ...uniforms }, vertexShader, fragmentShader, depthTest: false,
    depthWrite: false, toneMapped: false });
  const paint = pass(paintFragment, { worldGrey: { value: 0 }, worldDark: { value: 0 }, worldFlat: { value: 0 }, worldShade: { value: 0.5 }, skyFlat: { value: 0 },
    worldTint: { value: new THREE.Color() }, skyTint: { value: new THREE.Color() } });
  const over = pass(overFragment, { ink: { value: 0 }, inkStep: { value: 1 }, inkTint: { value: new THREE.Color() }, pixel: { value: new THREE.Vector2() },
    lightPlace: { value: vectors(LIGHT_COUNT, THREE.Vector4) }, lightWay: { value: vectors(LIGHT_COUNT, THREE.Vector4) }, lightTint: { value: vectors(LIGHT_COUNT, THREE.Vector3) },
    lightCount: { value: 0 }, beams: { value: 0 }, seed: { value: 0 } });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), paint);
  quad.frustumCulled = false;
  quadScene.add(quad);
  let flat, mark, sink;
  let userShader;
  const waves = [], marked = [];
  // Every light of the map also has to shine on the players' own layer. New ones are looked for when the map's list changes.
  let lightScene = null, lightChildren = -1;

  const setColor = (target, hex) => target.setStyle(hex, THREE.LinearSRGBColorSpace);
  function useImage(image, camera) {
    shared.worldColor.value = image.texture;
    shared.worldDepth.value = image.depthTexture;
    shared.worldSize.value.set(image.width, image.height);
    shared.worldTexel.value.set(1 / image.targetWidth, 1 / image.targetHeight);
    shared.cameraRange.value.set(camera.near, camera.far);
    const high = Math.tan(camera.fov * RAD / 2) / camera.zoom;
    shared.viewSpan.value.set(high * camera.aspect, high);
    shared.cameraWorld.value.copy(camera.matrixWorld);
  }
  function drawQuad(renderer, material) {
    quad.material = material;
    renderer.render(quadScene, quadCamera);
  }
  function lightLayer(scene) {
    if (scene === lightScene && scene.children.length === lightChildren) return;
    lightScene = scene;
    lightChildren = scene.children.length;
    scene.traverse(node => { if (node.isLight) node.layers.enable(CAST_LAYER); });
  }

  /** Runs `draw` with the camera seeing only the solid parts of `actors`, nothing cleared and no shadow drawn again. */
  function onlyActors(renderer, scene, camera, actors, draw) {
    marked.length = 0;
    for (const actor of actors) actor.traverseVisible(node => { if (solidMesh(node)) { node.layers.enable(CAST_LAYER); marked.push(node); } });
    if (!marked.length) return;
    lightLayer(scene);
    const { background, overrideMaterial } = scene;
    const { shadowMap } = renderer;
    const shadows = shadowMap?.autoUpdate;
    const mask = camera.layers.mask;
    try {
      scene.background = null;
      if (shadowMap) shadowMap.autoUpdate = false;
      camera.layers.set(CAST_LAYER);
      draw();
    } finally {
      camera.layers.mask = mask;
      if (shadowMap) shadowMap.autoUpdate = shadows;
      scene.background = background;
      scene.overrideMaterial = overrideMaterial;
      for (const node of marked) node.layers.disable(CAST_LAYER);
      marked.length = 0;
    }
  }

  function throughWalls(renderer, scene, camera, actors, look) {
    onlyActors(renderer, scene, camera, actors, () => {
      if (look.xray === 'tint') {
        // Where a player shows is marked first, so an arm behind his own chest is not "behind a wall".
        mark ??= new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false, polygonOffset: true,
          polygonOffsetFactor: -1, polygonOffsetUnits: -4, stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp });
        flat ??= new THREE.MeshBasicMaterial({ depthWrite: false, depthFunc: THREE.GreaterDepth, side: THREE.DoubleSide, toneMapped: false, fog: false, stencilWrite: true,
          stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc });
        flat.color.set(look.xrayColor);
        renderer.clear(false, false, true);
        scene.overrideMaterial = mark;
        renderer.render(scene, camera);
        scene.overrideMaterial = flat;
        renderer.render(scene, camera);
        renderer.clear(false, false, true);
        return;
      }
      // Drawn as if right at the lens, over everything; then their own depth is put back for the focus, the blur and the fog.
      const gl = renderer.getContext();
      gl.depthRange(0, 0.01);
      try { renderer.render(scene, camera); } finally { gl.depthRange(0, 1); }
      sink ??= new THREE.MeshBasicMaterial({ colorWrite: false, depthFunc: THREE.AlwaysDepth, toneMapped: false, fog: false });
      scene.overrideMaterial = sink;
      renderer.render(scene, camera);
    });
  }

  /**
   * Draws the look's part of the world into the surface that is bound now, which holds the world as drawn. `source` resolves that surface;
   * `actors` are the highlighted players' models; `take` is the take's clock and `film` the film's; `cues` the take's kills (look-cues.mjs).
   */
  function apply(renderer, { scene, camera, source, look, actors, take, film, cues, player, sun, sinceKill }) {
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try {
      wavesAt(cues?.kills, look, take, waves);
      shared.waveCount.value = waves.length;
      waves.forEach(({ x, y, z, radius, left }, index) => { shared.waves.value[index].set(x, y, z, radius); shared.waveLeft.value[index] = left; });
      shared.waveStyle.value = look.killWave > 0 ? WAVE_STYLES[look.waveStyle] : 2;
      shared.waveAmount.value = look.killWave;
      setColor(shared.waveColor.value, look.waveColor);
      if (paintsWorld(look)) {
        useImage(source.resolve(renderer), camera);
        const { uniforms } = paint;
        for (const name of ['worldGrey', 'worldDark', 'worldFlat', 'worldShade', 'skyFlat']) uniforms[name].value = look[name];
        setColor(uniforms.worldTint.value, look.worldColor);
        setColor(uniforms.skyTint.value, look.skyColor);
        drawQuad(renderer, paint);
        // The highlighted players are drawn once more over it, in their own colours, where they already were.
        onlyActors(renderer, scene, camera, actors, () => renderer.render(scene, camera));
      }
      if ((look.xray ?? 'off') !== 'off') throughWalls(renderer, scene, camera, actors, look);
      const lights = lightsOn(look);
      if (lights || look.ink > 0 || waves.length) {
        const image = source.resolve(renderer);
        useImage(image, camera);
        const { uniforms } = over;
        uniforms.ink.value = look.ink;
        uniforms.inkStep.value = Math.max(1, look.inkSize * image.height / 1080);
        setColor(uniforms.inkTint.value, look.inkColor);
        uniforms.pixel.value.set(1 / image.width, 1 / image.height);
        uniforms.lightCount.value = lights ? placeLights(look, camera, player, uniforms) : 0;
        uniforms.beams.value = look.lightBeams;
        uniforms.seed.value = Math.floor(film * 24) % 64 * 5.588238;
        drawQuad(renderer, over);
      }
      if (shaderOn(look)) (userShader ??= createShaderPass('world')).render(renderer, { image: () => source.resolve(renderer), camera, look, film, take, sun, sinceKill });
    } finally {
      shared.worldColor.value = shared.worldDepth.value = null;
      renderer.autoClear = autoClear;
    }
  }

  return { apply, dispose() {
    quad.geometry.dispose();
    for (const material of [paint, over, flat, mark, sink]) material?.dispose();
    userShader?.dispose();
  } };
}

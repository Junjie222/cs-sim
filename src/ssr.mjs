import * as THREE from 'three';

// Screen-space ray-traced reflections for the World page: glossy floors, wet ground and standing puddles. Every pixel of
// the world image traces its mirror ray through the frame's own depth buffer (a perspective-correct march in screen
// space, then a binary refine), so a puddle reflects the real map, the players and the sky above it. Rays that leave the
// screen fall back to the sky when the mirror direction itself lands on sky, and otherwise to the surface's own colour.
// Wet ground and puddles stay out from under roofs, read from the weather's top-down depth map of the map (weather.mjs).
// The frame pipeline hands in the world's colour (sRGB-encoded, tone mapped) and depth and binds the output target.

// Most marching steps per ray; short rays (a few screen pixels long) take as few as MIN_STEPS.
export const SSR_STEPS = 48;
export const SSR_MIN_STEPS = 8;
// Binary refinement steps after the march brackets a hit.
export const SSR_REFINE = 6;
// Longest reflection ray, in scene metres.
export const SSR_MAX_DISTANCE = 60;
// Fresnel at normal incidence: dielectric floors (stone, tile, painted metal) and water.
export const F0_DRY = 0.04;
export const F0_WATER = 0.02;
// Soaked porous surfaces (concrete, sand, wood) keep this much of their brightness at full wetness.
export const WET_DARKEN = 0.55;
// Puddle cover: the noise threshold at puddles 0 and 1 (the noise mostly sits between 0.2 and 0.8).
const PUDDLE_SPARSE = 0.85;
const PUDDLE_FLOODED = 0.25;

const clamp01 = value => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

/** True when the look turns on any reflections. */
export function reflectionsActive(look) {
  return Boolean(look) && (look.reflections > 0 || look.wetness > 0 || look.puddles > 0);
}

/** Schlick's Fresnel: the share of light a surface reflects at this cosine between the view ray and the normal. */
export function fresnelSchlick(cosTheta, f0) {
  const c = clamp01(cosTheta);
  return f0 + (1 - f0) * (1 - c) ** 5;
}

/** The puddle noise threshold for a 0-1 puddle amount; the shader keeps ground whose noise is above it as standing water. */
export function puddleCutoff(puddles) {
  return PUDDLE_SPARSE + (PUDDLE_FLOODED - PUDDLE_SPARSE) * clamp01(puddles);
}

/**
 * How a surface reflects, mirroring the shader: `up` is how level it is (0 wall or ceiling, 1 floor; only floors gloss or get
 * wet), `pool` how much of it lies under standing water and `cosTheta` the cosine between the view ray and its normal. Returns the reflected share `amount`, the
 * brightness `darken` left to the soaked surface and the `roughness` that blurs its reflection.
 */
export function surfaceReflectance({ reflections = 0, wetness = 0 } = {}, up, pool, cosTheta) {
  const level = clamp01(up);
  const water = clamp01(pool) * level;
  const wet = Math.max(clamp01(wetness) * level, water);
  const amount = Math.min(1, Math.max(clamp01(reflections) * level * fresnelSchlick(cosTheta, F0_DRY) * 0.8,
    (wet * 0.55 + water * 0.45) * fresnelSchlick(cosTheta, F0_WATER)));
  const roughness = (0.3 + (0.1 - 0.3) * wet) * (1 - water);
  return { amount, darken: 1 - (1 - WET_DARKEN) * wet, roughness };
}

/** View-space z (negative in front of the camera) of a depth-buffer value, for a three.js perspective projection. */
export function viewZFromDepth(depth, projection) {
  const e = projection.elements;
  return -e[14] / (depth * 2 - 1 + e[10]);
}

const vertexShader = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

const fragmentShader = `
  uniform sampler2D worldColor, worldDepth;
  uniform mat4 projection, projInverse, cameraWorld;
  uniform vec2 size;
  uniform float frame, jitterScale, reflections, wetness, puddles, puddleCutoff, near, maxDistance, roofReady;
  uniform mat4 roofMatrix;
  uniform sampler2D roofDepth;
  varying vec2 screenUv;

  const int STEPS = ${SSR_STEPS};
  const int REFINE = ${SSR_REFINE};
  const float SKY_DEPTH = 0.99999;

  vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

  // Interleaved gradient noise; the frame offset walks it while a temporal resolve averages it, and holds still otherwise.
  float noise(vec2 pixel) {
    pixel += 5.588238 * frame;
    return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
  }
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float valueNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  // Puddle shapes on the ground plane: metre-scale pools with smaller ragged edges.
  float puddleField(vec2 xz) { return valueNoise(xz * 0.35) * 0.65 + valueNoise(xz * 1.3 + 17.0) * 0.35; }

  // 1 in the open, 0 under a roof: the roof map's depth at this spot is the highest surface above it. Five taps soften
  // the edge at doorways and overhangs. Outside the map, or without one, everything is open.
  float openSky(vec3 world) {
    if (roofReady < 0.5) return 1.0;
    vec4 roof = roofMatrix * vec4(world, 1.0);
    vec3 ndc = roof.xyz / roof.w;
    vec2 uv = ndc.xy * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1.0;
    float depth = ndc.z * 0.5 + 0.5 - 0.0004;
    vec2 spread = 1.5 / vec2(textureSize(roofDepth, 0));
    float open = step(depth, texture2D(roofDepth, uv).r);
    open += step(depth, texture2D(roofDepth, uv + vec2(spread.x, 0.0)).r) + step(depth, texture2D(roofDepth, uv - vec2(spread.x, 0.0)).r);
    open += step(depth, texture2D(roofDepth, uv + vec2(0.0, spread.y)).r) + step(depth, texture2D(roofDepth, uv - vec2(0.0, spread.y)).r);
    return open / 5.0;
  }

  float depthAt(ivec2 texel) { return texelFetch(worldDepth, clamp(texel, ivec2(0), ivec2(size) - 1), 0).r; }
  float viewZ(float depth) { return -projection[3][2] / (depth * 2.0 - 1.0 + projection[2][2]); }
  vec3 viewAt(ivec2 texel) {
    vec4 point = projInverse * vec4((vec2(texel) + 0.5) / size * 2.0 - 1.0, depthAt(texel) * 2.0 - 1.0, 1.0);
    return point.xyz / point.w;
  }
  // The normal from depth: on each axis the neighbour on the same surface (the nearer depth) gives the tangent, so
  // silhouettes don't bend the normals of the surface in front of them.
  vec3 normalAt(ivec2 texel, vec3 p) {
    vec3 l = viewAt(texel - ivec2(1, 0)), r = viewAt(texel + ivec2(1, 0));
    vec3 d = viewAt(texel - ivec2(0, 1)), u = viewAt(texel + ivec2(0, 1));
    vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
    vec3 dy = abs(u.z - p.z) < abs(p.z - d.z) ? u - p : p - d;
    return normalize(cross(dx, dy));
  }
  float edgeFade(vec2 uv) {
    vec2 edge = min(uv, 1.0 - uv);
    return smoothstep(0.0, 0.06, min(edge.x, edge.y));
  }
  // The world colour around uv, blurred over radius pixels for rough surfaces.
  vec3 gather(vec2 uv, float radius, float angle) {
    vec3 sum = toLinear(texture2D(worldColor, uv).rgb);
    if (radius < 0.75) return sum;
    vec2 a = vec2(cos(angle), sin(angle)) * radius / size, b = vec2(-a.y, a.x);
    sum += toLinear(texture2D(worldColor, uv + a).rgb) + toLinear(texture2D(worldColor, uv - a).rgb);
    sum += toLinear(texture2D(worldColor, uv + b).rgb) + toLinear(texture2D(worldColor, uv - b).rgb);
    return sum / 5.0;
  }

  void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    vec4 base = texelFetch(worldColor, texel, 0);
    if (depthAt(texel) >= SKY_DEPTH) { gl_FragColor = base; return; }
    vec3 p = viewAt(texel);
    mat3 toWorld = mat3(cameraWorld);
    vec3 worldNormal = toWorld * normalAt(texel, p);
    float up = smoothstep(0.6, 0.92, worldNormal.y);
    float pool = 0.0;
    float sheltered = 1.0;
    if ((puddles > 0.0 || wetness > 0.0) && up > 0.0) {
      vec3 worldPoint = (cameraWorld * vec4(p, 1.0)).xyz;
      sheltered = openSky(worldPoint);
      // The ground one pixel covers, in metres: far away and at grazing angles it spans several puddles, so the edge widens
      // to it and the pools fade to their average cover instead of sparkling (the noise changes about once per metre).
      vec3 viewUp = vec3(cameraWorld[0][1], cameraWorld[1][1], cameraWorld[2][1]);
      float footprint = -p.z * 2.0 / (size.y * projection[1][1]) / max(abs(dot(normalize(p), viewUp)), 0.02);
      if (puddles > 0.0) pool = up * sheltered * smoothstep(puddleCutoff, puddleCutoff + max(0.05, footprint), puddleField(worldPoint.xz));
    }
    float wet = max(wetness * up * sheltered, pool);
    // Level floors reflect about the true vertical: depth-rebuilt normals wobble at a distance, water and tile don't.
    float level = smoothstep(0.9, 0.98, worldNormal.y);
    vec3 n = normalize(transpose(toWorld) * normalize(mix(worldNormal, vec3(0.0, 1.0, 0.0), level)));
    vec3 viewDir = normalize(p);
    float cosTheta = clamp(dot(-viewDir, n), 0.0, 1.0);
    float grazing = pow(1.0 - cosTheta, 5.0);
    // Only floors gloss: walls and ceilings keep their look (their depth-rebuilt normals are too rough to mirror cleanly).
    float amount = min(1.0, max(reflections * up * (${F0_DRY} + ${1 - F0_DRY} * grazing) * 0.8,
      (wet * 0.55 + pool * 0.45) * (${F0_WATER} + ${1 - F0_WATER} * grazing)));
    vec3 surface = toLinear(base.rgb) * (1.0 - ${1 - WET_DARKEN} * wet);
    if (amount < 0.002) { gl_FragColor = vec4(toSrgb(surface), base.a); return; }
    float roughness = mix(0.3, 0.1, wet) * (1.0 - pool);

    vec3 ray = reflect(viewDir, n);
    float spin = noise(gl_FragCoord.xy);
    if (roughness > 0.0 && jitterScale > 0.0) {
      vec3 wobble = vec3(spin, noise(gl_FragCoord.yx + 7.31), noise(gl_FragCoord.xy * 1.7 + 3.1)) * 2.0 - 1.0;
      ray = normalize(ray + wobble * roughness * 0.35 * jitterScale);
      if (dot(ray, n) < 0.0) ray = reflect(ray, n);
    }

    // March from just off the surface to maxDistance, stopping short of the near plane for rays that come back at the camera.
    vec3 origin = p + n * (0.004 - 0.002 * p.z);
    float rayLength = maxDistance;
    if (ray.z > 0.0) rayLength = min(rayLength, (-near * 1.5 - origin.z) / ray.z);
    vec3 hit = vec3(0.0);
    float confidence = 0.0;
    if (rayLength > 0.01) {
      vec3 endPoint = origin + ray * rayLength;
      vec4 h0 = projection * vec4(origin, 1.0), h1 = projection * vec4(endPoint, 1.0);
      float k0 = 1.0 / h0.w, k1 = 1.0 / h1.w;
      vec2 s0 = h0.xy * k0 * 0.5 + 0.5, s1 = h1.xy * k1 * 0.5 + 0.5;
      // Only the part of the ray on screen is marched.
      vec2 delta = s1 - s0;
      float exitT = 1.0;
      if (delta.x > 0.0) exitT = min(exitT, (1.0 - s0.x) / delta.x); else if (delta.x < 0.0) exitT = min(exitT, -s0.x / delta.x);
      if (delta.y > 0.0) exitT = min(exitT, (1.0 - s0.y) / delta.y); else if (delta.y < 0.0) exitT = min(exitT, -s0.y / delta.y);
      int steps = int(clamp(length(delta * size) * exitT / 3.0, ${SSR_MIN_STEPS}.0, float(STEPS)));
      float stepT = exitT / float(steps);
      float lastT = 0.0, lastZ = origin.z, hitT = -1.0;
      for (int i = 0; i < STEPS; i++) {
        if (i >= steps) break;
        float t = stepT * (float(i) + 0.5 + spin * 0.5);
        // z / w and 1 / w are linear in screen space, so the ray's own depth comes back perspective-correct.
        float k = mix(k0, k1, t);
        float rayZ = mix(origin.z * k0, endPoint.z * k1, t) / k;
        vec2 s = mix(s0, s1, t);
        float sceneDepth = depthAt(ivec2(s * size));
        float behind = viewZ(sceneDepth) - rayZ;
        // A surface is "thick" enough to stop the ray when the ray's last step fits inside it.
        float thickness = max(0.3 + 0.02 * -rayZ, abs(rayZ - lastZ) * 1.5);
        if (behind > 0.0 && behind < thickness && sceneDepth < SKY_DEPTH) { hitT = t; break; }
        lastT = t;
        lastZ = rayZ;
      }
      if (hitT > 0.0) {
        float low = lastT, high = hitT;
        for (int j = 0; j < REFINE; j++) {
          float mid = 0.5 * (low + high);
          float k = mix(k0, k1, mid);
          float rayZ = mix(origin.z * k0, endPoint.z * k1, mid) / k;
          if (viewZ(depthAt(ivec2(mix(s0, s1, mid) * size))) - rayZ > 0.0) high = mid; else low = mid;
        }
        vec2 uv = mix(s0, s1, high);
        float blur = clamp(roughness * length((uv - screenUv) * size) * 0.25, 0.0, 14.0);
        hit = gather(uv, blur, spin * 6.2831853);
        confidence = edgeFade(uv) * (1.0 - smoothstep(0.75, 1.0, high));
      }
    }
    // Missed rays: a mirror direction that lands on the sky reflects that sky; anything else keeps the surface's own colour.
    vec3 missed = surface * 0.8;
    vec4 skyClip = projection * vec4(ray, 0.0);
    if (skyClip.w > 0.0) {
      vec2 skyUv = skyClip.xy / skyClip.w * 0.5 + 0.5;
      if (all(greaterThan(skyUv, vec2(0.0))) && all(lessThan(skyUv, vec2(1.0))) && depthAt(ivec2(skyUv * size)) >= SKY_DEPTH)
        missed = mix(missed, toLinear(texture2D(worldColor, skyUv).rgb), edgeFade(skyUv));
    }
    vec3 reflected = mix(missed, hit, confidence);
    gl_FragColor = vec4(toSrgb(mix(surface, reflected, amount)), base.a);
  }
`;

export function createScreenReflections() {
  const uniforms = {
    worldColor: { value: null }, worldDepth: { value: null },
    projection: { value: new THREE.Matrix4() }, projInverse: { value: new THREE.Matrix4() }, cameraWorld: { value: new THREE.Matrix4() },
    size: { value: new THREE.Vector2(1, 1) },
    frame: { value: 0 }, jitterScale: { value: 0 },
    reflections: { value: 0 }, wetness: { value: 0 }, puddles: { value: 0 }, puddleCutoff: { value: puddleCutoff(0) },
    near: { value: 0.05 }, maxDistance: { value: SSR_MAX_DISTANCE },
    roofReady: { value: 0 }, roofMatrix: { value: new THREE.Matrix4() }, roofDepth: { value: null },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false });
  const scene = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  let frameIndex = 0;

  return {
    /**
     * Draws the world `color` with its reflections into the bound target. `depth` is the world's depth texture, `camera`
     * the (unjittered) world camera and `temporal` whether a temporal resolve follows, which lets the rays jitter per frame.
     * `shelter` is the weather's roof map ({ matrix, depth }), which keeps covered floors dry. Returns false, drawing
     * nothing, when the look has no reflections.
     */
    render(renderer, { color, depth, width, height, camera, look, temporal = false, shelter = null } = {}) {
      if (!reflectionsActive(look) || !color || !depth || !camera) return false;
      uniforms.worldColor.value = color;
      uniforms.worldDepth.value = depth;
      uniforms.projection.value.copy(camera.projectionMatrix);
      uniforms.projInverse.value.copy(camera.projectionMatrixInverse);
      uniforms.cameraWorld.value.copy(camera.matrixWorld);
      uniforms.size.value.set(Math.max(1, width), Math.max(1, height));
      frameIndex = temporal ? (frameIndex + 1) % 64 : 0;
      uniforms.frame.value = frameIndex;
      uniforms.jitterScale.value = temporal ? 1 : 0;
      uniforms.reflections.value = clamp01(look.reflections);
      uniforms.wetness.value = clamp01(look.wetness);
      uniforms.puddles.value = clamp01(look.puddles);
      uniforms.puddleCutoff.value = puddleCutoff(look.puddles);
      uniforms.near.value = camera.near ?? 0.05;
      uniforms.roofReady.value = shelter?.depth ? 1 : 0;
      uniforms.roofDepth.value = shelter?.depth ?? null;
      if (shelter?.matrix) uniforms.roofMatrix.value.copy(shelter.matrix);
      const { autoClear } = renderer;
      renderer.autoClear = false;
      try { renderer.render(scene, screenCamera); } finally { renderer.autoClear = autoClear; }
      return true;
    },
    dispose() { quad.geometry.dispose(); material.dispose(); },
  };
}

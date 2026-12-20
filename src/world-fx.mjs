import * as THREE from 'three';

// Screen-space atmosphere for the World tab: ambient occlusion, height fog and light shafts, drawn on the world
// image before the first-person viewmodel. The frame pipeline hands in the world's colour (sRGB-encoded, already
// tone mapped) and its depth, binds the output target, and this draws the finished world image into it.
// All the maths runs in linear light and the result goes back out sRGB-encoded, like the input.

// The largest AO search radius, in pixels of a 1080-pixel-tall frame: wider radii only add noise with this few taps.
const AO_MAX_RADIUS = 120;
// Bilateral blur radius for the half-resolution AO, in half-resolution pixels of a 1080-pixel-tall frame.
const AO_BLUR_RADIUS = 4;
const AO_BLUR_LIMIT = 12;
// Shapes the blurred visibility: open surfaces stay at 1 and creases darken faster than the raw cosine term.
const AO_POWER = '1.6';
// Height fog extinction per metre at the layer for heightFog 1; the slider is squared so 0.3 is a light haze
// (about 70% of the light survives 100 m at the layer) and 1 a thick bank (2% survives 100 m).
const FOG_DENSITY = 0.04;
// fogFalloff 0..1 maps geometrically onto 0.02..0.6 per metre, so the slider feels even across the range.
const FOG_FALLOFF_MIN = 0.02;
const FOG_FALLOFF_MAX = 0.6;
// Below this falloff times height change the closed form loses precision, so the series takes over.
const FOG_SERIES_LIMIT = 0.01;
// Caps the density exponent far below the layer: the fog is opaque long before, and exp() would overflow.
const FOG_EXPONENT_LIMIT = 60;
const SHAFT_SAMPLES = 64;
const SHAFT_DECAY = 0.96;
// Depths at or past this count as sky for the shaft mask.
const SHAFT_SKY_DEPTH = 0.9999;
// Linear distance written for sky in the AO buffer, past anything real so the blur never mixes sky into geometry.
const SKY_DISTANCE = 60000;
const DEFAULT_FOG_COLOR = '#9ba8b5';
// Made once: a regex literal inside render() would build a new RegExp every frame.
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** True when the look turns on any of the world effects. */
export function worldFxActive(look) {
  return Boolean(look) && (look.heightFog > 0 || look.shafts > 0 || look.ao > 0);
}

/**
 * Optical depth of exponential height fog, density(y) = density * exp(-falloff * (y - fogHeight)), along a straight ray
 * `distance` metres long from height `cameraY` to `surfaceY`. `density` is extinction per metre at the layer and
 * `falloff` the rate per metre. Mirrors the shader's closed form, including its near-horizontal series.
 */
export function heightFogOpticalDepth(cameraY, surfaceY, distance, density, fogHeight, falloff) {
  if (!(distance > 0) || !(density > 0)) return 0;
  const rate = Math.max(0, falloff || 0);
  // Integrating up from the lower end keeps every exponential at or below 1 except the density at that end.
  const low = Math.min(cameraY, surfaceY);
  const x = rate * Math.abs(surfaceY - cameraY);
  const spread = x < FOG_SERIES_LIMIT ? 1 - x / 2 + x * x / 6 : (1 - Math.exp(-x)) / x;
  return density * distance * Math.exp(Math.min(-rate * (low - fogHeight), FOG_EXPONENT_LIMIT)) * spread;
}

const clamp01 = value => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
const srgbToLinear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

const vertexShader = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

const commonShader = `
  uniform sampler2D worldColor, worldDepth;
  uniform mat4 projInverse, cameraWorld;
  uniform vec2 fullSize, halfSize;
  uniform float frame;
  varying vec2 screenUv;

  // Interleaved gradient noise; the frame offset walks it over time so a temporal resolve can average it away.
  float gradientNoise(vec2 pixel) {
    pixel += 5.588238 * frame;
    return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
  }

  // View-space position of a full-resolution texel. Past the edge it reuses the edge depth but keeps its own screen
  // position, so edge normals never collapse to zero.
  vec3 viewAt(ivec2 texel) {
    float depth = texelFetch(worldDepth, clamp(texel, ivec2(0), ivec2(fullSize) - 1), 0).r;
    vec4 point = projInverse * vec4((vec2(texel) + 0.5) / fullSize * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return point.xyz / point.w;
  }
`;

// Ground-truth AO (Jimenez et al. 2016, after XeGTAO) at half resolution: two slices around the view vector, each
// marched both ways across the screen for the highest horizon, then the visible arc between the horizons is integrated
// against the normal.
// Writes visibility in R and the linear view distance in G for the depth-aware blur and upsample.
const aoShader = `
  ${commonShader}
  uniform float radius, projScale, maxRadius, minRadius;
  const float PI = 3.14159265;
  const float HALF_PI = 1.57079633;
  const int SLICES = 2;
  const int STEPS = 8;

  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    ivec2 texel = min(pixel * 2, ivec2(fullSize) - 1);
    if (texelFetch(worldDepth, texel, 0).r >= 1.0) {
      gl_FragColor = vec4(1.0, ${SKY_DISTANCE.toFixed(1)}, 0.0, 1.0);
      return;
    }
    vec3 center = viewAt(texel);
    float viewDistance = -center.z;
    // Normals from whichever neighbour on each axis is closer in depth, so silhouettes do not bend them. On the first and
    // last row and column only the neighbour inside the frame is real: the one past the edge repeats the edge depth,
    // always looks closest, and would turn the edge pixels toward the camera.
    ivec2 last = ivec2(fullSize) - 1;
    vec3 left = viewAt(texel - ivec2(1, 0)), right = viewAt(texel + ivec2(1, 0));
    vec3 below = viewAt(texel - ivec2(0, 1)), above = viewAt(texel + ivec2(0, 1));
    bool useRight = texel.x == 0 || (texel.x < last.x && abs(right.z - center.z) < abs(center.z - left.z));
    bool useAbove = texel.y == 0 || (texel.y < last.y && abs(above.z - center.z) < abs(center.z - below.z));
    vec3 dx = useRight ? right - center : center - left;
    vec3 dy = useAbove ? above - center : center - below;
    // Divided rather than normalize(): an edge-on surface can give a zero cross product, and a NaN here would spread
    // through the blur (NaN times a zero weight is still NaN).
    vec3 normal = cross(dx, dy);
    normal /= max(length(normal), 1e-20);
    // A hair toward the camera, so depth steps on distant flat ground do not shade the ground itself.
    center *= 0.9992;
    vec3 viewVec = normalize(-center);
    // Slices are spread evenly around the view vector, not around the screen axis. Away from the frame centre the two
    // differ, and even screen angles left flat floors and walls near the edges up to 5% dark.
    vec3 sliceX = normalize(cross(vec3(0.0, 1.0, 0.0), viewVec));
    vec3 sliceY = cross(viewVec, sliceX);

    float radiusPx = min(radius * projScale / viewDistance, maxRadius);
    // Fades out where the radius shrinks under a few pixels and where depth precision runs out.
    float fade = smoothstep(minRadius, minRadius * 3.0, radiusPx) * (1.0 - smoothstep(200.0, 400.0, viewDistance));
    if (fade <= 0.0) {
      gl_FragColor = vec4(1.0, viewDistance, 0.0, 1.0);
      return;
    }
    // Occluders count fully up to 38% of the radius and fade to nothing at the radius.
    float falloffRange = 0.615 * radius;
    float falloffMul = -1.0 / falloffRange;
    float falloffAdd = (radius - falloffRange) / falloffRange + 1.0;
    // The nearest tap sits two full-resolution pixels (one AO pixel) out. Taps snap to pixel centres, and closer in the
    // snap turns them off the slice enough to read grazing flat ground as a slight rise and speckle it dark.
    float minStep = 2.0 / radiusPx;
    vec2 texelCenter = vec2(texel) + 0.5;
    float sliceNoise = gradientNoise(vec2(pixel));
    float stepNoise = gradientNoise(vec2(pixel) + vec2(47.0, 17.0));

    float visibility = 0.0;
    for (int slice = 0; slice < SLICES; slice++) {
      float phi = (float(slice) + sliceNoise) * (PI / float(SLICES));
      vec3 orthoDirection = cos(phi) * sliceX + sin(phi) * sliceY;
      // The slice's direction on screen: the same plane through the eye, met where the depth along the view ray is zero.
      vec2 omega = normalize(orthoDirection.xy - viewVec.xy * (orthoDirection.z / max(viewVec.z, 1e-3)));
      vec3 axis = normalize(cross(orthoDirection, viewVec));
      vec3 projectedNormal = normal - axis * dot(normal, axis);
      float projectedLength = length(projectedNormal);
      float cosNormal = clamp(dot(projectedNormal, viewVec) / max(projectedLength, 1e-4), 0.0, 1.0);
      float n = (dot(orthoDirection, projectedNormal) < 0.0 ? -1.0 : 1.0) * acos(cosNormal);
      float lowCos0 = cos(n + HALF_PI);
      float lowCos1 = cos(n - HALF_PI);
      float horizonCos0 = lowCos0;
      float horizonCos1 = lowCos1;
      for (int tap = 0; tap < STEPS; tap++) {
        float jitter = fract(stepNoise + float(slice + tap * SLICES) * 0.6180339887);
        float s = (float(tap) + jitter) / float(STEPS);
        // Squared spacing puts more taps close to the pixel, where small creases are.
        s = s * s + minStep;
        vec2 reach = omega * (s * radiusPx);
        vec3 delta0 = viewAt(ivec2(floor(texelCenter + reach))) - center;
        vec3 delta1 = viewAt(ivec2(floor(texelCenter - reach))) - center;
        float length0 = max(length(delta0), 1e-5);
        float length1 = max(length(delta1), 1e-5);
        float weight0 = clamp(length0 * falloffMul + falloffAdd, 0.0, 1.0);
        float weight1 = clamp(length1 * falloffMul + falloffAdd, 0.0, 1.0);
        horizonCos0 = max(horizonCos0, mix(lowCos0, dot(delta0 / length0, viewVec), weight0));
        horizonCos1 = max(horizonCos1, mix(lowCos1, dot(delta1 / length1, viewVec), weight1));
      }
      projectedLength = mix(projectedLength, 1.0, 0.05);
      float h0 = -acos(clamp(horizonCos1, -1.0, 1.0));
      float h1 = acos(clamp(horizonCos0, -1.0, 1.0));
      h0 = n + clamp(h0 - n, -HALF_PI, HALF_PI);
      h1 = n + clamp(h1 - n, -HALF_PI, HALF_PI);
      float arc0 = (cosNormal + 2.0 * h0 * sin(n) - cos(2.0 * h0 - n)) * 0.25;
      float arc1 = (cosNormal + 2.0 * h1 * sin(n) - cos(2.0 * h1 - n)) * 0.25;
      visibility += projectedLength * (arc0 + arc1);
    }
    // No clamp at 1: on grazing surfaces one pixel's two slices can overshoot 1, and they only average back to 1 in
    // the blur if the overshoot is kept. Clamping here would leave flat ground speckled dark.
    visibility = max(visibility / float(SLICES), 0.0);
    gl_FragColor = vec4(mix(1.0, visibility, fade), viewDistance, 0.0, 1.0);
  }
`;

// One axis of a separable bilateral blur over the half-resolution AO. A neighbour counts when its depth lies on the
// plane through the centre: inverse depth is linear across a plane on screen, so the test holds for grazing ground too.
const aoBlurShader = `
  uniform sampler2D aoInput;
  uniform vec2 halfSize, blurAxis;
  uniform float blurRadius;

  vec2 aoAt(ivec2 pixel) {
    return texelFetch(aoInput, clamp(pixel, ivec2(0), ivec2(halfSize) - 1), 0).rg;
  }

  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    ivec2 axis = ivec2(blurAxis);
    vec2 center = aoAt(pixel);
    if (center.g >= ${(SKY_DISTANCE * 0.8).toFixed(1)}) {
      gl_FragColor = vec4(center, 0.0, 1.0);
      return;
    }
    float inverseDepth = 1.0 / center.g;
    float before = 1.0 / aoAt(pixel - axis).g;
    float after = 1.0 / aoAt(pixel + axis).g;
    float slope = abs(after - inverseDepth) < abs(inverseDepth - before) ? after - inverseDepth : inverseDepth - before;
    float sigma = blurRadius * 0.5 + 0.5;
    float sum = center.r;
    float total = 1.0;
    for (int i = 1; i <= ${AO_BLUR_LIMIT}; i++) {
      if (float(i) > blurRadius) break;
      float spatial = exp(-float(i * i) / (2.0 * sigma * sigma));
      for (int side = -1; side <= 1; side += 2) {
        vec2 tap = aoAt(pixel + axis * (i * side));
        float expected = inverseDepth + slope * float(i * side);
        // Relative depth error against the plane; 3% and more is another surface.
        float error = abs(1.0 / tap.g - expected) / inverseDepth;
        float weight = spatial * max(0.0, 1.0 - error / 0.03);
        sum += tap.r * weight;
        total += weight;
      }
    }
    gl_FragColor = vec4(sum / total, center.g, 0.0, 1.0);
  }
`;

// Half-resolution shaft source: sky seen near the sun, by its brightness. A 2x2 average keeps pillar edges smooth.
const shaftMaskShader = `
  ${commonShader}
  uniform vec3 sunDirection;

  float skyLight(ivec2 texel) {
    texel = min(texel, ivec2(fullSize) - 1);
    if (texelFetch(worldDepth, texel, 0).r < ${SHAFT_SKY_DEPTH}) return 0.0;
    return dot(sRGBTransferEOTF(texelFetch(worldColor, texel, 0)).rgb, vec3(0.2126, 0.7152, 0.0722));
  }

  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    ivec2 texel = pixel * 2;
    float light = (skyLight(texel) + skyLight(texel + ivec2(1, 0)) + skyLight(texel + ivec2(0, 1)) +
      skyLight(texel + ivec2(1, 1))) * 0.25;
    vec2 uv = (vec2(pixel) + 0.5) / halfSize;
    vec4 farPoint = projInverse * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec3 direction = normalize(mat3(cameraWorld) * (farPoint.xyz / farPoint.w));
    float closeness = pow(max(dot(direction, sunDirection), 0.0), 12.0);
    gl_FragColor = vec4(light * closeness, 0.0, 0.0, 1.0);
  }
`;

// Radial blur of the mask toward the sun, with a per-pixel start offset so the fixed taps do not band.
const shaftBlurShader = `
  ${commonShader}
  uniform sampler2D shaftMask;
  uniform vec2 sunUv;

  void main() {
    vec2 uv = gl_FragCoord.xy / halfSize;
    vec2 stride = (sunUv - uv) / float(${SHAFT_SAMPLES});
    vec2 position = uv + stride * gradientNoise(gl_FragCoord.xy);
    float decay = 1.0;
    float sum = 0.0;
    float total = 0.0;
    for (int i = 0; i < ${SHAFT_SAMPLES}; i++) {
      sum += texture2D(shaftMask, position).r * decay;
      total += decay;
      decay *= ${SHAFT_DECAY};
      position += stride;
    }
    gl_FragColor = vec4(sum / total, 0.0, 0.0, 1.0);
  }
`;

// The full-resolution pass: AO, then height fog, then shafts, in linear light.
const compositeShader = `
  ${commonShader}
  uniform sampler2D aoTexture, shaftTexture;
  uniform vec3 viewOrigin, fogColor, sunDirection, sunColor;
  uniform float aoStrength, fogDensity, fogFalloff, fogHeight, sunVisible, farDistance, shaftStrength;

  // Closed form of the integral of fogDensity * exp(-fogFalloff * (y - fogHeight)) along the ray, taken up from its
  // lower end so only that end's density can grow large. heightFogOpticalDepth in world-fx.mjs is the same sum.
  float fogOpticalDepth(float startY, float endY, float rayLength) {
    float low = min(startY, endY);
    float x = fogFalloff * abs(endY - startY);
    float spread = x < ${FOG_SERIES_LIMIT} ? 1.0 - x * 0.5 + x * x / 6.0 : (1.0 - exp(-x)) / x;
    return fogDensity * rayLength * exp(min(-fogFalloff * (low - fogHeight), ${FOG_EXPONENT_LIMIT.toFixed(1)})) * spread;
  }

  // Depth-aware upsample: the four half-resolution AO samples around the pixel, weighted bilinearly and by how well
  // their depth matches, so dark edges stay on the surface that made them.
  float upsampleAo(ivec2 texel, float viewDistance) {
    // Half-resolution sample i was taken at full-resolution texel 2i.
    vec2 position = vec2(texel) * 0.5;
    ivec2 base = ivec2(floor(position));
    vec2 f = position - floor(position);
    ivec2 last = ivec2(halfSize) - 1;
    vec2 a = texelFetch(aoTexture, clamp(base, ivec2(0), last), 0).rg;
    vec2 b = texelFetch(aoTexture, clamp(base + ivec2(1, 0), ivec2(0), last), 0).rg;
    vec2 c = texelFetch(aoTexture, clamp(base + ivec2(0, 1), ivec2(0), last), 0).rg;
    vec2 d = texelFetch(aoTexture, clamp(base + ivec2(1, 1), ivec2(0), last), 0).rg;
    vec4 weights = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) /
      (0.002 + abs(vec4(a.g, b.g, c.g, d.g) - viewDistance) / viewDistance);
    return dot(weights, vec4(a.r, b.r, c.r, d.r)) / dot(weights, vec4(1.0));
  }

  void main() {
    ivec2 texel = ivec2(min(floor(screenUv * fullSize), fullSize - 1.0));
    // The exact texel, so a pass with nothing to do returns the world image bit for bit.
    vec4 source = texelFetch(worldColor, texel, 0);
    vec3 color = sRGBTransferEOTF(source).rgb;
    float depth = texelFetch(worldDepth, texel, 0).r;
    bool sky = depth >= 1.0;
    vec4 point = projInverse * vec4((vec2(texel) + 0.5) / fullSize * 2.0 - 1.0, sky ? 1.0 : depth * 2.0 - 1.0, 1.0);
    vec3 viewPosition = point.xyz / point.w;
    // The power curve keeps open surfaces clean and deepens real creases.
    if (aoStrength > 0.0 && !sky) color *= mix(1.0, pow(clamp(upsampleAo(texel, -viewPosition.z), 0.0, 1.0), ${AO_POWER}), aoStrength);
    if (fogDensity > 0.0) {
      vec3 direction = normalize(mat3(cameraWorld) * viewPosition);
      float rayLength = sky ? farDistance : length(viewPosition);
      float transmittance = exp(-fogOpticalDepth(viewOrigin.y, viewOrigin.y + direction.y * rayLength, rayLength));
      vec3 inscatter = fogColor + sunColor * (pow(max(dot(direction, sunDirection), 0.0), 8.0) * 0.6 * sunVisible);
      color = color * transmittance + inscatter * (1.0 - transmittance);
    }
    if (shaftStrength > 0.0) color += sunColor * (shaftStrength * texture2D(shaftTexture, screenUv).r);
    gl_FragColor = sRGBTransferOETF(vec4(clamp(color, 0.0, 1.0), source.a));
  }
`;

export function createWorldEffects() {
  const scene = new THREE.Scene();
  scene.name = 'WorldEffectsPost';
  const screenCamera = new THREE.Camera();
  // Shared by every pass: the same uniform objects, so one update per frame reaches them all.
  const shared = {
    worldColor: { value: null },
    worldDepth: { value: null },
    projInverse: { value: new THREE.Matrix4() },
    cameraWorld: { value: new THREE.Matrix4() },
    fullSize: { value: new THREE.Vector2(1, 1) },
    halfSize: { value: new THREE.Vector2(1, 1) },
    frame: { value: 0 },
    sunDirection: { value: new THREE.Vector3(0, 1, 0) },
  };
  const pass = (name, fragmentShader, uniforms) => new THREE.ShaderMaterial({
    name, uniforms: { ...shared, ...uniforms }, vertexShader, fragmentShader,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const aoMaterial = pass('WorldFxAo', aoShader, {
    radius: { value: 0.8 }, projScale: { value: 1 }, maxRadius: { value: AO_MAX_RADIUS }, minRadius: { value: 1 },
  });
  const aoBlurMaterial = pass('WorldFxAoBlur', aoBlurShader, {
    aoInput: { value: null }, blurAxis: { value: new THREE.Vector2(1, 0) }, blurRadius: { value: AO_BLUR_RADIUS },
  });
  const shaftMaskMaterial = pass('WorldFxShaftMask', shaftMaskShader, {});
  const shaftBlurMaterial = pass('WorldFxShaftBlur', shaftBlurShader, {
    shaftMask: { value: null }, sunUv: { value: new THREE.Vector2(0.5, 0.5) },
  });
  const compositeMaterial = pass('WorldFxComposite', compositeShader, {
    aoTexture: { value: null }, shaftTexture: { value: null },
    viewOrigin: { value: new THREE.Vector3() }, fogColor: { value: new THREE.Vector3() },
    sunColor: { value: new THREE.Vector3() },
    aoStrength: { value: 0 }, fogDensity: { value: 0 }, fogFalloff: { value: 0.1 }, fogHeight: { value: 0 },
    sunVisible: { value: 0 }, farDistance: { value: 450 }, shaftStrength: { value: 0 },
  });
  const materials = [aoMaterial, aoBlurMaterial, shaftMaskMaterial, shaftBlurMaterial, compositeMaterial];
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compositeMaterial);
  quad.frustumCulled = false;
  scene.add(quad);

  // Half-resolution targets, made on first use and resized with the frame.
  const targets = {};
  function halfTarget(name, width, height, filter) {
    let target = targets[name];
    if (!target) {
      target = targets[name] = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, generateMipmaps: false,
        minFilter: filter, magFilter: filter,
      });
      target.texture.name = `WorldFx.${name}`;
    } else if (target.width !== width || target.height !== height) target.setSize(width, height);
    return target;
  }

  const sunPoint = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const viewInverse = new THREE.Matrix4();
  let fogColorHex = '';

  function draw(renderer, material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(scene, screenCamera);
  }

  /** How much the shafts show for this sun, 0 when it is behind the camera or well off screen. Sets sunUv. */
  function shaftFade(camera, direction) {
    forward.set(0, 0, -1).transformDirection(camera.matrixWorld);
    const facing = forward.dot(direction);
    if (facing <= 0) return 0;
    viewInverse.copy(camera.matrixWorld).invert();
    sunPoint.setFromMatrixPosition(camera.matrixWorld).addScaledVector(direction, camera.far).applyMatrix4(viewInverse);
    if (sunPoint.z >= 0) return 0;
    sunPoint.applyMatrix4(camera.projectionMatrix);
    const u = sunPoint.x * 0.5 + 0.5;
    const v = sunPoint.y * 0.5 + 0.5;
    shaftBlurMaterial.uniforms.sunUv.value.set(u, v);
    const outside = Math.max(0, -u, u - 1, -v, v - 1);
    return THREE.MathUtils.smoothstep(facing, 0.05, 0.35) * (1 - THREE.MathUtils.smoothstep(outside, 0.15, 0.6));
  }

  function render(renderer, { color, depth, width, height, camera, look, time = 0, sun } = {}) {
    if (!worldFxActive(look) || !color || !depth || !camera || !(width > 0) || !(height > 0)) return false;
    const ao = clamp01(look.ao);
    const heightFog = clamp01(look.heightFog);
    const shafts = clamp01(look.shafts);
    const scale = height / 1080;
    const halfWidth = Math.max(1, Math.ceil(width / 2));
    const halfHeight = Math.max(1, Math.ceil(height / 2));
    const sunOn = Boolean(sun?.visible && sun.direction && sun.color);

    shared.worldColor.value = color;
    shared.worldDepth.value = depth;
    shared.projInverse.value.copy(camera.projectionMatrixInverse);
    shared.cameraWorld.value.copy(camera.matrixWorld);
    shared.fullSize.value.set(width, height);
    shared.halfSize.value.set(halfWidth, halfHeight);
    // Sixty noise frames a second, repeating every 64, so the same time always draws the same noise.
    shared.frame.value = Number.isFinite(time) ? ((Math.floor(time * 60) % 64) + 64) % 64 : 0;
    if (sunOn) shared.sunDirection.value.copy(sun.direction).normalize();

    const composite = compositeMaterial.uniforms;
    composite.viewOrigin.value.setFromMatrixPosition(camera.matrixWorld);
    composite.farDistance.value = camera.far;
    composite.sunVisible.value = sunOn ? 1 : 0;
    if (sunOn) composite.sunColor.value.set(sun.color.r, sun.color.g, sun.color.b);
    else composite.sunColor.value.set(0, 0, 0);
    composite.aoStrength.value = ao;
    composite.fogDensity.value = FOG_DENSITY * heightFog * heightFog;
    composite.fogFalloff.value = FOG_FALLOFF_MIN * (FOG_FALLOFF_MAX / FOG_FALLOFF_MIN) ** clamp01(look.fogFalloff ?? 0.35);
    composite.fogHeight.value = Number.isFinite(look.fogHeight) ? look.fogHeight : 0;
    const hex = HEX_COLOR.test(look.fogColor ?? '') ? look.fogColor : DEFAULT_FOG_COLOR;
    if (hex !== fogColorHex) {
      fogColorHex = hex;
      const value = parseInt(hex.slice(1), 16);
      composite.fogColor.value.set(srgbToLinear((value >> 16 & 255) / 255), srgbToLinear((value >> 8 & 255) / 255),
        srgbToLinear((value & 255) / 255));
    }
    const fade = shafts > 0 && sunOn ? shaftFade(camera, shared.sunDirection.value) : 0;
    composite.shaftStrength.value = shafts * fade;

    const previousTarget = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousLevel = renderer.getActiveMipmapLevel();
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try {
      if (ao > 0) {
        const aoTarget = halfTarget('ao', halfWidth, halfHeight, THREE.NearestFilter);
        const blurTarget = halfTarget('aoBlur', halfWidth, halfHeight, THREE.NearestFilter);
        const uniforms = aoMaterial.uniforms;
        uniforms.radius.value = Math.min(10, Math.max(0.05, Number.isFinite(look.aoRadius) ? look.aoRadius : 0.8));
        uniforms.projScale.value = camera.projectionMatrix.elements[5] * 0.5 * height;
        uniforms.maxRadius.value = AO_MAX_RADIUS * scale;
        uniforms.minRadius.value = scale;
        draw(renderer, aoMaterial, aoTarget);
        const blur = aoBlurMaterial.uniforms;
        blur.blurRadius.value = Math.min(AO_BLUR_LIMIT, Math.max(2, Math.round(AO_BLUR_RADIUS * scale)));
        blur.aoInput.value = aoTarget.texture;
        blur.blurAxis.value.set(1, 0);
        draw(renderer, aoBlurMaterial, blurTarget);
        blur.aoInput.value = blurTarget.texture;
        blur.blurAxis.value.set(0, 1);
        draw(renderer, aoBlurMaterial, aoTarget);
        composite.aoTexture.value = aoTarget.texture;
      }
      if (composite.shaftStrength.value > 0) {
        const maskTarget = halfTarget('shaftMask', halfWidth, halfHeight, THREE.LinearFilter);
        const raysTarget = halfTarget('shafts', halfWidth, halfHeight, THREE.LinearFilter);
        draw(renderer, shaftMaskMaterial, maskTarget);
        shaftBlurMaterial.uniforms.shaftMask.value = maskTarget.texture;
        draw(renderer, shaftBlurMaterial, raysTarget);
        composite.shaftTexture.value = raysTarget.texture;
      }
      quad.material = compositeMaterial;
      renderer.setRenderTarget(previousTarget, previousFace, previousLevel);
      renderer.render(scene, screenCamera);
    } finally {
      renderer.setRenderTarget(previousTarget, previousFace, previousLevel);
      renderer.autoClear = autoClear;
      // Drop the frame's textures so a disposed target is never held here.
      shared.worldColor.value = null;
      shared.worldDepth.value = null;
    }
    return true;
  }

  return { render, dispose() {
    for (const name of Object.keys(targets)) {
      targets[name].dispose();
      delete targets[name];
    }
    compositeMaterial.uniforms.aoTexture.value = null;
    compositeMaterial.uniforms.shaftTexture.value = null;
    aoBlurMaterial.uniforms.aoInput.value = null;
    shaftBlurMaterial.uniforms.shaftMask.value = null;
    for (const material of materials) material.dispose();
    quad.geometry.dispose();
  } };
}

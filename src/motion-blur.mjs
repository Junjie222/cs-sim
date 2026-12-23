import * as THREE from 'three';
import { warmPasses } from './pass-warm.mjs';

// Reconstruction camera motion blur (McGuire et al. 2012 + Jimenez 2014). The world is drawn into the frame's own multisampled
// surface like any other frame (`source`, frame-pipeline.mjs worldSource); its resolved colour and depth are filtered here:
// 1. Velocity pass: computes half-shutter screen velocity (in pixels) and linear view depth into RGBA16F at half size, for
//    the nearest surface of each 2x2 pixels, so a thin foreground edge keeps its motion.
// 2. Separable TileMax (H then V): finds the dominant velocity in each tileSize x tileSize block.
// 3. NeighborMax: dilates tile maxima across a 3x3 tile neighbourhood so moving foreground edges feather smoothly.
// 4. Reconstruction gather: symmetric, temporally-jittered paired taps in linear light using soft depth comparison
//    and dual-velocity sampling (alternating pixel velocity and neighbour max when they diverge).

export const MOTION_BLUR_MAX_PAIRS = 24;
export const MOTION_BLUR_MAX_TILE_SIZE = 64;

/** Maximum blur half-radius in pixels for a screen height, capped so 4K stays fast and isotropic. */
export function maxBlurRadiusPixels(height) {
  return Math.min(MOTION_BLUR_MAX_TILE_SIZE, Math.max(18, 0.045 * Math.max(1, height)));
}

/**
 * Tile width/height in pixels for TileMax: at least maxBlurRadiusPixels so 3x3 NeighborMax covers full reach, and even, as
 * the velocity it reduces is stored at half size.
 */
export function motionBlurTileSize(height) {
  return Math.min(MOTION_BLUR_MAX_TILE_SIZE, Math.max(8, 2 * Math.ceil(maxBlurRadiusPixels(height) / 2)));
}

/**
 * How much of a frame's camera movement the shutter sees. It is open for the same time whatever the frame took, a sixtieth of a
 * second at strength 1, so `elapsed` has to be the time in which the camera really moved that far.
 */
export const shutterShare = (strength, elapsed) => strength / (60 * Math.max(elapsed, 1 / 1000));

const QUAD_VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';

// Screen velocity of a pixel from its depth: where the surface it shows was on screen last frame. `resolution` is the size
// the world was drawn at, which can be part of its texture (dynamic resolution); pixel coordinates are the same in both.
const VELOCITY_AT = `
  #include <packing>
  uniform sampler2D worldDepth;
  uniform mat4 inverseViewProjection, previousViewProjection;
  uniform vec2 cameraRange, resolution;
  uniform float exposure, maxRadiusPx;

  vec3 velocityAt(ivec2 pixel, float depth) {
    vec2 uv = (vec2(pixel) + 0.5) / resolution;
    float linearDist = depth >= 0.99999
      ? cameraRange.y
      : max(-perspectiveDepthToViewZ(depth, cameraRange.x, cameraRange.y), 0.01);
    linearDist = min(linearDist, 65000.0);
    vec4 currentClip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec4 point = inverseViewProjection * currentClip;
    if (depth >= 0.99999) {
      point = vec4(point.xyz - cameraPosition * point.w, 0.0);
    }
    vec4 previousClip = previousViewProjection * point;
    if (previousClip.w <= 0.0001) return vec3(0.0, 0.0, linearDist);
    vec2 previousUv = previousClip.xy / previousClip.w * 0.5 + 0.5;
    vec2 velPx = (uv - previousUv) * resolution * (0.5 * exposure);
    float speedPx = length(velPx);
    if (speedPx > maxRadiusPx && speedPx > 0.0) {
      velPx *= maxRadiusPx / speedPx;
    }
    return vec3(velPx, linearDist);
  }
`;

const VELOCITY_FRAGMENT = `
  ${VELOCITY_AT}
  void main() {
    ivec2 last = ivec2(resolution) - 1;
    ivec2 corner = ivec2(gl_FragCoord.xy) * 2;
    ivec2 nearest = min(corner, last);
    float depth = texelFetch(worldDepth, nearest, 0).r;
    for (int i = 1; i < 4; i++) {
      ivec2 pixel = min(corner + ivec2(i % 2, i / 2), last);
      float other = texelFetch(worldDepth, pixel, 0).r;
      if (other < depth) {
        depth = other;
        nearest = pixel;
      }
    }
    gl_FragColor = vec4(velocityAt(nearest, depth), 0.0);
  }
`;

const TILE_MAX_H_FRAGMENT = `
  uniform sampler2D velocityTex;
  uniform vec2 sourceSize;
  uniform float tileSize;

  void main() {
    ivec2 sizeI = ivec2(sourceSize);
    int tileI = int(tileSize);
    ivec2 outCoord = ivec2(gl_FragCoord.xy);
    int startX = outCoord.x * tileI;
    int y = clamp(outCoord.y, 0, sizeI.y - 1);
    vec2 maxVel = vec2(0.0);
    float maxSq = 0.0;
    for (int i = 0; i < ${MOTION_BLUR_MAX_TILE_SIZE / 2}; i++) {
      if (i >= tileI) break;
      int x = startX + i;
      if (x >= sizeI.x) break;
      vec2 v = texelFetch(velocityTex, ivec2(x, y), 0).xy;
      float sq = dot(v, v);
      if (sq > maxSq) {
        maxSq = sq;
        maxVel = v;
      }
    }
    gl_FragColor = vec4(maxVel, 0.0, 0.0);
  }
`;

const TILE_MAX_V_FRAGMENT = `
  uniform sampler2D tileMaxH;
  uniform vec2 sourceSize;
  uniform float tileSize;

  void main() {
    ivec2 sizeI = ivec2(sourceSize);
    int tileI = int(tileSize);
    ivec2 outCoord = ivec2(gl_FragCoord.xy);
    int x = clamp(outCoord.x, 0, sizeI.x - 1);
    int startY = outCoord.y * tileI;
    vec2 maxVel = vec2(0.0);
    float maxSq = 0.0;
    for (int i = 0; i < ${MOTION_BLUR_MAX_TILE_SIZE / 2}; i++) {
      if (i >= tileI) break;
      int y = startY + i;
      if (y >= sizeI.y) break;
      vec2 v = texelFetch(tileMaxH, ivec2(x, y), 0).xy;
      float sq = dot(v, v);
      if (sq > maxSq) {
        maxSq = sq;
        maxVel = v;
      }
    }
    gl_FragColor = vec4(maxVel, 0.0, 0.0);
  }
`;

const NEIGHBOR_MAX_FRAGMENT = `
  uniform sampler2D tileMax;
  uniform vec2 tileGrid;

  void main() {
    ivec2 gridI = ivec2(tileGrid);
    ivec2 tileCoord = ivec2(gl_FragCoord.xy);
    vec2 maxVel = vec2(0.0);
    float maxSq = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        ivec2 sampleCoord = clamp(tileCoord + ivec2(dx, dy), ivec2(0), gridI - 1);
        vec2 v = texelFetch(tileMax, sampleCoord, 0).xy;
        float sq = dot(v, v);
        if (sq > maxSq) {
          maxSq = sq;
          maxVel = v;
        }
      }
    }
    gl_FragColor = vec4(maxVel, 0.0, 0.0);
  }
`;

const GATHER_FRAGMENT = `
  ${VELOCITY_AT}
  uniform sampler2D worldColor, velocityTex, neighborMax;
  // One over the size of worldColor's texture, of which the world fills the first resolution pixels.
  uniform vec2 worldTexel, tileGrid;
  uniform float tileSize, frameIndex;

  float interleavedGradientNoise(vec2 pixel) {
    pixel += 5.588238 * frameIndex;
    return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
  }

  // Smooth foreground-over-background depth test with relative thickness so oblique walls stay continuous.
  float isCloser(float depthA, float depthB) {
    float extent = max(0.15, 0.08 * min(depthA, depthB));
    return clamp(1.0 - (depthA - depthB) / extent, 0.0, 1.0);
  }

  float coverage(float distPx, float speedPx) {
    if (speedPx < 0.45) return 0.0;
    return 1.0 - smoothstep(0.85 * speedPx, 1.05 * speedPx + 0.5, distPx);
  }

  vec3 tapContribution(
    vec2 samplePx,
    vec2 centerVel,
    float centerSpeed,
    float centerDepth,
    vec3 centerLinear
  ) {
    vec2 clampedPx = clamp(samplePx, vec2(0.5), resolution - 0.5);
    vec2 offsetVec = clampedPx - gl_FragCoord.xy;
    float offsetPx = length(offsetVec);
    vec3 sampleVelDepth = texelFetch(velocityTex, ivec2(clampedPx) / 2, 0).xyz;
    vec2 sampleVel = sampleVelDepth.xy;
    float sampleDepth = sampleVelDepth.z;
    float sampleSpeed = length(sampleVel);

    float f = isCloser(sampleDepth, centerDepth);
    float b = isCloser(centerDepth, sampleDepth);
    float covY = coverage(offsetPx, sampleSpeed);
    float covX = coverage(offsetPx, centerSpeed);
    float alignY = (sampleSpeed < 0.45 || offsetPx < 0.5)
      ? 1.0
      : smoothstep(0.15, 0.5, abs(dot(offsetVec / offsetPx, sampleVel / sampleSpeed)));

    float alpha = clamp(max(f * covY * alignY, b * covX), 0.0, 1.0);
    vec3 sampleLinear = sRGBTransferEOTF(texture2D(worldColor, clampedPx * worldTexel)).rgb;
    return mix(centerLinear, sampleLinear, alpha);
  }

  void main() {
    ivec2 resI = ivec2(resolution);
    ivec2 pixel = min(ivec2(gl_FragCoord.xy), resI - 1);
    vec4 centerColor = texelFetch(worldColor, pixel, 0);

    ivec2 tileCoord = clamp(pixel / int(tileSize), ivec2(0), ivec2(tileGrid) - 1);
    vec2 velN = texelFetch(neighborMax, tileCoord, 0).xy;
    float speedN = length(velN);
    if (speedN < 0.45) {
      gl_FragColor = centerColor;
      return;
    }

    // The pixel's own motion comes from its own depth: the half-size velocity would blur a sharp edge's neighbour with it.
    vec3 centerVelDepth = velocityAt(pixel, texelFetch(worldDepth, pixel, 0).r);
    vec2 velX = centerVelDepth.xy;
    float centerDepth = centerVelDepth.z;
    float speedX = length(velX);
    vec3 centerLinear = sRGBTransferEOTF(centerColor).rgb;

    int pairCount = int(clamp(ceil(speedN * 0.55), 6.0, ${MOTION_BLUR_MAX_PAIRS}.0));
    float jitter = interleavedGradientNoise(gl_FragCoord.xy);
    bool useDual = speedX >= 0.5 && (speedX < 0.85 * speedN || dot(velX, velN) < 0.85 * speedX * speedN);
    int halfCountX = (pairCount + 1) / 2;
    int halfCountN = pairCount / 2;

    // Include one center weight so total taps are 2 * pairCount + 1 with zero center double-counting.
    vec3 sum = centerLinear;
    float totalWeight = 1.0;

    for (int i = 0; i < ${MOTION_BLUR_MAX_PAIRS}; i++) {
      if (i >= pairCount) break;
      vec2 stepVel;
      float t;
      if (useDual) {
        int subIndex = i / 2;
        if (i - subIndex * 2 == 0) {
          stepVel = velX;
          t = (float(subIndex) + jitter) / float(max(halfCountX, 1));
        } else {
          stepVel = velN;
          t = (float(subIndex) + (1.0 - jitter)) / float(max(halfCountN, 1));
        }
      } else {
        stepVel = velN;
        t = (float(i) + jitter) / float(pairCount);
      }
      vec2 delta = stepVel * t;
      sum += tapContribution(gl_FragCoord.xy + delta, velX, speedX, centerDepth, centerLinear);
      sum += tapContribution(gl_FragCoord.xy - delta, velX, speedX, centerDepth, centerLinear);
      totalWeight += 2.0;
    }

    gl_FragColor = vec4(sRGBTransferOETF(vec4(sum / totalWeight, centerColor.a)).rgb, centerColor.a);
  }
`;

function createFullscreenScene(name, fragmentShader, uniforms) {
  const scene = new THREE.Scene();
  scene.name = name;
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  return { scene, material, geometry: quad.geometry };
}

function dataTarget(width, height, format = THREE.RGBAFormat) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
}

export function createMotionBlurPass() {
  const screenCamera = new THREE.Camera();
  const previousViewProjection = new THREE.Matrix4();
  const previousProjection = new THREE.Matrix4();
  const viewProjection = new THREE.Matrix4();
  const previousPosition = new THREE.Vector3();

  // What velocityAt reads, shared by the velocity and gather passes: the same uniform objects, so one update reaches both.
  const motion = {
    worldDepth: { value: null },
    inverseViewProjection: { value: new THREE.Matrix4() },
    previousViewProjection: { value: previousViewProjection },
    cameraRange: { value: new THREE.Vector2() },
    resolution: { value: new THREE.Vector2(1, 1) },
    exposure: { value: 0 },
    maxRadiusPx: { value: 32 },
  };
  // The velocity's own used size and the tile side in its texels.
  const halfSize = { value: new THREE.Vector2(1, 1) };
  const halfTile = { value: 16 };
  const tileGrid = { value: new THREE.Vector2(1, 1) };
  const velocityPass = createFullscreenScene('MotionBlurVelocity', VELOCITY_FRAGMENT, { ...motion });

  const tileMaxHPass = createFullscreenScene('MotionBlurTileMaxH', TILE_MAX_H_FRAGMENT, {
    velocityTex: { value: null }, sourceSize: halfSize, tileSize: halfTile,
  });

  const tileMaxVPass = createFullscreenScene('MotionBlurTileMaxV', TILE_MAX_V_FRAGMENT, {
    tileMaxH: { value: null }, sourceSize: { value: new THREE.Vector2(1, 1) }, tileSize: halfTile,
  });

  const neighborMaxPass = createFullscreenScene('MotionBlurNeighborMax', NEIGHBOR_MAX_FRAGMENT, {
    tileMax: { value: null }, tileGrid,
  });

  const gatherPass = createFullscreenScene('MotionBlurPost', GATHER_FRAGMENT, {
    ...motion,
    worldColor: { value: null },
    velocityTex: { value: null },
    neighborMax: { value: null },
    worldTexel: { value: new THREE.Vector2(1, 1) },
    tileGrid,
    tileSize: { value: 32 },
    frameIndex: { value: 0 },
  });
  const passes = [velocityPass, tileMaxHPass, tileMaxVPass, neighborMaxPass, gatherPass];

  let velocityTarget;
  let tileMaxHTarget;
  let tileMaxVTarget;
  let neighborMaxTarget;
  let targetWidth = 0, targetHeight = 0;
  let previousRenderer;
  let previousRendererInfo;
  let previousTime = -Infinity;
  let previousWidth, previousHeight;
  let frameCounter = 0;
  let disposed = false;

  // Targets are sized for the whole of the world's texture and only their used part is drawn, so a change of the dynamic
  // resolution allocates nothing.
  function ensureTargets(image) {
    if (velocityTarget && image.targetWidth === targetWidth && image.targetHeight === targetHeight) return;
    releaseTargets();
    ({ targetWidth, targetHeight } = image);
    const tileSize = motionBlurTileSize(targetHeight);
    const halfWidth = Math.ceil(targetWidth / 2), halfHeight = Math.ceil(targetHeight / 2);
    const tilesX = Math.ceil(targetWidth / tileSize), tilesY = Math.ceil(targetHeight / tileSize);
    velocityTarget = dataTarget(halfWidth, halfHeight, THREE.RGBAFormat);
    tileMaxHTarget = dataTarget(tilesX, halfHeight, THREE.RGFormat);
    tileMaxVTarget = dataTarget(tilesX, tilesY, THREE.RGFormat);
    neighborMaxTarget = dataTarget(tilesX, tilesY, THREE.RGFormat);
    tileMaxHPass.material.uniforms.velocityTex.value = velocityTarget.texture;
    tileMaxVPass.material.uniforms.tileMaxH.value = tileMaxHTarget.texture;
    neighborMaxPass.material.uniforms.tileMax.value = tileMaxVTarget.texture;
    gatherPass.material.uniforms.velocityTex.value = velocityTarget.texture;
    gatherPass.material.uniforms.neighborMax.value = neighborMaxTarget.texture;
    gatherPass.material.uniforms.tileSize.value = tileSize;
    halfTile.value = tileSize / 2;
  }

  function useImage(image) {
    const { width, height } = image;
    const tileSize = gatherPass.material.uniforms.tileSize.value;
    const halfWidth = Math.ceil(width / 2), halfHeight = Math.ceil(height / 2);
    const tilesX = Math.ceil(width / tileSize), tilesY = Math.ceil(height / tileSize);
    velocityTarget.viewport.set(0, 0, halfWidth, halfHeight);
    tileMaxHTarget.viewport.set(0, 0, tilesX, halfHeight);
    tileMaxVTarget.viewport.set(0, 0, tilesX, tilesY);
    neighborMaxTarget.viewport.set(0, 0, tilesX, tilesY);
    halfSize.value.set(halfWidth, halfHeight);
    tileMaxVPass.material.uniforms.sourceSize.value.set(tilesX, halfHeight);
    tileGrid.value.set(tilesX, tilesY);
    motion.resolution.value.set(width, height);
    motion.worldDepth.value = image.depthTexture;
    motion.maxRadiusPx.value = maxBlurRadiusPixels(height);
    gatherPass.material.uniforms.worldColor.value = image.texture;
    gatherPass.material.uniforms.worldTexel.value.set(1 / image.targetWidth, 1 / image.targetHeight);
  }

  /**
   * Draws `world` through `camera` with motion blur into the bound target and returns true, or returns false having drawn
   * nothing when there is nothing to blur (a still camera, a cut). `source` lends the surface the world is drawn into and
   * resolves it (frame-pipeline.mjs worldSource). `afterWorld(renderer, target)` runs while that surface is still bound
   * (occlusion queries test its depth).
   */
  function renderWorld(renderer, world, camera, strength, time, cut, source, afterWorld) {
    const destination = renderer.getRenderTarget();
    const { width, height } = destination ?? renderer.domElement;
    const elapsed = time - previousTime;
    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const drawBlur = Boolean(source) && !cut && elapsed > 0 && elapsed < 0.1 &&
      renderer === previousRenderer && renderer.info === previousRendererInfo &&
      width === previousWidth && height === previousHeight &&
      previousProjection.equals(camera.projectionMatrix) &&
      !previousViewProjection.equals(viewProjection) &&
      previousPosition.distanceToSquared(camera.position) <= 9;

    if (drawBlur) {
      motion.inverseViewProjection.value.copy(viewProjection).invert();
      motion.cameraRange.value.set(camera.near, camera.far);
      motion.exposure.value = shutterShare(strength, elapsed);
      gatherPass.material.uniforms.frameIndex.value = frameCounter;
      frameCounter = (frameCounter + 1) % 64;

      const { autoClear } = renderer;
      try {
        source.bind(renderer);
        renderer.render(world, camera);
        afterWorld?.(renderer, renderer.getRenderTarget());
        const image = source.resolve(renderer);
        ensureTargets(image);
        useImage(image);

        renderer.autoClear = false;
        screenCamera.position.copy(camera.position);

        renderer.setRenderTarget(velocityTarget);
        renderer.render(velocityPass.scene, screenCamera);

        renderer.setRenderTarget(tileMaxHTarget);
        renderer.render(tileMaxHPass.scene, screenCamera);

        renderer.setRenderTarget(tileMaxVTarget);
        renderer.render(tileMaxVPass.scene, screenCamera);

        renderer.setRenderTarget(neighborMaxTarget);
        renderer.render(neighborMaxPass.scene, screenCamera);

        renderer.setRenderTarget(destination);
        renderer.render(gatherPass.scene, screenCamera);
      } finally {
        renderer.autoClear = autoClear;
        renderer.setRenderTarget(destination);
      }
    }

    previousViewProjection.copy(viewProjection);
    previousProjection.copy(camera.projectionMatrix);
    previousPosition.copy(camera.position);
    previousRenderer = renderer;
    previousRendererInfo = renderer.info;
    previousTime = time;
    previousWidth = width;
    previousHeight = height;
    return drawBlur;
  }

  function releaseTargets() {
    velocityTarget?.dispose();
    tileMaxHTarget?.dispose();
    tileMaxVTarget?.dispose();
    neighborMaxTarget?.dispose();
    velocityTarget = tileMaxHTarget = tileMaxVTarget = neighborMaxTarget = undefined;
    targetWidth = targetHeight = 0;
    motion.worldDepth.value = null;
    tileMaxHPass.material.uniforms.velocityTex.value = null;
    tileMaxVPass.material.uniforms.tileMaxH.value = null;
    neighborMaxPass.material.uniforms.tileMax.value = null;
    gatherPass.material.uniforms.worldColor.value = null;
    gatherPass.material.uniforms.velocityTex.value = null;
    gatherPass.material.uniforms.neighborMax.value = null;
  }

  function release() {
    previousTime = -Infinity;
    if (velocityTarget) releaseTargets();
  }

  // Prepares all blur shaders before the first moving frame needs them.
  const warm = renderer => warmPasses(renderer, passes.map(pass => ({ scene: pass.scene, camera: screenCamera, screen: pass === gatherPass })),
    { cancelled: () => disposed });

  return {
    renderWorld,
    release,
    warm,
    dispose() {
      disposed = true;
      release();
      for (const pass of passes) {
        pass.geometry.dispose();
        pass.material.dispose();
      }
    },
  };
}

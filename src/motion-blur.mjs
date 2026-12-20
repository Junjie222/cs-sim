import * as THREE from 'three';
import { screenSize } from './screen-target.mjs';

export function createMotionBlurPass() {
  const scene = new THREE.Scene();
  scene.name = 'MotionBlurPost';
  const screenCamera = new THREE.Camera();
  const previousViewProjection = new THREE.Matrix4();
  const previousProjection = new THREE.Matrix4();
  const viewProjection = new THREE.Matrix4();
  const previousPosition = new THREE.Vector3();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      worldColor: { value: null },
      worldDepth: { value: null },
      inverseViewProjection: { value: new THREE.Matrix4() },
      previousViewProjection: { value: previousViewProjection },
      cameraRange: { value: new THREE.Vector2() },
      pixelSize: { value: new THREE.Vector2() },
      exposure: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader: `
      varying vec2 screenUv;
      void main() {
        screenUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      #include <packing>
      uniform sampler2D worldColor, worldDepth;
      uniform mat4 inverseViewProjection, previousViewProjection;
      uniform vec2 cameraRange, pixelSize;
      uniform float exposure;
      varying vec2 screenUv;

      void main() {
        vec4 color = texture2D(worldColor, screenUv);
        gl_FragColor = color;
        float depth = texture2D(worldDepth, screenUv).r;
        vec4 currentClip = vec4(screenUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec4 point = inverseViewProjection * currentClip;
        if (depth >= 1.0) {
          point = vec4(point.xyz - cameraPosition * point.w, 0.0);
        }
        vec4 previousClip = previousViewProjection * point;
        if (previousClip.w <= 0.0001) return;
        vec2 previousUv = previousClip.xy / previousClip.w * 0.5 + 0.5;
        vec2 velocity = (screenUv - previousUv) * exposure;
        float speed = length(velocity);
        float pixelSpeed = length(velocity / pixelSize);
        if (pixelSpeed < 0.75 || speed <= 0.0) return;
        float clampScale = min(1.0, 0.06 / speed);
        velocity *= clampScale;
        float clampedPixels = pixelSpeed * clampScale;

        // Adaptive stratified sampling with interleaved gradient noise eliminates the
        // banding and discrete ghosts of a fixed low-tap gather while staying light on slow motion.
        int tapCount = int(clamp(ceil(clampedPixels * 0.65), 8.0, 32.0));
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float distance = max(-perspectiveDepthToViewZ(depth, cameraRange.x, cameraRange.y), 0.01);
        float invDistance = 1.0 / distance;
        vec2 uvMin = pixelSize * 0.5;
        vec2 uvMax = 1.0 - uvMin;

        // Soft raised-cosine shutter kernel so streaks taper cleanly at their ends.
        float centerWeight = 0.55 + 0.45;
        vec4 sum = sRGBTransferEOTF(color) * centerWeight;
        float totalWeight = centerWeight;
        float invCount = 1.0 / float(tapCount);
        for (int tap = 0; tap < 32; tap++) {
          if (tap >= tapCount) break;
          float offset = (float(tap) + jitter) * invCount - 0.5;
          vec2 uv = screenUv + velocity * offset;
          if (any(lessThan(uv, uvMin)) || any(greaterThan(uv, uvMax))) continue;
          float sampleDepth = texture2D(worldDepth, uv).r;
          float sampleDistance = max(-perspectiveDepthToViewZ(sampleDepth, cameraRange.x, cameraRange.y), 0.01);
          float depthDelta = (sampleDistance - distance) * invDistance;
          // Reject far background strongly behind a closer surface; blend nearby foreground softly.
          float behindReject = smoothstep(0.05, 0.18, depthDelta);
          float frontReject = smoothstep(0.08, 0.30, -depthDelta);
          float depthWeight = (1.0 - 0.94 * behindReject) * (1.0 - 0.65 * frontReject);
          float kernelWeight = 0.55 + 0.45 * cos(offset * 6.2831853);
          float weight = kernelWeight * depthWeight;
          sum += sRGBTransferEOTF(texture2D(worldColor, uv)) * weight;
          totalWeight += weight;
        }
        gl_FragColor = sRGBTransferOETF(sum / totalWeight);
      }
    `,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);

  let target;
  let previousRenderer;
  let previousRendererInfo;
  let previousTime = -Infinity;
  let previousWidth, previousHeight;

  // `afterWorld(renderer, target)` runs while the world's target is still bound (occlusion queries test its depth).
  function renderWorld(renderer, world, camera, strength, time, cut, afterWorld) {
    // The screen being drawn: the canvas, or the frame pipeline's lower-resolution target.
    const { width, height } = screenSize(renderer);
    const elapsed = time - previousTime;
    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const drawBlur = !cut && elapsed > 0 && elapsed < 0.1 &&
      renderer === previousRenderer && renderer.info === previousRendererInfo &&
      width === previousWidth && height === previousHeight &&
      previousProjection.equals(camera.projectionMatrix) &&
      !previousViewProjection.equals(viewProjection) &&
      previousPosition.distanceToSquared(camera.position) <= 9;

    if (drawBlur) {
      if (!target || width !== target.width || height !== target.height) {
        target?.dispose();
        const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedInt248Type);
        depthTexture.format = THREE.DepthStencilFormat;
        const antialias = renderer.getContextAttributes?.()?.antialias !== false;
        const samples = antialias ? Math.min(4, renderer.capabilities?.maxSamples ?? 4) : 0;
        target = new THREE.WebGLRenderTarget(width, height, {
          colorSpace: renderer.outputColorSpace,
          internalFormat: 'RGBA8',
          stencilBuffer: true,
          depthTexture,
          samples,
          resolveDepthBuffer: samples > 0,
          resolveStencilBuffer: false,
          storeMultisampledDepthBuffer: samples > 0,
        });
        // Three's WebGL display-target path preserves each material's tone mapping
        // and writes the same sRGB values as the canvas. The RGBA8 texture stores them verbatim.
        target.isXRRenderTarget = true;
        material.uniforms.worldColor.value = target.texture;
        material.uniforms.worldDepth.value = target.depthTexture;
        material.uniforms.pixelSize.value.set(1 / width, 1 / height);
      }
      material.uniforms.inverseViewProjection.value.copy(viewProjection).invert();
      material.uniforms.cameraRange.value.set(camera.near, camera.far);
      material.uniforms.exposure.value = strength / (60 * Math.max(elapsed, 1 / 500));

      const previousTarget = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(target);
        renderer.render(world, camera);
        afterWorld?.(renderer, target);
      } finally {
        renderer.setRenderTarget(previousTarget);
      }
      screenCamera.position.copy(camera.position);
      // The screen camera only provides the camera position; the quad is in clip space.
      renderer.render(scene, screenCamera);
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

  function release() {
    previousTime = -Infinity;
    target?.dispose();
    target = undefined;
    material.uniforms.worldColor.value = null;
    material.uniforms.worldDepth.value = null;
  }

  // Compile the blur shader before the first moving frame needs it.
  const warm = renderer => renderer.compileAsync(scene, screenCamera);
  return { renderWorld, release, warm, depthTexture: () => target?.depthTexture ?? null, dispose() {
    release();
    quad.geometry.dispose();
    material.dispose();
  } };
}

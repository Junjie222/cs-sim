import * as THREE from 'three';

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
        if (length(velocity / pixelSize) < 1.0) return;
        velocity *= min(1.0, 0.06 / speed);

        float distance = -perspectiveDepthToViewZ(depth, cameraRange.x, cameraRange.y);
        vec4 sum = sRGBTransferEOTF(color);
        float totalWeight = 1.0;
        for (int tap = 0; tap < 8; tap++) {
          float offset = (float(tap) + 0.5) / 8.0 - 0.5;
          vec2 uv = screenUv + velocity * offset;
          if (any(lessThan(uv, pixelSize * 0.5)) || any(greaterThan(uv, 1.0 - pixelSize * 0.5))) continue;
          float sampleDepth = texture2D(worldDepth, uv).r;
          float sampleDistance = -perspectiveDepthToViewZ(sampleDepth, cameraRange.x, cameraRange.y);
          float weight = 1.0 - 0.90 * smoothstep(0.05, 0.20, abs(sampleDistance / distance - 1.0));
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
    const { width, height } = renderer.domElement;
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
  return { renderWorld, release, warm, dispose() {
    release();
    quad.geometry.dispose();
    material.dispose();
  } };
}

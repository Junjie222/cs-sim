import * as THREE from 'three';
import { screenSize } from './screen-target.mjs';

// Depth of field for the replay editor's look. The world renders into a color and depth target, then a
// single-pass bokeh gather blurs each pixel by its circle of confusion: |1 - focus / distance| times the
// largest blur, so the blur depends on how far a surface is from the focus plane relative to the focus
// distance. A focus of 0 focuses on whatever is at the centre of the frame. The viewmodel draws later and
// stays sharp.

export const DOF_TAP_LIMIT = 160;
// The largest blur radius at full strength, in pixels of a 1080-pixel-tall frame.
export const DOF_MAX_RADIUS = 22;

/** Circle of confusion as a fraction of the largest blur, for a surface `distance` meters away. */
export function circleOfConfusion(distance, focus) {
  if (!(distance > 0) || !(focus > 0)) return 0;
  return Math.min(1, Math.abs(1 - focus / distance));
}

const fragmentShader = `
  #include <packing>
  uniform sampler2D worldColor, worldDepth;
  uniform vec2 cameraRange, pixelSize;
  uniform float maxRadius, focus, radiusStep;
  varying vec2 screenUv;

  float distanceAt(vec2 uv) {
    return -perspectiveDepthToViewZ(texture2D(worldDepth, uv).r, cameraRange.x, cameraRange.y);
  }

  void main() {
    // Autofocus reads five points around the centre of the frame.
    float focusDistance = focus;
    if (focusDistance <= 0.0) {
      vec2 spread = vec2(0.012 * pixelSize.x / pixelSize.y, 0.012);
      focusDistance = (distanceAt(vec2(0.5)) + distanceAt(vec2(0.5) + spread) + distanceAt(vec2(0.5) - spread) +
        distanceAt(vec2(0.5) + vec2(spread.x, -spread.y)) + distanceAt(vec2(0.5) + vec2(-spread.x, spread.y))) / 5.0;
    }
    focusDistance = max(focusDistance, 0.3);

    float centerDistance = distanceAt(screenUv);
    float centerSize = min(1.0, abs(1.0 - focusDistance / centerDistance)) * maxRadius;
    vec4 center = texture2D(worldColor, screenUv);
    vec3 color = sRGBTransferEOTF(center).rgb;
    float total = 1.0;
    float radius = 0.5;
    float angle = 0.0;
    for (int tap = 0; tap < ${DOF_TAP_LIMIT}; tap++) {
      if (radius >= maxRadius) break;
      vec2 uv = screenUv + vec2(cos(angle), sin(angle)) * pixelSize * radius;
      angle += 2.39996323;
      radius += radiusStep / radius;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
      float sampleDistance = distanceAt(uv);
      float sampleSize = min(1.0, abs(1.0 - focusDistance / sampleDistance)) * maxRadius;
      // A sharp background never bleeds over a blurred subject in front of it.
      if (sampleDistance > centerDistance) sampleSize = min(sampleSize, centerSize * 2.0);
      vec3 sampleColor = sRGBTransferEOTF(texture2D(worldColor, uv)).rgb;
      float coverage = smoothstep(radius - 0.5, radius + 0.5, sampleSize);
      color += mix(color / total, sampleColor, coverage);
      total += 1.0;
    }
    gl_FragColor = sRGBTransferOETF(vec4(color / total, center.a));
  }
`;

export function createDepthOfFieldPass() {
  const scene = new THREE.Scene();
  scene.name = 'DepthOfFieldPost';
  const screenCamera = new THREE.Camera();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      worldColor: { value: null },
      worldDepth: { value: null },
      cameraRange: { value: new THREE.Vector2() },
      pixelSize: { value: new THREE.Vector2() },
      maxRadius: { value: 0 },
      radiusStep: { value: 2 },
      focus: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader: 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  let target;

  /** Draws `world` through `camera` with depth of field. `amount` is 0-1 and `focus` meters (0 is autofocus). */
  function renderWorld(renderer, world, camera, amount, focus) {
    // The screen being drawn: the canvas, or the frame pipeline's lower-resolution target.
    const { width, height } = screenSize(renderer);
    if (!target || width !== target.width || height !== target.height) {
      target?.dispose();
      const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedInt248Type);
      depthTexture.format = THREE.DepthStencilFormat;
      const antialias = renderer.getContextAttributes?.()?.antialias !== false;
      const samples = antialias ? Math.min(4, renderer.capabilities?.maxSamples ?? 4) : 0;
      target = new THREE.WebGLRenderTarget(width, height, {
        colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', stencilBuffer: true, depthTexture,
        samples, resolveDepthBuffer: samples > 0, resolveStencilBuffer: false, storeMultisampledDepthBuffer: samples > 0,
      });
      // As in the motion blur pass: keep each material's tone mapping and the canvas's sRGB values.
      target.isXRRenderTarget = true;
      material.uniforms.worldColor.value = target.texture;
      material.uniforms.worldDepth.value = target.depthTexture;
    }
    const uniforms = material.uniforms;
    uniforms.pixelSize.value.set(1 / width, 1 / height);
    uniforms.cameraRange.value.set(camera.near, camera.far);
    uniforms.maxRadius.value = Math.max(0, amount) * DOF_MAX_RADIUS * height / 1080;
    // Taps spread with the resolution, so a 4K render takes the same number of taps and blurs as far as the preview.
    uniforms.radiusStep.value = 2 * (height / 1080) ** 2;
    uniforms.focus.value = Math.max(0, focus);
    const previousTarget = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      renderer.render(world, camera);
    } finally {
      renderer.setRenderTarget(previousTarget);
    }
    renderer.render(scene, screenCamera);
  }

  function release() {
    target?.dispose();
    target = undefined;
    material.uniforms.worldColor.value = null;
    material.uniforms.worldDepth.value = null;
  }

  return { renderWorld, release, depthTexture: () => target?.depthTexture ?? null, dispose() {
    release();
    quad.geometry.dispose();
    material.dispose();
  } };
}
